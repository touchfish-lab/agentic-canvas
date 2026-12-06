# 任务清单：agent-error-guidance

> 关联 Issue：#165 · 负责人：`SummerOneTwo` · E2E 功能点：`F9.23`

## 1. OpenSpec 规格先行

- [x] 1.1 创建 `agent-error-guidance` 工件（proposal / specs / design / tasks），`openspec validate agent-error-guidance --strict` 通过
- [x] 1.2 规格增量覆盖 issue 全部五条验收标准（`agent-runtime` / `agent-panel`）

## 2. provider 适配层与 Runtime

- [x] 2.1 新增 `src/agent/runtime/providerErrors.ts`：状态码到失败类别的映射、各类别的可读文案与建议动作、服务端错误体解析、错误文案的编排与还原、复制用的错误详情格式
- [x] 2.2 `src/agent/runtime/providers/openai.ts`、`anthropic.ts`：HTTP 非 2xx 时保留状态码与响应体并生成可读文案；流在结束标记之前中断时按连接中断归类
- [x] 2.3 `src/agent/runtime/providers/runtime.ts`：两个捕获出口把连接类错误编排成可读文案，其它错误保持原文；可重试标记不变

## 3. 对话面板与应用层接线

- [x] 3.1 `src/agent/panel/AgentPanel.tsx`：错误气泡还原为「发生了什么 / 建议动作 / 服务端原文与状态码」，新增「打开设置」（仅 401 / 403）与「复制错误详情」回调属性；「重试」按钮不变
- [x] 3.2 `src/app/App.tsx`：以回调属性 `onOpenProviderSettings` 接入右侧协作舱与全屏对话视图两处面板，并持有「打开后定位到供应商配置」的状态
- [x] 3.3 `src/app/ui/SettingsDrawer.tsx`：新增可选 `locate` 属性，打开时滚动到供应商配置卡片并把键盘焦点移到 API Key 输入框
- [x] 3.4 `src/app/styles.css`：错误气泡纵向布局、字号统一到 12px，操作按钮改用气泡文字色

## 4. 测试与全量校验

- [x] 4.1 单测：状态码到文案的映射、服务端错误体解析、编排与还原往返（`providerErrors.test.ts`）
- [x] 4.2 单测：provider 层对服务端错误体的解析与 Runtime 错误事件（`providerErrorGuidance.test.ts`）
- [x] 4.3 单测：面板错误气泡渲染矩阵、「打开设置」回调、「复制错误详情」与降级方案、重试与刷新恢复（`agentErrorGuidance.test.tsx`）
- [x] 4.4 单测：设置抽屉定位与应用层完整链路（`agent-error-guidance.test.tsx`）
- [x] 4.5 真机 E2E：新增 `e2e/specs/f9-ux-audit/issue-165-provider-error-guidance.spec.ts`（标签 `@F9.23`，3 条用例），并在 `e2e/helpers/feature-matrix.ts` 登记 `F9.23`
- [x] 4.6 通过统一门禁（`lint`、`format:check`、`typecheck`、`test`、`build`、`build:server`、`eval:mock`、`test:matrix`、`openspec validate --all --strict`、全量 E2E），确认 `src/shared/` 与 `src/server/` 零改动并提交
