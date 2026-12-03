import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { User } from 'firebase/auth'
import { lanesOf, type BoardSnapshot, type Card, type Command, type CommandBody, type Lane, type TaskEdit, type Workspace } from '../core/types'
import { emailOf, finishCommand, publishBoard, sendCommand, updateWorkspace, watchBoard, watchCommands } from '../cloud/api'
import { HandleFs } from '../local/fs'
import type { GitCache } from '../local/git'
import { githubMergedCheck } from '../local/github'
import { askPermission, fsAccessSupported, githubToken, loadHandle, permission } from '../local/handles'
import { applyChange, readTasks, scanWorkspace, tasksOnlyBoard } from '../local/scan'
import { BoardView } from './BoardView'
import { Detail } from './Detail'
import { NewTask } from './NewTask'
import { parseTask } from '../core/taskfile'
import { cyclesOf, NO_CYCLE } from '../core/board'

const RESCAN_MS = 30_000

type Local = { state: 'none' } | { state: 'unsupported' } | { state: 'needs-permission'; handle: FileSystemDirectoryHandle } | { state: 'ready'; handle: FileSystemDirectoryHandle }

export function BoardPage({ ws, user, onError }: { ws: Workspace; user: User; onError: (m: string) => void }) {
  const isOwner = ws.owner === user.uid
  const canEdit = isOwner || ws.members[emailOf(user)] === 'editor'
  const [snap, setSnap] = useState<BoardSnapshot | null | undefined>(undefined)
  const [local, setLocal] = useState<Local>({ state: 'none' })
  const [scanning, setScanning] = useState<string | null>(null)
  const [cmds, setCmds] = useState<Command[]>([])
  const pending = useMemo(() => cmds.filter((c) => c.status === 'pending'), [cmds])
  const mountedAt = useRef(Date.now())
  const [openFile, setOpenFile] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  // the chosen cycle is remembered per workspace in this browser
  const cycleKey = `wb.cycle.${ws.id}`
  const [cycle, setCycle] = useState(() => {
    try { return localStorage.getItem(cycleKey) ?? '' } catch { return '' }
  })
  const chooseCycle = (c: string) => {
    setCycle(c)
    try { localStorage.setItem(cycleKey, c) } catch { /* private mode: not remembered */ }
  }
  const cache = useRef<GitCache>({})
  const wsRef = useRef(ws)
  wsRef.current = ws

  useEffect(() => watchBoard(ws.id, setSnap, (e) => onError(e.message)), [ws.id])
  useEffect(() => watchCommands(ws.id, user, isOwner, setCmds, (e) => onError(e.message)), [ws.id, isOwner])

  // owner: reopen the folder saved in this browser
  useEffect(() => {
    if (!isOwner) return
    if (!fsAccessSupported()) return setLocal({ state: 'unsupported' })
    loadHandle(ws.id).then(async (h) => {
      if (!h) return setLocal({ state: 'none' })
      setLocal({ state: (await permission(h)) === 'granted' ? 'ready' : 'needs-permission', handle: h })
    }, (e) => onError(e.message))
  }, [ws.id, isOwner])

  const handle = local.state === 'ready' ? local.handle : null

  const running = useRef(false)
  const again = useRef(false)
  // a quick publish landed during a scan: that scan read the files before the change, so it must not publish
  const stale = useRef(false)
  const snapRef = useRef(snap)
  snapRef.current = snap
  const scan = useCallback(async () => {
    if (!handle) return
    if (running.current) {
      again.current = true // a change landed mid-scan: read again when this one ends
      return
    }
    const w = wsRef.current
    if (!w.tasksDir) return onError('Escolha a pasta de tasks em Configurar.')
    running.current = true
    stale.current = false
    setScanning('Lendo tasks…')
    try {
      const fs = new HandleFs(handle)
      const by = emailOf(user)
      const { board, rootPath } = await scanWorkspace(fs, w, githubMergedCheck(fs, githubToken.get()), cache.current, (p) => {
        // first visit: show the cards right away, git info arrives with the full scan
        if (p.tasks && !snapRef.current) publishBoard(w.id, { board: tasksOnlyBoard(w, p.tasks), scannedAt: Date.now(), scannedBy: by }).catch(() => {})
        setScanning(`Lendo git… ${p.done}/${p.total} branches`)
      })
      if (!stale.current) await publishBoard(w.id, { board, scannedAt: Date.now(), scannedBy: by })
      if (rootPath && rootPath !== w.rootPath) await updateWorkspace(w.id, { rootPath })
      onError('')
    } catch (e) {
      onError(`Leitura da pasta local: ${(e as Error).message}`)
    } finally {
      running.current = false
      setScanning(null)
      if (again.current) {
        again.current = false
        setTimeout(() => scanRef.current(), 0)
      }
    }
  }, [handle])
  const scanRef = useRef(scan)
  scanRef.current = scan

  // owner with access: scan now, then every minute while the tab is visible
  const lanes = lanesOf(ws)
  const scanKey = `${ws.tasksDir}|${ws.repos.map((r) => r.path).join(',')}|${lanes.map((l) => l.id).join(',')}`
  useEffect(() => {
    if (!handle) return
    scan()
    const t = setInterval(() => document.visibilityState === 'visible' && scan(), RESCAN_MS)
    // coming back to the tab (after editing a worktree) reads the folder again right away
    let last = Date.now()
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < 5_000) return
      last = Date.now()
      scan()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [handle, scanKey])

  // after a change: publish right away from the task files (fast), keeping the last git info; the full scan comes next
  const quickPublish = async () => {
    if (!handle) return
    const w = wsRef.current
    const tasks = await readTasks(new HandleFs(handle), w.tasksDir, lanesOf(w).map((l) => l.id))
    stale.current = true
    await publishBoard(w.id, { board: tasksOnlyBoard(w, tasks, snapRef.current?.board), scannedAt: Date.now(), scannedBy: emailOf(user) })
  }
  const quickRef = useRef(quickPublish)
  quickRef.current = quickPublish

  const apply = useCallback(async (body: CommandBody) => {
    if (!handle) throw new Error('Pasta local não conectada')
    await applyChange(new HandleFs(handle), wsRef.current, body)
  }, [handle])

  // owner: apply the changes editors asked for, then republish
  const busy = useRef(new Set<string>())
  useEffect(() => {
    if (!isOwner || !handle) return
    const todo = pending.filter((c) => !busy.current.has(c.id))
    if (!todo.length) return
    todo.forEach((c) => busy.current.add(c.id))
    ;(async () => {
      for (const c of todo) {
        try {
          await apply(c)
          await finishCommand(ws.id, c.id)
        } catch (e) {
          await finishCommand(ws.id, c.id, (e as Error).message).catch(() => {})
        }
      }
      await quickRef.current().catch(() => {})
      await scanRef.current()
    })()
  }, [pending, isOwner, handle])

  const change = async (body: CommandBody) => {
    if (isOwner) {
      await apply(body)
      await quickPublish()
      scan()
    } else {
      await sendCommand(ws.id, user, body)
    }
  }
  const onMove = (file: string, lane: Lane) => change({ type: 'setLane', file, lane })
  const onToggle = (file: string, index: number, done: boolean) => change({ type: 'setPendingDone', file, index, done })
  const onCreate = (file: string, content: string) => change({ type: 'createTask', file, content })
  const onEdit = (file: string, e: TaskEdit, baseBody: string) => change({ type: 'editTask', file, ...e, baseBody })
  const onDelete = (file: string) => change({ type: 'deleteTask', file })

  // my new tasks until they reach the published board: waiting for the owner's tab, or written and waiting for the next publish
  const recent = (c: Command) => (c.createdAt?.toMillis() ?? Date.now()) > Date.now() - 10 * 60_000
  const waiting: Card[] = cmds.flatMap((c) => {
    if (c.type !== 'createTask' || c.status === 'error' || (c.status === 'done' && !recent(c))) return []
    if (snap?.board.cards.some((x) => x.task.file === c.file)) return []
    const t = parseTask(c.file, c.content, lanes.map((l) => l.id))
    const note = c.status === 'pending' ? `aguardando ${ws.ownerEmail} abrir o board para criar o arquivo` : 'arquivo criado; entra no board na próxima leitura da pasta'
    return t.ok ? [{ task: t, branches: [], openPending: [], warnings: [note], highlight: false }] : []
  })
  const failed = isOwner ? [] : cmds.filter((c) => c.status === 'error' && (c.createdAt?.toMillis() ?? 0) > mountedAt.current)
  // my deletions hide the card right away; the owner's tab moves the file later
  const deleting = new Set(pending.flatMap((c) => (c.type === 'deleteTask' ? [c.file] : [])))
  const board = snap?.board && (waiting.length || deleting.size
    ? { ...snap.board, cards: [...snap.board.cards.filter((c) => !deleting.has(c.task.file)), ...waiting] } : snap.board)
  // a remembered cycle with no task left falls back to all
  const shownCycle = cycle && cycle !== NO_CYCLE && !board?.cards.some((c) => c.task.cycle === cycle) ? '' : cycle
  const openCard = board?.cards.find((c: Card) => c.task.file === openFile)
  const ownerCanChange = !isOwner || handle !== null

  return (
    <>
      {isOwner && <LocalBar local={local} scanning={scanning} onGrant={async () => {
        if (local.state !== 'needs-permission') return
        if ((await askPermission(local.handle)) === 'granted') setLocal({ state: 'ready', handle: local.handle })
      }} onScan={scan} />}
      {!isOwner && pending.length > 0 && (
        <div className="banner info">{pending.length} mudança(s) suas aguardando {ws.ownerEmail} abrir o board para gravar nos arquivos.</div>
      )}
      {failed.map((c) => <div key={c.id} className="banner error">Não deu para gravar {c.file}: {c.error}</div>)}
      {snap && (
        <div className="snapinfo muted small">
          Atualizado {new Date(snap.scannedAt).toLocaleString('pt-BR')} pela pasta de {snap.scannedBy}
          {!canEdit && ' · você tem acesso só de leitura'}
        </div>
      )}
      {board && canEdit && ownerCanChange && (
        <div className="toolbar row">
          <button className="primary" onClick={() => setCreating(true)}>+ Nova task</button>
        </div>
      )}
      {creating && board && (
        <NewTask lanes={lanes} cycles={cyclesOf(board.cards)} cycle={shownCycle === NO_CYCLE ? '' : shownCycle} existingKeys={new Set(board.cards.map((c) => c.task.key.toLowerCase()))} onCreate={onCreate} onClose={() => setCreating(false)} />
      )}
      {snap === undefined ? (
        <p className="pad muted">Carregando…</p>
      ) : !board ? (
        <p className="pad muted">
          {isOwner ? 'Ainda sem board publicado. Conecte a pasta local em Configurar.' : `${ws.ownerEmail} ainda não publicou o board deste workspace.`}
        </p>
      ) : (
        <BoardView board={board} lanes={lanes} cycle={shownCycle} onCycle={chooseCycle} repos={ws.repos.map((r) => r.name)} canEdit={canEdit && ownerCanChange} onMove={onMove} onError={onError} onOpen={(c) => setOpenFile(c.task.file)} />
      )}
      {openCard && (
        <Detail card={openCard} lanes={lanes} canEdit={canEdit && ownerCanChange} onToggle={onToggle} onEdit={onEdit} onDelete={onDelete} onClose={() => setOpenFile(null)} onError={onError} />
      )}
    </>
  )
}

function LocalBar({ local, scanning, onGrant, onScan }: { local: Local; scanning: string | null; onGrant: () => void; onScan: () => void }) {
  if (local.state === 'unsupported')
    return <div className="banner error">Este navegador não lê pastas locais: o board fica só leitura. Use Chrome ou Edge para atualizar.</div>
  if (local.state === 'none') return <div className="banner info">Nenhuma pasta local neste navegador. Escolha em Configurar para publicar o board.</div>
  if (local.state === 'needs-permission')
    return (
      <div className="banner info row">
        O navegador precisa liberar a pasta <code>{local.handle.name}</code>.
        <button className="primary" onClick={onGrant}>Liberar acesso</button>
        <span className="muted small">Escolha "Permitir em todas as visitas" para não perguntar de novo.</span>
      </div>
    )
  return (
    <div className="localbar row">
      <span className="dot-ok" /> Pasta <code>{local.handle.name}</code> conectada
      <button onClick={onScan} disabled={!!scanning}>{scanning ?? 'Atualizar'}</button>
      <span className="muted small">Relê a cada 30 s e sempre que você volta para esta aba. O site não roda git fetch: faça no terminal quando quiser o remoto em dia.</span>
    </div>
  )
}
