import { expect, type Locator, type Page } from '@playwright/test'
import type { ThemePresetId } from '../../src/app/themePresets'

/**
 * 可访问性真机度量工具：供 E2E 对 WCAG 对比度与可见文字字号做断言。
 *
 * 统一口径：
 * - 对比度按 WCAG 2.x 相对亮度公式计算；背景色自底向上逐层合成半透明底色（最底层回退为白色）；
 * - 可见文字 = 有非空文本节点、参与布局、且祖先链上没有被 display / visibility / opacity 隐藏的元素；
 * - 画布节点文字（`foreignObject` 内的 `div[data-role="element-label"]` 或 SVG `<text>`）的底色取
 *   「向上逐层找到的第一个包围文字中心点且有填充的图形」，再叠加画布背景与容器底色。
 */

export interface ContrastSample {
  /** 合成后的前景色，形如 rgb(29, 35, 43) / rgba(29, 35, 43, 0.6) */
  readonly fg: string
  /** 合成后的背景色 */
  readonly bg: string
  /** WCAG 对比度，取值 1 ~ 21 */
  readonly ratio: number
  /**
   * 祖先链上是否存在未被不透明底色盖住的背景图（渐变等）；
   * 为 true 时文字下方的外观无法由纯色合成得到，ratio 仅供参考
   */
  readonly hasBackgroundImage: boolean
}

export interface VisibleTextSample {
  /** 文本内容（折叠空白后截取前 40 字） */
  readonly text: string
  /** 计算字号（px） */
  readonly fontSize: number
  /** 计算字重 */
  readonly fontWeight: number
  /** 承载文本的元素标签 */
  readonly tag: string
  /** 承载文本的元素 class */
  readonly className: string
}

/**
 * 页面内度量函数：在浏览器上下文内执行，只引用传入的元素与参数，不引用模块作用域的任何变量。
 * mode 为 'html' 时只合成祖先链的 background-color；为 'canvas' 时额外叠加画布背景与承托文字的图形。
 */
