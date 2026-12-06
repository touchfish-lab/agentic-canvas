# 任务清单：left-nav-semantics

> 关联 Issue：#155 · 负责人：`SummerOneTwo` · E2E 功能点：`F9.13`

## 1. OpenSpec 规格先行

- [x] 1.1 创建 `left-nav-semantics` 工件（proposal / specs / design / tasks + `.openspec.yaml`），`openspec validate left-nav-semantics --strict` 通过
- [x] 1.2 规格增量（`workbench-ui`）覆盖 issue 全部五条验收标准：点哪个高亮哪个、「执行历史」直接出现执行历史内容、画布 / 右侧三个标签内操作时高亮一致、全屏对话页标题与「回到画布」入口、三处文案统一

## 2. 导航语义、落点与高亮

- [x] 2.1 新增 `src/app/ui/navSemantics.ts`：导航项名称、对话能力唯一名称 `AI_COLLAB_LABEL`、右侧标签到导航项的映射、`resolveActiveNav` 纯函数
- [x] 2.2 `src/app/ui/Sidebar.tsx`：三个导航项的样式类与 `aria-current` 完全由视图状态推导，新增 `nav-canvas` / `nav-agent` / `nav-history` 三个 `data-testid`，「执行历史」悬停提示说明真实落点，移除未使用的 `onShowAudit`
- [x] 2.3 `src/app/App.tsx`：「执行历史」在首页与工作台内都直接打开右侧「操作日志」标签页（画布同屏视图、展开面板、切标签），删除滚动到 `.execution-log` 的旧逻辑
- [x] 2.4 画布舞台与右侧面板的指针按下 / 焦点捕获记录最近操作面，模态弹窗打开期间经 `hasOpenModal()` 不响应；切右侧标签统一走 `openRightTab`；回到画布类动作统一走 `backToCanvas`
- [x] 2.5 右侧面板当前标签与最近操作面提升到 `App`，关闭最后一张画布 / 新建画布回到首页时复位为「AI 协作」标签 + 画布面

## 3. 全屏对话页命名与「回到画布」入口

- [x] 3.1 页面标题由「Today」改为「AI 协作」并在副标题标明「全屏对话视图」；顶栏入口菜单项由「专注对话视图」改为「AI 协作」；右侧标签文字与左侧导航共用 `AI_COLLAB_LABEL`
- [x] 3.2 标题行新增「回到画布」入口（`feed-back-to-canvas`，13px，配色跟随主题变量），保留顶栏「打开画布」与结果卡片「打开画布」

## 4. 测试与全量校验

- [x] 4.1 单测 `src/app/ui/__tests__/navSemantics.test.ts`：视图状态到导航高亮的映射（遍历全部 24 种组合）、导航项命名
- [x] 4.2 单测 `src/app/__tests__/left-nav-semantics.test.tsx`：首页与工作台内三个导航项的落点与 `aria-current`、最近操作面、模态守卫、收起 / 展开右侧面板、离开工作区复位、四处文案一致且无别名、「回到画布」入口
- [x] 4.3 同步依赖旧行为的既有用例：`app.test.tsx` 两处（「执行历史」落到操作日志、`Today` / `专注对话视图` 改为统一名称）、`issue-158-apply-mode-switch.spec.ts` 一行（按新入口名定位菜单项）
- [x] 4.4 真机 E2E：新增 `e2e/specs/f9-ux-audit/issue-155-left-nav-semantics.spec.ts`（标签 `@F9.13`，4 条用例），并在 `e2e/helpers/feature-matrix.ts` 的 F9 区块登记 `F9.13`
- [x] 4.5 统一门禁全部通过：`lint`、`format:check`、`typecheck`、`test`、`build`、`build:server`、`eval:mock`、`test:matrix`、`openspec validate --all --strict`、全量 Playwright E2E；确认 `src/shared/` 零改动

---

备注（供集成时决定，不在本 change 范围内）：左侧入口名「执行历史」与右侧标签名「操作日志」指向同一面板。若希望进一步合并名称，可把左侧入口改名为「操作日志」；该改名会改动 issue 原文使用的导航项名称，因此本 change 保持 issue 原名不变。
