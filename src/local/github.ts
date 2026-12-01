import { joinPath, readText, type FsLike } from './fs'
import type { MergedCheck } from './git'

/** owner/name of the origin remote when it is on github.com */
export async function githubRepo(fs: FsLike, repo: string): Promise<string | null> {
  try {
    const cfg = await readText(fs, joinPath(repo, '.git', 'config'))
    const origin = /\[remote "origin"\]([^[]*)/.exec(cfg)?.[1] ?? ''
    const url = /^\s*url\s*=\s*(.+)$/m.exec(origin)?.[1].trim() ?? ''
    return /github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(url)?.[1] ?? null
  } catch {
    return null
  }
}

/**
 * Squash merges don't show in the graph, so ask GitHub's API (CORS-enabled). The token is optional and
 * only lives in this browser (needed for private repos). Errors give null ("não confirmado").
 */
export function githubMergedCheck(fs: FsLike, token: string | null): MergedCheck {
  const repos = new Map<string, Promise<string | null>>()
  return async (repo, branch) => {
    if (!repos.has(repo)) repos.set(repo, githubRepo(fs, repo))
    const slug = await repos.get(repo)!
    if (!slug) return null
    const owner = slug.split('/')[0]
    const url = `https://api.github.com/repos/${slug}/pulls?state=closed&per_page=10&head=${encodeURIComponent(`${owner}:${branch}`)}`
    try {
      const r = await fetch(url, { headers: { Accept: 'application/vnd.github+json', ...(token ? { Authorization: `Bearer ${token}` } : {}) } })
      if (!r.ok) return null
      return ((await r.json()) as { merged_at: string | null }[]).some((p) => p.merged_at)
    } catch {
      return null
    }
  }
}
