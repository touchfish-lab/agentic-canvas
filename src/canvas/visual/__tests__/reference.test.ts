import { describe, expect, it } from 'vitest'
import { analyzeReferencePixels, suggestReferenceDirection } from '../reference'

function pixels(
  width: number,
  height: number,
  rgba: [number, number, number, number],
): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let index = 0; index < width * height; index += 1) {
    data.set(rgba, index * 4)
  }
  return data
}

describe('reference heuristic', () => {
  it('暗色竖图 → bottom + cinematic + gold/silver', () => {
    const analysis = analyzeReferencePixels(pixels(40, 60, [30, 20, 10, 255]), 40, 60)
    expect(analysis.aspect).toBeCloseTo(0.666, 2)
    expect(analysis.brightness).toBeLessThan(0.2)
    const direction = suggestReferenceDirection(analysis)
    expect(direction.artDirection.composition).toBe('bottom')
    expect(direction.artDirection.imageTreatment).toBe('cinematic')
    expect(direction.rationale.length).toBeGreaterThan(0)
  })

  it('亮色横图 → split + none + solid', () => {
    const analysis = analyzeReferencePixels(pixels(80, 40, [235, 240, 245, 255]), 80, 40)
    const direction = suggestReferenceDirection(analysis)
    expect(direction.artDirection.composition).toBe('split')
    expect(direction.artDirection.imageTreatment).toBe('none')
    expect(direction.artDirection.titleFill).toBe('solid')
  })

  it('低饱和暗图 → noir', () => {
    const analysis = analyzeReferencePixels(pixels(40, 40, [60, 60, 60, 255]), 40, 40)
    expect(suggestReferenceDirection(analysis).artDirection.imageTreatment).toBe('noir')
  })

  it('空像素被拒绝', () => {
    expect(() => analyzeReferencePixels(new Uint8ClampedArray(0), 0, 0)).toThrow()
  })
})
