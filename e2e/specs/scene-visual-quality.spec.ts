import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { FIT_OVERLAYS } from '../../src/app/viewportFit'
import { buildShapeElement } from '../../src/canvas/interactions/userTransactions'
import { crosses, routeEdge, encloses } from '../../src/canvas/layout/spatial'
import { createCanvasStore } from '../../src/canvas/store'
import type { CanvasDocument } from '../../src/shared/element'
import { boundingBoxCenter, computeElementBoundingBox } from '../../src/shared/geometry'
import { createBuiltinToolRegistry } from '../../src/tools/builtin'
import { inspectCanvasDocument } from '../../src/tools/insights/rule-engine'
import { createTempIdScope } from '../../src/tools/temp-id'
import { ganttFixture } from '../../src/canvas/layout/__tests__/ganttFixture'
import { timelinePhases } from '../../src/canvas/layout/__tests__/timelineFixture'
import {
  ensureRightDrawerOpen,
  openBlankCanvasWorkspace,
  openSeededCanvasWorkspace,
  sendPromptInRightAgent,
  SESSIONS_STORAGE_KEY,
} from '../helpers/workbench'

test.use({ reducedMotion: 'reduce' })

/** 在浏览器中从原图执行体检建议，逐项核对落盘文档和一次撤销、重做的结果。 */
async function verifyArrangement(page: Page, before: CanvasDocument, after: CanvasDocument) {
  const finding = inspectCanvasDocument(before).findings.find(
    (f) => f.kind === 'hierarchy-disorder',
  )
  if (!finding) throw new Error('测试原图应存在逆向依赖')
  const readElements = () =>
    page.evaluate((key) => {
      const data = JSON.parse(localStorage.getItem(key)!) as {
        activeId: string
        sessions: { id: string; document: CanvasDocument }[]
      }
      return data.sessions.find((s) => s.id === data.activeId)?.document.elements
    }, SESSIONS_STORAGE_KEY)
  await sendPromptInRightAgent(page, finding.suggestion)
  await expect.poll(readElements).toEqual(after.elements)
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await expect.poll(readElements).toEqual(before.elements)
  await page.getByRole('button', { name: '重做', exact: true }).click()
  await expect.poll(readElements).toEqual(after.elements)
  await page.getByTestId('drawer-close-btn').click()
}

