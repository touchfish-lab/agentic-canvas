/** 海报展示字体模板:字体栈 + 字重/字距/描边/阴影;不依赖外部字体文件。 */

import type { EditorialTypography } from './types'

export interface TypePreset {
  readonly fontFamily: string
  readonly fontWeight: number
  readonly fontStyle: 'normal' | 'italic'
  readonly letterSpacing: number
  readonly textTransform: 'none' | 'uppercase'
  readonly textStroke?: string
  readonly textStrokeWidth?: number
  readonly textShadow: 'auto' | 'none' | 'poster'
}

const PRESETS: Record<EditorialTypography, TypePreset> = {
  display: {
    fontFamily: '"PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif',
    fontWeight: 800,
    fontStyle: 'normal',
    letterSpacing: -1,
    textTransform: 'none',
    textShadow: 'poster',
  },
  serif: {
    fontFamily: '"Bodoni 72", Didot, "Songti SC", "Noto Serif SC", Georgia, serif',
    fontWeight: 700,
    fontStyle: 'normal',
    letterSpacing: 1,
    textTransform: 'none',
    textShadow: 'poster',
  },
  cinematic: {
    fontFamily: '"Bodoni 72", Didot, "Songti SC", "Noto Serif SC", Georgia, serif',
    fontWeight: 800,
    fontStyle: 'normal',
    letterSpacing: 2,
    textTransform: 'uppercase',
    textShadow: 'poster',
  },
  condensed: {
    fontFamily: '"DIN Condensed", "Arial Narrow", "Roboto Condensed", "PingFang SC", sans-serif',
    fontWeight: 900,
    fontStyle: 'normal',
    letterSpacing: -0.5,
    textTransform: 'uppercase',
    textStroke: 'rgba(0, 0, 0, 0.35)',
    textStrokeWidth: 0.5,
    textShadow: 'poster',
  },
  sports: {
    fontFamily: '"Arial Black", Impact, Haettenschweiler, "PingFang SC", sans-serif',
    fontWeight: 900,
    fontStyle: 'normal',
    letterSpacing: -2,
    textTransform: 'uppercase',
    textStroke: 'rgba(0, 0, 0, 0.45)',
    textStrokeWidth: 0.7,
    textShadow: 'poster',
  },
  tech: {
    fontFamily: '"Arial Narrow", "DIN Condensed", Teko, "PingFang SC", sans-serif',
    fontWeight: 800,
    fontStyle: 'italic',
    letterSpacing: 0,
    textTransform: 'uppercase',
    textStroke: 'rgba(0, 0, 0, 0.3)',
    textStrokeWidth: 0.5,
    textShadow: 'poster',
  },
}

export function typePreset(typography: EditorialTypography | undefined): TypePreset {
  return PRESETS[typography ?? 'display']
}
