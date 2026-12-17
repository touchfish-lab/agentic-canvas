import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { createCanvasStore } from '../../src/canvas/store'
import { createBuiltinToolRegistry } from '../../src/tools/builtin'
import { createTempIdScope } from '../../src/tools/temp-id'
import { ganttFixture } from '../../src/canvas/layout/__tests__/ganttFixture'
import { ensureRightDrawerOpen, openSeededCanvasWorkspace } from '../helpers/workbench'

async function render(
  page: Page,
  input: Record<string, unknown>,
  revised?: Record<string, unknown>,
) {
  const store = createCanvasStore()
  const registry = createBuiltinToolRegistry()
  let serial = 0
  const ctx = {
    actorId: 'visual-audit',
    episode: 'visual-audit',
    store: { getDocument: () => store.getDocument(), apply: store.applyTransaction.bind(store) },
    tempIds: createTempIdScope(() => 'visual-scene-' + ++serial),
  }
  const result = await registry.execute(
    { callId: 'initial', toolName: input.elements ? 'create_elements' : 'create_scene', input },
    ctx,
  )
  if (!result.ok) throw new Error(result.message)
  if (revised) {
    const update = await registry.execute(
      {
        callId: 'revise',
        toolName: 'reflow_scene',
        input: { sceneId: result.affectedIds.at(-1), spec: revised },
      },
      ctx,
    )
    if (!update.ok) throw new Error(update.message)
  }
  await openSeededCanvasWorkspace(page, store.getSnapshot())
  await page.getByTestId('shortcuts-hint-close').click()
  await page.getByTestId('zoom-fit-btn').click()
  await page.evaluate(() => document.fonts.ready.then(() => {}))
  return page.locator('.canvas-frame [data-role="element-label"]')
}

async function inspect(page: Page, info: TestInfo, name: string) {
  for (const mode of ['fit', '100', '50', '25']) {
    if (mode === '100') await page.getByTestId('zoom-reset-btn').click()
    if (mode === '50' || mode === '25') {
      const clicks = mode === '50' ? 5 : 3
      for (let i = 0; i < clicks; i++) await page.getByTestId('zoom-out-btn').click()
      await expect(page.getByTestId('zoom-reset-btn')).toHaveText(mode + '%')
    }
    await page.screenshot({ path: info.outputPath(name + '-' + mode + '.png') })
    const issues = await page
      .locator('.canvas-frame [data-role="element-label"]')
      .evaluateAll((labels) => {
        const errors: string[] = []
        const rects = labels.map((label) => {
          const range = document.createRange()
          range.selectNodeContents(label)
          const ink = range.getBoundingClientRect()
          const box = label.getBoundingClientRect()
          if (
            ink.left < box.left - 1 ||
            ink.right > box.right + 1 ||
            ink.top < box.top - 1 ||
            ink.bottom > box.bottom + 1
          )
            errors.push('裁字 ' + label.textContent)
          return ink
        })
        rects.forEach((a, i) => {
          for (let j = 0; j < i; j++) {
            const b = rects[j]!
            if (a.right > b.left && b.right > a.left && a.bottom > b.top && b.bottom > a.top)
              errors.push(labels[i]!.textContent + ' 与 ' + labels[j]!.textContent + ' 相交')
          }
        })
        return errors
      })
    expect(issues, mode).toEqual([])
  }
}

test('@F2.13 七周五泳道甘特图在延期后保留周刻度、泳道和里程碑', async ({ page }, info) => {
  const initial = {
    ...ganttFixture,
    title: '移动端 App 改版 · 6 周交付计划',
    weeks: 6,
    lanes: ganttFixture.lanes.map((lane) => ({
      ...lane,
      tasks: lane.tasks.map((task) => ({
        ...task,
        start: task.start > 5 ? task.start - 1 : task.start,
        end: task.end > 4 ? task.end - 1 : task.end,
      })),
    })),
  }
  const labels = await render(page, initial, { ...ganttFixture })
  await expect(labels).toHaveCount(33)
  for (const value of ['W07', '全量发布', '服务端与数据'])
    await expect(labels.filter({ hasText: value })).toBeVisible()
  await inspect(page, info, 'gantt')
})

