import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  LoaderCircle,
  MessageSquarePlus,
  MessageSquareQuote,
  RotateCcw,
  RotateCw,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  type WheelEvent as ReactWheelEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { createAttachmentUrls } from '../lib/api'
import {
  AI_DOCUMENT_TYPE_LABELS,
  ATTACHMENT_CATEGORY_LABELS,
  SUBJECT_LABELS,
} from '../lib/constants'
import { computeMistakeFingerprint, formatMistakeQuote } from '../lib/mistakeAtlas'
import type { AiAttachmentInsight, AiMistakeResolution, Attachment } from '../types/domain'

export interface PaperCorrectionWorkbenchProps {
  open: boolean
  attachments: Attachment[]
  initialAttachmentId: string | null
  signedUrlsMap?: Record<string, { full: string; thumbnail: string }>
  onRefreshUrls?: () => Promise<void> | void
  insightsMap: ReadonlyMap<string, AiAttachmentInsight>
  resolutions: readonly AiMistakeResolution[]
  canEdit: boolean
  onToggleMistake: (attachmentId: string, fingerprint: string, resolved: boolean) => void
  onQuoteToNote: (snippet: string, mode: 'draft' | 'save') => Promise<void> | void
  onAnalyzeAttachment?: (attachmentId: string, force: boolean) => Promise<void> | void
  analyzingAttachmentId?: string | null
  togglingFingerprint?: string | null
  returnFocusRef?: RefObject<HTMLButtonElement | null>
  onClose: () => void
}

const MIN_SCALE = 0.5
const MAX_SCALE = 4

function clampScale(value: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(value * 100) / 100))
}

function pointerDistance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

