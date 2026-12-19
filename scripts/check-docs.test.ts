import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { checkDocuments } from './check-docs'

let root: string
function save(path: string, text: string) {
  writeFileSync(join(root, path), text)
}
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'canvas-docs-'))
  mkdirSync(join(root, 'docs/history'), { recursive: true })
  save('package.json', JSON.stringify({ scripts: { 'test:docs': 'tsx' } }))
  save('README.md', '[索引](docs/) · [参考](https://example.org) · [图](docs/图%201.png#x)')
  save('AGENTS.md', '`npm run test:docs`')
  save('docs/history/README.md', '[原记录](before.md)')
  save('docs/history/before.md', '`npm run retired`')
  save('docs/图 1.png', '')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

it('解析中文路径、目录、引用和命令，允许历史记录保留旧命令', () => {
  save('docs/README.md', '[首页][home]\n\n[home]: ../README.md\n\n`[示例](missing)`')
  expect(checkDocuments(root)).toEqual([])
})

it('指出图片、引用定义、错误转义和越界路径所在行', () => {
  save(
    'docs/page.md',
    '![封面](gone.jpg)\n\n[视频][v]\n\n[v]: gone.mp4\n\n[错误](%ZZ)\n\n[外部](../../)',
  )
  expect(checkDocuments(root)).toEqual(
    ['gone.jpg', 'gone.mp4', '%ZZ', '../../'].map((name, i) =>
      expect.stringContaining('docs/page.md:' + [1, 5, 7, 9][i] + ' 无效本地链接 ' + name),
    ),
  )
})

it('检查命令块、行内命令与普通文本中的脚本名', () => {
  save(
    'AGENTS.md',
    '`npm run check:old`\n\n~~~sh\nnpm run test:docs && npm run no-such\n~~~\n\nnpm run absent.',
  )
  const errors = checkDocuments(root)
  expect(errors).toHaveLength(3)
  expect(errors.join(' ')).toMatch(/check:old.*no-such.*absent/)
})
