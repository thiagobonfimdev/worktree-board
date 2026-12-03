import { buildBoard } from '../core/board'
import { checkNewTask, parseTask, withEdit, withLane, withPendingDone } from '../core/taskfile'
import { lanesOf, type Board, type CommandBody, type GitState, type TaskResult, type Workspace } from '../core/types'
import { joinPath, readText, type FsLike } from './fs'
import { branchState, listWorktrees, type GitCache, type LocalWorktree, type MergedCheck } from './git'

export async function readTasks(fs: FsLike, dir: string, laneIds?: string[]): Promise<TaskResult[]> {
  const names = (await fs.readdir(dir)).filter((n) => n.toLowerCase().endsWith('.md') && n.toLowerCase() !== 'readme.md').sort()
  return Promise.all(
    names.map(async (file) => {
      try {
        return parseTask(file, await readText(fs, joinPath(dir, file)), laneIds)
      } catch (e) {
        return { ok: false as const, file, error: (e as Error).message }
      }
    }),
  )
}

/** Board from the task files only, keeping the git info of `prev` (the last published board): quick paint while git is read again. */
export function tasksOnlyBoard(ws: Workspace, tasks: TaskResult[], prev?: Board): Board {
  const git: GitState = Object.fromEntries(ws.repos.map((r) => [r.name, { name: r.name, worktrees: [], branches: {} }]))
  for (const c of prev?.cards ?? []) for (const b of c.branches) if (b.state && git[b.repo]) git[b.repo].branches[b.branch] = b.state
  const board = buildBoard(tasks, git)
  return prev ? { ...board, orphans: prev.orphans, repoErrors: prev.repoErrors } : board
}

/** Reads every task file and the git state of the branches they name. */
export async function scanWorkspace(
  fs: FsLike, ws: Workspace, mergedByPr?: MergedCheck, cache: GitCache = {},
  onProgress?: (p: { tasks?: TaskResult[]; done: number; total: number }) => void,
): Promise<{ board: Board; rootPath?: string }> {
  const tasks = await readTasks(fs, ws.tasksDir, laneIdsOf(ws))
  let rootPath = ws.rootPath
  const git: GitState = {}
  const wts: Record<string, LocalWorktree[]> = {}
  for (const r of ws.repos) {
    try {
      const res = await listWorktrees(fs, r.path, rootPath)
      rootPath ??= res.rootPath
      wts[r.name] = res.worktrees
      git[r.name] = { name: r.name, worktrees: res.worktrees.map(({ path, branch, head, main }) => ({ path, branch, head, main })), branches: {} }
    } catch (e) {
      git[r.name] = { name: r.name, worktrees: [], branches: {}, error: `não consegui ler ${r.path}/.git (${(e as Error).message})` }
    }
  }
  const seen = new Set<string>()
  const wanted = tasks.flatMap((t) => (t.ok ? t.branches : [])).filter((b) => {
    const k = `${b.repo}\0${b.branch}`
    return git[b.repo] && !git[b.repo].error && !seen.has(k) && seen.add(k)
  })
  let done = 0
  onProgress?.({ tasks, done, total: wanted.length })
  await Promise.all(
    wanted.map(async (b) => {
      const repo = ws.repos.find((r) => r.name === b.repo)!
      git[b.repo].branches[b.branch] = await branchState(fs, repo.path, b.branch, b.target, wts[b.repo], mergedByPr, cache)
      onProgress?.({ done: ++done, total: wanted.length })
    }),
  )
  return { board: buildBoard(tasks, git), rootPath }
}

export const TRASH_DIR = '.excluidas'
const laneIdsOf = (ws: Workspace) => lanesOf(ws).map((l) => l.id)

/** Applies a change to the tasks folder: lane / pending touch only that value; createTask never overwrites. */
export async function applyChange(fs: FsLike, ws: Workspace, c: CommandBody): Promise<void> {
  if (!/^[^/\\]+\.md$/i.test(c.file)) throw new Error(`arquivo inválido: ${c.file}`)
  const path = joinPath(ws.tasksDir, c.file)
  if (c.type === 'createTask') {
    const problem = checkNewTask(c.file, c.content, laneIdsOf(ws))
    if (problem) throw new Error(problem)
    if (await fs.stat(path)) throw new Error(`a task ${c.file} já existe`)
    return fs.writeFile(path, c.content)
  }
  const text = await readText(fs, path)
  if (c.type === 'deleteTask') {
    // recoverable: the copy goes to .excluidas/ (not read as a task) before the file is removed
    const trash = joinPath(ws.tasksDir, TRASH_DIR)
    await fs.mkdir(trash)
    await fs.writeFile(joinPath(trash, c.file.replace(/\.md$/i, `.${Date.now()}.md`)), text)
    return fs.remove(path)
  }
  await fs.writeFile(path,
    c.type === 'setLane' ? withLane(text, c.lane, laneIdsOf(ws))
      : c.type === 'editTask' ? withEdit(text, c, c.baseBody, laneIdsOf(ws))
        : withPendingDone(text, c.index, c.done))
}
