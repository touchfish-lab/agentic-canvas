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

import { CanvasStoreError } from '../canvas/errors'
import { createContextSnapshot } from '../agent/context/snapshot'
import { createId } from '../shared/id'
import { guardSceneRouting } from '../agent/quality/scene-routing'
import type { SearchMode } from '../agent/search'
import type { AgentPanelDeps } from '../agent/panel'
import { createMockRuntimeProvider } from '../agent/runtime'
import { createBuiltinToolRegistry } from '../tools/builtin'
import { ToolExecutionAbort, type ToolStorePort } from '../tools/registry'
import { createTempIdScope, type TempIdMapper } from '../tools/temp-id'
import type { CanvasStore } from '../shared/store'
import type {
  AgentRuntimeProvider,
  MockScript,
  RuntimeConfig,
  ScriptedRuntime,
} from '../shared/agent-runtime'

/** Agent 在事务归因中的固定 actorId(M1 只有内置 Mock 一个 Agent 身份)。 */
const AGENT_ACTOR_ID = 'agent-main'

/** episode 级 tempId 作用域上限:防止长时间会话无限增长(面板同一时刻只跑一轮)。 */
const MAX_TEMP_ID_SCOPES = 100

/**
 * 演示脚本:Mock 模式下 dev 面板的脚本化回复(离线、可重复)。
 * 一次 create_elements 批量创建文本、图形和连线,直接打穿
 * 「tool-call → registry.execute → CanvasStore → 画布渲染 → 面板记录」整条链路。
 */
const DEMO_SCRIPT: MockScript = [
  {
    kind: 'say',
    text: '你好,我是 Mock Agent。这次会通过真实工具链路创建一条三步流程,请看画布与「工具执行」记录。',
  },
  {
    kind: 'call',
    call: {
      callId: 'demo-call-1',
      toolName: 'create_elements',
      input: {
        elements: [
          {
            kind: 'text',
            tempId: 'tmp-title',
            position: { x: 400, y: 70 },
            size: { width: 400, height: 40 },
            text: 'Mock 示例流程',
            style: { color: '#1d232b', fontSize: 18, textAlign: 'center' },
          },
          {
            kind: 'shape',
            shapeKind: 'rectangle',
            tempId: 'tmp-step-1',
            position: { x: 160, y: 200 },
            size: { width: 200, height: 84 },
            text: '用户指令',
            style: { fill: '#e8f2ef', stroke: '#b7cfc7', color: '#24312e' },
          },
          {
            kind: 'shape',
            shapeKind: 'rectangle',
            tempId: 'tmp-step-2',
            position: { x: 500, y: 200 },
            size: { width: 200, height: 84 },
            text: 'Agent 推理',
            style: { fill: '#e8f2ef', stroke: '#b7cfc7', color: '#24312e' },
          },
          {
            kind: 'shape',
            shapeKind: 'rectangle',
            tempId: 'tmp-step-3',
            position: { x: 840, y: 200 },
            size: { width: 200, height: 84 },
            text: '画布更新',
            style: { fill: '#e8f2ef', stroke: '#b7cfc7', color: '#24312e' },
          },
          {
            kind: 'connector',
            tempId: 'tmp-link-1',
            fromTempId: 'tmp-step-1',
            toTempId: 'tmp-step-2',
            style: { stroke: '#9aa6a3' },
          },
          {
            kind: 'connector',
            tempId: 'tmp-link-2',
            fromTempId: 'tmp-step-2',
            toTempId: 'tmp-step-3',
            style: { stroke: '#9aa6a3' },
          },
        ],
      },
    },
  },
  {
    kind: 'say',
    text: '已通过 C 的 registry 创建 6 个元素;执行记录里的元素 chip 可点击定位到画布。',
  },
]

/**
 * 组装 M1 Mock 模式的面板依赖。
 *
 * @param store 画布 store(必须与 App 的 CanvasView 使用同一实例)。
 *              引用定位与工具写入都落在这个 store 上,否则画布看不到任何变化。
 */
export interface AppAssemblyOptions {
  /** 默认 Mock;真实 provider 由外层注入,避免把 key 或 provider 细节带进面板。 */
  readonly runtimeProvider?: AgentRuntimeProvider
  readonly runtimeConfig?: RuntimeConfig
  readonly defaultSearchMode?: SearchMode
  readonly getLocalActorIds?: () => string | ReadonlySet<string> | undefined
  readonly getPeerNames?: () => Readonly<Record<string, string>> | undefined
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
  const registry = createBuiltinToolRegistry({
    defaultSearchMode: resolveDefaultSearchMode(options.defaultSearchMode),
    getStoreSnapshot: () => store.getSnapshot(),
    getLocalActorIds: options.getLocalActorIds,
    getPeerNames: options.getPeerNames,
  })
  const runtimeProvider = options.runtimeProvider ?? createMockRuntimeProvider()
  const runtime = runtimeProvider.createRuntime({
    config: options.runtimeConfig ?? {},
    registry,
  })
  if (runtimeProvider.id === 'mock') {
    ;(runtime as ScriptedRuntime).load(DEMO_SCRIPT)
  }

  /**
   * A 的 CanvasStore → C 的 ToolStorePort。
   * applyTransaction 返回 { transactionId, affectedIds },与 ToolStorePort 对齐;
   * 预期内的 CanvasStoreError 转成 ToolExecutionAbort,registry 会映射为 execution_failed。
   *
   * 画布代际守卫:每个 episode 记住自己开工时所在的文档,若中途文档被 reset
   * (切换/关闭画布、撤销),后续工具调用直接中止——否则会把 A 画布的工具事务写进 B。
   */
  const episodeDocuments = new Map<string, ReturnType<CanvasStore['getDocument']>>()
  const storePortFor = (episode: string): ToolStorePort => ({
    apply: (transaction) => {
      const current = store.getDocument()
      const anchor = episodeDocuments.get(episode)
      if (anchor !== undefined && anchor !== current) {
        throw new ToolExecutionAbort('画布已切换或已被重置,本轮工具执行已中止')
      }
      if (anchor === undefined) episodeDocuments.set(episode, current)
      try {
        const applied = store.applyTransaction(transaction)
        episodeDocuments.set(episode, store.getDocument())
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

  /** 面板只依赖这个回调:执行一次工具调用,并把结果交回面板 resume。 */
  const executeTool: AgentPanelDeps['executeTool'] = (call, episode) =>
    registry.execute(call, {
      actorId: AGENT_ACTOR_ID,
      episode,
      store: storePortFor(episode),
      tempIds: tempIdsFor(episode),
    })

  /** 试算路径:在 Dry-Run 确认模式下产出计划变更清单而不写 store。 */
  const dryRunTool: AgentPanelDeps['dryRunTool'] = (call, episode) =>
    registry.dryRun(call, {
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
  const contextWindow = options.runtimeConfig?.contextWindow
  // 4000 字符只够装十几个元素,会让 elementIndex 提前清空;默认给到 12000
  const contextMaxChars =
    contextWindow === undefined
      ? 12_000
      : Math.min(16_000, Math.max(1_000, Math.floor(contextWindow * 0.125)))
  const context = () =>
    createContextSnapshot(store, {
      maxChars: contextMaxChars,
      localActorIds: options.getLocalActorIds?.(),
      peerNames: options.getPeerNames?.(),
    })

  return {
    panelDeps: {
      runtime,
      executeTool,
      dryRunTool,
      onHighlight,
      context,
      guardToolCall: guardSceneRouting,
    },
  }
}
