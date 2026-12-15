import { animate } from 'motion/mini'
import { useCallback } from 'react'

function canAnimate(element: SVGElement | null): element is SVGElement {
  return !!element?.animate && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

// 稳定的回调 ref 只在虚影首次挂载时播放，后续增量不重置动画。
export function enterGhostNode(node: SVGGElement | null) {
  if (!canAnimate(node)) return
  const animation = animate(
    node,
    { opacity: [0, 0.4], translate: ['0px 5px', '0px 0px'] },
    { duration: 0.22, ease: [0.22, 1, 0.36, 1] },
  )
  return () => animation.cancel()
}

export function drawGhostEdge(path: SVGPathElement | null) {
  if (!canAnimate(path)) return
  const animation = animate(
    path,
    { strokeDashoffset: ['1px', '0px'] },
    { duration: 0.28, ease: 'easeOut' },
  )
  return () => animation.cancel()
}

// 仅在回执层复制路径几何，不改正式连线的虚线、箭头、命中区和导出。
export function useCreationTrace(ids: readonly string[] | undefined) {
  return useCallback(
    (layer: SVGGElement | null) => {
      if (!ids?.length || !canAnimate(layer)) return
      const svg = layer.ownerSVGElement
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
        layer.append(trace)
        const animation = animate(
          trace,
          {
            strokeDashoffset: ['1px', '0px', '0px'],
            opacity: [0.95, 0.9, 0],
          },
          { duration: 0.72, delay: Math.min(cleanups.length * 0.08, 0.48), ease: 'easeInOut' },
        )
        void animation.then(() => trace.remove())
        cleanups.push(() => {
          animation.cancel()
          trace.remove()
        })
        // 大图限制临时路径数量与总时长。
        if (cleanups.length >= 48) break
      }
      if (!cleanups.length) return
      const clear = () => {
        svg.removeEventListener('pointerdown', clear, true)
        for (const cleanup of cleanups.splice(0)) cleanup()
      }
      svg.addEventListener('pointerdown', clear, true)
      return clear
    },
    [ids],
  )
}
