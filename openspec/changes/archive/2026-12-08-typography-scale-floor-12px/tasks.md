# 任务清单：typography-scale-floor-12px

> 关联 Issue：#148 · 负责人：`SummerOneTwo` · E2E 功能点：`F9.6`

## 1. OpenSpec 规格先行

- [x] 1.1 创建 `typography-scale-floor-12px` 工件（proposal / specs / design / tasks + `.openspec.yaml`）
- [x] 1.2 规格增量（`workbench-ui`）覆盖 issue 全部五条验收标准

## 2. 字号阶梯

- [x] 2.1 `:root` 新增七级字号变量，8 套预设共用
- [x] 2.2 三张样式表共 303 处 `font-size` 改为消费变量，不再有小于 12px 的直接取值
- [x] 2.3 消息正文（`.agent-text` / `.user-bubble` / `.thinking-body`）提到 `--fs-body`（14px）

## 3. 字号变大后的容器约束

- [x] 3.1 视口条按钮由固定高度改为最小高度，1024 宽下「适应 / 归因」不再被裁切
- [x] 3.2 侧栏品牌名与副标题、搜索提示改为省略号收尾
- [x] 3.3 快捷键徽标不参与收缩

## 4. 对比度

- [x] 4.1 新增 `placeholderColorFor()`，按画布主题现算占位提示色
- [x] 4.2 `.inline-text-editor::placeholder` 消费该颜色并取消 Firefox 的默认透明度
- [x] 4.3 8 套预设下占位提示对比度均 ≥ 4.5:1

## 5. 测试与门禁

- [x] 5.1 真机 `@F9.6` 五条（起始页 / 工作区三标签 / 对话页与各浮层 / 占位色 / 三种窗口宽度）
- [x] 5.2 `e2e/helpers/feature-matrix.ts` 登记 `F9.6`
- [x] 5.3 全量 F9 回归 123 条通过（字号放大未破坏前面 22 条的验收）
- [x] 5.4 完整门禁全部通过
