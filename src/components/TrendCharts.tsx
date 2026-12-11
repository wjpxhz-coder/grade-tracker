import type { EChartsOption } from 'echarts'
import { LineChart } from 'echarts/charts'
import { AriaComponent, DataZoomComponent, GridComponent, LegendComponent, MarkLineComponent, TooltipComponent } from 'echarts/components'
import * as echarts from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import ReactEChartsCoreImport from 'echarts-for-react/lib/core'
import { RotateCcw } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTheme } from '../contexts/ThemeContext'
import { computeRankAxisBounds, computeScoreAxisBounds } from '../lib/chartAxis'
import { unwrapDefaultExport } from '../lib/module'
import {
  defaultScoreDisplayMode,
  deriveTrendPoints,
  toTrendRecords,
  type ScoreDisplayMode,
  type TrendMetric,
} from '../lib/score'
import type { Exam, SubjectScore } from '../types/domain'

echarts.use([LineChart, GridComponent, TooltipComponent, LegendComponent, DataZoomComponent, MarkLineComponent, AriaComponent, CanvasRenderer])

const ReactEChartsCore = unwrapDefaultExport<typeof ReactEChartsCoreImport>(ReactEChartsCoreImport)

export const METRIC_LABELS: Record<TrendMetric, string> = {
  total: '总成绩', chinese: '语文', math: '数学', english: '英语', biology: '生物', chemistry: '化学', physics: '物理',
}

function withAlpha(color: string, alpha: number): string {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim())
  if (!match) return color
  const hex = match[1].length === 3
    ? match[1].split('').map((ch) => ch + ch).join('')
    : match[1]
  const r = Number.parseInt(hex.slice(0, 2), 16)
  const g = Number.parseInt(hex.slice(2, 4), 16)
  const b = Number.parseInt(hex.slice(4, 6), 16)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => (
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(query).matches
      : false
  ))

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const media = window.matchMedia(query)
    const update = () => setMatches(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [query])

  return matches
}

export interface GoalTargetLine {
  score?: number | null
  scoreRate?: number | null
  rank?: number | null
  label?: string
}

export interface TrendChartsProps {
  exams: Exam[]
  subjectScores: SubjectScore[]
  metric: TrendMetric
  accent?: string
  accentKey?: 'sage' | 'peach'
  activeExamId?: string
  onActiveExamChange?: (examId: string | undefined) => void
  goalTarget?: GoalTargetLine | null
  variant?: 'workspace' | 'compact'
}

