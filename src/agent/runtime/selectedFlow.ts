import type { CanvasStore } from '../../shared/store'
import type { ShapeElement } from '../../shared/element'
import type { MockTurnPlanner } from './mock'

// 只接管顺序、样式和首尾名称都明确的指令。不从解释、否定、附件或自由文本猜测写入意图。
export function selectedFlow(
  store: CanvasStore,
  input: string,
  refs: readonly string[] = [],
  rollback?: (episode: string) => boolean,
): MockTurnPlanner | undefined {
  const request =
    /^(?:请)?(?:把|将)(?:我画的|选中的?|这些)(?:这?[一二两三四五六七八九十\d]+个)?(?:矩形|框|节点)按[『「“]([^』」”]+)[』」”]的?顺序(?:连起来|连接起来|连接)[，,]统一(?:成同一种)?样式[，,](?:并)?在前后各(?:补|加)一个[『「“]([^』」”]+)[』」”][、和与]?[『「“]([^』」”]+)[』」”]节点[。！!]?$/u.exec(
      input
        .trim()
        .replace(/^针对元素 [^：\n]+：/u, '')
        .trim(),
    )
  if (!request) return
  const labels = request[1]!.split(/→|->/u).map((s) => s.trim())
  const first = request[2]!.trim(),
    last = request[3]!.trim()
  const names = [first, ...labels, last]
  const snapshot = store.getSnapshot()
  const targets = refs.length ? refs : snapshot.selectedIds
  const selected = targets
    .map((id) => snapshot.document.elements[id])
    .filter(
      (el): el is ShapeElement =>
        el?.type === 'shape' && el.shapeKind === 'rectangle' && !el.sceneId,
    )
  const nodes = labels.flatMap((label) => selected.filter((el) => el.text.trim() === label))
  const all = Object.values(snapshot.document.elements)
  const endpoints = [first, last].map((label) =>
    all.filter(
      (el): el is ShapeElement => el.type === 'shape' && !el.sceneId && el.text.trim() === label,
    ),
  )
  const style = { fill: '#e3efff', stroke: '#426896', color: '#162c48', strokeWidth: 2 }
  return async function* (ctx) {
    if (
      labels.length < 2 ||
      names.some((n) => !n) ||
      new Set(names).size !== names.length ||
      labels.some((name) => selected.filter((el) => el.text.trim() === name).length !== 1) ||
      endpoints.some((group, i) => {
        const endpoint = group[0]
        if (!endpoint) return false
        if (group.length > 1) return true
        // 只复用选中的首尾或已接入本链的首尾，避免串联无关流程。
        return (
          !targets.includes(endpoint.id) &&
          !all.some(
            (el) =>
              el.type === 'connector' &&
              (i
                ? el.fromId === nodes.at(-1)?.id && el.toId === endpoint.id
                : el.fromId === endpoint.id && el.toId === nodes[0]?.id),
          )
        )
      })
    ) {
      yield {
        kind: 'say',
        text: '请选中顺序中每个名称对应的唯一矩形，并检查是否有同名首尾节点未选中。未修改画布。',
      }
      return
    }
    const failure = (reason: string) => {
      const snap = store.getSnapshot()
      const recent = snap.transactions.slice(snapshot.transactions.length)
      // 仅补偿本次连续写入。若中间出现协作变更，留给用户按轮撤回。
      if (
        snap.document.id === snapshot.document.id &&
        recent.length &&
        recent.every((tx) => tx.episode === ctx.episode && tx.origin === 'agent')
      ) {
        try {
          if (rollback?.(ctx.episode)) return reason + '。本轮改动已撤回。'
        } catch {
          /* 不覆盖后到的协作写入 */
        }
      }
      return reason + '。请核对画布，可按轮撤回已有改动。'
    }
    let seq = 0
    const call = (toolName: string, input: Record<string, unknown>) =>
      ctx.callTool({ toolName, input, callId: ctx.episode + '-' + ++seq })
    const left = Math.min(...all.map((n) => n.position.x))
    const right = Math.max(...all.map((n) => n.position.x + n.size.width))
    const additions = endpoints.flatMap((group, i) =>
      group.length
        ? []
        : [
            {
              kind: 'shape',
              tempId: 'tmp-boundary-' + i,
              text: i ? last : first,
              shapeKind: 'rectangle',
              style,
              size: { width: 156, height: 72 },
              position: {
                x: i ? right + 72 : left - 228,
                y: (i ? nodes.at(-1)! : nodes[0]!).position.y,
              },
            },
          ],
    )
    if (additions.length) {
      const result = await call('create_elements', { elements: additions, autoSize: true })
      if (!result.ok) {
        yield { kind: 'say', text: '未能补齐首尾节点，未删除原框。请检查后重试。' }
        return
      }
      for (const op of result.transaction?.operations ?? []) {
        if (op.kind !== 'create' || typeof op.element.id !== 'string') continue
        const id = op.element.id
        const el = store.getDocument().elements[id]
        if (el?.type === 'shape' && (el.text === first || el.text === last))
          endpoints[el.text === first ? 0 : 1]!.push(el)
      }
    }
    const start = endpoints[0]![0],
      end = endpoints[1]![0]
    if (!start || !end) {
      yield { kind: 'say', text: failure('未能核实首尾节点，已停止连接') }
      return
    }
    const chain = [start, ...nodes, end]
    const updates = nodes
      .filter((el) =>
        Object.entries(style).some(([key, value]) => el.style[key as keyof typeof style] !== value),
      )
      .map((el) => ({ elementId: el.id, style }))
    if (updates.length && !(await call('update_elements', { updates })).ok) {
      yield { kind: 'say', text: failure('统一样式失败，已停止连接') }
      return
    }
    const missing = () => {
      const edges = Object.values(store.getDocument().elements).filter(
        (el) => el.type === 'connector',
      )
      return chain
        .slice(1)
        .map((node, i) => ({ fromId: chain[i]!.id, toId: node.id }))
        .filter((pair) => !edges.some((e) => e.fromId === pair.fromId && e.toId === pair.toId))
    }
    const connections = missing()
    if (connections.length && !(await call('connect_elements', { connections })).ok) {
      yield { kind: 'say', text: failure('连线失败') }
      return
    }
    const doc = store.getDocument().elements
    const preserved = nodes.filter((node) => {
      const el = doc[node.id]
      return (
        el?.type === 'shape' &&
        el.text === node.text &&
        el.position.x === node.position.x &&
        el.position.y === node.position.y
      )
    })
    const styled = nodes.every((node) => {
      const el = doc[node.id]
      return (
        el?.type === 'shape' &&
        Object.entries(style).every(([key, value]) => el.style[key as keyof typeof style] === value)
      )
    })
    const connected = chain.every((node) => doc[node.id]) && !missing().length
    if (!connected || !styled || preserved.length !== nodes.length) {
      yield { kind: 'say', text: failure('未能核实全部原框、样式与连线') }
      return
    }
    yield {
      kind: 'say',
      text:
        '原位保留 ' +
        preserved.length +
        ' 个原框。已连接 ' +
        names.join(' → ') +
        '。原框样式已统一。',
    }
  }
}
