// @vitest-environment jsdom
/**
 * #201 流式生长虚影端到端组件集成测试：
 * - Mock Runtime 把 5 个元素的 create_elements 参数分 5 段吐出，画布虚影数依次为 1、2、3、4、5；
 * - 工具执行成功后虚影数归零，真实元素数 +5；
 * - 工具返回校验错误（如空白文本）时虚影数归零且画布文档与事务流保持不变；
 * - 独立 SVG 导出自动剔除 streaming-ghosts 瞬态层。
 */

import '@testing-library/jest-dom/vitest'
import React from 'react'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createAppAssembly } from '../assembly'
import { createCanvasStore } from '../../canvas/store'
import { buildUserCreateTransaction } from '../../canvas/interactions/userTransactions'
import { CanvasView } from '../../canvas/renderer/CanvasView'
import { serializeCanvasSvg } from '../../canvas/export'
import { createMockRuntimeProvider, type MockToolArgsStreamOptions } from '../../agent/runtime'
import { useAgentHarness } from '../../agent/panel/useAgentHarness'
import type { AgentPanelDeps } from '../../agent/panel/types'
import type { AgentRuntime, ScriptedRuntime } from '../../shared/agent-runtime'
import type { CanvasStore } from '../../shared/store'

const FIVE_NODES = [
  {
    kind: 'shape',
    shapeKind: 'rectangle',
    tempId: 'tmp-1',
    position: { x: 80, y: 120 },
    size: { width: 160, height: 72 },
    text: '步骤一',
  },
  {
    kind: 'shape',
    shapeKind: 'rectangle',
    tempId: 'tmp-2',
    position: { x: 280, y: 120 },
    size: { width: 160, height: 72 },
    text: '步骤二',
  },
  {
    kind: 'shape',
    shapeKind: 'rectangle',
    tempId: 'tmp-3',
    position: { x: 480, y: 120 },
    size: { width: 160, height: 72 },
    text: '步骤三',
  },
  {
    kind: 'shape',
    shapeKind: 'rectangle',
    tempId: 'tmp-4',
    position: { x: 680, y: 120 },
    size: { width: 160, height: 72 },
    text: '步骤四',
  },
  {
    kind: 'shape',
    shapeKind: 'rectangle',
    tempId: 'tmp-5',
    position: { x: 880, y: 120 },
    size: { width: 160, height: 72 },
    text: '步骤五',
  },
] as const

interface HarnessProbeHandle {
  send: (text: string) => Promise<void>
  stop: () => void
  rejectPendingApproval: (reason?: string) => void
  hasPendingApproval: () => boolean
}

function StreamingCanvasHarness({
  store,
  deps,
  onReady,
}: {
  readonly store: CanvasStore
  readonly deps: AgentPanelDeps
  readonly onReady: (handle: HarnessProbeHandle) => void
}) {
  const harness = useAgentHarness(deps, 'streaming-ghost-test')
  const pendingRef = React.useRef(harness.pendingApproval)
  React.useEffect(() => {
    pendingRef.current = harness.pendingApproval
  }, [harness.pendingApproval])
  React.useEffect(() => {
    onReady({
      send: harness.send,
      stop: harness.stop,
      rejectPendingApproval: harness.rejectPendingTool,
      hasPendingApproval: () => pendingRef.current !== null,
    })
  }, [harness.rejectPendingTool, harness.send, harness.stop, onReady])
  return <CanvasView store={store} streamingGhosts={harness.streamingGhosts} />
}

