import { describe, expect, it } from 'vitest'
import { checkStructureInvariants } from '../invariants'
import type { TextElement } from '../../shared/element'

function text(style: Record<string, unknown>): Record<string, TextElement> {
  return {
    t: {
      id: 't',
      type: 'text',
      position: { x: 0, y: 0 },
      size: { width: 100, height: 40 },
      text: 'hello',
      style: style as TextElement['style'],
    },
  }
}

describe('style 枚举不变量', () => {
  it('接受合法的标题/字体样式', () => {
    expect(() =>
      checkStructureInvariants(
        text({
          textFill: 'gold',
          textShadow: 'poster',
          fontStyle: 'italic',
          textTransform: 'uppercase',
          letterSpacing: 1.2,
          textStroke: '#fff',
          textStrokeWidth: 1,
        }),
      ),
    ).not.toThrow()
  })

  it('拒绝非法 textFill/textShadow/fontStyle/textTransform', () => {
    for (const style of [
      { textFill: 'purple' },
      { textShadow: 'glow' },
      { fontStyle: 'oblique' },
      { textTransform: 'capitalize' },
      { letterSpacing: Number.NaN },
      { textStrokeWidth: '1px' },
    ]) {
      expect(() => checkStructureInvariants(text(style))).toThrow()
    }
  })
})
