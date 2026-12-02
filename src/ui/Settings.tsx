import { useEffect, useState } from 'react'
import { deleteField } from 'firebase/firestore'
import { checkLanes, DEFAULT_LANES, laneIdFor, lanesOf, type LaneDef, type Role, type Workspace } from '../core/types'
import { deleteWorkspace, setMember, updateWorkspace } from '../cloud/api'
import { forgetHandle, fsAccessSupported, githubToken, listSubfolders, loadHandle, pickFolder } from '../local/handles'

export function Settings({ ws, onError, onDeleted }: { ws: Workspace; onError: (m: string) => void; onDeleted: () => void }) {
  const [name, setName] = useState(ws.name)
  const [folder, setFolder] = useState<string | null>(null)
  const [subs, setSubs] = useState<{ name: string; isRepo: boolean }[] | null>(null)
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<Role>('viewer')
  const [token, setToken] = useState(githubToken.get() ?? '')
  const run = (p: Promise<unknown>) => p.catch((e) => onError((e as Error).message))
  const [lanes, setLanes] = useState<LaneDef[]>(lanesOf(ws))
  const [newLane, setNewLane] = useState('')
  useEffect(() => setLanes(lanesOf(ws)), [JSON.stringify(ws.lanes)])
  const lanesChanged = JSON.stringify(lanes) !== JSON.stringify(lanesOf(ws))
  const editLane = (i: number, label: string) => setLanes(lanes.map((l, j) => (j === i ? { ...l, label } : l)))
  const moveLane = (i: number, d: number) => {
    const a = [...lanes]
    ;[a[i], a[i + d]] = [a[i + d], a[i]]
    setLanes(a)
  }
  const saveLanes = () => {
    const clean = lanes.map((l) => ({ id: l.id, label: l.label.trim() }))
    const problem = checkLanes(clean)
    if (problem) return onError(problem)
    run(updateWorkspace(ws.id, { lanes: clean }))
  }

  useEffect(() => {
    loadHandle(ws.id).then((h) => setFolder(h?.name ?? null), () => {})
  }, [ws.id])

  const choose = async () => {
    try {
      const h = await pickFolder(ws.id)
      setFolder(h.name)
      const list = await listSubfolders(h)
      setSubs(list)
      const found = list.filter((s) => s.isRepo).map((s) => ({ name: s.name, path: s.name }))
      // keep the chosen repos when they exist in the new folder; otherwise take every repo found
      const kept = found.filter((r) => ws.repos.some((x) => x.path === r.path))
      const repos = kept.length ? kept : found
      const tasksDir = list.some((s) => s.name === ws.tasksDir) ? ws.tasksDir : list.find((s) => s.name === 'tasks')?.name ?? ''
      // new folder: the absolute path is detected again on the next scan
      await updateWorkspace(ws.id, { repos, tasksDir, rootPath: deleteField() as unknown as string })
    } catch (e) {
      if ((e as DOMException).name !== 'AbortError') onError((e as Error).message)
    }
  }

  const toggleRepo = (n: string, on: boolean) =>
    run(updateWorkspace(ws.id, { repos: on ? [...ws.repos, { name: n, path: n }].sort((a, b) => a.name.localeCompare(b.name)) : ws.repos.filter((r) => r.name !== n) }))

  return (
    <div className="pad settings">
      <section className="ws">
        <h3>Workspace</h3>
        <label className="field-inline">
          Nome
          <input value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== ws.name && run(updateWorkspace(ws.id, { name: name.trim() }))} />
        </label>
      </section>

      <section className="ws">
        <h3>Pasta local</h3>
        {!fsAccessSupported() ? (
          <p className="error-text">Este navegador não dá acesso a pastas. Use Chrome ou Edge no computador onde estão os repositórios.</p>
        ) : (
          <>
            <p className="muted">
              Escolha a pasta que contém os repositórios e a pasta de tasks. O navegador lê os arquivos direto do disco; nada é enviado
              além do board montado. No Chrome, marque <b>Permitir em todas as visitas</b> quando ele perguntar, e o acesso fica liberado.
            </p>
            <div className="row">
              <span>Pasta: <code>{folder ?? 'nenhuma neste navegador'}</code></span>
              <button className="primary" onClick={choose}>{folder ? 'Trocar pasta' : 'Escolher pasta'}</button>
              {folder && <button onClick={() => run(forgetHandle(ws.id).then(() => setFolder(null)))}>Esquecer neste navegador</button>}
            </div>
            {ws.rootPath && <p className="muted small">Caminho no disco: <code>{ws.rootPath}</code></p>}
          </>
        )}
        <div>
          <b>Repositórios</b>
          {subs ? (
            <ul className="checks">
              {subs.filter((s) => s.isRepo).map((s) => (
                <li key={s.name}>
                  <label><input type="checkbox" checked={ws.repos.some((r) => r.name === s.name)} onChange={(e) => toggleRepo(s.name, e.target.checked)} /> {s.name}</label>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">{ws.repos.length ? ws.repos.map((r) => r.name).join(', ') : 'nenhum'} {folder && <button className="link" onClick={async () => {
              const h = await loadHandle(ws.id)
              if (h) run(listSubfolders(h).then(setSubs))
            }}>editar</button>}</p>
          )}
          <p className="muted small">O nome do repositório tem que bater com o campo <code>repo</code> dos arquivos de task.</p>
        </div>
        <label className="field-inline">
          Pasta de tasks
          {subs ? (
            <select value={ws.tasksDir} onChange={(e) => run(updateWorkspace(ws.id, { tasksDir: e.target.value }))}>
              <option value="">(escolha)</option>
              {subs.map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}
            </select>
          ) : (
            <code>{ws.tasksDir || 'nenhuma'}</code>
          )}
        </label>
      </section>

      <section className="ws">
        <h3>Raias</h3>
        <p className="muted">
          As colunas do board deste workspace, na ordem. O <b>id</b> é o que vai no campo <code>lane</code> do arquivo de task e não muda
          depois de criado; o nome pode mudar à vontade. Card com uma <code>lane</code> que não está aqui aparece na lista de erros até
          você recriar a raia ou corrigir o arquivo. Os ids <code>development</code> e <code>production</code> conferem o merge no git.
        </p>
        <ul className="lanes-edit">
          {lanes.map((l, i) => (
            <li key={l.id}>
              <input value={l.label} maxLength={40} aria-label={`Nome da raia ${l.id}`} onChange={(e) => editLane(i, e.target.value)} />
              <code>{l.id}</code>
              <button disabled={i === 0} onClick={() => moveLane(i, -1)} aria-label="Mover para a esquerda">←</button>
              <button disabled={i === lanes.length - 1} onClick={() => moveLane(i, 1)} aria-label="Mover para a direita">→</button>
              <button disabled={lanes.length === 1} onClick={() => setLanes(lanes.filter((_, j) => j !== i))}>Remover</button>
            </li>
          ))}
        </ul>
        <form className="row" onSubmit={(e) => {
          e.preventDefault()
          const label = newLane.trim()
          if (!label) return
          setLanes([...lanes, { id: laneIdFor(label, lanes.map((l) => l.id)), label }])
          setNewLane('')
        }}>
          <input placeholder="Nova raia (ex.: Em revisão)" maxLength={40} value={newLane} onChange={(e) => setNewLane(e.target.value)} />
          <button>Adicionar</button>
        </form>
        <div className="row">
          <button className="primary" disabled={!lanesChanged} onClick={saveLanes}>Salvar raias</button>
          {lanesChanged && <button onClick={() => setLanes(lanesOf(ws))}>Desfazer</button>}
          {ws.lanes && <button onClick={() => run(updateWorkspace(ws.id, { lanes: deleteField() as unknown as LaneDef[] }))}>Voltar ao padrão</button>}
        </div>
        {!ws.lanes && <p className="muted small">Usando as raias padrão: {DEFAULT_LANES.map((l) => l.label).join(' → ')}.</p>}
      </section>

      <section className="ws">
        <h3>Pessoas</h3>
        <p className="muted">
          Convide pelo e-mail. A pessoa cria a conta no site com esse e-mail, confirma o e-mail e já vê o board. O site não envia convite:
          avise a pessoa você mesmo. <b>Leitor</b> só vê; <b>Editor</b> também move cards e marca pendências (a mudança é gravada no seu
          disco quando o seu board estiver aberto).
        </p>
        <ul className="members">
          {Object.entries(ws.members).sort().map(([e, r]) => (
            <li key={e}>
              <span>{e}</span>
              <select value={r} onChange={(ev) => run(setMember(ws, e, ev.target.value as Role))}>
                <option value="viewer">Leitor</option>
                <option value="editor">Editor</option>
              </select>
              <button onClick={() => run(setMember(ws, e, null))}>Remover</button>
            </li>
          ))}
        </ul>
        <form className="row" onSubmit={(e) => {
          e.preventDefault()
          if (!email.includes('@')) return onError('E-mail inválido')
          run(setMember(ws, email, role).then(() => setEmail('')))
        }}>
          <input type="email" placeholder="email@exemplo.com" value={email} onChange={(e) => setEmail(e.target.value)} />
          <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
            <option value="viewer">Leitor</option>
            <option value="editor">Editor</option>
          </select>
          <button className="primary">Convidar</button>
        </form>
      </section>

      <section className="ws">
        <h3>GitHub (opcional)</h3>
        <p className="muted">
          Merge por squash não aparece no git local. Com um token do GitHub (só leitura de pull requests), o site confirma pelo PR. O token
          fica só neste navegador. Sem token, repositórios privados aparecem como <code>?</code>.
        </p>
        <div className="row">
          <input type="password" placeholder="github_pat_…" value={token} onChange={(e) => setToken(e.target.value)} />
          <button onClick={() => githubToken.set(token.trim())}>Salvar token</button>
        </div>
      </section>

      <section className="ws">
        <h3>Apagar</h3>
        <button className="danger" onClick={() => {
          if (!confirm(`Apagar o workspace "${ws.name}"? Os convidados perdem o acesso. Seus arquivos locais não são tocados.`)) return
          run(deleteWorkspace(ws.id).then(() => forgetHandle(ws.id)).then(onDeleted))
        }}>Apagar workspace</button>
      </section>
    </div>
  )
}
