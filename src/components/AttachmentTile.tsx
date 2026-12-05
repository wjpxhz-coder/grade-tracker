import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ImageOff, LoaderCircle, Maximize2, Trash2, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { createAttachmentUrls } from '../lib/api'
import { ATTACHMENT_CATEGORY_LABELS, SUBJECT_LABELS } from '../lib/constants'
import type { Attachment } from '../types/domain'

export function AttachmentTile({
  attachment,
  onDelete,
  canEdit,
  signedUrls,
  onRefreshUrls,
  useBatchUrls = false,
  batchError = false,
  onOpen,
  mistakeBadge,
}: {
  attachment: Attachment
  onDelete: () => void
  canEdit: boolean
  signedUrls?: { full: string; thumbnail: string }
  onRefreshUrls?: () => Promise<void> | void
  useBatchUrls?: boolean
  batchError?: boolean
  onOpen?: (triggerEl: HTMLButtonElement | null) => void
  mistakeBadge?: { resolved: number; total: number } | null
}) {
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [retriedThumb, setRetriedThumb] = useState(false)
  const [retriedFull, setRetriedFull] = useState(false)
  const dialogTitleId = useId()
  const openButtonRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const urlQuery = useQuery({
    queryKey: ['attachment-url', attachment.id],
    queryFn: () => createAttachmentUrls(attachment),
    enabled: !useBatchUrls && !signedUrls,
    staleTime: 8 * 60 * 1000,
  })
  const hasError = useBatchUrls ? batchError : urlQuery.isError

  const urls = signedUrls ?? urlQuery.data

  useEffect(() => {
    setRetriedThumb(false)
    setRetriedFull(false)
  }, [attachment.id, urls?.full, urls?.thumbnail])

  useEffect(() => {
    if (!open) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    closeButtonRef.current?.focus()

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        setOpen(false)
        return
      }
      if (event.key !== 'Tab' || !dialogRef.current) return
      const focusable = [...dialogRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )]
      if (!focusable.length) {
        event.preventDefault()
        dialogRef.current.focus()
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (!dialogRef.current.contains(document.activeElement)) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus()
        return
      }
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.body.style.overflow = previousOverflow
      openButtonRef.current?.focus()
    }
  }, [open])

  const preloadedRef = useRef(false)
  const preloadFullImage = () => {
    if (preloadedRef.current || !urls?.full) return
    preloadedRef.current = true
    const img = new Image()
    img.src = urls.full
  }

  function handleUrlExpired(kind: 'thumb' | 'full') {
    if (kind === 'thumb') {
      if (retriedThumb) return
      setRetriedThumb(true)
    } else {
      if (retriedFull) return
      setRetriedFull(true)
    }
    if (onRefreshUrls) {
      void onRefreshUrls()
    } else {
      void queryClient.invalidateQueries({ queryKey: ['attachment-url', attachment.id] })
    }
  }

  const lightboxNode = !onOpen && open && urls?.full ? (
    <div className="lightbox" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false) }}>
      <div
        ref={dialogRef}
        className="lightbox__dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={dialogTitleId}
        tabIndex={-1}
      >
        <header className="lightbox__header">
          <div>
            <span className="eyebrow">图片预览</span>
            <h2 id={dialogTitleId}>{attachment.original_name}</h2>
          </div>
          <button ref={closeButtonRef} className="icon-button" type="button" onClick={() => setOpen(false)} aria-label="关闭图片预览"><X /></button>
        </header>
        <div className="lightbox__canvas">
          <img
            src={urls.full}
            alt={attachment.original_name}
            decoding="async"
            onError={() => handleUrlExpired('full')}
          />
        </div>
      </div>
    </div>
  ) : null

  return (
    <article className="attachment-tile">
      <button
        ref={openButtonRef}
        className="attachment-tile__image"
        type="button"
        onClick={() => {
          if (onOpen) onOpen(openButtonRef.current)
          else setOpen(true)
        }}
        onMouseEnter={preloadFullImage}
        onFocus={preloadFullImage}
        onTouchStart={preloadFullImage}
        disabled={!urls?.full}
        aria-label={`查看${attachment.original_name}`}
      >
        {urls?.thumbnail ? (
          <img
            src={urls.thumbnail}
            alt={attachment.original_name}
            loading="lazy"
            decoding="async"
            onError={() => handleUrlExpired('thumb')}
          />
        ) : (
          <span>
            {hasError ? <ImageOff size={22} aria-hidden="true" /> : <LoaderCircle className="spin" size={22} aria-hidden="true" />}
            {hasError ? '读取失败' : '正在读取'}
          </span>
        )}
        <i><Maximize2 size={15} aria-hidden="true" /></i>
      </button>
      <div>
        <span>
          {attachment.subject ? `${SUBJECT_LABELS[attachment.subject]} · ` : ''}{ATTACHMENT_CATEGORY_LABELS[attachment.category]}
          {mistakeBadge && mistakeBadge.total > 0 ? (
            <em className={`attachment-tile__mistake-badge${mistakeBadge.resolved === mistakeBadge.total ? ' attachment-tile__mistake-badge--done' : ''}`}>
              订正 {mistakeBadge.resolved}/{mistakeBadge.total}
            </em>
          ) : null}
        </span>
        <small>第 {attachment.page_order + 1} 页</small>
        {canEdit ? <button type="button" onClick={onDelete} aria-label={`删除${attachment.original_name}`}><Trash2 size={15} /></button> : null}
      </div>
      {lightboxNode && typeof document !== 'undefined' ? createPortal(lightboxNode, document.body) : lightboxNode}
    </article>
  )
}
