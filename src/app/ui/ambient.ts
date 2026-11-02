/**
 * 环境色:在同一种青绿/青蓝/靛紫色系内做低频随机漂移。
 * 不提供主题开关,页面自己缓慢变化。
 */

import { useEffect, useState } from 'react'

export interface AmbientPalette {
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

/** 每 9 秒随机切到另一组同色系配色,给页面一点呼吸感。 */
export function useAmbientPalette(): AmbientPalette {
  const [index, setIndex] = useState(0)

  useEffect(() => {
    const timer = window.setInterval(() => {
      setIndex((current) => {
        if (PALETTES.length < 2) return current
        let next = current
        while (next === current) {
          next = Math.floor(Math.random() * PALETTES.length)
        }
        return next
      })
    }, 9000)
    return () => window.clearInterval(timer)
  }, [])

  return PALETTES[index] ?? PALETTES[0]!
}
