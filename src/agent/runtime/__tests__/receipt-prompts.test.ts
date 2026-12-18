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
async function run(input: string, reply: string, progress = '') {
  const store = createCanvasStore()
  let requests = 0
  const { panelDeps } = createAppAssembly(store, {
    runtimeProvider: createOpenAICompatibleProvider({
      fetchImpl: async () => {
        if (++requests > 3) throw new Error('越过补做预算')
        const delta =
          requests === 1
            ? {
                content: progress,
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

const claims = [
  '已完成，具体的画布修改都已落实。',
  '已在三张卡片写入中英例句和口诀，画布上都有了。',
  '画布上的三张卡都写入了例句，右侧便签含三时态口诀。',
]
it.each(rounds.flatMap((row) => claims.map((reply) => ({ ...row, reply }))))(
  '$scene 第 $round 轮只读后不得声称完成画布修改 $reply',
  async ({ prompt, reply }) => {
    const out = await run(prompt, reply, reply)
    expect(out.text).not.toMatch(/已完成|三张卡|口诀|右侧便签/u)
    expect(out.text).toContain('本轮未改变画布')
    expect(out.requests).toBeGreaterThanOrEqual(2)
    expect(out.requests).toBeLessThanOrEqual(3)
  },
)
it.each([
  '解释一下图中的关系',
  '只分析，不要改画布',
  '如何在画布上添加用户？',
  '请查找支付模块',
  '图上有哪些角色？',
  '解释一下预算，别在图上改出来',
  '预算不要在画布上直接修改',
])('只读查询不要求改图 %s', async (input) => {
  const reply = '查询已完成，当前没有匹配项。'
  expect(await run(input, reply)).toEqual({ requests: 2, text: reply })
})

it.each([
  '能否把预算调到 2000，并在图上改出来',
  '在图上改出来，可以吗？',
  '请分析并把预算调到 2000',
])('复合请求仍核验 %s', async (input) => {
  const out = await run(input, '预算现在是 2000。')
  expect(out.text).toContain('本轮未改变画布')
  expect(out.text).not.toContain('现在是')
})

it.each(['图上有几条连线？', '请分析画布里哪些卡片缺例句', '如何在图上改预算？'])(
  '只读计数或方法咨询保留答复 %s',
  async (input) => {
    const reply = '画布上共有 14 个元素。'
    expect(await run(input, reply)).toEqual({ requests: 2, text: reply })
  },
)
it.each([
  '请解释图上的关系，另外帮我把预算改出来',
  '能否把三条连线补上',
  '不要改图的标题，只把预算调到 2000',
])('混合请求需要核验 %s', async (input) => {
  const out = await run(input, '预算现在是 2000。', '正在查看画布。')
  expect(out.text).toContain('本轮未改变画布')
  expect(out.text).not.toContain('预算现在')
})

it.each([
  'V2回归01',
  'V2拓展12',
  'V2拓展15',
  'V2日常22',
  'V2日常25',
  'V2日常31',
  'V3新增05',
  'V3新增08',
])('%s 原始绘制命令只读后有一次补做机会', async (scene) => {
  const prompt = scenarios.find((s) => s.scene === scene)!.prompts[0]!
  const out = await run(prompt, '已完成。')
  expect(out.requests).toBe(3)
  expect(out.text).toContain('本轮未改变画布')
})

it.each(['正在核对，预算已被调整为 2000。', '正在查询，保险已经安排好了。'])(
  '复核：只读工具混排进度不能发布完成声明 %s',
  async (progress) => {
    const out = await run('在图上改预算', '请提供预算金额。', progress)
    expect(out.text).not.toContain(progress)
    expect(out.text).toContain('请提供预算金额')
  },
)
