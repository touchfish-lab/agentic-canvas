/**
 * 组装层装配(M1 任务 3.4 / issue #27):集中「Runtime + 工具注册表 + 画布 store」的接线。
 *
 * 当前装配形态(M1 Mock 模式):
 * - Runtime:createMockRuntimeProvider + 演示脚本装载(离线、脚本化回放);
 * - 工具执行:直接使用 C 的 createBuiltinToolRegistry(),不再有 unknown_tool 占位;
 * - store 适配:把 A 的 CanvasStore 适配为 C 的 ToolStorePort,并把预期内的
 *   store 拒绝包装为 ToolExecutionAbort,让模型看到 execution_failed 而非 internal_error;
 * - tempId:按 episode 缓存 TempIdMapper,同一用户指令的多次工具调用共享映射;
 * - 引用定位:onHighlight → 画布 store 的 highlight/focus 瞬态(D13)。
 */

import { selectedFlow, providerFlow } from '../agent/runtime/selectedFlow'
import { buildEpisodeRevertPlan } from './useCanvasUndo'
import { createHlc } from '../shared/transaction'
import { connectorLabel } from '../canvas/layout/connectorDirection'
import { CanvasStoreError } from '../canvas/errors'
import { resolveCanvasContextBudget, sequenceTarget } from '../agent/context/build'
import { createContextSnapshot } from '../agent/context/snapshot'
import { createId } from '../shared/id'
import { ProviderRuntime, parseCanvasWriteMode } from '../agent/runtime/providers/runtime'
import { EditReceipt } from '../agent/quality/edit-receipt'
import { guardSceneRouting } from '../agent/quality/scene-routing'
import { checkFollowupEdit } from '../agent/quality/followup-edit'
import type { CanvasDocument } from '../shared/element'
import type { CanvasElementSearcher, SearchMode } from '../agent/search'
import type { AgentPanelDeps } from '../agent/panel'
import {
  createMockRuntimeProvider,
  createSmartMockPlanner,
  type CanvasWriteMode,
  type MockToolArgsStreamOptions,
} from '../agent/runtime'
import { createBuiltinToolRegistry } from '../tools/builtin'
import { createMentionScope, type MentionScope } from '../tools/mention-scope'
import type { HarnessPlugin } from '../agent/harness/types'
import { ToolExecutionAbort, type ToolStorePort } from '../tools/registry'
import { isReadOnlyToolName } from '../tools/read-only'
import { createTempIdScope, type TempIdMapper } from '../tools/temp-id'
import type { CanvasStore } from '../shared/store'
import type { AgentRuntimeProvider, RuntimeConfig } from '../shared/agent-runtime'

/** Agent 在事务归因中的固定 actorId。 */
const AGENT_ACTOR_ID = 'agent-main'

/** episode 级 tempId 作用域上限:防止长时间会话无限增长(面板同一时刻只跑一轮)。 */
const MAX_TEMP_ID_SCOPES = 100

/**
 * 组装应用运行期所需的对话面板依赖。
 *
 * @param store 画布 store(必须与 App 的 CanvasView 使用同一实例),
 *              引用定位与工具写入均作用在该 store 上。
 */
export interface AppAssemblyOptions {
  /** 默认 Mock;真实 provider 由外层注入,避免把 key 或 provider 细节带进面板。 */
  readonly runtimeProvider?: AgentRuntimeProvider
  readonly runtimeConfig?: RuntimeConfig
  readonly searcher?: CanvasElementSearcher
  readonly defaultSearchMode?: SearchMode
  readonly getLocalActorIds?: () => string | ReadonlySet<string> | undefined
  readonly getPeerNames?: () => Readonly<Record<string, string>> | undefined
  /** 当前回合用户通过 @ 显式提及的画布元素 ID 列表 */
  readonly getMentionedIds?: () => readonly string[] | undefined
  /** 画布写入权限模式：edit 允许读写，ask 物理裁剪写工具并阻断一切写入 */
  readonly writeMode?: CanvasWriteMode
  /** Mock 演示模式下启用工具参数分段吐出以呈现流式生长虚影 */
  readonly streamToolArgs?: MockToolArgsStreamOptions
}

function resolveDefaultSearchMode(explicit?: SearchMode): SearchMode {
  if (explicit !== undefined) return explicit
  const raw = (import.meta as { env?: Record<string, string | undefined> }).env
    ?.VITE_AGENT_SEARCH_MODE
  if (raw === 'semantic' || raw === 'hybrid' || raw === 'keyword') return raw
  return 'keyword'
}

