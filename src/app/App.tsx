// src/app —— 组装层:页面布局、Runtime 与 Registry 装配、配置。
// M1:AgentPanel 经 assembly.ts 装配(Mock 模式)后挂载;布局保持 M0 骨架,
// 画布渲染由 A 线 M1 PR 挂载,此处只新增面板区。

import { AgentPanel } from '../agent/panel'
import { appAssembly } from './assembly'

const MODULES = [
  { name: 'shared', owner: '全员共管', status: 'M0 数据模型与事务格式已落地' },
  { name: 'canvas', owner: '成员 A', status: 'M0 store 骨架已落地' },
  { name: 'agent', owner: '成员 B', status: 'M1 面板骨架已落地' },
  { name: 'tools', owner: '成员 C', status: 'M0 协议接口已落地' },
  { name: 'server', owner: '成员 A + B', status: 'M2 实现' },
] as const

export function App() {
  return (
    <main
      style={{ fontFamily: 'sans-serif', maxWidth: 720, margin: '4rem auto', padding: '0 1rem' }}
    >
      <h1>agentic-canvas</h1>
      <p>支持 AI Agent 协作的智能画布 · M0 脚手架已就位,功能随里程碑逐步装配。</p>
      <table style={{ borderCollapse: 'collapse', width: '100%' }}>
        <thead>
          <tr style={{ textAlign: 'left', borderBottom: '1px solid #ccc' }}>
            <th style={{ padding: '0.5rem' }}>模块</th>
            <th style={{ padding: '0.5rem' }}>负责</th>
            <th style={{ padding: '0.5rem' }}>状态</th>
          </tr>
        </thead>
        <tbody>
          {MODULES.map((m) => (
            <tr key={m.name} style={{ borderBottom: '1px solid #eee' }}>
              <td style={{ padding: '0.5rem' }}>src/{m.name}</td>
              <td style={{ padding: '0.5rem' }}>{m.owner}</td>
              <td style={{ padding: '0.5rem' }}>{m.status}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <section aria-label="Agent 对话面板" style={{ marginTop: '2rem' }}>
        <h2>Agent 对话(M1 Mock)</h2>
        <AgentPanel deps={appAssembly.panelDeps} />
      </section>
    </main>
  )
}
