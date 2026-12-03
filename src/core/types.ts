export type Lane = string
export interface LaneDef { id: string; label: string }
/** Raias de um workspace sem configuração própria. Os ids development/production/todo têm avisos de git próprios. */
export const DEFAULT_LANES: LaneDef[] = [
  { id: 'todo', label: 'A fazer' },
  { id: 'doing', label: 'Desenvolvimento' },
  { id: 'done', label: 'Feito no worktree' },
  { id: 'tested', label: 'Testado' },
  { id: 'development', label: 'Development' },
  { id: 'production', label: 'Produção' },
]
/** Mesmo padrão nas regras do Firestore (setLane). */
export const LANE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/
export const MAX_LANES = 20
export const lanesOf = (ws?: { lanes?: LaneDef[] } | null): LaneDef[] => (ws?.lanes?.length ? ws.lanes : DEFAULT_LANES)
export const laneLabel = (lanes: LaneDef[], id: string) => lanes.find((l) => l.id === id)?.label ?? id
export const TASK_TYPES = ['code', 'db', 'mixed'] as const
export type TaskType = (typeof TASK_TYPES)[number]
export const ENVS = ['development', 'production', 'none'] as const
export type Env = (typeof ENVS)[number]

export interface TaskBranch { repo: string; branch: string; target?: string }
export interface Pending { text: string; env: Env; done: boolean }

export interface Task {
  ok: true
  file: string
  key: string
  title: string
  lane: Lane
  type?: TaskType
  /** cycle do Linear (ex.: 12); um kanban por cycle */
  cycle?: string
  branches: TaskBranch[]
  pending: Pending[]
  body: string
}
export interface TaskError { ok: false; file: string; error: string }
export type TaskResult = Task | TaskError

/** path is relative to the folder the owner picked in the browser (posix, no leading slash) */
export interface RepoRef { name: string; path: string }
export type Role = 'viewer' | 'editor'
/** Firestore doc workspaces/{id}. Emails are lowercase. */
export interface Workspace {
  id: string
  name: string
  owner: string
  ownerEmail: string
  /** email → role; memberEmails mirrors the keys so rules and queries can use array-contains */
  members: Record<string, Role>
  memberEmails: string[]
  tasksDir: string
  repos: RepoRef[]
  /** absolute path of the picked folder on the owner's disk, to map git worktree paths; auto-detected when possible */
  rootPath?: string
  /** raias deste workspace, na ordem; ausente = DEFAULT_LANES */
  lanes?: LaneDef[]
}
/** A change requested by an editor; the owner's open tab applies it to the local file. */
export type CommandBody =
  | { type: 'setLane'; file: string; lane: Lane }
  | { type: 'setPendingDone'; file: string; index: number; done: boolean }
  | { type: 'createTask'; file: string; content: string }
  /** baseBody: the text the editor started from; the owner's tab refuses the edit if the file changed meanwhile */
  | ({ type: 'editTask'; file: string; baseBody: string } & TaskEdit)
  /** the owner's tab moves the file to <tasks>/.excluidas/, never deletes it for good */
  | { type: 'deleteTask'; file: string }
/** Fields an editor can change on a task; '' removes cycle / taskType. */
export interface TaskEdit { title: string; cycle: string; taskType: string; body: string }
export type Command = CommandBody & {
  id: string; by: string; byEmail: string; status: 'pending' | 'done' | 'error'; error?: string
  /** Firestore Timestamp; null while the write is local */
  createdAt?: { toMillis(): number } | null
}

export interface Worktree { path: string; branch: string | null; head: string; main: boolean }
/** merged: yes/no, ou unconfirmed quando não dá para saber (squash sem gh, alvo ausente) */
export interface BranchState {
  exists: boolean
  worktree: string | null
  dirty: boolean
  ahead: number | null
  merged: 'yes' | 'no' | 'unconfirmed'
}
export interface RepoGit { name: string; error?: string; worktrees: Worktree[]; branches: Record<string, BranchState> }
export type GitState = Record<string, RepoGit>

export interface CardBranch extends TaskBranch { state?: BranchState }
export interface Card { task: Task; branches: CardBranch[]; openPending: Pending[]; warnings: string[]; highlight: boolean }
export interface Orphan { repo: string; path: string; branch: string | null }
export interface Board { cards: Card[]; errors: TaskError[]; orphans: Orphan[]; repoErrors: string[] }

export interface BoardSnapshot { board: Board; scannedAt: number; scannedBy: string }

/** Id de uma raia nova a partir do nome: "Em revisão" → "em-revisao"; sufixo -2, -3… se já existe. */
export function laneIdFor(label: string, taken: string[]): string {
  const base = label.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 28) || 'raia'
  let id = base
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`
  return id
}

/** null quando a lista pode ser gravada no workspace. */
export function checkLanes(lanes: LaneDef[]): string | null {
  if (!lanes.length) return 'O board precisa de pelo menos uma raia.'
  if (lanes.length > MAX_LANES) return `No máximo ${MAX_LANES} raias.`
  const seen = new Set<string>()
  for (const l of lanes) {
    if (!LANE_ID_RE.test(l.id)) return `Id de raia inválido: ${l.id}`
    if (seen.has(l.id)) return `Raia repetida: ${l.id}`
    seen.add(l.id)
    if (!l.label.trim() || l.label.length > 40) return `Nome da raia ${l.id} vazio ou longo demais (até 40 letras).`
  }
  return null
}
