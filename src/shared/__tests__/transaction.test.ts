import { describe, expect, it } from 'vitest'
import {
  type AttributedTransaction,
  compareHlc,
  compareTransactionOrder,
  createHlc,
  nextHlcLocal,
  nextHlcRemote,
  validateTransactionAttribution,
} from '../transaction'

describe('归因事务字段校验 (任务 2.2, D9)', () => {
  it('合法的归因事务通过校验', () => {
    const valid: AttributedTransaction = {
      id: 'tx-ok-1',
      origin: 'user',
      actorId: 'usr-1',
      episode: 'ep-1',
      hlc: createHlc(1759800000000, 0),
      operations: [{ kind: 'delete', elementId: 'elem-1' }],
    }
    const check = validateTransactionAttribution(valid)
    expect(check.ok).toBe(true)
  })

  it('缺失必填字段给出明确的 error 描述', () => {
    expect(validateTransactionAttribution(null).ok).toBe(false)
    expect(validateTransactionAttribution({}).ok).toBe(false)
    expect(validateTransactionAttribution({ id: '1', origin: 'user', actorId: 'u' }).ok).toBe(false)
  })

  it('可选字段 reverts 缺失合法, 出现时必须是非空字符串数组', () => {
    const base = {
      id: 'tx-reverts',
      origin: 'user' as const,
      actorId: 'usr-1',
      episode: 'ep-1',
      hlc: createHlc(1759800000000, 0),
      operations: [{ kind: 'delete' as const, elementId: 'elem-1' }],
    }

    // 缺失合法
    expect(validateTransactionAttribution(base).ok).toBe(true)
    // 合法数组
    expect(validateTransactionAttribution({ ...base, reverts: ['tx-1', 'tx-2'] }).ok).toBe(true)
    // 非数组:会被 history 误判为「已撤销」而静默丢弃合法事务,必须拒绝
    expect(validateTransactionAttribution({ ...base, reverts: 'tx-1' }).ok).toBe(false)
    expect(validateTransactionAttribution({ ...base, reverts: null }).ok).toBe(false)
    // 数组元素必须是字符串
    expect(validateTransactionAttribution({ ...base, reverts: [1] }).ok).toBe(false)
    expect(validateTransactionAttribution({ ...base, reverts: [''] }).ok).toBe(false)
  })
})

describe('HLC 混合逻辑时钟算法 (D14)', () => {
  it('本地事件推进: 当本地物理时钟推进时, counter 重置为 0', () => {
    const hlc0 = createHlc(1000, 5)
    // 物理时钟从 1000 推进到 2000
    const hlc1 = nextHlcLocal(hlc0, 2000)
    expect(hlc1.physical).toBe(2000)
    expect(hlc1.counter).toBe(0)
  })

  it('本地事件推进: 当本地物理时钟滞后或停滞时, counter 自增', () => {
    const hlc0 = createHlc(2000, 2)
    // 物理时钟仍为 2000 或倒退
    const hlc1 = nextHlcLocal(hlc0, 2000)
    expect(hlc1.physical).toBe(2000)
    expect(hlc1.counter).toBe(3)

    const hlc2 = nextHlcLocal(hlc1, 1999) // 时钟倒退情况
    expect(hlc2.physical).toBe(2000)
    expect(hlc2.counter).toBe(4)
  })

  it('接收远端事务: 远端物理时钟领先时, 本地时钟推进并协调 counter', () => {
    const localHlc = createHlc(1000, 2)
    const remoteHlc = createHlc(1500, 5)

    const updated = nextHlcRemote(localHlc, remoteHlc, 1200)
    expect(updated.physical).toBe(1500)
    expect(updated.counter).toBe(6) // remote.counter + 1
    expect(compareHlc(updated, localHlc)).toBeGreaterThan(0)
    expect(compareHlc(updated, remoteHlc)).toBeGreaterThan(0)
  })

  it('接收远端事务: 本地物理时钟落后且远端物理时钟较小时, 严格保持单调递增不回退', () => {
    const localHlc = createHlc(1000, 5)
    const remoteHlc = createHlc(850, 2)
    const localPhysicalClock = 900 // 物理时钟落后于已推进的时钟

    const updated = nextHlcRemote(localHlc, remoteHlc, localPhysicalClock)
    expect(updated.physical).toBe(1000)
    expect(updated.counter).toBe(6) // last.counter + 1
    expect(compareHlc(updated, localHlc)).toBeGreaterThan(0)
    expect(compareHlc(updated, remoteHlc)).toBeGreaterThan(0)
  })

  it('接收远端事务: 两端物理时钟相同且本地物理时钟滞后时, 取最大 counter 并递增', () => {
    const localHlc = createHlc(1000, 5)
    const remoteHlc = createHlc(1000, 8)
    const localPhysicalClock = 900

    const updated = nextHlcRemote(localHlc, remoteHlc, localPhysicalClock)
    expect(updated.physical).toBe(1000)
    expect(updated.counter).toBe(9) // Math.max(5, 8) + 1
    expect(compareHlc(updated, localHlc)).toBeGreaterThan(0)
    expect(compareHlc(updated, remoteHlc)).toBeGreaterThan(0)
  })

  it('接收远端事务: 当本地物理时钟超越两端时, physical 推进到最新且 counter 归零', () => {
    const localHlc = createHlc(1000, 5)
    const remoteHlc = createHlc(850, 2)
    const localPhysicalClock = 1500

    const updated = nextHlcRemote(localHlc, remoteHlc, localPhysicalClock)
    expect(updated.physical).toBe(1500)
    expect(updated.counter).toBe(0)
    expect(compareHlc(updated, localHlc)).toBeGreaterThan(0)
    expect(compareHlc(updated, remoteHlc)).toBeGreaterThan(0)
  })

  it('比较 HLC 大小: 物理时间优先, 物理时间相同时计数器优先', () => {
    const h1 = createHlc(100, 5)
    const h2 = createHlc(200, 1)
    expect(compareHlc(h1, h2)).toBeLessThan(0)
    expect(compareHlc(h2, h1)).toBeGreaterThan(0)

    const h3 = createHlc(100, 6)
    expect(compareHlc(h1, h3)).toBeLessThan(0)
    expect(compareHlc(h3, h1)).toBeGreaterThan(0)

    const h4 = createHlc(100, 5)
    expect(compareHlc(h1, h4)).toBe(0)
  })
})

describe('并发冲突全序比较 (HLC, actorId) (D14, D15)', () => {
  it('HLC 不同时严格以 HLC 决定胜负', () => {
    const txA = { hlc: createHlc(200, 0), actorId: 'actor-z' }
    const txB = { hlc: createHlc(100, 9), actorId: 'actor-a' }
    expect(compareTransactionOrder(txA, txB)).toBeGreaterThan(0)
  })

  it('HLC 完全相同时按 actorId 字典序决定先后, 保证全端最终一致 (LWW)', () => {
    const txA = { hlc: createHlc(100, 0), actorId: 'alice' }
    const txB = { hlc: createHlc(100, 0), actorId: 'bob' }
    expect(compareTransactionOrder(txA, txB)).toBeLessThan(0)
    expect(compareTransactionOrder(txB, txA)).toBeGreaterThan(0)
  })
})
