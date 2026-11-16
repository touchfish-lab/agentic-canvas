/**
 * 用户创建入口的事务构造(任务 6.3, M1-F)
 *
 * 规范依据: openspec/changes/m1-vertical-slice/specs/canvas-rendering/spec.md(用户创建元素入口)
 * 职责归属: 成员 A (画布引擎与协同通道)
 *
 * 约束: 用户手动新增与 Agent 的 create_elements 各自独立,
 * 但都走 store.applyTransaction 唯一写入路径, origin 固定为 'user'。
 */

import type {
  AnchorPosition,
  CanvasElement,
  ConnectorElement,
  Point,
  ShapeElement,
  ShapeKind,
  TextElement,
} from '../../shared/element'
import { computeConnectorEndpoints } from '../../shared/geometry'
import { createId } from '../../shared/id'
import {
  type AttributedTransaction,
  type HlcTimestamp,
  createHlc,
  nextHlcLocal,
  nextHlcRemote,
} from '../../shared/transaction'

/** 单机模式下的本地用户 actorId(协同接入后可传入会话用户 ID) */
export const LOCAL_USER_ACTOR_ID = 'user-local'

/** 用户默认文本元素尺寸 */
export const DEFAULT_TEXT_SIZE = { width: 200, height: 60 }

/** 用户默认图形元素尺寸 */
export const DEFAULT_SHAPE_SIZE = { width: 140, height: 80 }

/**
 * 本地 HLC 时钟: 同一毫秒内的多次事务以 counter 递增,
 * 收到远端事务时按 nextHlcRemote 推进, 保证全序因果单调递增
 */
export class LocalHlcClock {
  private last: HlcTimestamp = createHlc(0, 0)

  next(nowMs?: number): HlcTimestamp {
    this.last = nextHlcLocal(this.last, nowMs)
    return this.last
  }

  receive(remote: HlcTimestamp, nowMs?: number): HlcTimestamp {
    this.last = nextHlcRemote(this.last, remote, nowMs)
    return this.last
  }

  current(): HlcTimestamp {
    return this.last
  }
}

/** 模块级共享时钟: 同一页面会话内用户事务全序递增 */
export const localUserHlcClock = new LocalHlcClock()

function generateId(): string {
  return createId('id')
}

/** 构造文本元素(默认字号与颜色由渲染层主题承担) */
export function buildTextElement(position: Point, text: string): TextElement {
  return {
    id: `el-${generateId()}`,
    type: 'text',
    position,
    size: { ...DEFAULT_TEXT_SIZE },
    text,
    style: {},
  }
}

/** 构造图形元素 */
export function buildShapeElement(position: Point, shapeKind: ShapeKind, text = ''): ShapeElement {
  return {
    id: `el-${generateId()}`,
    type: 'shape',
    shapeKind,
    position,
    size: { ...DEFAULT_SHAPE_SIZE },
    text,
    style: {},
  }
}

/** 构造一条用户连接已有元素的 connector;锚点显式保存,端点随元素移动。 */
export function buildConnectorElement(
  from: CanvasElement,
  to: CanvasElement,
  fromAnchor: AnchorPosition,
  toAnchor: AnchorPosition,
  text = '',
): ConnectorElement {
  const endpoints = computeConnectorEndpoints(from, to, fromAnchor, toAnchor)
  const x = Math.min(endpoints.from.x, endpoints.to.x)
  const y = Math.min(endpoints.from.y, endpoints.to.y)
  return {
    id: `el-${generateId()}`,
    type: 'connector',
    fromId: from.id,
    toId: to.id,
    fromAnchor,
    toAnchor,
    position: { x, y },
    size: {
      width: Math.abs(endpoints.to.x - endpoints.from.x),
      height: Math.abs(endpoints.to.y - endpoints.from.y),
    },
    text,
    style: { arrowEnd: true },
  }
}

/**
 * 构造一条用户创建事务(一次入口操作 = 一条原子事务 = 一个 episode)
 *
 * @param elements 本次创建的元素批次
 * @param episode 关联的 episode ID, 缺省每次操作独立生成
 */
export function buildUserCreateTransaction(
  elements: readonly CanvasElement[],
  episode: string = `ep-user-${generateId()}`,
  actorId: string = LOCAL_USER_ACTOR_ID,
): AttributedTransaction {
  return {
    id: `txn-${generateId()}`,
    origin: 'user',
    actorId,
    episode,
    hlc: localUserHlcClock.next(),
    operations: elements.map((element) => ({ kind: 'create' as const, element })),
  }
}

/** 构造一条用户更新事务;patch 由交互层提供,store 负责最终不变量校验。 */
export function buildUserUpdateTransaction(
  updates: readonly {
    readonly elementId: string
    readonly patch: Record<string, unknown>
  }[],
  episode: string = `ep-user-${generateId()}`,
  actorId: string = LOCAL_USER_ACTOR_ID,
): AttributedTransaction {
  return {
    id: `txn-${generateId()}`,
    origin: 'user',
    actorId,
    episode,
    hlc: localUserHlcClock.next(),
    operations: updates.map((update) => ({
      kind: 'update' as const,
      elementId: update.elementId,
      patch: update.patch,
    })),
  }
}

/** 构造一条用户删除事务;store 会级联删除相关连线。 */
export function buildUserDeleteTransaction(
  elementIds: readonly string[],
  episode: string = `ep-user-${generateId()}`,
  actorId: string = LOCAL_USER_ACTOR_ID,
): AttributedTransaction {
  return {
    id: `txn-${generateId()}`,
    origin: 'user',
    actorId,
    episode,
    hlc: localUserHlcClock.next(),
    operations: elementIds.map((elementId) => ({ kind: 'delete' as const, elementId })),
  }
}
