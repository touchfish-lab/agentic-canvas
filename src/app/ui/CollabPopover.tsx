/**
 * 顶栏多人协作浮层：控制单机/协作模式切换、断线重连、房间链接复制与在线协作者列表。
 */

import { Button } from '@components/ui/button'
import type { CollabMode, CollabStatus } from '../../canvas/collab'

export interface CollabPopoverProps {
  readonly collabStatus: CollabStatus
  readonly collabSummaryText: string
  readonly effectiveRoomId: string
  readonly selfActorId: string
  readonly copiedShareLink: boolean
  readonly onCollabModeChange: (mode: CollabMode) => void
  readonly onReconnect: () => void
  readonly onCopyShareLink: () => void
  readonly onPeerHover: (actorId: string) => void
  readonly onPeerHoverEnd: () => void
  readonly onPeerFocus: (actorId: string) => void
  readonly onPeerBlur: () => void
}

export function CollabPopover({
  collabStatus,
  collabSummaryText,
  effectiveRoomId,
  selfActorId,
  copiedShareLink,
  onCollabModeChange,
  onReconnect,
  onCopyShareLink,
  onPeerHover,
  onPeerHoverEnd,
  onPeerFocus,
  onPeerBlur,
}: CollabPopoverProps) {
  return (
    <div className="topbar-popover collab-popover" data-testid="collab-popover">
      <div className="collab-popover-head">
        <div>
          <strong>多人实时协作</strong>
          <span>{collabSummaryText}</span>
        </div>
        <button
          type="button"
          className={`collab-mode-switch${collabStatus.mode === 'collab' ? ' is-on' : ''}`}
          data-testid="collab-toggle-btn"
          onClick={() =>
            onCollabModeChange(collabStatus.mode === 'collab' ? 'standalone' : 'collab')
          }
        >
          {collabStatus.mode === 'collab' ? '已开启' : '单机'}
        </button>
      </div>

      {collabStatus.state === 'degraded' && (
        <div className="collab-degraded-banner" data-testid="collab-degraded-banner">
          <span>{collabStatus.lastError ?? '连接异常，当前本地单机编辑不受影响'}</span>
          <Button unstyled type="button" onClick={onReconnect}>
            重连
          </Button>
        </div>
      )}

      <div className="collab-room-box">
        <span className="collab-room-label">房间 ID：{effectiveRoomId.slice(0, 18)}</span>
        <button
          type="button"
          className="collab-copy-btn"
          data-testid="collab-copy-link-btn"
          onClick={onCopyShareLink}
        >
          {copiedShareLink ? '已复制链接' : '复制协作链接'}
        </button>
      </div>

      {collabStatus.mode === 'collab' && (
        <div className="collab-peer-list" data-testid="collab-peer-list">
          {collabStatus.peers.map((peer) => (
            <div
              key={peer.actorId}
              className="collab-peer-row"
              data-testid="collab-peer-row"
              onMouseEnter={() => onPeerHover(peer.actorId)}
              onMouseLeave={onPeerHoverEnd}
              onFocus={() => onPeerFocus(peer.actorId)}
              onBlur={onPeerBlur}
              tabIndex={0}
            >
              <span
                className="collab-peer-dot"
                style={{ background: peer.color }}
                aria-hidden="true"
              />
              <span className="collab-peer-name">
                {peer.name}
                {peer.actorId === selfActorId ? '（我）' : ''}
              </span>
              <span className="collab-peer-id">{peer.actorId}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
