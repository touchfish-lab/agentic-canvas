import { describe, expect, it } from 'vitest'
import type { ConnectorElement } from '../../../shared/element'
import type { MindmapSpec } from '../types'
import { layoutMindmap } from '../mindmap'
import { validateSceneLayout, validateSceneSpec } from '../validate'
import { cubicBezierConnectorPath, cubicBezierMidpoint } from '../../renderer/connectorPath'

const networkMindmap: MindmapSpec = {
  template: 'mindmap',
  title: '计算机网络知识体系',
  subtitle: '从分层架构到协议、组网与安全',
  root: '计算机网络',
  layout: 'balanced',
  branches: [
    {
      label: '分层模型',
      children: [
        { label: 'OSI 七层参考模型' },
        { label: 'TCP/IP 四层模型' },
        { label: '封装与解封装' },
      ],
    },
    {
      label: '物理与链路层',
      children: [
        { label: '传输介质与编码' },
        { label: '以太网帧与 MAC 地址' },
        { label: '交换机与 CSMA/CD' },
      ],
    },
    {
      label: '网络层',
      children: [
        { label: 'IPv4/IPv6 与 CIDR' },
        { label: '路由算法与转发' },
        { label: 'ARP / ICMP / NAT' },
      ],
    },
    {
      label: '传输层',
      children: [
        { label: 'TCP 三次握手与四次挥手' },
        { label: '流量控制与拥塞控制' },
        { label: 'UDP 无连接传输' },
      ],
    },
    {
      label: '应用层',
      children: [
        { label: 'HTTP / HTTPS 与 Web' },
        { label: 'DNS 域名解析' },
        { label: 'DHCP / SMTP / FTP' },
      ],
    },
    {
      label: '网络安全',
      children: [
        { label: 'TLS 加密与数字证书' },
        { label: '防火墙与 VPN' },
        { label: 'DDoS 与常见攻击防护' },
      ],
    },
  ],
}

