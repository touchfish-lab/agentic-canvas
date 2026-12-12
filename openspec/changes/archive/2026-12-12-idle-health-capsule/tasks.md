# Tasks: idle-health-capsule (#196)

- [x] 创建并校验 OpenSpec change `idle-health-capsule`
- [x] 实现 `src/app/ui/useIdle.ts`（含 `pointerdown` / `pointermove(buttons>0)` / `keydown` / `activitySignal` / `paused`）
- [x] 实现 `src/app/ui/HealthCapsule.tsx` 与 `workbench.css` 胶囊样式
- [x] 扩展 `CanvasCommandBarHandle.submitWithSkillAndMentions` 仅按指定元素与技能发送修复指令
- [x] 在 `src/app/App.tsx` 挂载右下角静默体检胶囊，并删除顶栏体检按钮、角标、弹层、窄窗菜单项与命令面板 `cmd-health`
- [x] 补齐 `useIdle`、`HealthCapsule` 单元测试并更新受影响的单测 / E2E / Feature Matrix，运行全部校验与 Playwright E2E
