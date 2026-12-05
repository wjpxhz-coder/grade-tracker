import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { MessageSquareText, RotateCcw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { ErrorState } from '../components/ErrorState'
import { PageHeader } from '../components/PageHeader'
import { PageSkeleton } from '../components/PageSkeleton'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import {
  listDeletedAttachments,
  listDeletedNotes,
  listExams,
  permanentlyDeleteAttachment,
  permanentlyDeleteExam,
  permanentlyDeleteNote,
  restoreAttachment,
  restoreExam,
  restoreNote,
} from '../lib/api'
import { daysUntilPurge, formatDate, formatDateTime } from '../lib/format'
import type { Exam } from '../types/domain'

type PermanentDeleteTarget =
  | { type: 'exam'; id: string; label: string }
  | { type: 'attachment'; id: string; label: string }
  | { type: 'note'; id: string; label: string }

export function TrashPage() {
  const { profiles, user } = useAuth()
  const { showToast } = useToast()
  const queryClient = useQueryClient()
  const [pendingKey, setPendingKey] = useState<string | null>(null)
  const [purgeTarget, setPurgeTarget] = useState<PermanentDeleteTarget | null>(null)
  const [purging, setPurging] = useState(false)

  const query = useQuery({ queryKey: ['exams', 'trash'], queryFn: () => listExams({ deleted: true }) })
  const allExamsQuery = useQuery({ queryKey: ['exams', 'trash-context'], queryFn: () => listExams() })
  const attachmentsQuery = useQuery({ queryKey: ['attachments', 'trash'], queryFn: listDeletedAttachments })
  const notesQuery = useQuery({ queryKey: ['notes', 'trash'], queryFn: listDeletedNotes })

  async function invalidateTrashAndExams() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['exams'] }),
      queryClient.invalidateQueries({ queryKey: ['exam'] }),
      queryClient.invalidateQueries({ queryKey: ['subject-scores'] }),
      queryClient.invalidateQueries({ queryKey: ['attachments', 'trash'] }),
      queryClient.invalidateQueries({ queryKey: ['notes', 'trash'] }),
      queryClient.invalidateQueries({ queryKey: ['storage-usage'] }),
    ])
  }

  const restore = useMutation({
    mutationFn: (exam: Exam) => restoreExam(exam),
    onSuccess: async () => {
      await invalidateTrashAndExams()
      showToast('考试记录已恢复', 'success')
    },
    onError: (error) => showToast(error.message, 'error'),
  })

  const profileMap = new Map(profiles.map((profile) => [profile.id, profile]))
  const examMap = new Map([...(query.data ?? []), ...(allExamsQuery.data ?? [])].map((exam) => [exam.id, exam]))

  if (query.isLoading || attachmentsQuery.isLoading || notesQuery.isLoading) {
    return <PageSkeleton variant="trash" label="正在查看回收站…" />
  }
  if (query.error || attachmentsQuery.error || notesQuery.error) {
    return (
      <ErrorState
        error={query.error ?? attachmentsQuery.error ?? notesQuery.error}
        onRetry={() => { void query.refetch(); void attachmentsQuery.refetch(); void notesQuery.refetch() }}
      />
    )
  }

  async function handleRestoreAttachment(id: string) {
    setPendingKey(`attachment:${id}`)
    try {
      await restoreAttachment(id)
      await invalidateTrashAndExams()
      showToast('图片已恢复', 'success')
    } catch (error) {
      showToast(error instanceof Error ? error.message : '恢复图片失败', 'error')
    } finally {
      setPendingKey(null)
    }
  }

  async function handleRestoreNote(id: string) {
    setPendingKey(`note:${id}`)
    try {
      await restoreNote(id)
      await invalidateTrashAndExams()
      showToast('心得已恢复', 'success')
    } catch (error) {
      showToast(error instanceof Error ? error.message : '恢复心得失败', 'error')
    } finally {
      setPendingKey(null)
    }
  }

  async function handlePermanentDelete() {
    if (!purgeTarget) return
    setPurging(true)
    try {
      if (purgeTarget.type === 'exam') {
        await permanentlyDeleteExam(purgeTarget.id)
      } else if (purgeTarget.type === 'attachment') {
        await permanentlyDeleteAttachment(purgeTarget.id)
      } else {
        await permanentlyDeleteNote(purgeTarget.id)
      }
      await invalidateTrashAndExams()
      showToast('已彻底清除并释放空间', 'success')
      setPurgeTarget(null)
    } catch (error) {
      showToast(error instanceof Error ? error.message : '彻底清除失败', 'error')
    } finally {
      setPurging(false)
    }
  }

  return (
    <div className="page">
      <PageHeader eyebrow="安全恢复" title="回收站" description="删除的考试、图片和心得保留 30 天，之后自动永久清除；也可以在此提前彻底删除以释放空间。" />

      {query.data?.length ? (
        <>
          <h2 className="trash-heading">已删除考试</h2>
          <div className="trash-list">
            {query.data.map((exam) => (
              <article className="trash-card" key={exam.id}>
                <span className="trash-card__icon" aria-hidden="true"><Trash2 /></span>
                <div>
                  <h3>{exam.title}</h3>
                  <p>{profileMap.get(exam.student_id)?.display_name ?? '成员'} · {formatDate(exam.exam_date)}</p>
                  <small>删除于 {formatDateTime(exam.deleted_at!)} · 还可保留约 {daysUntilPurge(exam.deleted_at!)} 天</small>
                </div>
                <div className="trash-card__actions">
                  <button
                    className="button button--secondary"
                    type="button"
                    disabled={restore.isPending || purging}
                    onClick={() => restore.mutate(exam)}
                  >
                    <RotateCcw size={16} />恢复
                  </button>
                  <button
                    className="button button--ghost trash-card__purge"
                    type="button"
                    disabled={restore.isPending || purging}
                    onClick={() => setPurgeTarget({ type: 'exam', id: exam.id, label: exam.title })}
                  >
                    <Trash2 size={15} />彻底删除
                  </button>
                </div>
              </article>
            ))}
          </div>
        </>
      ) : null}

      {attachmentsQuery.data?.length ? (
        <>
          <h2 className="trash-heading">单独删除的图片</h2>
          <div className="trash-list">
            {attachmentsQuery.data.map((attachment) => {
              const exam = examMap.get(attachment.exam_id)
              const parentDeleted = Boolean(exam?.deleted_at)
              const busy = pendingKey === `attachment:${attachment.id}` || purging
              return (
                <article className="trash-card" key={attachment.id}>
                  <span className="trash-card__icon" aria-hidden="true"><Trash2 /></span>
                  <div>
                    <h3>{attachment.original_name}</h3>
                    <p>来自：{exam?.title ?? '考试记录'}</p>
                    <small>删除于 {formatDateTime(attachment.deleted_at!)} · 还可保留约 {daysUntilPurge(attachment.deleted_at!)} 天</small>
                  </div>
                  <div className="trash-card__actions">
                    {parentDeleted ? (
                      <span className="trash-card__reason">请先恢复考试</span>
                    ) : (
                      <button
                        className="button button--secondary"
                        type="button"
                        disabled={busy}
                        onClick={() => void handleRestoreAttachment(attachment.id)}
                      >
                        <RotateCcw size={16} />恢复图片
                      </button>
                    )}
                    <button
                      className="button button--ghost trash-card__purge"
                      type="button"
                      disabled={busy}
                      onClick={() => setPurgeTarget({ type: 'attachment', id: attachment.id, label: attachment.original_name })}
                    >
                      <Trash2 size={15} />彻底删除
                    </button>
                  </div>
                </article>
              )
            })}
          </div>
        </>
      ) : null}

      {notesQuery.data?.length ? (
        <>
          <h2 className="trash-heading">已删除心得</h2>
          <div className="trash-list">
            {notesQuery.data.map((note) => {
              const exam = examMap.get(note.exam_id)
              const canRestore = note.author_id === user?.id && !exam?.deleted_at
              const busy = pendingKey === `note:${note.id}` || purging
              return (
                <article className="trash-card" key={note.id}>
                  <span className="trash-card__icon" aria-hidden="true"><MessageSquareText /></span>
                  <div>
                    <h3>{note.content.slice(0, 60)}{note.content.length > 60 ? '…' : ''}</h3>
                    <p>{profileMap.get(note.author_id)?.display_name ?? '成员'} · 来自：{exam?.title ?? '考试记录'}</p>
                    <small>删除于 {formatDateTime(note.deleted_at!)} · 还可保留约 {daysUntilPurge(note.deleted_at!)} 天</small>
                  </div>
                  <div className="trash-card__actions">
                    {canRestore ? (
                      <button
                        className="button button--secondary"
                        type="button"
                        disabled={busy}
                        onClick={() => void handleRestoreNote(note.id)}
                      >
                        <RotateCcw size={16} />恢复心得
                      </button>
                    ) : (
                      <span className="trash-card__reason">{exam?.deleted_at ? '请先恢复考试' : '仅作者可恢复'}</span>
                    )}
                    {note.author_id === user?.id ? (
                      <button
                        className="button button--ghost trash-card__purge"
                        type="button"
                        disabled={busy}
                        onClick={() => setPurgeTarget({ type: 'note', id: note.id, label: note.content.slice(0, 24) })}
                      >
                        <Trash2 size={15} />彻底删除
                      </button>
                    ) : null}
                  </div>
                </article>
              )
            })}
          </div>
        </>
      ) : null}

      {!query.data?.length && !attachmentsQuery.data?.length && !notesQuery.data?.length ? (
        <section className="empty-state">
          <Trash2 size={34} />
          <h2>回收站是空的</h2>
          <p>误删的考试、图片和心得会在这里等待 30 天。</p>
          <Link className="button button--secondary" to="/settings">返回数据与恢复</Link>
        </section>
      ) : null}

      <ConfirmDialog
        open={Boolean(purgeTarget)}
        title="彻底删除且不可恢复？"
        description={`「${purgeTarget?.label ?? ''}」及其关联图片将被立即永久清除，无法再次找回。`}
        confirmLabel="确认彻底删除"
        busy={purging}
        onCancel={() => { if (!purging) setPurgeTarget(null) }}
        onConfirm={() => void handlePermanentDelete()}
      />
    </div>
  )
}
