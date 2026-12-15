import { animate } from 'motion/mini'
import { useCallback } from 'react'
import { canAnimate, playOnMount } from '@lib/motion'

/** 回执描亮最多复制的连线数量与最大错峰延迟（秒），总时长 ≤ 0.48 + 0.72 = 1.2s。 */
export const MAX_CREATION_TRACES = 48
const TRACE_STAGGER = 0.08
const TRACE_MAX_DELAY = 0.48
const TRACE_DURATION = 0.72

// 稳定的回调 ref 只在虚影首次挂载时播放，后续增量、StrictMode 重复绑定都不重置动画。
export function enterGhostNode(node: SVGGElement | null) {
  return playOnMount(node, (element) => {
    const animation = animate(
      element,
      { opacity: [0, 0.4], translate: ['0px 5px', '0px 0px'] },
      { duration: 0.22, ease: [0.22, 1, 0.36, 1] },
    )
    return () => animation.cancel()
  })
}

export function drawGhostEdge(path: SVGPathElement | null) {
  return playOnMount(path, (element) => {
    const animation = animate(
      element,
      { strokeDashoffset: ['1px', '0px'] },
      { duration: 0.28, ease: 'easeOut' },
    )
    return () => animation.cancel()
  })
}

// 仅在回执层复制路径几何，不改正式连线的虚线、箭头、命中区和导出。
export function useCreationTrace(ids: readonly string[] | undefined) {
  return useCallback(
    (layer: SVGGElement | null) => {
      if (!ids?.length || !canAnimate(layer)) return
      return playOnMount(
        layer,
        (element) => {
          const svg = element.ownerSVGElement
          if (!svg) return
          const created = new Set(ids)
          const cleanups: (() => void)[] = []
          for (const line of svg.querySelectorAll('[data-role="connector-line"]')) {
            const id = line.closest('[data-element-id]')?.getAttribute('data-element-id')
            const d = line.getAttribute('d')
            if (!id || !created.has(id) || !d) continue
            const trace = document.createElementNS('http://www.w3.org/2000/svg', 'path')
            trace.setAttribute('d', d)
            trace.setAttribute('pathLength', '1')
            trace.setAttribute('stroke-dasharray', '1')
            element.append(trace)
            const animation = animate(
              trace,
              {
                strokeDashoffset: ['1px', '0px', '0px'],
                opacity: [0.95, 0.9, 0],
              },
              {
                duration: TRACE_DURATION,
                delay: Math.min(cleanups.length * TRACE_STAGGER, TRACE_MAX_DELAY),
                ease: 'easeInOut',
              },
            )
            void animation.then(() => trace.remove())
            cleanups.push(() => {
              animation.cancel()
              trace.remove()
            })
            // 大图限制临时路径数量与总时长。
            if (cleanups.length >= MAX_CREATION_TRACES) break
          }
          if (!cleanups.length) return
          // 按下指针即清除描亮，避免干扰选择与拖拽。
          const clear = () => {
            svg.removeEventListener('pointerdown', clear, true)
            for (const cleanup of cleanups.splice(0)) cleanup()
          }
          svg.addEventListener('pointerdown', clear, true)
          return clear
        },
        ids,
      )
    },
    [ids],
  )
}
