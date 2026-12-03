// Test-only FsLike over the real disk, so the scanner runs in Vitest against temp git repos.
import { promises as fsp } from 'node:fs'
import { join } from 'node:path'
import { NotFound, type FsLike } from './fs'

export function nodeFs(root: string): FsLike {
  const abs = (p: string) => join(root, p)
  const wrap = async <T>(p: string, f: () => Promise<T>) => {
    try {
      return await f()
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT' || (e as NodeJS.ErrnoException).code === 'ENOTDIR') throw new NotFound(p)
      throw e
    }
  }
  return {
    readFile: (p) => wrap(p, async () => new Uint8Array(await fsp.readFile(abs(p)))),
    writeFile: (p, d) => fsp.writeFile(abs(p), d, 'utf8'),
    mkdir: async (p) => void (await fsp.mkdir(abs(p), { recursive: true })),
    remove: (p) => fsp.unlink(abs(p)),
    readdir: (p) => wrap(p, () => fsp.readdir(abs(p))),
    stat: async (p) => {
      try {
        const s = await fsp.stat(abs(p))
        return { kind: s.isDirectory() ? 'dir' : 'file', size: s.size, mtimeMs: s.mtimeMs }
      } catch {
        return null
      }
    },
  }
}
