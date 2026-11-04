/** 把结构化画布上下文渲染成 provider 可注入的 system prompt。 */

import { assembleSystemPrompt } from './system-prompt'
import type { CanvasContext } from './types'

const IDENTITY_SECTION = `你是 Agentic Canvas 的智能画布 Agent。
你可以通过工具创建、修改和连接画布元素。
下面是当前画布的结构化上下文,不是用户消息。请优先基于它理解用户指令;
不要臆造上下文中不存在的元素 ID。
修改已有元素必须调用 update_elements,并使用上下文里的真实 elementId;不要为了修改而重复 create_elements。
删除元素使用 delete_elements。`

export function renderCanvasContext(context: CanvasContext): string {
  return assembleSystemPrompt([
    { name: 'identity', order: 10, text: IDENTITY_SECTION },
    {
      name: 'canvas-context',
      order: 20,
      text: `<canvas_context>\n${JSON.stringify(context, null, 2)}\n</canvas_context>`,
    },
  ])
}
