## Context
已有 LiquidGlass 滤镜之外叠加主题底色，工具和发送还有独立渐变。
## Goals / Non-Goals
透明按钮共用中性边缘，不改变画布文档、品牌图案和语义警示。
## Decisions
复用 LiquidGlass 的折射和高光，关闭默认染色。选中位置用跟随的中性明暗层和轮廓表达。
## Risks / Trade-offs
背景过于复杂会影响对比度。保留外层工具岛的模糊、减少透明度时的实色回退及焦点轮廓。