export function TrendCharts({
  exams,
  subjectScores,
  metric,
  accent = '#3f6e5a',
  accentKey,
  activeExamId,
  onActiveExamChange,
  goalTarget,
  variant = 'workspace',
}: TrendChartsProps) {
  const navigate = useNavigate()
  const { resolvedTheme } = useTheme()
  const isCompactViewport = useMediaQuery('(max-width: 720px)')
  const prefersReducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)')
  const [zoomed, setZoomed] = useState(false)
  const [resetTick, setResetTick] = useState(0)
  const chartRef = useRef<{ getEchartsInstance?: () => { dispatchAction?: (payload: Record<string, unknown>) => void } } | null>(null)

  const chartTheme = useMemo(() => (
    resolvedTheme === 'dark'
      ? { muted: '#aeb9b1', line: '#465149', split: '#29332d', tooltip: 'rgba(23,30,26,.98)', ink: '#eef3ef' }
      : { muted: '#58655d', line: '#cbd3cc', split: '#e9ece7', tooltip: 'rgba(255,254,251,.98)', ink: '#17231d' }
  ), [resolvedTheme])

  const resolvedAccent = accentKey
    ? accentKey === 'peach'
      ? (resolvedTheme === 'dark' ? '#e19b7d' : '#a65f46')
      : (resolvedTheme === 'dark' ? '#82af97' : '#3f6e5a')
    : accent

  const rankAccent = accentKey === 'peach'
    ? (resolvedTheme === 'dark' ? '#89b5d9' : '#3f6382')
    : (resolvedTheme === 'dark' ? '#e19b7d' : '#a65f46')

  const points = useMemo(
    () => deriveTrendPoints(toTrendRecords(exams, subjectScores), metric),
    [exams, subjectScores, metric],
  )
  const suggestedMode = useMemo(() => defaultScoreDisplayMode(points), [points])
  const [displayMode, setDisplayMode] = useState<ScoreDisplayMode>(suggestedMode)
  useEffect(() => setDisplayMode(suggestedMode), [suggestedMode, metric])
  useEffect(() => setZoomed(false), [metric, accentKey])

  const option = useMemo<EChartsOption | null>(() => {
    if (points.length === 0) return null

    const labels = points.map((point) => point.examDate.slice(5).replace('-', '/'))
    const scoreValues = points.map((point) => displayMode === 'percentage' ? point.scoreRate : point.score)
    const rankValues = points.map((point) => point.rank)
    const goalScoreValue = displayMode === 'percentage'
      ? (goalTarget?.scoreRate ?? null)
      : (goalTarget?.score ?? null)
    const goalRankValue = goalTarget?.rank ?? null
    const scoreAxisBounds = computeScoreAxisBounds(
      goalScoreValue !== null ? [...scoreValues, goalScoreValue] : scoreValues,
      displayMode,
      points.map((point) => point.maxScore),
    )
    const rankAxisBounds = computeRankAxisBounds(
      goalRankValue !== null ? [...rankValues, goalRankValue] : rankValues,
    )
    const scoreAreaGradient = new echarts.graphic.LinearGradient(0, 0, 0, 1, [
      { offset: 0, color: withAlpha(resolvedAccent, resolvedTheme === 'dark' ? 0.28 : 0.22) },
      { offset: 1, color: withAlpha(resolvedAccent, 0.02) },
    ])

    const gridLayout = isCompactViewport
      ? [
          { left: 46, right: 18, top: 42, height: '32%' },
          { left: 46, right: 18, top: '58%', height: '28%' },
        ]
      : [
          { left: 50, right: 26, top: 44, height: '34%' },
          { left: 50, right: 26, top: '56%', height: '32%' },
        ]

    return {
      animation: !prefersReducedMotion,
      animationDuration: prefersReducedMotion ? 0 : 240,
      animationDurationUpdate: prefersReducedMotion ? 0 : 180,
      aria: {
        enabled: true,
        description: `${METRIC_LABELS[metric]}趋势图，共 ${points.length} 条可显示记录。上方曲线显示${displayMode === 'percentage' ? '得分率' : '原始分'}，下方曲线显示年级排名。`,
      },
      color: [resolvedAccent, rankAccent],
      grid: gridLayout,
      legend: { top: 2, data: [displayMode === 'percentage' ? '得分率' : '原始分', '年级排名'], textStyle: { color: chartTheme.muted } },
      tooltip: {
        trigger: 'axis',
        confine: true,
        renderMode: 'richText',
        backgroundColor: chartTheme.tooltip,
        borderColor: chartTheme.line,
        textStyle: { color: chartTheme.ink },
        axisPointer: {
          type: 'line',
          snap: true,
          lineStyle: {
            color: chartTheme.line,
            type: 'dashed',
            width: 1.5,
          },
        },
        formatter: (raw) => {
          const params = Array.isArray(raw) ? raw : [raw]
          const index = Number((params[0] as { dataIndex?: number })?.dataIndex ?? 0)
          const point = points[index]
          if (!point) return ''
          const scoreText = point.score === null ? '未录入' : `${point.score}${point.maxScore === null ? '' : ` / ${point.maxScore}`}`
          const rateText = point.scoreRate === null ? '—' : `${point.scoreRate.toFixed(1)}%`
          const scoreDelta = displayMode === 'percentage' ? point.scoreRateChange : point.scoreChange
          const scoreDeltaText = scoreDelta === null ? '首次或无可比数据' : `${scoreDelta >= 0 ? '+' : ''}${scoreDelta.toFixed(1)}${displayMode === 'percentage' ? ' 个百分点' : ' 分'}`
          const percentileText = point.rankPercentile === null ? '' : ` · 百分位 ${point.rankPercentile.toFixed(1)}%`
          const rankText = point.rank === null ? '未录入' : `第 ${point.rank} 名${point.participantCount ? ` / ${point.participantCount} 人` : ''}${percentileText}`
          const rankDeltaText = point.rankPercentileChange !== null
            ? point.rankPercentileChange === 0
              ? '排名百分位与上次持平'
              : `排名百分位较上次${point.rankPercentileChange > 0 ? '提升' : '下降'} ${Math.abs(point.rankPercentileChange).toFixed(1)} 个点`
            : point.rankChange === null
              ? '首次或无可比数据'
              : point.rankChange === 0
                ? '与上次持平'
                : point.rankChange > 0
                  ? `较上次提升 ${point.rankChange} 名`
                  : `较上次下降 ${Math.abs(point.rankChange)} 名`
          return `${point.examName}\n${point.examDate}\n分数：${scoreText}（${rateText}）\n变化：${scoreDeltaText}\n排名：${rankText}\n排名变化：${rankDeltaText}`
        },
      },
      axisPointer: {
        link: [{ xAxisIndex: 'all' }],
      },
      xAxis: [
        { type: 'category', gridIndex: 0, data: labels, axisLabel: { show: false }, axisTick: { show: false }, axisLine: { lineStyle: { color: chartTheme.line } } },
        { type: 'category', gridIndex: 1, data: labels, axisLabel: { color: chartTheme.muted }, axisTick: { show: false }, axisLine: { lineStyle: { color: chartTheme.line } } },
      ],
      yAxis: [
        {
          type: 'value',
          gridIndex: 0,
          name: displayMode === 'percentage' ? '得分率 %' : '分数',
          nameGap: 14,
          min: scoreAxisBounds.min,
          max: scoreAxisBounds.max,
          interval: scoreAxisBounds.interval,
          nameTextStyle: { color: chartTheme.muted },
          axisLabel: { color: chartTheme.muted },
          splitLine: { lineStyle: { color: chartTheme.split } },
        },
        {
          type: 'value',
          gridIndex: 1,
          name: '年级排名',
          nameGap: 14,
          inverse: true,
          min: rankAxisBounds.min ?? 1,
          max: rankAxisBounds.max,
          interval: rankAxisBounds.interval,
          minInterval: 1,
          nameTextStyle: { color: chartTheme.muted },
          axisLabel: { color: chartTheme.muted },
          splitLine: { lineStyle: { color: chartTheme.split } },
        },
      ],
      dataZoom: [{ type: 'inside', xAxisIndex: [0, 1], filterMode: 'none' }],
      series: [
        {
          name: displayMode === 'percentage' ? '得分率' : '原始分',
          type: 'line',
          xAxisIndex: 0,
          yAxisIndex: 0,
          smooth: 0.25,
          smoothMonotone: 'x',
          connectNulls: false,
          symbolSize: 10,
          cursor: 'pointer',
          triggerLineEvent: true,
          lineStyle: { width: 3 },
          areaStyle: { origin: 'start', color: scoreAreaGradient },
          label: {
            show: true,
            position: 'top',
            distance: 6,
            fontSize: 11,
            fontWeight: 600,
            color: resolvedAccent,
            formatter: (params) => {
              const index = Number(params.dataIndex ?? 0)
              const point = points[index]
              if (!point) return ''
              if (displayMode === 'percentage') {
                return point.scoreRate === null ? '' : `${point.scoreRate.toFixed(1)}%`
              }
              return point.score === null ? '' : `${point.score}分`
            },
          },
          labelLayout: { hideOverlap: true },
          emphasis: {
            scale: 1.35,
            focus: 'series',
            label: {
              fontWeight: 700,
            },
          },
          ...(goalScoreValue !== null ? {
            markLine: {
              silent: true,
              symbol: ['none', 'none'],
              lineStyle: {
                color: resolvedAccent,
                type: 'dashed',
                width: 1.5,
                opacity: 0.78,
              },
              label: {
                position: 'insideEndTop',
                color: resolvedAccent,
                fontSize: 11,
                fontWeight: 600,
                formatter: `${goalTarget?.label ? `${goalTarget.label} ` : '目标 '}${goalScoreValue}${displayMode === 'percentage' ? '%' : '分'}`,
              },
              data: [{ yAxis: goalScoreValue }],
            },
          } : {}),
          data: scoreValues.map((value, index) => {
            const isActive = points[index].examId === activeExamId
            return {
              value,
              examId: points[index].examId,
              symbolSize: isActive ? 16 : 10,
              itemStyle: isActive ? { borderColor: chartTheme.tooltip, borderWidth: 4 } : undefined,
            }
          }),
        },
        {
          name: '年级排名',
          type: 'line',
          xAxisIndex: 1,
          yAxisIndex: 1,
          smooth: 0.25,
          smoothMonotone: 'x',
          connectNulls: false,
          symbol: 'diamond',
          symbolSize: 10,
          cursor: 'pointer',
          triggerLineEvent: true,
          lineStyle: { width: 2.5, type: [6, 3] },
          label: {
            show: true,
            position: 'top',
            distance: 6,
            fontSize: 11,
            fontWeight: 600,
            color: rankAccent,
            formatter: (params) => {
              const index = Number(params.dataIndex ?? 0)
              const point = points[index]
              if (!point || point.rank === null) return ''
              return `${point.rank}名`
            },
          },
          labelLayout: { hideOverlap: true },
          emphasis: {
            scale: 1.35,
            focus: 'series',
            label: {
              fontWeight: 700,
            },
          },
          ...(goalRankValue !== null ? {
            markLine: {
              silent: true,
              symbol: ['none', 'none'],
              lineStyle: {
                color: rankAccent,
                type: 'dashed',
                width: 1.5,
                opacity: 0.72,
              },
              label: {
                position: 'insideEndBottom',
                color: rankAccent,
                fontSize: 11,
                fontWeight: 600,
                formatter: `目标 第${goalRankValue}名`,
              },
              data: [{ yAxis: goalRankValue }],
            },
          } : {}),
          data: points.map((point) => {
            const isActive = point.examId === activeExamId
            return {
              value: point.rank,
              examId: point.examId,
              symbolSize: isActive ? 16 : 10,
              itemStyle: isActive ? { borderColor: chartTheme.tooltip, borderWidth: 4 } : undefined,
            }
          }),
        },
      ],
    }
  }, [activeExamId, chartTheme, displayMode, goalTarget, isCompactViewport, metric, points, prefersReducedMotion, rankAccent, resolvedAccent, resolvedTheme])

  if (points.length === 0 || !option) {
    return <div className="chart-empty"><span>还没有{METRIC_LABELS[metric]}数据</span><p>添加一次考试后，成长曲线会从这里开始。</p></div>
  }

  function resetZoom() {
    setZoomed(false)
    const instance = chartRef.current?.getEchartsInstance?.()
    if (instance?.dispatchAction) {
      instance.dispatchAction({ type: 'dataZoom', start: 0, end: 100 })
    } else {
      setResetTick((tick) => tick + 1)
    }
  }

  return (
    <div className={`trend-chart trend-chart--${variant}`} data-active-exam-id={activeExamId}>
      <div className="trend-chart__toolbar">
        <span>双指或滚轮可缩放时间范围</span>
        <div className="trend-chart__toolbar-actions">
          {zoomed ? (
            <button type="button" className="button button--ghost trend-chart__reset-btn" onClick={resetZoom}>
              <RotateCcw size={13} aria-hidden="true" />
              <span>重置缩放</span>
            </button>
          ) : null}
          <div className="segmented segmented--small" role="group" aria-label="分数显示方式">
            <button type="button" aria-pressed={displayMode === 'raw'} className={displayMode === 'raw' ? 'active' : ''} onClick={() => setDisplayMode('raw')}>原始分</button>
            <button type="button" aria-pressed={displayMode === 'percentage'} className={displayMode === 'percentage' ? 'active' : ''} onClick={() => setDisplayMode('percentage')}>得分率</button>
          </div>
        </div>
      </div>
      <ReactEChartsCore
        ref={chartRef as never}
        key={`${metric}-${displayMode}-${resolvedTheme}-${resolvedAccent}-${resetTick}`}
        echarts={echarts}
        option={option}
        className="trend-chart__canvas"
        style={{ height: variant === 'workspace' && !isCompactViewport ? 400 : 360 }}
        notMerge={false}
        onEvents={{
          click: (params: { data?: { examId?: string }; dataIndex?: number }) => {
            const examId = params.data?.examId ?? (typeof params.dataIndex === 'number' ? points[params.dataIndex]?.examId : undefined)
            if (examId) void navigate(`/exams/${examId}`)
          },
          mouseover: (params: { data?: { examId?: string }; dataIndex?: number }) => {
            const examId = params.data?.examId ?? (typeof params.dataIndex === 'number' ? points[params.dataIndex]?.examId : undefined)
            if (examId) onActiveExamChange?.(examId)
          },
          mouseout: () => onActiveExamChange?.(undefined),
          updateAxisPointer: (params: { dataIndex?: number; axesInfo?: Array<{ value?: number }> }) => {
            const rawIndex = params.dataIndex ?? params.axesInfo?.[0]?.value
            if (typeof rawIndex === 'number' && points[rawIndex]) {
              onActiveExamChange?.(points[rawIndex].examId)
            }
          },
          hideTip: () => onActiveExamChange?.(undefined),
          datazoom: (params: { start?: number; end?: number; batch?: Array<{ start?: number; end?: number }> }) => {
            const first = params.batch?.[0] ?? params
            const start = first.start ?? 0
            const end = first.end ?? 100
            setZoomed(start > 0.5 || end < 99.5)
          },
        }}
      />
    </div>
  )
}
