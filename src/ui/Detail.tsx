import { useEffect, useMemo, useState } from 'react'
import { marked } from 'marked'
import { cycleLabel } from '../core/board'
import { laneLabel, TASK_TYPES, type Card, type LaneDef, type TaskEdit } from '../core/types'
import { GitBadges } from './BoardView'

// HTML cru dentro do Markdown aparece como texto, nunca como HTML.
const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
marked.use({ renderer: { html: ({ text }) => escape(text) } })

export function Detail({ card, lanes, canEdit, onToggle, onEdit, onDelete, onClose, onError }: {
  card: Card
  lanes: LaneDef[]
  canEdit: boolean
  onToggle: (file: string, index: number, done: boolean) => Promise<void>
  onEdit: (file: string, edit: TaskEdit, baseBody: string) => Promise<void>
  onDelete: (file: string) => Promise<void>
  onClose: () => void
  onError: (m: string) => void
}) {
  const t = card.task
  const html = useMemo(() => marked.parse(t.body, { async: false }) as string, [t.body])
  // optimistic until the next snapshot (an editor's change waits for the owner's tab)
  const [local, setLocal] = useState<Record<number, boolean>>({})
  useEffect(() => setLocal({}), [card])
  const toggle = async (i: number, done: boolean) => {
    setLocal((l) => ({ ...l, [i]: done }))
    try {
      await onToggle(t.file, i, done)
    } catch (e) {
      setLocal(({ [i]: _, ...rest }) => rest)
      onError((e as Error).message)
    }
  }
  const [editing, setEditing] = useState<TaskEdit | null>(null)
  const [busy, setBusy] = useState(false)
  const startEdit = () => setEditing({ title: t.title, cycle: t.cycle ?? '', taskType: t.type ?? '', body: t.body })
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editing?.title.trim()) return onError('Título é obrigatório.')
    setBusy(true)
    try {
      await onEdit(t.file, editing, t.body)
      setEditing(null)
    } catch (err) {
      onError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const remove = async () => {
    if (!confirm(`Excluir a task ${t.key}? O arquivo vai para a pasta .excluidas dentro de tasks, de onde dá para recuperar.`)) return
    try {
      await onDelete(t.file)
      onClose()
    } catch (err) {
      onError((err as Error).message)
    }
  }

  if (editing) {
    const set = (f: Partial<TaskEdit>) => setEditing({ ...editing, ...f })
    return (
      <div className="overlay" onClick={() => setEditing(null)}>
        <form className="detail newtask" onClick={(e) => e.stopPropagation()} onSubmit={save}>
          <header>
            <h1>Editar {t.key}</h1>
            <button type="button" onClick={() => setEditing(null)}>Cancelar</button>
          </header>
          <label className="field">
            Título
            <input autoFocus required maxLength={300} value={editing.title} onChange={(e) => set({ title: e.target.value })} />
          </label>
          <div className="row">
            <label className="field">
              Cycle
              <input placeholder="ex.: 12" maxLength={40} value={editing.cycle} onChange={(e) => set({ cycle: e.target.value })} />
            </label>
            <label className="field">
              Tipo
              <select value={editing.taskType} onChange={(e) => set({ taskType: e.target.value })}>
                <option value="">—</option>
                {TASK_TYPES.map((x) => <option key={x}>{x}</option>)}
              </select>
            </label>
          </div>
          <label className="field">
            Texto (Markdown)
            <textarea rows={18} value={editing.body} onChange={(e) => set({ body: e.target.value })} />
          </label>
          <p className="muted small">Branches, pendências e raia não mudam por aqui. Se o arquivo mudar antes de a edição ser gravada, ela é recusada.</p>
          <div className="row">
            <button className="primary" disabled={busy}>{busy ? 'Salvando…' : 'Salvar'}</button>
          </div>
        </form>
      </div>
    )
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="detail" onClick={(e) => e.stopPropagation()}>
        <header>
          <div>
            <span className="key">{t.key}</span> <span className="muted">{laneLabel(lanes, t.lane)}{t.cycle ? ` · ${cycleLabel(t.cycle)}` : ''}{t.type ? ` · ${t.type}` : ''}</span>
          </div>
          <div className="row">
            {canEdit && <button onClick={startEdit}>Editar</button>}
            {canEdit && <button className="danger" onClick={remove}>Excluir</button>}
            <button onClick={onClose}>Fechar</button>
          </div>
        </header>
        <h1>{t.title}</h1>
        <div className="muted small">{t.file}</div>
        {card.warnings.map((w) => <div key={w} className="warning">⚠ {w}</div>)}
        {card.branches.length > 0 && (
          <>
            <h3>Branches</h3>
            <ul className="branch-list">
              {card.branches.map((b) => (
                <li key={b.repo + b.branch}>
                  <div>
                    <span className="repo">{b.repo}</span> <span className="branch-name">{b.branch}</span>
                    {b.target && <span className="muted"> → {b.target}</span>}
                  </div>
                  <div className="branch-state">
                    {b.state ? <GitBadges b={b.state} target={b.target} /> : <span className="muted">sem estado</span>}
                    {b.state?.worktree && <span className="muted small path">{b.state.worktree}</span>}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
        {t.pending.length > 0 && (
          <>
            <h3>Pendências</h3>
            <ul className="pending-list">
              {t.pending.map((p, i) => (
                <li key={i}>
                  <label>
                    <input type="checkbox" disabled={!canEdit} checked={local[i] ?? p.done} onChange={(e) => toggle(i, e.target.checked)} />{' '}
                    <span className={(local[i] ?? p.done) ? 'done' : ''}>{p.text}</span> <span className={`badge env-${p.env}`}>{p.env}</span>
                  </label>
                </li>
              ))}
            </ul>
          </>
        )}
        <div className="markdown" dangerouslySetInnerHTML={{ __html: html }} />
      </div>
    </div>
  )
}
