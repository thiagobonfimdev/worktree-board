import { useState } from 'react'
import type { Workspace } from '../shared/types'

const base = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p

export function Workspaces({ workspaces, onSave }: { workspaces: Workspace[]; onSave: (ws: Workspace[]) => void }) {
  const [list, setList] = useState<Workspace[]>(workspaces)
  const update = (i: number, w: Workspace) => setList(list.map((x, j) => (j === i ? w : x)))
  const pick = async (fn: (p: string) => void) => {
    const p = await window.api.pickDirectory()
    if (p) fn(p)
  }

  return (
    <div className="pad workspaces">
      {list.map((w, i) => (
        <section key={w.id} className="ws">
          <label>
            Nome <input value={w.name} onChange={(e) => update(i, { ...w, name: e.target.value })} />
          </label>
          <div>
            Pasta de tasks: <code>{w.tasksDir || '—'}</code>{' '}
            <button onClick={() => pick((p) => update(i, { ...w, tasksDir: p }))}>Escolher</button>
          </div>
          <div>Repositórios:</div>
          <ul>
            {w.repos.map((r, k) => (
              <li key={r.path}>
                <input value={r.name} onChange={(e) => update(i, { ...w, repos: w.repos.map((x, j) => (j === k ? { ...x, name: e.target.value } : x)) })} />{' '}
                <code>{r.path}</code>{' '}
                <button onClick={() => update(i, { ...w, repos: w.repos.filter((_, j) => j !== k) })}>Remover</button>
              </li>
            ))}
          </ul>
          <button onClick={() => pick((p) => update(i, { ...w, repos: [...w.repos, { name: base(p), path: p }] }))}>Adicionar repositório</button>{' '}
          <button className="danger" onClick={() => setList(list.filter((_, j) => j !== i))}>Apagar workspace</button>
        </section>
      ))}
      <button onClick={() => setList([...list, { id: crypto.randomUUID(), name: 'Novo workspace', tasksDir: '', repos: [] }])}>Novo workspace</button>{' '}
      <button className="primary" disabled={list.some((w) => !w.tasksDir)} onClick={() => onSave(list)}>Salvar</button>
      <p className="muted">O nome do repositório tem que bater com o campo <code>repo</code> dos arquivos de task.</p>
    </div>
  )
}
