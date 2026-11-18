/**
 * 属性基混沌测试 2：多人协同 ElementLwwTracker 在网络乱序、重复投递与并发删改冲突下的强最终一致性。
 *
 * 验证目标：
 * 1. 同一组并发归因事务按任意排列组合（及重复投递）到达多个独立副本后，所有副本的元素字典深度相等；
 * 2. 并发「一端删除节点、另一端修改或连线向该节点」时，悬挂连线被安全过滤，每个副本时刻满足 checkStructureInvariants。
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { AttributedTransaction } from '../../shared/transaction'
import { ElementLwwTracker } from '../collab/lww'
import { LocalHlcClock } from '../interactions/userTransactions'
import { checkStructureInvariants } from '../invariants'
import { createCanvasStore } from '../store'

interface FuzzSeedEntry {
  readonly suite: string
  readonly seed: number
  readonly path?: string
}

const SEEDS_FILE = join(dirname(fileURLToPath(import.meta.url)), 'fuzz-seeds.json')
const SUITE_NAME = 'collab-lww-convergence'

function loadPersistedSeeds(suite: string): FuzzSeedEntry[] {
  if (!existsSync(SEEDS_FILE)) return []
  try {
    const raw = JSON.parse(readFileSync(SEEDS_FILE, 'utf8')) as unknown
    if (!Array.isArray(raw)) return []
    return raw.filter(
      (item): item is FuzzSeedEntry =>
        typeof item === 'object' &&
        item !== null &&
        (item as { suite?: unknown }).suite === suite &&
        typeof (item as { seed?: unknown }).seed === 'number',
    )
  } catch {
    return []
  }
}

function persistCounterexampleSeed(entry: FuzzSeedEntry): void {
  if (process.env.FUZZ_SKIP_SEED_WRITE === '1') return
  try {
    const all: FuzzSeedEntry[] = existsSync(SEEDS_FILE)
      ? (JSON.parse(readFileSync(SEEDS_FILE, 'utf8')) as FuzzSeedEntry[])
      : []
    const exists = all.some(
      (item) => item.suite === entry.suite && item.seed === entry.seed && item.path === entry.path,
    )
    if (!exists) {
      all.push(entry)
      writeFileSync(SEEDS_FILE, `${JSON.stringify(all, null, 2)}\n`, 'utf8')
    }
  } catch {
    // 只读环境忽略种子写入异常
  }
}

const NODE_POOL = ['n1', 'n2', 'n3', 'n4', 'n5'] as const
const ACTOR_POOL = ['peer-alice', 'peer-bob', 'agent-main'] as const

interface RawCollabSpec {
  readonly actor: (typeof ACTOR_POOL)[number]
  readonly physicalOffset: number
  readonly counter: number
  readonly opKind: 'upsert-node' | 'update-node' | 'delete-node' | 'connect-nodes'
  readonly nodeId: (typeof NODE_POOL)[number]
  readonly secondNodeId: (typeof NODE_POOL)[number]
  readonly x: number
  readonly y: number
  readonly text: string
}

const collabSpecArb: fc.Arbitrary<RawCollabSpec> = fc.record({
  actor: fc.constantFrom(...ACTOR_POOL),
  // 故意使用窄时间窗口产生大量物理时钟相同、需靠 counter 与 actorId 全序仲裁的并发冲突
  physicalOffset: fc.integer({ min: 0, max: 6 }),
  counter: fc.integer({ min: 0, max: 4 }),
  opKind: fc.constantFrom('upsert-node', 'update-node', 'delete-node', 'connect-nodes'),
  nodeId: fc.constantFrom(...NODE_POOL),
  secondNodeId: fc.constantFrom(...NODE_POOL),
  x: fc.integer({ min: 20, max: 900 }),
  y: fc.integer({ min: 20, max: 700 }),
  text: fc.string({ maxLength: 16 }),
})

function buildConcurrentTransactions(specs: readonly RawCollabSpec[]): AttributedTransaction[] {
  const basePhysical = 1_700_000_000_000
  const txs: AttributedTransaction[] = []
  const actorClocks = new Map<string, LocalHlcClock>()
  const nextForActor = (actor: string, physicalOffset: number) => {
    let clock = actorClocks.get(actor)
    if (clock === undefined) {
      clock = new LocalHlcClock()
      actorClocks.set(actor, clock)
    }
    // 同一 actor 内部满足真实 LocalHlcClock 单调递增；不同 actor 在窄时间窗内产生高频物理时钟碰撞以压力测试全序裁决
    return clock.next(basePhysical + physicalOffset)
  }

  // 种子初始基线事务：先确保基础节点池存在，随后并发执行增删改与连线冲突
  txs.push({
    id: 'tx-init-seed',
    origin: 'user',
    actorId: 'peer-init',
    episode: 'ep-init',
    hlc: { physical: basePhysical - 100, counter: 0 },
    operations: NODE_POOL.slice(0, 3).map((id, idx) => ({
      kind: 'create' as const,
      element: {
        id,
        type: 'shape' as const,
        shapeKind: 'rectangle' as const,
        position: { x: 100 + idx * 200, y: 120 },
        size: { width: 140, height: 70 },
        text: `初始-${id}`,
        style: { fill: '#ffffff', stroke: '#334155' },
      },
    })),
  })

  specs.forEach((spec, index) => {
    const txId = `tx-c-${index + 1}`
    const hlc = nextForActor(spec.actor, spec.physicalOffset + spec.counter)
    const origin = spec.actor === 'agent-main' ? ('agent' as const) : ('user' as const)

    if (spec.opKind === 'upsert-node') {
      txs.push({
        id: txId,
        origin,
        actorId: spec.actor,
        episode: `ep-${index + 1}`,
        hlc,
        operations: [
          {
            kind: 'create',
            element: {
              id: spec.nodeId,
              type: 'shape',
              shapeKind: 'rectangle',
              position: { x: spec.x, y: spec.y },
              size: { width: 150, height: 72 },
              text: spec.text || spec.nodeId,
              style: { fill: '#f8fafc', stroke: '#0f172a' },
            },
          },
        ],
      })
    } else if (spec.opKind === 'update-node') {
      txs.push({
        id: txId,
        origin,
        actorId: spec.actor,
        episode: `ep-${index + 1}`,
        hlc,
        operations: [
          {
            kind: 'update',
            elementId: spec.nodeId,
            patch: {
              position: { x: spec.x, y: spec.y },
              text: `改-${spec.text}`,
            },
          },
        ],
      })
    } else if (spec.opKind === 'delete-node') {
      txs.push({
        id: txId,
        origin,
        actorId: spec.actor,
        episode: `ep-${index + 1}`,
        hlc,
        operations: [{ kind: 'delete', elementId: spec.nodeId }],
      })
    } else if (spec.opKind === 'connect-nodes' && spec.nodeId !== spec.secondNodeId) {
      txs.push({
        id: txId,
        origin,
        actorId: spec.actor,
        episode: `ep-${index + 1}`,
        hlc,
        operations: [
          {
            kind: 'create',
            element: {
              id: `conn-${spec.nodeId}-${spec.secondNodeId}`,
              type: 'connector',
              fromId: spec.nodeId,
              toId: spec.secondNodeId,
              position: { x: 0, y: 0 },
              size: { width: 1, height: 1 },
              style: { arrowEnd: true },
            },
          },
        ],
      })
    }
  })

  return txs
}

function runReplicaWithOrder(
  initTx: AttributedTransaction,
  orderedTxs: readonly AttributedTransaction[],
) {
  const store = createCanvasStore()
  const tracker = new ElementLwwTracker()
  const clock = new LocalHlcClock()

  tracker.applyRemoteTransaction(store, initTx, clock)
  expect(() => checkStructureInvariants(store.getDocument().elements)).not.toThrow()

  for (const tx of orderedTxs) {
    tracker.applyRemoteTransaction(store, tx, clock)
    expect(() => checkStructureInvariants(store.getDocument().elements)).not.toThrow()
  }
  // 幂等重放首尾事务，验证网络重传零副作用
  if (orderedTxs.length > 0) {
    const replayOutcome = tracker.applyRemoteTransaction(store, orderedTxs[0]!, clock)
    expect(replayOutcome.applied).toBe(false)
  }

  return store.getDocument().elements
}

function verifyPermutationsConverge(
  specs: readonly RawCollabSpec[],
  permSeeds: readonly [number, number, number],
): void {
  const [initTx, ...concurrent] = buildConcurrentTransactions(specs)
  if (initTx === undefined) return

  const shuffleWith = (arr: readonly AttributedTransaction[], salt: number) => {
    const copy = [...arr]
    let state = salt >>> 0 || 1
    for (let i = copy.length - 1; i > 0; i -= 1) {
      state = (state * 1664525 + 1013904223) >>> 0
      const j = state % (i + 1)
      const tmp = copy[i]!
      copy[i] = copy[j]!
      copy[j] = tmp
    }
    return copy
  }

  const canonical = runReplicaWithOrder(initTx, concurrent)
  const reversed = runReplicaWithOrder(initTx, [...concurrent].reverse())
  const perm1 = runReplicaWithOrder(initTx, shuffleWith(concurrent, permSeeds[0]))
  const perm2 = runReplicaWithOrder(initTx, shuffleWith(concurrent, permSeeds[1]))
  const perm3 = runReplicaWithOrder(initTx, shuffleWith(concurrent, permSeeds[2]))

  expect(reversed).toEqual(canonical)
  expect(perm1).toEqual(canonical)
  expect(perm2).toEqual(canonical)
  expect(perm3).toEqual(canonical)
}

const collabSequenceArb = fc.array(collabSpecArb, { minLength: 4, maxLength: 22 })
const permSeedsArb = fc.tuple(fc.nat(), fc.nat(), fc.nat())

describe('属性基混沌测试：多人协同 LWW 乱序投递与并发删改收敛性', () => {
  it('优先回放 fuzz-seeds.json 中固化的协同反例种子', () => {
    const seeds = loadPersistedSeeds(SUITE_NAME)
    for (const item of seeds) {
      fc.assert(
        fc.property(collabSequenceArb, permSeedsArb, (specs, permSeeds) => {
          verifyPermutationsConverge(specs, permSeeds)
        }),
        { seed: item.seed, path: item.path, numRuns: 1 },
      )
    }
  })

  it('并发增删改与连线冲突在任意网络乱序及重复重传下 100% 收敛且结构合法', () => {
    const numRuns = Number(process.env.FUZZ_RUNS ?? 120)
    const prop = fc.property(collabSequenceArb, permSeedsArb, (specs, permSeeds) => {
      verifyPermutationsConverge(specs, permSeeds)
    })
    const result = fc.check(prop, { numRuns })
    if (result.failed) {
      if (result.seed !== undefined) {
        persistCounterexampleSeed({
          suite: SUITE_NAME,
          seed: result.seed,
          path: result.counterexamplePath ?? undefined,
        })
      }
      throw new Error(fc.defaultReportMessage(result))
    }
  })
})
