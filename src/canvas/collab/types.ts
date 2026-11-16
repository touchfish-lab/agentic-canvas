/**
 * 协同通道客户端公共类型 (A6, D14, D15, D18)
 */

export type CollabMode = 'standalone' | 'collab'

export type CollabConnectionState = 'standalone' | 'connecting' | 'connected' | 'degraded'

export interface CollabPeer {
  readonly actorId: string
  readonly name: string
  readonly color: string
}

export interface CollabStatus {
  readonly mode: CollabMode
  readonly state: CollabConnectionState
  readonly roomId: string
  readonly self: CollabPeer
  readonly peers: readonly CollabPeer[]
  readonly lastError?: string
}

export type CollabStatusListener = (status: CollabStatus) => void
