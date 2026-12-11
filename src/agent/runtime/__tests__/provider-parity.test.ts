// @vitest-environment jsdom
/**
 * 三供应商可替换性端到端一致性测试：
 * 启动真实本地 Node HTTP SSE 服务（同时提供 OpenAI Chat Completions 与 Anthropic Messages），
 * 注入同一 createAppAssembly + AgentPanel + 真实 CanvasStore + 真实 ToolRegistry，
 * 跑通「第 1 轮创建三步带连线流程 → 第 2 轮调用 summarize_canvas_history 汇总历史」。
 */

import '@testing-library/jest-dom/vitest'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import React from 'react'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createAppAssembly } from '../../../app/assembly'
import { createCanvasStore } from '../../../canvas/store'
import type { AgentRuntimeProvider, RuntimeConfig } from '../../../shared/agent-runtime'
import { AgentPanel } from '../../panel'
import { createAnthropicProvider, createOpenAICompatibleProvider } from '../providers'

const CORS_HEADERS: Readonly<Record<string, string>> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': '*',
}

const CREATE_WORKFLOW_INPUT = {
  elements: [
    {
      kind: 'text',
      tempId: 'tmp-title',
      position: { x: 400, y: 70 },
      size: { width: 400, height: 40 },
      text: '一致性验证流程',
      style: { color: '#1d232b', fontSize: 18, textAlign: 'center' },
    },
    {
      kind: 'shape',
      shapeKind: 'rectangle',
      tempId: 'tmp-step-1',
      position: { x: 160, y: 200 },
      size: { width: 200, height: 84 },
      text: '用户指令',
      style: { fill: '#e8f2ef', stroke: '#b7cfc7', color: '#24312e' },
    },
    {
      kind: 'shape',
      shapeKind: 'rectangle',
      tempId: 'tmp-step-2',
      position: { x: 500, y: 200 },
      size: { width: 200, height: 84 },
      text: 'Agent 推理',
      style: { fill: '#e8f2ef', stroke: '#b7cfc7', color: '#24312e' },
    },
    {
      kind: 'shape',
      shapeKind: 'rectangle',
      tempId: 'tmp-step-3',
      position: { x: 840, y: 200 },
      size: { width: 200, height: 84 },
      text: '画布更新',
      style: { fill: '#e8f2ef', stroke: '#b7cfc7', color: '#24312e' },
    },
    {
      kind: 'connector',
      tempId: 'tmp-link-1',
      fromTempId: 'tmp-step-1',
      toTempId: 'tmp-step-2',
      style: { stroke: '#9aa6a3' },
    },
    {
      kind: 'connector',
      tempId: 'tmp-link-2',
      fromTempId: 'tmp-step-2',
      toTempId: 'tmp-step-3',
      style: { stroke: '#9aa6a3' },
    },
  ],
}

async function readJsonBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
}

interface ParityServer {
  readonly baseURL: string
  readonly anthropicFollowUpThinkingPresent: boolean[]
  close: () => Promise<void>
}

