/**
 * 画布内输入控件的占位提示色(issue #148)。
 *
 * 浏览器默认的占位色是 `rgb(117, 117, 117)`，在浅色纸面上只有 3.4–3.7:1、深色纸面上 3.2–4.4:1，
 * 达不到 4.5:1。这里从主题墨色出发，按固定透明度向纸面色混合，取第一个达到 4.5:1 的透明度，
 * 让 8 套预设的占位提示都满足可读性下限；墨色本身已不足 4.5:1 时（极端配色）退回墨色。
 */

/** sRGB 相对亮度（WCAG 2.x） */
function relativeLuminance(color: readonly [number, number, number]): number {
  const channel = (value: number) => {
    const s = value / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(color[0]) + 0.7152 * channel(color[1]) + 0.0722 * channel(color[2])
}

/** 两色对比度 */
export function contrastRatio(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): number {
  const la = relativeLuminance(a)
  const lb = relativeLuminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/** 解析 `#rgb` / `#rrggbb` / `rgb(r, g, b)`，解析不出时返回 null */
export function parseColor(color: string): [number, number, number] | null {
  const value = color.trim()
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value)
  if (hex) {
    const raw = hex[1]!
    const expanded =
      raw.length === 3
        ? raw
            .split('')
            .map((ch) => ch + ch)
            .join('')
        : raw
    return [
      Number.parseInt(expanded.slice(0, 2), 16),
      Number.parseInt(expanded.slice(2, 4), 16),
      Number.parseInt(expanded.slice(4, 6), 16),
    ]
  }
  const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(value)
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]
  return null
}

function toHex(color: readonly [number, number, number]): string {
  return `#${color.map((channel) => Math.round(channel).toString(16).padStart(2, '0')).join('')}`
}

/** 把 `front` 按 `alpha` 叠到 `back` 上 */
function blend(
  front: readonly [number, number, number],
  back: readonly [number, number, number],
  alpha: number,
): [number, number, number] {
  return [
    front[0] * alpha + back[0] * (1 - alpha),
    front[1] * alpha + back[1] * (1 - alpha),
    front[2] * alpha + back[2] * (1 - alpha),
  ]
}

/** 占位提示的最低对比度：与正文一致，按 4.5:1 要求 */
export const PLACEHOLDER_MIN_CONTRAST = 4.5

/**
 * 取一个与纸面对比度不低于 4.5:1 的占位提示色。
 * 从最淡（0.55）到最浓（1）逐个透明度试，取第一个达标的；都不达标时用墨色本身。
 */
export function placeholderColorFor(textColor: string, backgroundColor: string): string {
  const ink = parseColor(textColor)
  const paper = parseColor(backgroundColor)
  if (ink === null || paper === null) return textColor
  for (let alpha = 0.55; alpha <= 1.0001; alpha += 0.05) {
    const candidate = blend(ink, paper, Math.min(1, alpha))
    if (contrastRatio(candidate, paper) >= PLACEHOLDER_MIN_CONTRAST) return toHex(candidate)
  }
  return textColor
}
