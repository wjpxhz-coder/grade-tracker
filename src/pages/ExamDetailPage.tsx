import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft,
  CalendarDays,
  CornerDownRight,
  Download,
  Edit3,
  History,
  ImagePlus,
  LoaderCircle,
  LockKeyhole,
  MessageSquarePlus,
  PanelRightOpen,
  Printer,
  Reply,
  RotateCcw,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { AiImageAnalysisPanel } from '../components/AiImageAnalysisPanel'
import { AttachmentTile } from '../components/AttachmentTile'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { ErrorState } from '../components/ErrorState'
import { ExamStampBar } from '../components/ExamStampBar'
import { PageSkeleton } from '../components/PageSkeleton'
import { PaperCorrectionWorkbench } from '../components/PaperCorrectionWorkbench'
import { ProfileAvatar } from '../components/ProfileAvatar'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import {
  addNote,
  analyzeExamImages,
  createBatchAttachmentUrls,
  deleteExamStamp,
  deleteNote,
  getExamDetails,
  listAiAttachmentInsights,
  listExamMistakeResolutions,
  listExams,
  listSubjectScores,
  restoreExam,
  setMistakeResolution,
  softDeleteAttachment,
  softDeleteExam,
  updateNote,
  uploadExamImage,
  upsertExamStamp,
} from '../lib/api'
import { describeAuditEvent, extractAuditFieldDiffs } from '../lib/auditDiff'
import { ATTACHMENT_CATEGORY_LABELS, EXAM_STAMP_OPTIONS, SUBJECT_LABELS } from '../lib/constants'
import { formatDate, formatDateTime, formatScore } from '../lib/format'
import { deriveComparableExamInsights, type ComparableExamInsight } from '../lib/insights'
import { computeMistakeFingerprint, selectPreferredInsights } from '../lib/mistakeAtlas'
import { buildExamReviewPosterModel, exportCanvasPng, renderExamReviewPosterCanvas } from '../lib/posterExport'
import { calculateRankPercentile, calculateScoreRate, type SubjectCode } from '../lib/score'
import type { AiAttachmentInsight, Attachment, AttachmentCategory, AuditEvent, ExamNote, ExamStampType, Profile } from '../types/domain'

function comparisonCopy(insight: ComparableExamInsight | undefined): { value: string; detail: string } {
  if (!insight) return { value: '首次可比记录', detail: '有同类历史记录后显示变化' }
  if (insight.scoreRateDelta !== null) {
    const sign = insight.scoreRateDelta > 0 ? '+' : ''
    return { value: `${sign}${insight.scoreRateDelta.toFixed(1)} 个百分点`, detail: `${insight.comparisonLabel} · 得分率` }
  }
  if (insight.rankPercentileDelta !== null) {
    const sign = insight.rankPercentileDelta > 0 ? '+' : ''
    return { value: `${sign}${insight.rankPercentileDelta.toFixed(1)} 个百分点`, detail: `${insight.comparisonLabel} · 排名百分位` }
  }
  if (insight.rankChange !== null) {
    const sign = insight.rankChange > 0 ? '+' : ''
    return { value: `${sign}${insight.rankChange} 名`, detail: `${insight.comparisonLabel} · 名次变化` }
  }
  return { value: insight.comparisonLabel, detail: '暂无足够数据计算变化' }
}

