// Folder handles live in IndexedDB so the browser remembers the folder between visits. With Chrome's
// "Permitir em todas as visitas" the permission persists too, and no prompt shows up again.

type Perm = 'granted' | 'denied' | 'prompt'
interface PermHandle extends FileSystemDirectoryHandle {
  queryPermission(o: { mode: 'readwrite' }): Promise<Perm>
  requestPermission(o: { mode: 'readwrite' }): Promise<Perm>
}
declare global {
  interface Window { showDirectoryPicker?: (o?: { id?: string; mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle> }
}

export const fsAccessSupported = () => typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function'

function store<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('worktree-board', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('handles')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const req = run(open.result.transaction('handles', mode).objectStore('handles'))
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    }
  })
}

export const loadHandle = (wsId: string) => store<FileSystemDirectoryHandle | undefined>('readonly', (s) => s.get(wsId))
export const saveHandle = (wsId: string, h: FileSystemDirectoryHandle) => store('readwrite', (s) => s.put(h, wsId))
export const forgetHandle = (wsId: string) => store('readwrite', (s) => s.delete(wsId))

export async function pickFolder(wsId: string): Promise<FileSystemDirectoryHandle> {
  const h = await window.showDirectoryPicker!({ id: 'worktree-board', mode: 'readwrite' })
  await saveHandle(wsId, h)
  return h
}

export const permission = (h: FileSystemDirectoryHandle) => (h as PermHandle).queryPermission({ mode: 'readwrite' })
/** must run inside a click handler */
export const askPermission = (h: FileSystemDirectoryHandle) => (h as PermHandle).requestPermission({ mode: 'readwrite' })

/** GitHub token for squash-merge checks: kept only in this browser, never sent to Firebase. */
export const githubToken = {
  get: () => {
    try {
      return localStorage.getItem('wb.githubToken')
    } catch {
      return null
    }
  },
  set: (t: string) => {
    try {
      if (t) localStorage.setItem('wb.githubToken', t)
      else localStorage.removeItem('wb.githubToken')
    } catch {
      /* storage blocked: token just won't be remembered */
    }
  },
}

/** Subfolders of the picked folder: the ones with .git are repos, the rest can hold the task files. */
export async function listSubfolders(h: FileSystemDirectoryHandle): Promise<{ name: string; isRepo: boolean }[]> {
  const out: { name: string; isRepo: boolean }[] = []
  for await (const [name, child] of (h as unknown as AsyncIterable<[string, FileSystemHandle]>)) {
    if (child.kind !== 'directory' || name.startsWith('.') || name === 'node_modules') continue
    let isRepo = false
    try {
      await (child as FileSystemDirectoryHandle).getDirectoryHandle('.git')
      isRepo = true
    } catch {
      /* not a repo */
    }
    out.push({ name, isRepo })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}
