## ADDED Requirements

### Requirement: 视觉方向与研究简报

系统必须（MUST）提供 `research_brief`，把海报任务拆成事实、照片、环境、风格四类 query，并返回可持久化的 artDirection（配色/字体/图片调色）。

editorial-poster 必须（MUST）接受 artDirection，并用其驱动背景、强调色、文字色、字体和照片调色；artDirection 必须（MUST）随 SceneSpec 持久化。

#### Scenario: 电影感赛事海报

- **WHEN** Agent 调用 research_brief 后，将返回的 artDirection 传给 create_scene
- **THEN** 海报使用对应金色强调色、电影感调色和 display 字体，重排后视觉方向保持不变

### Requirement: Display Typography Presets

系统必须（MUST）提供至少 6 套海报字体模板（display/sports/condensed/cinematic/serif/tech），并随 artDirection 持久化；模板至少控制字体栈、字重、字距、描边和阴影。

#### Scenario: 体育海报
- **WHEN** artDirection.typography = sports
- **THEN** 标题使用粗黑窄体、紧字距和深色描边/投影
