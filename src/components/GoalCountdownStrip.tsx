import { QueryClientContext, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarClock, Flag, LoaderCircle, Pin, Plus, Target, Trash2, X } from 'lucide-react'
import { useContext, useEffect, useId, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import {
  deleteExamCountdown,
  deleteSpaceGoal,
  listExamCountdowns,
  listSpaceGoals,
  saveExamCountdown,
  upsertSpaceGoal,
} from '../lib/api'
import { formatDate } from '../lib/format'
import type { TrendMetric } from '../lib/score'
import type { ExamCountdown, SpaceGoal } from '../types/domain'
import { METRIC_LABELS, type GoalTargetLine } from './TrendCharts'

function daysUntil(targetDate: string, now = new Date()): number {
  const todayStr = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
  const diffMs = Date.parse(`${targetDate}T00:00:00Z`) - Date.parse(`${todayStr}T00:00:00Z`)
  return Math.round(diffMs / 86_400_000)
}

function GoalModal({
  open,
  metricLabel,
  existing,
  busy,
  onSave,
  onDelete,
  onClose,
}: {
  open: boolean
  metricLabel: string
  existing?: SpaceGoal
  busy: boolean
  onSave: (values: { score: number | null; scoreRate: number | null; rank: number | null; note: string | null }) => void
  onDelete?: () => void
  onClose: () => void
}) {
  const titleId = useId()
  const [scoreText, setScoreText] = useState(existing?.target_score?.toString() ?? '')
  const [rateText, setRateText] = useState(existing?.target_score_rate?.toString() ?? '')
  const [rankText, setRankText] = useState(existing?.target_rank?.toString() ?? '')
  const [note, setNote] = useState(existing?.note ?? '')

  useEffect(() => {
    if (!open) return
    setScoreText(existing?.target_score?.toString() ?? '')
    setRateText(existing?.target_score_rate?.toString() ?? '')
    setRankText(existing?.target_rank?.toString() ?? '')
    setNote(existing?.note ?? '')
  }, [existing, open])

  if (!open) return null

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    const score = scoreText.trim() ? Number(scoreText.trim()) : null
    const scoreRate = rateText.trim() ? Number(rateText.trim()) : null
    const rank = rankText.trim() ? Number(rankText.trim()) : null
    onSave({
      score: score !== null && Number.isFinite(score) && score > 0 ? score : null,
      scoreRate: scoreRate !== null && Number.isFinite(scoreRate) && scoreRate > 0 && scoreRate <= 100 ? scoreRate : null,
      rank: rank !== null && Number.isInteger(rank) && rank >= 1 ? rank : null,
      note: note.trim() || null,
    })
  }

  const node = (
    <div className="confirm-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <form className="confirm-dialog goal-modal" role="dialog" aria-modal="true" aria-labelledby={titleId} onSubmit={handleSubmit}>
        <div className="confirm-dialog__head">
          <span className="confirm-dialog__icon confirm-dialog__icon--primary" aria-hidden="true"><Target size={20} /></span>
          <div>
            <h2 id={titleId}>设定{metricLabel}共同目标线</h2>
            <p>设好后趋势图上会画出一道温暖的手绘虚线参照，至少填写其中一项。</p>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="关闭目标弹窗"><X size={18} /></button>
        </div>

        <div className="goal-modal__fields">
          <label className="field">
            <span>目标原始分</span>
            <input inputMode="decimal" value={scoreText} onChange={(e) => setScoreText(e.target.value)} placeholder="如 640" />
          </label>
          <label className="field">
            <span>目标得分率 (%)</span>
            <input inputMode="decimal" value={rateText} onChange={(e) => setRateText(e.target.value)} placeholder="如 85" />
          </label>
          <label className="field">
            <span>目标年级排名</span>
            <input inputMode="numeric" value={rankText} onChange={(e) => setRankText(e.target.value)} placeholder="如 30" />
          </label>
          <label className="field field--span-2">
            <span>目标备注（可选）</span>
            <input maxLength={120} value={note} onChange={(e) => setNote(e.target.value)} placeholder="例如：高二下期末稳进年级前 30" />
          </label>
        </div>

        <div className="confirm-dialog__actions">
          {existing && onDelete ? (
            <button type="button" className="button button--ghost" disabled={busy} onClick={onDelete}>
              <Trash2 size={15} />清除目标
            </button>
          ) : null}
          <button type="button" className="button button--secondary" disabled={busy} onClick={onClose}>取消</button>
          <button type="submit" className="button button--primary" disabled={busy}>
            {busy ? <LoaderCircle className="spin" size={15} /> : null}
            保存目标线
          </button>
        </div>
      </form>
    </div>
  )
  return typeof document !== 'undefined' ? createPortal(node, document.body) : node
}