async function render(
  page: Page,
  input: Record<string, unknown>,
  revised?:
    | Record<string, unknown>
    | ((ids: readonly string[]) => { toolName: string; input: Record<string, unknown> }),
  options: { keepHint?: boolean; returnEdges?: readonly (readonly [string, string])[] } = {},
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
  const initial = store.getSnapshot()
  let arrangeInBrowser = false
  let flowLayout = input.layout
  if (revised) {
    const revision =
      typeof revised === 'function'
        ? revised(result.affectedIds)
        : {
            toolName: 'reflow_scene',
            input: { sceneId: result.affectedIds.at(-1), spec: revised },
          }
    const request = { callId: 'revise', ...revision }
    arrangeInBrowser = revision.toolName === 'arrange_elements'
    const preview = arrangeInBrowser ? await registry.dryRun(request, ctx) : undefined
    const update = await registry.execute(request, ctx)
    if (!update.ok) throw new Error(update.message)
    if (arrangeInBrowser) {
      if (preview?.kind !== 'plan') throw new Error('分层整理缺少预览')
      flowLayout = revision.input.layout
      const selected = new Set(revision.input.elementIds as string[])
      const expected = { ...initial.document.elements }
      expect(preview.plan.updates.length).toBeGreaterThan(0)
      for (const { id, data } of preview.plan.updates) {
        expect(selected.has(id)).toBe(true)
        if (!data) throw new Error('预览缺少节点位置 ' + id)
        expect(Object.keys(data)).toEqual(['position'])
        expect(data.position).not.toEqual(expected[id]!.position)
        expected[id] = { ...expected[id]!, position: data.position as { x: number; y: number } }
      }
      expect(store.getDocument().elements).toEqual(expected)
    }
  }
  const map = store.getDocument().elements
  const nodes = Object.values(map)
  const edges = nodes.filter((el) => el.type === 'connector')
  const layered = flowLayout === 'layered-lr' || flowLayout === 'layered-tb'
  if (layered) {
    const supplied = (
      input.elements as { kind: string; tempId: string; fromTempId: string; toTempId: string }[]
    ).filter((el) => el.kind === 'connector')
    expect(supplied.length).toBeGreaterThan(0)
    if (!revised || flowLayout !== input.layout) expect(edges).toHaveLength(supplied.length)
    const bindings = ctx.tempIds.bindings()
    const axis = flowLayout === 'layered-lr' ? 'x' : 'y'
    const backwards: [string, string][] = []
    for (const link of supplied) {
      const id = bindings.get(link.tempId)
      const edge = id && map[id]
      if (!edge || edge.type !== 'connector') throw new Error('缺少数据流连线 ' + link.tempId)
      expect(edge, link.tempId).toMatchObject({
        id,
        fromId: bindings.get(link.fromTempId),
        toId: bindings.get(link.toTempId),
      })
      const from = map[edge.fromId]
      const to = map[edge.toId]
      if (from?.type !== 'shape' || to?.type !== 'shape')
        throw new Error('数据流缺少端点卡片 ' + link.tempId)
      // 文档中的业务方向由节点中心确定。折线出入锚点和浏览器视口都不参与判定。
      const start = boundingBoxCenter(computeElementBoundingBox(from))
      const end = boundingBoxCenter(computeElementBoundingBox(to))
      const delta = end[axis] - start[axis]
      if (delta < 0) backwards.push([from.text, to.text])
      else expect(delta, from.text + ' → ' + to.text + ' 主轴未前进').toBeGreaterThan(0)
    }
    expect(backwards, '仅允许指定的有向回边，且必须返回上游').toEqual(options.returnEdges ?? [])
  }
  if (
    input.layout === 'fishbone' ||
    input.layout === 'tree' ||
    layered ||
    (input.autoSize && edges.length)
  ) {
    const cards = nodes.filter((el) => el.type !== 'connector' && el.type !== 'scene')
    let diagonals = 0
    for (const edge of edges) {
      const from = map[edge.fromId]!
      const to = map[edge.toId]!
      expect(from).toBeDefined()
      expect(to).toBeDefined()
      const path = routeEdge(edge, map)
      if (path.length === 2 && path[0]!.x !== path[1]!.x && path[0]!.y !== path[1]!.y) diagonals++
      const blocked = cards.filter(
        (n) =>
          n !== from &&
          n !== to &&
          !encloses(n, from) &&
          !encloses(n, to) &&
          path.some((p, i) => i > 0 && crosses(path[i - 1]!, p, n)),
      )
      expect(blocked, '穿过非端点卡片 ' + edge.id).toEqual([])
    }
    if (input.layout === 'fishbone') expect(diagonals).toBeGreaterThanOrEqual(6)
  }
  await openSeededCanvasWorkspace(page, arrangeInBrowser ? initial : store.getSnapshot())
  if (!options.keepHint) await page.getByTestId('shortcuts-hint-close').click()
  if (arrangeInBrowser) await verifyArrangement(page, initial.document, store.getDocument())
  await page.getByTestId('zoom-fit-btn').click()
  await page.evaluate(() => document.fonts.ready.then(() => {}))
  if (input.layout === 'tree' || input.layout === 'fishbone' || layered) {
    await expect(page.locator('.canvas-frame [data-role="connector-line"]')).toHaveCount(
      edges.length,
    )
    const issues = await page.evaluate(
      (links) => {
        const cards = Array.from(
          document.querySelectorAll('.canvas-frame [data-layer="nodes"] [data-element-id]'),
          (el) => ({ id: el.getAttribute('data-element-id'), box: el.getBoundingClientRect() }),
        )
        const errors: string[] = []
        for (const edge of links) {
          const line = document.querySelector<SVGPathElement>(
            '[data-element-id="' + edge.id + '"] [data-role="connector-line"]',
          )!
          const matrix = line.getScreenCTM()!
          const length = line.getTotalLength()
          const start = line.getPointAtLength(0).matrixTransform(matrix)
          const end = line.getPointAtLength(length).matrixTransform(matrix)
          for (const endpoint of [edge.fromId, edge.toId])
            if (!cards.some(({ id, box }) => id === endpoint && box.width > 0 && box.height > 0))
              errors.push(edge.id + ' 端点未渲染 ' + endpoint)
          for (const { id, box } of cards) {
            if (id === edge.fromId || id === edge.toId) {
              const point = id === edge.fromId ? start : end
              if (
                point.x < box.left - 1 ||
                point.x > box.right + 1 ||
                point.y < box.top - 1 ||
                point.y > box.bottom + 1
              )
                errors.push(edge.id + ' 端点错位 ' + id)
              continue
            }
            for (let i = 0; i <= length; i += 2) {
              const p = line.getPointAtLength(i).matrixTransform(matrix)
              if (
                p.x > box.left + 1 &&
                p.x < box.right - 1 &&
                p.y > box.top + 1 &&
                p.y < box.bottom - 1
              ) {
                errors.push(edge.id + ' 穿过 ' + id)
                break
              }
            }
          }
        }
        return errors
      },
      edges.map(({ id, fromId, toId }) => ({ id, fromId, toId })),
    )
    expect(issues).toEqual([])
  }
  return page.locator('.canvas-frame [data-role="element-label"]')
}

