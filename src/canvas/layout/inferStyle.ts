/** 从海报文案推断视觉方向;只在工具入口补全,不覆盖用户显式 artDirection。 */

import type { EditorialArtDirection, EditorialPosterSpec } from './types'

const SPORTS = /赛事|决赛|冠军|半决赛|Major|S赛|LPL|LCK|战队|比分|夺冠|赛点|联赛|PGL|CS2/i
const CINEMATIC = /电影|史诗|命运|宿命|传奇|终章|黑暗|神话|破咒|王者|归来/i
const TECH = /产品|科技|AI|芯片|发布|性能|参数|手机|汽车|模型|算力/i
const MUSIC = /音乐|专辑|巡演|演出|艺术|展|潮流|时尚|节拍/i

export function inferEditorialArtDirection(
  spec: Pick<
    EditorialPosterSpec,
    'title' | 'kicker' | 'subtitle' | 'intro' | 'highlights' | 'footer'
  >,
): EditorialArtDirection {
  const text = [
    spec.title,
    spec.kicker,
    spec.subtitle,
    spec.intro,
    ...(spec.highlights ?? []),
    spec.footer,
  ]
    .filter((value): value is string => typeof value === 'string')
    .join(' ')
  if (CINEMATIC.test(text)) {
    return {
      accent: '#d4af37',
      background: '#050b16',
      text: '#ffffff',
      muted: '#9ca3af',
      overlay: 'rgba(3, 8, 18, 0.52)',
      typography: 'cinematic',
      imageTreatment: 'cinematic',
      composition: 'center',
      titleFill: 'gold',
    }
  }
  if (SPORTS.test(text)) {
    return {
      accent: '#2dd4bf',
      background: '#06101f',
      text: '#ffffff',
      muted: '#a5b4c8',
      overlay: 'rgba(2, 8, 23, 0.42)',
      typography: 'sports',
      imageTreatment: 'cinematic',
      composition: 'bottom',
      titleFill: 'solid',
    }
  }
  if (TECH.test(text)) {
    return {
      accent: '#38bdf8',
      background: '#07111f',
      text: '#f8fafc',
      muted: '#94a3b8',
      overlay: 'rgba(2, 6, 23, 0.38)',
      typography: 'tech',
      imageTreatment: 'none',
      composition: 'split',
      titleFill: 'silver',
    }
  }
  if (MUSIC.test(text)) {
    return {
      accent: '#f0abfc',
      background: '#120817',
      text: '#ffffff',
      muted: '#d8b4fe',
      overlay: 'rgba(20, 4, 28, 0.48)',
      typography: 'condensed',
      imageTreatment: 'sepia',
      composition: 'split',
      titleFill: 'gold',
    }
  }
  return {
    accent: '#38bdf8',
    background: '#0f172a',
    text: '#ffffff',
    muted: '#94a3b8',
    overlay: 'rgba(2, 6, 23, 0.34)',
    typography: 'display',
    imageTreatment: 'none',
    composition: 'left',
    titleFill: 'solid',
  }
}

/** 显式字段优先,只补缺失字段;避免模型给了一半 artDirection 就丢默认。 */
export function mergeInferredArtDirection(
  spec: Pick<
    EditorialPosterSpec,
    'title' | 'kicker' | 'subtitle' | 'intro' | 'highlights' | 'footer' | 'artDirection'
  >,
): EditorialArtDirection {
  return { ...inferEditorialArtDirection(spec), ...(spec.artDirection ?? {}) }
}
