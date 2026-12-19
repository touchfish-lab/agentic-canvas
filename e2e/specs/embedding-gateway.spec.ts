import { test, expect } from '@playwright/test'
import type { AgentSessionEvent } from '../../src/agent/session/types'
import { createProviderConfigStore } from '../../src/server/provider-config'
import { handleEmbeddings } from '../../src/server/embeddings'

import { openSeededCanvasWorkspace, sendPromptInRightAgent } from '../helpers/workbench'

// V2回归01、V2日常30。输入保持原话，模型的短查询和写操作由页面内 SSE 固定。
const prompts = [
  '帮我画一张思维导图：独立开发者做一款 AI 播客剪辑工具的冷启动全案，包含产品定位、核心功能（WebSocket 实时协作、Whisper 语音转写、FFmpeg 自动去气口）、获客渠道、变现模式四大分支，每分支下给 3~4 个具体二级节点',
  '针对『获客渠道』分支，进一步向下展开 4 个具体冷启动动作和对应首月转化指标，保持导图清晰不重叠',
  '给首月最关键的 3 个动作做视觉重点标记，并优化整张导图的布局间距',
  '想拍一条 60 秒科普短视频『为什么喝完咖啡反而更困』，帮我按『前 3 秒黄金钩子 → 3 个通俗解释画面 → 结尾互动提问』画成横向分镜脚本卡',
  '前 3 秒钩子不够抓人，帮我换成更有反差感的开场台词，并给每张卡加上预计秒数',
]

const recovery = '请把钩子卡片更新为恢复后的检索结果'
const queries = ['AI 播客', '获客渠道', '首月', '咖啡', '钩子']
const label = queries.join(' · ')

