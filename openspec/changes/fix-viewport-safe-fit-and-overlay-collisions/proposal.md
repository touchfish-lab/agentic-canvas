## Why
#326  修复「适应 / 恢复可读缩放」未扣除周边工具栏与抽屉安全区导致的裁切偏角，消除多处浮层互挡与全选 @ 标签撑爆
## What Changes
按舞台剩余空间计算缩放和平移。浮层尺寸动态变化时以实测边界为准。
## Capabilities
### New Capabilities
- workbench-safe-area:  修复「适应 / 恢复可读缩放」未扣除周边工具栏与抽屉安全区导致的裁切偏角，消除多处浮层互挡与全选 @ 标签撑爆
## Impact


- 要新增或修改的文件 / 模块 / 接口：
  - `src/app/viewportFit.ts`、`src/app/App.tsx`：
    - 计算画布舞台真实安全边距 `SafeViewportInsets`（动态叠加：左侧 `FloatingToolbar` 宽度 + 间距约 `72~84px`、顶部 `zoom-controls` / `selection-toolbar` 高度约 `64px`、底部可见 `CanvasCommandBar` 或 `ChangeReceipt` 高度约 `88~120px`、右侧抽屉打开时的宽度）；
    - 修复 `computeFitViewport` 在扣除安全边距后的居中与缩放计算（彻底解决场景 02 R2 上方空 35% 且左右裁切的偏移 Bug）；
    - 当右侧抽屉展开/收起且用户尚未手动自由漫游离开适配态时，平滑重算居中视口；
    - 修复「恢复可读缩放（readable zoom）」的镜头锚点：优先聚焦到画布元素群包围盒的**视觉重心或首屏入口/标题顶部居中区域**，不再把用户丢在 90% 空白的左上角边缘。
  - `src/app/ui/CanvasStageOverlays.tsx`、`src/app/ui/ShortcutsHelp.tsx`、`src/app/ui/SelectionToolbar.tsx`、`src/app/ui/HealthCapsule.tsx`、`src/app/ui/ChangeReceipt.tsx`、`src/app/styles/`：
    - 建立画布四角/中轴浮层占位互斥规则：
      - 快捷键轻提示条避开左上角缩放胶囊区（如移至顶部缩放胶囊下方独立留白流，或底部非遮挡安全位，绝不压盖 `恢复可读缩放` 按钮）；
      - 当 `SelectionToolbar` 可见且视口可用宽度不足以并排容纳 `HealthCapsule` 时，自动避让（例如 `HealthCapsule` 临时下移/移至右下角小地图上方安全槽位，或错层排布），彻底杜绝 `selection-toolbar` 与 `health-capsule` 横向重叠；
      - 协调底部 `ChangeReceipt` 与收起态 `AI 指令 ^` 胶囊的间距，防止互相或与画布底缘撞车。
  - `src/agent/panel/ContextComposerBar.tsx`（`ContextChipsRail`）：
    - 当 `selectionElements.length > 3` 时，不再平铺渲染 59 个独立芯片，改为渲染单个紧凑摘要芯片 `已选 N 项`（支持点击展开轻量预览列表或点击 `×` 一键忽略全部选区引用），与右侧抽屉保持一致且绝不撑爆截断。
  - 对应单测：`src/app/__tests__/viewportFit.test.ts`、`src/app/ui/__tests__/`、`src/agent/panel/__tests__/`。
- 明确不做（non-goals）：
  - 不改动 `src/shared/` 公共类型；
  - 不修改深浅主题配色方案；
  - 不修改画布渲染器内部 LOD 与文本排版算法（由 Issue 1 覆盖）。

