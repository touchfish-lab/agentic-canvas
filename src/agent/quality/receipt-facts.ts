/**
 * 基于 CanvasDocument 前后快照与真实提交事务的纯客观画布变化摘要。
 *
 * 只比较真实的文档对象差异，不包含任何自然语言正则意图推断或内容猜想。
 */

import { connectorLabel } from '../../canvas/layout/connectorDirection'
import type { CanvasDocument, CanvasElement } from '../../shared/element'

/** 清洗用于客观回执展示的场景标题，剥离控制字符并截断长度。 */
export function sceneLabel(title: string, fallback = '未命名场景'): string {
  const value = title.trim()
  if (!value || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}「」•]/u.test(value)) return fallback
  return value.slice(0, 40)
}

function elementLabel(el?: CanvasElement): string {
  if (!el) return '缺失节点'
  if (el.type === 'scene') return sceneLabel(el.title)
  return (
    ('text' in el && el.text?.trim().split('\n')[0]?.slice(0, 40)) ||
    (el.type === 'image' ? '图片' : '未命名节点')
  )
}

function formatElementName(doc: CanvasDocument, el: CanvasElement): string {
  if (el.type !== 'connector') return elementLabel(el)
  // 导图分支虽没有箭头，但层级确实由父节点指向子节点。
  const scene = el.sceneId ? doc.elements[el.sceneId] : undefined
  return connectorLabel(
    el,
    (id) => elementLabel(doc.elements[id]),
    scene?.type === 'scene' && scene.template === 'mindmap',
  )
}

/** 对比本轮真实提交的元素集合在 before / after 快照之间的客观变更清单。 */
export function differences(
  before: CanvasDocument,
  after: CanvasDocument,
  ids: ReadonlySet<string>,
): string[] {
  const changes: string[] = []
  for (const id of ids) {
    const a = before.elements[id]
    const b = after.elements[id]
    if (!a && b) {
      changes.push('新增「' + formatElementName(after, b) + '」')
    } else if (a && !b) {
      changes.push('删除原件「' + formatElementName(before, a) + '」')
    } else if (a && b && JSON.stringify(a) !== JSON.stringify(b)) {
      const from = formatElementName(before, a)
      const to = formatElementName(after, b)
      const action =
        a.type === 'connector' &&
        b.type === 'connector' &&
        (a.fromId !== b.fromId || a.toId !== b.toId)
          ? '重连'
          : '原位修改'
      changes.push(action + '「' + from + '」' + (from === to ? '' : '为「' + to + '」'))
    }
  }
  return changes
}

/** 核对某个场景在本轮内相对基准快照是否发生了子元素几何/内容变化（供场景重排验证复用）。 */
export function sceneChanged(
  id: string,
  base: CanvasDocument['elements'],
  after: CanvasDocument['elements'],
  committedIds: Iterable<string>,
): boolean {
  const committed = new Set(committedIds)
  for (const [key, element] of Object.entries(after)) {
    if (element.sceneId !== id || !committed.has(key)) continue
    const prior = base[key]
    if (!prior || JSON.stringify(prior) !== JSON.stringify(element)) return true
  }
  for (const [key, prior] of Object.entries(base)) {
    if (prior.sceneId === id && committed.has(key) && !after[key]) return true
  }
  return false
}
