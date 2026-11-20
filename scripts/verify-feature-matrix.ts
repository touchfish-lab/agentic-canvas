/**
 * 校验 e2e/specs/ 下的真实浏览器测试用例是否 100% 绑定覆盖 FEATURE_MATRIX 中的全部 36 个功能点。
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { FEATURE_MATRIX } from '../e2e/helpers/feature-matrix.js'

function collectSpecFiles(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true })
  const files: string[] = []
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...collectSpecFiles(full))
    } else if (entry.isFile() && entry.name.endsWith('.spec.ts')) {
      files.push(full)
    }
  }
  return files.sort()
}

function main(): void {
  const specsDir = resolve(process.cwd(), 'e2e/specs')
  const specFiles = collectSpecFiles(specsDir)
  const registeredIds = new Set(FEATURE_MATRIX.map((item) => item.id))
  const bindings = new Map<string, string[]>()
  const unknownTags: Array<{ readonly tag: string; readonly file: string }> = []

  const tagRegex = /@(F\d+\.\d+)/g
  for (const file of specFiles) {
    const rel = file.slice(process.cwd().length + 1).replace(/\\/g, '/')
    const content = readFileSync(file, 'utf8')
    for (const match of content.matchAll(tagRegex)) {
      const id = match[1]!
      if (!registeredIds.has(id)) {
        unknownTags.push({ tag: id, file: rel })
        continue
      }
      const list = bindings.get(id) ?? []
      if (!list.includes(rel)) list.push(rel)
      bindings.set(id, list)
    }
  }

  console.log('=== agentic-canvas 真机 E2E 功能追踪矩阵校验 ===')
  console.log('| Feature ID | 功能域 | 功能说明 | 绑定 E2E 规格文件 | 状态 |')
  console.log('| --- | --- | --- | --- | --- |')

  const missing: string[] = []
  for (const item of FEATURE_MATRIX) {
    const files = bindings.get(item.id) ?? []
    if (files.length === 0) {
      missing.push(item.id)
    }
    console.log(
      `| ${item.id} | ${item.domain} | ${item.title} | ${files.join(', ') || '—'} | ${files.length > 0 ? 'COVERED' : 'MISSING'} |`,
    )
  }

  const coveredCount = FEATURE_MATRIX.length - missing.length
  const pct = ((coveredCount / FEATURE_MATRIX.length) * 100).toFixed(1)
  console.log(`\n功能点映射覆盖度：${coveredCount}/${FEATURE_MATRIX.length} (${pct}%)`)

  if (unknownTags.length > 0) {
    throw new Error(
      `发现未在 FEATURE_MATRIX 注册的标签: ${unknownTags.map((u) => `${u.tag} (${u.file})`).join(', ')}`,
    )
  }
  if (missing.length > 0) {
    throw new Error(`功能追踪矩阵未达到 100% 覆盖，缺失项: ${missing.join(', ')}`)
  }
}

main()
