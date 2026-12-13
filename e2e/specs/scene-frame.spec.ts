/**
 * Scene Frame 容器（issue #199）真机 E2E 冒烟：
 * 1) 预置结构化场景后出现带标题的 Frame,包围全部归属元素；
 * 2) 拖出一个节点后点「重排」:解绑节点坐标不变、框内元素按引擎重排；普通撤销恢复归属；
 * 3) 拖动 Frame 标题栏整框平移,一次撤销整体回位。
 *
 * 用确定性小场景预置文档,避免 Mock create_scene 的大版面与视图跟随/抽屉浮层时序干扰。
 */

import { expect, test, type Page } from '@playwright/test'
import { createEmptyCanvasDocument } from '../../src/shared/element'
import { createHlc } from '../../src/shared/transaction'
import { openSeededCanvasWorkspace } from '../helpers/workbench'

const ALL = '.canvas-frame svg g[data-element-id]'
const FRAME = '[data-testid="scene-frame"]'
const SCENE_ID = 'scene-e2e'

/** 读取每个元素分组的落库 position(画布逻辑坐标) */
async function positions(page: Page): Promise<Record<string, string>> {
  return page.locator(ALL).evaluateAll((nodes) =>
    Object.fromEntries(
      nodes.map((group) => {
        const id = group.getAttribute('data-element-id') ?? ''
        const geometry = group.querySelector('rect, ellipse, polygon, foreignObject')
        return [id, `${geometry?.getAttribute('x') ?? ''},${geometry?.getAttribute('y') ?? ''}`]
      }),
    ),
  )
}

function shape(id: string, x: number, y: number, sceneId?: string) {
  return {
    id,
    type: 'shape' as const,
    shapeKind: 'rectangle' as const,
    position: { x, y },
    size: { width: 120, height: 60 },
    text: id,
    style: {},
    ...(sceneId === undefined ? {} : { sceneId }),
  }
}

function seededDocument() {
  const doc = createEmptyCanvasDocument({ id: 'doc-frame-e2e', title: 'Frame 冒烟画布' })
  const elements = {
    [SCENE_ID]: {
      id: SCENE_ID,
      type: 'scene' as const,
      template: 'product-mindmap',
      title: 'E2E 导图',
      spec: {
        template: 'product-mindmap',
        title: 'E2E 导图',
        intro: '预置场景',
        root: '根节点',
        branches: [
          { label: '分支一', detail: '要点一' },
          { label: '分支二', detail: '要点二' },
        ],
        specs: [{ label: '参数', value: '值' }],

        suitableFor: '冒烟测试',
      },
      position: { x: 100, y: 100 },
      size: { width: 340, height: 160 },
      style: {},
    },
    a: shape('a', 100, 100, SCENE_ID),
    b: shape('b', 320, 200, SCENE_ID),
  }
  return { ...doc, elements }
}

