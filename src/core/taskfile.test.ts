import { describe, it, expect } from 'vitest'
import { checkNewTask, newTaskFile, parseTask, withEdit, withLane, withPendingDone } from './taskfile'
import { checkLanes, DEFAULT_LANES, laneIdFor } from './types'

const SAMPLE = `---
key: ACME-757            # número da task
title: Reconciliar saldo por execução
lane: done              # raia
type: mixed
branches:
  - repo: web-app
    branch: fix/757-dev
    target: development
pending:
  - text: Aplicar SQL 20261104_x.sql
    env: production
    done: false
  - text: Deploy
    env: development
---

## Problema
texto  com   espaços   
`

describe('parseTask', () => {
  it('lê os campos', () => {
    const t = parseTask('a.md', SAMPLE)
    expect(t.ok).toBe(true)
    if (!t.ok) return
    expect(t.key).toBe('ACME-757')
    expect(t.lane).toBe('done')
    expect(t.branches).toEqual([{ repo: 'web-app', branch: 'fix/757-dev', target: 'development' }])
    expect(t.pending).toEqual([
      { text: 'Aplicar SQL 20261104_x.sql', env: 'production', done: false },
      { text: 'Deploy', env: 'development', done: false },
    ])
    expect(t.body).toContain('## Problema')
  })
  it('lane ausente vira todo', () => {
    const t = parseTask('a.md', '---\nkey: X-1\ntitle: t\n---\n')
    expect(t.ok && t.lane).toBe('todo')
  })
  it('aceita CRLF', () => {
    const t = parseTask('a.md', SAMPLE.replace(/\n/g, '\r\n'))
    expect(t.ok && t.title).toBe('Reconciliar saldo por execução')
  })
  it.each([
    ['sem frontmatter', '# oi', /frontmatter/],
    ['sem key', '---\ntitle: t\n---\n', /key é obrigatório/],
    ['sem title', '---\nkey: A-1\n---\n', /title é obrigatório/],
    ['lane ruim', '---\nkey: A-1\ntitle: t\nlane: qa\n---\n', /lane inválido/],
    ['yaml ruim', '---\nkey: [\n---\n', /YAML inválido/],
    ['branch sem repo', '---\nkey: A-1\ntitle: t\nbranches:\n  - branch: x\n---\n', /branches\[0\]/],
    ['env ruim', '---\nkey: A-1\ntitle: t\npending:\n  - text: x\n    env: staging\n---\n', /env inválido/],
  ])('erro: %s', (_n, text, re) => {
    const t = parseTask('a.md', text)
    expect(t.ok).toBe(false)
    if (!t.ok) expect(t.error).toMatch(re)
  })
})

describe('withLane', () => {
  it('troca só o valor, mantendo comentário e resto byte a byte', () => {
    const out = withLane(SAMPLE, 'production')
    expect(out).toBe(SAMPLE.replace('lane: done              # raia', 'lane: production              # raia'))
  })
  it('preserva CRLF', () => {
    const crlf = SAMPLE.replace(/\n/g, '\r\n')
    expect(withLane(crlf, 'todo')).toBe(crlf.replace('lane: done ', 'lane: todo '))
  })
  it('insere lane depois de key quando falta', () => {
    expect(withLane('---\nkey: A-1\ntitle: t\n---\nbody', 'doing')).toBe('---\nkey: A-1\nlane: doing\ntitle: t\n---\nbody')
  })
  it('não toca em lane: no corpo', () => {
    const text = '---\nkey: A-1\nlane: todo\ntitle: t\n---\nlane: todo\n'
    expect(withLane(text, 'done')).toBe('---\nkey: A-1\nlane: done\ntitle: t\n---\nlane: todo\n')
  })
  it('rejeita lane inválido', () => {
    expect(() => withLane(SAMPLE, 'qa' as never)).toThrow()
  })
  it('aceita só as raias do workspace', () => {
    expect(withLane(SAMPLE, 'qa', ['todo', 'qa'])).toBe(SAMPLE.replace('lane: done ', 'lane: qa '))
    expect(() => withLane(SAMPLE, 'production', ['todo', 'qa'])).toThrow(/inválido/)
  })
})

describe('withEdit', () => {
  const base = parseTask('a.md', SAMPLE)
  const body = base.ok ? base.body : ''
  const cur = { title: base.ok ? base.title : '', cycle: '', taskType: base.ok ? base.type ?? '' : '', body }
  it('sem mudança devolve o arquivo igual', () => {
    expect(withEdit(SAMPLE, cur, body)).toBe(SAMPLE)
  })
  it('troca título com dois-pontos, põe cycle, tira type e troca o corpo; o resto fica igual', () => {
    const out = withEdit(SAMPLE, { title: 'Novo: título # 2', cycle: '13', taskType: '', body: '\nnovo corpo\n' }, body)
    const t = parseTask('a.md', out)
    expect(t.ok && [t.title, t.cycle, t.type, t.body, t.lane, t.branches.length, t.pending.length]).toEqual(
      ['Novo: título # 2', '13', undefined, '\nnovo corpo\n', 'done', base.ok && base.branches.length, base.ok && base.pending.length])
    expect(out).toContain('lane: done              # raia')
  })
  it('recusa se o arquivo mudou desde que o editor abriu', () => {
    expect(() => withEdit(SAMPLE, cur, 'outro corpo')).toThrow(/mudou/)
  })
  it('recusa título vazio e type inválido', () => {
    expect(() => withEdit(SAMPLE, { ...cur, title: ' ' }, body)).toThrow(/obrigatório/)
    expect(() => withEdit(SAMPLE, { ...cur, taskType: 'x' }, body)).toThrow(/inválido/)
  })
  it('título em várias linhas: recusa em vez de estragar', () => {
    const text = '---\nkey: A-1\ntitle: >\n  linha um\n  linha dois\n---\ncorpo\n'
    expect(() => withEdit(text, { title: 'novo', cycle: '', taskType: '', body: 'corpo\n' }, 'corpo\n')).toThrow(/à mão/)
  })
})

