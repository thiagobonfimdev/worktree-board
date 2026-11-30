import { app, BrowserWindow, dialog, ipcMain, Menu, clipboard, shell } from 'electron'
import { join, resolve, relative, isAbsolute } from 'node:path'
import { watch, type FSWatcher } from 'node:fs'
import { readWorkspaces, writeWorkspaces } from './config'
import { readTasks, setLane, setPendingDone } from './tasks'
import { buildBoard } from './board'
import { branchState, fetch, listWorktrees } from './git'
import type { Board, GitState, Lane, TaskResult, Workspace } from '../shared/types'

const configFile = () => join(app.getPath('userData'), 'workspaces.json')
let win: BrowserWindow | null = null
let watcher: FSWatcher | null = null

async function workspace(id: string): Promise<Workspace> {
  const ws = (await readWorkspaces(configFile())).find((w) => w.id === id)
  if (!ws) throw new Error(`Workspace ${id} não existe`)
  return ws
}

// O renderer só pode escrever em .md dentro de uma pasta de tasks cadastrada.
async function assertTaskFile(file: string) {
  const ok = (await readWorkspaces(configFile())).some((w) => {
    const rel = relative(resolve(w.tasksDir), resolve(file))
    return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel) && !/[\\/]/.test(rel) && rel.toLowerCase().endsWith('.md')
  })
  if (!ok) throw new Error(`Arquivo fora das pastas de tasks: ${file}`)
}

function watchTasks(dir: string) {
  watcher?.close()
  let timer: NodeJS.Timeout | undefined
  try {
    watcher = watch(dir, () => {
      clearTimeout(timer)
      timer = setTimeout(() => win?.webContents.send('tasks-changed'), 200)
    })
  } catch {
    watcher = null
  }
}

// Estado git por workspace; refresh = git fetch + recalcula. Branch nova numa task é calculada sob demanda.
const gitCache = new Map<string, GitState>()

async function gitState(ws: Workspace, tasks: TaskResult[], refresh: boolean): Promise<GitState> {
  let state = refresh ? undefined : gitCache.get(ws.id)
  if (!state) {
    state = {}
    await Promise.all(
      ws.repos.map(async (r) => {
        try {
          if (refresh) await fetch(r.path).catch(() => {}) // sem rede: segue com o que tem
          state![r.name] = { name: r.name, worktrees: await listWorktrees(r.path), branches: {} }
        } catch (e) {
          state![r.name] = { name: r.name, worktrees: [], branches: {}, error: (e as Error).message }
        }
      }),
    )
    gitCache.set(ws.id, state)
  }
  const wanted = tasks.flatMap((t) => (t.ok ? t.branches : []))
  await Promise.all(
    wanted.map(async (b) => {
      const repo = ws.repos.find((r) => r.name === b.repo)
      const rg = state![b.repo]
      if (!repo || !rg || rg.error || rg.branches[b.branch]) return
      rg.branches[b.branch] = await branchState(repo.path, b.branch, b.target, rg.worktrees)
    }),
  )
  return state
}

async function loadBoard(id: string, refreshGit: boolean): Promise<Board> {
  const ws = await workspace(id)
  watchTasks(ws.tasksDir)
  const tasks = await readTasks(ws.tasksDir)
  return buildBoard(tasks, await gitState(ws, tasks, refreshGit))
}

ipcMain.handle('listWorkspaces', () => readWorkspaces(configFile()))
ipcMain.handle('saveWorkspaces', (_e, ws: Workspace[]) => {
  gitCache.clear()
  return writeWorkspaces(configFile(), ws)
})
ipcMain.handle('pickDirectory', async () => {
  const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory'] })
  return r.canceled ? null : r.filePaths[0]
})
ipcMain.handle('loadBoard', (_e, id: string, refreshGit: boolean) => loadBoard(id, refreshGit))
ipcMain.handle('setLane', async (_e, file: string, lane: Lane) => {
  await assertTaskFile(file)
  await setLane(file, lane)
})
ipcMain.handle('setPendingDone', async (_e, file: string, index: number, done: boolean) => {
  await assertTaskFile(file)
  await setPendingDone(file, index, done)
})

app.whenReady().then(() => {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    backgroundColor: '#111420',
    title: 'Worktree Board',
    icon: join(app.getAppPath(), 'resources/icon.png'), // window/taskbar icon on Linux and Windows
    webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  })
  // links do Markdown abrem no navegador do sistema, nunca dentro do app
  const external = (url: string) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url)
  }
  // right-click menu: Electron has none by default
  win.webContents.on('context-menu', (_e, p) => {
    const items: Electron.MenuItemConstructorOptions[] = p.isEditable
      ? [{ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { type: 'separator' }, { role: 'selectAll' }]
      : [{ role: 'copy', enabled: p.selectionText.length > 0 }, { role: 'selectAll' }]
    if (p.linkURL) items.unshift({ label: 'Copiar link', click: () => clipboard.writeText(p.linkURL) }, { type: 'separator' })
    Menu.buildFromTemplate(items).popup({ window: win! })
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    external(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win!.webContents.getURL()) {
      e.preventDefault()
      external(url)
    }
  })
  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else win.loadFile(join(__dirname, '../renderer/index.html'))
})
app.on('window-all-closed', () => app.quit())
