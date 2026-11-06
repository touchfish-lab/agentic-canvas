/** 画布级观察事件:让 AgentSession 记录用户撤销/重做,而不是只改文档。 */

export interface CanvasObservation {
  readonly type: 'undo' | 'redo'
  readonly canvasId: string
  readonly text: string
}

const EVENT_NAME = 'canvas-observation'
const bus = new EventTarget()

export function emitCanvasObservation(observation: CanvasObservation): void {
  bus.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: observation }))
}

export function onCanvasObservation(
  listener: (observation: CanvasObservation) => void,
): () => void {
  const handler = (event: Event) => {
    listener((event as CustomEvent<CanvasObservation>).detail)
  }
  bus.addEventListener(EVENT_NAME, handler)
  return () => bus.removeEventListener(EVENT_NAME, handler)
}
