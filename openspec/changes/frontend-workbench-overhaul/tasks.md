# 前端工作台全面升级任务清单

## 1. 工程规范与既有测试隔离修复

- [x] 1.1 创建特性分支 `feat/frontend-workbench-overhaul` 与 OpenSpec 变更工件
- [x] 1.2 修复 `src/app/__tests__/settings-drawer.test.tsx` 在本地存在 `.env` 配置时的环境变量隔离

## 2. 模型思考强度与流式思考过程全链路

- [x] 2.1 扩展 `src/agent/runtime/providers/types.ts`、`openai.ts`、`anthropic.ts` 支持 `thinkingEffort` 参数映射与 `thinking-delta` 解析
- [x] 2.2 扩展 `step-runtime.ts`、`providers/runtime.ts`、`mock.ts`、`harness.ts` 与 `session/` 全链路转发与持久化思考事件
- [x] 2.3 新增 `src/app/modelConfigPreference.ts` 持久化思考强度、自定义模型覆盖、预览模式、主题与用户昵称
- [x] 2.4 面板支持可折叠思考过程块、思考强度四档切换、自定义模型配置与 Token 环形预算指示

## 3. 会话事务持久化、统一操作日志与按轮次定向回退

- [x] 3.1 `src/canvas/store.ts` 新增 `hydrateStoreTransactions` 并在 `canvasSessions.ts` 与 `App.tsx` 持久化/恢复每张画布最近 200 条事务
- [x] 3.2 新增 `src/canvas/auditTrail.ts` 实现状态重演与字段级 Diff 推导引擎
- [x] 3.3 升级 `src/app/useCanvasUndo.ts` 支持按指定 `episode` 定向生成逆向事务回退
- [x] 3.4 新增 `src/app/ui/AuditTimeline.tsx` 呈现人机协同统一时间轴、来源过滤、单元素历史追踪与字段 Diff
- [x] 3.5 `AgentPanel` 与 `CanvasView` 接入内嵌步骤卡、`dryRun` 半透明画布预览确认与引用居中聚焦

## 4. 空间重构、视觉系统与画布高频工具增强

- [x] 4.1 升级 `src/app/ui/Inspector.tsx` 为双向可编辑属性检查器与多选排布面板，引入 8 组语义配色预设
- [x] 4.2 新增 `FloatingToolbar.tsx`、`SelectionToolbar.tsx`、`Minimap.tsx`、`CommandPalette.tsx`
- [x] 4.3 新增 `src/tools/insights/diagnostics.ts` 画布结构体检引擎并接入工作台
- [x] 4.4 扩展 `src/canvas/export.ts` 支持 2x 高清 PNG 导出
- [x] 4.5 重构 `App.tsx` 为右侧可调宽三标签协作舱 + 单一 Harness 会话源，建立 Light/Dark 双主题体系并清理占位文字

## 5. 测试补齐与门禁验证

- [x] 5.1 编写 `auditTrail.test.ts`、`thinking.test.ts`、`diagnostics.test.ts`、`workbench-overhaul.test.tsx`
- [x] 5.2 全量运行并零错误通过 `lint`、`format:check`、`typecheck`、`test`、`build`
