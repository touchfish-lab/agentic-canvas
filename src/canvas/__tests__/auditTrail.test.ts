/**
 * 人机协同审计日志推导引擎单元测试。
 * 覆盖人工增删改、Agent 与远程协作者归因、字段级前后对比、已删除元素原名称保留、
 * 轮次撤销状态标记以及时间窗口内的连续移动合并。
 */

import { describe, expect, it } from 'vitest'
import type { CanvasElement, ShapeElement } from '../../shared/element'
import { createHlc, type AttributedTransaction } from '../../shared/transaction'
import { deriveAuditTrail } from '../auditTrail'
import { LOCAL_USER_ACTOR_ID } from '../interactions/userTransactions'

function makeShape(id: string, text: string, x = 100, y = 120): ShapeElement {
  return {
    id,
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x, y },
    size: { width: 160, height: 64 },
    text,
    style: {
      fill: '#ffffff',
      stroke: '#334155',
      strokeWidth: 1.5,
      color: '#0f172a',
      fontSize: 14,
    },
  }
}

function makeTx(
  partial: Partial<AttributedTransaction> &
    Pick<AttributedTransaction, 'id' | 'episode' | 'origin' | 'actorId' | 'operations'>,
): AttributedTransaction {
  return {
    hlc: createHlc(1_700_000_000_000, 0),
    ...partial,
  }
}

