import { useCallback, useEffect, useState } from 'react'
import type { Board, Workspace } from '../shared/types'
import { Workspaces } from './Workspaces'
import { BoardView } from './BoardView'
import { Detail } from './Detail'

export function App() {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [current, setCurrent] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [board, setBoard] = useState<Board | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [openFile, setOpenFile] = useState<string | null>(null)

  useEffect(() => {
    window.api.listWorkspaces().then((ws) => {
      setWorkspaces(ws)
      setCurrent(ws[0]?.id ?? null)
      if (!ws.length) setEditing(true)
    })
  }, [])

  const load = useCallback(
    async (refreshGit: boolean) => {
      if (!current) return setBoard(null)
      setLoading(true)
      try {
        setBoard(await window.api.loadBoard(current, refreshGit))
        setError(null)
      } catch (e) {
        setError((e as Error).message)
      } finally {
        setLoading(false)
      }
    },
    [current],
  )

  useEffect(() => {
    load(false)
  }, [load])
  useEffect(() => window.api.onTasksChanged(() => load(false)), [load])

  const save = async (ws: Workspace[]) => {
    await window.api.saveWorkspaces(ws)
    setWorkspaces(ws)
    if (!ws.some((w) => w.id === current)) setCurrent(ws[0]?.id ?? null)
    else load(false)
  }

  // o detalhe segue o board: depois de marcar pendência o watcher recarrega e o card atualiza
  const openCard = board?.cards.find((c) => c.task.file === openFile)
  const repos = workspaces.find((w) => w.id === current)?.repos.map((r) => r.name) ?? []

  return (
    <div className="app">
      <header className="topbar">
        <strong>Worktree Board</strong>
        <select value={current ?? ''} onChange={(e) => setCurrent(e.target.value)}>
          {workspaces.map((w) => (
            <option key={w.id} value={w.id}>{w.name}</option>
          ))}
        </select>
        <button onClick={() => setEditing(!editing)}>{editing ? 'Voltar ao board' : 'Workspaces'}</button>
        <button disabled={!current || loading} onClick={() => load(true)}>{loading ? 'Carregando…' : 'Refresh (git fetch)'}</button>
      </header>
      {error && <div className="banner error">{error}</div>}
      {editing ? (
        <Workspaces workspaces={workspaces} onSave={save} />
      ) : board ? (
        <BoardView board={board} repos={repos} onError={setError} onOpen={(c) => setOpenFile(c.task.file)} />
      ) : (
        <p className="muted pad">Cadastre um workspace.</p>
      )}
      {openCard && !editing && <Detail card={openCard} onClose={() => setOpenFile(null)} onError={setError} />}
    </div>
  )
}
