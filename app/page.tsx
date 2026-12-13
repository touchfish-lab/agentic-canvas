'use client'

import dynamic from 'next/dynamic'
import { MotionConfig } from 'motion/react'

// 画布初始化依赖本地会话与视口，静态导出只生成应用外壳。
const Workspace = dynamic(() => import('../src/app/App').then((module) => module.App), {
  ssr: false,
  loading: () => (
    <div role="status" className="tw:grid tw:h-full tw:place-items-center tw:text-sm">
      正在打开画布…
    </div>
  ),
})

export default function Page() {
  return (
    <MotionConfig reducedMotion="user">
      <Workspace />
    </MotionConfig>
  )
}
