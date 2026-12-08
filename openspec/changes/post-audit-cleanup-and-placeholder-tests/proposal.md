# 提案：#175 事后 review 确定收尾项（themes.css 去重、文档计数修正与 placeholderColor 单测）

> 关联 Issue：`#177`（承接 `#175` 事后 review 发现的确定收尾项）

## Why

在 `#175` 对 `8b50119..f2056a6` 的事后 review 中确认了三处确定无歧义的遗留问题：

1. `src/app/styles/themes.css:1252-1327` 在堆叠合并 `4531915` 时残留了一份与 `:1175-1250` 逐字节相同的「8. 深色作用域遗留组件对比度对齐」（77 行重复死代码），后续只改前一段会被后一段静默覆盖；
2. `AGENTS.md:84` 与 `docs/QA-AND-EVAL-FRAMEWORK.md:15` 仍残留旧的 `40 项` / `40/40（100%）` 功能矩阵计数，且未补充 F9 23 项来源说明；
3. `src/canvas/interactions/placeholderColor.ts`（`#148` 新增）缺少 vitest 单元测试，其两条回退分支（非法颜色格式返回原 `textColor`；墨色本身对比度 `< 4.5:1` 退回原 `textColor`）尚无单元级自动化保护。

## What Changes

- 删除 `src/app/styles/themes.css` 末尾重复的第 8 节（`:1252-1327`），保持深色作用域遗留组件样式规则唯一；
- 修正 `AGENTS.md:84` 与 `docs/QA-AND-EVAL-FRAMEWORK.md:15` 中残留的 `40 项` / `40/40（100%）` 为 `63 项` / `63/63（100%）`，并补齐 F9 23 项说明；
- 新增 `src/canvas/interactions/__tests__/placeholderColor.test.ts`，锁定 `parseColor`、`contrastRatio`、`placeholderColorFor` 在全部 8 套主题预设、透明度步进与两条回退分支下的行为；
- 明确不做：不改动 `src/shared/`，不单方面修改 `#175` 第 4 条待确认的 `.landing h1` 窄窗口字号，不触碰其他 OpenSpec 变更目录。