function CountdownModal({
  open,
  countdowns,
  busy,
  onSave,
  onDelete,
  onClose,
}: {
  open: boolean
  countdowns: readonly ExamCountdown[]
  busy: boolean
  onSave: (values: { title: string; target_date: string; note: string; is_pinned: boolean }) => void
  onDelete: (id: string) => void
  onClose: () => void
}) {
  const titleId = useId()
  const [title, setTitle] = useState('')
  const [targetDate, setTargetDate] = useState('')
  const [note, setNote] = useState('')
  const [isPinned, setIsPinned] = useState(true)

  if (!open) return null

  function handleAdd(event: React.FormEvent) {
    event.preventDefault()
    if (!title.trim() || !targetDate) return
    onSave({ title: title.trim(), target_date: targetDate, note: note.trim(), is_pinned: isPinned })
    setTitle('')
    setTargetDate('')
    setNote('')
  }

  const node = (
    <div className="confirm-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <div className="confirm-dialog goal-modal" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="confirm-dialog__head">
          <span className="confirm-dialog__icon confirm-dialog__icon--primary" aria-hidden="true"><CalendarClock size={20} /></span>
          <div>
            <h2 id={titleId}>管理重要考试倒计时</h2>
            <p>双方共享的大考里程碑，置顶项会优先展示在总览顶部。</p>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="关闭倒计时管理"><X size={18} /></button>
        </div>

        {countdowns.length > 0 ? (
          <ul className="countdown-manage-list">
            {countdowns.map((item) => {
              const days = daysUntil(item.target_date)
              return (
                <li key={item.id}>
                  <div>
                    <strong>{item.is_pinned ? <Pin size={13} aria-hidden="true" /> : null}{item.title}</strong>
                    <small>{formatDate(item.target_date)} · {days >= 0 ? `还有 ${days} 天` : `已过去 ${Math.abs(days)} 天`}{item.note ? ` · ${item.note}` : ''}</small>
                  </div>
                  <button
                    type="button"
                    className="icon-button icon-button--danger"
                    disabled={busy}
                    onClick={() => onDelete(item.id)}
                    aria-label={`删除倒计时 ${item.title}`}
                  >
                    <Trash2 size={15} />
                  </button>
                </li>
              )
            })}
          </ul>
        ) : null}

        <form className="goal-modal__fields" onSubmit={handleAdd}>
          <label className="field">
            <span>考试名称 *</span>
            <input required maxLength={60} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="如：高二下期末统考" />
          </label>
          <label className="field">
            <span>目标日期 *</span>
            <input required type="date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} />
          </label>
          <label className="field field--span-2">
            <span>寄语 / 备忘（可选）</span>
            <input maxLength={160} value={note} onChange={(e) => setNote(e.target.value)} placeholder="一起稳住基础分！" />
          </label>
          <label className="letter-privacy-toggle field--span-2">
            <input type="checkbox" checked={isPinned} onChange={(e) => setIsPinned(e.target.checked)} />
            <span>置顶到总览首条展示</span>
          </label>
          <div className="confirm-dialog__actions field--span-2">
            <button type="button" className="button button--secondary" onClick={onClose}>完成</button>
            <button type="submit" className="button button--primary" disabled={busy || !title.trim() || !targetDate}>
              <Plus size={15} />添加倒计时
            </button>
          </div>
        </form>
      </div>
    </div>
  )
  return typeof document !== 'undefined' ? createPortal(node, document.body) : node
}

