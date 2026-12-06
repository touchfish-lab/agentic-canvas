# Proposal: 起始页「空白画布」入口去重——一个动作一个入口，输入框里只有一种「+」

## 为什么做

2026-12-05 产品体验巡查（`main@8b50119`，Mock 模式，1440×900）发现，起始页的提示词输入框（`src/app/ui/LandingHero.tsx`）里有两个含义不同的「+」，而「空白画布」这一个动作有两个入口：

1. **输入框内的「+」磁贴**：输入框左内侧是一个带「+」图标、下方写着「空白」的小磁贴，可访问名称是「新建空白画布」。放在提示词输入框里、又是「+」图标，很容易被理解成「上传 / 附加文件」。
2. **重复的入口**：输入框正下方另有一个「从空白画布开始 ›」胶囊，和左侧磁贴是同一个动作。
3. **输入框底部的「+」**：是「添加上下文」（上传参考图、提及元素、画布技能、导入），与磁贴的「+」含义不同。

目标：一个动作一个入口；输入框里只有一种「+」。

## 改动范围

1. **移除输入框内的空白画布磁贴**：`LandingHero.tsx` 删除输入框左内侧的「+ / 空白」磁贴，保留输入框下方的「从空白画布开始」胶囊作为唯一入口（胶囊本就不带「+」）。保留哪个入口的理由见 `design.md` 第 1 节。
2. **清理对应样式**：删除磁贴的 `.landing-attach` 规则（`src/app/styles.css`、`src/app/styles/themes.css`、`src/app/styles/workbench.css`）。
3. **同步公共真机入口**：`e2e/helpers/workbench.ts` 的 `openBlankCanvasWorkspace` 与 `openSeededCanvasWorkspace`，以及 `@F2.6`、`@F3.4` 用例里依赖「新建空白画布」的定位器，改为「从空白画布开始」。
4. **测试**：新增单测 `src/app/__tests__/landing-blank-entry-dedupe.test.tsx`；新增真机 E2E `e2e/specs/f9-ux-audit/issue-162-landing-blank-entry.spec.ts`（`@F9.20`）并在功能矩阵登记 `F9.20`。

## 非目标（Non-goals）

- 不改起始页主标题、副标题与三个示例胶囊的内容。
- 不改「添加上下文」菜单。
- 不调整保留下来的入口胶囊的字号与对比度：全站字号下限由另一条 issue 统一治理，本 change 不引入新的小字，也不顺手改既有字号。
- Mock 模式说明行归 `#149`，本 change 不动。
- 侧栏「新建画布」按钮（输入框之外）不在本 issue 范围。
- 不改 `src/shared/` 公共契约；不破坏既有 `data-testid` 与按钮文案。

## 关联

- GitHub Issue: `#162`
- 增量规格：`specs/workbench-ui/spec.md`
- 关联 Issue：`#149`（Mock 模式说明行）
