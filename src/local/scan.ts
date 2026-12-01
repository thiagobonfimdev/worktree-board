import { buildBoard } from '../core/board'
import { parseTask, withLane, withPendingDone } from '../core/taskfile'
import type { Board, CommandBody, GitState, TaskResult, Workspace } from '../core/types'
import { joinPath, readText, type FsLike } from './fs'
import { branchState, listWorktrees, type GitCache, type LocalWorktree, type MergedCheck } from './git'

export async function readTasks(fs: FsLike, dir: string): Promise<TaskResult[]> {
  const names = (await fs.readdir(dir)).filter((n) => n.toLowerCase().endsWith('.md') && n.toLowerCase() !== 'readme.md').sort()
  return Promise.all(
    names.map(async (file) => {
      try {
        return parseTask(file, await readText(fs, joinPath(dir, file)))
      } catch (e) {
        return { ok: false as const, file, error: (e as Error).message }
      }
    }),
  )
}

/** Reads every task file and the git state of the branches they name. */
export async function scanWorkspace(fs: FsLike, ws: Workspace, mergedByPr?: MergedCheck, cache: GitCache = {}): Promise<{ board: Board; rootPath?: string }> {
  const tasks = await readTasks(fs, ws.tasksDir)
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
  const wanted = tasks.flatMap((t) => (t.ok ? t.branches : []))
  await Promise.all(
    wanted.map(async (b) => {
      const repo = ws.repos.find((r) => r.name === b.repo)
      const rg = git[b.repo]
      if (!repo || !rg || rg.error || rg.branches[b.branch]) return
      rg.branches[b.branch] = await branchState(fs, repo.path, b.branch, b.target, wts[b.repo], mergedByPr, cache)
    }),
  )
  return { board: buildBoard(tasks, git), rootPath }
}

/** Applies a lane / pending change to the task file, touching only that value. */
export async function applyChange(fs: FsLike, ws: Workspace, c: CommandBody): Promise<void> {
  if (!/^[^/\\]+\.md$/i.test(c.file)) throw new Error(`arquivo inválido: ${c.file}`)
  const path = joinPath(ws.tasksDir, c.file)
  const text = await readText(fs, path)
  await fs.writeFile(path, c.type === 'setLane' ? withLane(text, c.lane) : withPendingDone(text, c.index, c.done))
}
