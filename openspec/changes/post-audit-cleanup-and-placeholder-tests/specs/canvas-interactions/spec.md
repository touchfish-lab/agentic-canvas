## ADDED Requirements

### Requirement: 占位提示色计算须具备纯函数单元测试并锁定异常回退分支
`src/canvas/interactions/placeholderColor.ts` 的 `parseColor`、`contrastRatio` 与 `placeholderColorFor` MUST 由独立 Vitest 单元测试文件 `src/canvas/interactions/__tests__/placeholderColor.test.ts` 覆盖，显式验证 8 套主题预设的可读性下限与全部回退分支。

#### Scenario: 全部 8 套主题预设的占位提示色均满足 4.5:1 对比度
- **WHEN** 单元测试遍历 `THEME_PRESETS` 中全部 8 套主题预设的 `(canvas.textColor, canvas.background)` 调用 `placeholderColorFor`
- **THEN** 每个返回值均为合法的 `#rrggbb` 颜色字符串，且其与对应 `canvas.background` 的 `contrastRatio` 不低于 `4.5`

#### Scenario: 颜色解析失败或墨色本身对比度不足时原样回退
- **WHEN** `placeholderColorFor` 接收到无法解析的颜色字符串，或接收到与纸面对比度本身低于 `4.5:1` 的极低对比度墨色
- **THEN** 函数不抛异常，并原样返回传入的 `textColor`
