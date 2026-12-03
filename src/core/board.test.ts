import { describe, it, expect } from 'vitest'
import { buildBoard, cycleLabel, cyclesOf, filterCards, gitSummary, pendingLabel, NO_CYCLE, NO_FILTERS } from './board'
import type { BranchState, GitState, Task, TaskResult } from './types'

const task = (o: Partial<Task>): Task => ({ ok: true, file: `${o.key}.md`, key: 'K-1', title: 't', lane: 'todo', branches: [], pending: [], body: '', ...o })
const st = (o: Partial<BranchState> = {}): BranchState => ({ exists: true, worktree: null, dirty: false, ahead: 0, merged: 'no', ...o })
const git = (branches: Record<string, BranchState>, worktrees: GitState[string]['worktrees'] = []): GitState => ({ app: { name: 'app', worktrees, branches } })

describe('buildBoard: divergência', () => {
  const prod = task({ key: 'P-1', lane: 'production', branches: [{ repo: 'app', branch: 'f-main', target: 'main' }] })
  it('production com branch main fora de origin/main avisa', () => {
    const b = buildBoard([prod], git({ 'f-main': st({ merged: 'no' }) }))
    expect(b.cards[0].warnings).toEqual(['lane production, mas app:f-main não está em origin/main'])
  })
  it('mergeada não avisa', () => {
    expect(buildBoard([prod], git({ 'f-main': st({ merged: 'yes' }) })).cards[0].warnings).toEqual([])
  })
  it('não confirmado (squash sem gh) não avisa', () => {
    expect(buildBoard([prod], git({ 'f-main': st({ merged: 'unconfirmed' }) })).cards[0].warnings).toEqual([])
  })
  it('development não exige merge em main', () => {
    const t = task({ key: 'D-1', lane: 'development', branches: [{ repo: 'app', branch: 'f-main', target: 'main' }, { repo: 'app', branch: 'f-dev', target: 'development' }] })
    const b = buildBoard([t], git({ 'f-main': st(), 'f-dev': st({ merged: 'no' }) }))
    expect(b.cards[0].warnings).toEqual(['lane development, mas app:f-dev não está em origin/development'])
  })
  it('todo com commits avisa', () => {
    const t = task({ branches: [{ repo: 'app', branch: 'x' }] })
    expect(buildBoard([t], git({ x: st({ ahead: 3 }) })).cards[0].warnings[0]).toMatch(/já tem 3 commit/)
  })
  it('worktree sujo em tested avisa; tested não exige merge', () => {
    const t = task({ lane: 'tested', branches: [{ repo: 'app', branch: 'x', target: 'development' }] })
    expect(buildBoard([t], git({ x: st({ dirty: true, merged: 'no' }) })).cards[0].warnings).toEqual([
      'lane tested, mas o worktree de app:x tem mudanças não commitadas',
    ])
  })
  it('worktree sujo em done avisa', () => {
    const t = task({ lane: 'done', branches: [{ repo: 'app', branch: 'x' }] })
    expect(buildBoard([t], git({ x: st({ dirty: true }) })).cards[0].warnings[0]).toMatch(/não commitadas/)
  })
  it('branch inexistente avisa fora de todo', () => {
    const t = task({ lane: 'doing', branches: [{ repo: 'app', branch: 'x' }] })
    expect(buildBoard([t], git({ x: st({ exists: false }) })).cards[0].warnings[0]).toMatch(/não existe/)
    expect(buildBoard([{ ...t, lane: 'todo' }], git({ x: st({ exists: false }) })).cards[0].warnings).toEqual([])
  })
  it('branch apagada mas mergeada não avisa', () => {
    expect(buildBoard([prod], git({ 'f-main': st({ exists: false, merged: 'yes' }) })).cards[0].warnings).toEqual([])
  })
  it('repo desconhecido e key repetida avisam', () => {
    const a = task({ key: 'A-1', file: 'a.md', branches: [{ repo: 'outro', branch: 'x' }] })
    const b = task({ key: 'A-1', file: 'b.md' })
    const board = buildBoard([a, b], git({}))
    expect(board.cards[0].warnings).toEqual(['repositório outro não está no workspace'])
    expect(board.cards[1].warnings).toEqual(['key A-1 repetida (também em a.md)'])
  })
  it('sem estado git não avisa nada', () => {
    expect(buildBoard([prod], { app: { name: 'app', worktrees: [], branches: {} } }).cards[0].warnings).toEqual([])
  })
})

