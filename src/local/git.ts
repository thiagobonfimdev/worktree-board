import './buffer-polyfill'
// Read-only git in the browser: refs and commit graph through isomorphic-git, worktrees and
// "dirty" by reading .git files directly. Nothing here writes to a repository.
import git from 'isomorphic-git'
import type { BranchState, Worktree } from '../core/types'
import { joinPath, NotFound, readText, type FsLike } from './fs'

/** isomorphic-git wants a node-like fs; we only expose reads. */
export function gitFs(fs: FsLike) {
  const stat = async (p: string) => {
    const s = await fs.stat(joinPath(p))
    if (!s) throw new NotFound(p)
    const isDir = s.kind === 'dir'
    return {
      isFile: () => !isDir, isDirectory: () => isDir, isSymbolicLink: () => false,
      size: s.size, mtimeMs: s.mtimeMs, ctimeMs: s.mtimeMs, mode: isDir ? 0o40000 : 0o100644, ino: 0, uid: 0, gid: 0, dev: 0,
    }
  }
  const readOnly = async () => {
    throw new Error('read-only')
  }
  return {
    promises: {
      readFile: async (p: string, opts?: { encoding?: string } | string) => {
        const data = await fs.readFile(joinPath(p))
        const enc = typeof opts === 'string' ? opts : opts?.encoding
        return enc ? new TextDecoder().decode(data) : data
      },
      readdir: (p: string) => fs.readdir(joinPath(p)),
      stat, lstat: stat,
      writeFile: readOnly, mkdir: readOnly, rmdir: readOnly, unlink: readOnly, readlink: readOnly, symlink: readOnly, chmod: readOnly,
    },
  }
}

export interface LocalWorktree extends Worktree {
  /** worktree folder relative to the picked folder; null when it is outside of it */
  rel: string | null
  /** this worktree's index file, relative to the picked folder */
  index: string
}

const headBranch = (head: string) => (/^ref: refs\/heads\/(.+)$/m.exec(head)?.[1] ?? null)
const norm = (p: string) => p.trim().replace(/\\/g, '/').replace(/\/+$/, '')

/** Absolute folder of the picked root, guessed from a linked worktree inside this repo. */
export function guessRoot(repoRel: string, absWorktree: string): string | undefined {
  const a = norm(absWorktree)
  const i = a.indexOf(`/${repoRel}/`)
  return i > 0 ? a.slice(0, i) : undefined
}

export async function listWorktrees(fs: FsLike, repo: string, rootPath?: string): Promise<{ worktrees: LocalWorktree[]; rootPath?: string }> {
  const gitdir = joinPath(repo, '.git')
  const head = await readText(fs, joinPath(gitdir, 'HEAD'))
  const main: LocalWorktree = {
    path: rootPath ? `${rootPath}/${repo}` : repo, rel: repo, index: joinPath(gitdir, 'index'),
    branch: headBranch(head), head: head.trim(), main: true,
  }
  const linked: { name: string; abs: string; head: string }[] = []
  let names: string[] = []
  try {
    names = await fs.readdir(joinPath(gitdir, 'worktrees'))
  } catch (e) {
    if (!(e instanceof NotFound)) throw e
  }
  for (const name of names.sort()) {
    const dir = joinPath(gitdir, 'worktrees', name)
    try {
      const abs = norm(await readText(fs, joinPath(dir, 'gitdir'))).replace(/\/\.git$/, '')
      linked.push({ name, abs, head: await readText(fs, joinPath(dir, 'HEAD')) })
    } catch (e) {
      if (!(e instanceof NotFound)) throw e
    }
  }
  if (!rootPath) for (const l of linked) rootPath ??= guessRoot(repo, l.abs)
  if (rootPath) main.path = `${rootPath}/${repo}`
  const worktrees = [main]
  for (const l of linked) {
    const rel = rootPath && l.abs.startsWith(rootPath + '/') ? l.abs.slice(rootPath.length + 1) : null
    worktrees.push({ path: l.abs, rel, index: joinPath(gitdir, 'worktrees', l.name, 'index'), branch: headBranch(l.head), head: l.head.trim(), main: false })
  }
  return { worktrees, rootPath }
}

interface IndexEntry { path: string; mtimeSec: number; size: number; mode: number; skip: boolean }

/** git index v2/v3 (the default). null for v4 or anything unexpected. */
export function parseIndex(buf: Uint8Array): IndexEntry[] | null {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  if (buf.length < 12 || String.fromCharCode(...buf.subarray(0, 4)) !== 'DIRC') return null
  const version = v.getUint32(4)
  if (version !== 2 && version !== 3) return null
  const count = v.getUint32(8)
  const out: IndexEntry[] = []
  let o = 12
  const dec = new TextDecoder()
  for (let n = 0; n < count; n++) {
    const flags = v.getUint16(o + 60)
    const ext = version >= 3 && flags & 0x4000 ? 2 : 0
    const extFlags = ext ? v.getUint16(o + 62) : 0
    const nameStart = o + 62 + ext
    let nameEnd = buf.indexOf(0, nameStart)
    if (nameEnd < 0) return null
    out.push({
      path: dec.decode(buf.subarray(nameStart, nameEnd)),
      mtimeSec: v.getUint32(o + 8), mode: v.getUint32(o + 24), size: v.getUint32(o + 36),
      skip: (extFlags & 0x4000) !== 0, // skip-worktree
    })
    o += (62 + ext + (nameEnd - nameStart) + 8) & ~7
  }
  return out
}

