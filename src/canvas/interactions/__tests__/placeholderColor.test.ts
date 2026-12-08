import { describe, expect, it } from 'vitest'
import { THEME_PRESETS } from '../../../app/themePresets'
import {
  PLACEHOLDER_MIN_CONTRAST,
  contrastRatio,
  parseColor,
  placeholderColorFor,
} from '../placeholderColor'

describe('placeholderColor 占位提示色计算与回退分支', () => {
  describe('parseColor', () => {
    it('支持 3 位与 6 位 hex（含大小写与首尾空白）', () => {
      expect(parseColor('#000')).toEqual([0, 0, 0])
      expect(parseColor('  #FfF  ')).toEqual([255, 255, 255])
      expect(parseColor('#1a2B3c')).toEqual([0x1a, 0x2b, 0x3c])
    })

    it('支持 rgb() 与 rgba() 的逗号及空格语法', () => {
      expect(parseColor('rgb(12, 34, 56)')).toEqual([12, 34, 56])
      expect(parseColor('rgba(255, 128, 0, 0.5)')).toEqual([255, 128, 0])
      expect(parseColor('rgb(10 20 30)')).toEqual([10, 20, 30])
    })

    it('非法颜色字符串返回 null', () => {
      expect(parseColor('')).toBeNull()
      expect(parseColor('transparent')).toBeNull()
      expect(parseColor('#12345')).toBeNull()
      expect(parseColor('#zzzzzz')).toBeNull()
      expect(parseColor('hsl(120, 50%, 50%)')).toBeNull()
      expect(parseColor('var(--ac-text)')).toBeNull()
    })
  })

  describe('contrastRatio', () => {
    it('黑白对比度为 21:1，同色为 1:1，且满足交换对称性', () => {
      expect(contrastRatio([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 5)
      expect(contrastRatio([255, 255, 255], [0, 0, 0])).toBeCloseTo(21, 5)
      expect(contrastRatio([120, 130, 140], [120, 130, 140])).toBeCloseTo(1, 5)
      expect(contrastRatio([30, 41, 59], [245, 245, 247])).toBeCloseTo(
        contrastRatio([245, 245, 247], [30, 41, 59]),
        6,
      )
    })
  })

  describe('placeholderColorFor', () => {
    it('8 套主题预设的画布墨色与背景均可算出不低于 4.5:1 的合法 hex 占位色', () => {
      expect(THEME_PRESETS).toHaveLength(8)
      for (const preset of THEME_PRESETS) {
        const result = placeholderColorFor(preset.canvas.textColor, preset.canvas.background)
        expect(result, `${preset.id} 应输出 6 位 hex`).toMatch(/^#[0-9a-f]{6}$/)
        const parsedResult = parseColor(result)
        const parsedBg = parseColor(preset.canvas.background)
        expect(parsedResult).not.toBeNull()
        expect(parsedBg).not.toBeNull()
        expect(
          contrastRatio(parsedResult!, parsedBg!),
          `${preset.id} 占位提示色对比度应 >= ${PLACEHOLDER_MIN_CONTRAST}`,
        ).toBeGreaterThanOrEqual(PLACEHOLDER_MIN_CONTRAST)
      }
    })

    it('当 0.55 透明度不足 4.5:1 时自动按步长加浓至首个达标档位', () => {
      // #595959 与 #ffffff 对比度约 7.0:1，但 0.55 混合后约 2.7:1，需要加浓到更高 alpha 才达标
      const result = placeholderColorFor('#595959', '#ffffff')
      expect(result).toMatch(/^#[0-9a-f]{6}$/)
      expect(result).not.toBe('#595959')
      const ratio = contrastRatio(parseColor(result)!, [255, 255, 255])
      expect(ratio).toBeGreaterThanOrEqual(PLACEHOLDER_MIN_CONTRAST)
    })

    it('回退分支 1：textColor 或 backgroundColor 解析失败时原样返回 textColor', () => {
      expect(placeholderColorFor('var(--ac-text)', '#ffffff')).toBe('var(--ac-text)')
      expect(placeholderColorFor('#1e293b', 'transparent')).toBe('#1e293b')
      expect(placeholderColorFor('not-a-color', 'also-invalid')).toBe('not-a-color')
    })

    it('回退分支 2：墨色本身与背景对比度低于 4.5:1 时退回原样 textColor', () => {
      const lowInk = '#777777'
      const midPaper = '#999999'
      expect(contrastRatio(parseColor(lowInk)!, parseColor(midPaper)!)).toBeLessThan(
        PLACEHOLDER_MIN_CONTRAST,
      )
      expect(placeholderColorFor(lowInk, midPaper)).toBe(lowInk)
    })
  })
})
