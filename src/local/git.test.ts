import { describe, it, expect, beforeAll } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, appendFileSync, realpathSync, readFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nodeFs } from './nodefs'
import { branchState, guessRoot, isDirty, listWorktrees, parseIndex } from './git'
import { scanWorkspace, applyChange, readTasks, tasksOnlyBoard } from './scan'
import type { Task, Workspace } from '../core/types'
import { newTaskFile, parseTask } from '../core/taskfile'

const g = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' })
const commit = (cwd: string, file: string) => {
  writeFileSync(join(cwd, file), file)
  g(cwd, 'add', file)
  g(cwd, 'commit', '-qm', file)
}
const cfg = (cwd: string) => {
  for (const [k, v] of [['user.email', 't@t'], ['user.name', 't'], ['commit.gpgsign', 'false']]) g(cwd, 'config', k, v)
}

// root/
//   origin.git            bare remote
//   repo/                 clone, on main
//   repo/worktrees/open   linked worktree on branch "open" (1 commit ahead, tracked file edited)
//   repo-clean/           linked worktree on branch "merged" (clean), outside repo/
//   repo-detached/        detached worktree
//   tasks/T-1.md
// branches: merged (merge commit into main), squashed (squash into main), open (not merged)
let root: string
const repo = 'repo'
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'wb-git-')))
  const origin = join(root, 'origin.git')
  const seed = join(root, 'seed')
  g(root, 'init', '-q', '--bare', '-b', 'main', origin)
  g(root, 'init', '-q', '-b', 'main', seed)
  cfg(seed)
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
  g(seed, 'gc', '-q') // objects in a packfile, like real repos

  g(root, 'clone', '-q', origin, repo)
  cfg(join(root, repo))
  g(join(root, repo), 'worktree', 'add', '-q', '-b', 'open', 'worktrees/open')
  const open = join(root, repo, 'worktrees/open')
  commit(open, 'd.txt')
  appendFileSync(join(open, 'a.txt'), ' edited')
  g(join(root, repo), 'worktree', 'add', '-q', join(root, 'repo-clean'), 'merged')
  g(join(root, repo), 'worktree', 'add', '-q', '--detach', join(root, 'repo-detached'))
  // ignored stuff never makes a worktree dirty
  writeFileSync(join(root, repo, '.git', 'info', 'exclude'), 'node_modules/\n*.log\n')
  mkdirSync(join(root, 'repo-clean', 'node_modules', 'pkg'), { recursive: true })
  writeFileSync(join(root, 'repo-clean', 'node_modules', 'pkg', 'index.js'), 'x')
  writeFileSync(join(root, 'repo-clean', 'debug.log'), 'x')
  mkdirSync(join(root, 'tasks'))
  writeFileSync(join(root, 'tasks', 'T-1.md'), '---\nkey: T-1\ntitle: t\nlane: done\nbranches:\n  - repo: app\n    branch: open\n    target: main\n---\nbody\n')
})

