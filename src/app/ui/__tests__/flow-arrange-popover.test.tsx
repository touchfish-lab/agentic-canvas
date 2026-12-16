// @vitest-environment jsdom
/**
 * 流向排版浮层（issue #295）：有连线时可点，无连线时禁用并提示。
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MultiLayoutPopover } from '../MultiLayoutPopover'

function renderPopover(flowAvailable: boolean, onFlowArrange = vi.fn()) {
  render(
    <MultiLayoutPopover
      nodeCount={3}
      onAlign={vi.fn()}
      onMatchSize={vi.fn()}
      onTidyArrange={vi.fn()}
      onFlowArrange={onFlowArrange}
      flowAvailable={flowAvailable}
    />,
  )
  return onFlowArrange
}

afterEach(() => {
  cleanup()
})

describe('流向排版浮层（#295）', () => {
  it('选区内有连线时两个按钮可用，并带回方向', () => {
    const onFlowArrange = renderPopover(true)
    const lr = screen.getByTestId('layout-flow-lr')
    const tb = screen.getByTestId('layout-flow-tb')
    expect(lr).not.toBeDisabled()
    expect(tb).not.toBeDisabled()
    fireEvent.click(lr)
    fireEvent.click(tb)
    expect(onFlowArrange).toHaveBeenNthCalledWith(1, 'LR')
    expect(onFlowArrange).toHaveBeenNthCalledWith(2, 'TB')
    expect(screen.getByTestId('layout-tidy-row')).toBeTruthy()
  })

  it('选区内没有连线时禁用，并提示需要连线', () => {
    const onFlowArrange = renderPopover(false)
    const lr = screen.getByTestId('layout-flow-lr')
    expect(lr).toBeDisabled()
    expect(lr.getAttribute('title')).toBe('选区内需要有连线')
    fireEvent.click(lr)
    expect(onFlowArrange).not.toHaveBeenCalled()
  })

  it('未接入流向回调时不渲染流向分组，既有整理按钮仍在', () => {
    render(
      <MultiLayoutPopover
        nodeCount={2}
        onAlign={vi.fn()}
        onMatchSize={vi.fn()}
        onTidyArrange={vi.fn()}
      />,
    )
    expect(screen.queryByTestId('layout-flow-lr')).toBeNull()
    expect(screen.getByTestId('layout-align-left')).toBeTruthy()
  })
})
