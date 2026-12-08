# Design: 字号阶梯与可读性下限

## 1. 阶梯取值

| 变量 | 取值 | 用途 |
| --- | --- | --- |
| `--fs-micro` | 12px | 12px 下限：徽标、角标、极短标签 |
| `--fs-caption` | 12px | 次要说明、提示、元信息 |
| `--fs-caption-lg` | 13px | 稍大的次要文字（品牌名、小标签） |
| `--fs-body` | 14px | 正文：消息气泡、说明段落、输入框 |
| `--fs-title` | 16px | 小标题 |
| `--fs-heading` | 20px | 区块标题 |
| `--fs-display` | 28px | 页面主标题 |

变量定义在 `styles.css` 的 `:root`（与既有的颜色变量同一作用域），8 套预设都继承，不需要在 `themes.css` 里重复定义。

## 2. 替换规则

按「就近向上取整」映射：8 / 8.5 / 9 / 9.5 / 10 / 10.5 / 11 / 11.5 / 12 → `--fs-caption`（12px）；12.5 / 13 / 13.5 → `--fs-caption-lg`；14 / 14.5 → `--fs-body`；15 / 16 / 17 → `--fs-title`；18 / 20 → `--fs-heading`；26 及以上 → `--fs-display`。

一次替换 303 处，之后三张样式表里没有小于 12px 的直接取值。

## 3. 正文 14px

`.agent-text`（Agent 回复）、`.user-bubble`（用户消息）、`.thinking-body`（思考过程）按「正文」处理，取 `--fs-body`。它们原先与次要说明共用 12px 档，是 issue 点名「正文类文字 ≥ 14px」的直接对象。

## 4. 字号变大后的容器约束

- `.viewport-btn`：原先固定 `height: 24px`，12px 文字（行高约 16px 加内边距）会溢出被裁——1024 宽下「适应 / 归因」只剩半截。改为 `min-height: 24px`，高度随内容增长。
- `.viewport-text-btn`：上下留 2px、不换行。
- 侧栏品牌名与副标题、搜索按钮的提示文字：`overflow: hidden` + `text-overflow: ellipsis` + `white-space: nowrap`，窄侧栏下用省略号收尾而不是换行堆成两行。
- `.sidebar-search-btn kbd`：`flex: 0 0 auto`，快捷键徽标不参与收缩。

这些约束都基于「文字不许被截断或换行」，而不是靠缩小字号或隐藏内容来「放下」。

## 5. 就地编辑框的占位提示色

`::placeholder` 不能写行内样式，因此由组件按当前画布主题算一个达标的颜色、经 CSS 变量传给样式规则：

```css
.inline-text-editor::placeholder {
  color: var(--inline-editor-placeholder, rgb(117, 117, 117));
  opacity: 1; /* Firefox 默认给 placeholder 加透明度，会把对比度再拉低 */
}
```

颜色计算在新模块 `src/canvas/interactions/placeholderColor.ts`：从主题墨色出发，按 0.55 → 1.0 的透明度向纸面色混合，取第一个对比度 ≥ 4.5:1 的取值；墨色本身不达标时（极端配色）退回墨色。附带导出 `contrastRatio` / `parseColor` 供测试与真机用例复用。

## 6. 为什么不动画布内的文字

节点文字、元素上的「我 / AI」归因角标、连线标签都属于画布内容：字号由元素自身样式决定、随画布缩放变化，也是 SVG / PNG 导出的一部分。把它们的字号提高会改变导出结果，且与「画布 = 用户的内容」这一语义冲突。issue 把它明确列为 non-goal，真机用例也按 tag 过滤掉了 `svg` 内的文本。

## 7. 测试策略

- 真机 `@F9.6` 五条：起始页（8 套预设）、工作区三个右侧标签（8 套预设）、全屏对话页 + 命令面板 + 帮助面板 + 主题选择器 + 展示页、就地编辑框占位色（8 套预设）、三种窗口宽度无横向溢出。
- 断言口径：字号一律读计算样式（`getComputedStyle(el).fontSize`）。不用像素高度推断字号——GitHub CI 跑在 Linux 上，字体度量与本地 Windows 不同（第 2 波曾有一条「计数高度 ≤ 文字行高 + 1」的断言因此在 CI 上失败）。
- 正文 14px 的抽样：从 `collectVisibleTextFontSizes` 的样本里按 class 过滤 `agent-text` / `agent-message` / `exec-detail`，要求至少有一段且都不小于 14px。
- 占位色：对 `getComputedStyle(editor, '::placeholder').color` 与编辑框底色实测，8 套预设逐一断言 ≥ 4.5:1。

## 8. 已知取舍

- 不做用户可调字号：字号阶梯是一组固定值，将来若需要缩放，只需在 `:root` 上按比例改这七个变量。
- 极窄的界面（如 1024 宽的侧栏）靠省略号而不是换行处理文字溢出——这是刻意的：换行会把两行文字堆进原本一行的位置，观感比截断更差。
