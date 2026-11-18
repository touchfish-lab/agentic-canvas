/**
 * 属性基混沌测试 1：CanvasStore 事务流、级联删除与按轮次定向撤销（buildEpisodeRevertPlan）不变量验证。
 *
 * 自迭代机制：
 * - 每次运行先回放 fuzz-seeds.json 中全部历史反例种子（确保修过的极端序列永不回归）；
 * - 若随机探索撞出新反例，自动将最小化缩减后的 { suite, seed, path } 固化进 fuzz-seeds.json。
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { buildEpisodeRevertPlan } from '../../app/useCanvasUndo'
import type { ShapeKind } from '../../shared/element'
import type { AttributedTransaction, CanvasOperation } from '../../shared/transaction'
import { CanvasStoreError } from '../errors'
import { checkStructureInvariants } from '../invariants'
import { createCanvasStore } from '../store'

interface FuzzSeedEntry {
  readonly suite: string
  readonly seed: number
  readonly path?: string
}

const SEEDS_FILE = join(dirname(fileURLToPath(import.meta.url)), 'fuzz-seeds.json')
const SUITE_NAME = 'store-and-episode-revert'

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

type ChaosAction =
  | {
      readonly kind: 'create-node'
      readonly origin: 'user' | 'agent'
      readonly shapeKind: ShapeKind | 'text'
      readonly x: number
      readonly y: number
      readonly text: string
    }
  | {
      readonly kind: 'connect'
      readonly origin: 'user' | 'agent'
      readonly fromIdx: number
      readonly toIdx: number
      readonly allowInvalidSelf: boolean
    }
  | {
      readonly kind: 'update-node'
      readonly origin: 'user' | 'agent'
      readonly targetIdx: number
      readonly dx: number
      readonly dy: number
      readonly text: string
    }
  | {
      readonly kind: 'delete-any'
      readonly origin: 'user' | 'agent'
      readonly targetIdx: number
    }
  | {
      readonly kind: 'agent-batch-flow'
      readonly baseY: number
      readonly label: string
    }
  | {
      readonly kind: 'revert-episode'
      readonly episodeIdx: number
    }

const shapeKindArb = fc.constantFrom<ShapeKind | 'text'>(
  'rectangle',
  'circle',
  'diamond',
  'triangle',
  'hexagon',
  'star',
  'text',
)

const chaosActionArb: fc.Arbitrary<ChaosAction> = fc.oneof(
  fc.record({
    kind: fc.constant('create-node' as const),
    origin: fc.constantFrom('user' as const, 'agent' as const),
    shapeKind: shapeKindArb,
    x: fc.integer({ min: 0, max: 1400 }),
    y: fc.integer({ min: 0, max: 900 }),
    text: fc.string({ maxLength: 24 }),
  }),
  fc.record({
    kind: fc.constant('connect' as const),
    origin: fc.constantFrom('user' as const, 'agent' as const),
    fromIdx: fc.nat({ max: 30 }),
    toIdx: fc.nat({ max: 30 }),
    allowInvalidSelf: fc.boolean(),
  }),
  fc.record({
    kind: fc.constant('update-node' as const),
    origin: fc.constantFrom('user' as const, 'agent' as const),
    targetIdx: fc.nat({ max: 30 }),
    dx: fc.integer({ min: -80, max: 80 }),
    dy: fc.integer({ min: -80, max: 80 }),
    text: fc.string({ maxLength: 24 }),
  }),
  fc.record({
    kind: fc.constant('delete-any' as const),
    origin: fc.constantFrom('user' as const, 'agent' as const),
    targetIdx: fc.nat({ max: 30 }),
  }),
  fc.record({
    kind: fc.constant('agent-batch-flow' as const),
    baseY: fc.integer({ min: 40, max: 800 }),
    label: fc.string({ minLength: 1, maxLength: 16 }),
  }),
  fc.record({
    kind: fc.constant('revert-episode' as const),
    episodeIdx: fc.nat({ max: 30 }),
  }),
)

function executeChaosSequence(actions: readonly ChaosAction[]): void {
  const store = createCanvasStore()
  const appliedEpisodes: string[] = []
  let seq = 0

  for (const action of actions) {
    seq += 1
    const hlc = { physical: 1_700_000_000_000 + seq * 10, counter: seq }
    const episode = `ep-${seq}`
    const beforeDoc = store.getDocument()
    const liveElements = Object.values(beforeDoc.elements)
    const liveNodes = liveElements.filter((el) => el.type === 'shape' || el.type === 'text')

    if (action.kind === 'create-node') {
      const id = `el-n-${seq}`
      const tx: AttributedTransaction = {
        id: `tx-${seq}`,
        origin: action.origin,
        actorId: action.origin === 'agent' ? 'agent-main' : 'user-local',
        episode,
        hlc,
        operations: [
          {
            kind: 'create',
            element:
              action.shapeKind === 'text'
                ? {
                    id,
                    type: 'text',
                    position: { x: action.x, y: action.y },
                    size: { width: 160, height: 48 },
                    text: action.text,
                    style: { fontSize: 16 },
                  }
                : {
                    id,
                    type: 'shape',
                    shapeKind: action.shapeKind,
                    position: { x: action.x, y: action.y },
                    size: { width: 160, height: 72 },
                    text: action.text,
                    style: { fill: '#eef2ff', stroke: '#4f46e5' },
                  },
          },
        ],
      }
      store.applyTransaction(tx)
      appliedEpisodes.push(episode)
    } else if (action.kind === 'connect') {
      if (liveNodes.length >= 1) {
        const from = liveNodes[action.fromIdx % liveNodes.length]!
        const to = action.allowInvalidSelf
          ? liveNodes[action.toIdx % liveNodes.length]!
          : liveNodes[(action.fromIdx + 1 + (action.toIdx % liveNodes.length)) % liveNodes.length]!
        const tx: AttributedTransaction = {
          id: `tx-${seq}`,
          origin: action.origin,
          actorId: action.origin === 'agent' ? 'agent-main' : 'user-local',
          episode,
          hlc,
          operations: [
            {
              kind: 'create',
              element: {
                id: `el-c-${seq}`,
                type: 'connector',
                fromId: from.id,
                toId: to.id,
                position: { x: 0, y: 0 },
                size: { width: 1, height: 1 },
                style: { arrowEnd: true },
              },
            },
          ],
        }
        if (from.id === to.id) {
          // 自环连线必须被 Store 拒绝且保持原文档完全不变
          expect(() => store.applyTransaction(tx)).toThrow(CanvasStoreError)
          expect(store.getDocument()).toBe(beforeDoc)
        } else {
          store.applyTransaction(tx)
          appliedEpisodes.push(episode)
        }
      }
    } else if (action.kind === 'update-node') {
      if (liveNodes.length > 0) {
        const target = liveNodes[action.targetIdx % liveNodes.length]!
        const tx: AttributedTransaction = {
          id: `tx-${seq}`,
          origin: action.origin,
          actorId: action.origin === 'agent' ? 'agent-main' : 'user-local',
          episode,
          hlc,
          operations: [
            {
              kind: 'update',
              elementId: target.id,
              patch: {
                position: {
                  x: Math.max(0, target.position.x + action.dx),
                  y: Math.max(0, target.position.y + action.dy),
                },
                text: action.text,
              },
            },
          ],
        }
        store.applyTransaction(tx)
        appliedEpisodes.push(episode)
      }
    } else if (action.kind === 'delete-any') {
      if (liveElements.length > 0) {
        const target = liveElements[action.targetIdx % liveElements.length]!
        // 若删节点，同时显式级联删除关联连线以模拟真实工具/交互语义，或验证 Store 级联与保护
        const cascadeConnectors = liveElements.filter(
          (el) => el.type === 'connector' && (el.fromId === target.id || el.toId === target.id),
        )
        const ops: CanvasOperation[] = [
          ...cascadeConnectors.map((conn) => ({ kind: 'delete' as const, elementId: conn.id })),
          { kind: 'delete', elementId: target.id },
        ]
        store.applyTransaction({
          id: `tx-${seq}`,
          origin: action.origin,
          actorId: action.origin === 'agent' ? 'agent-main' : 'user-local',
          episode,
          hlc,
          operations: ops,
        })
        appliedEpisodes.push(episode)
      }
    } else if (action.kind === 'agent-batch-flow') {
      const n1 = `el-af1-${seq}`
      const n2 = `el-af2-${seq}`
      const c1 = `el-afc-${seq}`
      store.applyTransaction({
        id: `tx-${seq}`,
        origin: 'agent',
        actorId: 'agent-main',
        episode,
        hlc,
        operations: [
          {
            kind: 'create',
            element: {
              id: n1,
              type: 'shape',
              shapeKind: 'rectangle',
              position: { x: 120, y: action.baseY },
              size: { width: 160, height: 72 },
              text: `${action.label}-A`,
              style: {},
            },
          },
          {
            kind: 'create',
            element: {
              id: n2,
              type: 'shape',
              shapeKind: 'rectangle',
              position: { x: 380, y: action.baseY },
              size: { width: 160, height: 72 },
              text: `${action.label}-B`,
              style: {},
            },
          },
          {
            kind: 'create',
            element: {
              id: c1,
              type: 'connector',
              fromId: n1,
              toId: n2,
              position: { x: 0, y: 0 },
              size: { width: 1, height: 1 },
              style: { arrowEnd: true },
            },
          },
        ],
      })
      appliedEpisodes.push(episode)
    } else if (action.kind === 'revert-episode') {
      if (appliedEpisodes.length > 0) {
        const targetEp = appliedEpisodes[action.episodeIdx % appliedEpisodes.length]!
        const snap = store.getSnapshot()
        const plan = buildEpisodeRevertPlan(snap.transactions, snap.document, targetEp)
        if (plan.preview.canRevert && plan.operations.length > 0) {
          // 记录在此轮之后新建且从未被 targetEp 触碰过的独立节点，验证撤回不误伤
          const targetTxs = snap.transactions.filter((tx) => tx.episode === targetEp)
          const touchedByTarget = new Set<string>()
          for (const tx of targetTxs) {
            for (const op of tx.operations) {
              if (op.kind === 'create') {
                const createdId = (op.element as { id?: unknown }).id
                if (typeof createdId === 'string') touchedByTarget.add(createdId)
              } else {
                touchedByTarget.add(op.elementId)
              }
            }
          }
          const untouchedNodesBeforeRevert = Object.values(snap.document.elements).filter(
            (el) => el.type !== 'connector' && !touchedByTarget.has(el.id),
          )

          store.applyTransaction({
            id: `tx-rev-${seq}`,
            origin: 'user',
            actorId: 'user-local',
            episode: `revert-${seq}`,
            hlc,
            reverts: plan.targetTxIds,
            operations: plan.operations,
          })

          const afterDoc = store.getDocument()
          for (const untouched of untouchedNodesBeforeRevert) {
            expect(afterDoc.elements[untouched.id]).toEqual(untouched)
          }
        }
      }
    }

    // 核心硬不变量：任意步骤执行后，画布结构不变量必须 100% 成立
    expect(() => checkStructureInvariants(store.getDocument().elements)).not.toThrow()
  }
}

const chaosSequenceArb = fc.array(chaosActionArb, { minLength: 5, maxLength: 35 })

describe('属性基混沌测试：Store 事务流与按轮次撤销不变量', () => {
  it('优先回放 fuzz-seeds.json 中固化的全部历史反例种子', () => {
    const seeds = loadPersistedSeeds(SUITE_NAME)
    for (const item of seeds) {
      fc.assert(
        fc.property(chaosSequenceArb, (actions) => {
          executeChaosSequence(actions)
        }),
        { seed: item.seed, path: item.path, numRuns: 1 },
      )
    }
  })

  it('随机生成人机混合创建、连线、更新、级联删除与定向撤销序列，结构不变量恒成立', () => {
    const numRuns = Number(process.env.FUZZ_RUNS ?? 120)
    const prop = fc.property(chaosSequenceArb, (actions) => {
      executeChaosSequence(actions)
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
