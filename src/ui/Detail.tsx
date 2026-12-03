import { useEffect, useMemo, useState } from 'react'
import { marked } from 'marked'
import { cycleLabel } from '../core/board'
import { laneLabel, type Card, type LaneDef } from '../core/types'
import { GitBadges } from './BoardView'

// HTML cru dentro do Markdown aparece como texto, nunca como HTML.
const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
marked.use({ renderer: { html: ({ text }) => escape(text) } })

export function Detail({ card, lanes, canEdit, onToggle, onClose, onError }: {
  card: Card
  lanes: LaneDef[]
  canEdit: boolean
  onToggle: (file: string, index: number, done: boolean) => Promise<void>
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
  return (
    <div className="overlay" onClick={onClose}>
      <div className="detail" onClick={(e) => e.stopPropagation()}>
        <header>
          <div>
            <span className="key">{t.key}</span> <span className="muted">{laneLabel(lanes, t.lane)}{t.cycle ? ` · ${cycleLabel(t.cycle)}` : ''}{t.type ? ` · ${t.type}` : ''}</span>
          </div>
          <button onClick={onClose}>Fechar</button>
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
