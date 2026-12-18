/** #362 原始场景及截图见 evidence/szzk-regression-20261216（92986d45）。
 * 按原图复建相对位置、端点、分支与容器，尺寸归一化，忽略工具栏及与规则无关的装饰文本。
 */
import {
  createEmptyCanvasDocument,
  type CanvasDocument,
  type CanvasElement,
  type ShapeElement,
  type ConnectorElement,
  type TextElement,
} from '../../../shared/element'
export function makeShape(
  id: string,
  text: string,
  x: number,
  y: number,
  sceneId?: string,
): ShapeElement {
  return {
    id,
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x, y },
    size: { width: 160, height: 80 },
    text,
    style: {},
    ...(sceneId === undefined ? {} : { sceneId }),
  }
}

export function makeText(
  id: string,
  text: string,
  x: number,
  y: number,
  sceneId?: string,
): TextElement {
  return {
    id,
    type: 'text',
    position: { x, y },
    size: { width: 320, height: 60 },
    text,
    style: {},
    ...(sceneId === undefined ? {} : { sceneId }),
  }
}

export function makeConnector(id: string, fromId: string, toId: string): ConnectorElement {
  return {
    id,
    type: 'connector',
    fromId,
    toId,
    position: { x: 0, y: 0 },
    size: { width: 1, height: 1 },
    style: { arrowEnd: true },
  }
}

export function makeDoc(elements: readonly CanvasElement[]): CanvasDocument {
  const dict: Record<string, CanvasElement> = {}
  for (const element of elements) dict[element.id] = element
  return { ...createEmptyCanvasDocument(), elements: dict }
}

function node(id: number, text: string, x: number, y: number, diamond = false): ShapeElement {
  return { ...makeShape(String(id), text, x, y), shapeKind: diamond ? 'diamond' : 'rectangle' }
}
function edge(a: number, b: number, text = '') {
  return { ...makeConnector(a + '-' + b, String(a), String(b)), text }
}
export function loginFlow(retry: string) {
  return [
    node(0, '打开 App', 330, 40),
    node(1, '已登录?', 330, 190, true),
    node(5, '进入首页', 160, 350),
    node(2, '输入手机号', 500, 350),
    node(3, '输入验证码', 330, 500),
    node(4, '校验通过?', 330, 660, true),
    edge(0, 1),
    edge(1, 5, '是'),
    edge(1, 2, '否'),
    edge(2, 3),
    edge(3, 4),
    edge(4, 5, '是'),
    edge(4, 3, retry),
  ]
}
export const regressions: {
  name: string
  elements: CanvasElement[]
  expected: [string, string[]][]
}[] = [
  {
    name: 'V2拓展17',
    elements: [
      node(0, '试用中', 30, 240),
      node(1, '已生效', 350, 240),
      node(2, '扣款宽限期', 670, 240),
      node(3, '已冻结', 670, 460),
      node(4, '已取消', 350, 460),
      node(5, '退款吊销', 350, 30),
      edge(0, 1, '首次扣款成功'),
      edge(0, 4, '主动取消'),
      edge(1, 2, '扣款失败'),
      edge(2, 1, '补扣成功'),
      edge(2, 3, '宽限到期'),
      edge(3, 1, '续费解冻'),
      edge(1, 4, '取消续费'),
      edge(4, 1, '重新订阅'),
      edge(1, 5, '退款成功'),
      edge(3, 4, '冻结超时'),
    ],
    expected: [],
  },
  {
    name: 'V3新增04',
    elements: [
      ...['开始', '输入手机号', '发送验证码', '校验验证码', '设置密码', '注册成功'].map(
        (label, i) => node(i, label, 260, 30 + 140 * i, i === 3),
      ),
      edge(0, 1),
      edge(1, 2),
      edge(2, 3),
      edge(3, 2, '校验失败'),
      edge(3, 4, '校验通过'),
      edge(4, 5),
    ],
    expected: [],
  },
  { name: 'V3新增12', elements: loginFlow('最多重试 5 次'), expected: [] },
  {
    name: 'V3新增11',
    elements: [
      { name: '符号主义', years: [1956, 1958, 1972, 1986, 1997], x: 40 },
      { name: '连接主义复兴', years: [2006, 2012, 2016], x: 1050 },
      { name: '大模型时代', years: [2017, 2020, 2022, 2025], x: 1680 },
    ].flatMap(({ name, years, x }, i) => {
      return [
        {
          ...makeShape('frame' + i, name, x, 40),
          size: { width: 40 + years.length * 190, height: 200 },
          style: { fill: ['#dce7ff', '#dbf8f5', '#ffeec9'][i]! },
        },
        ...years.map((year, j) =>
          makeShape(
            i + '-' + j,
            year + (year === 1997 ? ' 深蓝取胜' : ' 里程碑'),
            x + 30 + j * 190,
            120,
          ),
        ),
      ]
    }),
    expected: [],
  },
  {
    name: 'V2日常20',
    elements: [
      makeShape('food', '主料\n番茄、牛腩', 35, 35),
      makeShape('spice', '调料\n盐、生抽', 50, 140),
      ...['牛腩焯水', '番茄去皮', '炒出红汁', '加水煮沸', '砂锅小火慢炖', '调味收汁', '出锅'].map(
        (label, i) => node(i, label, 50 + i * 230, i ? 260 : 285),
      ),
      ...Array.from({ length: 6 }, (_, i) => edge(i, i + 1)),
    ],
    expected: [],
  },
  {
    name: 'V2日常28',
    elements: [
      ...[
        ['时点', '事项', '责任人'],
        ['今天下班前', '催法务拿客户 Logo 授权', '小张'],
        ['周五前', '完成首页首屏视觉稿', '小王'],
        ['周末前', '调通报名表单接口', '老李'],
        ['周一', '介入联调', '测试'],
        ['下周三', '发布新版落地页', '团队'],
      ].flatMap((row, i) =>
        row.map((label, j) => {
          const width = j === 1 ? [130, 260, 192, 164, 132, 156][i]! : 124
          return {
            ...node(3 * i + j, label, 150 + j * 300 - width / 2, 40 + 100 * i),
            size: { width, height: 54 },
          }
        }),
      ),
      edge(4, 16, '阻塞上线'),
    ],
    expected: [],
  },
]
