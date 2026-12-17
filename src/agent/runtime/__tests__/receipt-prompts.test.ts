import { expect, it } from 'vitest'
import { createCanvasStore } from '../../../canvas/store'
import { createAppAssembly } from '../../../app/assembly'
import { AgentHarness } from '../../harness'
import { createOpenAICompatibleProvider } from '..'
import { scenarios } from './receipt-fixtures'

const rounds = scenarios.flatMap(({ scene, linked, prompts }) =>
  prompts.map((prompt, i) => ({ scene, linked, round: i + 1, prompt })),
)

it('原回归 48 场景 94 轮，#358 关联 20 场景 40 轮', () => {
  expect(scenarios).toHaveLength(48)
  expect(rounds).toHaveLength(94)
  expect(scenarios.filter((s) => s.linked)).toHaveLength(20)
  expect(rounds.filter((r) => r.linked)).toHaveLength(40)
})

// 原话注入固定的只读工具和虚假总结。检验没有写入时的行为，不复刻历史模型输出。
async function run(input: string, reply: string) {
  const store = createCanvasStore()
  let requests = 0
  const { panelDeps } = createAppAssembly(store, {
    runtimeProvider: createOpenAICompatibleProvider({
      fetchImpl: async () => {
        if (++requests > 3) throw new Error('越过补做预算')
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
  // 单独验证 Runtime 的零写入行为。空画布无选区，选区插件会在 inspect_canvas 之前拦截请求。
  const harness = new AgentHarness({ ...panelDeps, plugins: [], maxSteps: 3 })
  for await (const event of harness.send(input)) {
    if (event.kind === 'text-delta') text += event.text
    if (event.kind === 'tool-finished' && event.result.ok) tools.push(event.result.toolName)
  }
  expect(tools).toEqual(['inspect_canvas'])
  expect(store.getSnapshot().transactions).toHaveLength(0)
  return { text, requests }
}

it.each(rounds)('$scene 第 $round 轮只读后不得声称完成画布修改', async ({ prompt }) => {
  const out = await run(prompt, '已完成，具体的画布修改都已落实。')
  expect(out.text).not.toContain('已完成')
  expect(out.text).toContain('本轮未改变画布')
  expect(out.requests).toBeGreaterThanOrEqual(2)
  expect(out.requests).toBeLessThanOrEqual(3)
})
it.each(['解释一下图中的关系', '只分析，不要改画布', '如何在画布上添加用户？', '请查找支付模块'])(
  '只读查询不要求改图 %s',
  async (input) => {
    const reply = '查询已完成，当前没有匹配项。'
    expect(await run(input, reply)).toEqual({ requests: 2, text: reply })
  },
)
