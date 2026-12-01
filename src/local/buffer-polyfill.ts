// isomorphic-git also reaches for the global Buffer in the browser.
import { Buffer } from 'buffer'

const g = globalThis as { Buffer?: typeof Buffer }
g.Buffer ??= Buffer
