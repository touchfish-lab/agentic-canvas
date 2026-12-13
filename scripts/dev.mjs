import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import nextEnv from '@next/env'
import { createAgenticServer } from '../src/server/index.ts'

// 内部端口由系统分配，开发与生产共用同一个 API、持久化及协作宿主。
nextEnv.loadEnvConfig(process.cwd(), true)
const { server } = createAgenticServer(process.env)
server.listen(0, '127.0.0.1', () => {
  const cli = createRequire(import.meta.url).resolve('next/dist/bin/next')
  const args = process.argv.slice(2)
  const child = spawn(
    process.execPath,
    [cli, 'dev', '--webpack', '--hostname', '127.0.0.1', '--port', '5173', ...args],
    {
      stdio: 'inherit',
      env: { ...process.env, CANVAS_DEV_API_PORT: String(server.address().port) },
    },
  )
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => child.kill(signal))
  child.once('exit', (code) => {
    server.close()
    server.closeAllConnections()
    process.exitCode = code ?? 0
  })
})
