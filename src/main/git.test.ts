import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listWorktrees, branchState, fetch, setGhCommand } from './git'

const g = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' })
const commit = (cwd: string, file: string) => {
  writeFileSync(join(cwd, file), file)
  g(cwd, 'add', file)
  g(cwd, 'commit', '-qm', file)
}

// origin (bare) ← repo clonado com worktree. Branches:
//   merged: mergeada em origin/main com merge normal
//   squashed: conteúdo entrou por squash (grafo não mostra)
//   open: não mergeada, com worktree sujo
let root: string, repo: string, wt: string
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'wb-git-')))
  const origin = join(root, 'origin.git')
  const seed = join(root, 'seed')
  g(root, 'init', '-q', '--bare', '-b', 'main', origin)
  g(root, 'init', '-q', '-b', 'main', seed)
  for (const [k, v] of [['user.email', 't@t'], ['user.name', 't'], ['commit.gpgsign', 'false']]) g(seed, 'config', k, v)
  commit(seed, 'a.txt')
  g(seed, 'checkout', '-qb', 'merged')
  commit(seed, 'b.txt')
  g(seed, 'checkout', '-q', 'main')
  g(seed, 'merge', '-q', '--no-ff', '-m', 'merge', 'merged')
  g(seed, 'checkout', '-qb', 'squashed')
  commit(seed, 'c.txt')
  g(seed, 'checkout', '-q', 'main')
  g(seed, 'merge', '-q', '--squash', 'squashed')
  g(seed, 'commit', '-qm', 'squash')
  g(seed, 'remote', 'add', 'origin', origin)
  g(seed, 'push', '-q', 'origin', 'main', 'merged', 'squashed')

  repo = join(root, 'repo')
  g(root, 'clone', '-q', origin, repo)
  for (const [k, v] of [['user.email', 't@t'], ['user.name', 't'], ['commit.gpgsign', 'false']]) g(repo, 'config', k, v)
  wt = join(root, 'repo-open')
  g(repo, 'worktree', 'add', '-q', '-b', 'open', wt)
  commit(wt, 'd.txt')
  writeFileSync(join(wt, 'sujo.txt'), 'x')
  g(repo, 'worktree', 'add', '-q', '--detach', join(root, 'repo-detached'))
})
beforeEach(() => setGhCommand(join(root, 'nao-existe-gh')))

describe('git', () => {
  it('listWorktrees', async () => {
    const list = await listWorktrees(repo)
    expect(list[0]).toMatchObject({ branch: 'main', main: true, path: repo })
    const rest = list.slice(1).map((w) => [w.branch, w.main, w.path]).sort()
    expect(rest).toEqual([['open', false, wt], [null, false, join(root, 'repo-detached')]].sort())
  })
  it('branch mergeada por merge normal', async () => {
    expect(await branchState(repo, 'merged', 'main')).toEqual({ exists: true, worktree: null, dirty: false, ahead: 0, merged: 'yes' })
  })
  it('branch aberta com worktree sujo, sem gh = não confirmado', async () => {
    expect(await branchState(repo, 'open', 'main')).toEqual({ exists: true, worktree: wt, dirty: true, ahead: 1, merged: 'unconfirmed' })
  })
  it('squash sem gh = não confirmado; com gh = sim/não', async () => {
    expect((await branchState(repo, 'squashed', 'main')).merged).toBe('unconfirmed')
    // gh falso: node -e imprime [{"number":1}] só para a branch squashed
    const fake = 'const b=process.argv[process.argv.indexOf("--head")+1];console.log(b==="squashed"?"[{\\"number\\":1}]":"[]")'
    setGhCommand(process.execPath, ['-e', fake, '--'])
    expect((await branchState(repo, 'squashed', 'main')).merged).toBe('yes')
    expect((await branchState(repo, 'open', 'main')).merged).toBe('no')
  })
  it('branch inexistente e alvo inexistente', async () => {
    expect(await branchState(repo, 'nada', 'main')).toEqual({ exists: false, worktree: null, dirty: false, ahead: null, merged: 'unconfirmed' })
    expect((await branchState(repo, 'merged', 'development')).merged).toBe('unconfirmed')
  })
  it('sem target não calcula merge', async () => {
    expect(await branchState(repo, 'open')).toMatchObject({ exists: true, ahead: null, merged: 'unconfirmed' })
  })
  it('fetch e erro em pasta que não é repo', async () => {
    await expect(fetch(repo)).resolves.toBeUndefined()
    await expect(listWorktrees(root)).rejects.toThrow()
  })
})
