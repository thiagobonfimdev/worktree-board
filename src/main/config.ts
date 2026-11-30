import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { Workspace } from '../shared/types'

export async function readWorkspaces(file: string): Promise<Workspace[]> {
  try {
    const data = JSON.parse(await readFile(file, 'utf8'))
    return Array.isArray(data) ? data : []
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw e
  }
}

export async function writeWorkspaces(file: string, ws: Workspace[]): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify(ws, null, 2) + '\n', 'utf8')
}
