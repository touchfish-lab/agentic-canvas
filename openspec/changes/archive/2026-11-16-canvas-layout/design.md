# 画布布局设计

## 原则

```text
模型负责内容
布局引擎负责几何
store 负责不变量
```

模型不提供 position/size，避免一次性输出造成不可控排版。

## SceneSpec

```ts
interface ProductMindmapSpec {
  template: 'product-mindmap'
  title: string
  subtitle?: string
  intro?: string
  root: string
  branches: { label: string; detail?: string }[]
  specs: { label: string; value: string }[]
  suitableFor?: string
  conclusion?: string
}
```

`intro` 是说“是什么”，`specs` 是参数，`suitableFor` 是人群/定位，语义不混用。

## 布局

固定画布 1200×800：

- 标题区 y=40，副标题 y=88；
- 左侧根节点圆 + 分支卡片；
- 分支数 2–8，纵向均分，限制在安全区内；
- 右侧参数卡 x=680 / 464×620；
- 参数行固定 40px 行高，结论胶囊在参数卡内部；
- 连线从根节点右锚点到分支左锚点。

## 占位符策略

没有可靠资料时:

- 不生成整屏“待确认/未知/暂无”;
- 先向用户要产品链接/资料;
- 或只生成已确认部分;
- `validateSceneSpec` 直接拒绝占位参数值。

## 数据稳定性

- `validateSceneSpec`：空标题、重复分支、越界数量直接拒绝；
- `validateSceneLayout`：边界、ID 唯一、connector 引用、节点重叠；
- `create_scene` 生成一条 agent 事务；
- 场景与已有元素重叠时整场拒绝，不覆盖旧内容；
- 失败路径不产生事务、不写 store。

## 非目标

- 自动布局所有用户元素；
- A* 避让；
- 场景替换/重排当前已有画布；
- 由模型直接选坐标。
