# 任务清单：harden-f1-marquee-selection

> 关联 Issue：`#180` · 负责人：`mengh04`

## 1. OpenSpec 规格先行

- [x] 1.1 创建 Issue `#180` 并从 `main` 切出分支 `fix/marquee-pointer-race-and-f1-e2e`
- [x] 1.2 创建 `harden-f1-marquee-selection` 四件工件并通过严格校验

## 2. 修复 `CanvasView` 框选竞态并补齐测试

- [x] 2.1 在 `src/canvas/renderer/CanvasView.tsx` 引入 `marqueeRef` 镜像同步更新，消除同批处理指针丢框选
- [x] 2.2 在 `src/canvas/__tests__/canvas-polish.test.tsx` 补充同批处理连续指针框选单测
- [x] 2.3 加固 `e2e/specs/f1-canvas-authoring.spec.ts` `@F1.4` 动态包围盒框选与可见性断言

## 3. 全量校验与交付

- [x] 3.1 通过 `openspec validate --all --strict`、`lint`、`format:check`、`typecheck`、`npm test`、`build`、`build:server`、`eval:mock`、`test:matrix` 与 `f1-canvas-authoring.spec.ts --repeat-each=5`
- [x] 3.2 勾选全部任务、推送分支并创建关联 `#180` 的 PR