describe('deriveAuditTrail', () => {
  it('推导人工新增、字段更新与删除后的可读元素名称', () => {
    const initialShape = makeShape('node-1', '需求梳理', 100, 120)
    const transactions: AttributedTransaction[] = [
      makeTx({
        id: 'tx-create',
        episode: 'ep-u-1',
        origin: 'user',
        actorId: LOCAL_USER_ACTOR_ID,
        hlc: createHlc(1000, 0),
        operations: [{ kind: 'create', element: initialShape }],
      }),
      makeTx({
        id: 'tx-update',
        episode: 'ep-u-2',
        origin: 'user',
        actorId: LOCAL_USER_ACTOR_ID,
        hlc: createHlc(2500, 0),
        operations: [
          {
            kind: 'update',
            elementId: 'node-1',
            patch: {
              text: '系统架构',
              style: { fill: '#eef6ff' },
            },
          },
        ],
      }),
      makeTx({
        id: 'tx-delete',
        episode: 'ep-u-3',
        origin: 'user',
        actorId: LOCAL_USER_ACTOR_ID,
        hlc: createHlc(4000, 0),
        operations: [{ kind: 'delete', elementId: 'node-1' }],
      }),
    ]

    const result = deriveAuditTrail({
      transactions,
      currentElements: {},
      localUserName: '产品经理',
    })

    expect(result.counts).toEqual({ total: 3, user: 3, agent: 0, remote: 0 })
    // 按时间倒序排列：最新删除记录位于首位
    const deleteEntry = result.entries[0]!
    expect(deleteEntry.category).toBe('delete')
    expect(deleteEntry.actorDisplay).toBe('产品经理')
    expect(deleteEntry.operations[0]?.elementTitle).toBe('矩形「系统架构」')
    expect(deleteEntry.operations[0]?.fields[0]).toEqual({
      field: 'removed',
      label: '状态',
      before: '矩形「系统架构」',
      after: '已从画布删除',
    })

    const updateEntry = result.entries[1]!
    expect(updateEntry.category).toBe('update')
    expect(updateEntry.operations[0]?.fields).toEqual(
      expect.arrayContaining([
        { field: 'text', label: '文本', before: '需求梳理', after: '系统架构' },
        {
          field: 'style.fill',
          label: '填充色',
          before: '#ffffff',
          after: '#eef6ff',
          isColor: true,
        },
      ]),
    )
  })

  it('准确区分 AI Agent 与远程协作者并附加指令与模型名称', () => {
    const agentShape = makeShape('node-a', 'AI 生成服务')
    const remoteShape = makeShape('node-r', '远程补充节点', 360, 120)
    const currentElements: Record<string, CanvasElement> = {
      'node-a': agentShape,
      'node-r': remoteShape,
    }

    const result = deriveAuditTrail({
      transactions: [
        makeTx({
          id: 'tx-agent',
          episode: 'ep-agent-1',
          origin: 'agent',
          actorId: 'agent-main',
          hlc: createHlc(1000, 0),
          operations: [{ kind: 'create', element: agentShape }],
        }),
        makeTx({
          id: 'tx-remote',
          episode: 'ep-remote-1',
          origin: 'user',
          actorId: 'peer-lin-01',
          hlc: createHlc(2200, 0),
          operations: [{ kind: 'create', element: remoteShape }],
        }),
      ],
      currentElements,
      localActorIds: 'peer-self',
      episodePrompts: { 'ep-agent-1': '生成服务节点' },
      episodeModels: { 'ep-agent-1': 'gpt-4.1' },
      peerNames: { 'peer-lin-01': '林工' },
    })

    expect(result.counts).toEqual({ total: 2, user: 0, agent: 1, remote: 1 })
    const remoteEntry = result.entries[0]!
    expect(remoteEntry.actorKind).toBe('remote')
    expect(remoteEntry.actorDisplay).toBe('林工')

    const agentEntry = result.entries[1]!
    expect(agentEntry.actorKind).toBe('agent')
    expect(agentEntry.actorDisplay).toBe('AI Agent')
    expect(agentEntry.promptText).toBe('生成服务节点')
    expect(agentEntry.modelName).toBe('gpt-4.1')
  })

  it('通过 reverts 字段标识已被撤销的事务与指令轮次', () => {
    const shape = makeShape('node-1', '临时草案')
    const result = deriveAuditTrail({
      transactions: [
        makeTx({
          id: 'tx-a1',
          episode: 'ep-agent-drop',
          origin: 'agent',
          actorId: 'agent-main',
          hlc: createHlc(1000, 0),
          operations: [{ kind: 'create', element: shape }],
        }),
        makeTx({
          id: 'tx-rev',
          episode: 'ep-revert',
          origin: 'user',
          actorId: LOCAL_USER_ACTOR_ID,
          hlc: createHlc(2000, 0),
          reverts: ['tx-a1'],
          operations: [{ kind: 'delete', elementId: 'node-1' }],
        }),
      ],
      currentElements: {},
    })

    expect(result.revertedEpisodes.has('ep-agent-drop')).toBe(true)
    const revertEntry = result.entries[0]!
    expect(revertEntry.isRevertAction).toBe(true)
    const originEntry = result.entries[1]!
    expect(originEntry.reverted).toBe(true)
  })

  it('在 800ms 窗口内折叠连续纯位置拖拽事务，超出窗口保持独立记录', () => {
    const base = makeShape('node-drag', '拖拽目标', 100, 100)
    const result = deriveAuditTrail({
      transactions: [
        makeTx({
          id: 'tx-create',
          episode: 'ep-create',
          origin: 'user',
          actorId: LOCAL_USER_ACTOR_ID,
          hlc: createHlc(100, 0),
          operations: [{ kind: 'create', element: base }],
        }),
        makeTx({
          id: 'tx-move-1',
          episode: 'ep-m1',
          origin: 'user',
          actorId: LOCAL_USER_ACTOR_ID,
          hlc: createHlc(1500, 0),
          operations: [
            { kind: 'update', elementId: 'node-drag', patch: { position: { x: 140, y: 120 } } },
          ],
        }),
        makeTx({
          id: 'tx-move-2',
          episode: 'ep-m2',
          origin: 'user',
          actorId: LOCAL_USER_ACTOR_ID,
          hlc: createHlc(1900, 0),
          operations: [
            { kind: 'update', elementId: 'node-drag', patch: { position: { x: 220, y: 180 } } },
          ],
        }),
        makeTx({
          id: 'tx-move-3',
          episode: 'ep-m3',
          origin: 'user',
          actorId: LOCAL_USER_ACTOR_ID,
          hlc: createHlc(4000, 0),
          operations: [
            { kind: 'update', elementId: 'node-drag', patch: { position: { x: 300, y: 240 } } },
          ],
        }),
      ],
      currentElements: { 'node-drag': { ...base, position: { x: 300, y: 240 } } },
    })

    // 4 条事务应折叠为 3 条展示记录（tx-create, tx-move-1+2, tx-move-3）
    expect(result.entries).toHaveLength(3)
    const foldedEntry = result.entries[1]!
    expect(foldedEntry.transactionIds).toEqual(['tx-move-1', 'tx-move-2'])
    expect(foldedEntry.operations[0]?.fields).toEqual([
      { field: 'position', label: '位置', before: '(100, 100)', after: '(220, 180)' },
    ])
  })
})
