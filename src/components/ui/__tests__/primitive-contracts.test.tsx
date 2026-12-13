import { afterEach, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Button } from '../button'
import { Input } from '../input'
import { Kbd } from '../kbd'
import { Separator } from '../separator'
import { Switch } from '../switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../tabs'
import { Tooltip, TooltipContent, TooltipTrigger } from '../tooltip'

afterEach(cleanup)

it('unstyled 只使用工作台类名，保留原生语义与标签页选择行为', () => {
  render(
    <>
      <Button unstyled className="legacy">
        新建
      </Button>
      <Input unstyled className="legacy" aria-label="标题" />
      <Kbd unstyled className="legacy">
        Esc
      </Kbd>
      <Separator unstyled className="legacy" decorative={false} />
      <Tabs defaultValue="a">
        <TabsList unstyled className="legacy">
          <TabsTrigger unstyled className="legacy" value="a">
            属性
          </TabsTrigger>
          <TabsTrigger unstyled className="legacy" value="b">
            轨迹
          </TabsTrigger>
        </TabsList>
        <TabsContent unstyled className="legacy" value="a">
          节点
        </TabsContent>
        <TabsContent unstyled className="legacy" value="b">
          记录
        </TabsContent>
      </Tabs>
    </>,
  )
  expect(screen.getByRole('button')).toHaveAttribute('type', 'button')
  for (const element of [
    screen.getByRole('button'),
    screen.getByRole('textbox'),
    screen.getByText('Esc'),
    screen.getByRole('separator'),
    screen.getByRole('tablist'),
    ...screen.getAllByRole('tab'),
    screen.getByRole('tabpanel'),
  ]) {
    expect(element).toHaveClass('legacy', { exact: true })
  }
  const tab = screen.getByRole('tab', { name: '轨迹' })
  fireEvent.keyDown(tab, { key: 'Enter' })
  expect(tab).toHaveAttribute('aria-selected', 'true')
  expect(screen.getByRole('tabpanel')).toHaveTextContent('记录')
})

it('独立 Tooltip 自动提供上下文，焦点触发提示并关联触发器', async () => {
  render(
    <Tooltip>
      <TooltipTrigger>导出</TooltipTrigger>
      <TooltipContent>保存副本</TooltipContent>
    </Tooltip>,
  )
  const trigger = screen.getByRole('button')
  expect(screen.queryByRole('tooltip')).toBeNull()
  fireEvent.focus(trigger)
  const hint = await screen.findByRole('tooltip')
  expect(hint).toHaveTextContent('保存副本')
  expect(trigger).toHaveAttribute('aria-describedby', hint.id)
  fireEvent.blur(trigger)
  expect(screen.queryByRole('tooltip')).toBeNull()
})

it('无样式 Switch 的语义、根节点和滑块状态同步切换', () => {
  render(<Switch unstyled className="settings-switch" aria-label="环境光效" />)
  const toggle = screen.getByRole('switch', { name: '环境光效' })
  const thumb = toggle.querySelector('[data-slot="switch-thumb"]')
  expect(toggle).toHaveClass('settings-switch', { exact: true })
  for (const [i, state] of ['unchecked', 'checked', 'unchecked'].entries()) {
    if (i > 0) fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-checked', String(state === 'checked'))
    expect(toggle).toHaveAttribute('data-state', state)
    expect(thumb).toHaveAttribute('data-state', state)
  }
})