test('#366 切换画布后五轮原话均可检索并继续写入，连续 404 后在退避到期时恢复向量检索', async ({
  page,
}, testInfo) => {
  const store = createProviderConfigStore({}, { configPath: testInfo.outputPath('settings.json') })
  const settings = store.update({
    activePreset: 'custom-openai',
    baseURL: 'https://custom.example/v1',
    model: 'deepseek-v4.1-flash',
    apiKey: 'test-key',
  })
  await page.route('**/api/settings/providers', (route) => route.fulfill({ json: settings }))
  const diagnostics: Promise<unknown>[] = []
  page.on('console', (msg) => {
    if (msg.type() === 'info' && msg.text().startsWith('[embeddings]'))
      diagnostics.push(msg.args()[1]!.jsonValue())
  })
  const upstream: unknown[] = []
  const replies: unknown[] = []
  await page.route('**/api/embeddings', async (route) => {
    const req = route.request()
    const response = await handleEmbeddings(
      new Request(req.url(), { method: 'POST', headers: req.headers(), body: req.postData() }),
      {
        ...store.getEmbeddingsOptions(),
        fetchImpl: async (url, init) => {
          const { model, input } = JSON.parse(String(init?.body))
          upstream.push([String(url), model, input[0]])
          if (upstream.length <= 2) return new Response('private upstream details', { status: 404 })
          return Response.json({ data: input.map(() => ({ embedding: [1, 0] })) })
        },
      },
    )
    const body = await response.text()
    replies.push([response.status, JSON.parse(body)])
    await route.fulfill({ status: response.status, contentType: 'application/json', body })
  })

  const results: string[] = []
  let turn = 0
  await page.route('**/api/openai/**', async (route) => {
    const { messages } = route.request().postDataJSON() as {
      messages: { role: string; content: string; tool_call_id?: string }[]
    }
    const last = messages.at(-1)!
    const call = (name: string, args: unknown) => ({
      tool_calls: [
        {
          index: 0,
          id: name + turn,
          type: 'function',
          function: { name, arguments: JSON.stringify(args) },
        },
      ],
    })
    let delta
    if (last.tool_call_id === 'search_elements' + turn) {
      results.push(last.content)
      delta = call('update_elements', {
        updates: [{ elementId: 'fixture', text: label + ' · ' + (turn + 1) }],
      })
    } else if (last.tool_call_id === 'update_elements' + turn) {
      delta = { content: '本地检索结束 ' + ++turn }
    } else {
      delta = call('search_elements', {
        query: queries[turn] ?? '恢复探测',
        mode: turn % 2 ? 'semantic' : 'hybrid',
      })
    }
    const event = {
      choices: [{ delta, finish_reason: 'content' in delta ? 'stop' : 'tool_calls' }],
    }
    await route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: ' + JSON.stringify(event) + '\n\ndata: [DONE]\n\n',
    })
  })
  await openSeededCanvasWorkspace(page, {
    document: {
      schemaVersion: 1,
      id: 'embedding-test',
      title: '检索示例',
      createdAt: 1,
      updatedAt: 1,
      elements: {
        fixture: {
          id: 'fixture',
          type: 'shape',
          shapeKind: 'rectangle',
          text: label,
          position: { x: 100, y: 100 },
          size: { width: 400, height: 80 },
          style: {},
        },
      },
    },
  })
  await expect(page.getByTestId('model-config-trigger')).toContainText(settings.model)
  const card = page.locator('.canvas-frame svg g[data-element-id="fixture"]')
  const start = Date.now()
  const rounds = [...prompts, recovery]
  for (const [i, prompt] of rounds.entries()) {
    // 只固定页面日期，保留浏览器定时器和网络回调。
    await page.clock.setFixedTime(new Date(start + (i === prompts.length ? 70000 : i * 10000)))
    if (i === 1 || i === 3) {
      // 思考强度的变更会重装 Runtime，分别检查计数与已开始的退避能否延续。
      const panel = page.getByTestId('right-workbench')
      await panel.getByTestId('model-config-trigger').click()
      await panel.getByTestId('thinking-effort-trigger').click()
      await panel.getByTestId(i === 1 ? 'thinking-effort-high' : 'thinking-effort-none').click()
      await page.keyboard.press('Escape')
    }
    if (i === 2) {
      await page.locator('.new-canvas-btn').click()
      await expect(card).toHaveCount(0)
      await page.locator('.recent-item[data-canvas-id="embedding-test"]').click()
      await expect(card).toBeVisible()
    }
    await sendPromptInRightAgent(page, prompt)
    // 以当前会话的持久化终态为准，核验回执可替换未经核实的模型原文。
    await expect
      .poll(() =>
        page.evaluate(() => {
          const events = JSON.parse(
            localStorage.getItem('ac::agent::session::v1::embedding-test') ?? '[]',
          ) as AgentSessionEvent[]
          return events
            .filter((e) => e.kind === 'user')
            .map((user) => {
              const own = events.filter((e) => e.turnId === user.turnId)
              return {
                input: user.text,
                terminal: own.filter((e) => e.kind === 'turn').map((e) => e.status),
                errors: own.filter((e) => e.kind === 'error').length,
                tools: own
                  .filter((e) => e.kind === 'tool-result')
                  .map((e) => [e.call.toolName, e.result.ok]),
              }
            })
        }),
      )
      .toEqual(
        rounds.slice(0, i + 1).map((input) => ({
          input,
          terminal: ['finished'],
          errors: 0,
          tools: [
            ['search_elements', true],
            ['update_elements', true],
          ],
        })),
      )
    expect(turn).toBe(i + 1)
    const entries = await Promise.all(diagnostics)
    await expect(card).toContainText('· ' + (i + 1))
    if (i === prompts.length) {
      expect(entries).toHaveLength(prompts.length)
      expect(results[i]).toContain('[embedding]')
      expect(results[i]).not.toContain('已回退')
      expect(results[i]).toContain('fixture')
      const output = await page.evaluate(() => {
        const events = JSON.parse(
          localStorage.getItem('ac::agent::session::v1::embedding-test') ?? '[]',
        ) as AgentSessionEvent[]
        const last = events
          .reverse()
          .find((e) => e.kind === 'tool-result' && e.call.toolName === 'search_elements')
        return last?.kind === 'tool-result' && last.result.ok ? last.result.output : null
      })
      expect(output).toMatchObject({ effectiveProvider: 'embedding', query: '恢复探测' })
      expect(output).not.toHaveProperty('degradedReason')
      continue
    }
    expect(entries).toHaveLength(i + 1)
    expect(entries[i]).toEqual({
      reason: 'temporary',
      upstreamStatus: 404,
      skipped: i >= 2,
      backoffMs: [0, 60000, 50000, 40000, 30000][i],
    })
    expect(upstream).toHaveLength(Math.min(i + 1, 2))
    expect(results[i]).toContain('已回退 keyword')
    expect(results[i]).toContain('fixture')
    expect(results[i]).not.toContain('private upstream')
  }
  expect(upstream).toEqual(
    [...queries.slice(0, 2), '恢复探测'].map((q) => [
      'https://custom.example/v1/embeddings',
      'text-embedding-3-small',
      q,
    ]),
  )
  expect(replies).toHaveLength(3)
  expect(replies[2]).toMatchObject([200, { embeddings: expect.any(Array) }])
  expect(replies.slice(0, 2)).toEqual(
    Array(2).fill([200, { fallback: 'keyword', reason: 'temporary', upstreamStatus: 404 }]),
  )
})
