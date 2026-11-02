/**
 * 组装层装配(M1 任务 3.4):集中「Runtime + 工具执行桥接 + 画布瞬态联动」的接线,
 * App.tsx 保持薄壳只负责挂载(规格 agent-panel「Mock 模式装配」:面板对实现无感知)。
 *
 * 当前装配形态(M1 Mock 模式):
 * - Runtime:createMockRuntimeProvider + 演示脚本装载(离线、脚本化回放);
 * - 工具执行桥接:【占位】C 线 createToolRegistry 尚在 PR #12 未合并,此处返回
 *   unknown_tool 失败结果以保证「tool-call → 执行 → resume → 继续」链路完整可演示;
 * - 引用定位:onHighlight → 画布 store 的 highlight/focus 瞬态(D13)。
 */

import { createCanvasStore } from '../canvas/store'
import type { AgentPanelDeps } from '../agent/panel'
import { createMockRuntimeProvider } from '../agent/runtime'
import type { CanvasStore } from '../shared/store'
import type { MockScript, ScriptedRuntime, ToolRegistryFacade } from '../shared/agent-runtime'

/**
 * 演示脚本:Mock 模式下 dev 面板的脚本化回复(离线、可重复)。
 * 含一次工具调用,便于直观看到「流式回复 → 执行记录 → 继续回复」的完整循环;
 * 执行结果当前为占位桥接的失败提示(见 executeTool),注册表装配后即为真实执行。
 */
const DEMO_SCRIPT: MockScript = [
  {
    kind: 'say',
    text: '你好,我是 Mock Agent。M1 阶段我按脚本回放:下面这次工具调用会走完整执行循环,结果见「工具执行」记录。',
  },
  {
    kind: 'call',
    call: {
      callId: 'demo-call-1',
      toolName: 'create_elements',
      input: { elements: [{ tempId: 'tmp-demo-1', kind: 'text', text: '演示元素' }] },
    },
  },
  { kind: 'say', text: '工具调用已回传执行结果。画布渲染与真实工具执行随 M1 后续 PR 装配。' },
]

/**
 * Mock Runtime 的依赖门面:Mock 只经 registry.list() 提供 tools() 数据,
 * 真实执行路径由 executeTool 桥接(见下),不经此门面。
 * PR #12 合并后:由 createToolRegistry 的实例同时供给两者。
 */
const registryFacade: ToolRegistryFacade = {
  list: () => [],
  execute: async () => {
    throw new Error('组装层占位门面不应被直接调用')
  },
  dryRun: async () => {
    throw new Error('组装层占位门面不应被直接调用')
  },
}

/**
 * 组装 M1 Mock 模式的面板依赖(装配细节见文件头注释)。
 *
 * @param store 画布 store(注入复用, 与 App 的画布同一实例;缺省自建,
 *              供面板独立测试/装配场景)。引用定位瞬态 highlight/focus 落在同一
 *              store 上, 渲染层才能看到面板触发的定位效果。
 */
export function createAppAssembly(store: CanvasStore = createCanvasStore()): {
  readonly panelDeps: AgentPanelDeps
} {
  const runtime = createMockRuntimeProvider().createRuntime({
    config: {},
    registry: registryFacade,
  }) as ScriptedRuntime
  runtime.load(DEMO_SCRIPT)

  /**
   * 工具执行桥接。【占位】PR #12 合并后接 createToolRegistry:
   *   const registry = createToolRegistry({ store, ... })
   *   executeTool = (call, episode) => registry.execute(call, {
   *     actorId, episode, store, tempIds: episode 级 TempIdMapper,
   *   })
   * 当前返回 unknown_tool 失败结果:真实、可回传(面板记录失败信息),流不悬挂。
   */
  const executeTool: AgentPanelDeps['executeTool'] = async (call) => ({
    ok: false,
    toolName: call.toolName,
    callId: call.callId,
    code: 'unknown_tool',
    message: `工具「${call.toolName}」未执行:工具注册表尚未装配(C 线 PR #12 合并后接 createToolRegistry)`,
  })

  // 引用定位 → 画布 highlight/focus 瞬态(D13:不入持久化,渲染层消费)
  const onHighlight: AgentPanelDeps['onHighlight'] = (ids) => {
    store.setHighlight(ids)
    store.setFocus(ids.length > 0 ? ids[0] : null)
  }

  return { panelDeps: { runtime, executeTool, onHighlight } }
}