async function flushUiFrame(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

describe('#201 流式生长虚影端到端渲染与收敛', () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
  })

  afterEach(() => {
    cleanup()
  })

  it('5 个元素的 create_elements 分 5 段流式吐出时虚影数依次为 1、2、3、4、5，成功后归零且真实元素 +5', async () => {
    const store = createCanvasStore()
    const observedGhostCounts: number[] = []
    const observedRealCountsDuringStream: number[] = []
    let capturedSvgDuringStream: SVGSVGElement | null = null

    const streamToolArgs: MockToolArgsStreamOptions = {
      onChunkEmitted: async () => {
        await flushUiFrame()
        const ghosts = document.querySelectorAll('[data-role="streaming-ghost"]')
        const realElements = document.querySelectorAll('[data-element-id]')
        observedGhostCounts.push(ghosts.length)
        observedRealCountsDuringStream.push(realElements.length)
        if (ghosts.length === 3) {
          capturedSvgDuringStream = document.querySelector('[data-component="canvas-view"] svg')
          const layer = document.querySelector('[data-layer="streaming-ghosts"]')
          expect(layer).toHaveAttribute('pointer-events', 'none')
          expect(ghosts[0]).toHaveAttribute('opacity', '0.4')
          expect(ghosts[0]).not.toHaveAttribute('data-element-id')
        }
      },
    }

    const assembly = createAppAssembly(store, {
      runtimeProvider: createMockRuntimeProvider({ streamToolArgs }),
    })
    ;(assembly.panelDeps.runtime as ScriptedRuntime).load([
      {
        kind: 'call',
        call: {
          callId: 'call-stream-5',
          toolName: 'create_elements' as const,
          input: { elements: FIVE_NODES },
        },
      },
      { kind: 'say', text: '已创建 5 个节点' },
    ])

    let handle: HarnessProbeHandle | null = null
    render(
      <StreamingCanvasHarness
        store={store}
        deps={assembly.panelDeps}
        onReady={(next) => {
          handle = next
        }}
      />,
    )

    await waitFor(() => {
      expect(handle).not.toBeNull()
    })

    const sendPromise = handle!.send('画五个步骤')
    await sendPromise

    // 分 5 段吐出过程中，画布虚影数严格依次为 1, 2, 3, 4, 5，且期间不提前写入真实元素
    expect(observedGhostCounts).toEqual([1, 2, 3, 4, 5])
    expect(observedRealCountsDuringStream).toEqual([0, 0, 0, 0, 0])

    // 流式期间导出的 SVG 必须自动剔除 streaming-ghosts 瞬态层
    expect(capturedSvgDuringStream).not.toBeNull()
    const exportedSvg = serializeCanvasSvg(capturedSvgDuringStream!)
    expect(exportedSvg).not.toContain('data-layer="streaming-ghosts"')

    // 工具执行成功后：虚影清空归零，真实画布元素 +5
    await waitFor(() => {
      expect(document.querySelectorAll('[data-role="streaming-ghost"]')).toHaveLength(0)
      expect(Object.keys(store.getDocument().elements)).toHaveLength(5)
    })
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(5)
  })

  it('工具返回校验错误时虚影数归零且画布文档保持不变', async () => {
    const store = createCanvasStore()
    const initialDoc = store.getDocument()
    const observedGhostCounts: number[] = []

    const streamToolArgs: MockToolArgsStreamOptions = {
      onChunkEmitted: async () => {
        await flushUiFrame()
        observedGhostCounts.push(document.querySelectorAll('[data-role="streaming-ghost"]').length)
      },
    }

    const assembly = createAppAssembly(store, {
      runtimeProvider: createMockRuntimeProvider({ streamToolArgs }),
    })
    ;(assembly.panelDeps.runtime as ScriptedRuntime).load([
      {
        kind: 'call',
        call: {
          callId: 'call-invalid-batch',
          toolName: 'create_elements' as const,
          input: {
            elements: [
              FIVE_NODES[0],
              {
                kind: 'text',
                tempId: 'tmp-blank-invalid',
                position: { x: 280, y: 120 },
                size: { width: 160, height: 48 },
                text: '   ',
              },
            ],
          },
        },
      },
    ])

    let handle: HarnessProbeHandle | null = null
    render(
      <StreamingCanvasHarness
        store={store}
        deps={assembly.panelDeps}
        onReady={(next) => {
          handle = next
        }}
      />,
    )

    await waitFor(() => {
      expect(handle).not.toBeNull()
    })

    const sendPromise = handle!.send('创建包含非法空白文本的元素')
    await sendPromise

    // 流式阶段先出现 1、2 个虚影
    expect(observedGhostCounts).toEqual([1, 2])

    // 校验错误返回后：虚影立即清空归零，且画布文档与事务流零变更
    await waitFor(() => {
      expect(document.querySelectorAll('[data-role="streaming-ghost"]')).toHaveLength(0)
    })
    expect(store.getDocument()).toEqual(initialDoc)
    expect(Object.keys(store.getDocument().elements)).toHaveLength(0)
    expect(store.getSnapshot().transactions).toHaveLength(0)
  })

  it('Runtime 在 delta 后抛异常、压缩重试、手动停止与 Dry-Run 拒绝均立即清零虚影', async () => {
    // 1. Runtime 在 delta 后抛异常（consume catch/finally 兜底清零）
    const store1 = createCanvasStore()
    const baseDeps1 = createAppAssembly(store1).panelDeps
    const throwingRuntime: AgentRuntime = {
      async *converse() {
        yield { kind: 'episode-started', episode: 'ep-throw' }
        yield {
          kind: 'tool-call-args-delta',
          callId: 'call-throw',
          toolName: 'create_elements' as const,
          delta: JSON.stringify({ elements: [FIVE_NODES[0]] }),
          partialJson: JSON.stringify({ elements: [FIVE_NODES[0]] }),
          episode: 'ep-throw',
        }
        await new Promise((r) => setTimeout(r, 10))
        throw new Error('模拟流式中断异常')
      },
      async resume() {},
      tools: () => [],
    }
    let handle1: HarnessProbeHandle | null = null
    render(
      <StreamingCanvasHarness
        store={store1}
        deps={{ ...baseDeps1, runtime: throwingRuntime }}
        onReady={(h) => {
          handle1 = h
        }}
      />,
    )
    await waitFor(() => expect(handle1).not.toBeNull())
    await handle1!.send('触发异常')
    await waitFor(() => {
      expect(document.querySelectorAll('[data-role="streaming-ghost"]')).toHaveLength(0)
    })
    cleanup()

    // 2. 上下文溢出压缩重试（compaction + request）不残留旧 callId 虚影，且并发 callId 独立清理
    const store2 = createCanvasStore()
    const baseDeps2 = createAppAssembly(store2).panelDeps
    const observedCounts: number[] = []
    const concurrentRuntime: AgentRuntime = {
      async *converse() {
        yield { kind: 'episode-started', episode: 'ep-conc' }
        // 模拟旧尝试留下虚影后触发 compaction 重试
        yield {
          kind: 'tool-call-args-delta',
          callId: 'call-stale',
          toolName: 'create_elements' as const,
          delta: JSON.stringify({ elements: [FIVE_NODES[0]] }),
          partialJson: JSON.stringify({ elements: [FIVE_NODES[0]] }),
          episode: 'ep-conc',
        }
        yield {
          kind: 'compaction',
          summary: 'compressed',
          compactedMessages: 2,
          tokensBefore: 1000,
          tokensAfter: 500,
        }
        await new Promise((r) => setTimeout(r, 10))
        observedCounts.push(document.querySelectorAll('[data-role="streaming-ghost"]').length)
        // 同步两个并发 callId 各自发出 delta
        yield {
          kind: 'tool-call-args-delta',
          callId: 'call-a',
          toolName: 'create_elements' as const,
          delta: JSON.stringify({ elements: [FIVE_NODES[0]] }),
          partialJson: JSON.stringify({ elements: [FIVE_NODES[0]] }),
          episode: 'ep-conc',
        }
        yield {
          kind: 'tool-call-args-delta',
          callId: 'call-b',
          toolName: 'create_elements' as const,
          delta: JSON.stringify({ elements: [FIVE_NODES[1]] }),
          partialJson: JSON.stringify({ elements: [FIVE_NODES[1]] }),
          episode: 'ep-conc',
        }
        await new Promise((r) => setTimeout(r, 10))
        observedCounts.push(document.querySelectorAll('[data-role="streaming-ghost"]').length)
        yield {
          kind: 'tool-call',
          call: {
            callId: 'call-a',
            toolName: 'create_elements' as const,
            input: { elements: [FIVE_NODES[0]] },
          },
          episode: 'ep-conc',
        }
        await new Promise((r) => setTimeout(r, 10))
        observedCounts.push(document.querySelectorAll('[data-role="streaming-ghost"]').length)
        yield {
          kind: 'tool-call',
          call: {
            callId: 'call-b',
            toolName: 'create_elements' as const,
            input: { elements: [FIVE_NODES[1]] },
          },
          episode: 'ep-conc',
        }
        yield { kind: 'turn-done' }
      },
      async resume() {},
      tools: () => [],
    }
    let handle2: HarnessProbeHandle | null = null
    render(
      <StreamingCanvasHarness
        store={store2}
        deps={{ ...baseDeps2, runtime: concurrentRuntime }}
        onReady={(h) => {
          handle2 = h
        }}
      />,
    )
    await waitFor(() => expect(handle2).not.toBeNull())
    await handle2!.send('并发调用与压缩重试')
    expect(observedCounts).toEqual([0, 2, 1])
    await waitFor(() => {
      expect(document.querySelectorAll('[data-role="streaming-ghost"]')).toHaveLength(0)
      expect(Object.keys(store2.getDocument().elements)).toHaveLength(2)
    })
    cleanup()

    // 3. 批量删除保护模式下用户拒绝审批，虚影清零且文档零写入
    const store3 = createCanvasStore()
    store3.applyTransaction(
      buildUserCreateTransaction([
        {
          id: 'del-1',
          type: 'shape',
          shapeKind: 'rectangle',
          position: { x: 80, y: 80 },
          size: { width: 120, height: 60 },
          text: '节点一',
          style: {},
        },
        {
          id: 'del-2',
          type: 'shape',
          shapeKind: 'rectangle',
          position: { x: 240, y: 80 },
          size: { width: 120, height: 60 },
          text: '节点二',
          style: {},
        },
        {
          id: 'del-3',
          type: 'shape',
          shapeKind: 'rectangle',
          position: { x: 400, y: 80 },
          size: { width: 120, height: 60 },
          text: '节点三',
          style: {},
        },
      ]),
    )
    const assembly3 = createAppAssembly(store3, {
      runtimeProvider: createMockRuntimeProvider({ streamToolArgs: { delayMs: 0 } }),
    })
    ;(assembly3.panelDeps.runtime as ScriptedRuntime).load([
      {
        kind: 'call',
        call: {
          callId: 'call-reject',
          toolName: 'delete_elements' as const,
          input: { elementIds: ['del-1', 'del-2', 'del-3'] },
        },
      },
    ])
    let handle3: HarnessProbeHandle | null = null
    render(
      <StreamingCanvasHarness
        store={store3}
        deps={assembly3.panelDeps}
        onReady={(h) => {
          handle3 = h
        }}
      />,
    )
    await waitFor(() => expect(handle3).not.toBeNull())
    const rejectRun = handle3!.send('批量删除并拒绝')
    await waitFor(() => expect(handle3!.hasPendingApproval()).toBe(true))
    act(() => {
      handle3!.rejectPendingApproval('测试拒绝')
    })
    await rejectRun
    await waitFor(() => {
      expect(document.querySelectorAll('[data-role="streaming-ghost"]')).toHaveLength(0)
    })
    expect(Object.keys(store3.getDocument().elements)).toHaveLength(3)
    cleanup()

    // 4. 流式过程中调用 stop()，虚影立即清零
    const store4 = createCanvasStore()
    const baseDeps4 = createAppAssembly(store4).panelDeps
    let releaseStopGate!: () => void
    const stopGate = new Promise<void>((r) => {
      releaseStopGate = r
    })
    const hangingRuntime: AgentRuntime = {
      async *converse() {
        yield { kind: 'episode-started', episode: 'ep-stop' }
        yield {
          kind: 'tool-call-args-delta',
          callId: 'call-stop',
          toolName: 'create_elements' as const,
          delta: JSON.stringify({ elements: [FIVE_NODES[0]] }),
          partialJson: JSON.stringify({ elements: [FIVE_NODES[0]] }),
          episode: 'ep-stop',
        }
        await stopGate
        yield { kind: 'turn-done' }
      },
      async resume() {},
      tools: () => [],
    }
    let handle4: HarnessProbeHandle | null = null
    render(
      <StreamingCanvasHarness
        store={store4}
        deps={{ ...baseDeps4, runtime: hangingRuntime }}
        onReady={(h) => {
          handle4 = h
        }}
      />,
    )
    await waitFor(() => expect(handle4).not.toBeNull())
    const stopRun = handle4!.send('流式停止测试')
    await waitFor(() => {
      expect(document.querySelectorAll('[data-role="streaming-ghost"]')).toHaveLength(1)
    })
    act(() => {
      handle4!.stop()
    })
    releaseStopGate()
    await stopRun
    await waitFor(() => {
      expect(document.querySelectorAll('[data-role="streaming-ghost"]')).toHaveLength(0)
    })
  })

  it('star 形状虚影使用 polygon 轮廓且 create_scene 分段流式完成后归零落库', async () => {
    const store = createCanvasStore()
    const starGhost = {
      kind: 'node' as const,
      key: 'star-1',
      callId: 'call-star',
      toolName: 'create_elements' as const,
      elementType: 'shape' as const,
      shapeKind: 'star' as const,
      position: { x: 100, y: 100 },
      size: { width: 120, height: 120 },
      text: '重点节点',
    }
    const { unmount } = render(<CanvasView store={store} streamingGhosts={[starGhost]} />)
    const starEl = document.querySelector('[data-ghost-key="star-1"] polygon')
    expect(starEl).not.toBeNull()
    unmount()

    const sceneStore = createCanvasStore()
    const observedSceneGhosts: number[] = []
    const sceneInput = {
      template: 'product-mindmap',
      title: '测试脑图',
      root: '核心模块',
      branches: [
        { label: '画布引擎', detail: '事务与渲染' },
        { label: 'Runtime', detail: '流式与工具' },
      ],
      specs: [{ label: '方式', value: '离线规划' }],
    }
    const serialized = JSON.stringify(sceneInput)
    const cut1 = serialized.indexOf(',"root"')
    const cut2 = serialized.indexOf(',"branches"')
    const streamToolArgs: MockToolArgsStreamOptions = {
      splitCallArgs: () => [
        serialized.slice(0, cut1),
        serialized.slice(cut1, cut2),
        serialized.slice(cut2),
      ],
      onChunkEmitted: async () => {
        await flushUiFrame()
        observedSceneGhosts.push(document.querySelectorAll('[data-role="streaming-ghost"]').length)
      },
    }
    const sceneAssembly = createAppAssembly(sceneStore, {
      runtimeProvider: createMockRuntimeProvider({ streamToolArgs }),
    })
    ;(sceneAssembly.panelDeps.runtime as ScriptedRuntime).load([
      {
        kind: 'call',
        call: { callId: 'call-scene-1', toolName: 'create_scene', input: sceneInput },
      },
    ])
    let handle: HarnessProbeHandle | null = null
    render(
      <StreamingCanvasHarness
        store={sceneStore}
        deps={sceneAssembly.panelDeps}
        onReady={(h) => {
          handle = h
        }}
      />,
    )
    await waitFor(() => expect(handle).not.toBeNull())
    await handle!.send('创建脑图')
    // title(1) -> title+root(2) -> title+root+2 branches+1 spec(5)
    expect(observedSceneGhosts).toEqual([1, 2, 5])
    await waitFor(() => {
      expect(document.querySelectorAll('[data-role="streaming-ghost"]')).toHaveLength(0)
      expect(Object.keys(sceneStore.getDocument().elements).length).toBeGreaterThan(0)
    })
  })

  it('窄流式虚影框按框宽动态截断文字并挂载 SVG clipPath 防止水平溢出 (#285)', () => {
    const store = createCanvasStore()
    const narrowGhost = {
      kind: 'node' as const,
      key: 'narrow-cell:1',
      callId: 'call-narrow',
      toolName: 'create_scene' as const,
      elementType: 'shape' as const,
      shapeKind: 'rectangle' as const,
      position: { x: 40, y: 80 },
      size: { width: 100, height: 36 },
      text: '这是一段很长的单元格占位预览文案用于验证裁剪行为',
    }
    render(<CanvasView store={store} streamingGhosts={[narrowGhost]} />)
    const ghostGroup = document.querySelector('[data-ghost-key="narrow-cell:1"]')
    expect(ghostGroup).not.toBeNull()
    const clipPath = ghostGroup?.querySelector('clipPath')
    const textEl = ghostGroup?.querySelector('text')
    expect(clipPath?.getAttribute('id')).toBeTruthy()
    expect(textEl?.getAttribute('clip-path')).toBe(`url(#${clipPath?.getAttribute('id')})`)
    expect(textEl?.textContent?.length).toBeLessThan(narrowGhost.text!.length)
    expect(textEl?.textContent?.endsWith('…')).toBe(true)
  })
})
