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
import { CanvasView } from '../../canvas/renderer/CanvasView'
import { serializeCanvasSvg } from '../../canvas/export'
import { createMockRuntimeProvider, type MockToolArgsStreamOptions } from '../../agent/runtime'
import { useAgentHarness } from '../../agent/panel/useAgentHarness'
import type { AgentPanelDeps } from '../../agent/panel/types'
import type { ScriptedRuntime } from '../../shared/agent-runtime'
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
  React.useEffect(() => {
    onReady({ send: harness.send })
  }, [harness.send, onReady])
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
          toolName: 'create_elements',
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
          toolName: 'create_elements',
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
})
