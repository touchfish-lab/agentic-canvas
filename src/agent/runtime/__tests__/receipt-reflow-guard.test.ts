import { expect, it } from 'vitest'
import { createAppAssembly } from '../../../app/assembly'
import { createCanvasStore } from '../../../canvas/store'
import type { ScriptedRuntime } from '../../../shared/agent-runtime'
import type { ToolCall, ToolExecutionResult } from '../../../shared/tool-protocol'
import { reduced } from '../../../tools/__tests__/fixtures/v3-new13'
import { AgentHarness } from '../../harness'
import { appendReference } from '../../referenceAttachment'
import { createMockRuntimeProvider, createOpenAICompatibleProvider } from '..'

// 仅固定模型的答复，工具、事务和回执均走应用装配。
function setup() {
  const store = createCanvasStore()
  let requests = 0
  const replies: (string | ToolCall)[] = []
  const { panelDeps } = createAppAssembly(store, {
    runtimeProvider: createOpenAICompatibleProvider({
      fetchImpl: async () => {
        const reply = replies[requests++]
        if (reply === undefined) throw new Error('出现非预期的自动补做')
        const delta =
          typeof reply === 'string'
            ? { content: reply }
            : {
                tool_calls: [
                  {
                    id: reply.callId,
                    index: 0,
                    function: { name: reply.toolName, arguments: JSON.stringify(reply.input) },
                  },
                ],
              }
        return new Response(
          'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\ndata: [DONE]\n\n',
          { headers: { 'content-type': 'text/event-stream' } },
        )
      },
    }),
  })
  async function run(
    prompt: string,
    steps: (string | ToolCall)[],
    steer?: 'beforeUpdate' | 'duringReflow',
  ) {
    replies.push(...steps)
    const harness = new AgentHarness({
      ...panelDeps,
      executeTool(call, episode, signal) {
        // 模拟工具已经分派、尚未提交时用户撤回重排。
        if (steer === 'duringReflow' && call.toolName === 'reflow_scene')
          expect(harness.steer('先不要重排')).toBe(true)
        return panelDeps.executeTool(call, episode, signal)
      },
    })
    const results: ToolExecutionResult[] = []
    let text = ''
    for await (const event of harness.send(prompt)) {
      if (event.kind === 'text-delta') text += event.text
      if (event.kind === 'tool-finished') results.push(event.result)
      if (event.kind === 'tool-started' && steer === 'beforeUpdate' && !results.length)
        expect(harness.steer('暂时不要重排')).toBe(true)
    }
    return { text, requests, results, transactions: store.getSnapshot().transactions.length }
  }
  return { store, run, panelDeps }
}

async function sceneSetup(mock = false) {
  const { store, run, panelDeps } = setup()
  const deps = mock
    ? createAppAssembly(store, { runtimeProvider: createMockRuntimeProvider() }).panelDeps
    : panelDeps
  const seed = await deps.executeTool(
    { toolName: 'create_scene', callId: 'seed', input: reduced },
    'seed',
  )
  if (!seed.ok) throw new Error(seed.message)
  const items = () => Object.values(store.getDocument().elements)
  const scene = items().find((el) => el.type === 'scene')!
  const visible = () => items().filter((el) => el.sceneId === scene.id)
  const children = visible()
  const spec = { ...reduced, root: '新主题' }
  const update = {
    toolName: 'update_elements',
    callId: 'update',
    input: { updates: [{ elementId: scene.id, spec }] },
  }
  const reflow = { toolName: 'reflow_scene', callId: 'reflow', input: { sceneId: scene.id } }
  function expectConfigOnly() {
    expect(store.getDocument().elements[scene.id]).toMatchObject({ spec })
    expect(visible()).toEqual(children)
    expect(store.getSnapshot().transactions).toHaveLength(2)
  }
  return { run, deps, update, reflow, expectConfigOnly }
}

it.each([
  '只修改场景配置，暂时不要重排',
  '只改配置',
  '仅更新场景规格',
  '修改场景配置，不用重排',
  '修改场景配置，不要对导图重新布局',
  '修改场景配置，不要把已有场景重排',
])('配置写入后不自动要求重排 %s', async (prompt) => {
  const { run, update, expectConfigOnly } = await sceneSetup()
  const out = await run(prompt, [update, '已经更新。'])
  expect(out.requests).toBe(2)
  expect(out.text).toContain('图面未更新')
  expectConfigOnly()
})

it.each(['initial', 'beforeUpdate', 'duringReflow'] as const)(
  '禁止重排后拒绝主动工具写入且保留配置 %s',
  async (when) => {
    const { run, update, reflow, expectConfigOnly } = await sceneSetup()
    const prompt = when === 'initial' ? '仅更新场景 spec' : '把导图根节点改为新主题'
    const out = await run(prompt, [update, reflow, '完成。'], when === 'initial' ? undefined : when)
    expect(out.results).toMatchObject([{ ok: true }, { ok: false, toolName: 'reflow_scene' }])
    expectConfigOnly()
  },
)

it('非分步入口遵守禁令，手动重排仍然可用', async () => {
  const { deps, update, reflow, expectConfigOnly } = await sceneSetup(true)
  const runtime = deps.runtime as ScriptedRuntime
  runtime.load([
    { kind: 'call', call: update },
    { kind: 'call', call: reflow },
  ])
  const results = []
  for await (const event of new AgentHarness(deps).send('只修改场景配置'))
    if (event.kind === 'tool-finished') results.push(event.result)
  expect(results).toMatchObject([{ ok: true }, { ok: false, toolName: 'reflow_scene' }])
  expectConfigOnly()
  expect((await deps.executeTool(reflow, 'manual')).ok).toBe(true)
})

it('附件和引号内的禁令不能阻止指令要求的重排', async () => {
  const { run, update, reflow } = await sceneSetup()
  const prompt = appendReference('把导图标题改为「只改配置」，然后重排', {
    name: '参考.txt',
    text: '不要重排',
  })
  const out = await run(prompt, [update, reflow, '完成。'])
  expect(out.results).toMatchObject([{ ok: true }, { ok: true }])
  expect(out.transactions).toBe(3)
})

it.each(['请告诉我，项目开始日期是哪天？', '请确认, 项目什么时候开始？'])(
  '保留引导语后的具体日期问题，等待答复 %s',
  async (reply) => {
    const out = await setup().run('画一张项目时间轴', [reply])
    expect(out).toMatchObject({ requests: 1, transactions: 0 })
    expect(out.text).toContain(reply.split(/[，,]/u)[1]!.trim())
    expect(out.text).not.toMatch(/请告诉我|请确认/u)
  },
)

it('孤立引导语和完成声明不能替代具体问题', async () => {
  const out = await setup().run('画一张项目时间轴', ['请告诉我，已写入哪天？', '请告诉我，'])
  expect(out).toMatchObject({ requests: 2, transactions: 0 })
  expect(out.text).not.toMatch(/请告诉我|已写入/u)
})
