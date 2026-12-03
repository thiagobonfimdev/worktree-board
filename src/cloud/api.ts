import {
  createUserWithEmailAndPassword, sendEmailVerification, sendPasswordResetEmail, signInWithEmailAndPassword, signOut, type User,
} from 'firebase/auth'
import {
  addDoc, collection, deleteDoc, doc, onSnapshot, query, serverTimestamp, setDoc, updateDoc, where, writeBatch, getDocs, orderBy, limit,
} from 'firebase/firestore'
import type { BoardSnapshot, Command, CommandBody, Role, Workspace } from '../core/types'
import { auth, db } from './firebase'

export const emailOf = (u: User) => (u.email ?? '').toLowerCase()

export async function signUp(email: string, password: string) {
  const { user } = await createUserWithEmailAndPassword(auth, email.trim(), password)
  await sendEmailVerification(user)
}
export const signIn = (email: string, password: string) => signInWithEmailAndPassword(auth, email.trim(), password)
export const logOut = () => signOut(auth)
export const resetPassword = (email: string) => sendPasswordResetEmail(auth, email.trim())
export const resendVerification = () => auth.currentUser && sendEmailVerification(auth.currentUser)

const wsCol = collection(db, 'workspaces')

/** Workspaces I own plus the ones my email was invited to. */
export function watchWorkspaces(user: User, cb: (ws: Workspace[]) => void, onError: (e: Error) => void) {
  const mine = new Map<string, Workspace>()
  const shared = new Map<string, Workspace>()
  const emit = () => cb([...new Map([...shared, ...mine]).values()].sort((a, b) => a.name.localeCompare(b.name)))
  const listen = (q: ReturnType<typeof query>, into: Map<string, Workspace>) =>
    onSnapshot(q, (s) => {
      into.clear()
      s.forEach((d) => into.set(d.id, { ...(d.data() as Omit<Workspace, 'id'>), id: d.id }))
      emit()
    }, onError)
  const a = listen(query(wsCol, where('owner', '==', user.uid)), mine)
  const b = listen(query(wsCol, where('memberEmails', 'array-contains', emailOf(user))), shared)
  return () => {
    a()
    b()
  }
}

export async function createWorkspace(user: User, name: string): Promise<string> {
  const ref = doc(wsCol)
  const ws: Omit<Workspace, 'id'> = { name, owner: user.uid, ownerEmail: emailOf(user), members: {}, memberEmails: [], tasksDir: '', repos: [] }
  await setDoc(ref, ws)
  return ref.id
}

export const updateWorkspace = (id: string, patch: Partial<Omit<Workspace, 'id' | 'owner' | 'ownerEmail'>>) => updateDoc(doc(wsCol, id), patch)

export async function setMember(ws: Workspace, email: string, role: Role | null) {
  const e = email.trim().toLowerCase()
  const members = { ...ws.members }
  if (role) members[e] = role
  else delete members[e]
  await updateWorkspace(ws.id, { members, memberEmails: Object.keys(members) })
}

/** Deletes the workspace and its board/commands (owner only). */
export async function deleteWorkspace(id: string) {
  const batch = writeBatch(db)
  for (const sub of ['board', 'commands']) (await getDocs(collection(db, 'workspaces', id, sub))).forEach((d) => batch.delete(d.ref))
  batch.delete(doc(wsCol, id))
  await batch.commit()
}

// shortcut: whole board in one doc (Firestore limit 1 MiB); split into one doc per card if it ever gets near that.
const boardRef = (wsId: string) => doc(db, 'workspaces', wsId, 'board', 'current')
export const publishBoard = (wsId: string, snap: BoardSnapshot) => setDoc(boardRef(wsId), JSON.parse(JSON.stringify(snap)))
export const watchBoard = (wsId: string, cb: (s: BoardSnapshot | null) => void, onError: (e: Error) => void) =>
  onSnapshot(boardRef(wsId), (d) => cb(d.exists() ? (d.data() as BoardSnapshot) : null), onError)

const cmdCol = (wsId: string) => collection(db, 'workspaces', wsId, 'commands')
export const sendCommand = (wsId: string, user: User, body: CommandBody) =>
  addDoc(cmdCol(wsId), { ...body, by: user.uid, byEmail: emailOf(user), status: 'pending', createdAt: serverTimestamp() })

/** Owner: pending changes from editors. Others: their own latest changes, in any status, to follow them until they reach the board. */
export function watchCommands(wsId: string, user: User, owner: boolean, cb: (c: Command[]) => void, onError: (e: Error) => void) {
  const q = owner
    ? query(cmdCol(wsId), where('status', '==', 'pending'))
    : query(cmdCol(wsId), where('by', '==', user.uid), orderBy('createdAt', 'desc'), limit(50))
  return onSnapshot(q, (s) => cb(s.docs.map((d) => ({ ...d.data(), id: d.id }) as Command)), onError)
}
export const finishCommand = (wsId: string, id: string, error?: string) =>
  updateDoc(doc(cmdCol(wsId), id), error ? { status: 'error', error } : { status: 'done' })
export const removeCommand = (wsId: string, id: string) => deleteDoc(doc(cmdCol(wsId), id))