async function inspect(page: Page, info: TestInfo, name: string, captions?: string[]) {
  for (const mode of ['fit', '100', '50', '25']) {
    if (mode === '100') {
      await page.getByTestId('zoom-reset-btn').click()
      await expect(page.getByTestId('zoom-reset-btn')).toHaveText('100%')
    }
    if (mode === '50' || mode === '25') {
      const clicks = mode === '50' ? 5 : 3
      for (let i = 0; i < clicks; i++) await page.getByTestId('zoom-out-btn').click()
      await expect(page.getByTestId('zoom-reset-btn')).toHaveText(mode + '%')
    }
    if (captions) {
      const visible = page.locator('.canvas-frame [data-role="connector-label"]')
      await expect(visible).toHaveCount(captions.length)
      expect((await visible.allTextContents()).sort()).toEqual([...captions].sort())
    }
    await page.screenshot({ path: info.outputPath(name + '-' + mode + '.png') })
    const issues = await page
      .locator(
        '.canvas-frame [data-role="element-label"], .canvas-frame [data-role="connector-label"]',
      )
      .evaluateAll((labels) => {
        const errors: string[] = []
        const rects = labels.map((label) => {
          const range = document.createRange()
          range.selectNodeContents(label)
          const connector = label.matches('[data-role="connector-label"]')
          const ink = connector ? label.getBoundingClientRect() : range.getBoundingClientRect()
          const box = (
            connector ? label.parentElement!.querySelector('rect')! : label
          ).getBoundingClientRect()
          if (
            (connector && (ink.width <= 0 || ink.height <= 0)) ||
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

test('V3新增07 七周五泳道甘特图在延期后保留周刻度、泳道和里程碑', async ({ page }, info) => {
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
  const wrapped = await labels.filter({ hasText: '灰度发布与关键指标观察' }).evaluate((label) => {
    const range = document.createRange()
    range.selectNodeContents(label)
    return {
      font: getComputedStyle(label).fontSize,
      lines: new Set(Array.from(range.getClientRects(), (r) => r.top)).size,
    }
  })
  expect(wrapped.font).toBe('13px')
  expect(wrapped.lines).toBeGreaterThan(1)
  const boxes = await labels.evaluateAll((items) =>
    Object.fromEntries(
      items.map((item) => {
        const box = item.closest('[data-element-id]')!.getBoundingClientRect()
        return [
          item.textContent,
          {
            left: box.left,
            right: box.right,
            x: box.left + box.width / 2,
            y: box.top + box.height / 2,
          },
        ]
      }),
    ),
  )
  const diamonds = await page
    .locator('.canvas-frame [data-element-id] polygon')
    .evaluateAll((items) =>
      items.map((item) => {
        const box = item.getBoundingClientRect()
        return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
      }),
    )
  expect(diamonds).toHaveLength(3)
  const week = (n: number) => boxes['W0' + n]!.x
  let milestone = 0
  for (const lane of ganttFixture.lanes) {
    const header = boxes[lane.label]!
    for (const task of lane.tasks) {
      const label = boxes[task.label]!
      expect(header.right, task.label).toBeLessThan(label.left)
      const center = task.milestone ? week(task.end) : (week(task.start) + week(task.end)) / 2
      expect(Math.abs(label.x - center), task.label).toBeLessThanOrEqual(4)
      if (task.milestone) {
        const diamond = diamonds[milestone++]!
        expect(Math.abs(diamond.x - center), task.label).toBeLessThanOrEqual(4)
        expect(diamond.y).toBeLessThan(label.y)
      }
    }
  }
  await inspect(page, info, 'gantt')
})

test('V3新增06 鱼骨图分六组，保留两个根因与独立验证便签', async ({ page }, info) => {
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
test('V3新增08 调岗后增长团队只归属 CPO，同级节点对齐', async ({ page }, info) => {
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
  const centers = await labels.filter({ hasText: /CPO|设计/ }).evaluateAll((items) =>
    items.map((item) => {
      const box = item.getBoundingClientRect()
      return box.x + box.width / 2
    }),
  )
  expect(centers).toHaveLength(2)
  expect(centers[0]).toBeCloseTo(centers[1]!, 0)
  await inspect(page, info, 'tree')
})

test('V3新增11 十二个事件按实际阶段分栏，脚注与标题不相交', async ({ page }, info) => {
  const initial = {
    template: 'timeline',
    title: '人工智能发展里程碑',
    subtitle: '1956 — 2025',
    events: timelinePhases.flatMap(({ events }) => events),
    note: '资料来源 · 历年公开论文与研究记录',
  }
  // 第二轮为原有事件加阶段，覆盖 create_scene 后 reflow_scene 的分组变化。
  const labels = await render(page, initial, {
    ...initial,
    events: timelinePhases.flatMap(({ phase, events }) =>
      events.map((event) => ({ ...event, phase })),
    ),
  })
  await expect(labels).toHaveCount(30)
  // 在同一动画帧内读取全部边界，避免适应视图时跨帧取样产生偏差。
  const bounds = await labels.evaluateAll((items) =>
    Object.fromEntries(
      items.map((item) => {
        const { left, right, top, bottom } = item.getBoundingClientRect()
        return [item.textContent!, { left, right, top, bottom }]
      }),
    ),
  )
  expect(bounds[initial.title].bottom).toBeLessThanOrEqual(bounds[initial.subtitle].top)
  let previousRight = -Infinity
  for (const { phase, events } of timelinePhases) {
    const header = bounds[phase]
    expect(header.top).toBeGreaterThanOrEqual(bounds[initial.subtitle].bottom)
    expect(header.left).toBeGreaterThan(previousRight)
    previousRight = header.right
    let previousBottom = header.bottom
    for (const { year, detail } of events) {
      for (const label of [year, detail]) {
        expect(bounds[label].left, label).toBeGreaterThan(header.left)
        expect(bounds[label].right, label).toBeLessThan(header.right)
        expect(bounds[label].top, label).toBeGreaterThanOrEqual(previousBottom)
        previousBottom = bounds[label].bottom
      }
    }
    expect(previousBottom).toBeLessThan(bounds[initial.note].top)
  }
  await expectUnobstructed(page, '.canvas-minimap', '.canvas-command-bar.is-docked')
  await page.keyboard.press('Control+a')
  await expectUnobstructed(page, '.selection-toolbar')
  await page.getByTestId('selection-layout-toggle').click()
  await expectUnobstructed(page, '.selection-toolbar', '.selbar-layout-popover')
  await page.getByTestId('selection-layout-toggle').click()
  await page.setViewportSize({ width: 1024, height: 800 })
  await ensureRightDrawerOpen(page)
  await expectUnobstructed(page, '.workbench-drawer', '.canvas-minimap')
  await page.getByTestId('selection-more-toggle').click()
  await expectUnobstructed(page, '.workbench-drawer', '.selection-toolbar', '.selbar-more-popover')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('selection-toolbar')).toBeHidden()
  await page.getByTestId('minimap-toggle-btn').click()
  await expectUnobstructed(
    page,
    '.workbench-drawer',
    '.minimap-collapsed-btn',
    '.canvas-command-bar.is-collapsed',
  )
  // 助手抽屉与指令栏共用输入区，展开底部输入时会收起抽屉。
  await page.getByTestId('command-bar-expand-pill').click()
  await expect(page.getByTestId('right-workbench')).toBeHidden()
  const multiline = page.getByTestId('command-bar-expand-btn')
  await multiline.click()
  await expect(multiline).toHaveAttribute('aria-pressed', 'true')
  await expectUnobstructed(page, '.minimap-collapsed-btn', '.canvas-command-bar.is-docked')
  await page.getByTestId('minimap-toggle-btn').click()
  await expectUnobstructed(page, '.canvas-minimap', '.canvas-command-bar.is-docked')
  await multiline.click()
  await page.getByTestId('command-bar-collapse-btn').click()
  await expectUnobstructed(page, '.canvas-minimap', '.canvas-command-bar.is-collapsed')
  await ensureRightDrawerOpen(page)
  await expectUnobstructed(page, '.workbench-drawer', '.canvas-minimap')
  await inspect(page, info, 'timeline')
})

async function expectUnobstructed(page: Page, ...required: string[]) {
  await expect(page.getByTestId('zoom-fit-btn')).toHaveClass(/active/)
  await expect
    .poll(() =>
      page.evaluate(
        ({ selectors, required }) => {
          const moving = document.querySelectorAll(
            selectors + ',.workbench-slot,.canvas-frame,.canvas-reveal',
          )
          for (const node of moving)
            if (
              node
                .getAnimations()
                .some(
                  (animation) =>
                    animation.playState === 'running' &&
                    animation.effect?.getTiming().iterations !== Infinity,
                )
            )
              return ['等待适应和浮层动画结束']
          const stage = document.querySelector('.canvas-stage')!.getBoundingClientRect()
          const overlays = Array.from(document.querySelectorAll(selectors), (node) => ({
            node,
            box: node.getBoundingClientRect(),
          })).filter(({ box }) => box.width > 0 && box.height > 0)
          // 独立指定本步应出现的控件，防止浮层选择器漏项或面板未展开时空跑。
          const errors: string[] = []
          for (const selector of ['.floating-toolbar', '.zoom-pill', ...required]) {
            if (!overlays.some(({ node }) => node.matches(selector) && node.checkVisibility()))
              errors.push('未测到可见浮层 ' + selector)
          }
          const content = document.querySelectorAll(
            '.canvas-frame [data-element-id],.canvas-frame [data-role="element-label"],.canvas-frame [data-role="connector-label-group"],.canvas-frame [data-role="connector-line"]',
          )
          if (!content.length) errors.push('缺少图表内容')
          for (const node of content) {
            const a = node.getBoundingClientRect()
            const id = node.closest('[data-element-id]')?.getAttribute('data-element-id')
            if (
              a.left < stage.left ||
              a.right > stage.right ||
              a.top < stage.top ||
              a.bottom > stage.bottom
            )
              errors.push(id + ' 超出舞台')
            for (const { node: overlay, box: b } of overlays) {
              const width = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
              const height = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
              const area = width * height
              if (area > 0) errors.push(id + ' 与 ' + overlay.className + ' 交集 ' + area + ' px²')
              // 水平或垂直 SVG 线的外框面积恒为零，单独检查是否穿过浮层内部。
              if (
                (a.width === 0 && height > 0 && a.x > b.left && a.x < b.right) ||
                (a.height === 0 && width > 0 && a.y > b.top && a.y < b.bottom)
              )
                errors.push(id + ' 连线穿过 ' + overlay.className)
            }
          }
          return errors
        },
        { selectors: FIT_OVERLAYS, required },
      ),
    )
    .toEqual([])
}

test('V2回归07 后加的风险说明底框避开原有行动卡', async ({ page }, info) => {
  const labels = await render(
    page,
    {
      elements: ['先跑真实数据做召回与 P95 实测', '验证过滤后的召回率'].map((text, i) => ({
        kind: 'shape',
        text,
        tempId: 'tmp-task-' + i,
        position: { x: 464, y: 1625 + 91 * i },
        size: { width: 272, height: 65 },
      })),
    },
    () => ({
      toolName: 'create_elements',
      input: {
        elements: [
          {
            kind: 'shape',
            tempId: 'tmp-risk',
            text: [
              '后期扩容与迁移风险提示',
              '索引内存占用达到上限前做好扩容准备',
              '分批建索引并验证读写延迟',
              '迁移全量数据前演练回滚',
              '双写期间定期比对召回率',
              '验证冷数据归档策略',
              '保留审计记录',
            ].join('\n'),
            position: { x: 48, y: 1560 },
            size: { width: 1120, height: 330 },
          },
        ],
      },
    }),
  )
  await expect(labels).toHaveCount(3)
  const note = await labels.filter({ hasText: '后期扩容' }).boundingBox()
  const cards = await page
    .locator('.canvas-frame [data-layer="nodes"] [data-element-id]')
    .evaluateAll((items) =>
      items.map((item) => {
        const { left, right } = item.getBoundingClientRect()
        return { left, right }
      }),
    )
  expect(cards).toHaveLength(2)
  if (!note) throw new Error('缺少风险说明')
  for (const card of cards)
    expect(note.x + note.width <= card.left || note.x >= card.right).toBe(true)
  await inspect(page, info, 'risk')
})

test('手动改宽后再次适应使用最新范围，连线标签随远景和中景切换', async ({ page }) => {
  const source = {
    id: 'source',
    type: 'shape' as const,
    shapeKind: 'rectangle' as const,
    position: { x: -1700, y: 260 },
    size: { width: 220, height: 90 },
    text: '检索',
    style: {},
  }
  const target = { ...source, id: 'target', text: '生成', position: { x: 1300, y: 260 } }
  const edge = {
    id: 'edge',
    type: 'connector' as const,
    fromId: 'source',
    toId: 'target',
    position: { x: 0, y: 0 },
    size: { width: 0, height: 0 },
    style: { arrowEnd: true },
    text: '根据召回结果 &amp; 来源时间复核上下文和引文',
  }
  await openSeededCanvasWorkspace(page, {
    document: { ...createCanvasStore().getDocument(), elements: { source, target, edge } },
  })
  await page.getByTestId('shortcuts-hint-close').click()
  await ensureRightDrawerOpen(page)
  await page.getByTestId('zoom-fit-btn').click()
  const label = page.locator('.canvas-frame [data-role="connector-label"]')
  await expect(label).toHaveText('根据召回结果 & 来源时间复核上下文和引文')
  await expectUnobstructed(page, '.workbench-drawer')
  await page.locator('.canvas-frame [data-element-id="target"]').click()
  await page.getByTestId('right-tab-inspector').click()
  const width = page.getByLabel('宽度', { exact: true })
  await width.fill('540')
  await width.press('Enter')
  await expect(width).toHaveValue('540')
  await width.blur()
  await page.keyboard.press('Escape')
  // 不再按适应按钮，由舞台和可用区域变化触发重新测量。
  await page.setViewportSize({ width: 1024, height: 800 })
  await expect(label).toHaveCount(0)
  await expectUnobstructed(page, '.workbench-drawer')
  await page.setViewportSize({ width: 1920, height: 980 })
  await expect(label).toHaveText('根据召回结果 & 来源时间复核上下文和引文')
  await expectUnobstructed(page, '.workbench-drawer')
})

test('V2日常23 远景下独立脚注放大后仍避开右抽屉', async ({ page }) => {
  const initial = createCanvasStore().getDocument()
  const footer = {
    id: 'footer',
    type: 'text' as const,
    text: '小提示 · 价格为公开资料，机型与配置会更新，最终以购买时为准。',
    position: { x: 2392, y: 2302 },
    size: { width: 1100, height: 33 },
    style: { fontSize: 13 },
  }
  const title = { ...footer, id: 'title', text: '笔记本选型', position: { x: 48, y: 34 } }
  const card = {
    id: 'long-card',
    type: 'shape' as const,
    shapeKind: 'rectangle' as const,
    text: '预算其实够买 Pro，但用途不变：钱花在内存（24GB）和存储（1TB）上，收益远大于换芯片',
    position: { x: 702, y: 2147 },
    size: { width: 600, height: 78 },
    style: { fontSize: 15 },
  }
  await openSeededCanvasWorkspace(page, {
    document: { ...initial, elements: { title, footer, [card.id]: card } },
  })
  await page.getByTestId('shortcuts-hint-close').click()
  await ensureRightDrawerOpen(page)
  await page.getByTestId('zoom-fit-btn').click()
  const label = page.locator('.canvas-frame [data-element-id="footer"] foreignObject')
  await expect
    .poll(async () => Number(await label.getAttribute('data-lod-scale')))
    .toBeGreaterThan(1)
  await expectUnobstructed(page, '.workbench-drawer')
  const text = page.locator('[data-element-id="long-card"] [data-role="element-label"]')
  await expect(text).toHaveText(card.text)
  expect(
    await text.evaluate((el) => {
      const range = document.createRange()
      range.selectNodeContents(el)
      const ink = range.getBoundingClientRect()
      const box = el.getBoundingClientRect()
      return (
        ink.left >= box.left - 1 &&
        ink.right <= box.right + 1 &&
        ink.bottom <= box.bottom + 1 &&
        ink.top >= box.top - 1
      )
    }),
  ).toBe(true)
  await page.setViewportSize({ width: 1024, height: 800 })
  await expectUnobstructed(page, '.workbench-drawer')
})

test('单击停留后恢复适配，空闲时新出现的胶囊避开右上卡片', async ({ page }) => {
  const cards = [40, 1040].flatMap((y) =>
    [100, 950].map((x) => ({
      ...buildShapeElement({ x, y }, 'rectangle', y === 40 ? '' : '步骤' + x),
      size: { width: 180, height: 80 },
    })),
  )
  await openSeededCanvasWorkspace(page, {
    document: {
      ...createCanvasStore().getDocument(),
      elements: Object.fromEntries(cards.map((card) => [card.id, card])),
    },
  })
  await page.getByTestId('shortcuts-hint-close').click()
  await page.getByTestId('zoom-fit-btn').click()
  await page.locator('.canvas-frame g[data-type="shape"]').first().click()
  await expect(page.getByTestId('health-capsule')).toBeVisible()
  await expectUnobstructed(page, '.health-capsule', '.selection-toolbar')
})

test('V3新增12 登录回环适应后避开延迟出现、展开和关闭的体检胶囊', async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.setViewportSize({ width: 1024, height: 800 })
  const labels = await render(
    page,
    {
      elements: [
        ...['打开 App', '已登录？', '输入手机号', '输入验证码', '校验通过？', '进入首页'].map(
          (text, i) => ({
            kind: 'shape',
            tempId: 'tmp-' + i,
            text,
            shapeKind: [1, 4].includes(i) ? 'diamond' : 'rectangle',
            position: { x: i === 5 ? 460 : 140, y: i === 5 ? 340 : 40 + i * 150 },
            size: { width: 180, height: 90 },
          }),
        ),
        // 业务重试回环本身是合法的。用真正漏接的节点触发胶囊并验证右上角避让。
        {
          kind: 'shape',
          tempId: 'tmp-isolated',
          text: '找回账号',
          shapeKind: 'rectangle',
          position: { x: 460, y: 40 },
          size: { width: 180, height: 90 },
        },
        ...[
          [0, 1],
          [1, 5],
          [1, 2],
          [2, 3],
          [3, 4],
          [4, 5],
          [4, 3],
        ].map(([from, to], i) => ({
          kind: 'connector',
          tempId: 'tmp-edge-' + i,
          fromTempId: 'tmp-' + from,
          toTempId: 'tmp-' + to,
          text: ['', '是', '否', '', '', '是', '否 · 最多重试 5 次'][i],
          style: { arrowEnd: true, strokeStyle: i === 6 ? 'dashed' : 'solid' },
        })),
      ],
    },
    undefined,
    { keepHint: true },
  )
  await expect(labels.filter({ hasText: '打开 App' })).toBeVisible()
  const capsule = page.getByTestId('health-capsule')
  await expect(capsule).toBeHidden()
  await expect(page.getByTestId('shortcuts-hint-toast')).toBeVisible()
  await expect(page.locator('.canvas-frame [data-role="connector-line"]')).toHaveCount(7)
  await expect(page.locator('.canvas-frame [data-role="connector-label-group"]')).toHaveCount(4)
  await expectUnobstructed(page, '.shortcuts-hint-toast')
  await page.getByTestId('shortcuts-hint-close').click()
  await expect(capsule).toBeVisible()
  await expect(capsule).toContainText('孤立 1')
  const toggle = page.getByTestId('health-capsule-expand')
  await expectUnobstructed(page, '.health-capsule:not(.is-expanded)')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expectUnobstructed(page, '.health-capsule.is-expanded', '.health-panel')
  await page.screenshot({ path: info.outputPath('capsule-expanded.png') })
  await toggle.click()
  await expect(page.getByTestId('health-panel')).toBeHidden()
  await expectUnobstructed(page, '.health-capsule:not(.is-expanded)')
  await ensureRightDrawerOpen(page)
  await expectUnobstructed(page, '.workbench-drawer', '.health-capsule:not(.is-expanded)')
  await toggle.click()
  await expectUnobstructed(
    page,
    '.workbench-drawer',
    '.health-capsule.is-expanded',
    '.health-panel',
  )
  const panel = await capsule.boundingBox()
  const drawer = await page.getByTestId('right-workbench').boundingBox()
  expect(panel!.x + panel!.width).toBeLessThanOrEqual(drawer!.x)
  await page.screenshot({ path: info.outputPath('capsule-expanded-drawer.png') })
  await page.getByTestId('health-capsule-dismiss').click()
  await expect(capsule).toBeHidden()
  await expectUnobstructed(page, '.workbench-drawer')
  await page.getByTestId('drawer-close-btn').click()
  await expect(page.getByTestId('right-workbench')).toBeHidden()
  await expectUnobstructed(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await inspect(page, info, 'login')
})

test('适应中展开与收起改动回执，图表避开独立定位的详情面板', async ({ page }) => {
  await openBlankCanvasWorkspace(page)
  await page.getByTestId('shortcuts-hint-close').click()
  await sendPromptInRightAgent(page, '生成示例流程图')
  const toggle = page.getByTestId('change-receipt-review-toggle')
  await expect(toggle).toBeVisible()
  // 首次生成自动进入内容适应。点击舞台上的缩放按钮会主动关闭回执。
  await expectUnobstructed(page, '.change-receipt-bar')
  await toggle.click()
  await expect(page.getByTestId('change-receipt-review-panel')).toHaveClass(/is-drop-up/)
  await expectUnobstructed(page, '.change-receipt-bar', '.change-receipt-review-panel')
  await page.setViewportSize({ width: 1024, height: 800 })
  await expectUnobstructed(page, '.change-receipt-bar', '.change-receipt-review-panel')
  await toggle.click()
  await expect(page.getByTestId('change-receipt-review-panel')).toBeHidden()
  await expectUnobstructed(page, '.change-receipt-bar')
})

test('V2回归01 长二级节点保留多行行动与首月指标', async ({ page }, info) => {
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

test('V2日常27 嵌套读书卡片给多行标题保留独立空间', async ({ page }, info) => {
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

test('V2回归05 架构图长标识符与来源脚注在缩放后保留边界', async ({ page }, info) => {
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

test('V3新增09 咖啡店 SWOT 与策略矩阵各自保留四个象限', async ({ page }, info) => {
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

test('V2回归08 路线图插入 W7 后下游阶段按主线顺延', async ({ page }, info) => {
  const weeks = [
    'W1-2 调研',
    'W3-4 开发',
    'W5-6 公开 Beta',
    'W7-8 发布',
    'W9-10 增长',
    'W11-12 复盘',
  ]
  const labels = await render(
    page,
    {
      layout: 'roadmap',
      elements: weeks.map((text, i) => ({ kind: 'shape', text, tempId: 'tmp-week-' + i })),
    },
    (ids) => ({
      toolName: 'create_elements',
      input: {
        insertMode: 'roadmap',
        elements: [
          { kind: 'shape', tempId: 'tmp-poc', anchorId: ids[2], text: 'W7 私有化部署 PoC' },
        ],
      },
    }),
  )
  await expect(labels.filter({ hasText: 'W13-14 复盘' })).toHaveCount(1)
  await expect(page.locator('.canvas-frame [data-role="connector-line"]')).toHaveCount(6)
  await inspect(page, info, 'roadmap')
})

test('V2拓展11 P0 排障分支靠近所属模块', async ({ page }, info) => {
  const labels = await render(
    page,
    {
      layout: 'layered-lr',
      elements: [
        { kind: 'shape', tempId: 'tmp-alert', text: '支付接口告警' },
        { kind: 'shape', tempId: 'tmp-release', text: '检查最近发布' },
        { kind: 'connector', tempId: 'tmp-edge', fromTempId: 'tmp-alert', toTempId: 'tmp-release' },
      ],
    },
    (ids) => ({
      toolName: 'create_elements',
      input: {
        insertMode: 'branch',
        elements: [
          { kind: 'shape', tempId: 'tmp-failure', anchorId: ids[1], text: '无变更 · 检查连接池' },
        ],
      },
    }),
  )
  const parent = await labels.filter({ hasText: '检查最近发布' }).boundingBox()
  const child = await labels.filter({ hasText: '检查连接池' }).boundingBox()
  expect(Math.hypot(child!.x - parent!.x, child!.y - parent!.y)).toBeLessThan(350)
  await expect(page.locator('.canvas-frame [data-role="connector-line"]')).toHaveCount(2)
  await inspect(page, info, 'sop')
})

test('V3新增01 在网络导图下续画组成原理，两张场景框分离', async ({ page }, info) => {
  const input = {
    template: 'mindmap',
    title: '计算机网络',
    branches: [{ label: '传输层' }, { label: '网络层' }],
  }
  await render(page, input, () => ({
    toolName: 'create_scene',
    input: {
      template: 'mindmap',
      title: '计算机组成原理',
      placement: 'below',
      branches: [{ label: '处理器' }, { label: '存储器' }],
    },
  }))
  const bounds = await page
    .locator('[data-role="scene-frame-border"]')
    .evaluateAll((nodes) =>
      nodes.map((node) => node.getBoundingClientRect()).sort((a, b) => a.top - b.top),
    )
  expect(bounds).toHaveLength(2)
  expect(bounds[1]!.top).toBeGreaterThan(bounds[0]!.bottom)
  await inspect(page, info, 'continuation')
})

test('V3新增02 五个子域的标题和三十张服务卡片分别归位', async ({ page }, info) => {
  const elements = ['用户', '商品', '交易', '支付', '履约'].flatMap((name, i) => {
    const x = 48 + (i % 3) * 500
    const y = 48 + Math.floor(i / 3) * 400
    return [
      {
        kind: 'shape',
        shapeKind: 'rectangle',
        text: name + '域',
        tempId: 'tmp-domain-' + i,
        position: { x, y },
        size: { width: 460, height: 340 },
      },
      ...['查询', '校验', '事件', '记录', '通知', '同步'].map((action, j) => ({
        kind: 'shape',
        tempId: 'tmp-service-' + i + '-' + j,
        text: name + action,
        position: { x: x + 20 + (j % 2) * 220, y: y + 20 + Math.floor(j / 2) * 90 },
        size: { width: 200, height: 68 },
      })),
    ]
  })
  const links = [0, 1, 3].map((i) => ({
    kind: 'connector',
    tempId: 'tmp-link-' + i,
    fromTempId: 'tmp-service-' + i + '-1',
    toTempId: 'tmp-service-' + (i + 1) + '-0',
  }))
  const labels = await render(page, { elements: [...elements, ...links], autoSize: true })
  await expect(labels).toHaveCount(35)
  const contained = await labels.evaluateAll((items) =>
    items.every((item) => {
      if (item.textContent!.endsWith('域')) return true
      const box = item.closest('[data-element-id]')!.getBoundingClientRect()
      const parent = items
        .find((el) => el.textContent === item.textContent!.slice(0, 2) + '域')!
        .closest('[data-element-id]')!
        .getBoundingClientRect()
      return (
        box.x >= parent.x &&
        box.y >= parent.y &&
        box.right <= parent.right &&
        box.bottom <= parent.bottom
      )
    }),
  )
  expect(contained).toBe(true)
  await inspect(page, info, 'domains')
})

test('V2日常30 横向分镜保留五个镜头的首尾文字', async ({ page }, info) => {
  const labels = await render(page, {
    layout: 'roadmap',
    elements: [
      '开场 · 咖啡越喝越困？',
      '镜头一 · 腺苷累积',
      '镜头二 · 短时清醒',
      '镜头三 · 困意回归',
      '结尾 · 你几点喝咖啡？',
    ].map((text, i) => ({ kind: 'shape', text, tempId: 'tmp-shot-' + i })),
  })
  const rows = await labels.evaluateAll((items) =>
    items.map((item) => item.getBoundingClientRect().top),
  )
  expect(new Set(rows).size).toBe(1)
  await inspect(page, info, 'storyboard')
})

test('V2回归06 赛程的标题、副标题与各阶段说明互不相交', async ({ page }, info) => {
  const labels = await render(page, {
    layout: 'swimlane',
    elements: [
      ...['全球总决赛\n晋级路径与阶段说明', '入围赛', '瑞士轮', '八强', '四强', '决赛'].map(
        (text, i) => ({
          kind: 'text',
          tempId: 'tmp-stage-' + i,
          style: { fontSize: i === 0 ? 24 : 16 },
          text,
        }),
      ),
      ...['阶段说明', '争夺正赛名额', '按战绩匹配对手', '单败淘汰', '半决赛', '冠军争夺战'].map(
        (text, i) => ({ kind: 'shape', tempId: 'tmp-match-' + i, text }),
      ),
    ],
  })
  await expect(labels).toHaveCount(12)
  await inspect(page, info, 'tournament')
})

for (const layout of ['layered-lr', 'layered-tb']) {
  test('V2回归02 已有计算流的缓存读取边折返后沿主轴重排 ' + layout, async ({ page }, info) => {
    const steps = [
      ['输入 Embedding', 40, 399],
      ['位置编码', 568, 399],
      ['线性投影 Q/K/V', 879, 399],
      ['缩放点积注意力', 1180, 399],
      ['多头拼接', 1504, 388],
      ['残差与 LayerNorm', 1781, 388],
      ['前馈网络', 2075, 388],
      ['历史 KV Cache', 1300, 150],
      ['读取历史 K/V', 1640, 150],
      ['写入当前 K/V', 1920, 150],
    ] as const
    const links = [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 4],
      [4, 5],
      [5, 6],
      [7, 8, '读取'],
      [8, 3, '历史 KV'],
      [3, 9, '计算后写回'],
      [7, 9, '更新'],
    ] as const
    const title = '计算流与 KV Cache 旁路'
    const labels = await render(
      page,
      {
        elements: [
          ...steps.map(([text, x, y], i) => ({
            kind: 'shape',
            tempId: 'tmp-node-' + i,
            text,
            position: layout === 'layered-lr' ? { x, y } : { x: y, y: x + 72 },
            size: { width: 220, height: 72 },
          })),
          ...links.map(([from, to, text], i) => ({
            kind: 'connector',
            tempId: 'tmp-link-' + i,
            fromTempId: 'tmp-node-' + from,
            toTempId: 'tmp-node-' + to,
            ...(text && { text }),
            style: { arrowEnd: true },
          })),
          {
            kind: 'text',
            tempId: 'tmp-caption',
            text: title,
            position: { x: 64, y: 12 },
            size: { width: 520, height: 42 },
          },
        ],
      },
      (ids) => ({
        toolName: 'arrange_elements',
        input: { elementIds: ids.slice(0, steps.length), layout },
      }),
    )
    await expect(labels).toHaveCount(steps.length + 1)
    await expect(labels.filter({ hasText: title })).toHaveCount(1)
    await inspect(page, info, 'V2回归02-增量重排-' + layout, [
      '读取',
      '历史 KV',
      '计算后写回',
      '更新',
    ])
  })
}

const flows = [
  {
    name: 'V2回归02 Transformer 的 KV 写入与历史缓存读取',
    layout: 'layered-lr',
    nodes: [
      'Embedding + 位置编码',
      '线性投影 Q/K/V',
      'KV Cache',
      '缩放点积注意力',
      '多头拼接',
      '残差与 LayerNorm',
      'FFN',
    ],
    links: [
      [0, 1],
      [1, 2, '写入 K/V'],
      [2, 3, '读取历史'],
      [1, 3, 'Q'],
      [3, 4],
      [4, 5],
      [5, 6],
    ],
  },
  {
    name: 'V2拓展16 大促改造前后双栏数据流',
    layout: 'layered-tb',
    nodes: [
      '改造前 · 网关',
      '改造后 · 网关',
      '单体服务',
      '限流与缓存',
      '主库直写 · 峰值写入 &gt; 容量上限（代码 `&gt;`）',
      '消息队列削峰 · 异步批量写入',
    ],
    links: [
      [0, 2],
      [1, 3],
      [2, 4],
      [3, 5],
    ],
  },
  {
    name: 'V3新增05 CI/CD 并行检查汇入扫描后构建，金丝雀失败回滚',
    layout: 'layered-tb',
    nodes: [
      'Commit',
      'Lint',
      'Unit tests',
      'Container security scan',
      'Build Docker image',
      'Staging',
      'Manual approval',
      'Canary 10%',
      'Full rollout',
      'Rollback',
    ],
    links: [
      [0, 1],
      [0, 2],
      [1, 3],
      [2, 3],
      [3, 4],
      [4, 5],
      [5, 6],
      [6, 7],
      [7, 8, 'healthy'],
      [7, 9, 'degrade'],
      [9, 4, 'rebuild'],
    ],
    returnEdges: [['Rollback', 'Build Docker image']] as const,
  },
]
for (const flow of flows) {
  test(flow.name, async ({ page }, info) => {
    const labels = await render(
      page,
      {
        layout: flow.layout,
        elements: [
          ...flow.nodes.map((text, i) => ({ kind: 'shape', text, tempId: 'tmp-step-' + i })),
          ...flow.links.map(([from, to, text], i) => ({
            kind: 'connector',
            tempId: 'tmp-link-' + i,
            fromTempId: 'tmp-step-' + from,
            toTempId: 'tmp-step-' + to,
            ...(text && { text }),
            style: { arrowEnd: true },
          })),
        ],
      },
      undefined,
      { returnEdges: flow.returnEdges },
    )
    await expect(labels).toHaveCount(flow.nodes.length)
    if (flow.name.startsWith('V2拓展16'))
      await expect(labels.filter({ hasText: '主库直写' })).toHaveText(
        '主库直写 · 峰值写入 > 容量上限（代码 `&gt;`）',
      )
    await inspect(page, info, flow.name.slice(0, 6))
  })
}

test('V2回归04 Harness 异常分支连回所属钩子', async ({ page }, info) => {
  const labels = await render(
    page,
    {
      layout: 'layered-lr',
      elements: [
        { kind: 'shape', tempId: 'tmp-before', text: 'runBeforeToolCallWaterfall' },
        { kind: 'shape', tempId: 'tmp-exec', text: 'executeTool' },
        { kind: 'connector', tempId: 'tmp-hook', fromTempId: 'tmp-before', toTempId: 'tmp-exec' },
      ],
    },
    (ids) => ({
      toolName: 'create_elements',
      input: {
        insertMode: 'branch',
        elements: [
          { kind: 'shape', tempId: 'tmp-catch', text: '钩子异常 · 进入失败汇合', anchorId: ids[0] },
        ],
      },
    }),
  )
  await expect(labels).toHaveCount(3)
  await inspect(page, info, 'harness')
})

test('V2回归07 向量数据库选型与来源脚注', async ({ page }, info) => {
  const labels = await render(page, {
    layout: 'grid',
    columns: 2,
    elements: [
      'Milvus · 分布式向量检索',
      'Qdrant · 向量过滤',
      '来源 · milvus.io/docs 与 qdrant.tech/documentation，召回阈值 &gt; 0',
    ].map((text, i) => ({ kind: i === 2 ? 'text' : 'shape', tempId: 'tmp-db-' + i, text })),
  })
  await expect(labels.filter({ hasText: '召回阈值 > 0' })).toHaveCount(1)
  await inspect(page, info, 'sources')
})
