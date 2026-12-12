## REMOVED Requirements

### Requirement: 8 套主题、炫彩展示页、专注无界模式与就地 AI 微调的真机 E2E 回归覆盖
**Reason**: 展示页已下线，微调并入统一指令栏。
**Migration**: 替换展示页相关 F2.9 和 F9.9，以 F8.6 和 F8.7 覆盖新增配置行为。

## ADDED Requirements

### Requirement: 工作台主题与服务商设置真机回归

真机 Playwright E2E 功能追踪矩阵 SHALL 覆盖 69 项能力，保持 100% 映射。

#### Scenario: 切换主题及专注模式
- **WHEN** 运行 F2.8、F2.10、F4.9
- **THEN** 主题与 SVG 导出一致，专注模式还原原有布局，选中元素可通过统一指令栏提交微调

#### Scenario: 多服务商及搜索开关
- **WHEN** 运行 F8.6 和 F8.7
- **THEN** 两个档案间切换后刷新保留所选模型，关闭免密钥搜索后刷新保持关闭
