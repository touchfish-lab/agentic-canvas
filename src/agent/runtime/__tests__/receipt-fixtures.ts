import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

// Change 归档后，仍从同一份历史记录回放。
const change = 'verify-canvas-edit-receipts'
const root = 'openspec/changes'
const folder = existsSync(join(root, change))
  ? join(root, change)
  : join(
      root,
      'archive',
      readdirSync(join(root, 'archive')).find((name) => name.endsWith('-' + change)) ?? change,
    )

export const samples = join(folder, 'samples')
export const { scenarios } = JSON.parse(readFileSync(join(folder, 'prompts.json'), 'utf8')) as {
  scenarios: { scene: string; linked: boolean; prompts: string[] }[]
}
