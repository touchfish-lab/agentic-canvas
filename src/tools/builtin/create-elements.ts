/**
 * 内置工具 create_elements(任务 2.1~2.3,m1 spec「内置工具 create_elements」)。
 *
 * 批量创建文本/图形/连线元素:结构校验由 registry 完成(design M1-C ①),
 * 本 handler 承担语义校验(②)、真实 ID 分配与 tempId 绑定(③)、
 * 构造单条归因事务(origin 'agent',④)与写 store(⑤);dry-run 共享校验与预分配,
 * 但不 bind、不 apply,产出 PlannedChanges(计划中的预分配 ID 仅用于展示,
 * 后续真实执行会重新分配,两者不保证一致)。
 *
 * 元素负载为宽形状占位(id/type/position/size/text/style/fromId/toId),
 * 字段收窄以 A 线数据模型定案为准;HLC 使用 shared/transaction 的标准实现。
 */

import type {
  DryRunResult,
  ToolCall,
  ToolDefinition,
  ToolExecutionFailure,
  ToolExecutionResult,
} from '../protocol'
import { isTempId } from '../temp-id'
import type { BuiltinToolHandler, ToolExecutionContext } from '../registry'
import type { AttributedTransaction, CanvasOperation } from '../transaction'
import type { SchemaIssue } from '../validate'
import { requireFiniteNumber, requireNonBlankText, requirePositiveNumber } from '../validate'
import { createHlc } from '../../shared/transaction'

/** 元素种类(m1 spec: text | shape | connector)。 */
type ElementKind = 'text' | 'shape' | 'connector'

/** 语义校验通过后的元素草稿:负载字段已提炼为强类型。 */
interface ElementDraft {
  readonly kind: ElementKind
  readonly tempId: string
  readonly position: { readonly x: number; readonly y: number }
  readonly size: { readonly width: number; readonly height: number }
  readonly text?: string
  readonly style?: Readonly<Record<string, unknown>>
  /** 仅 connector:引用同批 tempId,执行阶段解析为真实 ID */
  readonly fromTempId?: string
  readonly toTempId?: string
}

/** create_elements 工具定义:入参 schema 即结构校验依据(registry 消费)。 */
export const createElementsTool: ToolDefinition = {
  name: 'create_elements',
  description:
    '批量创建画布元素(文本、图形、连线)。每个元素以 tempId(必须 tmp- 前缀、批内唯一)' +
    '作为调用内临时引用,由执行层分配真实 ID;连线用 fromTempId/toTempId 引用同批创建的' +
    '非连线元素。全部元素构成一条事务写入,任一元素校验失败则整批拒绝。',
  inputSchema: {
    type: 'object',
    properties: {
      elements: {
        type: 'array',
        description: '待创建元素清单,不能为空',
        items: {
          type: 'object',
          properties: {
            kind: {
              type: 'string',
              enum: ['text', 'shape', 'connector'],
              description: '元素种类:文本 / 图形 / 连线',
            },
            tempId: {
              type: 'string',
              description: "调用内临时引用,必须以 'tmp-' 开头且批内唯一",
            },
            position: {
              type: 'object',
              description: '画布坐标(仅 text/shape 必填;connector 端点由几何派生,无需提供)',
              properties: {
                x: { type: 'number', description: '横坐标' },
                y: { type: 'number', description: '纵坐标' },
              },
              required: ['x', 'y'],
              additionalProperties: false,
            },
            size: {
              type: 'object',
              description: '元素尺寸,宽高必须大于 0(仅 text/shape 必填)',
              properties: {
                width: { type: 'number', description: '宽度(> 0)' },
                height: { type: 'number', description: '高度(> 0)' },
              },
              required: ['width', 'height'],
              additionalProperties: false,
            },
            text: {
              type: 'string',
              description: '文本/图形元素的展示文本(text/shape 必填,trim 后非空)',
            },
            fromTempId: {
              type: 'string',
              description: '连线起点:引用同批元素的 tempId(仅 connector)',
            },
            toTempId: {
              type: 'string',
              description: '连线终点:引用同批元素的 tempId(仅 connector)',
            },
            style: {
              type: 'object',
              description: '可选样式键值(任意样式键均放行)',
            },
          },
          required: ['kind', 'tempId'],
          additionalProperties: false,
        },
      },
    },
    required: ['elements'],
    additionalProperties: false,
  },
}