async function startParitySseServer(): Promise<ParityServer> {
  const anthropicFollowUpThinkingPresent: boolean[] = []

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, CORS_HEADERS)
      res.end()
      return
    }
    const url = req.url ?? '/'
    const body = await readJsonBody(req)

    if (url.endsWith('/chat/completions')) {
      res.writeHead(200, {
        ...CORS_HEADERS,
        'content-type': 'text/event-stream; charset=utf-8',
      })
      const messages = (body.messages ?? []) as Array<Record<string, unknown>>
      const last = messages.at(-1)
      if (last?.role === 'tool') {
        const resultText = String(last.content ?? '')
        const reply = `工具执行已完成：${resultText}`
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: reply } }] })}\n\n`)
        res.write(
          `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`,
        )
        res.write('data: [DONE]\n\n')
        res.end()
        return
      }

      const lastUser = [...messages].reverse().find((item) => item.role === 'user')
      const promptText = String(lastUser?.content ?? '')
      const isSummary = /总结|谁改/.test(promptText)
      const toolName = isSummary ? 'summarize_canvas_history' : 'create_elements'
      const toolArgs = JSON.stringify(
        isSummary ? { focus: 'who-changed-what' } : CREATE_WORKFLOW_INPUT,
      )
      const mid = Math.floor(toolArgs.length / 2)

      res.write(
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: `call_oai_${isSummary ? 2 : 1}`,
                    function: { name: toolName, arguments: toolArgs.slice(0, mid) },
                  },
                ],
              },
            },
          ],
        })}\n\n`,
      )
      res.write(
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    function: { arguments: toolArgs.slice(mid) },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            },
          ],
        })}\n\n`,
      )
      res.write('data: [DONE]\n\n')
      res.end()
      return
    }

    if (url.endsWith('/messages')) {
      res.writeHead(200, {
        ...CORS_HEADERS,
        'content-type': 'text/event-stream; charset=utf-8',
      })
      const messages = (body.messages ?? []) as Array<{
        role: string
        content: Array<Record<string, unknown>>
      }>
      const last = messages.at(-1)
      const toolResultBlock = last?.content.find((block) => block.type === 'tool_result')

      if (toolResultBlock !== undefined) {
        const previousAssistant = [...messages].reverse().find((item) => item.role === 'assistant')
        const hasSignedThinking =
          previousAssistant?.content.some(
            (block) => block.type === 'thinking' && block.signature === 'sig-parity-check',
          ) ?? false
        anthropicFollowUpThinkingPresent.push(hasSignedThinking)

        const summary = String(toolResultBlock.content ?? '')
        const reply = `工具执行已完成：${summary}`
        res.write(
          `event: content_block_start\ndata: ${JSON.stringify({
            type: 'content_block_start',
            index: 0,
            content_block: { type: 'text' },
          })}\n\n`,
        )
        res.write(
          `event: content_block_delta\ndata: ${JSON.stringify({
            type: 'content_block_delta',
            index: 0,
            delta: { type: 'text_delta', text: reply },
          })}\n\n`,
        )
        res.write(
          `event: content_block_stop\ndata: ${JSON.stringify({
            type: 'content_block_stop',
            index: 0,
          })}\n\n`,
        )
        res.write('event: message_stop\ndata: {"type":"message_stop"}\n\n')
        res.end()
        return
      }

      const lastUser = [...messages].reverse().find((item) => item.role === 'user')
      const promptText = String(lastUser?.content.find((item) => item.type === 'text')?.text ?? '')
      const isSummary = /总结|谁改/.test(promptText)
      const toolName = isSummary ? 'summarize_canvas_history' : 'create_elements'
      const rawJson = JSON.stringify(
        isSummary ? { focus: 'who-changed-what' } : CREATE_WORKFLOW_INPUT,
      )
      const mid = Math.floor(rawJson.length / 2)

      res.write(
        `event: content_block_start\ndata: ${JSON.stringify({
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'thinking' },
        })}\n\n`,
      )
      res.write(
        `event: content_block_delta\ndata: ${JSON.stringify({
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'thinking_delta', thinking: '规划工具调用步骤' },
        })}\n\n`,
      )
      res.write(
        `event: content_block_delta\ndata: ${JSON.stringify({
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'signature_delta', signature: 'sig-parity-check' },
        })}\n\n`,
      )
      res.write(
        `event: content_block_stop\ndata: ${JSON.stringify({
          type: 'content_block_stop',
          index: 0,
        })}\n\n`,
      )
      res.write(
        `event: content_block_start\ndata: ${JSON.stringify({
          type: 'content_block_start',
          index: 1,
          content_block: { type: 'tool_use', id: `toolu_${isSummary ? 2 : 1}`, name: toolName },
        })}\n\n`,
      )
      res.write(
        `event: content_block_delta\ndata: ${JSON.stringify({
          type: 'content_block_delta',
          index: 1,
          delta: { type: 'input_json_delta', partial_json: rawJson.slice(0, mid) },
        })}\n\n`,
      )
      res.write(
        `event: content_block_delta\ndata: ${JSON.stringify({
          type: 'content_block_delta',
          index: 1,
          delta: { type: 'input_json_delta', partial_json: rawJson.slice(mid) },
        })}\n\n`,
      )
      res.write(
        `event: content_block_stop\ndata: ${JSON.stringify({
          type: 'content_block_stop',
          index: 1,
        })}\n\n`,
      )
      res.write('event: message_stop\ndata: {"type":"message_stop"}\n\n')
      res.end()
      return
    }

    res.writeHead(404, CORS_HEADERS)
    res.end('not found')
  })

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve())
  })
  const address = server.address() as AddressInfo

  return {
    baseURL: `http://127.0.0.1:${address.port}/v1`,
    anthropicFollowUpThinkingPresent,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