describe('git no navegador (via FsLike)', () => {
  it('guessRoot', () => {
    expect(guessRoot('repo', '/home/u/ws/repo/worktrees/x')).toBe('/home/u/ws')
    expect(guessRoot('repo', 'C:\\ws\\repo\\wt\\x')).toBe('C:/ws')
    expect(guessRoot('repo', '/home/u/other/x')).toBeUndefined()
  })

  it('listWorktrees descobre o caminho da pasta e marca o que está fora', async () => {
    const { worktrees, rootPath } = await listWorktrees(nodeFs(root), repo)
    expect(rootPath).toBe(root)
    expect(worktrees[0]).toMatchObject({ main: true, branch: 'main', rel: 'repo', path: `${root}/repo` })
    const byBranch = Object.fromEntries(worktrees.slice(1).map((w) => [w.branch ?? 'detached', w.rel]))
    expect(byBranch).toEqual({ open: 'repo/worktrees/open', merged: 'repo-clean', detached: 'repo-detached' })
  })

  it('índice do git é lido', async () => {
    const entries = parseIndex(readFileSync(join(root, repo, '.git', 'index')))!
    expect(entries.map((e) => e.path)).toEqual(['a.txt', 'b.txt', 'c.txt'])
  })

  it('branch mergeada por merge normal, worktree limpo', async () => {
    const fs = nodeFs(root)
    const { worktrees } = await listWorktrees(fs, repo)
    expect(await branchState(fs, repo, 'merged', 'main', worktrees)).toEqual({ exists: true, worktree: `${root}/repo-clean`, dirty: false, ahead: 0, merged: 'yes' })
  })

  it('branch aberta com arquivo editado: suja, 1 à frente; sem checagem de PR = não confirmado', async () => {
    const fs = nodeFs(root)
    const { worktrees } = await listWorktrees(fs, repo)
    expect(await branchState(fs, repo, 'open', 'main', worktrees)).toEqual({
      exists: true, worktree: `${root}/repo/worktrees/open`, dirty: true, ahead: 1, merged: 'unconfirmed',
    })
  })

  it('squash: só a checagem de PR confirma', async () => {
    const fs = nodeFs(root)
    const { worktrees } = await listWorktrees(fs, repo)
    expect((await branchState(fs, repo, 'squashed', 'main', worktrees)).merged).toBe('unconfirmed')
    const pr = async (_r: string, b: string) => b === 'squashed'
    expect((await branchState(fs, repo, 'squashed', 'main', worktrees, pr)).merged).toBe('yes')
    expect((await branchState(fs, repo, 'open', 'main', worktrees, pr)).merged).toBe('no')
  })

  it('arquivo novo não ignorado deixa sujo; ignorado não', async () => {
    const fs = nodeFs(root)
    const { worktrees } = await listWorktrees(fs, repo)
    const detached = worktrees.find((w) => w.rel === 'repo-detached')!
    expect(await isDirty(fs, detached, 'repo/.git')).toBe(false)
    mkdirSync(join(root, 'repo-detached', 'novo'))
    writeFileSync(join(root, 'repo-detached', 'novo', 'arquivo.txt'), 'x')
    expect(await isDirty(fs, detached, 'repo/.git')).toBe(true)
    writeFileSync(join(root, 'repo-detached', 'app.log'), 'x')
    expect(await isDirty(fs, worktrees.find((w) => w.rel === 'repo-clean')!, 'repo/.git')).toBe(false)
  })

  it('branch e alvo inexistentes', async () => {
    const fs = nodeFs(root)
    const { worktrees } = await listWorktrees(fs, repo)
    expect(await branchState(fs, repo, 'nada', 'main', worktrees)).toEqual({ exists: false, worktree: null, dirty: false, ahead: null, merged: 'unconfirmed' })
    expect((await branchState(fs, repo, 'merged', 'development', worktrees)).merged).toBe('unconfirmed')
  })

  it('tasksOnlyBoard mantém o git do board anterior', async () => {
    const fs = nodeFs(root)
    const ws: Workspace = { id: 'w', name: 'w', owner: 'u', ownerEmail: 'u@x', members: {}, memberEmails: [], tasksDir: 'tasks', repos: [{ name: 'app', path: 'repo' }] }
    const { board } = await scanWorkspace(fs, ws)
    const quick = tasksOnlyBoard(ws, await readTasks(fs, 'tasks'), board)
    expect(quick.cards.map((c) => c.branches.map((b) => b.state))).toEqual(board.cards.map((c) => c.branches.map((b) => b.state)))
    expect(quick.orphans).toEqual(board.orphans)
  })

  it('scanWorkspace monta o board e applyChange grava só o valor', async () => {
    const fs = nodeFs(root)
    const ws: Workspace = { id: 'w', name: 'w', owner: 'u', ownerEmail: 'u@x', members: {}, memberEmails: [], tasksDir: 'tasks', repos: [{ name: 'app', path: 'repo' }] }
    const { board, rootPath } = await scanWorkspace(fs, ws)
    expect(rootPath).toBe(root)
    expect(board.cards[0].warnings).toEqual(['lane done, mas o worktree de app:open tem mudanças não commitadas'])
    expect(board.orphans.map((o) => o.branch)).toEqual(['merged', null])
    const before = readFileSync(join(root, 'tasks', 'T-1.md'), 'utf8')
    await applyChange(fs, ws, { type: 'setLane', file: 'T-1.md', lane: 'tested' })
    expect(readFileSync(join(root, 'tasks', 'T-1.md'), 'utf8')).toBe(before.replace('lane: done', 'lane: tested'))
    await expect(applyChange(fs, ws, { type: 'setLane', file: '../x.md', lane: 'done' })).rejects.toThrow(/inválido/)
    const content = newTaskFile({ key: 'T-2', title: 'nova', lane: 'todo' })
    await applyChange(fs, ws, { type: 'createTask', file: 'T-2.md', content })
    expect(readFileSync(join(root, 'tasks', 'T-2.md'), 'utf8')).toBe(content)
    await expect(applyChange(fs, ws, { type: 'createTask', file: 'T-1.md', content: newTaskFile({ key: 'T-1', title: 'x', lane: 'todo' }) })).rejects.toThrow(/já existe/)
    expect(readFileSync(join(root, 'tasks', 'T-1.md'), 'utf8')).toBe(before.replace('lane: done', 'lane: tested'))

    // raias próprias do workspace: o arquivo com lane fora da lista vira erro, e só ids da lista são gravados
    const custom: Workspace = { ...ws, lanes: [{ id: 'tested', label: 'Testado' }, { id: 'review', label: 'Revisão' }] }
    const res = await scanWorkspace(fs, custom)
    expect(res.board.cards.map((c) => c.task.key)).toEqual(['T-1'])
    expect(res.board.errors.map((e) => e.file)).toEqual(['T-2.md'])
    await applyChange(fs, custom, { type: 'setLane', file: 'T-1.md', lane: 'review' })
    expect(readFileSync(join(root, 'tasks', 'T-1.md'), 'utf8')).toBe(before.replace('lane: done', 'lane: review'))
    await expect(applyChange(fs, custom, { type: 'setLane', file: 'T-1.md', lane: 'done' })).rejects.toThrow(/inválido/)
    // edição e exclusão (vai para .excluidas, não some)
    const t2 = readFileSync(join(root, 'tasks', 'T-2.md'), 'utf8')
    const body = (parseTask('T-2.md', t2) as Task).body
    await applyChange(fs, ws, { type: 'editTask', file: 'T-2.md', title: 'nova: editada', cycle: '7', taskType: 'db', body: '\noi\n', baseBody: body })
    const edited = parseTask('T-2.md', readFileSync(join(root, 'tasks', 'T-2.md'), 'utf8')) as Task
    expect([edited.title, edited.cycle, edited.type, edited.body]).toEqual(['nova: editada', '7', 'db', '\noi\n'])
    await expect(applyChange(fs, ws, { type: 'editTask', file: 'T-2.md', title: 'x', cycle: '', taskType: '', body: '', baseBody: body })).rejects.toThrow(/mudou/)
    const beforeDelete = readFileSync(join(root, 'tasks', 'T-2.md'), 'utf8')
    await applyChange(fs, ws, { type: 'deleteTask', file: 'T-2.md' })
    expect(existsSync(join(root, 'tasks', 'T-2.md'))).toBe(false)
    const trash = readdirSync(join(root, 'tasks', '.excluidas'))
    expect(trash).toHaveLength(1)
    expect(readFileSync(join(root, 'tasks', '.excluidas', trash[0]), 'utf8')).toBe(beforeDelete)
    expect((await readTasks(fs, 'tasks')).map((t) => t.file)).toEqual(['T-1.md'])
    await expect(applyChange(fs, custom, { type: 'createTask', file: 'T-3.md', content: newTaskFile({ key: 'T-3', title: 'x', lane: 'todo' }) })).rejects.toThrow(/lane inválido/)
  })
})
