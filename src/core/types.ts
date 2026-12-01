export const LANES = ['todo', 'doing', 'done', 'tested', 'development', 'production'] as const
export type Lane = (typeof LANES)[number]
export const LANE_LABELS: Record<Lane, string> = {
  todo: 'A fazer',
  doing: 'Desenvolvimento',
  done: 'Feito no worktree',
  tested: 'Testado',
  development: 'Development',
  production: 'Produção',
}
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
}
/** A change requested by an editor; the owner's open tab applies it to the local file. */
export type CommandBody =
  | { type: 'setLane'; file: string; lane: Lane }
  | { type: 'setPendingDone'; file: string; index: number; done: boolean }
  | { type: 'createTask'; file: string; content: string }
export type Command = CommandBody & { id: string; by: string; byEmail: string; status: 'pending' | 'done' | 'error'; error?: string }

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