describe('三供应商 AgentRuntimeProvider 可替换性一致性验证', () => {
  let parityServer: ParityServer | undefined

  beforeEach(() => {
    window.localStorage.clear()
  })

  afterEach(async () => {
    cleanup()
    if (parityServer !== undefined) {
      await parityServer.close()
      parityServer = undefined
    }
  })

  async function runTwoTurnFlow(
    runtimeProvider?: AgentRuntimeProvider,
    runtimeConfig?: RuntimeConfig,
  ) {
    const store = createCanvasStore()
    const { panelDeps } = createAppAssembly(store, {
      ...(runtimeProvider === undefined ? {} : { runtimeProvider }),
      ...(runtimeConfig === undefined ? {} : { runtimeConfig }),
    })
    render(React.createElement(AgentPanel, { deps: panelDeps }))
    const user = userEvent.setup()

    const textbox = screen.getByRole('textbox', { name: '指令输入' })
    await user.type(textbox, '生成示例流程图')
    await user.click(screen.getByRole('button', { name: '发送' }))

    await waitFor(() => {
      expect(Object.keys(store.getDocument().elements)).toHaveLength(6)
    })
    const executionLog = await screen.findByLabelText('执行记录')
    const firstSummary = await within(executionLog).findByTestId('exec-episode-summary')
    expect(firstSummary).toHaveTextContent('1 次工具调用 · 影响 6 个元素')
    await user.click(firstSummary)
    expect(within(executionLog).getByText('create_elements')).toBeInTheDocument()

    // 等待第 1 轮完全收敛（输入框恢复可编辑且「发送」按钮重新就绪）后再发起第 2 轮
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '发送' })).toBeInTheDocument()
      expect(textbox).not.toBeDisabled()
    })

    // 第 2 轮：调用 summarize_canvas_history 汇总当前画布归因，验证多步续接与只读一致性
    await user.type(textbox, '总结谁改了什么')
    await user.click(screen.getByRole('button', { name: '发送' }))

    await waitFor(() => {
      expect(within(executionLog).getAllByTestId('exec-episode-summary')).toHaveLength(2)
    })
    await user.click(within(executionLog).getAllByTestId('exec-episode-summary')[1]!)
    await waitFor(() => {
      expect(within(executionLog).getByText('summarize_canvas_history')).toBeInTheDocument()
    })
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '发送' })).toBeInTheDocument()
      expect(screen.getAllByText(/AI Agent/).length).toBeGreaterThanOrEqual(1)
    })

    const elements = Object.values(store.getDocument().elements)
    const connectors = elements.filter((item) => item.type === 'connector')
    const shapes = elements.filter((item) => item.type === 'shape')
    const transactions = store.getSnapshot().transactions

    return {
      totalElements: elements.length,
      shapeCount: shapes.length,
      connectorCount: connectors.length,
      transactionOrigins: transactions.map((tx) => tx.origin),
      executionLogText: executionLog.textContent ?? '',
    }
  }

  it('mock / openai-compatible / anthropic 通过同一 AgentPanel 组装入口达成一致终态', async () => {
    parityServer = await startParitySseServer()

    const mockResult = await runTwoTurnFlow()
    cleanup()
    window.localStorage.clear()

    const openAIResult = await runTwoTurnFlow(
      createOpenAICompatibleProvider({ baseURL: parityServer.baseURL }),
      { model: 'gpt-4o-mini', outputTokens: 1024 },
    )
    cleanup()
    window.localStorage.clear()

    const anthropicResult = await runTwoTurnFlow(
      createAnthropicProvider({ baseURL: parityServer.baseURL }),
      {
        model: 'claude-sonnet-4-20250514',
        outputTokens: 1024,
        options: { thinkingEffort: 'medium' },
      },
    )

    expect(mockResult.totalElements).toBe(6)
    expect(openAIResult.totalElements).toBe(mockResult.totalElements)
    expect(anthropicResult.totalElements).toBe(mockResult.totalElements)

    expect(openAIResult.shapeCount).toBe(mockResult.shapeCount)
    expect(anthropicResult.shapeCount).toBe(mockResult.shapeCount)

    expect(openAIResult.connectorCount).toBe(mockResult.connectorCount)
    expect(anthropicResult.connectorCount).toBe(mockResult.connectorCount)

    expect(mockResult.transactionOrigins).toEqual(['agent'])
    expect(openAIResult.transactionOrigins).toEqual(['agent'])
    expect(anthropicResult.transactionOrigins).toEqual(['agent'])

    // 验证 Anthropic 多轮工具续接请求中真实附带了带签名的 thinking 内容块
    expect(parityServer.anthropicFollowUpThinkingPresent).toEqual([true, true])
  }, 30_000)

  it('Anthropic provider 分段接收 input_json_delta 时按序发出 tool-call-args-delta 且与最终 tool-call 一致', async () => {
    parityServer = await startParitySseServer()
    const store = createCanvasStore()
    const { panelDeps } = createAppAssembly(store, {
      runtimeProvider: createAnthropicProvider({ baseURL: parityServer.baseURL }),
      runtimeConfig: {
        model: 'claude-sonnet-4-20250514',
        outputTokens: 1024,
        options: { thinkingEffort: 'medium' },
      },
    })
    const runtime = panelDeps.runtime

    const deltas: Array<{
      callId: string
      toolName: string
      delta: string
      partialJson: string
      episode: string
    }> = []
    let episodeStarted = ''
    let finalCallId = ''
    let finalToolName = ''
    let finalEpisode = ''
    let finalInput: Readonly<Record<string, unknown>> | undefined

    for await (const event of runtime.converse({ message: '生成示例流程图' })) {
      if (event.kind === 'episode-started') {
        episodeStarted = event.episode
      } else if (event.kind === 'tool-call-args-delta') {
        deltas.push({
          callId: event.callId,
          toolName: event.toolName,
          delta: event.delta,
          partialJson: event.partialJson,
          episode: event.episode,
        })
      } else if (event.kind === 'tool-call') {
        finalCallId = event.call.callId
        finalToolName = event.call.toolName
        finalEpisode = event.episode
        finalInput = event.call.input
        runtime.resume(event.call.callId, {
          ok: true,
          toolName: event.call.toolName,
          callId: event.call.callId,
          affectedIds: [],
          summary: 'ok',
        })
      }
    }

    expect(deltas.length).toBe(2)
    expect(episodeStarted).not.toBe('')
    expect(finalEpisode).toBe(episodeStarted)
    expect(deltas.every((d) => d.episode === episodeStarted)).toBe(true)
    expect(deltas[0]?.callId).toBe(finalCallId)
    expect(deltas[1]?.callId).toBe(finalCallId)
    expect(deltas[0]?.toolName).toBe('create_elements')
    expect(deltas[1]?.toolName).toBe(finalToolName)
    expect(deltas[1]!.partialJson.length).toBeGreaterThan(deltas[0]!.partialJson.length)
    expect(deltas.map((d) => d.delta).join('')).toBe(deltas[1]!.partialJson)
    expect(JSON.parse(deltas[1]!.partialJson)).toEqual(finalInput)
  })

  it('OpenAI 兼容 provider 分段接收 function.arguments 时按序发出 tool-call-args-delta 且与最终 tool-call 一致', async () => {
    parityServer = await startParitySseServer()
    const store = createCanvasStore()
    const { panelDeps } = createAppAssembly(store, {
      runtimeProvider: createOpenAICompatibleProvider({ baseURL: parityServer.baseURL }),
      runtimeConfig: { model: 'gpt-4o-mini', outputTokens: 1024 },
    })
    const runtime = panelDeps.runtime

    const deltas: Array<{
      callId: string
      toolName: string
      delta: string
      partialJson: string
      episode: string
    }> = []
    let episodeStarted = ''
    let finalCallId = ''
    let finalToolName = ''
    let finalEpisode = ''
    let finalInput: Readonly<Record<string, unknown>> | undefined

    for await (const event of runtime.converse({ message: '生成示例流程图' })) {
      if (event.kind === 'episode-started') {
        episodeStarted = event.episode
      } else if (event.kind === 'tool-call-args-delta') {
        deltas.push({
          callId: event.callId,
          toolName: event.toolName,
          delta: event.delta,
          partialJson: event.partialJson,
          episode: event.episode,
        })
      } else if (event.kind === 'tool-call') {
        finalCallId = event.call.callId
        finalToolName = event.call.toolName
        finalEpisode = event.episode
        finalInput = event.call.input
        runtime.resume(event.call.callId, {
          ok: true,
          toolName: event.call.toolName,
          callId: event.call.callId,
          affectedIds: [],
          summary: 'ok',
        })
      }
    }

    expect(deltas.length).toBe(2)
    expect(episodeStarted).not.toBe('')
    expect(finalEpisode).toBe(episodeStarted)
    expect(deltas.every((d) => d.episode === episodeStarted)).toBe(true)
    expect(deltas[0]?.callId).toBe(finalCallId)
    expect(deltas[1]?.callId).toBe(finalCallId)
    expect(deltas[0]?.toolName).toBe('create_elements')
    expect(deltas[1]?.toolName).toBe(finalToolName)
    expect(deltas[1]!.partialJson.length).toBeGreaterThan(deltas[0]!.partialJson.length)
    expect(deltas.map((d) => d.delta).join('')).toBe(deltas[1]!.partialJson)
    expect(JSON.parse(deltas[1]!.partialJson)).toEqual(finalInput)
  })

  it('OpenAI/Anthropic 适配器兼容首片缺 id/name、省略 index 并行调用与非 input_json_delta 干扰', async () => {
    const { OpenAICompatibleAdapter } = await import('../providers/openai')
    const { AnthropicAdapter } = await import('../providers/anthropic')

    const makeSseResponse = (lines: readonly string[]): Response => {
      const encoder = new TextEncoder()
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(lines.join('\n') + '\n'))
          controller.close()
        },
      })
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
    }

    // 1. OpenAI: 首片缺 name 与 id、次片补齐 + 省略 index 的并行调用
    const openaiAdapter = new OpenAICompatibleAdapter({
      baseURL: 'https://mock.local',
      fetchImpl: async () =>
        makeSseResponse([
          `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"elements":[' } }] } }] })}`,
          '',
          `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call-late-1', function: { name: 'create_elements', arguments: ']}' } }] } }] })}`,
          '',
          `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ id: 'call-noidx-a', function: { name: 'inspect_canvas', arguments: '{"a":1}' } }] } }] })}`,
          '',
          `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ id: 'call-noidx-b', function: { name: 'inspect_canvas', arguments: '{"b":2}' } }] }, finish_reason: 'tool_calls' }] })}`,
          '',
          'data: [DONE]',
          '',
        ]),
    })

    const openaiEvents = []
    for await (const ev of openaiAdapter.stream({
      model: 'gpt-4o-mini',
      messages: [],
      tools: [],
    })) {
      openaiEvents.push(ev)
    }
    const lateDeltas = openaiEvents.filter(
      (e) => e.kind === 'tool-call-args-delta' && e.callId === 'call-late-1',
    )
    expect(lateDeltas).toHaveLength(1)
    if (lateDeltas[0]?.kind === 'tool-call-args-delta') {
      expect(lateDeltas[0].delta).toBe('{"elements":[]}')
      expect(lateDeltas[0].partialJson).toBe('{"elements":[]}')
    }
    const openaiCalls = openaiEvents.filter((e) => e.kind === 'tool-call')
    expect(openaiCalls.map((c) => (c.kind === 'tool-call' ? c.call.callId : ''))).toEqual([
      'call-late-1',
      'call-noidx-a',
      'call-noidx-b',
    ])

    // 2. Anthropic: text_delta 携无关 partial_json 不污染，且同 index 复用无 id 时回退 callId 不碰撞
    const anthropicAdapter = new AnthropicAdapter({
      baseURL: 'https://mock.local',
      fetchImpl: async () =>
        makeSseResponse([
          `data: ${JSON.stringify({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', name: 'inspect_canvas' } })}`,
          '',
          `data: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'hi', partial_json: 'BAD' } })}`,
          '',
          `data: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"a":1}' } })}`,
          '',
          `data: ${JSON.stringify({ type: 'content_block_stop', index: 0 })}`,
          '',
          `data: ${JSON.stringify({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', name: 'inspect_canvas' } })}`,
          '',
          `data: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"b":2}' } })}`,
          '',
          `data: ${JSON.stringify({ type: 'content_block_stop', index: 0 })}`,
          '',
          `data: ${JSON.stringify({ type: 'message_stop' })}`,
          '',
        ]),
    })
    const anthropicEvents = []
    for await (const ev of anthropicAdapter.stream({
      model: 'claude-sonnet-4-20250514',
      messages: [],
      tools: [],
    })) {
      anthropicEvents.push(ev)
    }
    const anthropicCalls = anthropicEvents.filter((e) => e.kind === 'tool-call')
    expect(anthropicCalls).toHaveLength(2)
    if (anthropicCalls[0]?.kind === 'tool-call' && anthropicCalls[1]?.kind === 'tool-call') {
      expect(anthropicCalls[0].call.callId).not.toBe(anthropicCalls[1].call.callId)
      expect(anthropicCalls[0].call.input).toEqual({ a: 1 })
      expect(anthropicCalls[1].call.input).toEqual({ b: 2 })
    }
  })

  it('OpenAI 兼容 provider 首片带 index、后续仅 id+arguments 时不拆分同一次调用', async () => {
    const { OpenAICompatibleAdapter } = await import('../providers/openai')

    const makeSseResponse = (lines: readonly string[]): Response => {
      const encoder = new TextEncoder()
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(lines.join('\n') + '\n'))
          controller.close()
        },
      })
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
    }
    const sseLine = (delta: Record<string, unknown>, finishReason?: string): string =>
      `data: ${JSON.stringify({
        choices: [
          {
            delta,
            ...(finishReason === undefined ? {} : { finish_reason: finishReason }),
          },
        ],
      })}`

    const finalInput = { mode: 'append', elements: [{ kind: 'text', text: '间歇 index' }] }
    const fullArgs = JSON.stringify(finalInput)
    const adapter = new OpenAICompatibleAdapter({
      baseURL: 'https://mock.local',
      fetchImpl: async () =>
        makeSseResponse([
          sseLine({
            tool_calls: [{ index: 0, id: 'call-1', function: { name: 'create_elements' } }],
          }),
          '',
          sseLine({
            tool_calls: [{ id: 'call-1', function: { arguments: fullArgs.slice(0, 20) } }],
          }),
          '',
          sseLine(
            {
              tool_calls: [{ id: 'call-1', function: { arguments: fullArgs.slice(20) } }],
            },
            'tool_calls',
          ),
          '',
          'data: [DONE]',
          '',
        ]),
    })

    const deltas: Array<{
      callId: string
      toolName: string
      delta: string
      partialJson: string
    }> = []
    const calls: Array<{ callId: string; toolName: string; input: unknown }> = []
    for await (const ev of adapter.stream({ model: 'gpt-4o-mini', messages: [], tools: [] })) {
      if (ev.kind === 'tool-call-args-delta') {
        deltas.push({
          callId: ev.callId,
          toolName: ev.toolName,
          delta: ev.delta,
          partialJson: ev.partialJson,
        })
      } else if (ev.kind === 'tool-call') {
        calls.push({ callId: ev.call.callId, toolName: ev.call.toolName, input: ev.call.input })
      }
    }

    expect(calls).toEqual([{ callId: 'call-1', toolName: 'create_elements', input: finalInput }])
    expect(deltas).toHaveLength(2)
    expect(deltas.every((d) => d.callId === 'call-1' && d.toolName === 'create_elements')).toBe(
      true,
    )
    expect(deltas.map((d) => d.delta).join('')).toBe(fullArgs)
    expect(deltas.at(-1)?.partialJson).toBe(fullArgs)
    expect(JSON.stringify(calls[0]?.input)).toBe(fullArgs)
  })

  it('OpenAI 兼容 provider 两路并行调用复用 index:0 但 id 不同时各自独立分桶', async () => {
    const { OpenAICompatibleAdapter } = await import('../providers/openai')

    const makeSseResponse = (lines: readonly string[]): Response => {
      const encoder = new TextEncoder()
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(lines.join('\n') + '\n'))
          controller.close()
        },
      })
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
    }
    const sseLine = (delta: Record<string, unknown>, finishReason?: string): string =>
      `data: ${JSON.stringify({
        choices: [
          {
            delta,
            ...(finishReason === undefined ? {} : { finish_reason: finishReason }),
          },
        ],
      })}`

    const inputA = { focus: 'who-changed-what' }
    const inputB = { mode: 'append', elements: [] }
    const argsA = JSON.stringify(inputA)
    const argsB = JSON.stringify(inputB)
    const adapter = new OpenAICompatibleAdapter({
      baseURL: 'https://mock.local',
      fetchImpl: async () =>
        makeSseResponse([
          sseLine({
            tool_calls: [
              { index: 0, id: 'call-a', function: { name: 'summarize_canvas_history' } },
              { index: 0, id: 'call-b', function: { name: 'create_elements' } },
            ],
          }),
          '',
          sseLine(
            {
              tool_calls: [
                { index: 0, id: 'call-a', function: { arguments: argsA.slice(0, 10) } },
                { index: 0, id: 'call-b', function: { arguments: argsB.slice(0, 10) } },
              ],
            },
            'tool_calls',
          ),
          '',
          sseLine({
            tool_calls: [
              { id: 'call-a', function: { arguments: argsA.slice(10) } },
              { id: 'call-b', function: { arguments: argsB.slice(10) } },
            ],
          }),
          '',
          'data: [DONE]',
          '',
        ]),
    })

    const deltas: Array<{ callId: string; delta: string; partialJson: string }> = []
    const calls: Array<{ callId: string; toolName: string; input: unknown }> = []
    for await (const ev of adapter.stream({ model: 'gpt-4o-mini', messages: [], tools: [] })) {
      if (ev.kind === 'tool-call-args-delta') {
        deltas.push({ callId: ev.callId, delta: ev.delta, partialJson: ev.partialJson })
      } else if (ev.kind === 'tool-call') {
        calls.push({ callId: ev.call.callId, toolName: ev.call.toolName, input: ev.call.input })
      }
    }

    expect(calls).toEqual([
      { callId: 'call-a', toolName: 'summarize_canvas_history', input: inputA },
      { callId: 'call-b', toolName: 'create_elements', input: inputB },
    ])
    for (const [callId, expectedArgs, expectedInput] of [
      ['call-a', argsA, inputA],
      ['call-b', argsB, inputB],
    ] as const) {
      const own = deltas.filter((d) => d.callId === callId)
      expect(own.length).toBeGreaterThan(0)
      expect(own.map((d) => d.delta).join('')).toBe(expectedArgs)
      expect(own.at(-1)?.partialJson).toBe(expectedArgs)
      expect(JSON.stringify(expectedInput)).toBe(expectedArgs)
    }
  })

  it('AgentHarness 走 SteppableRuntime.streamStep 链路也能按序收到 tool-call-args-delta 再触发 tool-started', async () => {
    parityServer = await startParitySseServer()
    const { AgentHarness } = await import('../../harness')

    for (const provider of [
      createAnthropicProvider({ baseURL: parityServer.baseURL }),
      createOpenAICompatibleProvider({ baseURL: parityServer.baseURL }),
    ]) {
      const store = createCanvasStore()
      const { panelDeps } = createAppAssembly(store, {
        runtimeProvider: provider,
        runtimeConfig: {
          model: provider.id === 'anthropic' ? 'claude-sonnet-4-20250514' : 'gpt-4o-mini',
          outputTokens: 1024,
        },
      })
      const harness = new AgentHarness({
        runtime: panelDeps.runtime,
        executeTool: panelDeps.executeTool,
      })

      const eventOrder: string[] = []
      const deltaEpisodes: string[] = []
      let startedEpisode = ''
      let deltaCount = 0
      for await (const event of harness.send('生成示例流程图')) {
        if (event.kind === 'episode-started') {
          startedEpisode = event.episode
        } else if (event.kind === 'tool-call-args-delta') {
          deltaCount += 1
          deltaEpisodes.push(event.episode)
          eventOrder.push(`delta:${event.toolName}`)
        } else if (event.kind === 'tool-started') {
          eventOrder.push(`started:${event.call.toolName}`)
        } else if (event.kind === 'tool-finished') {
          eventOrder.push(`finished:${event.call.toolName}`)
        }
      }

      expect(deltaCount).toBe(2)
      expect(startedEpisode).not.toBe('')
      expect(deltaEpisodes.every((ep) => ep === startedEpisode)).toBe(true)
      expect(eventOrder).toEqual([
        'delta:create_elements',
        'delta:create_elements',
        'started:create_elements',
        'finished:create_elements',
      ])
      expect(Object.keys(store.getDocument().elements)).toHaveLength(6)
    }
  })
})
