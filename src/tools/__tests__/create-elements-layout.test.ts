import { extractSearchableElementText } from '../../agent/search/keyword'
import { serializeCanvasDocumentJson } from '../../canvas/export'
import {
  createIncrementalStreamingGhostParser,
  parseStreamingToolGhosts,
} from '../../agent/harness/streamingGhostParser'
import { describe, expect, it } from 'vitest'
import type { CanvasElement, ConnectorElement } from '../../shared/element'
import type { ToolCall } from '../protocol'
import { createBuiltinToolRegistry } from '../builtin'
import { createCanvasStore } from '../../canvas/store'
import { partitionContentTop, partitionTitleBox } from '../../canvas/layout/partitionGrid'
import { routeEdge, overlaps } from '../../canvas/layout/spatial'
import { resolveConnectorPath, connectorLabelBox } from '../../canvas/renderer/connectorPath'
import { createTempIdScope } from '../temp-id'
import type { ToolExecutionContext, ToolStorePort } from '../registry'
import { measureAutoSize } from '../builtin/create-elements-layout'

function setup() {
  const store = createCanvasStore()
  const port: ToolStorePort = {
    apply: (tx) => store.applyTransaction(tx),
    getDocument: () => store.getDocument(),
  }
  const registry = createBuiltinToolRegistry()
  const ctx: ToolExecutionContext = {
    actorId: 'agent-freeform',
    episode: 'ep-freeform',
    store: port,
    tempIds: createTempIdScope(() => `el-${Math.random().toString(36).slice(2, 8)}`),
  }
  return { store, registry, ctx }
}

const call = (input: Record<string, unknown>, callId = 'call-layout'): ToolCall => ({
  callId,
  toolName: 'create_elements',
  input,
})

function hasAnyOverlap(elements: readonly CanvasElement[]): boolean {
  const nodes = elements.filter((el) => el.type !== 'connector' && el.type !== 'scene')
  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      const a = nodes[i]!
      const b = nodes[j]!
      const aContainsB =
        a.position.x <= b.position.x &&
        a.position.y <= b.position.y &&
        a.position.x + a.size.width >= b.position.x + b.size.width &&
        a.position.y + a.size.height >= b.position.y + b.size.height
      const bContainsA =
        b.position.x <= a.position.x &&
        b.position.y <= a.position.y &&
        b.position.x + b.size.width >= a.position.x + a.size.width &&
        b.position.y + b.size.height >= a.position.y + a.size.height
      if (aContainsB || bContainsA) continue
      const overlap =
        a.position.x < b.position.x + b.size.width &&
        a.position.x + a.size.width > b.position.x &&
        a.position.y < b.position.y + b.size.height &&
        a.position.y + a.size.height > b.position.y
      if (overlap) return true
    }
  }
  return false
}

function allInSafeBounds(elements: readonly CanvasElement[]): boolean {
  return elements
    .filter((el) => el.type !== 'connector' && el.type !== 'scene')
    .every(
      (el) =>
        Number.isFinite(el.position.x) &&
        Number.isFinite(el.position.y) &&
        el.position.x >= 24 &&
        el.position.y >= 24 &&
        el.size.width > 0 &&
        el.size.height > 0,
    )
}

