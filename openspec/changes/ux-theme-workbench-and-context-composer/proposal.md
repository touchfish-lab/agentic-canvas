# 提案：ux-theme-workbench-and-context-composer（PR-A）

> 关联 Issue：#120 · 负责人：`SummerOneTwo`

## Why

人工深度体验暴露出四项核心体验断层：
1. 落地页强制浅色而工作台默认纯黑，进入画布瞬间发生突兀闪烁，且黑底配纯白画板视觉刺眼，设置页还存在两套重复的主题开关；
2. 工作台同时存在画布底部与右侧两套 AI 输入框以及重复的导航/顶栏入口，压低了画布可视占比并在 1024px 视口下裁切底部工具条；
3. 落地页的 `AI Agent`、`Skills`、`@ 提及` 实为静态占位或仅插入 `@` 字符的半成品控件，缺乏像现代 Agent 工作台（Antigravity / Codex / DSH）那样统一、直观的 `+ Add Context` 菜单与真实 `@` 元素提及、`/` 画布技能目录。

## What Changes

- 将全站主题升级为统一三态（`system` / `light` / `dark`，默认 `system`），落地页与工作台共用同一 Theme Token，深色外观采用柔和炭灰外壳 + 低眩光柔和画纸，去除设置页重复开关；
- 收敛工作台信息架构为单一主 AI 输入入口（右侧「AI 协作」默认展开且支持一键收起/展开），移除底部冗余第二 AI 输入条，精简顶栏与左侧导航，修复 1024px 底部工具条裁切；
- 引入 `src/agent/skills/catalog.ts`、`src/agent/panel/ContextComposerBar.tsx` 与 `mentionedIds` 上下文透传，提供统一的 `+` 上下文菜单（参考图 / `@ 提及画布元素` / `/ 画布技能` / 导入画布 JSON 或复现包）及键入 `@` / `/` 实时浮层检索与画布节点联动高亮。
