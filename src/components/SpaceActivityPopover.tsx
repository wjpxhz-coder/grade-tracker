import { QueryClientContext, useQuery } from '@tanstack/react-query'
import { Bell, CheckCheck, Sparkles, X } from 'lucide-react'
import { useContext, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useAuth } from '../contexts/AuthContext'
import { listRecentSpaceActivity } from '../lib/api'
import { coalesceSpaceActivity, describeAuditEvent } from '../lib/auditDiff'
import { formatDateTime } from '../lib/format'
import type { Profile } from '../types/domain'
import { GuardedLink } from './GuardedLink'
import { ProfileAvatar } from './ProfileAvatar'

function lastSeenKey(spaceId: string, userId: string): string {
  return `grade_tracker_activity_seen_v1:${spaceId}:${userId}`
}

function readLastSeen(spaceId: string, userId: string): string {
  try {
    return localStorage.getItem(lastSeenKey(spaceId, userId)) ?? ''
  } catch {
    return ''
  }
}

function writeLastSeen(spaceId: string, userId: string, iso: string) {
  try {
    localStorage.setItem(lastSeenKey(spaceId, userId), iso)
  } catch {
    // ignore storage failures
  }
}

function SpaceActivityPopoverInner({
  spaceId,
  userId,
  profiles,
}: {
  spaceId: string
  userId: string
  profiles: readonly Profile[]
}) {
  const [open, setOpen] = useState(false)
  const [lastSeen, setLastSeen] = useState(() => readLastSeen(spaceId, userId))
  const triggerRef = useRef<HTMLButtonElement>(null)
  const drawerRef = useRef<HTMLElement>(null)
  const closeBtnRef = useRef<HTMLButtonElement>(null)
  const titleId = useId()

  const activityQuery = useQuery({
    queryKey: ['space-activity', spaceId],
    queryFn: () => listRecentSpaceActivity(spaceId, 40),
    staleTime: 60 * 1000,
  })

  const profileMap = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles])
  const items = useMemo(() => coalesceSpaceActivity(activityQuery.data ?? []), [activityQuery.data])

  const unreadCount = useMemo(() => {
    if (!lastSeen) {
      return items.filter((item) => item.actor_id !== userId).length
    }
    return items.filter((item) => item.actor_id !== userId && item.created_at > lastSeen).length
  }, [items, lastSeen, userId])

  function markAllSeen() {
    const newest = items[0]?.created_at ?? new Date().toISOString()
    writeLastSeen(spaceId, userId, newest)
    setLastSeen(newest)
  }

  function handleOpen() {
    setOpen(true)
    if (items.length > 0) markAllSeen()
  }

  useEffect(() => {
    if (!open) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    closeBtnRef.current?.focus()
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        setOpen(false)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = prevOverflow
      triggerRef.current?.focus()
    }
  }, [open])

  const drawerNode = open ? (
    <div
      className="audit-drawer-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) setOpen(false)
      }}
    >
      <aside
        ref={drawerRef}
        className="audit-drawer activity-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header className="audit-drawer__header">
          <div>
            <p className="eyebrow">双人空间动态</p>
            <h2 id={titleId}>最近发生了什么</h2>
            <p>仅展示双方可见或属于你的考试更新、印章寄语与心得活动。</p>
          </div>
          <div className="activity-drawer__head-btns">
            {items.length > 0 ? (
              <button
                type="button"
                className="icon-button"
                onClick={markAllSeen}
                aria-label="全部标记已读"
                title="全部标记已读"
              >
                <CheckCheck size={17} />
              </button>
            ) : null}
            <button
              ref={closeBtnRef}
              type="button"
              className="icon-button"
              onClick={() => setOpen(false)}
              aria-label="关闭空间动态"
            >
              <X />
            </button>
          </div>
        </header>

        <div className="audit-drawer__body">
          {activityQuery.isLoading ? (
            <p className="muted-copy">正在翻看空间新动态…</p>
          ) : items.length ? (
            <ol className="audit-list">
              {items.map((event) => {
                const actor = profileMap.get(event.actor_id)
                const isPartner = event.actor_id !== userId
                const targetUrl = event.exam_id ? `/exams/${event.exam_id}` : '/exams'
                return (
                  <li key={`${event.id}-${event.created_at}`} className={isPartner ? 'activity-item--partner' : ''}>
                    <ProfileAvatar profile={actor} size="small" />
                    <div className="activity-item__content">
                      <p>
                        <strong>{actor?.display_name ?? '成员'}</strong>
                        {describeAuditEvent(event)}
                        {event.grouped_count && event.grouped_count > 1 ? `（含 ${event.grouped_count} 项记录）` : ''}
                      </p>
                      {event.exam_title ? (
                        <GuardedLink
                          to={targetUrl}
                          className="activity-item__link"
                          onClick={() => setOpen(false)}
                        >
                          <Sparkles size={12} aria-hidden="true" />
                          {event.exam_title}
                          {event.exam_deleted_at ? '（回收站）' : ''}
                        </GuardedLink>
                      ) : null}
                      <time dateTime={event.created_at}>{formatDateTime(event.created_at)}</time>
                    </div>
                  </li>
                )
              })}
            </ol>
          ) : (
            <p className="muted-copy">暂时还没有共享空间动态。</p>
          )}
        </div>
      </aside>
    </div>
  ) : null

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="activity-trigger"
        onClick={handleOpen}
        aria-label={unreadCount > 0 ? `空间动态（${unreadCount} 条伴侣新更新）` : '空间动态'}
        title={unreadCount > 0 ? `${unreadCount} 条伴侣新动态` : '查看空间动态'}
      >
        <Bell size={16} aria-hidden="true" />
        <span className="activity-trigger__text">动态</span>
        {unreadCount > 0 ? (
          <em className="activity-badge" aria-hidden="true">
            {unreadCount > 9 ? '9+' : unreadCount}
          </em>
        ) : null}
      </button>
      {drawerNode && typeof document !== 'undefined' ? createPortal(drawerNode, document.body) : drawerNode}
    </>
  )
}

export function SpaceActivityPopover() {
  const queryClient = useContext(QueryClientContext)
  const { user, membership, profiles } = useAuth()
  if (!queryClient || !user?.id || !membership?.space_id) return null
  return (
    <SpaceActivityPopoverInner
      spaceId={membership.space_id}
      userId={user.id}
      profiles={profiles}
    />
  )
}