describe('create_elements · 自由创作声明式布局、自适应尺寸与防重叠', () => {
  it('长文本按自然行数增长，不因固定高度上限裁切', () => {
    const body = '阶段目标与检查动作：验证上线后每一轮反馈都完整进入复盘清单。'.repeat(48)
    const text = measureAutoSize(
      'text',
      body,
      undefined,
      { fontSize: 16 },
      { width: 220, height: 48 },
    )
    const shape = measureAutoSize(
      'shape',
      body,
      'rectangle',
      { fontSize: 16 },
      { width: 220, height: 48 },
    )
    expect(text.width).toBe(380)
    expect(text.height).toBeGreaterThan(200)
    expect(shape.width).toBeGreaterThanOrEqual(220)
    expect(shape.height).toBeGreaterThan(200)
  })

  it('纯文本元素创建后尺寸能容纳显式多行正文', async () => {
    const { store, registry, ctx } = setup()
    const body = '节点说明包含执行动作、完成标准与风险回退。'.repeat(18)
    const result = await registry.execute(
      call({
        autoSize: true,
        elements: [
          {
            kind: 'text',
            tempId: 'tmp-long-note',
            position: { x: 80, y: 100 },
            size: { width: 220, height: 48 },
            text: `${body}\n复核记录：逐项确认输出与约束。`,
            style: { fontSize: 16, textAlign: 'left' },
          },
        ],
      }),
      ctx,
    )

    expect(result.ok).toBe(true)
    const note = Object.values(store.getDocument().elements).find(
      (element) => element.type === 'text' && element.text.includes('节点说明'),
    )
    expect(note?.type).toBe('text')
    if (note?.type === 'text') {
      expect(note.size.width).toBeGreaterThanOrEqual(220)
      expect(note.size.height).toBeGreaterThan(200)
      expect(note.text.endsWith('复核记录：逐项确认输出与约束。')).toBe(true)
    }
  })

  it('两层底框按大内框的实际边界为外层多行标题留白，保留组内相对位置', async () => {
    const { store, registry, ctx } = setup()
    const elements = [
      {
        text: '微习惯与身份认同\n每天进步 1%',
        position: { x: 40, y: 40 },
        size: { width: 540, height: 240 },
      },
      { text: '环境设计', position: { x: 60, y: 60 }, size: { width: 500, height: 180 } },
      { text: '睡前收起手机', position: { x: 84, y: 72 }, size: { width: 200, height: 56 } },
      { text: '摆好跑鞋', position: { x: 84, y: 150 }, size: { width: 200, height: 56 } },
    ].map((n, i) => ({ ...n, kind: 'shape', tempId: 'tmp-nested-' + i }))
    const result = await registry.execute(call({ elements, autoSize: true }), ctx)
    if (!result.ok) throw new Error(result.message)
    const map = store.getDocument().elements
    const [outer, inner, first, second] = result.affectedIds.map((id) => map[id]!)
    if (outer?.type !== 'shape' || inner?.type !== 'shape' || !first || !second)
      throw new Error('缺少嵌套卡片')
    for (const [frame, child] of [
      [outer, inner],
      [inner, first],
      [inner, second],
    ] as const) {
      const title = partitionTitleBox(frame, frame.text, 14, Object.values(map))
      expect(title?.side).toBe('top')
      expect(child.position.y).toBeGreaterThanOrEqual(partitionContentTop(frame, frame.text, 14))
      expect(child.position.y + child.size.height).toBeLessThanOrEqual(
        frame.position.y + frame.size.height,
      )
    }
    expect(second.position.y - first.position.y).toBe(78)
  })

  it('带标题的背景容器把内部卡片放在标题带下方并包住全部内容', async () => {
    const { store, registry, ctx } = setup()
    const result = await registry.execute(
      call({
        autoSize: true,
        avoidOverlap: false,
        elements: [
          {
            kind: 'shape',
            shapeKind: 'rectangle',
            tempId: 'tmp-container',
            position: { x: 100, y: 100 },
            size: { width: 500, height: 140 },
            text: '今晚就能落地 · 对应环境设计分支',
            style: { fill: '#e8f2ec', stroke: '#49765d' },
          },
          {
            kind: 'shape',
            tempId: 'tmp-card-a',
            position: { x: 112, y: 110 },
            size: { width: 220, height: 58 },
            text: '睡前开启手机灰阶',
          },
          {
            kind: 'shape',
            tempId: 'tmp-card-b',
            position: { x: 344, y: 110 },
            size: { width: 220, height: 58 },
            text: '手机放在卧室门外',
          },
        ],
      }),
      ctx,
    )
    expect(result.ok).toBe(true)
    const elements = Object.values(store.getDocument().elements)
    const frame = elements.find(
      (element) =>
        element.id.startsWith('el-') && element.type === 'shape' && element.text.includes('今晚'),
    )!
    const children = elements.filter((element) => element !== frame)
    expect(children.every((child) => child.position.y >= frame.position.y + 44)).toBe(true)
    expect(
      children.every(
        (child) => child.position.y + child.size.height <= frame.position.y + frame.size.height - 8,
      ),
    ).toBe(true)
  })

  it('update_elements 改成长正文时同步扩展节点高度', async () => {
    const { store, registry, ctx } = setup()
    const created = await registry.execute(
      call({
        elements: [
          {
            kind: 'shape',
            tempId: 'tmp-growing-card',
            position: { x: 100, y: 100 },
            size: { width: 180, height: 68 },
            text: '阶段一',
            style: { fontSize: 14 },
          },
        ],
      }),
      ctx,
    )
    expect(created.ok).toBe(true)
    const card = Object.values(store.getDocument().elements).find(
      (element) => element.type === 'shape' && element.text === '阶段一',
    )!
    const originalHeight = card.size.height
    const body = '阶段目标、执行动作与上线检查：完整记录每一轮反馈，避免信息遗漏。'.repeat(24)
    const updated = await registry.execute(
      {
        callId: 'call-update-long-text',
        toolName: 'update_elements',
        input: { updates: [{ elementId: card.id, text: body }] },
      },
      ctx,
    )
    expect(updated.ok).toBe(true)
    const next = store.getDocument().elements[card.id]!
    expect(next.size.height).toBeGreaterThan(originalHeight)
    expect(next.size.height).toBeGreaterThan(200)
    if (next.type === 'shape' || next.type === 'text') expect(next.text).toBe(body)
  })

  it('layered-lr 支持省略 position/size、混合图形与连线标签，自动分层且零重叠', async () => {
    const { store, registry, ctx } = setup()
    const input = {
      layout: 'layered-lr',
      elements: [
        {
          kind: 'text',
          tempId: 'tmp-title',
          text: '订单处理系统架构',
          style: { fontSize: 24, fontWeight: 700 },
        },
        { kind: 'shape', shapeKind: 'circle', tempId: 'tmp-user', text: '客户端' },
        { kind: 'shape', shapeKind: 'hexagon', tempId: 'tmp-gw', text: 'API 网关\n鉴权与限流' },
        { kind: 'shape', shapeKind: 'diamond', tempId: 'tmp-check', text: '风控校验' },
        { kind: 'shape', shapeKind: 'rectangle', tempId: 'tmp-order', text: '订单服务' },
        { kind: 'shape', shapeKind: 'rectangle', tempId: 'tmp-db', text: 'MySQL 主从库' },
        {
          kind: 'connector',
          tempId: 'tmp-c1',
          fromTempId: 'tmp-user',
          toTempId: 'tmp-gw',
          text: 'HTTPS',
        },
        {
          kind: 'connector',
          tempId: 'tmp-c2',
          fromTempId: 'tmp-gw',
          toTempId: 'tmp-check',
          text: '路由',
        },
        {
          kind: 'connector',
          tempId: 'tmp-c3',
          fromTempId: 'tmp-check',
          toTempId: 'tmp-order',
          text: '通过',
        },
        {
          kind: 'connector',
          tempId: 'tmp-c4',
          fromTempId: 'tmp-order',
          toTempId: 'tmp-db',
          text: '落库',
        },
      ],
    }

    const dry = await registry.dryRun(call(input), ctx)
    expect(dry.kind).toBe('plan')
    expect(Object.keys(store.getDocument().elements)).toHaveLength(0)

    const res = await registry.execute(call(input), ctx)
    expect(res.ok).toBe(true)
    const elements = Object.values(store.getDocument().elements)
    expect(elements).toHaveLength(10)
    expect(hasAnyOverlap(elements)).toBe(false)
    expect(allInSafeBounds(elements)).toBe(true)

    // 左到右拓扑递增
    const byText = (t: string) => elements.find((el) => (el as { text?: string }).text === t)!
    expect(byText('客户端').position.x).toBeLessThan(byText('API 网关\n鉴权与限流').position.x)
    expect(byText('API 网关\n鉴权与限流').position.x).toBeLessThan(byText('风控校验').position.x)
    expect(byText('订单服务').position.x).toBeLessThan(byText('MySQL 主从库').position.x)

    // 连线保留边标签并自动补全横向正交锚点
    const httpsConn = elements.find(
      (el): el is ConnectorElement => el.type === 'connector' && el.text === 'HTTPS',
    )
    expect(httpsConn?.fromAnchor).toBe('right')
    expect(httpsConn?.toAnchor).toBe('left')
  })

  it.each(['layered-lr', 'layered-tb', 'radial'])(
    '%s 仅起点有箭头时按可见方向建图，流式预览、试算、提交保留原始端点',
    async (layout) => {
      const { registry, ctx, store } = setup()
      const nodes = ['B', 'A', 'C'].map((text) => ({ kind: 'shape', tempId: 'tmp-' + text, text }))
      const reverse = {
        kind: 'connector',
        tempId: 'tmp-AB',
        fromTempId: 'tmp-B',
        toTempId: 'tmp-A',
        style: { arrowStart: true, arrowEnd: false },
      }
      const branch = { kind: 'connector', tempId: 'tmp-AC', fromTempId: 'tmp-A', toTempId: 'tmp-C' }
      const input = { layout, elements: [...nodes, reverse, branch] }
      const preview = await registry.dryRun(call(input), ctx)
      if (preview.kind !== 'plan') throw new Error('缺少反向分支预览')
      const result = await registry.execute(call(input), ctx)
      if (!result.ok) throw new Error(result.message)
      const bindings = ctx.tempIds.bindings()
      const byId = (id: string) => store.getDocument().elements[bindings.get('tmp-' + id)!]!
      const axis = layout === 'layered-tb' ? 'y' : 'x'
      expect(byId('A').position[axis]).toBeLessThan(byId('B').position[axis])
      if (layout === 'radial') {
        expect(byId('C').position.x).toBeLessThan(byId('A').position.x)
      } else {
        expect(byId('C').position[axis]).toEqual(byId('B').position[axis])
        const ghosts = parseStreamingToolGhosts('create_elements', JSON.stringify(input), 'flow')
        for (const { text } of nodes)
          expect(ghosts).toContainEqual(
            expect.objectContaining({ text, position: byId(text).position }),
          )
      }
      for (const [i, { text }] of nodes.entries())
        expect(preview.plan.creates[i]!.data?.position).toEqual(byId(text).position)
      const anchors = {
        fromAnchor: axis === 'x' ? 'left' : 'top',
        toAnchor: axis === 'x' ? 'right' : 'bottom',
      }
      expect(preview.plan.creates[3]!.data).toMatchObject({ ...anchors, style: reverse.style })
      expect(byId('AB')).toMatchObject({
        ...anchors,
        fromId: byId('B').id,
        toId: byId('A').id,
        style: reverse.style,
      })
    },
  )

  it.each(['layered-lr', 'layered-tb'])(
    '%s 显式流程的 11 步计算链在预览与提交时沿主轴前进',
    async (layout) => {
      const { registry, ctx, store } = setup()
      const nodes = Array.from({ length: 11 }, (_, i) => ({
        kind: 'shape',
        flowRole: 'process',
        tempId: 'tmp-step-' + i,
        text: '计算步骤 ' + i,
      }))
      const edges = nodes.slice(1).map((node, i) => ({
        kind: 'connector',
        tempId: 'tmp-edge-' + i,
        fromTempId: nodes[i]!.tempId,
        toTempId: node.tempId,
      }))
      const input = { layout, elements: [...nodes, ...edges] }
      const ghosts = parseStreamingToolGhosts('create_elements', JSON.stringify(input), 'chain')
      expect(ghosts).toHaveLength(nodes.length + edges.length)
      const preview = await registry.dryRun(call(input), ctx)
      if (preview.kind !== 'plan') throw new Error('缺少完整长链预览')
      expect(preview.plan.creates).toHaveLength(nodes.length + edges.length)
      expect(store.getSnapshot().transactions).toHaveLength(0)
      const result = await registry.execute(call(input), ctx)
      if (!result.ok) throw new Error(result.message)
      const elements = store.getDocument().elements
      const axis = layout === 'layered-lr' ? 'x' : 'y'
      expect(Object.values(elements).filter((n) => n.type === 'connector')).toHaveLength(
        edges.length,
      )
      const bindings = ctx.tempIds.bindings()
      for (const [i, edge] of edges.entries()) {
        const fromId = bindings.get(edge.fromTempId)!
        const toId = bindings.get(edge.toTempId)!
        expect(ghosts[nodes.length + i]).toMatchObject({
          kind: 'connector',
          fromKey: 'chain:el:' + edge.fromTempId,
          toKey: 'chain:el:' + edge.toTempId,
        })
        expect(elements[bindings.get(edge.tempId)!]).toMatchObject({ fromId, toId })
        expect(preview.plan.creates[nodes.length + i]?.data).toMatchObject({
          fromId: preview.plan.creates[i]?.id,
          toId: preview.plan.creates[i + 1]?.id,
        })
      }
      for (const [i, node] of nodes.entries()) {
        const actual = elements[bindings.get(node.tempId)!]!
        expect(preview.plan.creates[i]?.data).toMatchObject({
          text: node.text,
          position: actual.position,
        })
        expect(ghosts).toContainEqual(
          expect.objectContaining({ text: node.text, position: actual.position }),
        )
      }
      for (const edge of Object.values(elements)) {
        if (edge.type !== 'connector') continue
        expect(elements[edge.toId]!.position[axis]).toBeGreaterThan(
          elements[edge.fromId]!.position[axis],
        )
      }
    },
  )

  it('10 层带边标签的长链路在 layered-lr 下自动蛇形折行，零重叠且为边标签留出水平间距', async () => {
    const { store, registry, ctx } = setup()
    const nodeDefs = Array.from({ length: 10 }, (_, i) => ({
      kind: 'shape' as const,
      shapeKind: i === 3 ? ('diamond' as const) : ('rectangle' as const),
      tempId: `tmp-s-${i}`,
      text: `阶段 ${i + 1}\n核心处理节点`,
    }))
    const edgeDefs = Array.from({ length: 9 }, (_, i) => ({
      kind: 'connector' as const,
      tempId: `tmp-e-${i}`,
      fromTempId: `tmp-s-${i}`,
      toTempId: `tmp-s-${i + 1}`,
      text: `步骤 ${i + 1}`,
    }))
    const res = await registry.execute(
      call({ layout: 'layered-lr', elements: [...nodeDefs, ...edgeDefs] }),
      ctx,
    )
    expect(res.ok).toBe(true)
    const elements = Object.values(store.getDocument().elements)
    expect(hasAnyOverlap(elements)).toBe(false)
    expect(allInSafeBounds(elements)).toBe(true)
    // 确认已自动折成两行（前段在上、后段在下），且同行相邻节点之间水平间隙 >= 80px，边标签不被遮挡
    const first = elements.find((el) => (el as { text?: string }).text?.startsWith('阶段 1'))!
    const last = elements.find((el) => (el as { text?: string }).text?.startsWith('阶段 10'))!
    expect(last.position.y).toBeGreaterThan(first.position.y + 100)
    const second = elements.find((el) => (el as { text?: string }).text?.startsWith('阶段 2'))!
    expect(second.position.x - (first.position.x + first.size.width)).toBeGreaterThanOrEqual(80)
  })

  it('radial 自由放射布局支持跨分支虚线关联并自动启用贝塞尔曲线', async () => {
    const { store, registry, ctx } = setup()
    const res = await registry.execute(
      call({
        layout: 'radial',
        elements: [
          { kind: 'shape', tempId: 'tmp-root', text: 'AI Agent 核心' },
          { kind: 'shape', tempId: 'tmp-b1', text: '感知与上下文' },
          { kind: 'shape', tempId: 'tmp-b2', text: '规划与推理' },
          { kind: 'shape', tempId: 'tmp-b3', text: '工具执行' },
          { kind: 'shape', tempId: 'tmp-b4', text: '记忆与反思' },
          { kind: 'shape', tempId: 'tmp-c1', text: '画布检索' },
          { kind: 'shape', tempId: 'tmp-c2', text: '事务落库' },
          { kind: 'connector', tempId: 'tmp-e1', fromTempId: 'tmp-root', toTempId: 'tmp-b1' },
          { kind: 'connector', tempId: 'tmp-e2', fromTempId: 'tmp-root', toTempId: 'tmp-b2' },
          { kind: 'connector', tempId: 'tmp-e3', fromTempId: 'tmp-root', toTempId: 'tmp-b3' },
          { kind: 'connector', tempId: 'tmp-e4', fromTempId: 'tmp-root', toTempId: 'tmp-b4' },
          { kind: 'connector', tempId: 'tmp-e5', fromTempId: 'tmp-b1', toTempId: 'tmp-c1' },
          { kind: 'connector', tempId: 'tmp-e6', fromTempId: 'tmp-b3', toTempId: 'tmp-c2' },
          // 跨分支虚线关联：自由建图独有能力
          {
            kind: 'connector',
            tempId: 'tmp-cross',
            fromTempId: 'tmp-c2',
            toTempId: 'tmp-b4',
            text: '写入经验',
            style: { strokeStyle: 'dashed', arrowEnd: true },
          },
        ],
      }),
      ctx,
    )
    expect(res.ok).toBe(true)
    const elements = Object.values(store.getDocument().elements)
    expect(hasAnyOverlap(elements)).toBe(false)
    expect(allInSafeBounds(elements)).toBe(true)
    const connectors = elements.filter((el): el is ConnectorElement => el.type === 'connector')
    expect(connectors.every((c) => c.style.pathStyle === 'bezier')).toBe(true)
  })

  it('radial 遇到九角色多向关系回路时将节点散布成无重叠关系网', async () => {
    const { store, registry, ctx } = setup()
    const roleNames = [
      '唐僧',
      '孙悟空',
      '猪八戒',
      '沙僧',
      '白龙马',
      '观音',
      '如来',
      '二郎神',
      '牛魔王',
    ]
    const relations: [number, number][] = [
      [0, 1],
      [0, 2],
      [0, 3],
      [1, 2],
      [1, 5],
      [1, 7],
      [1, 8],
      [2, 3],
      [3, 4],
      [5, 6],
      [6, 7],
      [7, 1],
      [8, 1],
    ]
    const result = await registry.execute(
      call({
        layout: 'radial',
        elements: [
          ...roleNames.map((text, index) => ({ kind: 'shape', tempId: 'tmp-role-' + index, text })),
          ...relations.map(([from, to], index) => ({
            kind: 'connector',
            tempId: 'tmp-relation-' + index,
            fromTempId: 'tmp-role-' + from,
            toTempId: 'tmp-role-' + to,
            text: '关系' + index,
          })),
        ],
      }),
      ctx,
    )
    if (!result.ok) throw new Error(result.message)
    const map = store.getDocument().elements
    const elements = Object.values(map)
    const nodes = elements.filter((item) => item.type === 'shape')
    expect(nodes).toHaveLength(9)
    expect(hasAnyOverlap(nodes)).toBe(false)
    const centers = nodes.map((node) => ({
      x: node.position.x + node.size.width / 2,
      y: node.position.y + node.size.height / 2,
    }))
    expect(new Set(centers.map((point) => point.x)).size).toBeGreaterThanOrEqual(6)
    expect(new Set(centers.map((point) => point.y)).size).toBeGreaterThanOrEqual(5)
    expect(allInSafeBounds(elements)).toBe(true)
    const labels = elements
      .filter((item) => item.type === 'connector')
      .map((link) => {
        const { mid } = resolveConnectorPath(link, routeEdge(link, map))
        const { x, y, width, height } = connectorLabelBox(mid, link.text!)
        return { position: { x, y }, size: { width, height } }
      })
    expect(labels).toHaveLength(relations.length)
    for (const [index, label] of labels.entries()) {
      expect(nodes.some((node) => overlaps(label, node))).toBe(false)
      expect(labels.slice(0, index).some((other) => overlaps(label, other))).toBe(false)
    }
  })

  it('layered-tb 与 grid 均能在安全区内零重叠排布（含环路安全破环）', async () => {
    const { store, registry, ctx } = setup()
    const tb = await registry.execute(
      call({
        layout: 'layered-tb',
        elements: [
          { kind: 'shape', tempId: 'tmp-1', text: '接入层' },
          { kind: 'shape', tempId: 'tmp-2', text: '服务层' },
          { kind: 'shape', tempId: 'tmp-3', text: '存储层' },
          { kind: 'connector', tempId: 'tmp-a', fromTempId: 'tmp-1', toTempId: 'tmp-2' },
          { kind: 'connector', tempId: 'tmp-b', fromTempId: 'tmp-2', toTempId: 'tmp-3' },
          {
            kind: 'connector',
            tempId: 'tmp-loop',
            fromTempId: 'tmp-3',
            toTempId: 'tmp-1',
            text: '回调',
          },
        ],
      }),
      ctx,
    )
    expect(tb.ok).toBe(true)
    const tbEls = Object.values(store.getDocument().elements)
    expect(hasAnyOverlap(tbEls)).toBe(false)
    expect(allInSafeBounds(tbEls)).toBe(true)

    const { store: s2, registry: r2, ctx: c2 } = setup()
    const grid = await r2.execute(
      call({
        layout: 'grid',
        elements: Array.from({ length: 6 }, (_, i) => ({
          kind: 'shape',
          tempId: `tmp-g-${i}`,
          text: `模块卡片 ${i + 1}\n核心职责说明`,
        })),
      }),
      c2,
    )
    expect(grid.ok).toBe(true)
    const gridEls = Object.values(s2.getDocument().elements)
    expect(hasAnyOverlap(gridEls)).toBe(false)
    expect(allInSafeBounds(gridEls)).toBe(true)
  })

  it('手写坐标开启 avoidOverlap + autoSize 自动撑开过小框并推开重叠，同时避免覆盖存量元素', async () => {
    const { store, registry, ctx } = setup()
    // 先落一个既有元素
    const seed = await registry.execute(
      call(
        {
          elements: [
            {
              kind: 'shape',
              tempId: 'tmp-existing',
              position: { x: 100, y: 100 },
              size: { width: 180, height: 80 },
              text: '已有模块',
            },
          ],
        },
        'call-seed',
      ),
      ctx,
    )
    expect(seed.ok).toBe(true)

    // 故意在重叠位置传入两个尺寸过小的元素
    const res = await registry.execute(
      call(
        {
          autoSize: true,
          avoidOverlap: true,
          elements: [
            {
              kind: 'shape',
              tempId: 'tmp-new-1',
              position: { x: 110, y: 110 },
              size: { width: 40, height: 20 },
              text: '新增服务节点 A\n负责异步任务调度',
            },
            {
              kind: 'shape',
              tempId: 'tmp-new-2',
              position: { x: 115, y: 115 },
              size: { width: 40, height: 20 },
              text: '新增服务节点 B\n负责结果聚合回写',
            },
          ],
        },
        'call-new',
      ),
      ctx,
    )
    expect(res.ok).toBe(true)
    const all = Object.values(store.getDocument().elements)
    expect(all).toHaveLength(3)
    expect(hasAnyOverlap(all)).toBe(false)
    expect(allInSafeBounds(all)).toBe(true)
    const nodeA = all.find((el) => (el as { text?: string }).text?.includes('新增服务节点 A'))!
    expect(nodeA.size.width).toBeGreaterThan(100)
    expect(nodeA.size.height).toBeGreaterThan(40)
  })

  it('非法 layout 枚举值会被明确拒绝且不写 store', async () => {
    const { store, registry, ctx } = setup()
    const res = await registry.execute(
      call({
        layout: 'spiral',
        elements: [{ kind: 'shape', tempId: 'tmp-x', text: '测试' }],
      }),
      ctx,
    )
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.path).toBe('/layout')
    expect(Object.keys(store.getDocument().elements)).toHaveLength(0)
  })

  it('中大规模声明式图（layered-tb 14 链/40 节点、layered-lr 40 节点、radial 50 节点）与连续 3 批 grid 均零重叠且落在安全区，并单事务原子落库', async () => {
    // 1) layered-tb 14 节点长链
    {
      const { store, registry, ctx } = setup()
      const nodes = Array.from({ length: 14 }, (_, i) => ({
        kind: 'shape',
        tempId: `tmp-c-${i}`,
        text: `步骤 ${i + 1}`,
      }))
      const edges = Array.from({ length: 13 }, (_, i) => ({
        kind: 'connector',
        tempId: `tmp-e-${i}`,
        fromTempId: `tmp-c-${i}`,
        toTempId: `tmp-c-${i + 1}`,
      }))
      const res = await registry.execute(
        call({ layout: 'layered-tb', elements: [...nodes, ...edges] }),
        ctx,
      )
      expect(res.ok).toBe(true)
      if (res.ok) {
        expect(res.transaction).toBeDefined()
        expect(res.transaction!.origin).toBe('agent')
        expect(res.transaction!.operations.every((op) => op.kind === 'create')).toBe(true)
      }
      const els = Object.values(store.getDocument().elements)
      expect(hasAnyOverlap(els)).toBe(false)
      expect(allInSafeBounds(els)).toBe(true)
    }

    // 2) layered-tb 40 节点树 + layered-lr 40 节点树
    for (const layoutMode of ['layered-tb', 'layered-lr'] as const) {
      const { store, registry, ctx } = setup()
      const nodes = Array.from({ length: 40 }, (_, i) => ({
        kind: 'shape',
        tempId: `tmp-n-${i}`,
        text: `节点 ${i + 1}`,
      }))
      const edges = Array.from({ length: 39 }, (_, i) => ({
        kind: 'connector',
        tempId: `tmp-ce-${i}`,
        fromTempId: `tmp-n-${Math.floor(i / 3)}`,
        toTempId: `tmp-n-${i + 1}`,
      }))
      const res = await registry.execute(
        call({ layout: layoutMode, elements: [...nodes, ...edges] }),
        ctx,
      )
      expect(res.ok).toBe(true)
      const els = Object.values(store.getDocument().elements)
      expect(hasAnyOverlap(els)).toBe(false)
      expect(allInSafeBounds(els)).toBe(true)
    }

    // 3) radial 50 节点星形图
    {
      const { store, registry, ctx } = setup()
      const nodes = Array.from({ length: 50 }, (_, i) => ({
        kind: 'shape',
        tempId: `tmp-r-${i}`,
        text: i === 0 ? '核心' : `星点 ${i}`,
      }))
      const edges = Array.from({ length: 49 }, (_, i) => ({
        kind: 'connector',
        tempId: `tmp-re-${i}`,
        fromTempId: 'tmp-r-0',
        toTempId: `tmp-r-${i + 1}`,
      }))
      const res = await registry.execute(
        call({ layout: 'radial', elements: [...nodes, ...edges] }),
        ctx,
      )
      expect(res.ok).toBe(true)
      const els = Object.values(store.getDocument().elements)
      expect(hasAnyOverlap(els)).toBe(false)
      expect(allInSafeBounds(els)).toBe(true)
    }

    // 4) 连续 3 批 layout:'grid' 各 5 节点 -> 零跨批重叠
    {
      const { store, registry, ctx } = setup()
      for (let batch = 0; batch < 3; batch += 1) {
        const res = await registry.execute(
          call(
            {
              layout: 'grid',
              elements: Array.from({ length: 5 }, (_, i) => ({
                kind: 'shape',
                tempId: `tmp-b${batch}-${i}`,
                text: `批${batch + 1}-${i + 1}`,
              })),
            },
            `call-grid-${batch}`,
          ),
          ctx,
        )
        expect(res.ok).toBe(true)
      }
      const els = Object.values(store.getDocument().elements)
      expect(els).toHaveLength(15)
      expect(hasAnyOverlap(els)).toBe(false)
      expect(allInSafeBounds(els)).toBe(true)
    }
  })

  it('无限扩张画布下 avoidOverlap 允许大尺寸与首屏已满时向下方自然延展且零重叠，且 reflow_scene 对 mindmap right 6×6 通过校验', async () => {
    // 1) 超出默认 1200×800 的显式尺寸在无限画布上合法落库，不再被硬截断
    {
      const { store, registry, ctx } = setup()
      const oversized = await registry.execute(
        call({
          avoidOverlap: true,
          elements: [
            {
              kind: 'shape',
              tempId: 'tmp-huge',
              position: { x: 100, y: 100 },
              size: { width: 1400, height: 900 },
              text: '超大节点',
            },
          ],
        }),
        ctx,
      )
      expect(oversized.ok).toBe(true)
      const els = Object.values(store.getDocument().elements)
      expect(els).toHaveLength(1)
      expect(els[0]!.size).toEqual({ width: 1400, height: 900 })
    }

    // 2) 首屏 1120×700 被占满时，avoidOverlap 自动平移至存量下方空白区且零重叠
    {
      const { store, registry, ctx } = setup()
      await registry.execute(
        call(
          {
            elements: [
              {
                kind: 'shape',
                tempId: 'tmp-full',
                position: { x: 40, y: 40 },
                size: { width: 1120, height: 700 },
                text: '占满首屏',
              },
            ],
          },
          'call-full',
        ),
        ctx,
      )
      const expanded = await registry.execute(
        call(
          {
            avoidOverlap: true,
            elements: [
              {
                kind: 'shape',
                tempId: 'tmp-n1',
                position: { x: 100, y: 100 },
                size: { width: 200, height: 80 },
                text: '节点 1',
              },
            ],
          },
          'call-expanded',
        ),
        ctx,
      )
      expect(expanded.ok).toBe(true)
      const els = Object.values(store.getDocument().elements)
      expect(els).toHaveLength(2)
      expect(hasAnyOverlap(els)).toBe(false)
      const added = els.find((el) => (el as { text?: string }).text === '节点 1')!
      expect(added.position.y).toBeGreaterThanOrEqual(740)
    }

    // 3) create_scene + reflow_scene 切换 layout:'right'（6×6）安全重排且零重叠
    {
      const { store, registry, ctx } = setup()
      const created = await registry.execute(
        {
          callId: 'call-cs',
          toolName: 'create_scene',
          input: {
            template: 'mindmap',
            title: '初始导图',
            root: '根',
            layout: 'balanced',
            branches: [{ label: 'A' }, { label: 'B' }],
          },
        },
        ctx,
      )
      expect(created.ok).toBe(true)
      const sceneEl = Object.values(store.getDocument().elements).find((el) => el.type === 'scene')!
      const reflowed = await registry.execute(
        {
          callId: 'call-rf',
          toolName: 'reflow_scene',
          input: {
            sceneId: sceneEl.id,
            spec: {
              template: 'mindmap',
              title: '展开导图',
              root: '根',
              layout: 'right',
              branches: Array.from({ length: 6 }, (_, i) => ({
                label: `分支 ${i + 1}`,
                children: Array.from({ length: 6 }, (_, j) => ({ label: `子 ${i + 1}-${j + 1}` })),
              })),
            },
          },
        },
        ctx,
      )
      expect(reflowed.ok).toBe(true)
      const all = Object.values(store.getDocument().elements)
      expect(hasAnyOverlap(all)).toBe(false)
    }
  })
})

