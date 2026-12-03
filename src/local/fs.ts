/** Minimal file access the scanner needs. Paths are posix and relative to the picked folder ('' = the folder itself). */
export interface Stat { kind: 'file' | 'dir'; size: number; mtimeMs: number }
export interface FsLike {
  readFile(path: string): Promise<Uint8Array>
  writeFile(path: string, data: string): Promise<void>
  readdir(path: string): Promise<string[]>
  /** null when the path does not exist */
  stat(path: string): Promise<Stat | null>
  mkdir(path: string): Promise<void>
  remove(path: string): Promise<void>
}

export const joinPath = (...parts: string[]) => parts.filter(Boolean).join('/').replace(/\/+/g, '/').replace(/^\.?\//, '')
export const readText = async (fs: FsLike, path: string) => new TextDecoder().decode(await fs.readFile(path))

export class NotFound extends Error {
  code = 'ENOENT'
  constructor(path: string) {
    super(`ENOENT: ${path}`)
  }
}

/** File System Access API (Chrome/Edge). One instance per scan: directory handles are cached. */
export class HandleFs implements FsLike {
  private dirs = new Map<string, Promise<FileSystemDirectoryHandle>>()
  constructor(private root: FileSystemDirectoryHandle) {}

  private dir(path: string): Promise<FileSystemDirectoryHandle> {
    path = joinPath(path)
    let d = this.dirs.get(path)
    if (!d) {
      const i = path.lastIndexOf('/')
      d = path === '' ? Promise.resolve(this.root) : this.dir(i < 0 ? '' : path.slice(0, i)).then((p) => p.getDirectoryHandle(path.slice(i + 1)))
      d.catch(() => this.dirs.delete(path))
      this.dirs.set(path, d)
    }
    return d
  }

  private async file(path: string, create = false): Promise<FileSystemFileHandle> {
    path = joinPath(path)
    const i = path.lastIndexOf('/')
    return (await this.dir(i < 0 ? '' : path.slice(0, i))).getFileHandle(path.slice(i + 1), { create })
  }

  async readFile(path: string) {
    try {
      return new Uint8Array(await (await (await this.file(path)).getFile()).arrayBuffer())
    } catch (e) {
      throw notFound(e, path)
    }
  }

  async writeFile(path: string, data: string) {
    const w = await (await this.file(path, true)).createWritable()
    await w.write(data)
    await w.close()
  }

  async mkdir(path: string) {
    let d = this.root
    for (const part of joinPath(path).split('/').filter(Boolean)) d = await d.getDirectoryHandle(part, { create: true })
  }

  async remove(path: string) {
    path = joinPath(path)
    const i = path.lastIndexOf('/')
    await (await this.dir(i < 0 ? '' : path.slice(0, i))).removeEntry(path.slice(i + 1))
  }

  async readdir(path: string) {
    const names: string[] = []
    try {
      for await (const name of (await this.dir(path)).keys()) names.push(name)
    } catch (e) {
      throw notFound(e, path)
    }
    return names
  }

  async stat(path: string): Promise<Stat | null> {
    try {
      const f = await (await this.file(path)).getFile()
      return { kind: 'file', size: f.size, mtimeMs: f.lastModified }
    } catch {
      try {
        await this.dir(path)
        return { kind: 'dir', size: 0, mtimeMs: 0 }
      } catch {
        return null
      }
    }
  }
}

const notFound = (e: unknown, path: string) =>
  e instanceof DOMException && (e.name === 'NotFoundError' || e.name === 'TypeMismatchError') ? new NotFound(path) : e
