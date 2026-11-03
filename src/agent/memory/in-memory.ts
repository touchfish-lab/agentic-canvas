/** M2 第一版 loop memory:进程内 append-only,持久化与压缩后续接入。 */

import type { LoopMemory, LoopMemoryRecord } from './types'

export class InMemoryLoopMemory implements LoopMemory {
  private readonly items: LoopMemoryRecord[] = []

  append(record: LoopMemoryRecord): void {
    this.items.push(record)
  }

  records(): readonly LoopMemoryRecord[] {
    return [...this.items]
  }

  clear(): void {
    this.items.length = 0
  }
}