it.each(['layered-lr', 'layered-tb'])('语义分支 %s · 无坐标虚影和提交几何一致', async (layout) => {
  const { store, registry, ctx } = setup()
  const elements = [
    {
      kind: 'connector',
      tempId: 'tmp-yes',
      fromTempId: 'tmp-check',
      toTempId: 'tmp-pass',
      text: '是',
    },
    { kind: 'shape', tempId: 'tmp-check', text: '库存充足？', flowRole: 'decision' },
    {
      kind: 'shape',
      tempId: 'tmp-pass',
      text: '发货',
      flowRole: 'end',
      style: { fill: '#123456' },
    },
    { kind: 'shape', tempId: 'tmp-fail', text: '补货', flowRole: 'process' },
    {
      kind: 'connector',
      tempId: 'tmp-no',
      fromTempId: 'tmp-check',
      toTempId: 'tmp-fail',
      text: '否',
      style: { arrowEnd: false },
    },
  ]
  const parser = createIncrementalStreamingGhostParser()
  const update = (json: string) => parser.update('flow', 'create_elements', json).ghosts
  const full = JSON.stringify({ layout, elements })
  const partial = JSON.stringify({ layout, elements: elements.slice(0, 2) }).slice(0, -2)
  expect(update(partial)).toMatchObject([{ kind: 'node', shapeKind: 'diamond' }])
  const ghosts = update(full)
  expect(ghosts).toHaveLength(5)
  expect(ghosts).toEqual(parseStreamingToolGhosts('create_elements', full, 'flow'))
  const late = JSON.stringify({ elements, layout })
  const second = createIncrementalStreamingGhostParser()
  second.update('flow', 'create_elements', late.slice(0, late.indexOf(',"layout"')))
  expect(second.update('flow', 'create_elements', late).ghosts).toEqual(ghosts)
  expect((await registry.execute(call({ layout, elements }), ctx)).ok).toBe(true)
  const all = Object.values(store.getDocument().elements)
  const nodes = all.filter((el) => el.type === 'shape')
  expect(hasAnyOverlap(nodes)).toBe(false)
  expect(nodes[1]!.style.fill).toBe('#123456')
  // 显式隐藏箭头的「否」分支仍按声明顺序排在决策节点之后。
  const axis = layout === 'layered-lr' ? 'x' : 'y'
  expect(nodes[2]!.position[axis]).toBeGreaterThan(nodes[0]!.position[axis])
  for (const node of nodes) {
    expect(ghosts).toContainEqual(
      expect.objectContaining({
        text: node.text,
        position: node.position,
        size: node.size,
        shapeKind: node.shapeKind,
      }),
    )
  }
  expect(
    all.filter((el) => el.type === 'connector').map((el) => [el.text, el.style.arrowEnd]),
  ).toEqual([
    ['是', true],
    ['否', false],
  ])
})

