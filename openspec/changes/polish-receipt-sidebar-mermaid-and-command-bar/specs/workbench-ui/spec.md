## ADDED Requirements

### Requirement: 改动回执审阅面板支持分类筛选与详情自动展开
改动回执审阅面板中的「新增 / 修改 / 删除」统计胶囊 SHALL 支持点击切换分类筛选（再次点击恢复全部），点击「详情」定位右侧执行记录轮次时目标轮次卡片 SHALL 自动展开显示执行明细，且「已撤回」状态标签 SHALL 单行展示不换行。

#### Scenario: 点击分类胶囊筛选审阅条目
- **WHEN** 审阅面板同时包含新增与修改条目，用户点击「修改」统计按钮
- **THEN** 审阅列表仅展示修改分组；再次点击「修改」后恢复显示全部分组

#### Scenario: 点击详情自动展开目标执行轮次
- **WHEN** `AgentPanel` 收到新的 `focusedEpisode` 定位请求
- **THEN** 对应 `EpisodeExecutionGroup` 自动展开为 `data-expanded="true"`

### Requirement: 左侧导航折叠态保留全局搜索入口
当左侧工作区导航处于折叠态（`collapsed === true`）时，SHALL 保留图标化的全局搜索按钮，点击可打开命令面板。

#### Scenario: 折叠态点击全局搜索按钮
- **WHEN** `Sidebar` 处于 `collapsed === true` 状态且传入 `onOpenCommandPalette`
- **THEN** 渲染图标化搜索按钮，点击后调用 `onOpenCommandPalette`