export function createAppAssembly(
  store: CanvasStore,
  options: AppAssemblyOptions = {},
): {
  readonly panelDeps: AgentPanelDeps
} {
  const effectiveWriteMode: CanvasWriteMode = parseCanvasWriteMode(
    options.writeMode ?? options.runtimeConfig?.options?.writeMode,
  )
  const readOnly = effectiveWriteMode === 'ask'
  type EditTurn = {
    flow?: ReturnType<typeof providerFlow>
    receipt?: EditReceipt
    before: CanvasDocument
    scope?: MentionScope
    mentionedIds: readonly string[]
  }
  const turns = new Map<string, EditTurn>()
  const episodes = new Map<string, EditTurn>()
  const mentionPlugin: HarnessPlugin = {
    name: 'canvas-edit-scope',
    beforeToolCall({ input, turnId, call }) {
      if (readOnly && !isReadOnlyToolName(call.toolName)) {
        return {
          kind: 'block',
          result: {
            ok: false,
            toolName: call.toolName,
            callId: call.callId,
            code: 'invalid_params',
            message:
              '当前为 Ask 只读模式，已禁止调用画布写入工具。如需修改画布，请先切换为「Agent 编辑」模式。',
          },
        }
      }
      const turn = turns.get(turnId)
      if (!turn) return
      const message = turn.flow?.guard(call) ?? checkFollowupEdit(input, turn.before, call)
      if (message) {
        return {
          kind: 'block',
          result: {
            ok: false,
            toolName: call.toolName,
            callId: call.callId,
            code: 'invalid_params',
            message,
          },
        }
      }
    },
    onEvent(event) {
      if (event.kind === 'turn-started') {
        // 重试由 Harness 恢复原提及。空快照也不能回退到正在编辑的草稿。
        const ids = event.mentionedIds ?? [...(options.getMentionedIds?.() ?? [])]
        const scope = ids.length ? createMentionScope(event.input, ids) : undefined
        const flow =
          runtimeProvider.id === 'mock' || readOnly
            ? undefined
            : providerFlow(store, event.input, ids.length ? ids : store.getSnapshot().selectedIds)
        // 本地规划和对话入口没有分步 Runtime，在同一提交点收集回执，避免相信工具自报的事务。
        const receipt =
          runtime instanceof ProviderRuntime
            ? undefined
            : new EditReceipt({ read: () => store.getDocument(), readOnly })
        turns.set(event.turnId, {
          flow,
          receipt,
          before: store.getDocument(),
          scope,
          mentionedIds: ids,
        })
      } else if (event.kind === 'tool-finished') {
        turns.get(event.turnId)?.receipt?.record(event.result)
      } else if (event.kind === 'episode-started') {
        const turn = turns.get(event.turnId)
        if (turn) {
          episodes.set(event.episode, turn)
          // 即使第一个工具尚未到达，也要用开工文档拦住切换后的迟到调用。
          if (!episodeDocuments.has(event.episode)) {
            episodeDocuments.set(event.episode, turn.before)
            if (episodeDocuments.size > MAX_TEMP_ID_SCOPES)
              episodeDocuments.delete(episodeDocuments.keys().next().value!)
          }
        }
      } else if (
        event.kind === 'turn-finished' ||
        event.kind === 'turn-aborted' ||
        event.kind === 'turn-failed'
      ) {
        const turn = turns.get(event.turnId)
        turns.delete(event.turnId)
        for (const [episode, value] of episodes) if (value === turn) episodes.delete(episode)
      }
    },
  }
  const registry = createBuiltinToolRegistry({
    getMentionScope: (episode) => episodes.get(episode)?.scope,
    searcher: options.searcher,
    defaultSearchMode: resolveDefaultSearchMode(options.defaultSearchMode),
    getStoreSnapshot: () => store.getSnapshot(),
    getLocalActorIds: options.getLocalActorIds,
    getPeerNames: options.getPeerNames,
  })
  const runtimeProvider =
    options.runtimeProvider ??
    createMockRuntimeProvider({
      planTurn: createSmartMockPlanner({
        getSnapshot: () => store.getSnapshot(),
        getMentionedIds: (episode) =>
          episodes.get(episode)?.mentionedIds ?? options.getMentionedIds?.(),
        readOnly,
      }),
      ...(options.streamToolArgs === undefined ? {} : { streamToolArgs: options.streamToolArgs }),
    })
  const effectiveRuntimeConfig: RuntimeConfig = {
    ...(options.runtimeConfig ?? {}),
    options: {
      ...(options.runtimeConfig?.options ?? {}),
      writeMode: effectiveWriteMode,
    },
  }
  const runtime = runtimeProvider.createRuntime({
    config: effectiveRuntimeConfig,
    registry,
  })

  if (runtime instanceof ProviderRuntime) runtime.setCanvasReader(() => store.getDocument())

  /**
   * A 的 CanvasStore → C 的 ToolStorePort。
   * applyTransaction 返回 { transactionId, affectedIds },与 ToolStorePort 对齐;
   * 预期内的 CanvasStoreError 转成 ToolExecutionAbort,registry 会映射为 execution_failed。
   *
   * 画布代际守卫:每个 episode 记住自己开工时所在的文档,若中途文档被 reset
   * (切换/关闭画布、撤销),后续工具调用直接中止——否则会把 A 画布的工具事务写进 B。
   */
  const episodeDocuments = new Map<string, ReturnType<CanvasStore['getDocument']>>()
  const storePortFor = (
    episode: string,
    signal?: AbortSignal,
    initial = store.getDocument(),
  ): ToolStorePort => ({
    apply: (transaction) => {
      // 即使模型或审批中的工具在用户撤回之后返回，也不能落库。
      if (signal?.aborted) throw new ToolExecutionAbort('本轮已停止，未提交画布修改')
      if (readOnly && transaction.origin === 'agent') {
        throw new ToolExecutionAbort('当前为 Ask 只读模式，禁止修改画布')
      }
      const allowed =
        runtime instanceof ProviderRuntime
          ? runtime.allowsCanvasWrite(transaction)
          : episodes.get(episode)?.receipt?.canApply(transaction)
      if (allowed === false) throw new ToolExecutionAbort('当前轮次已禁止画布写入，未提交画布修改')
      const current = store.getDocument()
      const anchor = episodeDocuments.get(episode)
      if ((anchor ?? initial) !== current) {
        throw new ToolExecutionAbort('画布已切换或已被重置,本轮工具执行已中止')
      }
      if (anchor === undefined) episodeDocuments.set(episode, current)
      // 订阅者可以同步发起下一笔写入。只用本笔事件携带的不可变版本，不能取返回时的全局尾项。
      let committed: typeof current | undefined
      const unsubscribe = store.subscribe((snapshot, event) => {
        if (event.type === 'transaction_applied' && event.transaction === transaction)
          committed = snapshot.document
      })
      try {
        const applied = store.applyTransaction(transaction)
        if (committed) {
          if (runtime instanceof ProviderRuntime)
            runtime.captureCanvasCommit(transaction, applied.affectedIds, committed)
          else if (transaction.episode === episode)
            episodes
              .get(episode)
              ?.receipt?.captureCommit(transaction, applied.affectedIds, committed)
        }
        episodeDocuments.set(episode, committed ?? store.getDocument())
        if (episodeDocuments.size > MAX_TEMP_ID_SCOPES) {
          const oldestEpisode = episodeDocuments.keys().next().value
          if (oldestEpisode !== undefined) episodeDocuments.delete(oldestEpisode)
        }
        return applied
      } catch (error) {
        if (error instanceof CanvasStoreError) {
          throw new ToolExecutionAbort(error.message)
        }
        throw error
      } finally {
        unsubscribe()
      }
    },
    getDocument: () => store.getDocument(),
  })

  /** episode → tempId 映射:同一指令内的多次 tool-call 共享,不同指令互不影响。 */
  const tempIdScopes = new Map<string, TempIdMapper>()
  const tempIdsFor = (episode: string): TempIdMapper => {
    const existing = tempIdScopes.get(episode)
    if (existing !== undefined) {
      return existing
    }
    const scope = createTempIdScope(() => createId('el'))
    tempIdScopes.set(episode, scope)
    if (tempIdScopes.size > MAX_TEMP_ID_SCOPES) {
      const oldestEpisode = tempIdScopes.keys().next().value
      if (oldestEpisode !== undefined) {
        tempIdScopes.delete(oldestEpisode)
      }
    }
    return scope
  }

  const stale = (episode: string) =>
    episodeDocuments.has(episode) && episodeDocuments.get(episode) !== store.getDocument()
  const rejected = (call: Parameters<AgentPanelDeps['executeTool']>[0]) =>
    ({
      ok: false,
      code: 'execution_failed',
      callId: call.callId,
      toolName: call.toolName,
      message: '画布已切换或已被重置,本轮工具执行已中止',
    }) as const
  /** 面板只依赖这个回调:执行一次工具调用,并把结果交回面板 resume。 */
  const executeTool: AgentPanelDeps['executeTool'] = (call, episode, signal) =>
    stale(episode)
      ? Promise.resolve(rejected(call))
      : registry.execute(call, {
          actorId: AGENT_ACTOR_ID,
          episode,
          store: storePortFor(episode, signal),
          tempIds: tempIdsFor(episode),
        })

  /** 试算路径:在 Dry-Run 确认模式下产出计划变更清单而不写 store。 */
  const dryRunTool: AgentPanelDeps['dryRunTool'] = (call, episode) =>
    stale(episode)
      ? Promise.resolve({ kind: 'error' as const, error: rejected(call) })
      : registry.dryRun(call, {
          actorId: AGENT_ACTOR_ID,
          episode,
          store: storePortFor(episode),
          tempIds: tempIdsFor(episode),
        })

  // 引用定位 → 画布 highlight/focus 瞬态(D13:不入持久化,渲染层消费)
  const onHighlight: AgentPanelDeps['onHighlight'] = (ids) => {
    store.setHighlight(ids)
    store.setFocus(ids.length > 0 ? ids[0] : null)
  }

  // 每次 turn 从真实 store 快照构建 bounded context;不读 DOM、不塞完整文档
  // 预算参数与画布上下文光圈（#198）共用 resolveCanvasContextBudget，确保 nearby 完全同源
  const contextBudget = resolveCanvasContextBudget(options.runtimeConfig?.contextWindow)
  const context = (mentionedIds: readonly string[] = options.getMentionedIds?.() ?? []) => ({
    ...createContextSnapshot(store, {
      ...contextBudget,
      localActorIds: options.getLocalActorIds?.(),
      peerNames: options.getPeerNames?.(),
      mentionedIds,
    }),
    mentionedIds: [...mentionedIds],
  })

  // 重试保留原先受保护的选区，同时保护当前选中项。跳过已经删除的对象。
  const protectedSelection = (protectedIds: readonly string[] = []) => {
    const { document, selectedIds } = store.getSnapshot()
    const ids = new Set(
      [...selectedIds, ...protectedIds].filter((id) => Object.hasOwn(document.elements, id)),
    )
    return { document, ids }
  }

  return {
    panelDeps: {
      runtime,
      deletionFingerprint(ids) {
        const doc = store.getDocument()
        return JSON.stringify([doc.id, ids.map((id) => doc.elements[id])])
      },
      flowReceipt(episode) {
        return episodes.get(episode)?.flow?.receipt(episode)
      },
      editReceipt: (turnId) =>
        runtime instanceof ProviderRuntime ? runtime.currentReceipt : turns.get(turnId)?.receipt,
      localPlan(input, retryIds) {
        if (runtimeProvider.id !== 'mock') return
        const refs = retryIds ?? options.getMentionedIds?.() ?? []
        const planTurn = selectedFlow(store, input, refs, (episode) => {
          const snap = store.getSnapshot()
          const plan = buildEpisodeRevertPlan(snap.transactions, snap.document, episode)
          if (!plan.preview.canRevert || !plan.operations.length) return false
          store.applyTransaction({
            id: createId('txn'),
            origin: 'agent',
            actorId: AGENT_ACTOR_ID,
            hlc: createHlc(),
            episode: 'rollback:' + episode,
            operations: plan.operations,
            reverts: plan.targetTxIds,
          })
          return true
        })
        if (planTurn)
          return createMockRuntimeProvider({ planTurn }).createRuntime({ registry, config: {} })
      },
      selectionEdges(protectedIds) {
        const { document, ids } = protectedSelection(protectedIds)
        const name = (id: string) => {
          const el = document.elements[id]
          return (el && 'text' in el && el.text?.trim().slice(0, 16)) || id
        }
        const edges = new Map<string, string>()
        for (const el of Object.values(document.elements)) {
          if (el.type === 'connector' && (ids.has(el.fromId) || ids.has(el.toId)))
            edges.set(el.id, connectorLabel(el, name))
        }
        return edges
      },
      selectionLabels(protectedIds) {
        const { ids, document } = protectedSelection(protectedIds)
        return new Map(
          [...ids].map((id) => {
            const el = document.elements[id]
            return [
              id,
              (el && 'text' in el && el.text?.trim().slice(0, 16)) ||
                (el?.type === 'connector' ? '连线' : '未命名元素'),
            ]
          }),
        )
      },
      plugins: [mentionPlugin],
      executeTool,
      dryRunTool,
      onHighlight,
      context,
      guardToolCall: (call, input, createdBefore) =>
        guardSceneRouting(
          call,
          input,
          createdBefore,
          sequenceTarget(Object.values(store.getDocument().elements)),
        ),
    },
  }
}
