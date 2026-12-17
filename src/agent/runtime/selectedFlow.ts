import type { CanvasStore } from '../../shared/store'
import type { ToolCall } from '../../shared/tool-protocol'
import type { ShapeElement } from '../../shared/element'
import type { MockTurnPlanner } from './mock'

// 只接管顺序、样式和首尾名称都明确的指令。不从解释、否定、附件或自由文本猜测写入意图。
export function selectedFlow(
  store: CanvasStore,
  input: string,
  refs: readonly string[] = [],
  rollback?: (episode: string) => boolean,
): MockTurnPlanner | undefined {
  const parsed = flowNames(input)
  if (!parsed) return
  const { labels, first, last, names } = parsed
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
    const final = store.getSnapshot()
    const ledger = final.transactions.filter(
      (tx) => tx.episode === ctx.episode && tx.origin === 'agent',
    )
    const doc = final.document.elements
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
        '。原框样式已统一。原件 ID：' +
        nodes.map((n) => n.id).join('、') +
        '。本轮事务 ' +
        ledger.length +
        ' 笔。',
    }
  }
}

function flowNames(input: string) {
  const text = input
    .trim()
    .replace(/^针对元素 [^：\n]+：/u, '')
    .trim()
    .replace(/[。！!]$/u, '')
  if (/[\r\n？?]|不要|不用|无需|禁止|别再|不必/u.test(text)) return

  // 分别核对动作、样式和首尾，不能只靠一串箭头接管普通问答。
  const parts = text.split(/\s*[，,；;]\s*/u)
  const [connect, style, ...tail] = parts
  if (!connect || !style || !/^(?:统一(?:成同一种)?(?:样式|风格)|样式统一)$/u.test(style)) return
  const order =
    /^(?:请|请?帮我)?(?:把|将)(?:我画的|选中的?|这(?:些)?)(?:这?[一二两三四五六七八九十\d]+个)?(?:矩形框?|框|节点)按(?:照)?\s*(.+?)(?:的?顺序|依次)?(?:连起来|连接起来|连接|串起来|连线)$/u.exec(
      connect,
    )
  if (!order) return
  const sequence = order[1]!.trim().replace(/^[『「“"]([^』」”"]+)[』」”"]$/u, '$1')
  if (/[『「“"』」”]/u.test(sequence)) return
  const labels = sequence.split(/→|->|⇒/u).map((s) => s.trim())
  if (labels.length < 2) return

  const endpoints = tail.join('，')
  const pair =
    /^(?:并)?(?:在)?(?:前后|首尾)(?:各|分别)(?:补上?|添加|加上?)(?:一个)?[『「“"]([^』」”"]+)[』」”"][、，和与]?[『「“"]([^』」”"]+)[』」”"](?:节点)?$/u.exec(
      endpoints,
    ) ??
    /^(?:并)?(?:在)?(?:开头|前面)(?:补上?|添加|加上?)[『「“"]([^』」”"]+)[』」”"]，(?:在)?(?:末尾|后面)(?:补上?|添加|加上?)[『「“"]([^』」”"]+)[』」”"](?:节点)?$/u.exec(
      endpoints,
    )
  if (!pair) return
  const first = pair[1]!.trim()
  const last = pair[2]!.trim()
  return { labels, first, last, names: [first, ...labels, last] }
}

// 真实供应商保留原生分步推理。只用原始选区限制写入，最终对照事务与真实节点。
export function providerFlow(store: CanvasStore, input: string, ids: readonly string[]) {
  const parsed = flowNames(input)
  if (!parsed) return
  const { labels, first, last, names } = parsed
  const before = store.getDocument()
  const originals = labels.map((label) =>
    ids
      .map((id) => before.elements[id])
      .filter(
        (e): e is ShapeElement =>
          e?.type === 'shape' &&
          e.shapeKind === 'rectangle' &&
          !e.sceneId &&
          e.text.trim() === label,
      ),
  )
  const nodes = originals.flat()
  const unrelated = [first, last].some((text, i) => {
    const candidates = Object.values(before.elements).filter(
      (el) => el.type === 'shape' && el.text.trim() === text,
    )
    const end = candidates[0]
    return (
      candidates.length > 1 ||
      (!!end &&
        !ids.includes(end.id) &&
        !Object.values(before.elements).some(
          (el) =>
            el.type === 'connector' &&
            (i
              ? el.fromId === nodes.at(-1)?.id && el.toId === end.id
              : el.fromId === end.id && el.toId === nodes[0]?.id),
        ))
    )
  })
  const invalid =
    unrelated ||
    names.some((n) => !n) ||
    originals.some((group) => group.length !== 1) ||
    new Set(names).size !== names.length ||
    labels.length < 2
  const idList = nodes.map((n) => n.text + '=' + n.id).join('、')
  const instruction =
    '保留选中矩形的 ID、位置与文字，只用 update_elements 改样式。先 create_elements 补缺少的首尾矩形，再用 connect_elements 和真实 ID 依次连接。禁止重建、删除或移动原件。原件：' +
    idList
  const shapes = (label: string) =>
    Object.values(store.getDocument().elements).filter(
      (el): el is ShapeElement => el.type === 'shape' && el.text.trim() === label,
    )
  function guard(call: ToolCall) {
    if (invalid) return '选区与顺序不唯一，请先核实原件。'
    const { toolName, input } = call
    if (toolName === 'create_elements' && Array.isArray(input.elements)) {
      const seen = new Set<string>()
      for (const item of input.elements) {
        const label = typeof item?.text === 'string' ? item.text.trim() : ''
        if (
          ![first, last].includes(label) ||
          seen.has(label) ||
          shapes(label).length ||
          item.kind !== 'shape'
        )
          return instruction
        seen.add(label)
      }
    } else if (toolName === 'update_elements' && Array.isArray(input.updates)) {
      if (
        input.updates.some(
          (u) =>
            !u ||
            Object.keys(u).some((k) => !['elementId', 'style'].includes(k)) ||
            !nodes.some((n) => n.id === u.elementId),
        )
      )
        return instruction
    } else if (toolName === 'connect_elements' && Array.isArray(input.connections)) {
      const chain = [shapes(first)[0], ...nodes, shapes(last)[0]]
      const pairs = new Set(
        Object.values(store.getDocument().elements)
          .filter((el) => el.type === 'connector')
          .map((el) => JSON.stringify([el.fromId, el.toId])),
      )
      for (const connection of input.connections) {
        const key = JSON.stringify([connection?.fromId, connection?.toId])
        if (pairs.has(key)) return '已有相同连线，请只添加缺失的连线。'
        pairs.add(key)
      }
      if (
        input.connections.some(
          (c) =>
            !c ||
            !chain.some((node, i) => node && node.id === c.fromId && chain[i + 1]?.id === c.toId),
        )
      )
        return instruction
    } else if (/^(create|delete|update|move|reflow|arrange|connect)_/u.test(toolName))
      return instruction
  }
  function receipt(episode: string) {
    const { document, transactions } = store.getSnapshot()
    const ledger = transactions.filter((tx) => tx.episode === episode && tx.origin === 'agent')
    const changed = new Set(
      ledger.flatMap((tx) =>
        tx.operations.map((op) => (op.kind === 'create' ? op.element.id : op.elementId)),
      ),
    )
    const kept = nodes.filter((n) => {
      const el = document.elements[n.id]
      return (
        el?.type === 'shape' &&
        el.text === n.text &&
        el.position.x === n.position.x &&
        el.position.y === n.position.y
      )
    })
    const chain = [shapes(first)[0], ...nodes, shapes(last)[0]]
    const edges = Object.values(document.elements).filter((el) => el.type === 'connector')
    const styles = nodes.map((n) => JSON.stringify(document.elements[n.id]?.style))
    const complete =
      !invalid &&
      ledger.length > 0 &&
      document.id === before.id &&
      kept.length === nodes.length &&
      new Set(styles).size === 1 &&
      shapes(first).length === 1 &&
      shapes(last).length === 1 &&
      chain.every(
        (n, i) =>
          n &&
          (before.elements[n.id] || changed.has(n.id)) &&
          (!i ||
            edges.some(
              (e) =>
                e.fromId === chain[i - 1]?.id &&
                e.toId === n.id &&
                (before.elements[e.id] || changed.has(e.id)),
            )),
      )
    return (
      (complete
        ? '已连接 ' + names.join(' → ') + '，原框样式已统一。'
        : '未核实全部节点、样式与连线，请检查画布。') +
      '原位保留 ' +
      kept.length +
      ' 个原框。原件 ID：' +
      kept.map((n) => n.id).join('、') +
      '。本轮事务 ' +
      ledger.length +
      ' 笔。'
    )
  }
  return { guard, receipt }
}