export function AuditDrawer({ open, onClose, events, profileMap, returnFocusRef }: {
  open: boolean
  onClose: () => void
  events: AuditEvent[]
  profileMap: Map<string, Profile>
  returnFocusRef: RefObject<HTMLButtonElement | null>
}) {
  const titleId = useId()
  const descriptionId = useId()
  const drawerRef = useRef<HTMLElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    closeButtonRef.current?.focus()

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
        return
      }
      if (event.key !== 'Tab' || !drawerRef.current) return
      const focusable = [...drawerRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )]
      if (!focusable.length) {
        event.preventDefault()
        drawerRef.current.focus()
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (!drawerRef.current.contains(document.activeElement)) {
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
      returnFocusRef.current?.focus()
    }
  }, [onClose, open, returnFocusRef])

  if (!open) return null

  const drawer = (
    <div className="audit-drawer-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <aside
        ref={drawerRef}
        className="audit-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        tabIndex={-1}
      >
        <header className="audit-drawer__header">
          <div>
            <p className="eyebrow">协作记录</p>
            <h2 id={titleId}>活动记录</h2>
            <p id={descriptionId}>按时间倒序显示这场考试的最近修改。</p>
          </div>
          <button ref={closeButtonRef} className="icon-button" type="button" onClick={onClose} aria-label="关闭活动记录"><X /></button>
        </header>
        <div className="audit-drawer__body">
          {events.length ? (
            <ol className="audit-list">
              {events.map((event) => {
                const diffs = extractAuditFieldDiffs(event)
                return (
                  <li key={event.id}>
                    <ProfileAvatar profile={profileMap.get(event.actor_id)} size="small" />
                    <div>
                      <p><strong>{profileMap.get(event.actor_id)?.display_name ?? '成员'}</strong>{describeAuditEvent(event)}</p>
                      {diffs.length > 0 ? (
                        <ul className="audit-diff-list" aria-label="字段修改对比">
                          {diffs.map((diff) => (
                            <li key={`${event.id}-${diff.field}`}>
                              <span>{diff.label}</span>
                              <del className="audit-diff-old">{diff.before}</del>
                              <span aria-hidden="true">→</span>
                              <ins className="audit-diff-new">{diff.after}</ins>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      <time dateTime={event.created_at}>{formatDateTime(event.created_at)}</time>
                    </div>
                  </li>
                )
              })}
            </ol>
          ) : <p className="muted-copy">暂无修改记录。</p>}
        </div>
      </aside>
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(drawer, document.body) : drawer
}

type ConfirmAction =
  | { type: 'exam' }
  | { type: 'attachment'; attachment: Attachment }
  | { type: 'note'; noteId: string }

export function ExamDetailPage() {
  const { examId } = useParams()
  const { user, profiles } = useAuth()
  const { showToast } = useToast()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const fileInput = useRef<HTMLInputElement>(null)
  const [newNote, setNewNote] = useState('')
  const [editingNote, setEditingNote] = useState<ExamNote | null>(null)
  const [replyingToId, setReplyingToId] = useState<string | null>(null)
  const [replyContent, setReplyContent] = useState('')
  const [exportingPoster, setExportingPoster] = useState(false)
  const [category, setCategory] = useState<AttachmentCategory>('answer_sheet')
  const [attachmentSubject, setAttachmentSubject] = useState<SubjectCode | ''>('')
  const [uploadStatus, setUploadStatus] = useState('')
  const [auditOpen, setAuditOpen] = useState(false)
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null)
  const [confirmBusy, setConfirmBusy] = useState(false)
  const [workbenchAttachmentId, setWorkbenchAttachmentId] = useState<string | null>(null)
  const [analyzingAttachmentId, setAnalyzingAttachmentId] = useState<string | null>(null)
  const [togglingFingerprint, setTogglingFingerprint] = useState<string | null>(null)
  const auditButtonRef = useRef<HTMLButtonElement>(null)
  const workbenchButtonRef = useRef<HTMLButtonElement | null>(null)
  const noteTextareaRef = useRef<HTMLTextAreaElement>(null)
  const closeAudit = useCallback(() => setAuditOpen(false), [])
  const query = useQuery({ queryKey: ['exam', examId], queryFn: () => getExamDetails(examId!), enabled: Boolean(examId) })
  const exam = query.data
  const historyQuery = useQuery({
    queryKey: ['exams', exam?.student_id ?? 'detail-pending', 'active'],
    queryFn: () => listExams({ studentId: exam!.student_id }),
    enabled: Boolean(exam?.student_id),
  })
  const historyExamIds = historyQuery.data?.map((item) => item.id) ?? []
  const historyScoresQuery = useQuery({
    queryKey: ['subject-scores', ...historyExamIds],
    queryFn: () => listSubjectScores(historyExamIds),
    enabled: historyQuery.isSuccess,
  })
  const attachmentKey = exam?.attachments.map((item) => item.id).join(',') ?? ''
  const batchUrlsQuery = useQuery({
    queryKey: ['attachment-urls', exam?.id, attachmentKey],
    queryFn: () => createBatchAttachmentUrls(exam!.attachments),
    enabled: Boolean(exam && exam.attachments.length > 0),
    staleTime: 8 * 60 * 1000,
  })
  const aiInsightsQuery = useQuery({
    queryKey: ['ai-attachment-insights', examId],
    queryFn: () => listAiAttachmentInsights(examId!),
    enabled: Boolean(examId && exam && exam.attachments.length > 0),
    staleTime: 60 * 1000,
  })
  const mistakeResolutionsQuery = useQuery({
    queryKey: ['ai-mistake-resolutions', examId],
    queryFn: () => listExamMistakeResolutions(examId!),
    enabled: Boolean(examId && exam && exam.attachments.length > 0),
    staleTime: 60 * 1000,
  })
  const preferredInsightMap = useMemo(() => {
    const shaMap = new Map((exam?.attachments ?? []).map((att) => [att.id, att.sha256]))
    const list = selectPreferredInsights(aiInsightsQuery.data ?? [], shaMap)
    return new Map<string, AiAttachmentInsight>(list.map((item) => [item.attachment_id, item]))
  }, [aiInsightsQuery.data, exam?.attachments])
  const resolvedSet = useMemo(() => {
    const set = new Set<string>()
    for (const item of mistakeResolutionsQuery.data ?? []) {
      set.add(`${item.attachment_id}:${item.mistake_fingerprint}`)
    }
    return set
  }, [mistakeResolutionsQuery.data])
  const comparableInsight = useMemo(() => {
    if (!exam || !historyQuery.data || !historyScoresQuery.data) return undefined
    return deriveComparableExamInsights(historyQuery.data, historyScoresQuery.data).get(exam.id)
  }, [exam, historyQuery.data, historyScoresQuery.data])
  const comparison = comparisonCopy(comparableInsight)
  const profileMap = useMemo(() => new Map(profiles.map((profile) => [profile.id, profile])), [profiles])
  const owner = exam ? profileMap.get(exam.student_id) : undefined
  const scoreRate = exam ? calculateScoreRate(exam.total_score, exam.total_full_score) : null
  const rankPercentile = exam ? calculateRankPercentile(exam.rank_value, exam.participant_count) : null
  const canEdit = Boolean(exam && !exam.deleted_at && (exam.visibility === 'shared' || exam.student_id === user?.id))

  async function invalidate() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['exam', examId] }),
      queryClient.invalidateQueries({ queryKey: ['exams'] }),
      queryClient.invalidateQueries({ queryKey: ['subject-scores'] }),
      queryClient.invalidateQueries({ queryKey: ['storage-usage'] }),
      queryClient.invalidateQueries({ queryKey: ['attachments', 'trash'] }),
      queryClient.invalidateQueries({ queryKey: ['notes', 'trash'] }),
      queryClient.invalidateQueries({ queryKey: ['space-activity'] }),
      queryClient.invalidateQueries({ queryKey: ['replay-memories'] }),
    ])
  }

  const noteMutation = useMutation({
    mutationFn: async () => {
      const content = (editingNote?.content ?? newNote).trim()
      if (!content) throw new Error('请先写下一点心得。')
      return editingNote ? updateNote(editingNote.id, content) : addNote(examId!, user!.id, content)
    },
    onSuccess: async () => { setNewNote(''); setEditingNote(null); await invalidate(); showToast('心得已保存', 'success') },
    onError: (error) => showToast(error.message, 'error'),
  })

  const replyMutation = useMutation({
    mutationFn: async (vars: { parentNoteId: string; content: string }) => {
      const clean = vars.content.trim()
      if (!clean) throw new Error('请先写下回复内容。')
      return addNote(examId!, user!.id, clean, vars.parentNoteId)
    },
    onSuccess: async () => {
      setReplyingToId(null)
      setReplyContent('')
      await invalidate()
      showToast('回复已保存', 'success')
    },
    onError: (error) => showToast(error.message, 'error'),
  })

  async function handleSaveStamp(stampType: ExamStampType, message: string) {
    if (!exam || !user) return
    try {
      await upsertExamStamp({ examId: exam.id, authorId: user.id, stampType, message })
      await invalidate()
      showToast('手账印章已盖好', 'success')
    } catch (error) {
      showToast(error instanceof Error ? error.message : '保存印章失败', 'error')
      throw error
    }
  }

  async function handleDeleteStamp() {
    if (!exam || !user) return
    try {
      await deleteExamStamp(exam.id, user.id)
      await invalidate()
      showToast('已撤回这枚印章', 'success')
    } catch (error) {
      showToast(error instanceof Error ? error.message : '撤回印章失败', 'error')
      throw error
    }
  }

  async function handleExportPoster() {
    if (!exam || exportingPoster) return
    setExportingPoster(true)
    try {
      const model = buildExamReviewPosterModel({
        exam,
        ownerName: owner?.display_name ?? '成员',
        accentKey: owner?.color_key === 'peach' ? 'peach' : 'sage',
        scores: exam.subject_scores,
        stamps: exam.stamps ?? [],
        notes: exam.exam_notes,
        insights: [...preferredInsightMap.values()],
        comparableText: comparison.value,
      })
      const canvas = renderExamReviewPosterCanvas(model)
      await exportCanvasPng(canvas, `exam-review-${exam.exam_date}-${exam.title}.png`)
      showToast('复盘纪念长图已开始下载', 'success')
    } catch (error) {
      showToast(error instanceof Error ? error.message : '生成复盘长图失败', 'error')
    } finally {
      setExportingPoster(false)
    }
  }

  const deleteMutation = useMutation({
    mutationFn: () => softDeleteExam(exam!),
    onSuccess: async () => {
      await invalidate()
      showToast('已移入回收站，可在 30 天内恢复', 'success')
      void navigate('/trash')
    },
    onError: (error) => showToast(error.message, 'error'),
  })
  const restoreMutation = useMutation({
    mutationFn: () => restoreExam(exam!),
    onSuccess: async () => { await invalidate(); showToast('考试记录已恢复', 'success') },
    onError: (error) => showToast(error.message, 'error'),
  })

  async function handleToggleMistake(attachmentId: string, fingerprint: string, resolved: boolean) {
    if (!exam || !user) return
    setTogglingFingerprint(fingerprint)
    try {
      await setMistakeResolution({
        examId: exam.id,
        attachmentId,
        mistakeFingerprint: fingerprint,
        resolvedBy: user.id,
        resolved,
      })
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['ai-mistake-resolutions', exam.id] }),
        queryClient.invalidateQueries({ queryKey: ['ai-mistake-atlas'] }),
      ])
      showToast(resolved ? '已标记为已攻克' : '已恢复为待攻克', 'success')
    } catch (error) {
      showToast(error instanceof Error ? error.message : '更新状态失败', 'error')
    } finally {
      setTogglingFingerprint(null)
    }
  }

  async function handleQuoteToNote(snippet: string, mode: 'draft' | 'save' = 'draft') {
    if (!exam || !user) return
    if (mode === 'save') {
      try {
        await addNote(exam.id, user.id, snippet.slice(0, 4000))
        await invalidate()
        showToast('已直接写入心得时间线', 'success')
      } catch (error) {
        showToast(error instanceof Error ? error.message : '保存心得失败', 'error')
      }
      return
    }
    const appendText = (base: string) => {
      const joined = base.trim() ? `${base.trim()}\n\n${snippet}` : snippet
      return joined.slice(0, 4000)
    }
    if (editingNote) {
      setEditingNote({ ...editingNote, content: appendText(editingNote.content) })
    } else {
      setNewNote((current) => appendText(current))
    }
    showToast('已引用到心得输入框，关闭订正台后可继续补充并提交', 'success')
    if (!workbenchAttachmentId) {
      noteTextareaRef.current?.focus()
    }
  }

  async function handleAnalyzeAttachmentFromWorkbench(attachmentId: string, force: boolean) {
    if (!exam) return
    setAnalyzingAttachmentId(attachmentId)
    try {
      const result = await analyzeExamImages({ examId: exam.id, attachmentIds: [attachmentId], force })
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['ai-attachment-insights', exam.id] }),
        queryClient.invalidateQueries({ queryKey: ['ai-mistake-atlas'] }),
      ])
      if (result.counts.failed > 0) {
        showToast('这张图片识别失败，请稍后重试', 'error')
      } else {
        showToast('AI 错题诊断已生成', 'success')
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'AI 分析失败', 'error')
    } finally {
      setAnalyzingAttachmentId(null)
    }
  }

  async function handleFiles(files: FileList | null) {
    if (!files?.length || !exam || !user) return
    const array = [...files]
    const nextOrderBase = Math.max(-1, ...exam.attachments.map((item) => item.page_order)) + 1
    let successCount = 0
    try {
      for (let index = 0; index < array.length; index += 1) {
        setUploadStatus(`正在优化并上传 ${index + 1} / ${array.length}`)
        await uploadExamImage({
          file: array[index],
          exam,
          uploaderId: user.id,
          category,
          subject: exam.kind === 'single_subject' ? exam.primary_subject : (attachmentSubject || null),
          pageOrder: nextOrderBase + index,
        })
        successCount += 1
      }
      showToast(`${array.length} 张图片已安全上传`, 'success')
    } catch (error) {
      const message = error instanceof Error ? error.message : '图片上传失败'
      showToast(successCount ? `已成功上传 ${successCount} 张；下一张失败：${message}` : message, 'error')
    } finally {
      if (successCount) await invalidate()
      setUploadStatus('')
      if (fileInput.current) fileInput.current.value = ''
    }
  }

  async function handleConfirm() {
    if (!confirmAction) return
    setConfirmBusy(true)
    try {
      if (confirmAction.type === 'exam') {
        await deleteMutation.mutateAsync()
      } else if (confirmAction.type === 'attachment' && user) {
        await softDeleteAttachment(confirmAction.attachment, user.id)
        await invalidate()
        showToast('图片已移入回收站', 'success')
      } else if (confirmAction.type === 'note') {
        await deleteNote(confirmAction.noteId)
        if (editingNote?.id === confirmAction.noteId) setEditingNote(null)
        await invalidate()
        showToast('心得已移入回收站', 'success')
      }
      setConfirmAction(null)
    } catch (error) {
      showToast(error instanceof Error ? error.message : '操作失败', 'error')
    } finally {
      setConfirmBusy(false)
    }
  }

  const { rootNotes, repliesByParent, orphanReplies } = useMemo(() => {
    const all = exam?.exam_notes ?? []
    const roots = all.filter((n) => !n.parent_note_id)
    const rootIds = new Set(roots.map((n) => n.id))
    const byParent = new Map<string, ExamNote[]>()
    const orphans: ExamNote[] = []
    for (const note of all) {
      if (!note.parent_note_id) continue
      if (rootIds.has(note.parent_note_id)) {
        const list = byParent.get(note.parent_note_id) ?? []
        list.push(note)
        byParent.set(note.parent_note_id, list)
      } else {
        orphans.push(note)
      }
    }
    return { rootNotes: roots, repliesByParent: byParent, orphanReplies: orphans }
  }, [exam?.exam_notes])

  if (query.isLoading) return <PageSkeleton variant="detail" label="正在翻开这次考试…" />
  if (query.error || !exam) return <ErrorState error={query.error ?? new Error('没有找到这场考试')} onRetry={() => void query.refetch()} />

  const confirmCopy = confirmAction?.type === 'exam'
    ? {
        title: '将这场考试移入回收站？',
        description: '移入后可在 30 天内前往回收站恢复，到期后连同图片永久清除。',
        confirmLabel: '移入回收站',
      }
    : confirmAction?.type === 'attachment'
      ? {
          title: '删除这张图片？',
          description: '图片会在回收站保留 30 天，期间可随时恢复。',
          confirmLabel: '删除图片',
        }
      : {
          title: '删除这条心得？',
          description: '心得会在回收站保留 30 天，期间可随时恢复。',
          confirmLabel: '删除心得',
        }

  return (
    <div className="page detail-page">
      <header className="detail-header">
        <Link to="/exams" className="icon-button" aria-label="返回考试列表"><ArrowLeft /></Link>
        <div className="detail-header__main">
          <div className="detail-header__badges">
            <span>{exam.kind === 'comprehensive' ? '综合考试' : '单科测验'}</span>
            {exam.visibility === 'private' ? <span><LockKeyhole size={13} />仅自己可见</span> : <span><Users size={13} />双方可见</span>}
            {exam.deleted_at ? <span className="badge-danger">回收站</span> : null}
          </div>
          <h1>{exam.title}</h1>
          <p><CalendarDays size={15} />{formatDate(exam.exam_date)} · {owner?.display_name ?? '成员'}的成绩{exam.category ? ` · ${exam.category}` : ''}</p>
        </div>
        <div className="detail-header__actions">
          <button
            className="button button--ghost print-hide"
            type="button"
            disabled={exportingPoster}
            onClick={() => void handleExportPoster()}
          >
            {exportingPoster ? <LoaderCircle className="spin" size={16} /> : <Download size={16} />}
            导出长图
          </button>
          <button
            className="button button--ghost print-hide"
            type="button"
            onClick={() => window.print()}
          >
            <Printer size={16} />
            A4 打印
          </button>
          <button ref={auditButtonRef} className="button button--ghost" type="button" onClick={() => setAuditOpen(true)} aria-haspopup="dialog">
            <History size={16} />活动记录{exam.audit_events.length ? <span className="button__count">{exam.audit_events.length}</span> : null}
          </button>
          {exam.deleted_at ? (
            <button className="button button--primary" type="button" onClick={() => restoreMutation.mutate()} disabled={restoreMutation.isPending}>
              <RotateCcw size={16} />恢复
            </button>
          ) : (
            <>
              <Link className="button button--secondary" to={`/exams/${exam.id}/edit`}><Edit3 size={16} />共同编辑</Link>
              <button
                className="icon-button icon-button--danger"
                type="button"
                disabled={deleteMutation.isPending || confirmBusy}
                onClick={() => setConfirmAction({ type: 'exam' })}
                aria-label="移入回收站"
              >
                <Trash2 />
              </button>
            </>
          )}
        </div>
      </header>

      {exam.deleted_at ? <div className="deleted-banner">这条记录已在 {formatDateTime(exam.deleted_at)} 移入回收站。恢复后才能继续编辑。</div> : null}

      <section className="detail-summary-band" aria-label="成绩摘要">
        <div className="detail-summary-band__primary">
          <span>总成绩</span>
          <strong>{formatScore(exam.total_score, exam.total_full_score)}</strong>
          <small>{scoreRate === null ? '得分率未计算' : `得分率 ${scoreRate.toFixed(1)}%`}</small>
        </div>
        <div className={`detail-summary-band__insight detail-summary-band__insight--${comparableInsight?.tone ?? 'neutral'}`}>
          <span>可比变化</span>
          <strong>{comparison.value}</strong>
          <small>{comparison.detail}</small>
        </div>
        <div>
          <span>年级排名</span>
          <strong>{exam.rank_value === null ? '未录入' : `第 ${exam.rank_value} 名`}</strong>
          <small>{rankPercentile === null ? (exam.participant_count ? `共 ${exam.participant_count} 人` : '参考人数未录入') : `排名百分位 ${rankPercentile.toFixed(1)}`}</small>
        </div>
        <div>
          <span>最近修改</span>
          <strong>{profileMap.get(exam.updated_by)?.display_name ?? '成员'}</strong>
          <small>{formatDateTime(exam.updated_at)} · v{exam.version}</small>
        </div>
      </section>

      <ExamStampBar
        stamps={exam.stamps ?? []}
        currentUserId={user?.id}
        profileMap={profileMap}
        canEdit={canEdit}
        onSaveStamp={handleSaveStamp}
        onDeleteStamp={handleDeleteStamp}
      />

      <div className="detail-primary">
        <section className="panel detail-section">
          <div className="section-heading"><div><p className="eyebrow">分科成绩</p><h2>六科明细</h2></div></div>
          {exam.subject_scores.length ? (
            <div className="subject-performance-list">
              {exam.subject_scores.map((item) => {
                const itemRate = calculateScoreRate(item.score, item.full_score)
                return (
                  <div className="subject-performance" key={item.id}>
                    <div className="subject-performance__heading">
                      <strong>{SUBJECT_LABELS[item.subject]}</strong>
                      <span>得分 {formatScore(item.score, item.full_score)}</span>
                    </div>
                    <div className="subject-performance__meta">
                      <span>{itemRate === null ? '得分率未计算' : `得分率 ${itemRate.toFixed(1)}%`}</span>
                      <span>{item.rank_value === null ? '排名未录入' : `排名 第 ${item.rank_value} 名`}</span>
                      {item.participant_count === null ? null : <span>参考 {item.participant_count} 人</span>}
                    </div>
                    {itemRate === null ? (
                      <p className="subject-performance__missing">缺少有效得分或满分，未显示比例。</p>
                    ) : (
                      <div className="subject-performance__track" role="progressbar" aria-label={`${SUBJECT_LABELS[item.subject]}得分率`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Number(Math.min(100, Math.max(0, itemRate)).toFixed(1))}>
                        <span style={{ width: `${Math.min(100, Math.max(0, itemRate))}%` }} />
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          ) : <p className="muted-copy">这次考试没有录入分科成绩。</p>}
        </section>

        <section className="panel detail-section">
          <div className="section-heading">
            <div><p className="eyebrow">试卷与答题卡</p><h2>图片资料</h2></div>
            <div className="upload-actions">
              {exam.attachments.length ? (
                <button
                  type="button"
                  className="button button--secondary"
                  onClick={(event) => {
                    workbenchButtonRef.current = event.currentTarget
                    setWorkbenchAttachmentId(exam.attachments[0].id)
                  }}
                >
                  <PanelRightOpen size={16} aria-hidden="true" />
                  对照订正台
                </button>
              ) : null}
              {canEdit ? (
                <>
                  {exam.kind === 'comprehensive' ? (
                    <select aria-label="图片所属科目" value={attachmentSubject} onChange={(event) => setAttachmentSubject(event.target.value as SubjectCode | '')}>
                      <option value="">不指定科目</option>
                      {Object.entries(SUBJECT_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  ) : null}
                  <select aria-label="图片类别" value={category} onChange={(event) => setCategory(event.target.value as AttachmentCategory)}>
                    {Object.entries(ATTACHMENT_CATEGORY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                  <button className="button button--secondary" type="button" onClick={() => fileInput.current?.click()} disabled={Boolean(uploadStatus)}>
                    {uploadStatus ? <LoaderCircle className="spin" size={16} /> : <Upload size={16} />}{uploadStatus || '上传图片'}
                  </button>
                  <input ref={fileInput} hidden type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif" multiple onChange={(event) => void handleFiles(event.target.files)} />
                </>
              ) : null}
            </div>
          </div>
          {exam.attachments.length ? (
            <div className="attachment-grid">
              {exam.attachments.map((attachment) => {
                const mistakes = preferredInsightMap.get(attachment.id)?.details?.mistakes ?? []
                const resolvedCount = mistakes.filter((m) =>
                  resolvedSet.has(`${attachment.id}:${computeMistakeFingerprint(m.location, m.observation)}`),
                ).length
                return (
                  <AttachmentTile
                    key={attachment.id}
                    attachment={attachment}
                    canEdit={canEdit}
                    signedUrls={batchUrlsQuery.data?.[attachment.id]}
                    useBatchUrls
                    batchError={batchUrlsQuery.isError}
                    onRefreshUrls={() => void batchUrlsQuery.refetch()}
                    mistakeBadge={mistakes.length ? { resolved: resolvedCount, total: mistakes.length } : null}
                    onOpen={(triggerEl) => {
                      workbenchButtonRef.current = triggerEl
                      setWorkbenchAttachmentId(attachment.id)
                    }}
                    onDelete={() => setConfirmAction({ type: 'attachment', attachment })}
                  />
                )
              })}
            </div>
          ) : (
            <div className="empty-inline">
              <ImagePlus size={26} />
              <div><strong>还没有图片</strong><p>上传前会自动压缩、纠正方向并移除 EXIF 信息。</p></div>
              {canEdit ? <button className="button button--secondary" type="button" onClick={() => fileInput.current?.click()}>选择图片</button> : null}
            </div>
          )}
        </section>

        <AiImageAnalysisPanel
          key={exam.id}
          examId={exam.id}
          attachments={exam.attachments}
          canAnalyze={canEdit}
          currentUserId={user?.id}
          onOpenWorkbench={(attachmentId) => {
            workbenchButtonRef.current = null
            setWorkbenchAttachmentId(attachmentId)
          }}
          onQuoteToNote={(snippet) => void handleQuoteToNote(snippet, 'draft')}
        />

        <section className="panel detail-section">
          <div className="section-heading"><div><p className="eyebrow">心得时间线</p><h2>当时怎么想</h2></div></div>
          {canEdit ? (
            <div className="note-composer">
              <ProfileAvatar profile={profileMap.get(user!.id)} />
              <div>
                <textarea
                  ref={noteTextareaRef}
                  aria-label="写下考试心得"
                  value={editingNote?.content ?? newNote}
                  onChange={(event) => editingNote ? setEditingNote({ ...editingNote, content: event.target.value }) : setNewNote(event.target.value)}
                  placeholder="做得好的、失误原因、下一步行动……"
                  maxLength={4000}
                />
                <div>
                  <small>{(editingNote?.content ?? newNote).length} / 4000</small>
                  {editingNote ? <button type="button" className="button button--ghost" onClick={() => setEditingNote(null)}>取消编辑</button> : null}
                  <button className="button button--primary" type="button" onClick={() => noteMutation.mutate()} disabled={noteMutation.isPending}>
                    <MessageSquarePlus size={16} />{editingNote ? '保存修改' : '添加心得'}
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          {exam.exam_notes.length ? (
            <div className="notes-timeline">
              {rootNotes.map((note) => {
                const author = profileMap.get(note.author_id)
                const mine = note.author_id === user?.id
                const replies = repliesByParent.get(note.id) ?? []
                return (
                  <article key={note.id}>
                    <ProfileAvatar profile={author} />
                    <div>
                      <header>
                        <strong>{author?.display_name ?? '成员'}</strong>
                        <time>{formatDateTime(note.created_at)}{note.updated_at !== note.created_at ? ' · 已编辑' : ''}</time>
                      </header>
                      <p>{note.content}</p>
                      {canEdit ? (
                        <footer>
                          <button
                            type="button"
                            onClick={() => {
                              setReplyingToId((cur) => cur === note.id ? null : note.id)
                              setReplyContent('')
                            }}
                          >
                            <Reply size={13} aria-hidden="true" />
                            {replyingToId === note.id ? '收起回复' : '回复'}
                          </button>
                          {mine ? (
                            <>
                              <button type="button" onClick={() => setEditingNote(note)}>编辑</button>
                              <button type="button" className="note-action--danger" onClick={() => setConfirmAction({ type: 'note', noteId: note.id })}>删除</button>
                            </>
                          ) : null}
                        </footer>
                      ) : null}

                      {replies.length > 0 ? (
                        <div className="note-replies" aria-label="心得回复">
                          {replies.map((reply) => {
                            const replyAuthor = profileMap.get(reply.author_id)
                            const replyMine = reply.author_id === user?.id
                            return (
                              <div className="note-reply" key={reply.id}>
                                <CornerDownRight size={14} className="note-reply__icon" aria-hidden="true" />
                                <ProfileAvatar profile={replyAuthor} size="small" />
                                <div className="note-reply__body">
                                  <header>
                                    <strong>{replyAuthor?.display_name ?? '成员'}</strong>
                                    <time>{formatDateTime(reply.created_at)}{reply.updated_at !== reply.created_at ? ' · 已编辑' : ''}</time>
                                  </header>
                                  <p>{reply.content}</p>
                                  {replyMine && canEdit ? (
                                    <footer>
                                      <button type="button" onClick={() => setEditingNote(reply)}>编辑</button>
                                      <button type="button" className="note-action--danger" onClick={() => setConfirmAction({ type: 'note', noteId: reply.id })}>删除</button>
                                    </footer>
                                  ) : null}
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      ) : null}

                      {replyingToId === note.id && canEdit ? (
                        <div className="note-reply-composer">
                          <textarea
                            aria-label={`回复${author?.display_name ?? '成员'}的心得`}
                            rows={2}
                            maxLength={2000}
                            value={replyContent}
                            onChange={(event) => setReplyContent(event.target.value)}
                            placeholder={`轻声回应${author?.display_name ?? '对方'}的这条心得…`}
                          />
                          <div>
                            <button type="button" className="button button--ghost" onClick={() => setReplyingToId(null)}>取消</button>
                            <button
                              type="button"
                              className="button button--primary"
                              disabled={replyMutation.isPending}
                              onClick={() => replyMutation.mutate({ parentNoteId: note.id, content: replyContent })}
                            >
                              发送回复
                            </button>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  </article>
                )
              })}

              {orphanReplies.length > 0 ? (
                <div className="note-orphan-group">
                  <small>以下回复所对应的原心得已移入回收站：</small>
                  {orphanReplies.map((reply) => {
                    const replyAuthor = profileMap.get(reply.author_id)
                    const replyMine = reply.author_id === user?.id
                    return (
                      <article key={reply.id}>
                        <ProfileAvatar profile={replyAuthor} />
                        <div>
                          <header>
                            <strong>{replyAuthor?.display_name ?? '成员'}</strong>
                            <time>{formatDateTime(reply.created_at)}</time>
                          </header>
                          <p>{reply.content}</p>
                          {replyMine && canEdit ? (
                            <footer>
                              <button type="button" onClick={() => setEditingNote(reply)}>编辑</button>
                              <button type="button" className="note-action--danger" onClick={() => setConfirmAction({ type: 'note', noteId: reply.id })}>删除</button>
                            </footer>
                          ) : null}
                        </div>
                      </article>
                    )
                  })}
                </div>
              ) : null}
            </div>
          ) : <p className="muted-copy">还没有心得。写下此刻的判断，未来回看会更有意义。</p>}
        </section>
      </div>

      <section className="print-review-sheet" aria-hidden="true">
        <header>
          <p>我们的成绩手账 · 单场 A4 复盘卡</p>
          <h1>{exam.title}</h1>
          <small>{formatDate(exam.exam_date)} · {owner?.display_name ?? '成员'} · 总成绩 {formatScore(exam.total_score, exam.total_full_score)}（{comparison.value}）</small>
        </header>
        {exam.stamps?.length ? (
          <div className="print-review-sheet__block">
            <h2>伴侣印章与寄语</h2>
            <ul>
              {exam.stamps.map((stamp) => {
                const meta = EXAM_STAMP_OPTIONS.find((item) => item.type === stamp.stamp_type)
                return <li key={stamp.id}>{meta?.glyph} {meta?.label}（{profileMap.get(stamp.author_id)?.display_name ?? '成员'}）：{stamp.message ?? meta?.caption}</li>
              })}
            </ul>
          </div>
        ) : null}
      </section>

      <AuditDrawer open={auditOpen} onClose={closeAudit} events={exam.audit_events} profileMap={profileMap} returnFocusRef={auditButtonRef} />
      <PaperCorrectionWorkbench
        open={Boolean(workbenchAttachmentId)}
        attachments={exam.attachments}
        initialAttachmentId={workbenchAttachmentId}
        signedUrlsMap={batchUrlsQuery.data}
        onRefreshUrls={() => void batchUrlsQuery.refetch()}
        insightsMap={preferredInsightMap}
        resolutions={mistakeResolutionsQuery.data ?? []}
        canEdit={canEdit}
        onToggleMistake={(attId, fp, nextResolved) => void handleToggleMistake(attId, fp, nextResolved)}
        onQuoteToNote={(snippet, mode) => handleQuoteToNote(snippet, mode)}
        onAnalyzeAttachment={handleAnalyzeAttachmentFromWorkbench}
        analyzingAttachmentId={analyzingAttachmentId}
        togglingFingerprint={togglingFingerprint}
        returnFocusRef={workbenchButtonRef}
        onClose={() => setWorkbenchAttachmentId(null)}
      />
      <ConfirmDialog
        open={Boolean(confirmAction)}
        title={confirmCopy.title}
        description={confirmCopy.description}
        confirmLabel={confirmCopy.confirmLabel}
        busy={confirmBusy}
        onCancel={() => { if (!confirmBusy) setConfirmAction(null) }}
        onConfirm={() => void handleConfirm()}
      />
    </div>
  )
}