it('后加底框没有空间放置说明时拒绝写入，不覆盖旧卡', async () => {
  const { registry, ctx, store } = setup()
  const cards = [0, 1].map((index) => ({
    kind: 'shape',
    text: '旧卡片',
    tempId: 'tmp-old-' + index,
    position: { x: 54, y: 54 + index * 96 },
    size: { width: 392, height: 92 },
  }))
  expect((await registry.execute(call({ elements: cards }), ctx)).ok).toBe(true)
  const before = store.getDocument()
  const frame = {
    kind: 'shape',
    text: '扩容风险\n迁移说明',
    tempId: 'tmp-cover',
    position: { x: 50, y: 50 },
    size: { width: 400, height: 200 },
  }
  const input = call({ elements: [frame] })
  const preview = await registry.dryRun(input, ctx)
  const result = await registry.execute(input, ctx)
  expect(result).toMatchObject({ ok: false, message: expect.stringContaining('底框') })
  expect(preview).toEqual({ kind: 'error', error: result })
  expect(store.getDocument()).toBe(before)
})

it('新底框与下方新卡同批时按新旧子卡合并后的净空试算，禁止遮挡顶部旧卡', async () => {
  const { registry, ctx, store } = setup()
  const top = {
    kind: 'shape',
    text: '旧行动项',
    tempId: 'tmp-top',
    position: { x: 54, y: 54 },
    size: { width: 392, height: 92 },
  }
  expect((await registry.execute(call({ elements: [top] }), ctx)).ok).toBe(true)
  const before = store.getDocument()
  const frame = {
    kind: 'shape',
    text: '扩容风险\n长期迁移说明',
    tempId: 'tmp-cover',
    position: { x: 50, y: 50 },
    size: { width: 400, height: 224 },
  }
  const bottom = { ...top, text: '新行动项', tempId: 'tmp-bottom', position: { x: 54, y: 166 } }
  const request = call({ elements: [frame, bottom] })
  const preview = await registry.dryRun(request, ctx)
  const result = await registry.execute(request, ctx)
  expect(result).toMatchObject({ ok: false, message: expect.stringContaining('底框') })
  expect(preview).toEqual({ kind: 'error', error: result })
  expect(store.getDocument()).toBe(before)
  expect((await registry.execute(call({ elements: [frame] }), ctx)).ok).toBe(true)
  const after = store.getDocument()
  expect((await registry.execute(call({ elements: [bottom] }), ctx)).ok).toBe(false)
  expect(store.getDocument()).toBe(after)
})

