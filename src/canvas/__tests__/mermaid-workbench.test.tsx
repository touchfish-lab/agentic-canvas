// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createCanvasStore } from '../store'
import {
  buildConnectorElement,
  buildShapeElement,
  buildUserCreateTransaction,
} from '../interactions/userTransactions'
import {
  buildCanvasElementsFromMermaid,
  parseMermaidFlowchart,
  serializeCanvasToMermaid,
} from '../mermaid'
import { App } from '../../app/App'

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  window.history.replaceState({}, '', '/')
  vi.stubEnv('VITE_AGENT_PROVIDER', 'mock')
  vi.stubEnv('VITE_AGENT_MODEL', '')
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('Mermaid 双向转换引擎单元测试（#238）', () => {
  it('解析多形状、实虚线标签、& 并联、subgraph 与自环过滤，并可直接通过 Store 原子不变量校验', () => {
    const code = `
      flowchart LR
        subgraph 接入与判定
          A(["外部流量"]) --> B["API 网关"]
          B --> C{"风控判定"}
        end
        C -->|"放行"| D(("核心服务")) & E{{"审计落盘"}}
        C -.->|"降级回退"| F("熔断兜底")
        D <-->|"状态同步"| E
        D --> D
    `
    const parsed = parseMermaidFlowchart(code)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return

    expect(parsed.direction).toBe('LR')
    expect(parsed.nodes).toHaveLength(6)
    expect(parsed.subgraphs).toHaveLength(1)
    expect(parsed.warnings.some((w) => w.includes('自环连线'))).toBe(true)

    const built = buildCanvasElementsFromMermaid(parsed)
    expect(built.headerElements).toHaveLength(1)
    expect(built.nodeElements).toHaveLength(6)
    expect(built.connectorElements).toHaveLength(6)

    // 空画布导入默认预设规模的 5 层双分组流程图时，完整落在 1200x800 画板内部（点「适应」不误入 <50% 远景缩略）
    const presetParsed = parseMermaidFlowchart(`flowchart TD
  subgraph 接入与风控层
    A(["客户端请求"]) --> B["API 网关接入"]
    B --> C{"JWT 与风控判定"}
  end
  subgraph 核心业务层
    C -->|"校验通过"| D["订单核心事务服务"]
    D --> E[("事件总线投递")]
  end
  C -.->|"鉴权拒绝"| F("限流与审计拦截")`)
    expect(presetParsed.ok).toBe(true)
    if (presetParsed.ok) {
      const presetBuilt = buildCanvasElementsFromMermaid(presetParsed)
      expect(presetBuilt.bounds.x).toBeGreaterThanOrEqual(0)
      expect(presetBuilt.bounds.y).toBeGreaterThanOrEqual(0)
      expect(presetBuilt.bounds.x + presetBuilt.bounds.width).toBeLessThanOrEqual(1200)
      expect(presetBuilt.bounds.y + presetBuilt.bounds.height).toBeLessThanOrEqual(800)
    }

    // 单条原子事务写入 Store 零不变量错误
    const store = createCanvasStore()
    const txn = buildUserCreateTransaction(built.elements)
    store.applyTransaction(txn)
    expect(Object.keys(store.getDocument().elements)).toHaveLength(13)

    // 非空画布追加时自动排布在现有元素右侧空白区，避免重叠
    const appended = buildCanvasElementsFromMermaid(parsed, {
      existingElements: Object.values(store.getDocument().elements),
    })
    const oldMaxX = Math.max(...built.nodeElements.map((el) => el.position.x + el.size.width))
    const newMinX = Math.min(...appended.nodeElements.map((el) => el.position.x))
    expect(newMinX).toBeGreaterThanOrEqual(oldMaxX + 100)
  })

  it('将画布与选区逆向序列化为语义节点代号 N1..Nn 的 Mermaid 代码，绝不暴露内部 el-id-', () => {
    const store = createCanvasStore()
    const n1 = buildShapeElement({ x: 200, y: 120 }, 'rectangle', '网关接入层')
    const n2 = buildShapeElement({ x: 200, y: 280 }, 'diamond', '鉴权与风控判定')
    const n3 = buildShapeElement({ x: 200, y: 440 }, 'circle', '订单落库')
    const c1 = buildConnectorElement(n1, n2, 'bottom', 'top', '请求进入')
    const c2 = {
      ...buildConnectorElement(n2, n3, 'bottom', 'top', '校验通过'),
      style: { strokeStyle: 'dashed' as const, arrowEnd: true },
    }
    store.applyTransaction(buildUserCreateTransaction([n1, n2, n3, c1, c2]))

    const full = serializeCanvasToMermaid(store.getDocument())
    expect(full.nodeCount).toBe(3)
    expect(full.edgeCount).toBe(2)
    expect(full.direction).toBe('TD')
    expect(full.code).toContain('N1["网关接入层"]')
    expect(full.code).toContain('N2{"鉴权与风控判定"}')
    expect(full.code).toContain('N3(("订单落库"))')
    expect(full.code).toContain('N1 -->|"请求进入"| N2')
    expect(full.code).toContain('N2 -.->|"校验通过"| N3')
    expect(full.code).not.toMatch(/el-id-/)

    // 选区子图导出仅包含选中的前两个节点及它们之间的连线
    const partial = serializeCanvasToMermaid(store.getDocument(), {
      selectedIds: [n1.id, n2.id],
    })
    expect(partial.scope).toBe('selection')
    expect(partial.nodeCount).toBe(2)
    expect(partial.edgeCount).toBe(1)
    expect(partial.code).not.toContain('订单落库')
    expect(partial.code).not.toMatch(/el-id-/)

    // 全选包含 subgraph 分组标题文本（▸ 分组）时，导出选区应过滤掉该装饰性分组头
    const subgraphParsed = parseMermaidFlowchart(`flowchart TD
  subgraph 接入层
    A["网关"] --> B["鉴权"]
  end`)
    expect(subgraphParsed.ok).toBe(true)
    if (!subgraphParsed.ok) return
    const builtSubgraph = buildCanvasElementsFromMermaid(subgraphParsed)
    const sgStore = createCanvasStore()
    sgStore.applyTransaction(buildUserCreateTransaction(builtSubgraph.elements))
    const fullSelection = serializeCanvasToMermaid(sgStore.getDocument(), {
      selectedIds: builtSubgraph.elements.map((el) => el.id),
    })
    expect(fullSelection.nodeCount).toBe(2)
    expect(fullSelection.code).not.toContain('接入层')
  })

  it('对非流程图图头（如 sequenceDiagram）给出清晰的中文引导诊断', () => {
    const res = parseMermaidFlowchart('sequenceDiagram\n  Alice->>Bob: Hello')
    expect(res.ok).toBe(false)
    if (res.ok) return
    expect(res.error).toContain('时序图')
  })
})

