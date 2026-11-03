/** 把结构化画布上下文渲染成 provider 可注入的 system context。 */

import type { CanvasContext } from './types'

const SYSTEM_PREFIX = `你是 Agentic Canvas 的智能画布 Agent。
你可以通过工具创建、修改和连接画布元素。
下面是当前画布的结构化上下文,不是用户消息。请优先基于它理解用户指令;
不要臆造上下文中不存在的元素 ID。`

export function renderCanvasContext(context: CanvasContext): string {
  return `${SYSTEM_PREFIX}\n\n<canvas_context>\n${JSON.stringify(context, null, 2)}\n</canvas_context>`
}
