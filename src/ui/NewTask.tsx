import { useState } from 'react'
import { TASK_TYPES, type Lane, type LaneDef } from '../core/types'
import { KEY_RE, newTaskFile } from '../core/taskfile'

/** Form for a new card; the parent sends it as a createTask change. */
export function NewTask({ lanes, cycles, cycle: initialCycle, existingKeys, onCreate, onClose }: {
  lanes: LaneDef[]
  cycles: string[]
  cycle: string
  existingKeys: Set<string>
  onCreate: (file: string, content: string) => Promise<void>
  onClose: () => void
}) {
  const [key, setKey] = useState('')
  const [title, setTitle] = useState('')
  const [type, setType] = useState('')
  const [lane, setLane] = useState<Lane>(lanes[0].id)
  const [problem, setProblem] = useState('')
  const [cycle, setCycle] = useState(initialCycle)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const k = key.trim()
    if (!KEY_RE.test(k)) return setError('Key inválida: use letras, números, ponto, hífen ou sublinhado (ex.: DEV-830).')
    if (existingKeys.has(k.toLowerCase())) return setError(`Já existe uma task ${k}.`)
    if (!title.trim()) return setError('Título é obrigatório.')
    setBusy(true)
    try {
      await onCreate(`${k}.md`, newTaskFile({ key: k, title: title.trim(), lane, cycle: cycle.trim() || undefined, type: type || undefined, problem }))
      onClose()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="overlay" onClick={onClose}>
      <form className="detail newtask" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <header>
          <h1>Nova task</h1>
          <button type="button" onClick={onClose}>Fechar</button>
        </header>
        <div className="row">
          <label className="field">
            Key (número no Linear)
            <input autoFocus required placeholder="DEV-830" value={key} onChange={(e) => setKey(e.target.value)} />
          </label>
          <label className="field">
            Tipo
            <select value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">—</option>
              {TASK_TYPES.map((t) => <option key={t}>{t}</option>)}
            </select>
          </label>
          <label className="field">
            Cycle
            <input list="cycles" placeholder="ex.: 12" value={cycle} onChange={(e) => setCycle(e.target.value)} />
            <datalist id="cycles">{cycles.map((c) => <option key={c} value={c} />)}</datalist>
          </label>
          <label className="field">
            Raia
            <select value={lane} onChange={(e) => setLane(e.target.value as Lane)}>
              {lanes.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
            </select>
          </label>
        </div>
        <label className="field">
          Título (igual ao do Linear)
          <input required value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="field">
          Problema
          <textarea rows={6} value={problem} onChange={(e) => setProblem(e.target.value)} placeholder="O que está acontecendo, para quem, como reproduzir…" />
        </label>
        <p className="muted small">
          Cria o arquivo <code>tasks/{key.trim() || 'KEY'}.md</code> com as seções Problema, Solução, Como foi feito e O que falta. Branches e
          pendências entram depois, pelo Claude do dono da pasta ou à mão.
        </p>
        {error && <p className="error-text">{error}</p>}
        <div className="row">
          <button className="primary" disabled={busy}>{busy ? 'Criando…' : 'Criar task'}</button>
        </div>
      </form>
    </div>
  )
}
