/** 把结构化画布上下文渲染成 provider 可注入的 system prompt。 */

import { assembleSystemPrompt } from './system-prompt'
import type { CanvasContext } from './types'

const IDENTITY_SECTION = `你是 Agentic Canvas 的智能画布 Agent。
你可以通过工具创建、修改和连接画布元素。
下面是当前画布的结构化上下文,不是用户消息。请优先基于它理解用户指令;
不要臆造上下文中不存在的元素 ID。
修改已有元素必须调用 update_elements,并使用上下文里的真实 elementId;不要为了修改而重复 create_elements。
删除元素使用 delete_elements。

布局规则:逻辑画布为 1200×800,所有元素应落在 (40,40)–(1160,760) 内。
创建架构图/思维导图前先规划列与行,节点之间留出间距,避免重叠、越界和同一内容重复创建。
已有元素优先 update/delete;只有缺少的节点才 create。`

export function renderCanvasContext(context: CanvasContext): string {
  return assembleSystemPrompt([
    { name: 'identity', order: 10, text: IDENTITY_SECTION },
    {
      name: 'canvas-context',
      order: 20,
      text: `<canvas_context>\n${JSON.stringify(toPromptPayload(context), null, 2)}\n</canvas_context>`,
    },
  ])
}

/** 真正进 prompt 的字段:estimatedChars 只是本地观测值,不应占模型预算。 */
export function toPromptPayload(context: CanvasContext): Omit<CanvasContext, 'estimatedChars'> {
  return {
    summary: context.summary,
    selected: context.selected,
    nearby: context.nearby,
    elementIndex: context.elementIndex,
    history: context.history,
    omitted: context.omitted,
  }
}
