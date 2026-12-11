import {
  ArrowRight,
  BookOpenCheck,
  CalendarDays,
  Dna,
  HeartHandshake,
  Play,
  Plus,
  TrendingUp,
  Trophy,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ErrorState } from '../components/ErrorState'
import { GoalCountdownStrip } from '../components/GoalCountdownStrip'
import { PageHeader } from '../components/PageHeader'
import { PageSkeleton } from '../components/PageSkeleton'
import { SubjectRoiQuadrant } from '../components/SubjectRoiQuadrant'
import { METRIC_LABELS, TrendCharts, type GoalTargetLine } from '../components/TrendCharts'
import { useAuth } from '../contexts/AuthContext'
import { useStudentScope } from '../contexts/StudentScopeContext'
import { useExamData } from '../hooks/useExamData'
import { getGreeting } from '../lib/greeting'
import { deriveComparableExamInsights, type ComparableExamInsight } from '../lib/insights'
import { formatDate, formatScore } from '../lib/format'
import { deriveTrendPoints, SUBJECT_CODES, toTrendRecords, type TrendMetric, type TrendPoint } from '../lib/score'
import type { Exam, Profile } from '../types/domain'

function signed(value: number, suffix: string): string {
  return `${value > 0 ? '+' : ''}${value.toFixed(1)}${suffix}`
}

function toneForDelta(value: number | null | undefined): ComparableExamInsight['tone'] {
  if (value === null || value === undefined) return 'neutral'
  if (value > 0) return 'up'
  if (value < 0) return 'down'
  return 'steady'
}

function RecentExamRow({
  exam,
  profile,
  point,
  active,
  onActiveChange,
}: {
  exam: Exam
  profile: Profile | null
  point?: TrendPoint
  active: boolean
  onActiveChange: (examId: string | undefined) => void
}) {
  const rate = point?.scoreRate
  const delta = point?.scoreRateChange
  return (
    <Link
      to={`/exams/${exam.id}`}
      className="recent-exam-row"
      data-active={active ? 'true' : undefined}
      onMouseEnter={() => onActiveChange(exam.id)}
      onMouseLeave={() => onActiveChange(undefined)}
      onFocus={() => onActiveChange(exam.id)}
      onBlur={() => onActiveChange(undefined)}
    >
      <time dateTime={exam.exam_date}>{formatDate(exam.exam_date)}</time>
      <span className="recent-exam-row__main">
        <strong>{exam.title}</strong>
        <small>{profile?.display_name ?? '成员'} · {exam.kind === 'comprehensive' ? '综合考试' : '单科测验'}</small>
      </span>
      <span className="recent-exam-row__score">
        <strong>{rate === null || rate === undefined ? '—' : `${rate.toFixed(1)}%`}</strong>
        <small className={`change-text change-text--${toneForDelta(delta)}`}>
          {rate === null || rate === undefined
            ? '得分率未录入'
            : delta === null || delta === undefined
              ? '首次可比记录'
              : signed(delta, ' 个点')}
        </small>
      </span>
      <ArrowRight size={17} aria-hidden="true" />
    </Link>
  )
}

