import { describe, expect, it } from 'vitest'
import {
  AI_COLLAB_LABEL,
  NAV_LABELS,
  resolveActiveNav,
  rightTabToNavId,
  type NavHighlightState,
  type NavId,
  type NavSurface,
  type RightTab,
  type WorkbenchView,
} from '../navSemantics'

const VIEWS: readonly WorkbenchView[] = ['feed', 'canvas']
const TABS: readonly RightTab[] = ['inspector', 'agent', 'audit']
const SURFACES: readonly NavSurface[] = ['canvas', 'panel']
const NAV_IDS: readonly NavId[] = ['canvas', 'agent', 'history']

/** 以「画布视图 + 右侧 AI 协作标签展开 + 最近在画布操作」为基准的状态 */
function state(patch: Partial<NavHighlightState>): NavHighlightState {
  return { view: 'canvas', rightTab: 'agent', rightCollapsed: false, surface: 'canvas', ...patch }
}

/** 遍历全部 2 × 3 × 2 × 2 = 24 种视图状态组合 */
function eachState(run: (next: NavHighlightState) => void): void {
  for (const view of VIEWS) {
    for (const rightTab of TABS) {
      for (const rightCollapsed of [true, false]) {
        for (const surface of SURFACES) {
          run({ view, rightTab, rightCollapsed, surface })
        }
      }
    }
  }
}

describe('resolveActiveNav：视图状态到导航高亮的映射（issue #155）', () => {
  it('全屏对话视图只高亮「AI 协作」，与右侧标签、折叠态、最近操作面都无关', () => {
    eachState((next) => {
      if (next.view !== 'feed') return
      expect(resolveActiveNav(next)).toBe('agent')
    })
  })

  it('右侧面板收起时画面上只有画布，高亮「画布」', () => {
    eachState((next) => {
      if (next.view !== 'canvas' || !next.rightCollapsed) return
      expect(resolveActiveNav(next)).toBe('canvas')
    })
  })

  it('在画布上操作时高亮「画布」，右侧无论停在那个标签都不影响', () => {
    for (const rightTab of TABS) {
      expect(resolveActiveNav(state({ surface: 'canvas', rightTab }))).toBe('canvas')
    }
  })

  it('在右侧面板内操作时高亮与所操作的面板一致', () => {
    expect(resolveActiveNav(state({ surface: 'panel', rightTab: 'agent' }))).toBe('agent')
    // 「操作日志」标签就是「执行历史」的落点
    expect(resolveActiveNav(state({ surface: 'panel', rightTab: 'audit' }))).toBe('history')
    // 「属性与结构」是画布的属性面板，同属画布
    expect(resolveActiveNav(state({ surface: 'panel', rightTab: 'inspector' }))).toBe('canvas')
  })

  it('同屏时高亮取决于最近操作的面：右侧停着「操作日志」，在画布操作高亮画布、在面板操作高亮执行历史', () => {
    expect(resolveActiveNav(state({ surface: 'canvas', rightTab: 'audit' }))).toBe('canvas')
    expect(resolveActiveNav(state({ surface: 'panel', rightTab: 'audit' }))).toBe('history')
    expect(resolveActiveNav(state({ surface: 'canvas', rightTab: 'agent' }))).toBe('canvas')
    expect(resolveActiveNav(state({ surface: 'panel', rightTab: 'agent' }))).toBe('agent')
  })

  it('任意视图状态组合下都恰好落到三个导航项之一', () => {
    let visited = 0
    eachState((next) => {
      visited += 1
      expect(NAV_IDS).toContain(resolveActiveNav(next))
    })
    expect(visited).toBe(24)
  })

  it('点哪个导航项就高亮哪个：每个导航项的落点状态都反向映射回自身', () => {
    // 「画布」的落点：画布视图，最近在画布上操作
    expect(resolveActiveNav(state({ surface: 'canvas' }))).toBe('canvas')
    // 「AI 协作」的落点：全屏对话视图，或画布同屏时右侧「AI 协作」标签
    expect(resolveActiveNav(state({ view: 'feed' }))).toBe('agent')
    expect(resolveActiveNav(state({ surface: 'panel', rightTab: 'agent' }))).toBe('agent')
    // 「执行历史」的落点：画布同屏时右侧「操作日志」标签
    expect(resolveActiveNav(state({ surface: 'panel', rightTab: 'audit' }))).toBe('history')
  })

  it('右侧标签到导航项的映射是确定的', () => {
    expect(rightTabToNavId('agent')).toBe('agent')
    expect(rightTabToNavId('audit')).toBe('history')
    expect(rightTabToNavId('inspector')).toBe('canvas')
  })
})

describe('导航项命名（issue #155）', () => {
  it('三个导航项名称互不相同，对话能力的唯一名称是「AI 协作」', () => {
    expect(Object.keys(NAV_LABELS).sort()).toEqual([...NAV_IDS].sort())
    expect(new Set(Object.values(NAV_LABELS)).size).toBe(3)
    expect(NAV_LABELS.canvas).toBe('画布')
    expect(NAV_LABELS.history).toBe('执行历史')
    expect(AI_COLLAB_LABEL).toBe('AI 协作')
    expect(NAV_LABELS.agent).toBe(AI_COLLAB_LABEL)
  })

  it('导航项名称不再使用「专注对话视图」「Today」这类别名', () => {
    for (const label of Object.values(NAV_LABELS)) {
      expect(label).not.toMatch(/专注对话|Today/)
    }
  })
})
