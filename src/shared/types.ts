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

export interface RepoRef { name: string; path: string }
export interface Workspace { id: string; name: string; tasksDir: string; repos: RepoRef[] }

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

export interface Api {
  listWorkspaces(): Promise<Workspace[]>
  saveWorkspaces(ws: Workspace[]): Promise<void>
  pickDirectory(): Promise<string | null>
  loadBoard(wsId: string, refreshGit: boolean): Promise<Board>
  setLane(file: string, lane: Lane): Promise<void>
  setPendingDone(file: string, index: number, done: boolean): Promise<void>
  onTasksChanged(cb: () => void): () => void
}