export function PaperCorrectionWorkbench({
  open,
  attachments,
  initialAttachmentId,
  signedUrlsMap,
  onRefreshUrls,
  insightsMap,
  resolutions,
  canEdit,
  onToggleMistake,
  onQuoteToNote,
  onAnalyzeAttachment,
  analyzingAttachmentId,
  togglingFingerprint,
  returnFocusRef,
  onClose,
}: PaperCorrectionWorkbenchProps) {
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const closeBtnRef = useRef<HTMLButtonElement>(null)
  const queryClient = useQueryClient()

  const [currentId, setCurrentId] = useState<string | null>(initialAttachmentId)
  const [scale, setScale] = useState(1)
  const [rotateDeg, setRotateDeg] = useState(0)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [mobileTab, setMobileTab] = useState<'canvas' | 'ai'>('canvas')
  const [retriedFullId, setRetriedFullId] = useState<string | null>(null)
  const [savingQuoteKey, setSavingQuoteKey] = useState<string | null>(null)

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map())
  const panOriginRef = useRef<{ startX: number; startY: number; panX: number; panY: number } | null>(null)
  const pinchOriginRef = useRef<{ startDist: number; startScale: number } | null>(null)

  useEffect(() => {
    if (!open) return
    setCurrentId(initialAttachmentId ?? attachments[0]?.id ?? null)
    setMobileTab('canvas')
  }, [attachments, initialAttachmentId, open])

  const currentIndex = useMemo(() => {
    if (!attachments.length) return -1
    const idx = attachments.findIndex((item) => item.id === currentId)
    return idx >= 0 ? idx : 0
  }, [attachments, currentId])

  const currentAttachment = currentIndex >= 0 ? attachments[currentIndex] : undefined
  const batchUrls = currentAttachment ? signedUrlsMap?.[currentAttachment.id] : undefined

  const fallbackUrlQuery = useQuery({
    queryKey: ['attachment-url', currentAttachment?.id ?? 'none'],
    queryFn: () => createAttachmentUrls(currentAttachment!),
    enabled: Boolean(open && currentAttachment && !batchUrls?.full),
    staleTime: 8 * 60 * 1000,
  })
  const fullUrl = batchUrls?.full || fallbackUrlQuery.data?.full || ''

  function resetTransform() {
    setScale(1)
    setRotateDeg(0)
    setPan({ x: 0, y: 0 })
  }

  function selectAttachmentByIndex(nextIdx: number) {
    if (!attachments.length) return
    const bounded = (nextIdx + attachments.length) % attachments.length
    setCurrentId(attachments[bounded].id)
    resetTransform()
    setRetriedFullId(null)
  }

  const latestNavRef = useRef({ currentIndex, length: attachments.length })
  latestNavRef.current = { currentIndex, length: attachments.length }

  useEffect(() => {
    if (!open) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    closeBtnRef.current?.focus()

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
        return
      }
      const target = event.target as HTMLElement | null
      const inEditable = target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
      if (!inEditable && latestNavRef.current.length > 1) {
        if (event.key === 'ArrowLeft') {
          event.preventDefault()
          selectAttachmentByIndex(latestNavRef.current.currentIndex - 1)
          return
        }
        if (event.key === 'ArrowRight') {
          event.preventDefault()
          selectAttachmentByIndex(latestNavRef.current.currentIndex + 1)
          return
        }
      }
      if (event.key !== 'Tab' || !dialogRef.current) return
      const focusable = [...dialogRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )]
      if (!focusable.length) return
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
      returnFocusRef?.current?.focus()
    }
  }, [onClose, open, returnFocusRef])

  const resolvedSet = useMemo(() => {
    const set = new Set<string>()
    for (const r of resolutions) {
      set.add(`${r.attachment_id}:${r.mistake_fingerprint}`)
    }
    return set
  }, [resolutions])

  if (!open || !currentAttachment) return null

  const insight = insightsMap.get(currentAttachment.id)
  const mistakes = insight?.details?.mistakes ?? []
  const resolvedCount = mistakes.filter((m) =>
    resolvedSet.has(`${currentAttachment.id}:${computeMistakeFingerprint(m.location, m.observation)}`),
  ).length
  const subjectLabel = currentAttachment.subject ? SUBJECT_LABELS[currentAttachment.subject] : undefined

  function handleCanvasWheel(event: ReactWheelEvent<HTMLDivElement>) {
    if (Math.abs(event.deltaY) < 1) return
    event.preventDefault()
    const factor = event.deltaY < 0 ? 1.15 : 0.87
    setScale((prev) => {
      const next = clampScale(prev * factor)
      if (next <= 1) setPan({ x: 0, y: 0 })
      return next
    })
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if ((event.target as HTMLElement).closest('button')) return
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // jsdom does not implement setPointerCapture consistently
    }
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (pointersRef.current.size === 2) {
      const [p1, p2] = [...pointersRef.current.values()]
      pinchOriginRef.current = { startDist: Math.max(1, pointerDistance(p1, p2)), startScale: scale }
      panOriginRef.current = null
    } else if (pointersRef.current.size === 1) {
      panOriginRef.current = { startX: event.clientX, startY: event.clientY, panX: pan.x, panY: pan.y }
      pinchOriginRef.current = null
    }
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (!pointersRef.current.has(event.pointerId)) return
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (pointersRef.current.size === 2 && pinchOriginRef.current) {
      const [p1, p2] = [...pointersRef.current.values()]
      const dist = pointerDistance(p1, p2)
      setScale(clampScale(pinchOriginRef.current.startScale * (dist / pinchOriginRef.current.startDist)))
      return
    }
    if (pointersRef.current.size === 1 && panOriginRef.current && scale > 1) {
      setPan({
        x: panOriginRef.current.panX + (event.clientX - panOriginRef.current.startX),
        y: panOriginRef.current.panY + (event.clientY - panOriginRef.current.startY),
      })
    }
  }

  function handlePointerEnd(event: ReactPointerEvent<HTMLDivElement>) {
    pointersRef.current.delete(event.pointerId)
    if (pointersRef.current.size < 2) pinchOriginRef.current = null
    if (pointersRef.current.size === 0) panOriginRef.current = null
  }

  async function triggerQuote(snippet: string, mode: 'draft' | 'save', key: string) {
    setSavingQuoteKey(key)
    try {
      await onQuoteToNote(snippet, mode)
    } finally {
      setSavingQuoteKey(null)
    }
  }

  function buildUnresolvedBatchSnippet(): string {
    const remaining = mistakes.filter(
      (m) => !resolvedSet.has(`${currentAttachment!.id}:${computeMistakeFingerprint(m.location, m.observation)}`),
    )
    if (!remaining.length) return ''
    return remaining
      .map((m) =>
        formatMistakeQuote({
          subjectLabel,
          attachmentName: currentAttachment!.original_name,
          location: m.location,
          observation: m.observation,
          likelyCause: m.likely_cause,
          suggestion: m.suggestion,
        }),
      )
      .join('\n\n')
  }

  const workbenchNode = (
    <div
      className="lightbox workbench-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        ref={dialogRef}
        className="workbench-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header className="workbench__header">
          <div className="workbench__title">
            <span className="eyebrow">
              试卷对照订正台 · 第 {currentAttachment.page_order + 1} 页（{currentIndex + 1}/{attachments.length}）
            </span>
            <h2 id={titleId}>
              {subjectLabel ? `${subjectLabel} · ` : ''}
              {ATTACHMENT_CATEGORY_LABELS[currentAttachment.category]} · {currentAttachment.original_name}
            </h2>
          </div>

          <div className="workbench__header-controls">
            <div className="workbench__mobile-tabs" role="tablist" aria-label="视图切换">
              <button
                type="button"
                role="tab"
                aria-selected={mobileTab === 'canvas'}
                className={mobileTab === 'canvas' ? 'is-active' : ''}
                onClick={() => setMobileTab('canvas')}
              >
                原卷画布
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mobileTab === 'ai'}
                className={mobileTab === 'ai' ? 'is-active' : ''}
                onClick={() => setMobileTab('ai')}
              >
                AI 订正{mistakes.length ? ` (${resolvedCount}/${mistakes.length})` : ''}
              </button>
            </div>
            <button
              ref={closeBtnRef}
              className="icon-button"
              type="button"
              onClick={onClose}
              aria-label="关闭对照订正台"
            >
              <X />
            </button>
          </div>
        </header>

        <div className={`workbench__body workbench__body--tab-${mobileTab}`}>
          <section className="workbench__viewer" aria-label="原卷阅览区">
            <div className="workbench__toolbar" aria-label="画布工具条">
              <div className="workbench__tool-group">
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => setScale((s) => {
                    const next = clampScale(s - 0.25)
                    if (next <= 1) setPan({ x: 0, y: 0 })
                    return next
                  })}
                  aria-label="缩小图片"
                  title="缩小"
                >
                  <ZoomOut size={16} />
                </button>
                <button
                  type="button"
                  className="workbench__scale-readout"
                  onClick={resetTransform}
                  title="重置为 100% 且还原旋转"
                >
                  {Math.round(scale * 100)}%
                </button>
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => setScale((s) => clampScale(s + 0.25))}
                  aria-label="放大图片"
                  title="放大"
                >
                  <ZoomIn size={16} />
                </button>
              </div>

              <div className="workbench__tool-group">
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => setRotateDeg((d) => (d + 270) % 360)}
                  aria-label="向左旋转 90 度"
                  title="左旋 90°"
                >
                  <RotateCcw size={16} />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => setRotateDeg((d) => (d + 90) % 360)}
                  aria-label="向右旋转 90 度"
                  title="右旋 90°"
                >
                  <RotateCw size={16} />
                </button>
              </div>

              {attachments.length > 1 ? (
                <div className="workbench__tool-group">
                  <button
                    type="button"
                    className="icon-button"
                    onClick={() => selectAttachmentByIndex(currentIndex - 1)}
                    aria-label="上一张试卷"
                    title="上一张 (←)"
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    onClick={() => selectAttachmentByIndex(currentIndex + 1)}
                    aria-label="下一张试卷"
                    title="下一张 (→)"
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              ) : null}
            </div>

            <div
              className={`workbench__canvas${scale > 1 ? ' workbench__canvas--pannable' : ''}`}
              onWheel={handleCanvasWheel}
              onDoubleClick={() => {
                setScale((prev) => {
                  const next = prev > 1.05 ? 1 : 2
                  if (next === 1) setPan({ x: 0, y: 0 })
                  return next
                })
              }}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerEnd}
              onPointerCancel={handlePointerEnd}
            >
              {fullUrl ? (
                <img
                  src={fullUrl}
                  alt={currentAttachment.original_name}
                  decoding="async"
                  draggable={false}
                  style={{
                    transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${scale}) rotate(${rotateDeg}deg)`,
                  }}
                  onError={() => {
                    if (retriedFullId === currentAttachment.id) return
                    setRetriedFullId(currentAttachment.id)
                    if (onRefreshUrls) void onRefreshUrls()
                    else void queryClient.invalidateQueries({ queryKey: ['attachment-url', currentAttachment.id] })
                  }}
                />
              ) : (
                <div className="workbench__canvas-loading" role="status">
                  <LoaderCircle className="spin" size={26} />
                  <span>正在加载高清原图…</span>
                </div>
              )}
            </div>

            {attachments.length > 1 ? (
              <div className="workbench__filmstrip" aria-label="切换考试图片">
                {attachments.map((att, idx) => {
                  const thumb = signedUrlsMap?.[att.id]?.thumbnail
                  const attInsight = insightsMap.get(att.id)
                  const attMistakes = attInsight?.details?.mistakes ?? []
                  const active = att.id === currentAttachment.id
                  return (
                    <button
                      key={att.id}
                      type="button"
                      className={`workbench__thumb${active ? ' is-active' : ''}`}
                      onClick={() => selectAttachmentByIndex(idx)}
                      aria-label={`切换到第 ${idx + 1} 张：${att.original_name}`}
                      aria-current={active ? 'true' : undefined}
                    >
                      {thumb ? <img src={thumb} alt="" /> : <span>{idx + 1}</span>}
                      <small>
                        {att.subject ? SUBJECT_LABELS[att.subject] : `P${att.page_order + 1}`}
                        {attMistakes.length ? ` · ${attMistakes.length}错` : ''}
                      </small>
                    </button>
                  )
                })}
              </div>
            ) : null}
          </section>

          <aside className="workbench__sidebar" aria-label="AI 错题对照清单">
            {insight ? (
              <>
                <div className="workbench__sidebar-head">
                  <div>
                    <span className="eyebrow">
                      {AI_DOCUMENT_TYPE_LABELS[insight.details?.document_type ?? 'other'] ?? 'AI 诊断'}
                    </span>
                    <h3>{insight.title}</h3>
                  </div>
                  {mistakes.length ? (
                    <span className="workbench__progress-pill">
                      已攻克 {resolvedCount} / {mistakes.length}
                    </span>
                  ) : null}
                </div>

                {mistakes.length ? (
                  <div
                    className="workbench__progress-bar"
                    role="progressbar"
                    aria-label="当前页错题攻克进度"
                    aria-valuemin={0}
                    aria-valuemax={mistakes.length}
                    aria-valuenow={resolvedCount}
                  >
                    <span style={{ width: `${Math.round((resolvedCount / mistakes.length) * 100)}%` }} />
                  </div>
                ) : null}

                <p className="workbench__summary">{insight.summary}</p>

                {insight.details?.visible_scores?.length ? (
                  <div className="ai-chip-row">
                    {insight.details.visible_scores.map((item, idx) => (
                      <span className="ai-chip ai-chip--score" key={`wb-score-${idx}`}>
                        <strong>{item.label}</strong>：{item.value}
                      </span>
                    ))}
                  </div>
                ) : null}

                <div className="workbench__section">
                  <div className="workbench__section-title">
                    <strong>错题对照订正 ({mistakes.length})</strong>
                    {canEdit && mistakes.length > resolvedCount ? (
                      <button
                        type="button"
                        className="mistake-quote-btn"
                        disabled={savingQuoteKey === 'batch'}
                        onClick={() => {
                          const text = buildUnresolvedBatchSnippet()
                          if (text) void triggerQuote(text, 'draft', 'batch')
                        }}
                      >
                        <MessageSquareQuote size={13} />
                        汇总未攻克入心得
                      </button>
                    ) : null}
                  </div>

                  {mistakes.length ? (
                    <ul className="ai-mistake-list">
                      {mistakes.map((mistake, idx) => {
                        const fp = computeMistakeFingerprint(mistake.location, mistake.observation)
                        const resolved = resolvedSet.has(`${currentAttachment.id}:${fp}`)
                        const snippet = formatMistakeQuote({
                          subjectLabel,
                          attachmentName: currentAttachment.original_name,
                          location: mistake.location,
                          observation: mistake.observation,
                          likelyCause: mistake.likely_cause,
                          suggestion: mistake.suggestion,
                        })
                        return (
                          <li key={`${fp}-${idx}`} className={`ai-mistake-item${resolved ? ' ai-mistake-item--resolved' : ''}`}>
                            <div className="ai-mistake-item__top">
                              <span className="ai-mistake-item__loc">{mistake.location}</span>
                              {canEdit ? (
                                <button
                                  type="button"
                                  className={`mistake-resolve-btn${resolved ? ' mistake-resolve-btn--done' : ''}`}
                                  aria-pressed={resolved}
                                  disabled={togglingFingerprint === fp}
                                  onClick={() => onToggleMistake(currentAttachment.id, fp, !resolved)}
                                >
                                  <Check size={13} aria-hidden="true" />
                                  {resolved ? '已攻克' : '标记攻克'}
                                </button>
                              ) : (
                                <span className={`mistake-resolve-badge${resolved ? ' mistake-resolve-badge--done' : ''}`}>
                                  {resolved ? '已攻克' : '待攻克'}
                                </span>
                              )}
                            </div>
                            <p className="ai-mistake-item__obs">{mistake.observation}</p>
                            <div className="ai-mistake-item__meta">
                              {mistake.likely_cause ? <span><b>原因：</b>{mistake.likely_cause}</span> : null}
                              {mistake.suggestion ? <span><b>建议：</b>{mistake.suggestion}</span> : null}
                            </div>
                            {canEdit ? (
                              <div className="workbench__quote-actions">
                                <button
                                  type="button"
                                  className="mistake-quote-btn"
                                  disabled={savingQuoteKey === `draft-${fp}`}
                                  onClick={() => void triggerQuote(snippet, 'draft', `draft-${fp}`)}
                                >
                                  <MessageSquareQuote size={13} />
                                  填入心得草稿
                                </button>
                                <button
                                  type="button"
                                  className="mistake-quote-btn mistake-quote-btn--save"
                                  disabled={savingQuoteKey === `save-${fp}`}
                                  onClick={() => void triggerQuote(snippet, 'save', `save-${fp}`)}
                                >
                                  <MessageSquarePlus size={13} />
                                  {savingQuoteKey === `save-${fp}` ? '存入中…' : '直接存为心得'}
                                </button>
                              </div>
                            ) : null}
                          </li>
                        )
                      })}
                    </ul>
                  ) : (
                    <p className="muted-copy">这张图片没有识别到需要订正的具体失分题。</p>
                  )}
                </div>

                {insight.details?.annotations?.length ? (
                  <div className="workbench__section">
                    <strong>教师批注 / 卷面笔记</strong>
                    <ul className="workbench__bullets">
                      {insight.details.annotations.map((ann, idx) => <li key={`wb-ann-${idx}`}>{ann}</li>)}
                    </ul>
                  </div>
                ) : null}

                {insight.details?.study_signals?.length ? (
                  <div className="workbench__section">
                    <strong>学习信号</strong>
                    <div className="ai-chip-row">
                      {insight.details.study_signals.map((sig, idx) => (
                        <span className="ai-chip ai-chip--signal" key={`wb-sig-${idx}`}>{sig}</span>
                      ))}
                    </div>
                  </div>
                ) : null}

                {insight.details?.uncertainties?.length ? (
                  <div className="workbench__section workbench__section--warn">
                    <strong><AlertCircle size={14} aria-hidden="true" /> 待核对信息</strong>
                    <ul className="workbench__bullets">
                      {insight.details.uncertainties.map((u, idx) => <li key={`wb-unc-${idx}`}>{u}</li>)}
                    </ul>
                  </div>
                ) : null}
              </>
            ) : (
              <div className="workbench__empty-ai">
                <Sparkles size={28} aria-hidden="true" />
                <h3>这张图片还没有 AI 诊断</h3>
                <p>生成诊断后即可在这里一边缩放原卷、一边逐题勾选「已攻克」并引用到心得时间线。</p>
                {canEdit && onAnalyzeAttachment ? (
                  <button
                    type="button"
                    className="button button--primary"
                    disabled={analyzingAttachmentId === currentAttachment.id}
                    onClick={() => void onAnalyzeAttachment(currentAttachment.id, false)}
                  >
                    {analyzingAttachmentId === currentAttachment.id ? <LoaderCircle className="spin" size={16} /> : <Sparkles size={16} />}
                    {analyzingAttachmentId === currentAttachment.id ? '正在识别诊断…' : '立即生成 AI 诊断'}
                  </button>
                ) : null}
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(workbenchNode, document.body) : workbenchNode
}