test.describe('Scene Frame 容器与归属边界（#199）', () => {
  test('@F2.13 场景 Frame 包围元素、拖出即解绑、重排不误伤与整框单事务平移', async ({ page }) => {
    const document = seededDocument()
    await openSeededCanvasWorkspace(page, {
      document,
      transactions: [
        {
          id: 'tx-seed-frame',
          origin: 'agent',
          actorId: 'agent-e2e',
          episode: 'ep-seed-frame',
          hlc: createHlc(1_700_000_000_000, 1),
          operations: Object.values(document.elements).map((element) => ({
            kind: 'create' as const,
            element,
          })),
        },
      ],
    })

    // 画板挂载后会从 scale(1) 过渡到自动适配缩放(220ms),过渡中元素屏幕坐标持续变化;
    // 等过渡结束再按屏幕包围盒计算拖拽坐标,避免落点漂移
    await page.waitForTimeout(400)

    // 1. Frame 包围全部归属元素,层内不产生 data-element-id
    const frame = page.locator(FRAME)
    await expect(frame).toBeVisible()
    await expect(frame).toHaveAttribute('data-scene-id', SCENE_ID)
    await expect(frame).toContainText('E2E 导图')
    await expect(frame.locator('[data-element-id]')).toHaveCount(0)
    await expect(page.locator(ALL)).toHaveCount(2)
    const before = await positions(page)
    expect(Object.keys(before)).toHaveLength(2)

    // 2. 拖出节点 a 到 Frame 外(仍在画板内,且落在重排后版式的空白区)
    const nodeA = page.locator(`${ALL}[data-element-id="a"] rect`).first()
    const nodeBox = await nodeA.boundingBox()
    const svgBox = await page.locator('.canvas-frame svg').first().boundingBox()
    expect(nodeBox).not.toBeNull()
    expect(svgBox).not.toBeNull()
    // CanvasView 固定 1200x800:用 svg 的屏幕包围盒把逻辑坐标换算成页面坐标,不依赖当前缩放
    const scale = svgBox!.width / 1200
    const grab = {
      x: (nodeBox!.x + nodeBox!.width / 2 - svgBox!.x) / scale,
      y: (nodeBox!.y + nodeBox!.height / 2 - svgBox!.y) / scale,
    }
    // 落点选在逻辑坐标 (8,120):重排后的 product-mindmap 版式在 x<350、y 82..350 留空,
    // 避开标题区(y 40..82)、左栏结构树(y>=350)与右侧参数卡(x>=680),避免重排碰撞检查误判
    await page.mouse.move(nodeBox!.x + nodeBox!.width / 2, nodeBox!.y + nodeBox!.height / 2)
    await page.mouse.down()
    await page.mouse.move(
      svgBox!.x + (8 + grab.x - 100) * scale,
      svgBox!.y + (120 + grab.y - 100) * scale,
      { steps: 8 },
    )
    await page.mouse.up()
    const detached = await positions(page)
    expect(detached.a).not.toBe(before.a)

    // 3. 一键重排:解绑节点坐标不变；有可达布局时归属元素被引擎重建。
    //    重排是异步工具调用:以「元素被重建」或「失败 toast」作为完成信号,避免固定等待。
    await page.getByTestId('scene-frame-reflow').click()
    let reflowError: string | null = null
    await expect
      .poll(
        async () => {
          const toast = (await page.getByTestId('workbench-toast').allTextContents()).join('')
          reflowError = toast.includes('重排未完成') ? toast : null
          return reflowError ?? (Object.keys(await positions(page)).length > 2 ? 'ok' : '')
        },
        { timeout: 15_000 },
      )
      .not.toBe('')
    expect(reflowError).toBeNull()
    const afterReflow = await positions(page)
    expect(afterReflow.a).toBe(detached.a)

    // 4. 普通撤销:先撤销重排事务,再撤销解绑事务,Frame 重新包住 a
    // 工作区舞台左上角已收圆，在顶边内侧空白处点击，避开圆角与缩放按钮。
    await page.locator('.canvas-stage').click({ position: { x: 32, y: 5 } })
    await page.keyboard.press('Control+z')
    await page.keyboard.press('Control+z')
    await expect(page.locator(ALL)).toHaveCount(2)
    await expect(frame).toBeVisible()
    const restoredFrame = await frame.locator('[data-role="scene-frame-border"]').boundingBox()
    const restoredNode = await page
      .locator(`${ALL}[data-element-id="a"] rect`)
      .first()
      .boundingBox()
    expect(restoredFrame).not.toBeNull()
    expect(restoredNode).not.toBeNull()
    expect(restoredNode!.x).toBeGreaterThanOrEqual(restoredFrame!.x)
    expect(restoredNode!.y).toBeGreaterThanOrEqual(restoredFrame!.y)

    // 5. 标题栏整框平移,一次撤销整体回位;归属节点同步移动
    const beforeMove = await positions(page)
    const title = page.locator('[data-role="scene-frame-title"]')
    const titleBox = await title.boundingBox()
    expect(titleBox).not.toBeNull()
    await page.mouse.move(titleBox!.x + 40, titleBox!.y + titleBox!.height / 2)
    await page.mouse.down()
    await page.mouse.move(titleBox!.x + 70, titleBox!.y + titleBox!.height / 2 + 20, { steps: 6 })
    await page.mouse.up()
    const afterMove = await positions(page)
    expect(afterMove.b).not.toBe(beforeMove.b)
    await page.keyboard.press('Control+z')
    const restored = await positions(page)
    expect(restored.b).toBe(beforeMove.b)
  })
})