test('@F2.13 鱼骨图分六组，保留两个根因与独立验证便签', async ({ page }, info) => {
  const labels = await render(page, {
    template: 'mindmap',
    layout: 'fishbone',
    title: 'App 次日留存率下降归因',
    subtitle: '留存率从 40% 降至 28%，优先验证标红的两项假设',
    root: '次日留存率 28%',
    branches: [
      { label: '人 · 用户', children: [{ label: '新客意图偏弱' }, { label: '用户画像变化' }] },
      {
        label: '机 · 设备',
        children: [
          {
            label: '低端机启动崩溃',
            highlight: true,
            children: [{ label: '验证 · 按机型对比崩溃率' }],
          },
          { label: '首屏加载慢' },
        ],
      },
      { label: '料 · 内容', children: [{ label: '推荐内容重复' }, { label: '更新频率下降' }] },
      { label: '法 · 流程', children: [{ label: '注册增加步骤' }, { label: '引导跳过率高' }] },
      {
        label: '环 · 渠道',
        children: [
          {
            label: '新渠道流量激增',
            highlight: true,
            children: [{ label: '验证 · 分渠道复算留存' }],
          },
          { label: '推广活动结束' },
        ],
      },
      { label: '测 · 数据', children: [{ label: '埋点漏报' }, { label: '日期口径不同' }] },
    ],
  })
  await expect(labels.filter({ hasText: '验证 ·' })).toHaveCount(2)
  await expect(page.locator('.canvas-frame rect[fill="#FFF0EC" i]')).toHaveCount(2)
  await expect(page.locator('.canvas-frame [data-role="connector-line"]')).toHaveCount(34)
  await inspect(page, info, 'fishbone')
})
test('@F2.13 调岗后增长团队只归属 CPO，同级节点对齐', async ({ page }, info) => {
  function org(moved: boolean) {
    const growth = { label: '增长团队 · 4 人' }
    return {
      template: 'mindmap',
      layout: 'tree',
      title: '组织架构 · 40 人',
      root: 'CEO',
      branches: [
        { label: 'CTO', children: [{ label: '研发 · 10 人' }, { label: '平台 · 5 人' }] },
        {
          label: 'CPO',
          children: [
            { label: '产品 · 4 人' },
            { label: '设计 · 3 人' },
            ...(moved ? [growth] : []),
          ],
        },
        {
          label: 'COO',
          children: [
            { label: '运营 · 3 人' },
            { label: '渠道 · 2 人' },
            ...(moved ? [] : [growth]),
          ],
        },
        { label: 'CFO', children: [{ label: '财务 · 2 人' }, { label: '法务 · 2 人' }] },
      ],
    }
  }
  const labels = await render(page, org(false), org(true))
  await expect(labels.filter({ hasText: '增长团队' })).toHaveCount(1)
  const heights = await labels
    .filter({ hasText: /· [0-9]{1,2} 人$/ })
    .filter({ hasNotText: '组织架构' })
    .evaluateAll((items) => items.map((item) => item.getBoundingClientRect().top))
  expect(heights).toHaveLength(9)
  expect(new Set(heights).size).toBe(1)
  const cpo = await labels.filter({ hasText: 'CPO' }).boundingBox()
  const design = await labels.filter({ hasText: '设计' }).boundingBox()
  expect(design!.x + design!.width / 2).toBeCloseTo(cpo!.x + cpo!.width / 2, 0)
  await inspect(page, info, 'tree')
})

test('@F2.13 十二个事件按实际阶段分栏，脚注与标题不相交', async ({ page }, info) => {
  const events = [
    ['1956', '达特茅斯会议提出人工智能研究议程'],
    ['1958', 'LISP 语言诞生'],
    ['1966', 'ELIZA 模拟人机对话'],
    ['1972', '专家系统 MYCIN 开始研发'],
    ['1986', '反向传播推动多层网络训练'],
    ['1997', '长短期记忆网络问世'],
    ['2006', '深度信念网络推动深度学习复兴'],
    ['2012', 'AlexNet 刷新图像识别纪录'],
    ['2017', 'Transformer 引入自注意力架构'],
    ['2020', 'GPT-3 展示少样本学习能力'],
    ['2022', '对话式模型进入大众视野'],
    ['2025', '推理模型拓展复杂任务应用'],
  ].map(([year, detail], i) => ({
    year,
    detail,
    phase: ['符号主义', '连接主义复兴', '大模型时代'][Math.floor(i / 4)],
  }))
  const labels = await render(page, {
    template: 'timeline',
    title: '人工智能发展里程碑',
    subtitle: '1956 — 2025',
    events,
    note: '资料来源 · 历年公开论文与研究记录',
  })
  await expect(labels).toHaveCount(30)
  for (const [i, phase] of ['符号主义', '连接主义复兴', '大模型时代'].entries()) {
    const header = await labels.filter({ hasText: phase }).boundingBox()
    for (const { year } of events.slice(i * 4, i * 4 + 4)) {
      const box = await labels.filter({ hasText: new RegExp('^' + year + '$') }).boundingBox()
      expect(box!.x).toBeGreaterThan(header!.x)
      expect(box!.x + box!.width).toBeLessThan(header!.x + header!.width)
    }
  }
  await inspect(page, info, 'timeline')
})

