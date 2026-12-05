/**
 * 模态弹窗守卫(issue #144)单元测试:
 * 1) `hasOpenModal()` 只认声明了 aria-modal 的 dialog,且不依赖焦点位置;
 * 2) 可顺序聚焦元素的筛选(禁用 / 隐藏 / inert / tabindex="-1" 不计入);
 * 3) 模态层栈:登记后同层其余节点被标记 inert,注销后恢复,叠加时只有栈顶可交互。
 */

import { afterEach, describe, expect, it } from 'vitest'
import {
  canReceiveFocus,
  findOpenModal,
  getTabbableElements,
  hasOpenModal,
  isTopModalLayer,
  registerModalLayer,
  syncModalLayerInert,
} from '../modalGuard'

function appendHtml(html: string): HTMLElement {
  const root = document.createElement('div')
  root.innerHTML = html
  document.body.appendChild(root)
  return root
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('hasOpenModal', () => {
  it('页面没有模态弹窗时返回 false,与焦点位置无关', () => {
    appendHtml('<input id="focused" /><div role="dialog" aria-label="非模态浮层"></div>')
    document.getElementById('focused')?.focus()

    expect(hasOpenModal()).toBe(false)
  })

  it('存在 role=dialog 且 aria-modal=true 的节点时返回 true', () => {
    appendHtml('<div role="dialog" aria-modal="true" id="confirm"></div>')

    expect(hasOpenModal()).toBe(true)
    expect(findOpenModal()?.id).toBe('confirm')
  })

  it('未声明 aria-modal 或显式为 false 的 dialog 不算模态弹窗', () => {
    appendHtml(
      '<div role="dialog" id="popover"></div><div role="dialog" aria-modal="false" id="off"></div>',
    )

    expect(hasOpenModal()).toBe(false)
  })

  it('随祖先 hidden 一起隐藏的弹窗不算打开', () => {
    appendHtml('<div hidden><div role="dialog" aria-modal="true"></div></div>')

    expect(hasOpenModal()).toBe(false)
  })

  it('支持在指定根节点内判定', () => {
    const scoped = appendHtml('<div role="dialog" aria-modal="true"></div>')
    appendHtml('<button>外部</button>')

    expect(hasOpenModal(document.body)).toBe(true)
    expect(hasOpenModal(scoped)).toBe(true)
    expect(hasOpenModal(scoped.nextElementSibling!)).toBe(false)
  })
})

describe('getTabbableElements', () => {
  it('只保留可顺序聚焦的元素并保持文档顺序', () => {
    const root = appendHtml(`
      <button id="a">a</button>
      <button id="b" disabled>b</button>
      <input id="c" />
      <input id="d" disabled />
      <input id="k" type="hidden" />
      <div id="e" tabindex="0"></div>
      <div id="f" tabindex="-1"></div>
      <a id="g" href="#">g</a>
      <a id="h">h</a>
      <div hidden><button id="i">i</button></div>
      <div inert><button id="j">j</button></div>
      <fieldset disabled><button id="n">n</button></fieldset>
      <textarea id="l"></textarea>
      <select id="m"><option>x</option></select>
    `)

    expect(getTabbableElements(root).map((element) => element.id)).toEqual([
      'a',
      'c',
      'e',
      'g',
      'l',
      'm',
    ])
  })
})

describe('canReceiveFocus', () => {
  it('仍在文档中且未被禁用 / inert 的元素可以接收焦点', () => {
    const root = appendHtml(
      '<button id="ok"></button><button id="disabled" disabled></button><div inert><button id="inert"></button></div>',
    )
    const detached = document.createElement('button')

    expect(canReceiveFocus(root.querySelector('#ok'))).toBe(true)
    expect(canReceiveFocus(root.querySelector('#disabled'))).toBe(false)
    expect(canReceiveFocus(root.querySelector('#inert'))).toBe(false)
    expect(canReceiveFocus(detached)).toBe(false)
    expect(canReceiveFocus(document.body)).toBe(false)
    expect(canReceiveFocus(null)).toBe(false)
  })
})

describe('registerModalLayer', () => {
  it('登记后同层其余节点被标记 inert,弹窗自身不受影响,注销后恢复', () => {
    const root = appendHtml(
      '<div id="bg-1"></div><div id="layer" role="presentation"></div><div id="bg-2"></div>',
    )
    const layer = root.querySelector('#layer')!
    const bg1 = root.querySelector('#bg-1')!
    const bg2 = root.querySelector('#bg-2')!

    const unregister = registerModalLayer(layer)

    expect(bg1.hasAttribute('inert')).toBe(true)
    expect(bg2.hasAttribute('inert')).toBe(true)
    expect(layer.hasAttribute('inert')).toBe(false)
    expect(isTopModalLayer(layer)).toBe(true)

    unregister()

    expect(bg1.hasAttribute('inert')).toBe(false)
    expect(bg2.hasAttribute('inert')).toBe(false)
    expect(isTopModalLayer(layer)).toBe(false)
  })

  it('只清除自己打过的 inert 标记,不触碰别处设置的 inert', () => {
    const root = appendHtml(
      '<div id="bg-1"></div><div id="layer" role="presentation"></div><div id="bg-2" inert></div>',
    )
    const layer = root.querySelector('#layer')!
    const bg1 = root.querySelector('#bg-1')!
    const bg2 = root.querySelector('#bg-2')!

    const unregister = registerModalLayer(layer)
    expect(bg1.hasAttribute('inert')).toBe(true)
    unregister()

    expect(bg1.hasAttribute('inert')).toBe(false)
    expect(bg2.hasAttribute('inert')).toBe(true)
  })

  it('两层叠加时只有栈顶可交互,栈顶关闭后下层恢复', () => {
    const root = appendHtml(
      '<div id="bg"></div><div id="lower" role="presentation"></div><div id="upper" role="presentation"></div>',
    )
    const bg = root.querySelector('#bg')!
    const lower = root.querySelector('#lower')!
    const upper = root.querySelector('#upper')!

    const unregisterLower = registerModalLayer(lower)
    expect(lower.hasAttribute('inert')).toBe(false)

    const unregisterUpper = registerModalLayer(upper)
    expect(bg.hasAttribute('inert')).toBe(true)
    expect(lower.hasAttribute('inert')).toBe(true)
    expect(upper.hasAttribute('inert')).toBe(false)
    expect(isTopModalLayer(lower)).toBe(false)
    expect(isTopModalLayer(upper)).toBe(true)

    // 先关栈顶:下层回到栈顶并恢复可交互,背景仍为 inert
    unregisterUpper()
    expect(bg.hasAttribute('inert')).toBe(true)
    expect(lower.hasAttribute('inert')).toBe(false)

    // 下层也被卸载(例如同一提交里一起关闭):全部恢复
    unregisterLower()
    expect(bg.hasAttribute('inert')).toBe(false)
    expect(lower.hasAttribute('inert')).toBe(false)
  })

  it('先卸载下层时栈顶保持可交互,背景与已离开栈的下层仍为 inert', () => {
    const root = appendHtml(
      '<div id="bg"></div><div id="lower" role="presentation"></div><div id="upper" role="presentation"></div>',
    )
    const bg = root.querySelector('#bg')!
    const lower = root.querySelector('#lower')!
    const upper = root.querySelector('#upper')!

    const unregisterLower = registerModalLayer(lower)
    const unregisterUpper = registerModalLayer(upper)

    unregisterLower()
    expect(bg.hasAttribute('inert')).toBe(true)
    expect(lower.hasAttribute('inert')).toBe(true)
    expect(upper.hasAttribute('inert')).toBe(false)

    unregisterUpper()
    expect(bg.hasAttribute('inert')).toBe(false)
    expect(lower.hasAttribute('inert')).toBe(false)
  })

  it('弹窗打开期间才挂载的同层节点在重算后同样被标记', () => {
    const root = appendHtml('<div id="bg"></div><div id="layer" role="presentation"></div>')
    const bg = root.querySelector('#bg')!
    const layer = root.querySelector('#layer')!

    const unregister = registerModalLayer(layer)

    const late = document.createElement('div')
    late.id = 'late'
    root.appendChild(late)
    expect(late.hasAttribute('inert')).toBe(false)

    syncModalLayerInert()
    expect(late.hasAttribute('inert')).toBe(true)
    expect(bg.hasAttribute('inert')).toBe(true)

    unregister()
    expect(late.hasAttribute('inert')).toBe(false)
    expect(bg.hasAttribute('inert')).toBe(false)
  })

  it('不同父节点下的两层叠加:各自同层节点都被标记,仅栈顶保持可交互', () => {
    appendHtml(
      '<div id="panel-a"><div id="bg-a"></div><div id="layer-a" role="presentation"></div></div>',
    )
    appendHtml(
      '<div id="panel-b"><div id="bg-b"></div><div id="layer-b" role="presentation"></div></div>',
    )
    const bgA = document.querySelector('#bg-a')!
    const bgB = document.querySelector('#bg-b')!
    const layerA = document.querySelector('#layer-a')!
    const layerB = document.querySelector('#layer-b')!

    const unregisterA = registerModalLayer(layerA)
    const unregisterB = registerModalLayer(layerB)

    expect(bgA.hasAttribute('inert')).toBe(true)
    expect(layerA.hasAttribute('inert')).toBe(true)
    expect(bgB.hasAttribute('inert')).toBe(true)
    expect(layerB.hasAttribute('inert')).toBe(false)

    unregisterA()
    unregisterB()
    for (const node of [bgA, bgB, layerA, layerB]) {
      expect(node.hasAttribute('inert')).toBe(false)
    }
  })

  it('注销函数重复调用不会误伤后续登记的模态层', () => {
    const root = appendHtml(
      '<div id="bg"></div><div id="first" role="presentation"></div><div id="second" role="presentation"></div>',
    )
    const bg = root.querySelector('#bg')!
    const first = root.querySelector('#first')!
    const second = root.querySelector('#second')!

    const unregisterFirst = registerModalLayer(first)
    unregisterFirst()
    unregisterFirst()

    const unregisterSecond = registerModalLayer(second)
    expect(bg.hasAttribute('inert')).toBe(true)
    expect(first.hasAttribute('inert')).toBe(true)
    expect(second.hasAttribute('inert')).toBe(false)

    unregisterSecond()
    expect(bg.hasAttribute('inert')).toBe(false)
  })
})
