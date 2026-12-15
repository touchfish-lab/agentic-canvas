## Why
#323  根治 AI 改图空间自检幻觉与内部坐标/字段泄露，加固多轮插分支死循环、工具 JSON 截断与流中断恢复
## What Changes
工具回执携带几何告警，重复操作按轮计数。重试只包围尚未提交调用的请求，保留总时限。
## Capabilities
### New Capabilities
- workbench-resilience:  根治 AI 改图空间自检幻觉与内部坐标/字段泄露，加固多轮插分支死循环、工具 JSON 截断与流中断恢复
## Impact


- 要新增或修改的文件 / 模块 / 接口：
  - `src/tools/builtin/create-elements.ts`、`src/tools/builtin/update-elements.ts`、`src/tools/builtin/arrange-elements.ts`、`src/tools/builtin/inspect-canvas.ts`：
    - 写入工具执行完毕后自动运行轻量级几何快检，在返回给模型的 `toolResult` 中结构化附带 `layoutWarnings`（包含精确重叠节点对 ID 与名称、容器遮挡子元素告警、连线穿过第三方节点告警、负坐标/越界告警）；
  - `src/agent/context/system-prompt.ts`、`src/agent/context/build.ts`：
    - 明确约束：若最近一次写入返回的 `layoutWarnings` 非空，必须先修复或如实告知用户剩余冲突，**严禁**宣称“无重叠 / 100 分 / 已严格对齐”；
    - 明确约束用户可见回复仅使用语义位置表达，**严禁**输出内部像素坐标（`x=...`, `y=...`）、内部属性键名（`strokeStyle`、`shapeKind` 等）或前端能力限制辩解；
  - `src/agent/harness/harness.ts`、`src/agent/harness/middleware.ts`、`src/agent/runtime/`：
    - 新增「同批元素震荡修改检测中间件」：若同一轮内对相同元素反复 `update_elements` / `delete_elements` 超过阈值（如连续 ≥ 6 步或单轮总工具调用 ≥ 20 步仍未收口），向模型注入收敛引导提示（要求用单次 `arrange_elements` / 批量更新收尾，避免 55 步死循环）；
    - 当 `OpenAI-compatible` / `Anthropic` Runtime 发生工具参数 JSON 截断（`invalid JSON / truncated`）时，自动向模型反馈一次结构化错误提示要求分批缩小单次 `create_elements` 元素数量并透明重试（最多 1 次）；
    - 对瞬态上游 `502/503/504` 或流意外中断（尚未提交不可逆写入前）支持 1 次指数退避自动重连；
    - 清理/隐藏 `[System: Empty message content sanitised to satisfy protocol]`，绝不进入用户可见对话或轨迹卡片；
  - `src/agent/panel/ExecutionLog.tsx`、`src/agent/panel/sessionView.ts`：当某次工具失败已被同一轮后续调用成功恢复（或未造成实际画布损坏）时，流式状态不再刺眼标红 `含失败`，改为中性状态如 `已自动重试调整`。
- 明确不做（non-goals）：
  - 不改动 `src/shared/` 公共类型；
  - 不更改默认单轮 10 分钟总时长上限（#319）；
  - 不涉及前端渲染层或健康体检 UI 改造（分别由渲染与体检专项 issue 负责）。

