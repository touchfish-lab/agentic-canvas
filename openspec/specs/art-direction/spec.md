# art-direction Specification

## Purpose

定义海报视觉方向的契约:research_brief 把海报任务拆成事实/照片/环境/风格四类 query,产出可持久化的 artDirection(配色/字体/图片调色)并随 SceneSpec 持久化;驱动 create_scene 的背景、强调色、构图与标题质感。提供至少 6 套 display 字体模板、5 种构图与 3 种标题填充;未显式提供 artDirection 时按文案推断默认风格。

## Requirements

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

### Requirement: 构图与标题质感

artDirection 必须（MUST）支持 left/center/right/split/bottom 五种构图与 solid/gold/silver 三种标题填充；SFC 校验必须接受全部六套 typography 值。

#### Scenario: 居中金色标题
- **WHEN** artDirection={composition:'center'|'split', titleFill:'gold', typography:'sports'}
- **THEN** 标题居中、88px、金色渐变，保存并重排成功

### Requirement: 文案驱动的默认风格

未显式提供 artDirection 时，create_scene/reflow_scene 必须（MUST）按标题/副标题/要点推断视觉风格；显式字段必须（MUST）覆盖推断值。

#### Scenario: 赛事文案
- **WHEN** 标题含 PGL Major/决赛/战队
- **THEN** 推断 sports + bottom

#### Scenario: 电影文案
- **WHEN** 标题含 命运/宿命/破咒
- **THEN** 推断 cinematic + center + gold
