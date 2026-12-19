import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { fromMarkdown } from 'mdast-util-from-markdown'

type Markdown = ReturnType<typeof fromMarkdown>
type Node =
  | Markdown
  | Markdown['children'][number]
  | Extract<Markdown['children'][number], { type: 'paragraph' }>['children'][number]

// 历史正文和题面保留原貌。历史索引仍须能够打开每一份原始材料。
function documents(root: string, dir = 'docs'): string[] {
  return readdirSync(resolve(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const file = dir + '/' + entry.name
    if (file === 'docs/history') return [file + '/README.md']
    if (entry.isDirectory()) return documents(root, file)
    return file.endsWith('.md') && file !== 'docs/PROJECT_BRIEF.md' ? [file] : []
  })
}

function validLink(root: string, source: string, url: string): boolean {
  if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(url)) return true
  const path = url.split(/[?#]/, 1)[0]
  if (!path) return true
  try {
    const target = resolve(dirname(source), decodeURIComponent(path))
    const rel = relative(root, target)
    return rel !== '..' && !rel.startsWith('..' + sep) && existsSync(target)
  } catch {
    return false
  }
}

export function checkDocuments(root: string): string[] {
  const { scripts } = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
    scripts: Record<string, string>
  }
  const errors: string[] = []
  for (const file of ['README.md', 'AGENTS.md', ...documents(root)]) {
    const source = resolve(root, file)
    if (!existsSync(source)) {
      errors.push(file + ' 缺少文档')
      continue
    }
    const tree = fromMarkdown(readFileSync(source, 'utf8'))
    function visit(node: Node) {
      const location = file + ':' + (node.position?.start.line ?? 1)
      if ('url' in node && !validLink(root, source, node.url)) {
        errors.push(location + ' 无效本地链接 ' + node.url)
      }
      if (node.type === 'inlineCode' || node.type === 'code' || node.type === 'text') {
        for (const [, name] of node.value.matchAll(/\bnpm\s+run\s+([\w:-]+(?:\.[\w:-]+)*)/g)) {
          if (!Object.hasOwn(scripts, name)) errors.push(location + ' 未定义的 npm 脚本 ' + name)
        }
      }
      if ('children' in node) node.children.forEach(visit)
    }
    visit(tree)
  }
  return errors
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const errors = checkDocuments(process.cwd())
  if (errors.length) {
    console.error(errors.join('\n'))
    process.exitCode = 1
  } else {
    console.log('现行文档的本地路径和 npm 脚本检查通过')
  }
}
