import { parse, stringify } from 'yaml'
import { DEFAULT_LANES, ENVS, TASK_TYPES, type TaskEdit, type Lane, type Pending, type TaskBranch, type TaskResult } from './types'

// Frontmatter: primeira linha '---' até a próxima linha '---'. Aceita LF e CRLF.
const FM = /^﻿?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/

function split(text: string): { fm: string; fmStart: number; body: string } | null {
  const m = FM.exec(text)
  if (!m) return null
  return { fm: m[1], fmStart: m[0].indexOf('\n') + 1, body: text.slice(m[0].length) }
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

const DEFAULT_IDS = DEFAULT_LANES.map((l) => l.id)

/** laneIds: raias válidas do workspace (padrão: DEFAULT_LANES). */
export function parseTask(file: string, text: string, laneIds: string[] = DEFAULT_IDS): TaskResult {
  const parts = split(text)
  if (!parts) return { ok: false, file, error: 'Sem frontmatter (bloco --- no início do arquivo)' }
  let data: unknown
  try {
    data = parse(parts.fm)
  } catch (e) {
    return { ok: false, file, error: `YAML inválido: ${(e as Error).message}` }
  }
  if (!isObj(data)) return { ok: false, file, error: 'Frontmatter não é um objeto' }
  const errs: string[] = []
  const str = (v: unknown) => (typeof v === 'string' || typeof v === 'number') && String(v).trim() !== ''
  if (!str(data.key)) errs.push('key é obrigatório')
  if (!str(data.title)) errs.push('title é obrigatório')
  const lane = String(data.lane ?? laneIds[0])
  if (!laneIds.includes(lane)) errs.push(`lane inválido: ${lane} (use ${laneIds.join(' | ')})`)
  if (data.cycle != null && !str(data.cycle)) errs.push('cycle deve ser texto ou número')
  if (data.type !== undefined && !TASK_TYPES.includes(data.type as never))
    errs.push(`type inválido: ${String(data.type)} (use ${TASK_TYPES.join(' | ')})`)

  const branches: TaskBranch[] = []
  if (data.branches !== undefined && data.branches !== null) {
    if (!Array.isArray(data.branches)) errs.push('branches deve ser uma lista')
    else
      data.branches.forEach((b, i) => {
        if (!isObj(b) || !str(b.repo) || !str(b.branch)) errs.push(`branches[${i}] precisa de repo e branch`)
        else branches.push({ repo: String(b.repo), branch: String(b.branch), target: str(b.target) ? String(b.target) : undefined })
      })
  }
  const pending: Pending[] = []
  if (data.pending !== undefined && data.pending !== null) {
    if (!Array.isArray(data.pending)) errs.push('pending deve ser uma lista')
    else
      data.pending.forEach((p, i) => {
        if (!isObj(p) || !str(p.text)) return errs.push(`pending[${i}] precisa de text`)
        const env = p.env ?? 'none'
        if (!ENVS.includes(env as never)) return errs.push(`pending[${i}].env inválido: ${String(env)}`)
        if (p.done !== undefined && typeof p.done !== 'boolean') return errs.push(`pending[${i}].done deve ser true ou false`)
        pending.push({ text: String(p.text), env: env as Pending['env'], done: p.done === true })
      })
  }
  if (errs.length) return { ok: false, file, error: errs.join('; ') }
  return {
    ok: true, file, key: String(data.key), title: String(data.title), lane,
    type: data.type as never, cycle: str(data.cycle) ? String(data.cycle).trim() : undefined, branches, pending, body: parts.body,
  }
}

// ---- Escrita: só `lane` e `pending[].done`, mexendo apenas no valor; o resto fica byte a byte.

const eolOf = (text: string) => (text.includes('\r\n') ? '\r\n' : '\n')

/** Linhas do frontmatter com offset absoluto de início; `end` exclui o fim de linha. */
function fmLines(text: string) {
  const parts = split(text)
  if (!parts) throw new Error('Arquivo sem frontmatter')
  const lines: { start: number; end: number; s: string }[] = []
  let pos = parts.fmStart
  for (const raw of parts.fm.split('\n')) {
    const s = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    lines.push({ start: pos, end: pos + s.length, s })
    pos += raw.length + 1
  }
  return lines
}

const replaceAt = (text: string, start: number, end: number, value: string) => text.slice(0, start) + value + text.slice(end)

// valor escalar de "chave: valor  # comentário" → posição do valor
const SCALAR = /^(\s*(?:-\s+)?[A-Za-z_]+:[ \t]*)([^#\r\n]*?)([ \t]*(?:#.*)?)$/

export function withLane(text: string, lane: Lane, laneIds: string[] = DEFAULT_IDS): string {
  if (!laneIds.includes(lane)) throw new Error(`lane inválido: ${lane}`)
  const lines = fmLines(text)
  const line = lines.find((l) => /^lane:/.test(l.s))
  if (line) {
    const m = SCALAR.exec(line.s)!
    return replaceAt(text, line.start + m[1].length, line.start + m[1].length + m[2].length, lane)
  }
  // sem lane: insere logo depois da linha key (ou no início do frontmatter)
  const key = lines.find((l) => /^key:/.test(l.s))
  const eol = eolOf(text)
  if (key) return replaceAt(text, key.end, key.end, `${eol}lane: ${lane}`)
  return replaceAt(text, lines[0].start, lines[0].start, `lane: ${lane}${eol}`)
}

const indentOf = (s: string) => /^\s*/.exec(s)![0].length

export function withPendingDone(text: string, index: number, done: boolean): string {
  const lines = fmLines(text)
  const head = lines.findIndex((l) => /^pending:/.test(l.s))
  if (head < 0) throw new Error('Arquivo sem pending')
  // itens: linhas "- " com a menor indentação dentro do bloco pending
  const block: number[] = []
  for (let i = head + 1; i < lines.length; i++) {
    const s = lines[i].s
    if (s.trim() === '' || s.trim().startsWith('#')) continue
    if (indentOf(s) === 0 && !s.startsWith('-')) break
    block.push(i)
  }
  const itemIndent = Math.min(...block.filter((i) => /^\s*-/.test(lines[i].s)).map((i) => indentOf(lines[i].s)))
  const starts = block.filter((i) => /^\s*-/.test(lines[i].s) && indentOf(lines[i].s) === itemIndent)
  if (index < 0 || index >= starts.length) throw new Error(`pending[${index}] não existe`)
  const first = starts[index]
  const last = index + 1 < starts.length ? starts[index + 1] : (block.at(-1) ?? first) + 1
  for (let i = first; i < last; i++) {
    const l = lines[i]
    if (/^\s*(?:-\s+)?done:/.test(l.s)) {
      const m = SCALAR.exec(l.s)!
      return replaceAt(text, l.start + m[1].length, l.start + m[1].length + m[2].length, String(done))
    }
  }
  const l = lines[first]
  return replaceAt(text, l.end, l.end, `${eolOf(text)}${' '.repeat(itemIndent + 2)}done: ${done}`)
}

// valor YAML de uma linha: número puro para cycle, senão o que o yaml escolher (aspas quando precisa)
const yamlScalar = (v: string) => (/^\d+$/.test(v) ? v : stringify(v, { lineWidth: 0 }).trimEnd())

/** Troca a linha inteira `key: valor` do frontmatter (null remove; ausente entra depois de title). */
function setLine(text: string, key: string, value: string | null): string {
  const lines = fmLines(text)
  const line = lines.find((l) => l.s.startsWith(`${key}:`))
  const eol = eolOf(text)
  if (line) {
    if (value === null) {
      const next = lines[lines.indexOf(line) + 1]
      return text.slice(0, line.start) + text.slice(next ? next.start : line.end + eol.length)
    }
    return replaceAt(text, line.start, line.end, `${key}: ${value}`)
  }
  if (value === null) return text
  const after = lines.find((l) => l.s.startsWith('title:')) ?? lines.find((l) => l.s.startsWith('key:')) ?? lines[0]
  return replaceAt(text, after.end, after.end, `${eol}${key}: ${value}`)
}

/** Edição do editor: só title, cycle, type e o texto depois do frontmatter. Campos iguais não são tocados. */
export function withEdit(text: string, e: TaskEdit, baseBody: string, laneIds: string[] = DEFAULT_IDS): string {
  const cur = parseTask('', text, laneIds)
  if (!cur.ok) throw new Error(`o arquivo atual tem erro: ${cur.error}`)
  if (cur.body !== baseBody) throw new Error('a task mudou desde que foi aberta; abra de novo e refaça a edição')
  const title = e.title.trim()
  const cycle = e.cycle.trim()
  if (!title) throw new Error('título é obrigatório')
  if (e.taskType && !TASK_TYPES.includes(e.taskType as never)) throw new Error(`type inválido: ${e.taskType}`)
  let out = text
  if (title !== cur.title) out = setLine(out, 'title', yamlScalar(title))
  if (cycle !== (cur.cycle ?? '')) out = setLine(out, 'cycle', cycle ? yamlScalar(cycle) : null)
  if (e.taskType !== (cur.type ?? '')) out = setLine(out, 'type', e.taskType || null)
  if (e.body !== cur.body) out = out.slice(0, out.length - cur.body.length) + e.body
  // títulos em várias linhas (title: >) e afins: confere o resultado em vez de adivinhar
  const check = parseTask('', out, laneIds)
  if (!check.ok || check.title !== title || (check.cycle ?? '') !== cycle || (check.type ?? '') !== e.taskType || check.body !== e.body)
    throw new Error('não consegui aplicar a edição sem mexer no resto do arquivo; edite o arquivo à mão')
  if (new TextEncoder().encode(out).length > MAX_TASK_BYTES) throw new Error('texto grande demais')
  return out
}

export const KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
export const MAX_TASK_BYTES = 20000

/** New task file: frontmatter + the four sections, ready to be filled in later by hand or by Claude. */
export function newTaskFile(t: { key: string; title: string; lane: Lane; cycle?: string; type?: string; problem?: string }): string {
  const fm = stringify({ key: t.key, title: t.title, lane: t.lane, ...(t.cycle ? { cycle: t.cycle } : {}), ...(t.type ? { type: t.type } : {}), branches: [], pending: [] })
  return `---\n${fm}---\n\n## Problema\n\n${(t.problem ?? '').trim()}\n\n## Solução\n\n## Como foi feito\n\n## O que falta\n`
}

/** Checks a new-task request before it becomes a file: valid name, valid frontmatter, key = file name. */
export function checkNewTask(file: string, content: string, laneIds: string[] = DEFAULT_IDS): string | null {
  const key = file.replace(/\.md$/i, '')
  if (!/\.md$/i.test(file) || !KEY_RE.test(key)) return `nome de arquivo inválido: ${file}`
  if (new TextEncoder().encode(content).length > MAX_TASK_BYTES) return 'texto grande demais'
  const t = parseTask(file, content, laneIds)
  if (!t.ok) return t.error
  if (t.key !== key) return `key ${t.key} não bate com o arquivo ${file}`
  return null
}