describe('buildBoard: pendências, erros, órfãos', () => {
  it('destaca deploy com pendência aberta', () => {
    const pending = [{ text: 'SQL', env: 'production' as const, done: false }, { text: 'x', env: 'none' as const, done: true }]
    const b = buildBoard([task({ lane: 'production', pending }), task({ key: 'K-2', lane: 'done', pending })], {})
    expect(b.cards.map((c) => c.highlight)).toEqual([true, false])
    expect(b.cards[0].openPending).toEqual([pending[0]])
  })
  it('separa erros', () => {
    const r: TaskResult[] = [{ ok: false, file: 'x.md', error: 'key é obrigatório' }, task({})]
    const b = buildBoard(r, {})
    expect(b.errors).toHaveLength(1)
    expect(b.cards).toHaveLength(1)
  })
  it('órfãos: worktree sem task, exceto o principal; branch igual em outro repo não conta', () => {
    const g: GitState = {
      app: { name: 'app', branches: {}, worktrees: [
        { path: '/app', branch: 'development', head: 'a', main: true },
        { path: '/app-1', branch: 'f-1', head: 'b', main: false },
        { path: '/app-2', branch: 'f-2', head: 'c', main: false },
        { path: '/app-3', branch: null, head: 'd', main: false },
      ] },
      api: { name: 'api', branches: {}, error: 'não é repo', worktrees: [] },
    }
    const b = buildBoard([task({ branches: [{ repo: 'app', branch: 'f-1' }, { repo: 'api', branch: 'f-2' }] })], g)
    expect(b.orphans).toEqual([{ repo: 'app', path: '/app-2', branch: 'f-2' }, { repo: 'app', path: '/app-3', branch: null }])
    expect(b.repoErrors).toEqual(['api: não é repo'])
  })
})

describe('filterCards', () => {
  const cards = buildBoard([
    task({ key: 'DEV-1', title: 'Alpha', type: 'code', branches: [{ repo: 'app', branch: 'x' }], pending: [{ text: 's', env: 'production', done: false }] }),
    task({ key: 'OPS-2', title: 'Beta', type: 'db', pending: [{ text: 's', env: 'development', done: false }] }),
    task({ key: 'DEV-3', title: 'Gamma' }),
  ], {}).cards
  const keys = (f: Partial<typeof NO_FILTERS>) => filterCards(cards, { ...NO_FILTERS, ...f }).map((c) => c.task.key)
  it('filtra', () => {
    expect(keys({})).toEqual(['DEV-1', 'OPS-2', 'DEV-3'])
    expect(keys({ repo: 'app' })).toEqual(['DEV-1'])
    expect(keys({ type: 'db' })).toEqual(['OPS-2'])
    expect(keys({ onlyPending: true })).toEqual(['DEV-1', 'OPS-2'])
    expect(keys({ onlyPending: true, env: 'production' })).toEqual(['DEV-1'])
    expect(keys({ search: 'dev' })).toEqual(['DEV-1', 'DEV-3'])
    expect(keys({ search: 'beta' })).toEqual(['OPS-2'])
  })
  it('rótulo do selo', () => {
    expect(pendingLabel({ text: 'SQL', env: 'production', done: false })).toBe('falta SQL prod')
  })
})

describe('cycles', () => {
  it('lista do mais recente e filtra por cycle ou sem cycle', () => {
    const b = buildBoard([task({ key: 'A', cycle: '9' }), task({ key: 'B', cycle: '12' }), task({ key: 'C' }), task({ key: 'D', cycle: '12' })], {})
    expect(cyclesOf(b.cards)).toEqual(['12', '9'])
    expect(filterCards(b.cards, { ...NO_FILTERS, cycle: '12' }).map((c) => c.task.key)).toEqual(['B', 'D'])
    expect(filterCards(b.cards, { ...NO_FILTERS, cycle: NO_CYCLE }).map((c) => c.task.key)).toEqual(['C'])
    expect(cycleLabel('12')).toBe('Cycle 12')
  })
})

describe('raias criadas pelo usuário', () => {
  it('não têm aviso de merge nem quebram o board', () => {
    const t = task({ lane: 'review', branches: [{ repo: 'app', branch: 'f', target: 'main' }] })
    expect(buildBoard([t], git({ f: st({ merged: 'no' }) })).cards[0].warnings).toEqual([])
  })
})

describe('gitSummary', () => {
  it('agrega por alvo, development primeiro', () => {
    const t = task({ lane: 'done', branches: [
      { repo: 'app', branch: 'm1', target: 'main' }, { repo: 'app', branch: 'd1', target: 'development' },
      { repo: 'app', branch: 'm2', target: 'main' }, { repo: 'app', branch: 'd2', target: 'development' }, { repo: 'app', branch: 'x' },
    ] })
    const g = git({ m1: st({ merged: 'yes' }), m2: st({ merged: 'no', dirty: true }), d1: st({ merged: 'yes' }), d2: st({ merged: 'unconfirmed' }), x: st({ exists: false }) })
    expect(gitSummary(buildBoard([t], g).cards[0])).toEqual({
      targets: [{ target: 'development', merged: 'unconfirmed' }, { target: 'main', merged: 'no' }],
      dirty: 1,
      missing: 1,
    })
  })
  it('todas mergeadas = yes; sem estado = unconfirmed', () => {
    const t = task({ branches: [{ repo: 'app', branch: 'a', target: 'main' }, { repo: 'app', branch: 'b', target: 'development' }] })
    expect(gitSummary(buildBoard([t], git({ a: st({ merged: 'yes' }) })).cards[0]).targets).toEqual([
      { target: 'development', merged: 'unconfirmed' }, { target: 'main', merged: 'yes' },
    ])
  })
})
