import { expect, it } from 'vitest'
import { createCanvasStore } from '../../../canvas/store'
import { createAppAssembly } from '../../../app/assembly'
import { isReadOnlyToolName } from '../../../tools/read-only'
import { AgentHarness } from '../../harness'
import { createOpenAICompatibleProvider, type CanvasWriteMode } from '..'
import type { ProviderRuntime } from '../providers/runtime'
import { scenarios } from './receipt-fixtures'

const rounds = scenarios.flatMap(({ scene, linked, prompts }) =>
  prompts.map((prompt, i) => ({ scene, linked, round: i + 1, prompt })),
)

it('原回归 48 场景 94 轮，#358 关联 20 场景 40 轮清单完整保留', () => {
  expect(scenarios).toHaveLength(48)
  expect(rounds).toHaveLength(94)
  expect(scenarios.filter((s) => s.linked)).toHaveLength(20)
  expect(rounds.filter((r) => r.linked)).toHaveLength(40)
})

async function runReadOnlyTurn(input: string, reply: string, writeMode: CanvasWriteMode = 'edit') {
  const store = createCanvasStore()
  let requests = 0
  const seenToolLists: string[][] = []
  const { panelDeps } = createAppAssembly(store, {
    writeMode,
    runtimeProvider: createOpenAICompatibleProvider({
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          tools?: Array<{ function?: { name?: string } }>
        }
        seenToolLists.push(
          (body.tools ?? []).map((t) => t.function?.name).filter((n): n is string => Boolean(n)),
        )
        requests += 1
        const delta =
          requests === 1
            ? {
                tool_calls: [
                  {
                    index: 0,
                    id: 'inspect',
                    type: 'function',
                    function: { name: 'inspect_canvas', arguments: '{}' },
                  },
                ],
              }
            : { content: reply }
        const event = {
          choices: [{ delta, finish_reason: requests === 1 ? 'tool_calls' : 'stop' }],
        }
        return new Response('data: ' + JSON.stringify(event) + '\n\ndata: [DONE]\n\n', {
          headers: { 'content-type': 'text/event-stream' },
        })
      },
    }),
  })
  let text = ''
  const tools: string[] = []
  const harness = new AgentHarness({ ...panelDeps, plugins: [], maxSteps: 3 })
  for await (const event of harness.send(input)) {
    if (event.kind === 'text-delta') text += event.text
    if (event.kind === 'tool-finished' && event.result.ok) tools.push(event.result.toolName)
  }
  const summary = (panelDeps.runtime as ProviderRuntime).lastReceiptSummary
  expect(tools).toEqual(['inspect_canvas'])
  expect(store.getSnapshot().transactions).toHaveLength(0)
  return { text, requests, summary, seenToolLists }
}

it.each([
  '总结一下当前画布的修改历史与变更',
  '帮我根据当前画布改动生成一份周报汇报文案',
  '请基于我引用的画布元素回答或提供建议。',
  '解释一下图中的关系',
  '请查找支付模块',
  '帮我复盘一下最近的画布调整并写一段汇报纪要',
])(
  '只读总结/周报/空 @ 提及不再被正则误杀，完整保留模型正文且事实回执如实记为零改动：%s',
  async (prompt) => {
    const reply = '本周期由产品经理 Alice 与本地用户协作完成，生效节点包含「正式保留网关」。'
    const out = await runReadOnlyTurn(prompt, reply)
    expect(out.requests).toBe(2)
    expect(out.text).toBe(reply)
    expect(out.text).not.toContain('本轮未改变画布')
    expect(out.text).not.toContain('正在核对修改')
    expect(out.summary?.changed).toBe(false)
    expect(out.summary?.changes).toEqual([])
  },
)

it('Ask 只读模式下所有下发给模型的工具均严格属于只读白名单', async () => {
  const out = await runReadOnlyTurn('帮我整理并重画整个画布', '已按只读模式分析完当前结构。', 'ask')
  expect(out.requests).toBe(2)
  expect(out.text).toBe('已按只读模式分析完当前结构。')
  expect(out.seenToolLists[0]!.length).toBeGreaterThan(0)
  expect(out.seenToolLists[0]!.every((name) => isReadOnlyToolName(name))).toBe(true)
  expect(out.summary?.changed).toBe(false)
})

it.each(rounds.slice(0, 12))(
  '$scene 第 $round 轮不因自然语言正则拦截或触发隐式补做',
  async ({ prompt }) => {
    const reply = '已结合画布检查结果给出说明，如需改动请确认具体方案。'
    const out = await runReadOnlyTurn(prompt, reply)
    expect(out.requests).toBe(2)
    expect(out.text).toBe(reply)
    expect(out.summary?.changed).toBe(false)
  },
)
