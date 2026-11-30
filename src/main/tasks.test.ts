import { describe, it, expect } from 'vitest'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseTask, withLane, withPendingDone, setLane, setPendingDone, readTasks } from './tasks'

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

describe('arquivo em disco', () => {
  it('setLane/setPendingDone e readTasks', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'wb-tasks-'))
    const file = join(dir, 'ACME-757.md')
    writeFileSync(file, SAMPLE)
    writeFileSync(join(dir, 'BAD.md'), 'nada')
    writeFileSync(join(dir, 'README.md'), 'ignorado')
    await setLane(file, 'development')
    await setPendingDone(file, 0, true)
    const text = readFileSync(file, 'utf8')
    expect(text).toBe(SAMPLE.replace('lane: done ', 'lane: development ').replace('    done: false', '    done: true'))
    const all = await readTasks(dir)
    expect(all.map((t) => t.ok)).toEqual([true, false]) // sorted: ACME-757.md, BAD.md
  })
})
