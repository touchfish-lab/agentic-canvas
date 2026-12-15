/**
 * 模态弹窗守卫(issue #144):确认弹窗等模态层打开期间,把画布 / 全局快捷键、鼠标点击与
 * 键盘焦点一并隔离在弹窗之外。
 *
 * - `hasOpenModal()`:页面存在打开的模态弹窗即成立,只看 DOM、不看焦点位置。此前各处守卫
 *   只在「焦点位于输入框或弹窗内」时才跳过,而确认弹窗打开时焦点仍留在 body,于是
 *   Delete / Ctrl+Z 等快捷键直接作用在弹窗背后的画布上。
 * - 模态层栈:弹窗挂载时登记自己,管理器把同层其余节点标记为 inert(不可聚焦、不可点击、
 *   对辅助技术隐藏),卸载时按栈恢复。四个确认弹窗分布在 App 与 WorkspaceShell 两层、
 *   被摊平成 `.app-shell` 的直接子节点,并不存在单一的「底层容器」可以整体加 inert。
 */

/** 模态弹窗的 ARIA 判定:声明了 aria-modal 的 dialog 才算模态,非模态浮层(如主题选择)不计入 */
const MODAL_DIALOG_SELECTOR = '[role="dialog"][aria-modal="true"]'

/** 可能被 Tab 顺序遍历聚焦的元素 */
const TABBABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'input:not([type="hidden"])',
  'select',
  'textarea',
  'button',
  'iframe',
  'object',
  'embed',
  'audio[controls]',
  'video[controls]',
  '[tabindex]',
  '[contenteditable="true"]',
].join(',')

/** 无法接收焦点 / 不可交互的判定:自身或祖先被禁用、隐藏或处于 inert 子树 */
const BLOCKING_ANCESTOR_SELECTOR = '[disabled], [hidden], [inert]'

/** 已打开的模态层(弹窗遮罩节点),按挂载先后入栈,末位为栈顶 */
const modalLayers: Element[] = []

/** 由本管理器打过 inert 标记的节点;恢复时只清除自己打过的标记 */
const inertedNodes = new Set<Element>()

/** 找到页面中打开的模态弹窗节点;没有则返回 null */
export function findOpenModal(root: ParentNode = document): Element | null {
  for (const candidate of Array.from(root.querySelectorAll(MODAL_DIALOG_SELECTOR))) {
    // 随祖先 hidden 一起隐藏的弹窗不算打开,避免常驻但隐藏的节点把快捷键永久屏蔽
    if (candidate.closest('[hidden]') === null) return candidate
  }
  return null
}

/** 页面是否存在打开的模态弹窗;成立时画布 / 全局快捷键一律不处理 */
export function hasOpenModal(root: ParentNode = document): boolean {
  return findOpenModal(root) !== null
}

/** 容器内可被 Tab 顺序遍历聚焦的元素(按文档顺序);禁用、隐藏、inert 与 tabindex="-1" 的节点不计入 */
export function getTabbableElements(container: HTMLElement): HTMLElement[] {
  const result: HTMLElement[] = []
  for (const candidate of Array.from(container.querySelectorAll<HTMLElement>(TABBABLE_SELECTOR))) {
    // tabindex="-1" 只允许脚本聚焦,不参与顺序遍历
    if (candidate.tabIndex < 0) continue
    if (typeof candidate.focus !== 'function') continue
    if (candidate.closest(BLOCKING_ANCESTOR_SELECTOR) !== null) continue
    result.push(candidate)
  }
  return result
}

/** 元素当前是否可以接收焦点:仍在文档中、不是页面主体、未被禁用,且不在 inert / hidden 子树内（含显式声明 tabindex 的 SVG 控件） */
export function canReceiveFocus(element: Element | null): element is HTMLElement | SVGElement {
  return (
    (element instanceof HTMLElement ||
      (element instanceof SVGElement && element.getAttribute('tabindex') !== null)) &&
    element !== document.body &&
    element.isConnected &&
    typeof element.focus === 'function' &&
    element.closest(BLOCKING_ANCESTOR_SELECTOR) === null
  )
}

/** 按当前模态层栈重算 inert 标记:除栈顶模态层外,每个已登记层的同层节点都置为 inert */
function syncInert(): void {
  const top = modalLayers[modalLayers.length - 1]
  const next = new Set<Element>()
  if (top !== undefined) {
    for (const layer of modalLayers) {
      const parent = layer.parentElement
      if (parent === null) continue
      for (const sibling of Array.from(parent.children)) {
        if (sibling !== top) next.add(sibling)
      }
    }
  }

  for (const node of inertedNodes) {
    if (next.has(node)) continue
    node.removeAttribute('inert')
    inertedNodes.delete(node)
  }
  for (const node of next) {
    // 已带 inert 的节点不是本管理器标记的,恢复时不予触碰
    if (inertedNodes.has(node) || node.hasAttribute('inert')) continue
    node.setAttribute('inert', '')
    inertedNodes.add(node)
  }
}

/** 登记一个模态层(弹窗的遮罩节点)并把同层其余节点置为 inert;返回注销函数 */
export function registerModalLayer(layer: Element): () => void {
  modalLayers.push(layer)
  syncInert()
  return () => {
    const index = modalLayers.indexOf(layer)
    if (index >= 0) modalLayers.splice(index, 1)
    syncInert()
  }
}

/** 重算 inert 标记:弹窗重渲染后调用,兜住弹窗打开期间才挂载的同层节点 */
export function syncModalLayerInert(): void {
  syncInert()
}

/** 该节点是否为栈顶(当前唯一可交互)的模态层 */
export function isTopModalLayer(layer: Element): boolean {
  return modalLayers[modalLayers.length - 1] === layer
}