describe('MermaidStudioModal 工作台多入口、模态隔离与单步撤销集成测试（#238）', () => {
  it('可从指令栏 + 菜单与顶栏更多菜单打开，保持全页唯一 data-agent-input，支持原子导入与单步 Ctrl+Z 撤销', async () => {
    const { container } = render(<App autoSyncProviderSettings={false} />)

    // 1. 指令栏 + 菜单中包含 Mermaid 双向转换入口
    const launcher = screen.getByTestId('command-bar-launcher')
    fireEvent.click(within(launcher).getByTestId('composer-add-context-btn'))
    expect(within(launcher).getByTestId('ctx-action-mermaid')).toBeTruthy()
    fireEvent.click(within(launcher).getByTestId('ctx-action-mermaid'))

    const modal = await screen.findByTestId('mermaid-studio-modal')
    expect(modal).toBeTruthy()
    // 弹窗打开期间，全页仍然只有唯一一个 data-agent-input
    expect(document.querySelectorAll('textarea[data-agent-input]')).toHaveLength(1)

    // 按 Escape 安全关闭弹窗
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByTestId('mermaid-studio-modal')).toBeNull()
    })

    // 2. 从顶栏「更多画布操作」菜单重新打开并导入自定义 Mermaid 架构图
    fireEvent.click(screen.getByRole('button', { name: '更多画布操作' }))
    fireEvent.click(screen.getByTestId('canvas-more-mermaid-item'))
    await screen.findByTestId('mermaid-studio-modal')

    const editor = screen.getByTestId('mermaid-code-editor') as HTMLTextAreaElement
    fireEvent.change(editor, {
      target: {
        value: `flowchart TD
  A["接入网关"] -->|"鉴权"| B{"权限校验"}
  B -->|"通过"| C["履约核心"]
  B -.->|"拒绝"| D("审计拦截")`,
      },
    })

    expect(screen.getByTestId('mermaid-preview-stats').textContent).toContain('4 个节点')
    expect(screen.getByTestId('mermaid-preview-stats').textContent).toContain('3 条连线')
    expect(screen.getByTestId('mermaid-svg-preview')).toBeTruthy()

    fireEvent.click(screen.getByTestId('mermaid-import-btn'))
    await waitFor(() => {
      expect(screen.queryByTestId('mermaid-studio-modal')).toBeNull()
      expect(container.querySelectorAll('[data-element-id]')).toHaveLength(7)
    })

    // 3. 单次 Ctrl+Z 原子撤回整幅导入的 7 个元素
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true, bubbles: true })
    await waitFor(() => {
      expect(container.querySelectorAll('[data-element-id]')).toHaveLength(0)
    })
  })
})
