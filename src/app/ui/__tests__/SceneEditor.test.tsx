import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SceneElement } from '../../../shared/element'
import { SceneEditor } from '../SceneEditor'

afterEach(cleanup)

const scene: SceneElement = {
  id: 'scene-1',
  type: 'scene',
  template: 'timeline',
  title: '林李大战',
  spec: {
    template: 'timeline',
    title: '林李大战',
    timelineLabel: '对决时间轴',
    events: [
      { year: '2004', detail: '首次交手' },
      { year: '2008', detail: '北京决赛' },
    ],
    highlights: ['两届奥运冠军'],
  },
  position: { x: 0, y: 0 },
  size: { width: 100, height: 100 },
  style: {},
}

describe('SceneEditor', () => {
  it('编辑标题/事件后保存完整 spec', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const onClose = vi.fn()
    render(<SceneEditor scene={scene} onSave={onSave} onClose={onClose} />)
    fireEvent.change(screen.getAllByLabelText('标题')[0]!, { target: { value: '林李大战 · 新版' } })
    fireEvent.change(screen.getAllByLabelText('详情')[0]!, {
      target: { value: '2008 北京奥运决赛' },
    })
    fireEvent.click(screen.getAllByText('保存并重排')[0]!)
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ title: '林李大战 · 新版', events: expect.any(Array) }),
      ),
    )
    expect(onClose).toHaveBeenCalled()
  })

  it('空标题显示校验错误且不保存', async () => {
    const onSave = vi.fn()
    render(<SceneEditor scene={scene} onSave={onSave} onClose={() => undefined} />)
    fireEvent.change(screen.getAllByLabelText('标题')[0]!, { target: { value: '' } })
    fireEvent.click(screen.getAllByText('保存并重排')[0]!)
    await waitFor(() => expect(screen.getByText(/title/)).toBeTruthy())
    expect(onSave).not.toHaveBeenCalled()
  })

  it('已下线模板场景仅只读展示且不提供保存按钮', () => {
    const retiredScene: SceneElement = {
      ...scene,
      id: 'scene-retired',
      template: 'editorial-poster',
      title: '历史海报',
      spec: { template: 'editorial-poster', title: '历史海报' },
    }
    render(<SceneEditor scene={retiredScene} onSave={vi.fn()} onClose={vi.fn()} />)
    expect(screen.getByTestId('scene-editor-retired-notice').textContent).toContain('已下线')
    expect(screen.queryByText('保存并重排')).toBeNull()
  })

  it.each([
    {
      name: '旧导图中的字符引用还原后同层重名',
      spec: {
        template: 'mindmap',
        title: '转义对照',
        branches: [{ label: 'A &gt; B' }, { label: 'A > B' }],
      },
      reason: /\/branches\/1\/label.*重复/,
    },
    {
      name: '句柄模板和有效内容模板不符',
      spec: scene.spec,
      reason: /mindmap.*timeline/,
    },
  ])('$name 时显示具体原因并禁止提交占位内容', ({ spec, reason }) => {
    const onSave = vi.fn()
    const onClose = vi.fn()
    const original = { ...scene, template: 'mindmap', title: '原始导图', spec }
    render(<SceneEditor scene={original} onSave={onSave} onClose={onClose} />)
    expect(screen.getByRole('heading')).toHaveTextContent('只读查看 · 原始导图')
    expect(screen.getByRole('alert')).toHaveTextContent(reason)
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByText('保存并重排')).toBeNull()
    fireEvent.click(screen.getByText('关闭'))
    expect(onClose).toHaveBeenCalledOnce()
    expect(onSave).not.toHaveBeenCalled()
  })

  it.each([
    { change: { events: [] }, reason: '/events' },
    { change: { title: '协作者修改的标题' }, reason: '场景内容已更新' },
  ])('编辑过程中场景更新时阻止用旧草稿覆盖新版本 $reason', ({ change, reason }) => {
    const onSave = vi.fn()
    const onClose = vi.fn()
    const view = render(<SceneEditor scene={scene} onSave={onSave} onClose={onClose} />)
    fireEvent.change(screen.getByLabelText('标题'), { target: { value: '尚未保存' } })
    const copied = { ...scene, spec: { ...scene.spec } }
    view.rerender(<SceneEditor scene={copied} onSave={onSave} onClose={onClose} />)
    expect(screen.getByLabelText('标题')).toHaveValue('尚未保存')
    const changed = { ...scene, spec: { ...scene.spec, ...change } }
    view.rerender(<SceneEditor scene={changed} onSave={onSave} onClose={onClose} />)
    expect(screen.getByRole('alert')).toHaveTextContent(reason)
    expect(screen.queryByText('保存并重排')).toBeNull()
    expect(onSave).not.toHaveBeenCalled()
  })

  it('mindmap 场景支持切换向右展开版式、编辑分支并保存完整 spec', async () => {
    const mindmapScene: SceneElement = {
      id: 'scene-mm',
      type: 'scene',
      template: 'mindmap',
      title: '系统设计',
      spec: {
        template: 'mindmap',
        title: '系统设计',
        root: '系统设计',
        layout: 'balanced',
        branches: [
          {
            label: '存储层',
            children: [{ label: '关系型数据库' }, { label: '缓存集群' }],
          },
          {
            label: '计算层',
            children: [{ label: '无状态服务' }],
          },
        ],
      },
      position: { x: 0, y: 0 },
      size: { width: 1200, height: 800 },
      style: {},
    }
    const onSave = vi.fn().mockResolvedValue(undefined)
    const onClose = vi.fn()
    render(<SceneEditor scene={mindmapScene} onSave={onSave} onClose={onClose} />)

    fireEvent.change(screen.getByLabelText('布局方向'), { target: { value: 'right' } })
    fireEvent.change(screen.getByLabelText('根节点'), { target: { value: '分布式系统设计' } })
    fireEvent.click(screen.getByText('保存并重排'))

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          template: 'mindmap',
          root: '分布式系统设计',
          layout: 'right',
        }),
      ),
    )
    expect(onClose).toHaveBeenCalled()
  })
})
it('场景编辑锁定 Tab，遮罩可关闭，卸载后恢复焦点', () => {
  const trigger = document.createElement('button')
  document.body.append(trigger)
  trigger.focus()
  const onClose = vi.fn()
  const view = render(<SceneEditor scene={scene} onSave={vi.fn()} onClose={onClose} />)
  const dialog = screen.getByRole('dialog')
  expect(dialog.contains(document.activeElement)).toBe(true)
  fireEvent.keyDown(window, { key: 'Tab', shiftKey: true })
  expect(dialog.contains(document.activeElement)).toBe(true)
  fireEvent.click(dialog)
  expect(onClose).toHaveBeenCalledOnce()
  view.unmount()
  expect(trigger).toHaveFocus()
  trigger.remove()
})

it('从带 tabindex 的 SVG 场景框头按钮打开后，卸载时焦点归还该 SVG 按钮', () => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const trigger = document.createElementNS('http://www.w3.org/2000/svg', 'g')
  trigger.setAttribute('tabindex', '0')
  trigger.setAttribute('role', 'button')
  svg.append(trigger)
  document.body.append(svg)
  trigger.focus()
  const view = render(<SceneEditor scene={scene} onSave={vi.fn()} onClose={vi.fn()} />)
  expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true)
  view.unmount()
  expect(document.activeElement).toBe(trigger)
  svg.remove()
})
