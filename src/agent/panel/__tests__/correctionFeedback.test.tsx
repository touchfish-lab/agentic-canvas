import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { createAppAssembly } from '../../../app/assembly'
import { createCanvasStore } from '../../../canvas/store'
import type { ToolCall } from '../../../shared/tool-protocol'
import { AgentSession } from '../../session/session'
import { EpisodeExecutionGroup } from '../ExecutionLog'
import { deriveSessionView, findLatestLiveFailure, summarizeEpisodeRecords } from '../sessionView'

afterEach(cleanup)

const card = {
  kind: 'shape',
  text: '备料',
  position: { x: 0, y: 0 },
  size: { width: 120, height: 60 },
}

function setup(canvasId: string) {
  const { panelDeps } = createAppAssembly(createCanvasStore())
  const session = new AgentSession(canvasId)
  const episode = 'recipe'
  let step = 0
  async function run(toolName: string, input: ToolCall['input'], turnId = 'turn-1') {
    step++
    const call = { callId: `step-${step}`, toolName, input }
    session.append({ kind: 'tool-call', turnId, episode, call, step })
    const result = await panelDeps.executeTool(call, episode)
    session.append({ kind: 'tool-result', turnId, call, result, step })
    return result
  }
  const records = () => deriveSessionView(session.events()).records
  return { session, episode, panelDeps, run, records }
}

it('补齐 tempId 后摘要显示已自动修正，刷新后保持一致', async () => {
  const canvasId = 'correct-missing-temp-id'
  const { session, episode, panelDeps, run, records } = setup(canvasId)
  const first = await run('create_elements', { elements: [card] })
  expect(first).toMatchObject({ ok: false, code: 'invalid_params' })
  expect(findLatestLiveFailure(records(), { episode })).toBeNull()
  expect(summarizeEpisodeRecords(records()).hasFailure).toBe(true)
  const second = await run('create_elements', { elements: [{ ...card, tempId: 'tmp-a' }] })
  expect(second.ok).toBe(true)
  expect(findLatestLiveFailure(records(), { episode })).toBeNull()
  expect(summarizeEpisodeRecords(records()).hasFailure).toBe(false)
  session.append({ kind: 'turn', turnId: 'turn-1', status: 'finished' })
  session.flush()
  const restored = deriveSessionView(new AgentSession(canvasId).events()).records
  expect(summarizeEpisodeRecords(restored)).toEqual(summarizeEpisodeRecords(records()))
  render(
    <EpisodeExecutionGroup
      records={restored}
      episode={episode}
      onHighlight={panelDeps.onHighlight}
    />,
  )
  expect(screen.getByTestId('exec-episode-summary')).toHaveTextContent('已自动修正')
  expect(screen.queryByText(/含失败|invalid_params/)).toBeNull()
})

it('不同目标或轮次的成功保留失败，只有同轮修正相同更新目标才清除', async () => {
  const { run, records } = setup('correct-update-target')
  const created = await run('create_elements', {
    elements: [
      { ...card, tempId: 'tmp-a' },
      { ...card, tempId: 'tmp-b', text: '炖煮', position: { x: 200, y: 0 } },
    ],
  })
  if (!created.ok) throw new Error(created.message)
  const [a, b] = created.affectedIds
  const invalid = await run('update_elements', { updates: [{ elementId: a, text: 42 }] })
  expect(invalid).toMatchObject({ ok: false, code: 'invalid_params' })
  const fix = async (elementId: string, turnId: string) => {
    const result = await run('update_elements', { updates: [{ elementId, text: '配料' }] }, turnId)
    expect(result.ok).toBe(true)
  }
  await fix(b!, 'turn-1')
  expect(summarizeEpisodeRecords(records()).hasFailure).toBe(true)
  await fix(a!, 'turn-2')
  expect(summarizeEpisodeRecords(records()).hasFailure).toBe(true)
  await fix(a!, 'turn-1')
  expect(summarizeEpisodeRecords(records()).hasFailure).toBe(false)
})

it('端点相同但标签不同的连线单独统计，修正锚点后消除对应错误', async () => {
  const { run, records } = setup('correct-connector')
  const created = await run('create_elements', {
    elements: [
      { ...card, tempId: 'tmp-a' },
      { ...card, tempId: 'tmp-b', text: '炖煮', position: { x: 200, y: 0 } },
    ],
  })
  if (!created.ok) throw new Error(created.message)
  const [fromId, toId] = created.affectedIds
  const edge = { fromId, toId, text: '主流程' }
  const invalid = await run('connect_elements', {
    connections: [{ ...edge, fromAnchor: 'invalid' }],
  })
  expect(invalid).toMatchObject({ ok: false, code: 'invalid_params' })
  const other = await run('connect_elements', { connections: [{ ...edge, text: '替代方案' }] })
  expect(other.ok).toBe(true)
  expect(summarizeEpisodeRecords(records()).hasFailure).toBe(true)
  expect((await run('connect_elements', { connections: [edge] })).ok).toBe(true)
  expect(summarizeEpisodeRecords(records()).hasFailure).toBe(false)
})
