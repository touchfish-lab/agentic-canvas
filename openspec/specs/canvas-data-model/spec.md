# canvas-data-model Specification

## Purpose

定义画布文档的数据模型契约:文本、图形、连线三类元素统一建模,connector 以元素 ID(而非坐标)引用两端,CanvasDocument 可 JSON 序列化并通过 schemaVersion 支持版本兼容迁移。保证画布数据可持久化、刷新可恢复、可跨版本演进。

## Requirements

### Requirement: 三类画布元素
画布数据模型必须(SHALL)支持三种元素类型:文本(text)、图形(shape)、连线(connector)。每种元素必须(MUST)包含唯一 `id`、`type`、位置(`position`)、尺寸(`size`)与样式(`style`)字段;文本内容字段 `text` 对 text 与 shape 元素必填,对 connector 可选(连线无标签时为空)。

#### Scenario: 创建文本元素
- **WHEN** 通过工具或用户交互创建一个文本元素
- **THEN** store 中生成一条包含唯一 `id`、`type: "text"`、位置、尺寸、文本与样式字段的元素记录

### Requirement: connector 以元素 ID 引用
连线元素必须(MUST)通过被连接元素的 `id` 引用两端,禁止以绝对坐标直接表示端点;当被连接元素位置变化时,连线端点必须(MUST)随之重算。

#### Scenario: 移动被连接元素
- **WHEN** 一个被 connector 引用的元素发生位置变化
- **THEN** connector 的渲染端点根据该元素新位置重算,无需修改 connector 自身的引用

#### Scenario: 删除被连接元素
- **WHEN** 删除一个被 connector 引用的元素
- **THEN** 相连的 connector 按数据模型定义的级联规则一并处理,画布中不得残留悬挂引用

### Requirement: CanvasDocument 可序列化
画布文档必须(MUST)可序列化为 JSON 且可反序列化还原,序列化往返(round-trip)后数据一致。文档必须(MUST)包含 `schemaVersion` 字段。

#### Scenario: 序列化往返
- **WHEN** 将当前画布文档序列化为 JSON 再反序列化
- **THEN** 还原后的文档与原文档在元素集合、字段值上完全一致

### Requirement: schemaVersion 版本兼容
加载持久化数据时,系统必须(MUST)依据 `schemaVersion` 处理历史格式:可升级的旧格式执行迁移,无法识别的版本必须(MUST)给出明确错误提示,禁止导致画布崩溃或静默丢数据。

#### Scenario: 加载可识别的旧版本
- **WHEN** 持久化数据携带一个可升级的历史 `schemaVersion`
- **THEN** 系统执行迁移后正常加载画布内容

#### Scenario: 加载损坏数据
- **WHEN** 持久化数据损坏或携带无法识别的 `schemaVersion`
- **THEN** 系统给出明确错误提示并以空画布或备份恢复,画布保持可用
