import type { Board, Card, CardBranch, GitState, Lane, Orphan, Pending, Task, TaskResult } from './types'

const DEPLOYED: Lane[] = ['development', 'production']
// branch com alvo X tem que estar mergeada quando a raia já passou de X
// raias criadas pelo usuário não têm aviso de merge
const NEEDS_MERGE: Record<Lane, string[]> = { development: ['development'], production: ['development', 'main'] }

function warningsFor(task: Task, branches: CardBranch[]): string[] {
  const w: string[] = []
  for (const b of branches) {
    const s = b.state
    if (!s) continue
    const name = `${b.repo}:${b.branch}`
    if (!s.exists && s.merged !== 'yes') {
      if (task.lane !== 'todo') w.push(`${name} não existe (nem local nem origin)`)
      continue
    }
    if (b.target && (NEEDS_MERGE[task.lane] ?? []).includes(b.target) && s.merged === 'no')
      w.push(`lane ${task.lane}, mas ${name} não está em origin/${b.target}`)
    if (task.lane === 'todo' && s.exists && (s.ahead ?? 0) > 0) w.push(`lane todo, mas ${name} já tem ${s.ahead} commit(s)`)
    if (s.dirty && (task.lane === 'done' || task.lane === 'tested' || DEPLOYED.includes(task.lane))) w.push(`lane ${task.lane}, mas o worktree de ${name} tem mudanças não commitadas`)
  }
  return w
}

export function buildBoard(results: TaskResult[], git: GitState): Board {
  const cards: Card[] = []
  const errors = results.filter((r) => !r.ok)
  const seenKeys = new Map<string, string>()
  for (const task of results) {
    if (!task.ok) continue
    const branches = task.branches.map((b) => ({ ...b, state: git[b.repo]?.branches[b.branch] }))
    const openPending = task.pending.filter((p) => !p.done)
    const warnings = warningsFor(task, branches)
    for (const b of task.branches) if (git[b.repo] === undefined) warnings.push(`repositório ${b.repo} não está no workspace`)
    const dup = seenKeys.get(task.key)
    if (dup) warnings.push(`key ${task.key} repetida (também em ${dup})`)
    seenKeys.set(task.key, task.file)
    cards.push({ task, branches, openPending, warnings, highlight: DEPLOYED.includes(task.lane) && openPending.length > 0 })
  }

  const used = new Set(results.flatMap((r) => (r.ok ? r.branches.map((b) => `${b.repo}\0${b.branch}`) : [])))
  const orphans: Orphan[] = []
  for (const repo of Object.values(git))
    for (const wt of repo.worktrees)
      if (!wt.main && !(wt.branch && used.has(`${repo.name}\0${wt.branch}`))) orphans.push({ repo: repo.name, path: wt.path, branch: wt.branch })

  const repoErrors = Object.values(git).flatMap((r) => (r.error ? [`${r.name}: ${r.error}`] : []))
  return { cards, errors, orphans, repoErrors }
}

/** cycle: '' = todos, NO_CYCLE = só tasks sem cycle */
export interface Filters { repo: string; type: string; onlyPending: boolean; env: string; search: string; cycle: string }
export const NO_FILTERS: Filters = { repo: '', type: '', onlyPending: false, env: '', search: '', cycle: '' }
export const NO_CYCLE = '\u0000'

/** Cycles presentes nas tasks, mais recente primeiro ("12" antes de "9"). */
export const cyclesOf = (cards: Card[]) =>
  [...new Set(cards.flatMap((c) => (c.task.cycle ? [c.task.cycle] : [])))].sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
export const cycleLabel = (c: string) => (/^\d+$/.test(c) ? `Cycle ${c}` : c)

const pendingMatches = (p: Pending[], env: string) => (env ? p.some((x) => x.env === env) : p.length > 0)

export function filterCards(cards: Card[], f: Filters): Card[] {
  const q = f.search.trim().toLowerCase()
  return cards.filter(
    (c) =>
      (!f.repo || c.task.branches.some((b) => b.repo === f.repo)) &&
      (!f.type || c.task.type === f.type) &&
      (!f.cycle || (f.cycle === NO_CYCLE ? !c.task.cycle : c.task.cycle === f.cycle)) &&
      (!f.onlyPending || pendingMatches(c.openPending, f.env)) &&
      (!q || c.task.key.toLowerCase().includes(q) || c.task.title.toLowerCase().includes(q)),
  )
}

/** Rótulo curto do selo: "falta SQL prod" */
export function pendingLabel(p: Pending): string {
  const env = p.env === 'production' ? ' prod' : p.env === 'development' ? ' dev' : ''
  const text = p.text.length > 40 ? p.text.slice(0, 39) + '…' : p.text
  return `falta ${text}${env}`
}

export interface GitSummary {
  /** one entry per target, development first: merged only if every branch with that target is */
  targets: { target: string; merged: 'yes' | 'no' | 'unconfirmed' }[]
  dirty: number
  missing: number
}

export function gitSummary(card: Card): GitSummary {
  const by = new Map<string, Card['branches']>()
  for (const b of card.branches) if (b.target) by.set(b.target, [...(by.get(b.target) ?? []), b])
  const order = (t: string) => (t === 'development' ? 0 : t === 'main' ? 1 : 2)
  const targets = [...by.entries()]
    .sort(([a], [b]) => order(a) - order(b) || a.localeCompare(b))
    .map(([target, bs]) => {
      const m = bs.map((b) => b.state?.merged ?? 'unconfirmed')
      return { target, merged: m.includes('no') ? ('no' as const) : m.includes('unconfirmed') ? ('unconfirmed' as const) : ('yes' as const) }
    })
  const states = card.branches.flatMap((b) => (b.state ? [b.state] : []))
  return { targets, dirty: states.filter((s) => s.dirty).length, missing: states.filter((s) => !s.exists && s.merged !== 'yes').length }
}
