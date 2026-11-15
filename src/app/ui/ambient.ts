/**
 * 环境色:在同一种青绿/青蓝/靛紫色系内做低频随机漂移。
 *
 * 通过直接改目标元素的 CSS 变量来实现,不进入 React state,
 * 避免每 9 秒让整棵 App 树重新渲染。
 *
 * `enabled` 为 false 时保持首套配色且不再漂移(设置抽屉里的「环境光效」开关)。
 */

import { useEffect, type RefObject } from 'react'

interface AmbientPalette {
  readonly accent: string
  readonly accent2: string
  readonly accent3: string
  readonly soft: string
  readonly glowA: string
  readonly glowB: string
  readonly glowC: string
}

const PALETTES: readonly AmbientPalette[] = [
  {
    accent: '#0f766e',
    accent2: '#0284c7',
    accent3: '#7c3aed',
    soft: '#e6f2f0',
    glowA: '45, 212, 191',
    glowB: '56, 189, 248',
    glowC: '129, 140, 248',
  },
  {
    accent: '#0d9488',
    accent2: '#2563eb',
    accent3: '#8b5cf6',
    soft: '#e4f4f1',
    glowA: '94, 234, 212',
    glowB: '96, 165, 250',
    glowC: '167, 139, 250',
  },
  {
    accent: '#0891b2',
    accent2: '#3b82f6',
    accent3: '#6366f1',
    soft: '#e4f3f8',
    glowA: '34, 211, 238',
    glowB: '59, 130, 246',
    glowC: '139, 92, 246',
  },
  {
    accent: '#0f766e',
    accent2: '#0369a1',
    accent3: '#6366f1',
    soft: '#e7f3f1',
    glowA: '20, 184, 166',
    glowB: '14, 165, 233',
    glowC: '99, 102, 241',
  },
]

const VARS = [
  ['--accent', 'accent'],
  ['--accent-2', 'accent2'],
  ['--accent-3', 'accent3'],
  ['--accent-soft', 'soft'],
  ['--glow-a', 'glowA'],
  ['--glow-b', 'glowB'],
  ['--glow-c', 'glowC'],
] as const

function applyPalette(element: HTMLElement, palette: AmbientPalette): void {
  for (const [cssVar, key] of VARS) {
    element.style.setProperty(cssVar, palette[key])
  }
  element.style.setProperty(
    '--accent-gradient',
    `linear-gradient(135deg, ${palette.accent} 0%, ${palette.accent2} 100%)`,
  )
  element.style.setProperty(
    '--heading-gradient',
    `linear-gradient(100deg, ${palette.accent} 0%, ${palette.accent2} 50%, ${palette.accent3} 100%)`,
  )
}

/** 每 9 秒随机切到另一组同色系配色,只改 CSS 变量,不触发 React 重渲染。 */
export function useAmbientPalette(target: RefObject<HTMLElement | null>, enabled = true): void {
  useEffect(() => {
    const element = target.current
    if (!element) return

    let index = 0
    applyPalette(element, PALETTES[index]!)

    // 关闭漂移时只保留首套配色,省掉定时器
    if (!enabled) {
      return () => {
        for (const [cssVar] of VARS) element.style.removeProperty(cssVar)
        element.style.removeProperty('--accent-gradient')
        element.style.removeProperty('--heading-gradient')
      }
    }

    const timer = window.setInterval(() => {
      if (PALETTES.length < 2) return
      let next = index
      while (next === index) {
        next = Math.floor(Math.random() * PALETTES.length)
      }
      index = next
      applyPalette(element, PALETTES[index]!)
    }, 9000)

    return () => {
      window.clearInterval(timer)
      for (const [cssVar] of VARS) {
        element.style.removeProperty(cssVar)
      }
      element.style.removeProperty('--accent-gradient')
      element.style.removeProperty('--heading-gradient')
    }
  }, [target, enabled])
}
