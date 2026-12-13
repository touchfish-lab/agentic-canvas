import { PHASE_DEVELOPMENT_SERVER } from 'next/constants.js'

// 沿用已有部署变量名。仅这些公开选项允许进入浏览器构建。
const publicKeys = [
  'VITE_AGENT_SEARCH_MODE',
  'VITE_AGENT_PROVIDER',
  'VITE_AGENT_MODEL',
  'VITE_AGENT_BASE_URL',
  'VITE_AGENT_CONTEXT_WINDOW',
  'VITE_AGENT_OUTPUT_TOKENS',
  'VITE_AGENT_IMAGE_MODE',
  'VITE_COLLAB_WS_URL',
  'VITE_AGENT_OCR',
  'VITE_AGENT_OCR_LANG',
  'VITE_AGENT_OCR_WORKER_PATH',
  'VITE_AGENT_OCR_CORE_PATH',
  'VITE_AGENT_OCR_LANG_PATH',
]

export default function config(phase) {
  const env = Object.fromEntries(
    publicKeys
      .filter((key) => process.env[key] !== undefined)
      .map((key) => [key, process.env[key]]),
  )
  const shared = {
    agentRules: false,
    experimental: { agentUpgrade: false, extensionAlias: { '.js': ['.js', '.ts', '.tsx'] } },
    env,
    devIndicators: false,
    reactStrictMode: true,
  }
  if (phase !== PHASE_DEVELOPMENT_SERVER) return { ...shared, output: 'export', distDir: 'dist' }
  const backend = 'http://127.0.0.1:' + process.env.CANVAS_DEV_API_PORT
  return {
    ...shared,
    async rewrites() {
      return ['/api/:path*', '/ws/collab'].map((source) => ({
        source,
        destination: backend + source,
      }))
    },
  }
}
