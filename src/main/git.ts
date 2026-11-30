import { execFile } from 'node:child_process'
import { resolve } from 'node:path'
import type { BranchState, Worktree } from '../shared/types'

interface Out { code: number; stdout: string; stderr: string }

// Sempre execFile com array de argumentos: nada passa por shell.
function run(cmd: string, args: string[], cwd: string, timeout = 30000): Promise<Out> {
  return new Promise((res, rej) => {
    execFile(cmd, args, { cwd, timeout, maxBuffer: 16 * 1024 * 1024, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (err, stdout, stderr) => {
      if (err && typeof err.code !== 'number') return rej(err) // ENOENT, timeout
      res({ code: err ? (err.code as number) : 0, stdout: String(stdout), stderr: String(stderr) })
    })
  })
}

async function git(repo: string, args: string[]): Promise<Out> {
  return run('git', args, repo)
}

async function gitOk(repo: string, args: string[]): Promise<string> {
  const r = await git(repo, args)
  if (r.code !== 0) throw new Error(r.stderr.trim() || `git ${args[0]} saiu com ${r.code}`)
  return r.stdout
}

export async function listWorktrees(repo: string): Promise<Worktree[]> {
  const out = await gitOk(repo, ['worktree', 'list', '--porcelain'])
  const list: Worktree[] = []
  for (const block of out.split(/\r?\n\r?\n/)) {
    const lines = block.split(/\r?\n/)
    const path = lines.find((l) => l.startsWith('worktree '))?.slice(9)
    if (!path || lines.includes('bare')) continue
    const ref = lines.find((l) => l.startsWith('branch '))?.slice(7)
    list.push({
      path: resolve(path),
      branch: ref ? ref.replace(/^refs\/heads\//, '') : null,
      head: lines.find((l) => l.startsWith('HEAD '))?.slice(5) ?? '',
      main: list.length === 0,
    })
  }
  return list
}

const refExists = async (repo: string, ref: string) => (await git(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])).code === 0

let gh = { cmd: 'gh', pre: [] as string[] }
let ghAvailable: boolean | undefined
/** Para testes: troca o executável do gh. */
export function setGhCommand(cmd: string, pre: string[] = []) {
  gh = { cmd, pre }
  ghAvailable = undefined
}
/** Squash merge não aparece no grafo: pergunta ao gh. null = não dá para saber. */
async function mergedByGh(repo: string, branch: string): Promise<boolean | null> {
  if (ghAvailable === false) return null
  try {
    const r = await run(gh.cmd, [...gh.pre, 'pr', 'list', '--head', branch, '--state', 'merged', '--json', 'number', '--limit', '1'], repo, 20000)
    ghAvailable = true
    if (r.code !== 0) return null
    return JSON.parse(r.stdout).length > 0
  } catch {
    ghAvailable = false
    return null
  }
}

export async function branchState(repo: string, branch: string, target?: string, worktrees?: Worktree[]): Promise<BranchState> {
  const wts = worktrees ?? (await listWorktrees(repo))
  const local = `refs/heads/${branch}`
  const remote = `refs/remotes/origin/${branch}`
  const ref = (await refExists(repo, local)) ? local : (await refExists(repo, remote)) ? remote : null
  const wt = wts.find((w) => w.branch === branch) ?? null
  let dirty = false
  if (wt) {
    const s = await git(wt.path, ['status', '--porcelain', '--untracked-files=normal'])
    dirty = s.code === 0 && s.stdout.trim() !== ''
  }
  const targetRef = target ? `refs/remotes/origin/${target}` : null
  const hasTarget = targetRef ? await refExists(repo, targetRef) : false

  let ahead: number | null = null
  let merged: BranchState['merged'] = 'unconfirmed'
  if (ref && hasTarget) {
    const c = await git(repo, ['rev-list', '--count', `${targetRef}..${ref}`])
    ahead = c.code === 0 ? Number(c.stdout.trim()) : null
    if ((await git(repo, ['merge-base', '--is-ancestor', ref, targetRef!])).code === 0) merged = 'yes'
  }
  if (target && merged !== 'yes') {
    const byGh = await mergedByGh(repo, branch)
    merged = byGh === true ? 'yes' : byGh === false && ref && hasTarget ? 'no' : 'unconfirmed'
  }
  return { exists: ref !== null, worktree: wt?.path ?? null, dirty, ahead, merged }
}

export async function fetch(repo: string): Promise<void> {
  await gitOk(repo, ['fetch', '--quiet'])
}
