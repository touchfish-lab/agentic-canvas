/**
 * Mock 追加生成的边界策略(issue #146): Agent 创建的内容允许超出画板, 一组内容不骑跨画板下边缘。
 */

import { describe, expect, it } from 'vitest'
import { createCanvasStore } from '../../../canvas/store'
import { createAppAssembly } from '../../../app/assembly'
import { AgentHarness } from '../../harness'
import { AgentSession, SessionRecorder } from '../../session'
import { buildSessionHistory } from '../../session/history'
import type { CanvasElement } from '../../../shared/element'
import type { CanvasStoreSnapshot } from '../../../shared/store'
import { computeNextVerticalBaseY } from '../mock-planner'

class MemoryStorage implements Storage {
  private readonly map = new Map<string, string>()
  get length(): number {
    return this.map.size
  }
  clear(): void {
    this.map.clear()
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null
  }
  removeItem(key: string): void {
    this.map.delete(key)
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value)
  }
}

/** 造一个底部停在 bottomY 处的节点(画板坐标) */
function nodeWithBottom(id: string, bottomY: number): CanvasElement {
  return {
    id,
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x: 160, y: bottomY - 84 },
    size: { width: 200, height: 84 },
    text: id,
    style: {},
  } as CanvasElement
}

function snapshotWith(...elements: readonly CanvasElement[]): CanvasStoreSnapshot {
  return {
    document: { elements: Object.fromEntries(elements.map((element) => [element.id, element])) },
  } as unknown as CanvasStoreSnapshot
}

describe('computeNextVerticalBaseY 的边界行为', () => {
  it('空白画布从首行起始', () => {
    expect(computeNextVerticalBaseY(snapshotWith())).toBe(70)
  })

  it('既有内容下方留出间距, 不与既有内容重叠', () => {
    expect(computeNextVerticalBaseY(snapshotWith(nodeWithBottom('a', 284)))).toBe(380)
    // 连线与场景容器是元数据 / 跟随节点, 不参与底部计算
    const connector = {
      id: 'link',
      type: 'connector',
      fromId: 'a',
      toId: 'a',
      position: { x: 0, y: 0 },
      size: { width: 0, height: 4000 },
      style: {},
    } as CanvasElement
    expect(computeNextVerticalBaseY(snapshotWith(nodeWithBottom('a', 284), connector))).toBe(380)
  })

  it('画板将满、整组仍放得下时照常追加在既有内容下方(留在画板内)', () => {
    // 470 + 96 = 566, 566 + 214 = 780 <= 800
    expect(computeNextVerticalBaseY(snapshotWith(nodeWithBottom('a', 470)))).toBe(566)
  })

  it('画板将满、按常规间距会横跨画板下边缘时, 整组下移到画板之下而不是骑跨', () => {
    // 500 + 96 = 596, 596 + 214 = 810 > 800: 标题会在画板内、步骤框在画板外
    expect(computeNextVerticalBaseY(snapshotWith(nodeWithBottom('a', 500)))).toBe(800 + 96)
    // 画板刚好快满: 同样整组落到画板下方, 不夹取、不压在既有内容上
    expect(computeNextVerticalBaseY(snapshotWith(nodeWithBottom('a', 560)))).toBe(800 + 96)
  })

  it('整组恰好贴着画板下边缘放得下时不动; 画板已满时继续向下追加(允许超出画板), 不夹取回画板内', () => {
    // 490 + 96 = 586, 586 + 214 = 800: 恰好放得下
    expect(computeNextVerticalBaseY(snapshotWith(nodeWithBottom('a', 490)))).toBe(586)
    // 704 + 96 = 800: 已到画板下边缘, 顺延而下
    expect(computeNextVerticalBaseY(snapshotWith(nodeWithBottom('a', 704)))).toBe(800)
    expect(computeNextVerticalBaseY(snapshotWith(nodeWithBottom('a', 790)))).toBe(886)
  })

  it('既有内容已在画板之外时, 继续在其下方追加', () => {
    expect(computeNextVerticalBaseY(snapshotWith(nodeWithBottom('a', 1110)))).toBe(1206)
    expect(computeNextVerticalBaseY(snapshotWith(nodeWithBottom('a', 3000)))).toBe(3096)
  })

  it('画板高度可传入: 不骑跨的判断以传入的高度为准', () => {
    expect(computeNextVerticalBaseY(snapshotWith(nodeWithBottom('a', 500)), 1000)).toBe(596)
    expect(computeNextVerticalBaseY(snapshotWith(nodeWithBottom('a', 700)), 1000)).toBe(1096)
  })
})

describe('Mock 连续追加时的落点', () => {
  it('连续 3 轮生成: 第 3 组完整落在画板下方, 各组互不重叠', async () => {
    const store = createCanvasStore()
    const session = new AgentSession('canvas-mock-append', new MemoryStorage())
    const { panelDeps } = createAppAssembly(store, {
      getLocalActorIds: () => 'local-user-1',
      getPeerNames: () => ({}),
    })
    const harness = new AgentHarness({
      runtime: panelDeps.runtime,
      executeTool: panelDeps.executeTool,
      guardToolCall: panelDeps.guardToolCall,
      context: panelDeps.context,
      history: () => buildSessionHistory(session.surfaceEvents()),
      plugins: [new SessionRecorder(session)],
    })

    const replies: string[] = []
    for (let turn = 0; turn < 3; turn += 1) {
      const chunks: string[] = []
      for await (const event of harness.send('生成示例流程图')) {
        if (event.kind === 'text-delta') chunks.push(event.text)
      }
      replies.push(chunks.join(''))
    }

    const nodes = Object.values(store.getDocument().elements).filter(
      (element) => element.type !== 'connector',
    )
    expect(nodes).toHaveLength(12)
    const rows = [70, 380, 896].map((baseY) =>
      nodes.filter((node) => node.position.y === baseY || node.position.y === baseY + 130),
    )
    for (const row of rows) expect(row).toHaveLength(4)
    // 第 1、2 组在画板内, 第 3 组整组(标题与步骤框)都在画板下边缘之外
    expect(rows[2]!.every((node) => node.position.y >= 800)).toBe(true)
    expect(replies[2]).toContain('y=896')

    // 任意两个节点互不重叠
    for (let i = 0; i < nodes.length; i += 1) {
      for (let j = i + 1; j < nodes.length; j += 1) {
        const a = nodes[i]!
        const b = nodes[j]!
        const separated =
          a.position.x + a.size.width <= b.position.x ||
          b.position.x + b.size.width <= a.position.x ||
          a.position.y + a.size.height <= b.position.y ||
          b.position.y + b.size.height <= a.position.y
        expect(separated).toBe(true)
      }
    }
  })
})