function measureInPage(el: Element, mode: 'html' | 'canvas' | 'stroke'): ContrastSample {
  type Tuple = [number, number, number, number]
  const parseColor = (color: string): Tuple | null => {
    if (!color || color === 'none') return null
    const match = /^rgba?\(([^)]+)\)$/.exec(color.trim())
    if (match) {
      const parts = match[1]!
        .split(/[,\s/]+/)
        .filter(Boolean)
        .map(Number)
      if (parts.length >= 3 && parts.every((part) => Number.isFinite(part))) {
        return [parts[0]!, parts[1]!, parts[2]!, parts.length > 3 ? parts[3]! : 1]
      }
    }
    // 其余颜色语法（oklch()/color() 等）经 canvas 取色回退
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = color
    ctx.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
    return [r!, g!, b!, a! / 255]
  }
  const blend = (top: Tuple, bottom: Tuple): Tuple => {
    const alpha = top[3] + bottom[3] * (1 - top[3])
    if (alpha === 0) return [0, 0, 0, 0]
    const mix = (index: number) =>
      (top[index]! * top[3] + bottom[index]! * bottom[3] * (1 - top[3])) / alpha
    return [mix(0), mix(1), mix(2), alpha]
  }
  const channel = (value: number) => {
    const s = value / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  const luminance = (color: Tuple) =>
    0.2126 * channel(color[0]) + 0.7152 * channel(color[1]) + 0.0722 * channel(color[2])
  const contrast = (left: Tuple, right: Tuple) => {
    const a = luminance(left)
    const b = luminance(right)
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
  }
  const format = (color: Tuple) => {
    const [r, g, b, a] = color
    return a! >= 0.999
      ? `rgb(${Math.round(r!)}, ${Math.round(g!)}, ${Math.round(b!)})`
      : `rgba(${Math.round(r!)}, ${Math.round(g!)}, ${Math.round(b!)}, ${a!.toFixed(3)})`
  }

  // 自根向下的祖先链底色（最底层在前）
  const layers: Tuple[] = []
  // 祖先链上的背景图（渐变等）如果在更靠近文字的一侧已被不透明底色盖住，就不影响文字下方的外观，
  // 测得的比值依然可信；只有直到文字本身都还没被盖住时才标记 hasBackgroundImage
  let pendingImage = false
  let coverAlpha = 0
  const chain: Element[] = []
  for (let node: Element | null = el; node; node = node.parentElement) chain.unshift(node)
  for (const node of chain) {
    const style = getComputedStyle(node)
    // 同一节点内背景色画在背景图之下：先累积背景色的遮挡，再登记本节点的背景图
    const color = parseColor(style.backgroundColor)
    if (color && color[3] > 0) {
      layers.push(color)
      if (pendingImage) {
        coverAlpha = color[3] + coverAlpha * (1 - color[3])
        if (coverAlpha >= 0.999) pendingImage = false
      }
    }
    if (style.backgroundImage && style.backgroundImage !== 'none') {
      pendingImage = true
      coverAlpha = 0
    }
  }
  const hasBackgroundImage = pendingImage

  if (mode === 'canvas') {
    // 画布背景矩形垫在所有节点之下
    const canvasBackground = el.closest('svg')?.querySelector('[data-role="canvas-background"]')
    if (canvasBackground) {
      const fill = parseColor(getComputedStyle(canvasBackground).fill)
      if (fill && fill[3] > 0) layers.push(fill)
    }
    // 承托文字的图形：自文字向上逐层查找，在最近的元素分组内取第一个包围文字中心点且有填充的图形
    const box = el.getBoundingClientRect()
    const centerX = box.left + box.width / 2
    const centerY = box.top + box.height / 2
    const scope = el.closest('g[data-element-id]')
    let backed = false
    for (let node = el.parentElement; node && !backed; node = node.parentElement) {
      if (node instanceof SVGElement) {
        const shapes = node.querySelectorAll('rect, path, polygon, polyline, circle, ellipse')
        for (const shape of Array.from(shapes)) {
          const fill = parseColor(getComputedStyle(shape).fill)
          if (!fill || fill[3] === 0) continue
          const shapeBox = shape.getBoundingClientRect()
          const contains =
            centerX >= shapeBox.left &&
            centerX <= shapeBox.right &&
            centerY >= shapeBox.top &&
            centerY <= shapeBox.bottom
          if (contains) {
            layers.push(fill)
            backed = true
            break
          }
        }
      }
      if (node === scope) break
    }
  }

  let bg: Tuple = [255, 255, 255, 1]
  for (const layer of layers) bg = blend(layer, bg)

  // SVG 文字类元素的前景色取 fill，其余（含 foreignObject 内的 HTML）取 color
  const ownStyle = getComputedStyle(el)
  const tag = el.tagName.toLowerCase()
  const fill =
    (tag === 'text' || tag === 'tspan' || tag === 'textpath') && ownStyle.fill !== 'none'
      ? parseColor(ownStyle.fill)
      : null
  // 缩略图描边与 SVG 预览底色比较，缺少描边等价于全透明。
  const raw: Tuple =
    mode === 'stroke'
      ? (parseColor(ownStyle.stroke) ?? [0, 0, 0, 0])
      : (fill ?? parseColor(ownStyle.color) ?? [0, 0, 0, 1])
  const fg: Tuple = raw[3] < 1 ? blend(raw, bg) : raw
  return { fg: format(fg), bg: format(bg), ratio: contrast(fg, bg), hasBackgroundImage }
}

/**
 * 测量某个 HTML 元素文字与其有效背景色的对比度。
 * 传入的定位器应尽量指向直接承载文字的最小元素（如 `.confirm-dialog h2`）。
 */
export async function measureTextContrast(locator: Locator): Promise<ContrastSample> {
  return locator.evaluate(measureInPage, 'html' as const)
}

/** 测量画布节点文字（节点标题、连线标签、归因角标文字）与其底色的对比度 */
export async function measureCanvasTextContrast(locator: Locator): Promise<ContrastSample> {
  return locator.evaluate(measureInPage, 'canvas' as const)
}

export interface ContrastExpectOptions {
  /** 断言失败信息里的位置说明，便于定位是哪一处不达标 */
  readonly label?: string
  /** 祖先链存在背景图（渐变）时是否放行；默认不放行，因为此时测得的比值不可信 */
  readonly allowBackgroundImage?: boolean
}

function assertSample(sample: ContrastSample, min: number, label: string, allow: boolean) {
  const detail = `${label}：前景 ${sample.fg} / 背景 ${sample.bg}，对比度 ${sample.ratio.toFixed(2)}`
  if (sample.hasBackgroundImage && !allow) {
    throw new Error(
      `${detail}；祖先链存在背景图，测量结果不可信（确认无碍可传 allowBackgroundImage）`,
    )
  }
  expect(sample.ratio, `${detail}，低于要求的 ${min}`).toBeGreaterThanOrEqual(min)
}

