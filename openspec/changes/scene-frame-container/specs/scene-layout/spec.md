## ADDED Requirements

### Requirement: Scene Frame 轻量容器与归属边界呈现

结构化场景必须（MUST）在画布上呈现轻量 Frame，包含场景标题、细边框与「重排」按钮（`scene-frame` / `scene-frame-reflow`），包围盒必须（MUST）由仍归属该场景的子元素实时派生并随归属元素变化自动更新。Frame 必须（MUST）是独立渲染叠加层，不得（MUST NOT）带 `data-element-id`、不得（MUST NOT）参与选中 / 框选 / 命中测试、不得（MUST NOT）出现在 SVG / PNG 导出结果中。

#### Scenario: 一句话生成导图后出现包围全部场景元素的 Frame

- **WHEN** 用户通过 `create_scene` 生成一张结构化导图
- **THEN** 画布出现带标题的 `scene-frame`，其包围盒包含全部归属子元素，且不含任何 `data-element-id`

#### Scenario: Frame 编辑态不进入导出

- **WHEN** 画布显示 Scene Frame 时导出 SVG 与 PNG
- **THEN** 两份结果均不含 Frame 叠加层节点，元素几何与文本内容与画布元素一致

### Requirement: 框内一键重排仅作用于归属元素

Frame 的「重排」按钮必须（MUST）复用既有 `reflow_scene` 能力，只替换 `sceneId` 仍等于该场景 ID 的子元素；已解绑的自由图元不得（MUST NOT）被移动，只可参与既有重叠冲突检查。

#### Scenario: 拖出节点后重排保留手绘位置

- **WHEN** 用户把一个归属节点拖出 Frame 解绑后点击「重排」
- **THEN** 该节点坐标不变、框内其余节点按确定性布局引擎重排