/** Like `git status`: a tracked file changed or deleted (size/mtime fast path), or an untracked file that is not ignored. */
export async function isDirty(fs: FsLike, wt: LocalWorktree, gitdir: string): Promise<boolean> {
  if (!wt.rel) return false
  let entries: IndexEntry[] | null
  try {
    entries = parseIndex(await fs.readFile(wt.index))
  } catch {
    return false
  }
  if (!entries) return false
  const tracked = new Set<string>()
  const trackedDirs = new Set<string>()
  const checks: IndexEntry[] = []
  for (const e of entries) {
    tracked.add(e.path)
    for (let i = e.path.indexOf('/'); i > 0; i = e.path.indexOf('/', i + 1)) trackedDirs.add(e.path.slice(0, i))
    const type = e.mode & 0o170000
    // skip-worktree, submodule, symlink (the browser can't read a link itself, only its target)
    if (!e.skip && type !== 0o160000 && type !== 0o120000) checks.push(e)
  }
  // the browser answers each file lookup asynchronously, so ask many at once (big repos have 20k+ files)
  const changed = await anyLimit(checks, 64, async (e) => {
    const s = await fs.stat(joinPath(wt.rel!, e.path))
    return !s || s.kind !== 'file' || s.size !== e.size || Math.floor(s.mtimeMs / 1000) !== e.mtimeSec
  })
  if (changed) return true

  const gfs = gitFs(fs)
  const ignored = (p: string) => git.isIgnored({ fs: gfs, dir: wt.rel!, gitdir, filepath: p }).catch(() => false)
  // untracked files: walk the folders (several at a time), skipping ignored ones
  const queue = ['']
  let active = 0
  let found = false
  const visit = async (dir: string) => {
    const names = (await fs.readdir(joinPath(wt.rel!, dir))).filter((n) => n !== '.git')
    return anyLimit(names, 8, async (name) => {
      const p = dir ? `${dir}/${name}` : name
      if (tracked.has(p)) return false
      const s = await fs.stat(joinPath(wt.rel!, p))
      if (s?.kind === 'dir') {
        if (trackedDirs.has(p) || !(await ignored(p))) queue.push(p)
        return false
      }
      return !(await ignored(p))
    })
  }
  const worker = async () => {
    while (!found) {
      const dir = queue.pop()
      if (dir === undefined) {
        if (active === 0) return
        await new Promise((r) => setTimeout(r, 2))
        continue
      }
      active++
      try {
        if (await visit(dir)) found = true
      } catch {
        /* unreadable folder: skip */
      } finally {
        active--
      }
    }
  }
  await Promise.all(Array.from({ length: 16 }, worker))
  return found
}

/** true as soon as `test` is true for any item; runs up to `limit` tests at a time */
export async function anyLimit<T>(items: T[], limit: number, test: (x: T) => Promise<boolean>): Promise<boolean> {
  let next = 0
  let found = false
  const run = async () => {
    while (!found && next < items.length) if (await test(items[next++])) found = true
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run))
  return found
}

/** isomorphic-git's parsed-packfile cache; reuse one per tab so big packs are read once */
export type GitCache = object

async function resolve(fs: ReturnType<typeof gitFs>, gitdir: string, ref: string): Promise<string | null> {
  try {
    return await git.resolveRef({ fs, gitdir, ref })
  } catch {
    return null
  }
}

/** commits from `tip` back to its merge base with `base` (capped; approximate when the branch merged `base` in) */
async function aheadCount(fs: ReturnType<typeof gitFs>, gitdir: string, tip: string, base: string, cache: GitCache, cap = 500): Promise<number> {
  const [mb] = await git.findMergeBase({ fs, gitdir, oids: [tip, base], cache })
  const seen = new Set<string>(mb ? [mb] : [])
  const queue = [tip]
  let n = 0
  while (queue.length && n < cap) {
    const oid = queue.shift()!
    if (seen.has(oid)) continue
    seen.add(oid)
    n++
    const { commit } = await git.readCommit({ fs, gitdir, oid, cache })
    queue.push(...commit.parent)
  }
  return n
}

/** Asks GitHub whether a PR from this branch was merged (catches squash merges). null = can't tell. */
export type MergedCheck = (repo: string, branch: string) => Promise<boolean | null>

export async function branchState(
  fs: FsLike, repo: string, branch: string, target: string | undefined, worktrees: LocalWorktree[], mergedByPr?: MergedCheck, cache: GitCache = {},
): Promise<BranchState> {
  const gfs = gitFs(fs)
  const gitdir = joinPath(repo, '.git')
  const tip = (await resolve(gfs, gitdir, `refs/heads/${branch}`)) ?? (await resolve(gfs, gitdir, `refs/remotes/origin/${branch}`))
  const wt = worktrees.find((w) => w.branch === branch) ?? null
  const dirty = wt ? await isDirty(fs, wt, gitdir) : false
  const base = target ? await resolve(gfs, gitdir, `refs/remotes/origin/${target}`) : null

  let ahead: number | null = null
  let merged: BranchState['merged'] = 'unconfirmed'
  if (tip && base) {
    ahead = await aheadCount(gfs, gitdir, tip, base, cache).catch(() => null)
    if (tip === base || (await git.isDescendent({ fs: gfs, gitdir, oid: base, ancestor: tip, depth: -1, cache }).catch(() => false))) merged = 'yes'
  }
  if (target && merged !== 'yes' && mergedByPr) {
    const byPr = await mergedByPr(repo, branch)
    merged = byPr === true ? 'yes' : byPr === false && tip && base ? 'no' : 'unconfirmed'
  }
  return { exists: tip !== null, worktree: wt?.path ?? null, dirty, ahead, merged }
}
