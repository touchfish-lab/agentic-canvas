# 任务清单：user-facing-copy-cleanup

> 关联 Issue：#150 · 负责人：`SummerOneTwo` · 功能点编号：`F9.8`

## 1. OpenSpec 规格先行

- [x] 1.1 创建 `user-facing-copy-cleanup` 工件（proposal / specs / design / tasks）并通过 `openspec validate --strict`

## 2. 主题只显示名称

- [x] 2.1 `ThemePickerPopover.tsx` 卡片主标题去掉 `preset.code`
- [x] 2.2 `App.tsx` 起始页徽标、命令面板「切换主题」条目、顶栏主题按钮 `title` 去掉 `preset.code`
- [x] 2.3 `ShowcaseView.tsx` 「当前」主题与 8 个主题按钮去掉 `preset.code`

## 3. 元素以「类型 + 名称」指代

- [x] 3.1 `App.tsx` 的 `elementLabels` 改为由 `describeElements` 生成，`mentionableElements` 沿用同一名称表，删除旧的 `elementReadableLabel`
- [x] 3.2 `Inspector.tsx` 图层列表与场景行改为主标题「类型 + 名称」、副标题为可读名称，悬停提示不再露出元素 ID，检索不再按 ID 匹配
- [x] 3.3 `ContextComposerBar.tsx` 的「@ 提及」选项去掉元素 ID 行，筛选与占位符不再涉及 ID
- [x] 3.4 `CommandPalette.tsx` 元素条目使用可读名称与中文类型提示，无标题元素不再退回元素 ID

## 4. 故障复现包入口与展示页文案

- [x] 4.1 `App.tsx` 导出菜单底部新增默认收起的「开发者」分组，复现包入口移入其中并保留 `export-repro-btn`
- [x] 4.2 `App.tsx` 命令面板复现包条目的分类提示改为「开发者」
- [x] 4.3 `styles.css` 新增「开发者」分组样式（字号不小于 12px，配色取主题令牌）
- [x] 4.4 `ShowcaseView.tsx` 四张卡片改为「一句说明 + 一句技术点」，页眉副标题与说明段改为面向用户的描述，并新增 `themes.css` 技术点一行样式

## 5. 测试

- [x] 5.1 新增单测 `src/app/__tests__/user-facing-copy-cleanup.test.tsx`（主题名称、展示页关键词、图层列表同名 / 无名元素的展示与定位、复现包入口、`el-id-` 检索）
- [x] 5.2 更新受影响的既有单测断言（`workspace-polish.test.tsx` 图层行文案）
- [x] 5.3 新增真机 E2E `e2e/specs/f9-ux-audit/issue-150-user-facing-copy.spec.ts`（标签 `@F9.8`）并在 `e2e/helpers/feature-matrix.ts` 的 F9 区块登记 `F9.8`
- [x] 5.4 更新既有 `@F3.3` 用例的复现包点击路径（先展开「开发者」分组）

## 6. 全量校验

- [x] 6.1 通过 `openspec validate --all --strict`、`lint`、`format:check`、`typecheck`、`test`、`build`、`build:server`、`eval:mock`、`test:matrix` 与全量 `test:e2e`（统一门禁脚本 `--e2e-full --port 4203`）
