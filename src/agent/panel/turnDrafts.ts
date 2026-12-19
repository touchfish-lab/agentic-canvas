import type { PlannedChanges, ToolCall } from '../../shared/tool-protocol'
import { shouldRequireDestructiveDeleteConfirm } from '../harness/middleware'
import type { HarnessEvent, HarnessPlugin } from '../harness/types'
import type { AgentPanelDeps } from './types'

/** 只记录本轮真实提交的创建操作。重试同样开启新一轮。 */
export class TurnDrafts implements HarnessPlugin {
  readonly name = 'turn-drafts'
  private scope?: {
    episode: string
    executeTool: AgentPanelDeps['executeTool']
    ids: Set<string>
  }

  onEvent(event: HarnessEvent) {
    if (event.kind === 'turn-started') delete this.scope
  }

  requiresApproval(deps: AgentPanelDeps, call: ToolCall, episode: string, plan: PlannedChanges) {
    const scope = this.scope
    if (!deps.dryRunTool || scope?.episode !== episode || scope.executeTool !== deps.executeTool) {
      return shouldRequireDestructiveDeleteConfirm(call, plan.deletes.length)
    }
    const historical = plan.deletes.filter(({ id }) => !scope.ids.has(id))
    return shouldRequireDestructiveDeleteConfirm(call, historical.length)
  }

  async execute(
    deps: AgentPanelDeps,
    call: ToolCall,
    episode: string,
    plan: PlannedChanges | null,
    signal?: AbortSignal,
  ) {
    if (this.scope?.episode !== episode || this.scope.executeTool !== deps.executeTool) {
      this.scope = { episode, executeTool: deps.executeTool, ids: new Set() }
    }
    // 保留调用时的记录引用，跨轮返回的事务不能写入新一轮。
    const { ids } = this.scope
    const result = await deps.executeTool(call, episode, signal)
    if (!result.ok) return result
    const tx = result.transaction
    if (tx?.origin !== 'agent' || tx.episode !== episode || tx.reverts) return result

    for (const deletion of plan?.deletes ?? []) ids.delete(deletion.id)
    // 重排会重建场景子元素，历史场景的子元素继续受保护。
    const sceneId = call.input.sceneId
    const historicalReflow =
      call.toolName === 'reflow_scene' && (typeof sceneId !== 'string' || !ids.has(sceneId.trim()))
    for (const op of tx.operations) {
      if (op.kind === 'delete') ids.delete(op.elementId)
      if (op.kind === 'create' && !historicalReflow && typeof op.element.id === 'string') {
        ids.add(op.element.id)
      }
    }
    return result
  }
}