function GoalCountdownStripInner({
  spaceId,
  userId,
  studentId,
  studentName,
  metric,
  latestScore,
  latestScoreRate,
  onGoalTargetChange,
}: {
  spaceId: string
  userId: string
  studentId: string
  studentName: string
  metric: TrendMetric
  latestScore?: number | null
  latestScoreRate?: number | null
  onGoalTargetChange: (target: GoalTargetLine | null) => void
}) {
  const queryClient = useQueryClient()
  const { showToast } = useToast()
  const [goalModalOpen, setGoalModalOpen] = useState(false)
  const [countdownModalOpen, setCountdownModalOpen] = useState(false)

  const goalsQuery = useQuery({
    queryKey: ['space-goals', spaceId],
    queryFn: () => listSpaceGoals(spaceId),
    staleTime: 60 * 1000,
  })
  const countdownsQuery = useQuery({
    queryKey: ['exam-countdowns', spaceId],
    queryFn: () => listExamCountdowns(spaceId),
    staleTime: 60 * 1000,
  })

  const currentGoal = useMemo(
    () => (goalsQuery.data ?? []).find((g) => g.student_id === studentId && g.metric === metric),
    [goalsQuery.data, metric, studentId],
  )

  useEffect(() => {
    if (!currentGoal) {
      onGoalTargetChange(null)
      return
    }
    onGoalTargetChange({
      score: currentGoal.target_score,
      scoreRate: currentGoal.target_score_rate,
      rank: currentGoal.target_rank,
      label: currentGoal.note ?? `${METRIC_LABELS[metric]}目标`,
    })
  }, [currentGoal, metric, onGoalTargetChange])

  const countdowns = countdownsQuery.data ?? []
  const primaryCountdown = useMemo(() => {
    const upcoming = countdowns.filter((c) => daysUntil(c.target_date) >= 0)
    return upcoming.find((c) => c.is_pinned) ?? upcoming[0] ?? countdowns[0] ?? null
  }, [countdowns])

  const saveGoalMutation = useMutation({
    mutationFn: async (values: { score: number | null; scoreRate: number | null; rank: number | null; note: string | null }) => {
      if (values.score === null && values.scoreRate === null && values.rank === null) {
        throw new Error('请至少填写目标分、目标得分率或目标排名中的一项。')
      }
      return upsertSpaceGoal({
        space_id: spaceId,
        student_id: studentId,
        metric,
        target_score: values.score,
        target_score_rate: values.scoreRate,
        target_rank: values.rank,
        note: values.note,
        updated_by: userId,
      })
    },
    onSuccess: async () => {
      setGoalModalOpen(false)
      await queryClient.invalidateQueries({ queryKey: ['space-goals', spaceId] })
      showToast(`${studentName}的${METRIC_LABELS[metric]}目标线已保存`, 'success')
    },
    onError: (err) => showToast(err instanceof Error ? err.message : '保存目标失败', 'error'),
  })

  const deleteGoalMutation = useMutation({
    mutationFn: (id: string) => deleteSpaceGoal(id),
    onSuccess: async () => {
      setGoalModalOpen(false)
      await queryClient.invalidateQueries({ queryKey: ['space-goals', spaceId] })
      showToast('已清除该科目目标线', 'success')
    },
    onError: (err) => showToast(err instanceof Error ? err.message : '删除目标失败', 'error'),
  })

  const saveCountdownMutation = useMutation({
    mutationFn: (values: { title: string; target_date: string; note: string; is_pinned: boolean }) =>
      saveExamCountdown({ ...values, space_id: spaceId, actor_id: userId }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['exam-countdowns', spaceId] })
      showToast('倒计时已添加', 'success')
    },
    onError: (err) => showToast(err instanceof Error ? err.message : '添加倒计时失败', 'error'),
  })

  const deleteCountdownMutation = useMutation({
    mutationFn: (id: string) => deleteExamCountdown(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['exam-countdowns', spaceId] })
      showToast('倒计时已删除', 'success')
    },
    onError: (err) => showToast(err instanceof Error ? err.message : '删除倒计时失败', 'error'),
  })

  const goalProgressText = (() => {
    if (!currentGoal) return null
    if (currentGoal.target_score !== null && latestScore !== null && latestScore !== undefined) {
      const diff = currentGoal.target_score - latestScore
      return diff <= 0
        ? `目标 ${currentGoal.target_score} 分（最近已达成 +${Math.abs(diff).toFixed(1)}）`
        : `目标 ${currentGoal.target_score} 分（距目标 ${diff.toFixed(1)} 分）`
    }
    if (currentGoal.target_score_rate !== null && latestScoreRate !== null && latestScoreRate !== undefined) {
      const diff = currentGoal.target_score_rate - latestScoreRate
      return diff <= 0
        ? `目标 ${currentGoal.target_score_rate}%（最近已达成）`
        : `目标 ${currentGoal.target_score_rate}%（还差 ${diff.toFixed(1)} 个点）`
    }
    if (currentGoal.target_rank !== null) return `目标前 ${currentGoal.target_rank} 名`
    if (currentGoal.target_score !== null) return `目标 ${currentGoal.target_score} 分`
    return `目标 ${currentGoal.target_score_rate}%`
  })()

  const countdownDays = primaryCountdown ? daysUntil(primaryCountdown.target_date) : null

  return (
    <section className="goal-strip" aria-label="目标与大考倒计时">
      <div className="goal-strip__cell">
        <CalendarClock size={16} className="goal-strip__icon" aria-hidden="true" />
        <div className="goal-strip__text">
          {primaryCountdown ? (
            <>
              <strong>
                {primaryCountdown.title}
                <em className="goal-strip__days">
                  {countdownDays === 0 ? '就在今天' : countdownDays! > 0 ? `还有 ${countdownDays} 天` : `已过 ${Math.abs(countdownDays!)} 天`}
                </em>
              </strong>
              <small>{formatDate(primaryCountdown.target_date)}{primaryCountdown.note ? ` · ${primaryCountdown.note}` : ''}</small>
            </>
          ) : (
            <>
              <strong>还没有设定大考倒计时</strong>
              <small>定下一个共同关注的重要节点，让复习更有节奏。</small>
            </>
          )}
        </div>
        <button type="button" className="button button--ghost goal-strip__btn" onClick={() => setCountdownModalOpen(true)}>
          {primaryCountdown ? '管理' : '设倒计时'}
        </button>
      </div>

      <div className="goal-strip__cell">
        <Flag size={16} className="goal-strip__icon" aria-hidden="true" />
        <div className="goal-strip__text">
          {currentGoal ? (
            <>
              <strong>{METRIC_LABELS[metric]}目标线 · {goalProgressText}</strong>
              <small>{currentGoal.note || '曲线中已叠加目标虚线作为参考'}</small>
            </>
          ) : (
            <>
              <strong>为{studentName}设置{METRIC_LABELS[metric]}目标线</strong>
              <small>设置后将在上方趋势图中叠画目标虚线。</small>
            </>
          )}
        </div>
        <button type="button" className="button button--ghost goal-strip__btn" onClick={() => setGoalModalOpen(true)}>
          {currentGoal ? '调整' : '设目标线'}
        </button>
      </div>

      <GoalModal
        open={goalModalOpen}
        metricLabel={METRIC_LABELS[metric]}
        existing={currentGoal}
        busy={saveGoalMutation.isPending || deleteGoalMutation.isPending}
        onSave={(vals) => saveGoalMutation.mutate(vals)}
        onDelete={currentGoal ? () => deleteGoalMutation.mutate(currentGoal.id) : undefined}
        onClose={() => setGoalModalOpen(false)}
      />

      <CountdownModal
        open={countdownModalOpen}
        countdowns={countdowns}
        busy={saveCountdownMutation.isPending || deleteCountdownMutation.isPending}
        onSave={(vals) => saveCountdownMutation.mutate(vals)}
        onDelete={(id) => deleteCountdownMutation.mutate(id)}
        onClose={() => setCountdownModalOpen(false)}
      />
    </section>
  )
}

export function GoalCountdownStrip(props: {
  studentId: string
  studentName: string
  metric: TrendMetric
  latestScore?: number | null
  latestScoreRate?: number | null
  onGoalTargetChange: (target: GoalTargetLine | null) => void
}) {
  const queryClient = useContext(QueryClientContext)
  const { user, membership } = useAuth()
  if (!queryClient || !user?.id || !membership?.space_id) return null
  return (
    <GoalCountdownStripInner
      spaceId={membership.space_id}
      userId={user.id}
      {...props}
    />
  )
}
