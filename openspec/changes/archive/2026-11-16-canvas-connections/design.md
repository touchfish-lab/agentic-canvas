# 画布连接设计

## 交互状态

CanvasView 在现有 `drag` 之外增加 `connect` 状态：

```ts
interface ConnectState {
  fromId: string
  fromAnchor: 'top' | 'right' | 'bottom' | 'left'
  start: Point
  current: Point
  targetId?: string
}
```

- 选中节点的四边中点渲染连接点；
- 连接点 pointerdown 进入 connect，不进入 drag/resize；
- pointermove 更新预览点并做目标命中；
- pointerup 命中另一个 text/shape 时回调 `onConnect`，否则取消；
- Escape 或 pointercancel 取消。

## 锚点

- 起点使用用户按下的连接点；
- 终点使用与起点相反的锚点（如右 → 左）；
- 两端写入 connector 的 `fromAnchor` / `toAnchor`；
- 端点位置由 `computeAnchorPoint` 实时计算，元素移动后自动跟随。

## 路径

新增纯函数 `computeConnectorPathPoints`：

1. 根据锚点确定起点/终点；
2. 每个端点先沿锚点方向外扩一个间距；
3. 使用水平/垂直中线和肘点生成正交折线；
4. 渲染层把折线的内部拐角转成圆角 `Q` 曲线；
5. 连线标签使用路径中点附近的位置，保持白描边。

第一版不做障碍物避让；先保证“不穿过两端节点”和“节点移动后跟随”。

## 组件边界

- CanvasView 只负责交互与预览，创建元素通过 `onConnect` 交给 App；
- App 构造 connector 元素并提交一条 `buildUserCreateTransaction`；
- 渲染层只消费元素，不直接写 store；
- 撤销/重做继续复用事务级撤销，无需特殊路径。

## 非目标

- 拖动已有连线端点重连；
- 障碍物 A*；
- 自动布局；
- 连接点拖拽时多选。