test('@F9.11 窄屏展开抽屉后适应视图避开体检胶囊和工具浮层', async ({ page }, info) => {
  await page.setViewportSize({ width: 1024, height: 800 })
  await page.goto('/')
  await page.getByTestId('launcher-pill-flawed-order').click()
  await ensureRightDrawerOpen(page)
  await expect(page.getByTestId('health-capsule')).toBeVisible()
  await page.getByTestId('zoom-fit-btn').click()
  await expect(page.getByTestId('health-capsule')).toBeVisible()
  await page.screenshot({ path: info.outputPath('narrow.png') })
  await expect
    .poll(() =>
      page.evaluate(() => {
        const overlays = Array.from(
          document.querySelectorAll(
            '.health-capsule,.canvas-minimap,.workbench-drawer,.floating-toolbar,.zoom-pill,.canvas-command-bar',
          ),
          (node) => node.getBoundingClientRect(),
        )
        return Array.from(
          document.querySelectorAll('.canvas-frame [data-layer="nodes"] [data-element-id]'),
        ).filter((node) => {
          const a = node.getBoundingClientRect()
          return overlays.some(
            (b) =>
              b.width &&
              b.height &&
              a.right > b.left &&
              b.right > a.left &&
              a.bottom > b.top &&
              b.bottom > a.top,
          )
        }).length
      }),
    )
    .toBe(0)
})

test('@F2.13 长二级节点保留多行行动与首月指标', async ({ page }, info) => {
  const detail =
    '邀请播客主内测\n整理 Whisper 转录样例\n发布 FFmpeg 自动去气口对比\n回访 WebSocket 协作用户\n首月目标 30 位创作者'
  const labels = await render(page, {
    template: 'mindmap',
    title: 'AI 播客剪辑工具冷启动',
    root: '独立开发者',
    branches: [
      { label: '获客渠道', children: [{ label: '创作者社群', detail }, { label: '产品发布页' }] },
      { label: '核心功能', children: [{ label: '语音转写' }, { label: '实时协作' }] },
    ],
  })
  await page.getByTestId('zoom-reset-btn').click()
  await expect(labels.filter({ hasText: '首月目标' })).toContainText(detail)
  await page.getByTestId('zoom-fit-btn').click()
  await inspect(page, info, 'podcast')
})

test('@F4.1 嵌套读书卡片给多行标题保留独立空间', async ({ page }, info) => {
  const labels = await render(page, {
    autoSize: true,
    elements: [
      {
        kind: 'shape',
        shapeKind: 'rectangle',
        text: '微习惯与身份认同\n每天进步 1%',
        position: { x: 40, y: 40 },
        size: { width: 540, height: 240 },
      },
      {
        kind: 'shape',
        shapeKind: 'rectangle',
        text: '环境设计 · 今晚就能落实',
        position: { x: 60, y: 60 },
        size: { width: 500, height: 180 },
      },
      {
        kind: 'shape',
        text: '把手机放在卧室门外',
        position: { x: 84, y: 72 },
        size: { width: 200, height: 56 },
      },
      {
        kind: 'shape',
        text: '把跑鞋放在门口',
        position: { x: 84, y: 150 },
        size: { width: 200, height: 56 },
      },
    ].map((card, i) => ({ ...card, tempId: 'tmp-book-' + i })),
  })
  await expect(labels).toHaveCount(4)
  await inspect(page, info, 'nested')
})

test('@F4.1 架构图长标识符与来源脚注在缩放后保留边界', async ({ page }, info) => {
  const labels = await render(page, {
    autoSize: true,
    layout: 'grid',
    columns: 2,
    elements: [
      { kind: 'text', text: '智能画布 · 事务与存储' },
      {
        kind: 'shape',
        text: 'Transaction\nAttributedTransactionOperationHistoryIndex\n写入元素、记录归属并提供撤销和恢复',
        size: { width: 180, height: 58 },
      },
      { kind: 'shape', text: 'Store\n订阅文档快照\n保留本地编辑记录' },
      { kind: 'text', text: '来源 · src/shared/transaction.ts 与 src/canvas/store，版本号 &gt; 0' },
    ].map((card, i) => ({ ...card, tempId: 'tmp-architecture-' + i })),
  })
  await expect(labels.filter({ hasText: '版本号 > 0' })).toHaveCount(1)
  await inspect(page, info, 'transaction')
})

test('@F4.1 咖啡店 SWOT 与策略矩阵各自保留四个象限', async ({ page }, info) => {
  const cards = [
    '优势 · S\n社区熟客\n自家烘焙\n服务灵活\n交通便利',
    '劣势 · W\n座位有限\n早高峰排队\n菜单单一\n外卖成本高',
    '机会 · O\n社区活动\n企业团购\n早餐搭配\n周末市集',
    '威胁 · T\n连锁折扣\n租金上涨\n原料涨价\n季节波动',
    'SO\n邻里品鉴日\n企业咖啡订阅',
    'WO\n早高峰预点单\n联名早餐',
    'ST\n会员积分\n当季特色拼配',
    'WT\n分时排班\n优化外卖半径',
  ]
  const labels = await render(page, {
    autoSize: true,
    elements: cards.map((text, i) => ({
      kind: 'shape',
      tempId: 'tmp-swot-' + i,
      text,
      position: {
        x: 48 + Math.floor(i / 4) * 560 + (i % 2) * 256,
        y: 52 + (Math.floor(i / 2) % 2) * 200,
      },
      size: { width: 236, height: 178 },
      style: { fill: ['#E7F3F0', '#FFF0E2', '#E8F1FD', '#F2ECF7'][i % 4] },
    })),
  })
  await expect(labels).toHaveCount(8)
  await inspect(page, info, 'swot')
})