describe('cycle', () => {
  it('lê número ou texto, e o newTaskFile grava', () => {
    const t = parseTask('a.md', '---\nkey: A-1\ntitle: t\ncycle: 12\n---\n')
    expect(t.ok && t.cycle).toBe('12')
    const n = parseTask('A-2.md', newTaskFile({ key: 'A-2', title: 't', lane: 'todo', cycle: '13' }))
    expect(n.ok && n.cycle).toBe('13')
    expect(parseTask('a.md', '---\nkey: A-1\ntitle: t\ncycle: [1]\n---\n').ok).toBe(false)
  })
})

describe('raias do workspace', () => {
  it('parseTask valida contra a lista e usa a primeira como padrão', () => {
    expect(parseTask('a.md', '---\nkey: A-1\ntitle: t\nlane: qa\n---\n', ['backlog', 'qa']).ok).toBe(true)
    const none = parseTask('a.md', '---\nkey: A-1\ntitle: t\n---\n', ['backlog', 'qa'])
    expect(none.ok && none.lane).toBe('backlog')
    const bad = parseTask('a.md', SAMPLE, ['backlog', 'qa'])
    expect(!bad.ok && bad.error).toMatch(/lane inválido: done \(use backlog \| qa\)/)
  })
  it('laneIdFor e checkLanes', () => {
    expect(laneIdFor('Em revisão', [])).toBe('em-revisao')
    expect(laneIdFor('Em revisão', ['em-revisao'])).toBe('em-revisao-2')
    expect(laneIdFor('!!!', [])).toBe('raia')
    expect(checkLanes(DEFAULT_LANES)).toBeNull()
    expect(checkLanes([])).toMatch(/pelo menos uma/)
    expect(checkLanes([{ id: 'a', label: 'A' }, { id: 'a', label: 'B' }])).toMatch(/repetida/)
    expect(checkLanes([{ id: 'A b', label: 'x' }])).toMatch(/inválido/)
    expect(checkLanes([{ id: 'a', label: ' ' }])).toMatch(/vazio/)
  })
})

describe('withPendingDone', () => {
  it('troca done existente', () => {
    expect(withPendingDone(SAMPLE, 0, true)).toBe(SAMPLE.replace('    done: false', '    done: true'))
  })
  it('insere done quando falta', () => {
    const out = withPendingDone(SAMPLE, 1, true)
    expect(out).toBe(SAMPLE.replace('  - text: Deploy\n', '  - text: Deploy\n    done: true\n'))
    const t = parseTask('a.md', out)
    expect(t.ok && t.pending[1].done).toBe(true)
  })
  it('preserva CRLF', () => {
    const crlf = SAMPLE.replace(/\n/g, '\r\n')
    expect(withPendingDone(crlf, 1, true)).toBe(crlf.replace('  - text: Deploy\r\n', '  - text: Deploy\r\n    done: true\r\n'))
  })
  it('índice fora do alcance', () => {
    expect(() => withPendingDone(SAMPLE, 5, true)).toThrow(/não existe/)
  })
})

describe('nova task', () => {
  it('gera um arquivo válido que o parser lê de volta, com título que precisa de aspas', () => {
    const text = newTaskFile({ key: 'DEV-900', title: 'Erro: "x" no relatório # 2', lane: 'todo', type: 'code', problem: 'Algo quebrou.' })
    const t = parseTask('DEV-900.md', text)
    expect(t.ok && [t.key, t.title, t.lane, t.type, t.branches, t.pending]).toEqual(['DEV-900', 'Erro: "x" no relatório # 2', 'todo', 'code', [], []])
    expect(text).toContain('## Problema\n\nAlgo quebrou.\n\n## Solução')
    expect(checkNewTask('DEV-900.md', text)).toBeNull()
  })
  it('recusa nome ruim, key diferente do arquivo e texto inválido', () => {
    const text = newTaskFile({ key: 'A-1', title: 't', lane: 'todo' })
    expect(checkNewTask('../A-1.md', text)).toMatch(/inválido/)
    expect(checkNewTask('B-2.md', text)).toMatch(/não bate/)
    expect(checkNewTask('A-1.md', 'sem frontmatter')).toMatch(/frontmatter/)
    expect(checkNewTask('A-1.md', text + 'x'.repeat(20001))).toMatch(/grande/)
  })
})
