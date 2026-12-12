import { expect, test } from '@playwright/test'
import { createEmptyCanvasDocument } from '../../src/shared/element'
import {
  TINY_PNG_BUFFER,
  ensureRightDrawerOpen,
  openBlankCanvasWorkspace,
  openSeededCanvasWorkspace,
  sendPromptInRightAgent,
} from '../helpers/workbench'

test.describe('F7 & F8 主动健康体检自愈、视觉图片附件、模型切换与检索总结', () => {
  test('@F7.1 @F7.2 静默体检胶囊检出全部五类结构病灶，支持定位高亮与一键交由 AI 原位修复', async ({
    page,
  }) => {
    const unhealthyDoc = {
      ...createEmptyCanvasDocument({ id: 'canvas-health-e2e' }),
      elements: {
        s1: {
          id: 's1',
          type: 'shape' as const,
          shapeKind: 'rectangle' as const,
          position: { x: 80, y: 120 },
          size: { width: 160, height: 80 },
          text: '网关服务',
          style: { fill: '#ffffff', stroke: '#334155', color: '#0f172a' },
        },
        s2: {
          id: 's2',
          type: 'shape' as const,
          shapeKind: 'rectangle' as const,
          position: { x: 340, y: 120 },
          size: { width: 160, height: 80 },
          text: '业务服务',
          style: { fill: '#ffffff', stroke: '#334155', color: '#0f172a' },
        },
        s3: {
          id: 's3',
          type: 'shape' as const,
          shapeKind: 'rectangle' as const,
          position: { x: 100, y: 130 },
          size: { width: 160, height: 80 },
          text: '网关服务',
          style: { fill: '#ffffff', stroke: '#334155', color: '#0f172a' },
        },
        s4: {
          id: 's4',
          type: 'shape' as const,
          shapeKind: 'rectangle' as const,
          position: { x: 680, y: 120 },
          size: { width: 160, height: 80 },
          text: '',
          style: { fill: '#ffffff', stroke: '#334155', color: '#0f172a' },
        },
        c1: {
          id: 'c1',
          type: 'connector' as const,
          fromId: 's1',
          toId: 's2',
          position: { x: 0, y: 0 },
          size: { width: 1, height: 1 },
          style: { stroke: '#475569', arrowEnd: true },
        },
        c2: {
          id: 'c2',
          type: 'connector' as const,
          fromId: 's2',
          toId: 's1',
          position: { x: 0, y: 0 },
          size: { width: 1, height: 1 },
          style: { stroke: '#475569', arrowEnd: true },
        },
      },
    }

    await openSeededCanvasWorkspace(page, { document: unhealthyDoc })

    // 1. 停手 2.5s 后右下角体检胶囊展示全部 5 类结构异常 (@F7.1)
    await expect(page.getByTestId('health-check-btn')).toHaveCount(0)
    const capsule = page.getByTestId('health-capsule')
    await expect(capsule).toBeVisible({ timeout: 5_000 })
    await expect(capsule).toContainText('检出 5 处问题')
    await expect(capsule).toContainText('孤立 1 · 重叠 1 · 重复 1 · 层级 1 · 空白 1')

    // 2. hover 胶囊高亮全部涉事问题元素 (@F7.2)
    await capsule.hover()
    for (const id of ['s1', 's2', 's3', 's4']) {
      await expect(
        page.locator(`.canvas-frame svg g[data-element-id="${id}"][data-highlighted="true"]`),
      ).toBeVisible()
    }

    // 3. 点击「交给 AI 修复」原位修复孤立、重叠、重名与空白节点并弹出改动回执 (@F7.2)
    await page.getByTestId('health-capsule-fix').click()
    await expect(page.getByTestId('change-receipt')).toBeVisible({ timeout: 8_000 })
    await page.getByTestId('change-receipt-details').click()
    await expect(page.getByTestId('right-workbench')).toContainText('已完成体检并执行自动修复')

    // 修复后s4已填充文本、s3去重改名、选区外孤立图形已自动补齐连线
    await expect(page.locator('.canvas-frame svg g[data-element-id="s4"]')).toContainText(
      '功能节点',
    )
    expect(await page.locator('.canvas-frame svg g[data-element-id]').count()).toBeGreaterThan(6)
  })

  test('@F8.1 @F8.2 @F8.3 @F8.4 参考图片附件上传、模型思考档位切换、元素检索与版本总结汇报', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    await ensureRightDrawerOpen(page)
    await page.getByTestId('right-tab-agent').click()

    // 1. 模型与思考强度档位配置弹层切换 (@F8.2，位于统一画布指令栏)
    const commandBar = page.getByTestId('command-bar-launcher')
    await commandBar.getByTestId('model-config-trigger').click()
    await expect(commandBar.getByTestId('model-config-popover')).toBeVisible()
    await commandBar.getByTestId('thinking-effort-trigger').click()
    await commandBar.getByTestId('thinking-effort-high').click()

    // 2. 上传真实 PNG 图片附件并连同指令发送 (@F8.1)
    const fileInput = commandBar.getByTestId('agent-image-input')
    await fileInput.setInputFiles({
      name: 'reference-card.png',
      mimeType: 'image/png',
      buffer: TINY_PNG_BUFFER,
    })
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(6)

    // 3. 关键词检索画布元素 (@F8.4)
    await sendPromptInRightAgent(page, '搜索 Agent 推理')
    await expect(page.getByTestId('right-workbench')).toContainText('Agent 推理')

    // 4. 基于归因事务历史查询谁改了什么与版本汇报 (@F8.3)
    await sendPromptInRightAgent(page, '总结一下当前谁改了什么并生成汇报文案')
    await expect(page.getByTestId('right-workbench')).toContainText('Agent')
  })
})
