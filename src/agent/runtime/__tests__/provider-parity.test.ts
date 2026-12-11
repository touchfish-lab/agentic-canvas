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
})
