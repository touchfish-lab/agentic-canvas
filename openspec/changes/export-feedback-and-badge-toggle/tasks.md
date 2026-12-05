# 任务清单：export-feedback-and-badge-toggle

> 关联 Issue：#161 · 负责人：`SummerOneTwo` · 功能点编号：`F9.19`

## 1. OpenSpec 规格先行

- [ ] 1.1 创建 `export-feedback-and-badge-toggle` 工件（proposal / specs / design / tasks）并通过 `openspec validate --strict`

## 2. 导出函数返回结果并默认清理归因角标

- [ ] 2.1 `src/canvas/export.ts`：`serializeCanvasSvg` 增加「是否保留归因角标」参数（默认不保留），清理 `[data-role="attribution-badge"]`
- [ ] 2.2 `src/canvas/export.ts`：四种导出函数统一返回 `ExportOutcome`（成功带文件名，失败带原因）；PNG 各失败分支不再静默回落，倍率并入选项对象
- [ ] 2.3 `src/canvas/export.ts`：`triggerTextFileDownload` 返回是否已交给浏览器下载，环境不支持下载时导出回报失败

## 3. 导出反馈与「包含归因角标」开关

- [ ] 3.1 新增 `src/app/exportPreference.ts`（本地偏好：导出是否包含归因角标，默认关闭）
- [ ] 3.2 `src/app/App.tsx`：SVG / PNG / JSON / 故障复现包四种导出成功后弹「已导出 <文件名>」，失败时弹带原因的失败提示；画布未显示时同样给出失败提示
- [ ] 3.3 `src/app/App.tsx`：导出菜单新增「包含归因角标」开关（位于三个常规导出项之后、「开发者」分组之前），画布未显示角标且开关打开时给出提示
- [ ] 3.4 `src/app/App.tsx`：导出菜单 JSON 项说明文字去掉内部类型名「CanvasDocument」
- [ ] 3.5 `src/app/styles.css`：新增开关行样式（字号不小于 12px，配色取主题令牌）

## 4. 测试

- [ ] 4.1 扩展单测 `src/canvas/__tests__/export.test.tsx`：开关关闭时序列化结果不含 `data-role="attribution-badge"`，打开时含，几何属性一致；PNG 失败分支返回原因
- [ ] 4.2 新增单测 `src/app/__tests__/exportPreference.test.ts`：默认关闭、读写往返、损坏值回落
- [ ] 4.3 新增单测 `src/app/__tests__/export-feedback-and-badge-toggle.test.tsx`：四种导出的提示文案、PNG 失败提示、画布未显示时的失败提示、开关默认关闭与本地偏好、画布未显示角标时的提示、JSON 说明文字
- [ ] 4.4 新增真机 E2E `e2e/specs/f9-ux-audit/issue-161-export-feedback-badge.spec.ts`（标签 `@F9.19`）并在 `e2e/helpers/feature-matrix.ts` 的 F9 区块登记 `F9.19`

## 5. 全量校验

- [ ] 5.1 通过 `openspec validate --all --strict`、`lint`、`format:check`、`typecheck`、`test`、`build`、`build:server`、`eval:mock`、`test:matrix` 与全量 `test:e2e`（统一门禁脚本 `--e2e-full --port 4203`）
