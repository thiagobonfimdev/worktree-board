import { useEffect, useState } from 'react'
import type { User } from 'firebase/auth'
import type { Workspace } from '../core/types'
import { createWorkspace, emailOf, logOut, watchWorkspaces } from '../cloud/api'
import { BoardPage } from './BoardPage'
import { Settings } from './Settings'

export function Home({ user }: { user: User }) {
  const [list, setList] = useState<Workspace[] | null>(null)
  const [currentId, setCurrentId] = useState<string | null>(() => {
    try {
      return localStorage.getItem('wb.workspace')
    } catch {
      return null
    }
  })
  const [settings, setSettings] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => watchWorkspaces(user, setList, (e) => setError(e.message)), [user])
  const ws = list?.find((w) => w.id === currentId) ?? list?.[0] ?? null
  useEffect(() => {
    if (!ws) return
    try {
      localStorage.setItem('wb.workspace', ws.id)
    } catch {
      /* not remembered */
    }
  }, [ws?.id])
  const isOwner = ws?.owner === user.uid

  const create = async () => {
    const name = prompt('Nome do workspace')?.trim()
    if (!name) return
    try {
      const id = await createWorkspace(user, name)
      setCurrentId(id)
      setSettings(true)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <div className="app">
      <header className="topbar">
        <img src="/icon.png" alt="" width={24} height={24} />
        <strong>Worktree Board</strong>
        {list && list.length > 0 && (
          <select value={ws?.id ?? ''} onChange={(e) => { setCurrentId(e.target.value); setSettings(false) }} aria-label="Workspace">
            {list.map((w) => <option key={w.id} value={w.id}>{w.name}{w.owner === user.uid ? '' : ` (de ${w.ownerEmail})`}</option>)}
          </select>
        )}
        {isOwner && <button onClick={() => setSettings(!settings)}>{settings ? 'Voltar ao board' : 'Configurar'}</button>}
        <button onClick={create}>Novo workspace</button>
        <span className="spacer" />
        <span className="muted small">{emailOf(user)}</span>
        <button onClick={logOut}>Sair</button>
      </header>
      {error && <div className="banner error" onClick={() => setError(null)}>{error}</div>}
      {list === null ? (
        <p className="pad muted">Carregando…</p>
      ) : !ws ? (
        <div className="pad">
          <p>Você ainda não tem workspace.</p>
          <p className="muted">Crie um para ligar a sua pasta local, ou peça para alguém convidar o seu e-mail ({emailOf(user)}).</p>
          <button className="primary" onClick={create}>Criar workspace</button>
        </div>
      ) : settings && isOwner ? (
        <Settings key={ws.id} ws={ws} onError={setError} onDeleted={() => setSettings(false)} />
      ) : (
        <BoardPage key={ws.id} ws={ws} user={user} onError={setError} />
      )}
    </div>
  )
}
