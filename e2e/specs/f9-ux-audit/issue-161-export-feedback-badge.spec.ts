/**
 * issue #161 回归：导出成败反馈与「包含来源标记」开关。
 * 1) SVG / PNG / JSON / 故障复现包导出成功后都弹出「已导出 <文件名>」，文件名与实际下载一致；
 *    PNG 生成失败时弹出说明原因的失败提示，且不产生下载；
 * 2) 开关默认关闭：关闭时下载的 SVG 与 PNG 不含来源标记且连线、文字位置不变，打开后保留；
 *    偏好写入本地存储并在刷新后保持；开关只影响导出，不改动画布上的归因显示；
 * 3) 画布未显示来源标记时开关打开后给出提示；开关文字字号不小于 12px、对比度不低于 4.5:1；
 * 4) 深色主题下选择「跟随主题」时导出的 SVG 与 PNG 背景与画布一致。
 *
 * PNG 的像素断言在真实浏览器里解码下载到的文件完成，不依赖任何图像库。
 */

import { readFileSync } from 'node:fs'
import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { EXPORT_INCLUDE_BADGE_KEY } from '../../../src/app/exportPreference'
import { DARK_THEME_PRESETS, getThemePreset } from '../../../src/app/themePresets'
import { ATTRIBUTION_PALETTE } from '../../../src/canvas/attribution'
import {
  expectMinVisibleFontSize,
  expectTextContrastAtLeast,
  switchThemePreset,
} from '../../helpers/a11y'
import {
  enableAttributionLens,
  openBlankCanvasWorkspace,
  openExportMenu,
  sendPromptInRightAgent,
} from '../../helpers/workbench'

/** 角标分组在导出内容里的标记 */
const BADGE_MARK = 'data-role="attribution-badge"'
/** 角标分组内部只有矩形与文字、没有嵌套分组，可按开闭标签整体移除 */
const BADGE_GROUP_PATTERN = /<g data-role="attribution-badge"[\s\S]*?<\/g>/g
/** 导出 PNG 的固定尺寸：画布 1200×800 的 2 倍 */
const EXPORT_PNG_WIDTH = 2400
const EXPORT_PNG_HEIGHT = 1600
/** 本地用户角标的两种可见配色：小标签底色与元素外圈的归因描边 */
const USER_BADGE_COLORS = [
  ATTRIBUTION_PALETTE.user.badgeBg,
  ATTRIBUTION_PALETTE.user.accent,
] as const
/** PNG 里判定「与角标配色一致」的每通道容差 */
const COLOR_TOLERANCE = 8

const PNG_FAILURE_TEXT = '导出 PNG 失败：浏览器无法创建图像画布，可改用「导出 SVG 矢量图」'

/** 从顶栏导出菜单点击一项并等待下载完成，返回下载文件名与文件字节（菜单已打开时不重复点开） */
async function exportFromFileMenu(
  page: Page,
  testId: string,
): Promise<{ filename: string; bytes: Buffer }> {
  if (!(await page.getByTestId('export-popover').isVisible())) {
    await openExportMenu(page)
  }
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId(testId).click(),
  ])
  const path = await download.path()
  expect(path, '下载应当已落盘到临时文件').not.toBeNull()
  return { filename: download.suggestedFilename(), bytes: readFileSync(path!) }
}

/** 在真实浏览器里解析导出的 SVG，取出每个元素分组内图形与文字标签的几何属性 */
function readElementGeometry(page: Page, svg: string): Promise<Record<string, string[]>> {
  return page.evaluate((xml) => {
    const doc = new DOMParser().parseFromString(xml, 'image/svg+xml')
    const parserError = doc.querySelector('parsererror')
    if (parserError !== null) {
      throw new Error(`导出的 SVG 无法解析：${parserError.textContent ?? ''}`)
    }
    const result: Record<string, string[]> = {}
    for (const group of Array.from(doc.querySelectorAll('g[data-element-id]'))) {
      const id = group.getAttribute('data-element-id') ?? ''
      // 取分组内全部图形与文字节点（任意嵌套深度），角标分组里的不算
      result[id] = Array.from(group.querySelectorAll('*'))
        .filter(
          (node) =>
            node.tagName.toLowerCase() !== 'g' &&
            node.closest('[data-role="attribution-badge"]') === null,
        )
        .map((node) =>
          [
            node.tagName,
            ...[
              'x',
              'y',
              'width',
              'height',
              'd',
              'points',
              'cx',
              'cy',
              'r',
              'x1',
              'y1',
              'x2',
              'y2',
            ].map((name) => `${name}=${node.getAttribute(name) ?? ''}`),
          ].join(' '),
        )
    }
    return result
  }, svg)
}

