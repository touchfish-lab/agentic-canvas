## Context
#324  修复多选排版（MultiLayoutPopover）受标题牵引撑爆视口、拍平多维结构、弹窗遮挡不收起及撤销后归属统计失真
## Goals / Non-Goals
遵循 #324 的验收范围，保持共享类型兼容。
## Decisions
先区分标题和主体再排版。Shift 连续操作维持菜单，撤销需恢复原归属。
## Risks / Trade-offs


- 前置 issue：关联产品体验总专项 #238；与 #295（`szzhangkkk` 负责的多选排版新增按连线流向分层排版）同涉 `MultiLayoutPopover.tsx` / `layoutHelpers.ts`，开工前请对齐 #295 合入顺序以避免冲突。
- 是否被阻塞：否