describe('mindmap 通用思维导图布局', () => {
  it('双翼放射布局在 6 分支 × 3 子节点下零重叠、无参数速览且使用贝塞尔连线', () => {
    const layout = layoutMindmap(networkMindmap)
    expect(layout.width).toBe(1200)
    expect(layout.height).toBe(800)
    expect(validateSceneLayout(layout)).toEqual({ ok: true })
    expect(layout.elements.some((el) => (el as { text?: string }).text === '参数速览')).toBe(false)

    const root = layout.elements.find(
      (el) => el.type === 'shape' && el.text === networkMindmap.root,
    )
    expect(root).toBeDefined()
    // 中心根节点居中，左右两翼均有分布元素
    const centerX = root!.position.x + root!.size.width / 2
    expect(centerX).toBeGreaterThan(560)
    expect(centerX).toBeLessThan(640)
    const shapes = layout.elements.filter((el) => el.type === 'shape' && el.id !== root!.id)
    expect(shapes.some((el) => el.position.x + el.size.width < root!.position.x)).toBe(true)
    expect(shapes.some((el) => el.position.x > root!.position.x + root!.size.width)).toBe(true)

    const connectors = layout.elements.filter(
      (el): el is ConnectorElement => el.type === 'connector',
    )
    expect(connectors).toHaveLength(6 + 18)
    expect(
      connectors.every((c) => c.style.pathStyle === 'bezier' && c.style.arrowEnd === false),
    ).toBe(true)
  })

  it('无 children 的平铺分支也能在双翼中舒展排布并通过安全校验', () => {
    const flat: MindmapSpec = {
      template: 'mindmap',
      title: '前端性能优化',
      root: '性能优化',
      branches: [
        { label: '网络层', detail: 'HTTP/2 多路复用、CDN 边缘缓存与预连接' },
        { label: '资源加载', detail: '代码分割、Tree Shaking、图片 WebP/AVIF 压缩' },
        { label: '渲染管线', detail: '减少重排重绘、合成层提升与虚拟列表' },
        { label: '运行时', detail: '长任务拆分、Web Worker 卸载与内存防泄漏' },
      ],
    }
    const layout = layoutMindmap(flat)
    expect(validateSceneLayout(layout)).toEqual({ ok: true })
    const branchShapes = layout.elements.filter(
      (el) => el.type === 'shape' && el.text !== flat.root,
    )
    expect(branchShapes).toHaveLength(4)
    // 平铺双翼模式下每张分支卡宽度显著宽于老版 250px
    expect(branchShapes.every((el) => el.size.width >= 360)).toBe(true)
  })

  it('长二级正文不截断并推动导图画布自然增高', () => {
    const detail = '阶段目标与检查动作：验证上线后每一轮反馈都完整进入复盘清单。'.repeat(76)
    const long: MindmapSpec = {
      template: 'mindmap',
      title: '长正文布局',
      root: '增长复盘',
      branches: [
        { label: '获客渠道', children: [{ label: '开发者社区', detail }] },
        { label: '转化策略', children: [{ label: '产品试用' }] },
      ],
    }
    const layout = layoutMindmap(long)
    const leaf = layout.elements.find(
      (element) => element.type === 'shape' && element.text.includes('阶段目标'),
    )
    expect(leaf).toBeDefined()
    expect(leaf!.size.height).toBeGreaterThan(68)
    expect(layout.height).toBeGreaterThan(800)
    expect(validateSceneLayout(layout)).toEqual({ ok: true })
  })

  it('支持 3 级递归 children 向右展开布局并通过校验', () => {
    const deep: MindmapSpec = {
      template: 'mindmap',
      title: '操作系统核心模块',
      root: '操作系统',
      layout: 'right',
      branches: [
        {
          label: '进程管理',
          children: [
            { label: '调度算法', children: [{ label: 'CFS 完全公平' }, { label: '多级反馈队列' }] },
            { label: '同步互斥', children: [{ label: '信号量' }, { label: '自旋锁' }] },
          ],
        },
        {
          label: '内存管理',
          children: [
            { label: '虚拟内存', children: [{ label: '多级页表' }, { label: 'TLB 快表' }] },
            { label: '页面置换', children: [{ label: 'LRU 近似' }, { label: 'Clock 算法' }] },
          ],
        },
      ],
    }
    const layout = layoutMindmap(deep)
    expect(validateSceneLayout(layout)).toEqual({ ok: true })
    const root = layout.elements.find((el) => el.type === 'shape' && el.text === deep.root)
    expect(root!.position.x).toBeLessThan(80)
  })

  it('校验器接受合法 mindmap 并拒绝重复分支、超深嵌套与超量节点', () => {
    expect(validateSceneSpec(networkMindmap).ok).toBe(true)
    expect(
      validateSceneSpec({
        template: 'mindmap',
        title: '缺根回退标题',
        branches: [{ label: '分支 A' }, { label: '分支 B' }],
      }).ok,
    ).toBe(true)
    expect(
      validateSceneSpec({
        template: 'mindmap',
        title: '重复分支',
        root: '根',
        branches: [{ label: '同名' }, { label: '同名' }],
      }).ok,
    ).toBe(false)
    expect(
      validateSceneSpec({
        template: 'mindmap',
        title: '超过三级',
        root: '根',
        branches: [
          {
            label: 'L1',
            children: [{ label: 'L2', children: [{ label: 'L3', children: [{ label: 'L4' }] }] }],
          },
          { label: 'L1-B' },
        ],
      }).ok,
    ).toBe(false)
    expect(
      validateSceneSpec({
        ...networkMindmap,
        layout: 'radial',
      }).ok,
    ).toBe(false)
  })

  it('贝塞尔连线在大纵距小横距下控制点严格落在起止横坐标区间内，保证同源发散零交叉', () => {
    const from = { x: 680, y: 400 }
    const to = { x: 728, y: 120 }
    const d = cubicBezierConnectorPath(from, to, 'right', 'left')
    expect(d.startsWith('M 680 400 C ')).toBe(true)
    expect(d.endsWith(' 728 120')).toBe(true)
    const match =
      /^M\s+([\d.-]+)\s+([\d.-]+)\s+C\s+([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)$/.exec(
        d,
      )
    expect(match).not.toBeNull()
    const c1x = Number(match![3])
    const c2x = Number(match![5])
    // 严格单调：控制点横坐标不得超出 [from.x, to.x]，杜绝 S 形回折交叉
    expect(c1x).toBeGreaterThanOrEqual(from.x)
    expect(c1x).toBeLessThanOrEqual(to.x)
    expect(c2x).toBeGreaterThanOrEqual(from.x)
    expect(c2x).toBeLessThanOrEqual(to.x)
    expect(c1x).toBeLessThanOrEqual(c2x)
    const mid = cubicBezierMidpoint(from, to, 'right', 'left')
    expect(mid.x).toBeCloseTo(704, 5)
    expect(mid.y).toBeCloseTo(260, 5)
  })

  it('right 版式在 2..7 分支 × 2..6 子节点全矩阵（含 6×6 = 42 节点）均通过布局校验且零重叠，且分支卡片不硬编码浅色底适配深色主题', () => {
    for (let b = 2; b <= 7; b += 1) {
      for (let c = 2; c <= 6; c += 1) {
        if (b * (1 + c) > 48) continue
        const dense: MindmapSpec = {
          template: 'mindmap',
          title: `高密度 ${b}×${c}`,
          root: '核心主题',
          layout: 'right',
          branches: Array.from({ length: b }, (_, i) => ({
            label: `一级分支 ${i + 1}`,
            children: Array.from({ length: c }, (_, j) => ({ label: `子节点 ${i + 1}-${j + 1}` })),
          })),
        }
        expect(validateSceneSpec(dense).ok).toBe(true)
        const layout = layoutMindmap(dense)
        expect(validateSceneLayout(layout)).toEqual({ ok: true })
        // 非根分支/叶子卡片不硬编码浅底深墨色，自动适配 8 套浅深主题
        const nonRootShapes = layout.elements.filter(
          (el) => el.type === 'shape' && el.text !== dense.root,
        )
        expect(
          nonRootShapes.every((el) => el.style.fill === undefined && el.style.color === undefined),
        ).toBe(true)
      }
    }
  })

  it('贝塞尔曲线在全部 25 种锚点组合与正/反/零距离方向下控制点均严格落在起止包围盒内，绝不回折越界', () => {
    const anchors = ['left', 'right', 'top', 'bottom', 'auto'] as const
    const pairs = [
      [
        { x: 100, y: 100 },
        { x: 600, y: 500 },
      ],
      [
        { x: 850, y: 220 },
        { x: 150, y: 440 },
      ],
      [
        { x: 100, y: 100 },
        { x: 100, y: 300 },
      ],
      [
        { x: 500, y: 500 },
        { x: 120, y: 120 },
      ],
    ] as const
    for (const [from, to] of pairs) {
      const minX = Math.min(from.x, to.x)
      const maxX = Math.max(from.x, to.x)
      const minY = Math.min(from.y, to.y)
      const maxY = Math.max(from.y, to.y)
      for (const a1 of anchors) {
        for (const a2 of anchors) {
          const d = cubicBezierConnectorPath(from, to, a1, a2)
          const match =
            /^M\s+([\d.-]+)\s+([\d.-]+)\s+C\s+([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)$/.exec(
              d,
            )
          expect(match).not.toBeNull()
          const c1x = Number(match![3])
          const c1y = Number(match![4])
          const c2x = Number(match![5])
          const c2y = Number(match![6])
          expect(c1x).toBeGreaterThanOrEqual(minX)
          expect(c1x).toBeLessThanOrEqual(maxX)
          expect(c2x).toBeGreaterThanOrEqual(minX)
          expect(c2x).toBeLessThanOrEqual(maxX)
          expect(c1y).toBeGreaterThanOrEqual(minY)
          expect(c1y).toBeLessThanOrEqual(maxY)
          expect(c2y).toBeGreaterThanOrEqual(minY)
          expect(c2y).toBeLessThanOrEqual(maxY)
        }
      }
    }
  })

  it('8 分支 32 叶高密度思维导图自动扩张画幅宽高，保证所有叶子保持舒展可读高度且零重叠', () => {
    const dense: MindmapSpec = {
      template: 'mindmap',
      title: '计算机网络完整知识体系',
      subtitle: '分层模型 / 核心协议 / 安全与运维',
      root: '计算机网络',
      branches: Array.from({ length: 8 }, (_, bIdx) => ({
        label: `主题分支 ${bIdx + 1}`,
        detail: '核心机制概述',
        children: Array.from({ length: 4 }, (_, cIdx) => ({
          label: `知识点 ${bIdx + 1}.${cIdx + 1}`,
          detail: '关键协议与实践要点',
        })),
      })),
    }
    const layout = layoutMindmap(dense)
    expect(layout.width).toBeGreaterThan(1200)
    expect(layout.height).toBeGreaterThan(800)
    expect(validateSceneLayout(layout)).toEqual({ ok: true })
    const leaves = layout.elements.filter(
      (el) => el.type === 'shape' && el.text.startsWith('知识点'),
    )
    expect(leaves).toHaveLength(32)
    expect(leaves.every((el) => el.size.height >= 40)).toBe(true)
  })
})