/** 语义校验失败 → invalid_params 失败结果(附 JSON Pointer,面向模型自纠)。 */
function invalidParams(call: ToolCall, issue: SchemaIssue): ToolExecutionFailure {
  return {
    ok: false,
    toolName: createElementsTool.name,
    callId: call.callId,
    code: 'invalid_params',
    message: issue.message,
    path: issue.path,
  }
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * 语义校验 + 草稿提炼(结构校验已由 registry 完成,这里做 schema 子集表达不了的部分)。
 * 校验顺序确定,首个问题即返回(fail-fast):
 * ① elements 非空;② 逐元素:kind/tempId(tmp- 前缀 + 批内唯一)/坐标有限/尺寸为正/
 * text|shape 文本非空/connector 端点字段在;③ 连线端点引用:同批存在且指向非 connector。
 */
function parseAndValidate(
  input: Readonly<Record<string, unknown>>,
): { ok: true; drafts: readonly ElementDraft[] } | { ok: false; issue: SchemaIssue } {
  const rawElements = input.elements
  if (!Array.isArray(rawElements) || rawElements.length === 0) {
    return {
      ok: false,
      issue: { path: '/elements', message: 'elements 必须是非空数组:请至少提供一个待创建的元素' },
    }
  }

  const drafts: ElementDraft[] = []
  const seenTempIds = new Set<string>()

  for (let index = 0; index < rawElements.length; index += 1) {
    const base = `/elements/${index}`
    const label = `第 ${index + 1} 个元素`
    const element = rawElements[index]
    if (!isPlainObject(element)) {
      return { ok: false, issue: { path: base, message: `${label} 必须是对象` } }
    }

    // kind:enum 已由结构校验保证,这里防御性复核
    const kind = element.kind
    if (kind !== 'text' && kind !== 'shape' && kind !== 'connector') {
      return {
        ok: false,
        issue: {
          path: `${base}/kind`,
          message: `${label} 的 kind 必须是 text/shape/connector 之一`,
        },
      }
    }

    // tempId:tmp- 前缀 + 批内唯一
    const tempId = element.tempId
    if (typeof tempId !== 'string' || !isTempId(tempId)) {
      return {
        ok: false,
        issue: {
          path: `${base}/tempId`,
          message: `${label} 的 tempId '${String(tempId)}' 缺少 'tmp-' 前缀:请以 'tmp-' 开头命名调用内临时引用`,
        },
      }
    }
    if (seenTempIds.has(tempId)) {
      return {
        ok: false,
        issue: {
          path: `${base}/tempId`,
          message: `${label} 的 tempId '${tempId}' 与本批较早元素重复:每个元素的 tempId 必须批内唯一`,
        },
      }
    }
    seenTempIds.add(tempId)

    // 坐标与尺寸:仅 text/shape 必填(connector 端点由几何派生,入参不收坐标,
    // 见审查 2.4;缺省以零值占位与数据模型兼容,渲染层不读 connector 的 position/size)
    let position = { x: 0, y: 0 }
    let size = { width: 0, height: 0 }
    if (kind === 'text' || kind === 'shape') {
      // 坐标有限(结构层已拒绝 NaN/Infinity,此处按语义规则双保险)
      const rawPosition = element.position
      if (!isPlainObject(rawPosition)) {
        return {
          ok: false,
          issue: { path: `${base}/position`, message: `${label} 缺少 position 对象` },
        }
      }
      for (const axis of ['x', 'y'] as const) {
        const issue = requireFiniteNumber(
          rawPosition[axis],
          `${base}/position/${axis}`,
          `${label} 的 position.${axis}`,
        )
        if (issue !== undefined) {
          return { ok: false, issue }
        }
      }

      // 尺寸为正(0 与负数拒绝)
      const rawSize = element.size
      if (!isPlainObject(rawSize)) {
        return { ok: false, issue: { path: `${base}/size`, message: `${label} 缺少 size 对象` } }
      }
      for (const dimension of ['width', 'height'] as const) {
        const issue = requirePositiveNumber(
          rawSize[dimension],
          `${base}/size/${dimension}`,
          `${label} 的 size.${dimension}`,
        )
        if (issue !== undefined) {
          return { ok: false, issue }
        }
      }
      position = { x: rawPosition.x as number, y: rawPosition.y as number }
      size = { width: rawSize.width as number, height: rawSize.height as number }
    }

    // 文本/图形:文本必填且非空白;连线:端点字段必填(引用存在性在第 ③ 步统一校验)
    const text = element.text
    if (kind === 'text' || kind === 'shape') {
      const issue = requireNonBlankText(text, `${base}/text`, `${label} 的 text`)
      if (issue !== undefined) {
        return { ok: false, issue }
      }
    }
    let fromTempId: string | undefined
    let toTempId: string | undefined
    if (kind === 'connector') {
      for (const field of ['fromTempId', 'toTempId'] as const) {
        const ref = element[field]
        if (typeof ref !== 'string' || ref === '') {
          return {
            ok: false,
            issue: {
              path: `${base}/${field}`,
              message: `${label} 是连线元素,缺少 ${field}:请提供引用同批 tempId 的端点字段`,
            },
          }
        }
      }
      fromTempId = element.fromTempId as string
      toTempId = element.toTempId as string
    }

    const style = isPlainObject(element.style)
      ? (element.style as Record<string, unknown>)
      : undefined

    drafts.push({
      kind,
      tempId,
      position: { x: position.x as number, y: position.y as number },
      size: { width: size.width as number, height: size.height as number },
      ...(kind === 'text' || kind === 'shape' ? { text: text as string } : {}),
      ...(style !== undefined ? { style } : {}),
      ...(kind === 'connector' ? { fromTempId, toTempId } : {}),
    })
  }

  // 连线端点引用:同批存在且指向非连线元素(顺序无关,允许引用同批中更晚出现的元素)
  for (let index = 0; index < drafts.length; index += 1) {
    const draft = drafts[index]
    if (draft.kind !== 'connector') {
      continue
    }
    for (const field of ['fromTempId', 'toTempId'] as const) {
      const ref = draft[field]
      if (ref === undefined) {
        continue
      }
      const target = drafts.find((candidate) => candidate.tempId === ref)
      if (target === undefined) {
        return {
          ok: false,
          issue: {
            path: `/elements/${index}/${field}`,
            message: `第 ${index + 1} 个元素的 ${field} '${ref}' 未在本批 elements 中定义:连线端点必须引用同批创建的 tempId(引用既有元素属于 connect_elements 工具的职责)`,
          },
        }
      }
      if (target.kind === 'connector') {
        return {
          ok: false,
          issue: {
            path: `/elements/${index}/${field}`,
            message: `第 ${index + 1} 个元素的 ${field} '${ref}' 指向了连线元素:连线端点必须指向文本或图形元素`,
          },
        }
      }
    }
  }

  return { ok: true, drafts }
}

/** 构造落库元素负载(id 由执行层分配;字段形状以 A 线数据模型定案后收敛)。 */
function buildElementPayload(
  draft: ElementDraft,
  realId: string,
  endpoints?: { readonly fromId: string; readonly toId: string },
): Record<string, unknown> {
  const element: Record<string, unknown> = {
    id: realId,
    type: draft.kind,
    position: { ...draft.position },
    size: { ...draft.size },
  }
  if (draft.text !== undefined) {
    element.text = draft.text
  }
  if (draft.style !== undefined) {
    element.style = { ...draft.style }
  }
  if (endpoints !== undefined) {
    element.fromId = endpoints.fromId
    element.toId = endpoints.toId
  }
  return element
}

/**
 * 为全部草稿分配真实 ID(不 bind):execute 与 dryRun 共用。
 * 语义校验已保证批内 tempId 唯一,分配结果一一对应。
 */
function allocateRealIds(
  drafts: readonly ElementDraft[],
  ctx: ToolExecutionContext,
): ReadonlyMap<string, string> {
  const realIdOf = new Map<string, string>()
  for (const draft of drafts) {
    realIdOf.set(draft.tempId, ctx.tempIds.allocateRealId())
  }
  return realIdOf
}

/** create_elements 处理器:execute 写 store,dryRun 只产出计划(M1-C 流程)。 */
export const createElementsHandler: BuiltinToolHandler = {
  async execute(call: ToolCall, ctx: ToolExecutionContext): Promise<ToolExecutionResult> {
    const parsed = parseAndValidate(call.input)
    if (!parsed.ok) {
      return invalidParams(call, parsed.issue)
    }

    // 语义校验通过后才分配/绑定真实 ID:失败路径不产生任何绑定,画布与映射表均不变
    const realIdOf = allocateRealIds(parsed.drafts, ctx)
    // 操作排序:非连线元素在前、连线在后——连线端点依赖同批元素先落库,
    // store 按事务顺序校验引用存在性(结构不变量为最终防线,design M1-C ⑤)
    const orderedDrafts = [
      ...parsed.drafts.filter((draft) => draft.kind !== 'connector'),
      ...parsed.drafts.filter((draft) => draft.kind === 'connector'),
    ]
    const operations: CanvasOperation[] = []
    for (const draft of orderedDrafts) {
      const realId = realIdOf.get(draft.tempId)
      if (realId === undefined) {
        throw new Error(`内部错误: tempId '${draft.tempId}' 未完成 ID 分配`)
      }
      ctx.tempIds.bind(draft.tempId, realId)
      if (draft.kind === 'connector') {
        const fromId = realIdOf.get(draft.fromTempId ?? '')
        const toId = realIdOf.get(draft.toTempId ?? '')
        if (fromId === undefined || toId === undefined) {
          throw new Error(`内部错误: connector '${draft.tempId}' 端点解析失败`)
        }
        operations.push({
          kind: 'create',
          element: buildElementPayload(draft, realId, { fromId, toId }),
        })
      } else {
        operations.push({ kind: 'create', element: buildElementPayload(draft, realId) })
      }
    }
    // affectedIds 按模型输入顺序返回全部新建真实 ID(含连线),供面板引用定位
    const affectedIds = parsed.drafts.map((draft) => realIdOf.get(draft.tempId) ?? '')

    // 单条归因事务:整批元素一个撤销单元(spec),store 侧不变量为最终防线
    const transaction: AttributedTransaction = {
      id: crypto.randomUUID(),
      origin: 'agent',
      actorId: ctx.actorId,
      episode: ctx.episode,
      hlc: createHlc(),
      operations,
    }
    ctx.store.apply(transaction)

    return {
      ok: true,
      toolName: createElementsTool.name,
      callId: call.callId,
      affectedIds,
      transaction,
      summary: `已创建 ${parsed.drafts.length} 个元素`,
    }
  },

  async dryRun(call: ToolCall, ctx: ToolExecutionContext): Promise<DryRunResult> {
    const parsed = parseAndValidate(call.input)
    if (!parsed.ok) {
      return { kind: 'error', error: invalidParams(call, parsed.issue) }
    }

    // 同执行路径的 ID 预分配,但不 bind、不构造事务、不写 store(dry-run 不产生任何副作用)
    const realIdOf = allocateRealIds(parsed.drafts, ctx)
    const creates = parsed.drafts.map((draft) => {
      const realId = realIdOf.get(draft.tempId)
      if (realId === undefined) {
        throw new Error(`内部错误: tempId '${draft.tempId}' 未完成 ID 分配`)
      }
      let payload: Record<string, unknown>
      if (draft.kind === 'connector') {
        const fromId = realIdOf.get(draft.fromTempId ?? '')
        const toId = realIdOf.get(draft.toTempId ?? '')
        if (fromId === undefined || toId === undefined) {
          throw new Error(`内部错误: connector '${draft.tempId}' 端点解析失败`)
        }
        payload = buildElementPayload(draft, realId, { fromId, toId })
      } else {
        payload = buildElementPayload(draft, realId)
      }
      // PlannedElement.data = 除 id/type 外的负载投影(位置、尺寸、文本、样式、端点)
      const data: Record<string, unknown> = {}
      for (const [key, value] of Object.entries(payload)) {
        if (key !== 'id' && key !== 'type') {
          data[key] = value
        }
      }
      return { id: realId, type: draft.kind, data }
    })

    return {
      kind: 'plan',
      plan: {
        toolName: createElementsTool.name,
        callId: call.callId,
        creates,
        updates: [],
        deletes: [],
      },
    }
  },
}