it('跨批次新增子卡避开已有容器标题，空间不足时整批拒绝', async () => {
  const { registry, ctx, store } = setup()
  const frame = {
    kind: 'shape',
    tempId: 'tmp-box',
    text: '系统架构',
    position: { x: 20, y: 20 },
    size: { width: 400, height: 250 },
  }
  expect((await registry.execute(call({ elements: [frame] }), ctx)).ok).toBe(true)
  const child = {
    kind: 'shape',
    tempId: 'tmp-inner',
    text: '客户端',
    position: { x: 32, y: 25 },
    size: { width: 150, height: 80 },
  }
  const result = await registry.execute(call({ elements: [child] }), ctx)
  if (!result.ok) throw new Error(result.message)
  const before = store.getDocument()
  const card = before.elements[result.affectedIds[0]!]!
  expect(card.position.y).toBeGreaterThanOrEqual(64)
  expect(card.position.y + card.size.height).toBeLessThanOrEqual(270)
  const oversized = {
    ...child,
    tempId: 'tmp-too-tall',
    position: { x: 210, y: 25 },
    size: { width: 140, height: 230 },
  }
  expect((await registry.execute(call({ elements: [oversized] }), ctx)).ok).toBe(false)
  expect(store.getDocument()).toBe(before)
})

describe('向已有容器补画多张卡片', () => {
  const frame = {
    kind: 'shape',
    tempId: 'tmp-frame',
    text: '计划',
    position: { x: 100, y: 100 },
    size: { width: 500, height: 400 },
  }
  const card = (text: string, y: number) => ({
    kind: 'shape',
    tempId: 'tmp-' + text,
    text,
    position: { x: 140, y },
    size: { width: 250, height: 40 },
  })

  it.each([undefined, false, true])(
    '标题下按整组位移保留原间距，avoidOverlap=%s',
    async (avoidOverlap) => {
      const { registry, ctx, store } = setup()
      const seed = await registry.execute(call({ elements: [frame] }), ctx)
      if (!seed.ok) throw new Error(seed.message)
      const request = call({
        ...(avoidOverlap === undefined ? {} : { avoidOverlap }),
        elements: [card('lower', 155), card('upper', 105)],
      })
      const preview = await registry.dryRun(request, ctx)
      if (preview.kind !== 'plan') throw new Error('子卡预览失败')
      expect(preview.plan.updates).toEqual([])
      const result = await registry.execute(request, ctx)
      if (!result.ok) throw new Error(result.message)
      const map = store.getDocument().elements
      const top = partitionContentTop(frame, frame.text, 14)
      const positions = result.affectedIds.map((id) => map[id]!.position)
      expect(positions).toEqual([
        { x: 140, y: top + 50 },
        { x: 140, y: top },
      ])
      expect(preview.plan.creates.map((item) => item.data?.position)).toEqual(positions)
      expect(hasAnyOverlap(Object.values(map))).toBe(false)
    },
  )

  it('显式开启避让时先排开同组原有重叠，再整组移到标题下方', async () => {
    const { registry, ctx, store } = setup()
    const seed = await registry.execute(call({ elements: [frame] }), ctx)
    if (!seed.ok) throw new Error(seed.message)
    const result = await registry.execute(
      call({ avoidOverlap: true, elements: [card('upper', 105), card('lower', 110)] }),
      ctx,
    )
    if (!result.ok) throw new Error(result.message)
    const [first, second] = result.affectedIds.map((id) => store.getDocument().elements[id]!)
    expect(first!.position.y).toBe(partitionContentTop(frame, frame.text, 14))
    expect(second!.position.y).toBeGreaterThanOrEqual(first!.position.y + first!.size.height)
    expect(second!.position.y + second!.size.height).toBeLessThanOrEqual(500)
  })

  it.each(['越过底边', '覆盖原卡片'])('整组下移将使末张子卡%s时拒绝整批', async (failure) => {
    const { registry, ctx, store } = setup()
    const occupied = failure === '覆盖原卡片'
    const seed = await registry.execute(
      call({ elements: occupied ? [frame, card('old', 215)] : [frame] }),
      ctx,
    )
    if (!seed.ok) throw new Error(seed.message)
    const before = store.getDocument()
    const request = call({ elements: [card('upper', 105), card('lower', occupied ? 155 : 440)] })
    const preview = await registry.dryRun(request, ctx)
    const result = await registry.execute(request, ctx)
    expect(result).toMatchObject({
      ok: false,
      path: '/elements/1',
      message: expect.stringContaining('标题'),
    })
    expect(preview).toEqual({ kind: 'error', error: result })
    expect(store.getDocument()).toBe(before)
    expect(ctx.tempIds.resolve('tmp-upper').kind).toBe('unbound')
  })

  it('嵌套中的两组新增内容分别避开直属容器的标题，已有同列卡片保持原位', async () => {
    const { registry, ctx, store } = setup()
    const inner = {
      ...frame,
      tempId: 'tmp-inner',
      text: '明细',
      position: { x: 120, y: 190 },
      size: { width: 300, height: 280 },
    }
    const seed = await registry.execute(call({ elements: [frame, inner, card('old', 385)] }), ctx)
    if (!seed.ok) throw new Error(seed.message)
    const before = store.getDocument()
    const label = {
      ...card('outer', 115),
      kind: 'text',
      position: { x: 430, y: 115 },
      size: { width: 120, height: 36 },
    }
    const result = await registry.execute(
      call({ elements: [card('upper', 195), card('lower', 245), label] }),
      ctx,
    )
    if (!result.ok) throw new Error(result.message)
    const map = store.getDocument().elements
    const innerTop = partitionContentTop(inner, inner.text, 14)
    expect(result.affectedIds.map((id) => map[id]!.position.y)).toEqual([
      innerTop,
      innerTop + 50,
      partitionContentTop(frame, frame.text, 14),
    ])
    for (const id of seed.affectedIds) expect(map[id]).toEqual(before.elements[id])
  })
})

it('HTML 引用在工具写入、旧文档检索和 JSON 导出中与显示文字一致', async () => {
  const { registry, ctx, store } = setup()
  const text = 'A &gt; B &amp; &#x4e2d;文'
  const result = await registry.execute(
    call({ layout: 'grid', elements: [{ kind: 'shape', tempId: 'tmp-text', text }] }),
    ctx,
  )
  if (!result.ok) throw new Error(result.message)
  const doc = store.getDocument()
  const node = doc.elements[result.affectedIds[0]!]!
  if (node.type !== 'shape') throw new Error('缺少形状')
  expect(node.text).toBe('A > B & 中文')
  expect(extractSearchableElementText({ ...node, text }).searchDocument).toContain(node.text)
  expect(serializeCanvasDocumentJson(doc)).toContain(node.text)
})
