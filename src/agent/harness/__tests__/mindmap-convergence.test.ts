import { expect, it } from 'vitest'
import { turnConvergence } from '../middleware'

const call = {
  callId: 'a',
  toolName: 'create_scene',
  input: { template: 'mindmap', branches: [{ label: 'a' }] },
}
const failure = {
  ok: false as const,
  callId: call.callId,
  toolName: call.toolName,
  code: 'invalid_params' as const,
  message: '分支超限',
}
const read = { callId: 'read', toolName: 'inspect_canvas', input: {} }
it.each([
  '/branches',
  '/branches/0/children',
  '/branches/0/children/1/children',
  '/branches/1/children/2',
])('超限 %s 在只读查询后仍停于第二次，允许更正', (path) => {
  const check = turnConvergence()
  const result = { ...failure, path }
  expect(check(call, result).stop).toBe(false)
  expect(check(read, { ...read, ok: true, affectedIds: [] }).stop).toBe(false)
  expect(check(call, result)).toMatchObject({ stop: true, result })
  const fixed = { ...call, input: { ...call.input, branches: [{ label: '甲' }, { label: '乙' }] } }
  expect(
    check(fixed, { ok: true, callId: 'a', toolName: call.toolName, affectedIds: [] }).stop,
  ).toBe(false)
})
it.each([
  '/branches/0/label',
  '/branches/0/children/1/detail',
  '/branches/title',
  '/branches/0/children/foo',
])('%s 不属于导图数量错误', (path) => {
  const check = turnConvergence()
  for (let i = 0; i < 2; i++) expect(check(call, { ...failure, path }).stop).toBe(false)
})