export function DashboardPage() {
  const { profile } = useAuth()
  const { studentId, selectedProfile } = useStudentScope()
  const [metric, setMetric] = useState<TrendMetric>('total')
  const [activeExamId, setActiveExamId] = useState<string>()
  const [goalTarget, setGoalTarget] = useState<GoalTargetLine | null>(null)
  const autoSwitchedStudentRef = useRef<string>('')
  const { exams, subjectScores, isLoading, error, refetch } = useExamData(studentId)
  const insights = useMemo(
    () => deriveComparableExamInsights(exams, subjectScores),
    [exams, subjectScores],
  )
  const latest = exams[0]
  const latestInsight = latest ? insights.get(latest.id) : undefined
  const metrics: TrendMetric[] = ['total', ...SUBJECT_CODES]
  const examYears = useMemo(
    () => new Set(exams.map((exam) => exam.academic_year?.trim() || exam.exam_date.slice(0, 4))).size,
    [exams],
  )
  const trendRecords = useMemo(
    () => toTrendRecords(exams, subjectScores),
    [exams, subjectScores],
  )
  const metricPoints = useMemo(() => {
    const points = deriveTrendPoints(trendRecords, metric)
    return new Map(points.map((point) => [point.examId, point]))
  }, [metric, trendRecords])
  const latestComprehensivePoint = useMemo(() => {
    if (!latest || latest.kind !== 'comprehensive') return undefined
    return deriveTrendPoints(trendRecords, 'total').find((point) => point.examId === latest.id)
  }, [latest, trendRecords])
  const recentMetricExams = useMemo(
    () => exams.filter((exam) => {
      const point = metricPoints.get(exam.id)
      return point && (point.score !== null || point.rank !== null)
    }).slice(0, 5),
    [exams, metricPoints],
  )

  useEffect(() => {
    setActiveExamId(undefined)
  }, [metric, studentId])

  useEffect(() => {
    if (isLoading || exams.length === 0) return
    if (autoSwitchedStudentRef.current === studentId) return
    autoSwitchedStudentRef.current = studentId
    if (metric !== 'total' || exams.some((exam) => exam.kind === 'comprehensive')) return
    const firstSubject = exams.find((exam) => exam.primary_subject)?.primary_subject
    if (firstSubject) setMetric(firstSubject)
  }, [exams, isLoading, metric, studentId])

  if (isLoading) return <PageSkeleton variant="dashboard" label="正在整理成长总览…" />
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />

  const scoreDelta = latest?.kind === 'comprehensive'
    ? (latestInsight?.scoreRateDelta ?? latestComprehensivePoint?.scoreRateChange)
    : latestInsight?.scoreRateDelta
  const rankPercentileDelta = latest?.kind === 'comprehensive'
    ? (latestInsight?.rankPercentileDelta ?? latestComprehensivePoint?.rankPercentileChange)
    : latestInsight?.rankPercentileDelta
  const rankDelta = latest?.kind === 'comprehensive'
    ? (latestInsight?.rankChange ?? latestComprehensivePoint?.rankChange)
    : latestInsight?.rankChange
  const rankChangeText = !latest || latest.rank_value === null
    ? '—'
    : rankPercentileDelta !== null && rankPercentileDelta !== undefined
    ? signed(rankPercentileDelta, ' 个百分点')
    : rankDelta === null || rankDelta === undefined
      ? (latestInsight?.comparisonLabel ?? '首次可比记录')
      : rankDelta === 0
        ? '持平'
        : rankDelta > 0 ? `提升 ${rankDelta} 名` : `下降 ${Math.abs(rankDelta)} 名`

  const scoreTone = toneForDelta(scoreDelta)
  const rankTone = toneForDelta(rankPercentileDelta ?? rankDelta)

  const latestMetricPoint = recentMetricExams[0] ? metricPoints.get(recentMetricExams[0].id) : undefined
  const isViewingPartner = Boolean(selectedProfile && profile && selectedProfile.id !== profile.id)
  const greetingName = profile?.display_name ?? selectedProfile?.display_name ?? '你'

  return (
    <div className="page dashboard-page">
      <PageHeader
        eyebrow="成长总览"
        title={`${getGreeting()}，${greetingName}`}
        description={isViewingPartner
          ? `正在并肩查看 ${selectedProfile!.display_name} 的成长手账 · 不急着定义好坏，只诚实记录变化。`
          : '每一次考试都是一页，不急着定义好坏，只诚实记录变化。'}
        actions={<Link className="button button--primary" to="/exams/new"><Plus size={17} />添加考试</Link>}
      />
      <section className="insight-strip" aria-label="最近成绩摘要">
        <div className="insight-strip__primary">
          <span>最近成绩</span>
          <strong>{latest ? formatScore(latest.total_score, latest.total_full_score) : '—'}</strong>
          <small>{latest ? `${latest.title} · ${formatDate(latest.exam_date)}` : '等待第一次记录'}</small>
        </div>
        <div className={`insight-strip__item change-text change-text--${scoreTone}`}>
          <TrendingUp aria-hidden="true" />
          <span>得分率变化</span>
          <strong>{scoreDelta === null || scoreDelta === undefined ? (latestInsight?.comparisonLabel ?? '—') : signed(scoreDelta, ' 个百分点')}</strong>
          <small>{latestInsight?.scoreRate === null || latestInsight?.scoreRate === undefined ? '当前得分率未录入' : `当前 ${latestInsight.scoreRate.toFixed(1)}%`}</small>
        </div>
        <div className={`insight-strip__item change-text change-text--${rankTone}`}>
          <Trophy aria-hidden="true" />
          <span>排名变化</span>
          <strong>{rankChangeText}</strong>
          <small>{latest?.rank_value === null || latest?.rank_value === undefined ? '排名未录入' : `当前第 ${latest.rank_value} 名`}</small>
        </div>
        <div className="insight-strip__item">
          <BookOpenCheck aria-hidden="true" />
          <span>累计记录</span>
          <strong>{exams.length} 场</strong>
          <small>跨越 {examYears} 个学年</small>
        </div>
      </section>

      <GoalCountdownStrip
        studentId={studentId || profile?.id || ''}
        studentName={selectedProfile?.display_name ?? profile?.display_name ?? '成员'}
        metric={metric}
        latestScore={latestMetricPoint?.score}
        latestScoreRate={latestMetricPoint?.scoreRate}
        onGoalTargetChange={setGoalTarget}
      />

      <section className="dashboard-workspace" aria-labelledby="trend-heading">
        <div className="dashboard-workspace__chart">
          <div className="section-heading">
            <div>
              <p className="eyebrow">成绩轨迹</p>
              <h2 id="trend-heading">{selectedProfile?.display_name ?? '成员'}的{METRIC_LABELS[metric]}曲线</h2>
            </div>
            <div className="section-heading__actions">
              <Link
                to={`/replay?metric=${metric}`}
                className="trend-replay-btn"
                title="动态回放总成绩曲线与成长轨迹"
              >
                <Play size={13} className="trend-replay-btn__icon" fill="currentColor" aria-hidden="true" />
                <span>动态回放</span>
              </Link>
              <Link
                to="/insights"
                className="trend-datapoints-btn"
                title="查看跨考试错题基因图谱、考前避坑清单与 AI 阶段成长来信"
              >
                <Dna size={14} aria-hidden="true" />
                <span>错题复盘</span>
              </Link>
              <Link
                to="/insights?tab=companion"
                className="trend-datapoints-btn"
                title="查看双人同频进步曲线与强弱科互补雷达"
              >
                <HeartHandshake size={14} aria-hidden="true" />
                <span>双人同频</span>
              </Link>
              <button
                type="button"
                className="trend-datapoints-btn"
                onClick={() => {
                  const el = document.getElementById('recent-heading')
                  if (el) {
                    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
                    el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' })
                  }
                }}
                title="查看数据点与时间轴明细（也可直接点击图表数据点）"
              >
                <CalendarDays size={14} aria-hidden="true" />
                <span>查看数据点</span>
              </button>
            </div>
          </div>
          <div className="metric-tabs" role="tablist" aria-label="趋势科目">
            {metrics.map((item) => (
              <button key={item} role="tab" aria-selected={metric === item} type="button" onClick={() => setMetric(item)}>
                {METRIC_LABELS[item]}
              </button>
            ))}
          </div>
          <TrendCharts
            exams={exams}
            subjectScores={subjectScores}
            metric={metric}
            accentKey={selectedProfile?.color_key === 'peach' ? 'peach' : 'sage'}
            activeExamId={activeExamId}
            onActiveExamChange={setActiveExamId}
            goalTarget={goalTarget}
            variant="workspace"
          />
        </div>

        <aside className="dashboard-workspace__recent" aria-labelledby="recent-heading">
          <div className="section-heading">
            <div><p className="eyebrow">时间轴</p><h2 id="recent-heading">最近{METRIC_LABELS[metric]}记录</h2></div>
            <Link to="/exams">查看全部<ArrowRight size={16} /></Link>
          </div>
          {recentMetricExams.length ? (
            <div className="recent-exam-list">
              {recentMetricExams.map((exam) => (
                <RecentExamRow
                  key={exam.id}
                  exam={exam}
                  profile={selectedProfile}
                  point={metricPoints.get(exam.id)}
                  active={activeExamId === exam.id}
                  onActiveChange={setActiveExamId}
                />
              ))}
            </div>
          ) : (
            <div className="empty-inline">
              <BookOpenCheck size={26} />
              <div>
                <strong>{exams.length ? `还没有${METRIC_LABELS[metric]}记录` : '还没有考试记录'}</strong>
                <p>{exams.length ? '选择其他科目，或添加一条新记录。' : '添加第一场考试，成长轨迹会从这里开始。'}</p>
              </div>
              <Link className="button button--secondary" to="/exams/new">现在添加</Link>
            </div>
          )}
        </aside>
      </section>

      <SubjectRoiQuadrant
        exams={exams}
        subjectScores={subjectScores}
        activeMetric={metric}
        onSelectSubject={(subject) => setMetric(subject)}
      />
    </div>
  )
}
