import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import '@fontsource/plus-jakarta-sans/400.css'
import '@fontsource/plus-jakarta-sans/500.css'
import '@fontsource/plus-jakarta-sans/600.css'
import '@fontsource/plus-jakarta-sans/700.css'
import '@luzixu/harmonyos-sans'
import '@fontsource/bebas-neue/400.css'
import '@fontsource/oswald/500.css'
import '@fontsource/oswald/700.css'
import '@fontsource/cinzel/700.css'
import '@fontsource/noto-sans-sc/chinese-simplified-400.css'
import '@fontsource/noto-sans-sc/chinese-simplified-500.css'
import '@fontsource/noto-sans-sc/chinese-simplified-600.css'
import '@fontsource/noto-sans-sc/chinese-simplified-700.css'
import '@fontsource/noto-sans-sc/chinese-simplified-900.css'
import '@fontsource/noto-sans-sc/latin-900.css'
import '@fontsource/zcool-qingke-huangyou/chinese-simplified-400.css'
import '@fontsource/zcool-qingke-huangyou/latin-400.css'
import '@fontsource/noto-serif-sc/chinese-simplified-700.css'
import '@fontsource/noto-serif-sc/chinese-simplified-900.css'
import '@vepando/liquid-glass-react/style.css'
import './utilities.css'
import '../src/app/styles.css'
import '../src/app/styles/workbench.css'
import '../src/app/styles/themes.css'
import '../src/app/styles/glass.css'
import '../src/app/styles/controls.css'

export const metadata: Metadata = { title: 'Canvas AI · 智能画布' }
export const viewport: Viewport = { themeColor: '#080a0f' }

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>
        <div id="root">{children}</div>
      </body>
    </html>
  )
}
