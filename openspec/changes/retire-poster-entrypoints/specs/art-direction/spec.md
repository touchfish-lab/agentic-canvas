## REMOVED Requirements

### Requirement: 视觉方向与研究简报
**Reason**: 按 #194 决策下线海报场景的界面与工具入口，`artDirection` 不再通过 `create_scene` / `SceneEditor` 对模型和界面暴露；排版引擎与推断代码保留备用。
**Migration**: 不再由模型或界面入口驱动海报视觉方向配置。

### Requirement: Display Typography Presets
**Reason**: 按 #194 决策随海报入口一起下线，字体预设引擎代码保留备用。
**Migration**: 无。

### Requirement: 构图与标题质感
**Reason**: 按 #194 决策随海报入口一起下线，构图与质感排版代码保留备用。
**Migration**: 无。

### Requirement: 文案驱动的默认风格
**Reason**: 按 #194 决策随海报入口一起下线，`inferStyle.ts` 代码保留备用。
**Migration**: 无。
