import { useEffect, useState } from 'react'
import { DEFAULT_LANES, TASK_TYPES, ENVS, type Board, type Card, type Lane, type LaneDef } from '../core/types'
import { cycleLabel, cyclesOf, filterCards, gitSummary, pendingLabel, NO_CYCLE, NO_FILTERS, type Filters } from '../core/board'

// raias criadas pelo usuário: cor pela posição (as padrão têm cor no CSS)
const DEFAULT_IDS = new Set(DEFAULT_LANES.map((l) => l.id))
const EXTRA_COLORS = ['#f59ec4', '#7fb8ff', '#c9a3ff', '#ffb37a', '#8ee6a8', '#e6d36f']

const fileName = (p: string) => p.split(/[\\/]/).pop()

export function BoardView({ board, lanes, cycle, onCycle, repos, canEdit, onMove, onError, onOpen }: {
  board: Board
  lanes: LaneDef[]
  /** kanban do cycle escolhido ('' = todos, NO_CYCLE = sem cycle) */
  cycle: string
  onCycle: (c: string) => void
  repos: string[]
  canEdit: boolean
  onMove: (file: string, lane: Lane) => Promise<void>
  onError: (m: string) => void
  onOpen: (c: Card) => void
}) {
  const [over, setOver] = useState<Lane | null>(null)
  const [filters, setFilters] = useState<Filters>(NO_FILTERS)
  // optimistic move until the next board snapshot arrives
  const [moved, setMoved] = useState<Record<string, Lane>>({})
  useEffect(() => setMoved({}), [board])
  const laneOf = (c: Card) => moved[c.task.file] ?? c.task.lane
  const set = (f: Partial<Filters>) => setFilters({ ...filters, ...f })
  const visible = filterCards(board.cards, { ...filters, cycle })
  const cycles = cyclesOf(board.cards)
  const inCycle = (c: string) => filterCards(board.cards, { ...NO_FILTERS, cycle: c }).length

  const drop = async (lane: Lane, file: string) => {
    setOver(null)
    const card = board.cards.find((c) => c.task.file === file)
    if (!card || laneOf(card) === lane) return
    setMoved({ ...moved, [file]: lane })
    try {
      await onMove(file, lane)
    } catch (e) {
      onError((e as Error).message)
      setMoved(({ [file]: _, ...rest }) => rest)
    }
  }

  return (
    <>
      {cycles.length > 0 && (
        <div className="cycles" role="tablist" aria-label="Cycle">
          {[['', 'Todos'], ...cycles.map((c) => [c, cycleLabel(c)]), [NO_CYCLE, 'Sem cycle']].map(([id, label]) => (
            <button key={id} role="tab" aria-selected={cycle === id} className={cycle === id ? 'active' : ''} onClick={() => onCycle(id)}>
              {label} <span className="count">{id ? inCycle(id) : board.cards.length}</span>
            </button>
          ))}
        </div>
      )}
      <div className="filters">
        <input placeholder="Buscar key ou título" value={filters.search} onChange={(e) => set({ search: e.target.value })} />
        <select value={filters.repo} onChange={(e) => set({ repo: e.target.value })}>
          <option value="">Todos os repositórios</option>
          {repos.map((r) => <option key={r}>{r}</option>)}
        </select>
        <select value={filters.type} onChange={(e) => set({ type: e.target.value })}>
          <option value="">Todos os tipos</option>
          {TASK_TYPES.map((t) => <option key={t}>{t}</option>)}
        </select>
        <label>
          <input type="checkbox" checked={filters.onlyPending} onChange={(e) => set({ onlyPending: e.target.checked })} /> Só com pendência
        </label>
        {filters.onlyPending && (
          <select value={filters.env} onChange={(e) => set({ env: e.target.value })}>
            <option value="">Qualquer ambiente</option>
            {ENVS.map((t) => <option key={t}>{t}</option>)}
          </select>
        )}
      </div>
      {board.repoErrors.map((m) => <div key={m} className="banner error">{m}</div>)}
      <div className="board">
        {lanes.map(({ id: lane, label }, i) => {
          const cards = visible.filter((c) => laneOf(c) === lane)
          return (
            <div
              key={lane}
              className={`lane lane-${lane} ${over === lane ? 'over' : ''}`}
              style={DEFAULT_IDS.has(lane) ? undefined : ({ '--lane': EXTRA_COLORS[i % EXTRA_COLORS.length] } as React.CSSProperties)}
              onDragOver={(e) => {
                if (!canEdit) return
                e.preventDefault()
                setOver(lane)
              }}
              onDragLeave={() => setOver(null)}
              onDrop={(e) => drop(lane, e.dataTransfer.getData('text/plain'))}
            >
              <h2>
                {label} <span className="count">{cards.length}</span>
              </h2>
              {cards.map((c) => (
                <div
                  key={c.task.file}
                  className={`card ${c.highlight ? 'highlight' : ''}`}
                  // selecting text must not open the detail
                  onClick={() => !window.getSelection()?.toString() && onOpen(c)}
                >
                  {/* only the header drags, so the rest of the card stays selectable for copying */}
                  <div className={`key ${canEdit ? 'drag-handle' : ''}`} draggable={canEdit} title={canEdit ? 'Arraste para mudar de raia' : undefined} onDragStart={(e) => e.dataTransfer.setData('text/plain', c.task.file)}>
                    {canEdit && <span className="grip">⠿</span>}{c.task.key}{c.task.type && <span className="type">{c.task.type}</span>}
                  </div>
                  <div className="title">{c.task.title}</div>
                  <CardSummary c={c} />
                </div>
              ))}
            </div>
          )
        })}
      </div>
      {board.errors.length > 0 && (
        <section className="pad">
          <h3>Arquivos de task com erro ({board.errors.length})</h3>
          {board.errors.map((e) => (
            <div key={e.file} className="card error-card">
              <div className="key">{fileName(e.file)}</div>
              <div>{e.error}</div>
            </div>
          ))}
        </section>
      )}
      {board.orphans.length > 0 && (
        <section className="pad">
          <h3>Worktrees sem task ({board.orphans.length})</h3>
          <table className="orphans">
            <tbody>
              {board.orphans.map((o) => (
                <tr key={o.path}>
                  <td className="repo">{o.repo}</td>
                  <td>{o.branch ?? '(detached)'}</td>
                  <td className="muted">{o.path}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  )
}

export function GitBadges({ b, target }: { b: NonNullable<Card['branches'][number]['state']>; target?: string }) {
  if (!b.exists && b.merged !== 'yes') return <span className="badge git-missing">não existe</span>
  return (
    <>
      {b.worktree && <span className="badge git" title={b.worktree}>worktree</span>}
      {b.dirty && <span className="badge git-dirty">sujo</span>}
      {(b.ahead ?? 0) > 0 && <span className="badge git">+{b.ahead}</span>}
      {target && (
        <span className={`badge merged-${b.merged}`}>
          {b.merged === 'yes' ? `em ${target}` : b.merged === 'no' ? `fora de ${target}` : `${target}: não confirmado`}
        </span>
      )}
    </>
  )
}

const MAX_PENDING = 2
const MARK = { yes: '✓', no: '✗', unconfirmed: '?' } as const
const MERGE_TITLE = { yes: 'todas as branches estão em origin/', no: 'há branch fora de origin/', unconfirmed: 'não confirmado em origin/' } as const

/** Compact card body: one status line + top pendings. Full branch list lives in the detail. */
function CardSummary({ c }: { c: Card }) {
  const g = gitSummary(c)
  const more = c.openPending.length - MAX_PENDING
  const hasStatus = g.targets.length > 0 || g.dirty > 0 || g.missing > 0 || c.warnings.length > 0
  return (
    <>
      {hasStatus && (
        <div className="status">
          {g.targets.map((t) => (
            <span key={t.target} className={`chip merged-${t.merged}`} title={MERGE_TITLE[t.merged] + t.target}>
              {t.target === 'development' ? 'dev' : t.target} {MARK[t.merged]}
            </span>
          ))}
          {g.dirty > 0 && <span className="chip bad" title="worktree com mudanças não commitadas">{g.dirty > 1 ? `${g.dirty} sujos` : 'sujo'}</span>}
          {g.missing > 0 && <span className="chip bad">{g.missing} branch{g.missing > 1 ? 'es' : ''} não existe{g.missing > 1 ? 'm' : ''}</span>}
          {c.warnings.length > 0 && (
            <span className="chip bad" title={c.warnings.join('\n')}>
              ⚠ {c.warnings.length} aviso{c.warnings.length > 1 ? 's' : ''}
            </span>
          )}
        </div>
      )}
      {c.openPending.length > 0 && (
        <div className="badges">
          {c.openPending.slice(0, MAX_PENDING).map((p, i) => (
            <span key={i} className={`badge pending env-${p.env}`} title={p.text}>{pendingLabel(p)}</span>
          ))}
          {more > 0 && <span className="badge">+{more}</span>}
        </div>
      )}
    </>
  )
}