/** 解析导出的 SVG，统计直接挂在元素分组下的角标分组数（角标应留在各自的元素分组内） */
function countBadgesInsideElementGroups(page: Page, svg: string): Promise<number> {
  return page.evaluate((xml) => {
    const doc = new DOMParser().parseFromString(xml, 'image/svg+xml')
    let count = 0
    for (const group of Array.from(doc.querySelectorAll('g[data-element-id]'))) {
      for (const child of Array.from(group.children)) {
        if (child.getAttribute('data-role') === 'attribution-badge') {
          count += 1
        }
      }
    }
    return count
  }, svg)
}

interface PngAnalysis {
  readonly width: number
  readonly height: number
  /** 左上角附近一格像素的 rgb，形如 rgb(20, 23, 29) */
  readonly corner: string
  readonly cornerAlpha: number
  /** 区域内与给定配色一致的像素数 */
  readonly matched: number
  /** 区域内参与统计的像素总数 */
  readonly total: number
}

/** 在真实浏览器里解码下载到的 PNG，统计指定区域内与给定配色一致的像素数，并读出背景色 */
async function analyzePng(
  page: Page,
  png: Buffer,
  region: { x: number; y: number; width: number; height: number },
  colors: readonly string[],
): Promise<PngAnalysis> {
  return page.evaluate(
    async ({ pngBase64, region, colors, tolerance }) => {
      const image = new Image()
      image.src = `data:image/png;base64,${pngBase64}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.naturalWidth
      canvas.height = image.naturalHeight
      const context = canvas.getContext('2d')
      if (context === null) throw new Error('无法创建用于校验的图像画布')
      context.drawImage(image, 0, 0)
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height)

      const parseHex = (hex: string) =>
        [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16))
      const targets = colors.map(parseHex)
      const pixel = (x: number, y: number) => {
        const index = (y * canvas.width + x) * 4
        return [data[index]!, data[index + 1]!, data[index + 2]!] as const
      }

      const x0 = Math.max(0, Math.floor(region.x))
      const y0 = Math.max(0, Math.floor(region.y))
      const x1 = Math.min(canvas.width, Math.ceil(region.x + region.width))
      const y1 = Math.min(canvas.height, Math.ceil(region.y + region.height))
      let matched = 0
      let total = 0
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const [r, g, b] = pixel(x, y)
          total += 1
          if (
            targets.some(
              ([tr, tg, tb]) =>
                Math.abs(r - tr!) <= tolerance &&
                Math.abs(g - tg!) <= tolerance &&
                Math.abs(b - tb!) <= tolerance,
            )
          ) {
            matched += 1
          }
        }
      }

      // 取左上角附近（避开贴边的底纹线）一格像素作为背景色样本
      const [r, g, b] = pixel(12, 12)
      return {
        width: canvas.width,
        height: canvas.height,
        cornerAlpha: data[(12 * canvas.width + 12) * 4 + 3]!,
        corner: `rgb(${r}, ${g}, ${b})`,
        matched,
        total,
      }
    },
    { pngBase64: png.toString('base64'), region, colors, tolerance: COLOR_TOLERANCE },
  )
}

/** 在真实浏览器里解码 PNG，读出左上角附近一格像素的颜色（作为背景色样本） */
async function readPngCorner(page: Page, png: Buffer): Promise<string> {
  return (await analyzePng(page, png, { x: 0, y: 0, width: 1, height: 1 }, [])).corner
}

/** 元素外扩 12 个画布单位对应的 PNG 像素区域：角标小标签与归因描边都落在这个范围内 */
async function elementBadgeRegion(page: Page): Promise<{
  x: number
  y: number
  width: number
  height: number
}> {
  const svgBox = await page.locator('.canvas-frame svg').first().boundingBox()
  // 第一个元素（手工新建的矩形）自身的外框：元素内容排在角标分组之前，取分组内第一个 rect
  const nodeBox = await page
    .locator('.canvas-frame svg g[data-element-id] rect')
    .first()
    .boundingBox()
  expect(svgBox).not.toBeNull()
  expect(nodeBox).not.toBeNull()
  const scale = EXPORT_PNG_WIDTH / svgBox!.width
  const margin = 12 * scale
  return {
    x: (nodeBox!.x - svgBox!.x) * scale - margin,
    y: (nodeBox!.y - svgBox!.y) * scale - margin,
    width: nodeBox!.width * scale + margin * 2,
    height: nodeBox!.height * scale + margin * 2,
  }
}

/** 打开导出菜单把「包含来源标记」开关设为目标状态，然后关闭菜单 */
async function setIncludeBadge(page: Page, include: boolean): Promise<void> {
  await openExportMenu(page)
  const toggle = page.getByTestId('export-attribution-switch')
  await expect(toggle).toBeVisible()
  if ((await toggle.isChecked()) !== include) {
    await toggle.click()
  }
  await expect(toggle).toBeChecked({ checked: include })
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('export-popover')).toHaveCount(0)
}

function readBadgePreference(page: Page): Promise<string | null> {
  return page.evaluate((key) => window.localStorage.getItem(key), EXPORT_INCLUDE_BADGE_KEY)
}

/** 把 #rrggbb 转成浏览器像素读数输出的 rgb() 写法 */
function hexToRgbText(hex: string): string {
  const channels = [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16))
  return `rgb(${channels.join(', ')})`
}

/** 把一处实测值写进 Playwright 报告的用例注解，便于评审核对具体数值 */
function annotate(testInfo: TestInfo, label: string, detail: string): void {
  testInfo.annotations.push({ type: '实测', description: `${label}：${detail}` })
}

/** 画布上显示的来源标记数量 */
function canvasBadges(page: Page) {
  return page.locator(`.canvas-frame svg [${BADGE_MARK}]`)
}

test.describe('F9 体验巡查修复回归 · issue #161 导出成败反馈与「包含来源标记」开关', () => {
  test('@F9.19 四种导出成功后都弹出「已导出 <文件名>」且与下载文件名一致', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' })
    await openBlankCanvasWorkspace(page)

    await sendPromptInRightAgent(page, '生成示例流程图')
    const canvasNodes = page.locator('.canvas-frame svg g[data-element-id]')
    await expect(canvasNodes).toHaveCount(6)
    await enableAttributionLens(page)
    const toast = page.getByTestId('app-global-toast')

    // 1. SVG
    const svg = await exportFromFileMenu(page, 'export-svg-btn')
    await expect(toast).toBeVisible()
    await expect(toast).toHaveText(`已导出 ${svg.filename}`)
    await expect(toast).toHaveAttribute('role', 'status')
    expect(svg.filename).toBe('生成示例流程图.svg')
    expect(svg.bytes.toString('utf8')).toContain('xmlns="http://www.w3.org/1999/xhtml"')

    // 2. 高清 PNG（异步生成，完成后才提示）
    const png = await exportFromFileMenu(page, 'export-png-btn')
    await expect(toast).toHaveText(`已导出 ${png.filename}`)
    expect(png.filename).toBe('生成示例流程图.png')
    expect(png.bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))).toBe(
      true,
    )

    // 3. JSON
    const json = await exportFromFileMenu(page, 'export-json-btn')
    await expect(toast).toHaveText(`已导出 ${json.filename}`)
    expect(json.filename).toBe('生成示例流程图.json')
    expect(Object.keys(JSON.parse(json.bytes.toString('utf8')).elements)).toHaveLength(6)

    // 4. 故障复现包：入口在导出菜单底部默认收起的「开发者」分组里
    await openExportMenu(page)
    await page.getByTestId('export-developer-toggle').click()
    const [reproDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-repro-btn').click(),
    ])
    const reproFilename = reproDownload.suggestedFilename()
    await expect(toast).toHaveText(`已导出 ${reproFilename}`)
    expect(reproFilename).toBe('生成示例流程图.repro.json')

    // 成功提示不带失败样式
    await expect(toast).not.toHaveClass(/is-error/)
  })

  test('@F9.19 PNG 生成失败时弹出说明原因的失败提示且不产生下载，随后改用 SVG 可正常导出', async ({
    page,
  }) => {
    // 只让导出用的那张画布（固定 2400×1600）拿不到 2D 上下文，模拟浏览器无法生成位图
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext as (
        this: HTMLCanvasElement,
        contextId: string,
        options?: unknown,
      ) => RenderingContext | null
      HTMLCanvasElement.prototype.getContext = function (
        this: HTMLCanvasElement,
        contextId: string,
        options?: unknown,
      ) {
        if (this.width === 2400 && this.height === 1600) {
          return null
        }
        return original.call(this, contextId, options)
      } as HTMLCanvasElement['getContext']
    })
    let downloadCount = 0
    page.on('download', () => {
      downloadCount += 1
    })

    await openBlankCanvasWorkspace(page)
    await page.getByTestId('toolbar-create-rectangle').dblclick()
    await enableAttributionLens(page)
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(1)

    await openExportMenu(page)
    await page.getByTestId('export-png-btn').click()
    const toast = page.getByTestId('app-global-toast')
    await expect(toast).toBeVisible()
    // 失败提示说明失败的类型与原因，并给出可改用的替代方案
    await expect(toast).toHaveText(PNG_FAILURE_TEXT)
    await expect(toast).toHaveAttribute('role', 'alert')
    await expect(toast).toHaveClass(/is-error/)
    expect(downloadCount, '失败的 PNG 导出不应产生下载').toBe(0)

    // 按提示改用 SVG：正常下载并给出成功提示
    const svg = await exportFromFileMenu(page, 'export-svg-btn')
    await expect(toast).toHaveText(`已导出 ${svg.filename}`)
    await expect(toast).toHaveAttribute('role', 'status')
    await expect(toast).not.toHaveClass(/is-error/)
    expect(downloadCount).toBe(1)
  })

  test('@F9.19 「包含来源标记」默认关闭：关闭时导出不含角标且几何不变，打开后保留，偏好刷新后保持', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'light' })
    await openBlankCanvasWorkspace(page)
    await page.getByTestId('toolbar-create-rectangle').dblclick()
    await enableAttributionLens(page)
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(1)
    // 前置：显式开启透镜后画布显示归因，元素右上角确实有「我」角标
    await expect(canvasBadges(page)).toHaveCount(1)

    // 1. 首次打开：开关关闭，且没有写过偏好
    await openExportMenu(page)
    const toggle = page.getByTestId('export-attribution-switch')
    await expect(toggle).toHaveAttribute('role', 'switch')
    await expect(toggle).not.toBeChecked()
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    expect(await readBadgePreference(page)).toBeNull()
    await expect(page.getByTestId('export-attribution-hint')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('export-popover')).toHaveCount(0)

    // 2. 关闭状态导出 SVG：不含角标，元素本身仍在
    const svgOff = await exportFromFileMenu(page, 'export-svg-btn')
    const svgOffText = svgOff.bytes.toString('utf8')
    expect(svgOffText).not.toContain(BADGE_MARK)
    expect(svgOffText.match(/data-element-id="/g)).toHaveLength(1)
    // 文件是结构完整的 XML，可在真实浏览器里解析
    expect(Object.keys(await readElementGeometry(page, svgOffText))).toHaveLength(1)

    // 3. 关闭状态导出 PNG：角标所在区域没有角标配色，背景与画布一致
    const region = await elementBadgeRegion(page)
    const pngOff = await exportFromFileMenu(page, 'export-png-btn')
    const pngOffAnalysis = await analyzePng(page, pngOff.bytes, region, USER_BADGE_COLORS)
    expect([pngOffAnalysis.width, pngOffAnalysis.height]).toEqual([
      EXPORT_PNG_WIDTH,
      EXPORT_PNG_HEIGHT,
    ])
    expect(pngOffAnalysis.total).toBeGreaterThan(1000)
    expect(pngOffAnalysis.matched, '关闭开关时 PNG 里不应出现角标配色').toBe(0)
    expect(pngOffAnalysis.corner).toBe(
      hexToRgbText(getThemePreset('swiss-daylight').canvas.background),
    )

    // 4. 打开开关：状态与本地偏好同步；画布上的归因显示不随之变化
    await setIncludeBadge(page, true)
    expect(await readBadgePreference(page)).toBe('true')
    await expect(canvasBadges(page)).toHaveCount(1)
    await expect(page.getByTestId('attribution-toggle-btn')).toHaveAttribute('aria-pressed', 'true')

    // 5. 打开状态导出 SVG：角标在元素分组内；除角标分组外与关闭时的文件逐字节一致
    const svgOn = await exportFromFileMenu(page, 'export-svg-btn')
    const svgOnText = svgOn.bytes.toString('utf8')
    expect(svgOnText.match(new RegExp(BADGE_MARK, 'g'))).toHaveLength(1)
    // 角标作为直接子节点留在元素分组内，与画布呈现一致
    expect(await countBadgesInsideElementGroups(page, svgOnText)).toBe(1)
    expect(svgOnText.replace(BADGE_GROUP_PATTERN, '')).toBe(svgOffText)

    // 6. 打开状态导出 PNG：角标所在区域出现角标配色，背景不变
    const pngOn = await exportFromFileMenu(page, 'export-png-btn')
    const pngOnAnalysis = await analyzePng(
      page,
      pngOn.bytes,
      await elementBadgeRegion(page),
      USER_BADGE_COLORS,
    )
    expect(pngOnAnalysis.matched, '打开开关时 PNG 里应出现角标配色').toBeGreaterThan(100)
    expect(pngOnAnalysis.corner).toBe(pngOffAnalysis.corner)

    // 7. 连线与文字位置不变：含节点与连线的流程图上，两种状态的几何属性逐项一致
    await sendPromptInRightAgent(page, '生成示例流程图')
    const canvasNodes = page.locator('.canvas-frame svg g[data-element-id]')
    await expect(canvasNodes).toHaveCount(7)
    await expect(canvasBadges(page)).toHaveCount(7)
    const flowOnText = (await exportFromFileMenu(page, 'export-svg-btn')).bytes.toString('utf8')
    await setIncludeBadge(page, false)
    const flowOffText = (await exportFromFileMenu(page, 'export-svg-btn')).bytes.toString('utf8')
    const flowOnGeometry = await readElementGeometry(page, flowOnText)
    const flowOffGeometry = await readElementGeometry(page, flowOffText)
    // 元素总数 7：1 个手工矩形 + 流程图的 6 个节点与连线
    expect(Object.keys(flowOffGeometry)).toHaveLength(7)
    expect(Object.keys(flowOnGeometry)).toHaveLength(7)
    expect(flowOnGeometry).toEqual(flowOffGeometry)
    // 比对范围覆盖连线路径与节点文字标签
    const shapes = Object.values(flowOnGeometry).flat()
    expect(shapes.some((shape) => shape.startsWith('path'))).toBe(true)
    expect(shapes.some((shape) => shape.startsWith('foreignObject'))).toBe(true)
    expect(flowOnText.match(new RegExp(BADGE_MARK, 'g'))).toHaveLength(7)
    expect(await countBadgesInsideElementGroups(page, flowOnText)).toBe(7)
    expect(flowOffText).not.toContain(BADGE_MARK)

    // 8. 刷新后偏好保持为打开；关回后写入关闭并立即生效
    await setIncludeBadge(page, true)
    await page.reload()
    await expect(page.locator('.canvas-stage')).toBeVisible()
    await openExportMenu(page)
    await expect(page.getByTestId('export-attribution-switch')).toBeChecked()
    await page.keyboard.press('Escape')
    await setIncludeBadge(page, false)
    expect(await readBadgePreference(page)).toBe('false')
    const svgOffAgain = await exportFromFileMenu(page, 'export-svg-btn')
    expect(svgOffAgain.bytes.toString('utf8')).not.toContain(BADGE_MARK)
  })

  test('@F9.19 开关位于常规导出项之后、开发者分组之前，文字不小于 12px 且对比度不低于 4.5:1；画布未显示角标时给出提示', async ({
    page,
  }, testInfo) => {
    await page.emulateMedia({ colorScheme: 'light' })
    await openBlankCanvasWorkspace(page)
    await page.getByTestId('toolbar-create-rectangle').dblclick()
    await enableAttributionLens(page)
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(1)

    // 1. 位置与结构：默认视图仍只有 3 个常规导出项，开关在 JSON 项之后、开发者分组之前
    await openExportMenu(page)
    const popover = page.getByTestId('export-popover')
    await expect(popover.locator('.popover-action-item')).toHaveCount(3)
    await expect(page.getByTestId('export-repro-btn')).toHaveCount(0)
    const jsonBox = await page.getByTestId('export-json-btn').boundingBox()
    const optionBox = await page.getByTestId('export-attribution-option').boundingBox()
    const developerBox = await page.getByTestId('export-developer-toggle').boundingBox()
    expect(jsonBox).not.toBeNull()
    expect(optionBox).not.toBeNull()
    expect(developerBox).not.toBeNull()
    expect(optionBox!.y).toBeGreaterThanOrEqual(jsonBox!.y + jsonBox!.height)
    expect(developerBox!.y).toBeGreaterThanOrEqual(optionBox!.y + optionBox!.height)
    // 导出菜单的说明文字不再出现内部类型名
    expect(await popover.textContent()).not.toContain('CanvasDocument')
    await expect(page.getByTestId('export-json-btn')).toContainText('可用于备份或再次导入')

    // 2. 开关文字：字号不小于 12px，浅色主题下对比度不低于 4.5:1（实测值写入用例注解）
    const option = page.getByTestId('export-attribution-option')
    const switchTextSizes = await expectMinVisibleFontSize(
      page,
      '[data-testid="export-attribution-option"]',
      12,
      '导出菜单「包含来源标记」开关',
    )
    annotate(
      testInfo,
      '开关标题与说明文字最小字号',
      `${Math.min(...switchTextSizes.map((sample) => sample.fontSize))}px（共 ${switchTextSizes.length} 处可见文字）`,
    )
    const titleContrast = await expectTextContrastAtLeast(option.locator('strong'), 4.5, {
      label: '「包含来源标记」标题',
    })
    annotate(
      testInfo,
      '「包含来源标记」标题对比度',
      `${titleContrast.ratio.toFixed(2)}:1（前景 ${titleContrast.fg} / 背景 ${titleContrast.bg}）`,
    )
    const descriptionContrast = await expectTextContrastAtLeast(
      option.locator('.export-option-text > span'),
      4.5,
      {
        label: '「包含来源标记」说明文字',
      },
    )
    annotate(
      testInfo,
      '「包含来源标记」说明文字对比度',
      `${descriptionContrast.ratio.toFixed(2)}:1（前景 ${descriptionContrast.fg} / 背景 ${descriptionContrast.bg}）`,
    )

    // 3. 顶栏关闭「来源」：画布上不再显示角标，此时打开开关会提示导出结果同样不含角标
    await page.keyboard.press('Escape')
    await page.getByTestId('attribution-toggle-btn').click()
    await expect(canvasBadges(page)).toHaveCount(0)
    await openExportMenu(page)
    await page.getByTestId('export-attribution-switch').click()
    const hint = page.getByTestId('export-attribution-hint')
    await expect(hint).toHaveText(
      '画布当前未显示来源标记，导出结果也不会包含；可在顶栏点「归属」打开',
    )
    const hintTextSizes = await expectMinVisibleFontSize(
      page,
      '[data-testid="export-attribution-option"]',
      12,
      '开关打开且带提示时',
    )
    annotate(
      testInfo,
      '带提示时开关区域最小字号',
      `${Math.min(...hintTextSizes.map((sample) => sample.fontSize))}px（共 ${hintTextSizes.length} 处可见文字）`,
    )
    const hintContrast = await expectTextContrastAtLeast(hint, 4.5, {
      label: '「画布当前未显示来源标记」提示',
    })
    annotate(
      testInfo,
      '「画布当前未显示来源标记」提示对比度',
      `${hintContrast.ratio.toFixed(2)}:1（前景 ${hintContrast.fg} / 背景 ${hintContrast.bg}）`,
    )
    // 开关打开而画布未显示角标：导出结果确实不含角标
    const svgHidden = await exportFromFileMenu(page, 'export-svg-btn')
    expect(svgHidden.bytes.toString('utf8')).not.toContain(BADGE_MARK)

    // 4. 画布重新显示角标后提示消失，开关保持打开；关闭开关后不再出现提示
    await page.getByTestId('attribution-toggle-btn').click()
    await expect(canvasBadges(page)).toHaveCount(1)
    await openExportMenu(page)
    await expect(page.getByTestId('export-attribution-switch')).toBeChecked()
    await expect(hint).toHaveCount(0)
    await page.getByTestId('export-attribution-switch').click()
    await expect(page.getByTestId('export-attribution-switch')).not.toBeChecked()
    await expect(hint).toHaveCount(0)
  })

  test('@F9.19 深色主题下选择「跟随主题」时导出的 SVG 与 PNG 背景与画布一致（开关关闭与打开各验一次）', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    await page.getByTestId('toolbar-create-rectangle').dblclick()
    await enableAttributionLens(page)
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(1)
    const canvasBackground = page.locator('.canvas-frame svg [data-role="canvas-background"]')

    expect(DARK_THEME_PRESETS.length).toBe(4)
    for (const preset of DARK_THEME_PRESETS) {
      await switchThemePreset(page, preset.id)
      // 画布本身的背景跟随主题
      await expect(canvasBackground).toHaveAttribute('fill', preset.canvas.background)
      const expectedBackground = hexToRgbText(preset.canvas.background)

      // 关闭开关：SVG 背景与画布一致且不含角标，PNG 左上角像素等于画布背景
      await setIncludeBadge(page, false)
      const svgOffText = (await exportFromFileMenu(page, 'export-svg-btn')).bytes.toString('utf8')
      expect(svgOffText, preset.id).toContain('data-role="canvas-background"')
      expect(svgOffText, preset.id).toContain(`fill="${preset.canvas.background}"`)
      expect(svgOffText, preset.id).not.toContain(BADGE_MARK)
      const pngOff = await exportFromFileMenu(page, 'export-png-btn')
      const cornerOff = await readPngCorner(page, pngOff.bytes)
      expect(cornerOff, `${preset.id} 关闭开关时的 PNG 背景`).toBe(expectedBackground)

      // 打开开关：保留角标，背景不因此改变
      await setIncludeBadge(page, true)
      const svgOnText = (await exportFromFileMenu(page, 'export-svg-btn')).bytes.toString('utf8')
      expect(svgOnText, preset.id).toContain(`fill="${preset.canvas.background}"`)
      expect(svgOnText.match(new RegExp(BADGE_MARK, 'g')), preset.id).toHaveLength(1)
      const pngOn = await exportFromFileMenu(page, 'export-png-btn')
      const cornerOn = await readPngCorner(page, pngOn.bytes)
      expect(cornerOn, `${preset.id} 打开开关时的 PNG 背景`).toBe(expectedBackground)
    }
  })

  test('@F9.19 深色主题显式换底和切回跟随主题时，SVG 和 PNG 一致且原画布不变', async ({ page }) => {
    await openBlankCanvasWorkspace(page)
    await page.getByTestId('toolbar-create-rectangle').dblclick()
    const preset = DARK_THEME_PRESETS[0]!
    await switchThemePreset(page, preset.id)
    for (const mode of ['white', 'transparent', 'theme'] as const) {
      await openExportMenu(page)
      await page.getByTestId('export-bg-' + mode).click()
      const svg = await exportFromFileMenu(page, 'export-svg-btn')
      const fill = await page.evaluate((source) => {
        const doc = new DOMParser().parseFromString(source, 'image/svg+xml')
        if (doc.querySelector('parsererror')) throw new Error('SVG 解析失败')
        return doc.querySelector('[data-role="canvas-background"]')?.getAttribute('fill') ?? null
      }, svg.bytes.toString('utf8'))
      const png = await exportFromFileMenu(page, 'export-png-btn')
      const { corner, cornerAlpha } = await analyzePng(
        page,
        png.bytes,
        { x: 0, y: 0, width: 1, height: 1 },
        [],
      )
      if (mode === 'transparent') {
        expect(fill).toBeNull()
        expect(cornerAlpha).toBe(0)
      } else {
        const color = mode === 'white' ? '#ffffff' : preset.canvas.background
        expect(fill).toBe(color)
        expect(corner).toBe(hexToRgbText(color))
        expect(cornerAlpha).toBe(255)
      }
      await expect(
        page.locator('.canvas-frame svg [data-role="canvas-background"]'),
      ).toHaveAttribute('fill', preset.canvas.background)
    }
  })
})