/** 断言元素文字对比度不低于 min；返回实测样本（含前景 / 背景色与比值） */
export async function expectTextContrastAtLeast(
  locator: Locator,
  min: number,
  options: ContrastExpectOptions = {},
): Promise<ContrastSample> {
  const sample = await measureTextContrast(locator)
  assertSample(sample, min, options.label ?? '文字', options.allowBackgroundImage === true)
  return sample
}

/** 断言 SVG 描边与预览底色的对比度。 */
export async function expectStrokeContrastAtLeast(
  locator: Locator,
  min: number,
  label: string,
): Promise<ContrastSample> {
  const sample = await locator.evaluate(measureInPage, 'stroke' as const)
  assertSample(sample, min, label, false)
  return sample
}

/** 断言画布节点文字对比度不低于 min；返回实测样本 */
export async function expectCanvasTextContrastAtLeast(
  locator: Locator,
  min: number,
  options: ContrastExpectOptions = {},
): Promise<ContrastSample> {
  const sample = await measureCanvasTextContrast(locator)
  assertSample(sample, min, options.label ?? '画布文字', options.allowBackgroundImage === true)
  return sample
}

/** 收集某个根节点下全部可见文字的字号样本（用于审计与「字号不小于 N px」的断言） */
export async function collectVisibleTextFontSizes(
  page: Page,
  rootSelector = 'body',
): Promise<VisibleTextSample[]> {
  return page.evaluate((selector) => {
    const root = document.querySelector(selector)
    if (!root) return []

    const samples: Array<{
      text: string
      fontSize: number
      fontWeight: number
      tag: string
      className: string
    }> = []
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    let node: Node | null
    while ((node = walker.nextNode())) {
      const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim()
      if (!text) continue
      const el = node.parentElement
      if (!el || el.closest('script, style, noscript, template')) continue

      // 不参与布局的文本节点没有矩形范围（display:none 等）
      const range = document.createRange()
      range.selectNodeContents(node)
      if (range.getClientRects().length === 0) continue

      let hidden = false
      for (let cur: Element | null = el; cur; cur = cur.parentElement) {
        const style = getComputedStyle(cur)
        if (
          style.display === 'none' ||
          style.visibility === 'hidden' ||
          Number(style.opacity) === 0
        ) {
          hidden = true
          break
        }
      }
      if (hidden) continue

      const style = getComputedStyle(el)
      const className = (el as unknown as { className: string | { baseVal: string } }).className
      samples.push({
        text: text.slice(0, 40),
        fontSize: Number.parseFloat(style.fontSize),
        fontWeight: Number.parseInt(style.fontWeight, 10) || 400,
        tag: el.tagName.toLowerCase(),
        className: typeof className === 'string' ? className : className.baseVal,
      })
    }
    return samples
  }, rootSelector)
}

/**
 * 断言某个根节点下全部可见文字的计算字号都不小于 min（默认 12px）；
 * 失败信息里列出全部不达标文字。返回样本供进一步断言（如正文不小于 14px）。
 */
export async function expectMinVisibleFontSize(
  page: Page,
  rootSelector: string,
  min = 12,
  label = rootSelector,
): Promise<VisibleTextSample[]> {
  const samples = await collectVisibleTextFontSizes(page, rootSelector)
  const offenders = samples.filter((sample) => sample.fontSize < min - 1e-3)
  const detail = offenders
    .map(
      (sample) =>
        `[${sample.fontSize}px ${sample.tag}.${sample.className || '(无 class)'}] ${sample.text}`,
    )
    .join('\n')
  expect(
    offenders,
    `${label} 下有 ${offenders.length} / ${samples.length} 处可见文字小于 ${min}px：\n${detail}`,
  ).toEqual([])
  return samples
}

/** 通过顶栏「更多 → 主题与外观」切换到指定预设，并等待 `.app-shell` 的 data-preset 同步 */
export async function switchThemePreset(page: Page, presetId: ThemePresetId): Promise<void> {
  await page.getByTestId('canvas-more-btn').click()
  await page.getByTestId('canvas-more-theme-item').click()
  const popover = page.getByTestId('theme-picker-popover')
  await expect(popover).toBeVisible()
  await popover.getByTestId(`theme-preset-${presetId}`).click()
  await expect(page.locator('.app-shell')).toHaveAttribute('data-preset', presetId)
}
