import type { EChartsOption } from 'echarts'
import { QueryClientContext, useQuery } from '@tanstack/react-query'
import { LineChart } from 'echarts/charts'
import { AriaComponent, GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import * as echarts from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import ReactEChartsCoreImport from 'echarts-for-react/lib/core'
import {
  ArrowLeft,
  BookOpenCheck,
  ChevronLeft,
  ChevronRight,
  Download,
  Maximize,
  MessageSquare,
  Minimize,
  Pause,
  Play,
  Printer,
  Repeat,
  RotateCcw,
  SkipBack,
  SkipForward,
  Sparkles,
  Sprout,
  Stamp,
  TrendingUp,
  Trophy,
} from 'lucide-react'
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Link, useSearchParams } from 'react-router-dom'
import { ErrorState } from '../components/ErrorState'
import { LoadingScreen } from '../components/LoadingScreen'
import { PersonSwitch } from '../components/PersonSwitch'
import { METRIC_LABELS } from '../components/TrendCharts'
import { useOptionalAuth } from '../contexts/AuthContext'
import { useStudentScope } from '../contexts/StudentScopeContext'
import { useTheme } from '../contexts/ThemeContext'
import { useOptionalToast } from '../contexts/ToastContext'
import { useExamData } from '../hooks/useExamData'
import { listExamNotesBatch, listExamStampsBatch } from '../lib/api'
import { computeRankAxisBounds, computeScoreAxisBounds } from '../lib/chartAxis'
import { EXAM_STAMP_OPTIONS } from '../lib/constants'
import { formatDate, formatScore } from '../lib/format'
import { unwrapDefaultExport } from '../lib/module'
import { buildReplayPosterModel, exportCanvasPng, renderReplayPosterCanvas } from '../lib/posterExport'
import {
  calculateTopPercent,
  defaultScoreDisplayMode,
  deriveTrendPoints,
  SUBJECT_CODES,
  toTrendRecords,
  type ScoreDisplayMode,
  type SubjectCode,
  type TrendMetric,
  type TrendPoint,
} from '../lib/score'
import type { ExamNote, ExamStamp, Profile } from '../types/domain'

echarts.use([LineChart, GridComponent, TooltipComponent, LegendComponent, AriaComponent, CanvasRenderer])

const ReactEChartsCore = unwrapDefaultExport<typeof ReactEChartsCoreImport>(ReactEChartsCoreImport)
const VALID_METRICS = new Set<TrendMetric>(['total', ...SUBJECT_CODES])

function parseMetricParam(raw: string | null): TrendMetric {
  return raw && VALID_METRICS.has(raw as TrendMetric) ? (raw as TrendMetric) : 'total'
}

function signed(value: number, suffix: string): string {
  return `${value > 0 ? '+' : ''}${value.toFixed(1)}${suffix}`
}

interface ReplayMemoriesData {
  notes: ExamNote[]
  stamps: ExamStamp[]
}

function ReplayMemoriesBridge({
  studentId,
  examIds,
  currentExamId,
  profiles,
  onLoaded,
}: {
  studentId: string
  examIds: string[]
  currentExamId?: string
  profiles: Profile[]
  onLoaded: (data: ReplayMemoriesData) => void
}) {
  const query = useQuery({
    queryKey: ['replay-memories', studentId, examIds],
    queryFn: async () => {
      const [notes, stamps] = await Promise.all([
        listExamNotesBatch(examIds),
        listExamStampsBatch(examIds),
      ])
      return { notes, stamps }
    },
    enabled: examIds.length > 0,
    staleTime: 60 * 1000,
  })

  useEffect(() => {
    if (query.data) {
      onLoaded(query.data)
    }
  }, [onLoaded, query.data])

  const profileMap = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles])
  const nodeStamps = useMemo(
    () => (query.data?.stamps ?? []).filter((s) => s.exam_id === currentExamId),
    [currentExamId, query.data?.stamps],
  )
  const nodeNotes = useMemo(
    () => (query.data?.notes ?? []).filter((n) => n.exam_id === currentExamId && !n.parent_note_id).slice(0, 2),
    [currentExamId, query.data?.notes],
  )

  if (!currentExamId || (nodeStamps.length === 0 && nodeNotes.length === 0)) {
    return null
  }

  return (
    <div className="replay-memory-strip" aria-label="本场手账记忆">
      {nodeStamps.length > 0 && (
        <div className="replay-memory-strip__stamps">
          {nodeStamps.map((stamp) => {
            const option = EXAM_STAMP_OPTIONS.find((item) => item.type === stamp.stamp_type)
            const author = profileMap.get(stamp.author_id)
            return (
              <span key={stamp.id} className="replay-memory-pill replay-memory-pill--stamp">
                <Stamp size={12} aria-hidden="true" />
                <strong>{author?.display_name ?? '同伴'} · {option?.label ?? '鼓励印章'}</strong>
                {stamp.message ? <small>「{stamp.message}」</small> : null}
              </span>
            )
          })}
        </div>
      )}
      {nodeNotes.length > 0 && (
        <div className="replay-memory-strip__notes">
          {nodeNotes.map((note) => {
            const author = profileMap.get(note.author_id)
            return (
              <Link key={note.id} to={`/exams/${currentExamId}`} className="replay-memory-note">
                <MessageSquare size={12} aria-hidden="true" />
                <span>
                  <strong>{author?.display_name ?? '成员'}：</strong>
                  {note.content}
                </span>
              </Link>
            )
          })}
        </div>
      )}
    </div>
  )
}

function clipRevealForProgress(progressValue: number, maxIndex: number): string {
  const progressRatio = maxIndex > 0 ? Math.min(1, Math.max(0, progressValue / maxIndex)) : 1
  return `calc(52px + ${progressRatio} * (100% - 76px))`
}

function percentForProgress(progressValue: number, pointsLength: number): string {
  if (pointsLength <= 1) return '100%'
  const ratio = Math.min(1, Math.max(0, progressValue / (pointsLength - 1)))
  return `${ratio * 100}%`
}

export function ReplayPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const queryClient = useContext(QueryClientContext)
  const auth = useOptionalAuth()
  const { showToast } = useOptionalToast()
  const { studentId, selectedProfile, setStudentId } = useStudentScope()
  const { resolvedTheme } = useTheme()
  const { exams, subjectScores, isLoading, error, refetch } = useExamData(studentId)
  const profiles = auth?.profiles ?? []
  const [memories, setMemories] = useState<ReplayMemoriesData>({ notes: [], stamps: [] })
  const [exportingPoster, setExportingPoster] = useState(false)
  const [printSheetOpen, setPrintSheetOpen] = useState(false)

  const prefersReducedMotion = useMemo(
    () => typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
    [],
  )

  const urlMetric = parseMetricParam(searchParams.get('metric'))
  const [metric, setMetric] = useState<TrendMetric>(urlMetric)
  const [currentIndex, setCurrentIndex] = useState<number>(0)
  const [isPlaying, setIsPlaying] = useState<boolean>(() => !prefersReducedMotion)
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1)
  const [isLoop, setIsLoop] = useState<boolean>(false)
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false)
  const [isDragging, setIsDragging] = useState<boolean>(false)
  const [isLandscape, setIsLandscape] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
    return window.matchMedia('(orientation: landscape)').matches
  })

  const trackRef = useRef<HTMLDivElement>(null)
  const overlayRef = useRef<HTMLDivElement>(null)
  const fillRef = useRef<HTMLDivElement>(null)
  const thumbRef = useRef<HTMLDivElement>(null)
  const progressRef = useRef<number>(0)

  useEffect(() => {
    setMetric(urlMetric)
  }, [urlMetric])

  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement))
    }
    document.addEventListener('fullscreenchange', handleFsChange)
    document.addEventListener('webkitfullscreenchange', handleFsChange)

    let mql: MediaQueryList | null = null
    let handleOrientation: ((e: MediaQueryListEvent) => void) | null = null

    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      mql = window.matchMedia('(orientation: landscape)')
      handleOrientation = (e: MediaQueryListEvent) => {
        setIsLandscape(e.matches)
      }
      if (mql.addEventListener) {
        mql.addEventListener('change', handleOrientation)
      } else if ('addListener' in mql) {
        (mql as unknown as { addListener: (cb: (e: MediaQueryListEvent) => void) => void }).addListener(handleOrientation)
      }
    }

    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange)
      document.removeEventListener('webkitfullscreenchange', handleFsChange)
      if (mql && handleOrientation) {
        if (mql.removeEventListener) {
          mql.removeEventListener('change', handleOrientation)
        } else if ('removeListener' in mql) {
          (mql as unknown as { removeListener: (cb: (e: MediaQueryListEvent) => void) => void }).removeListener(handleOrientation)
        }
      }
    }
  }, [])

  const toggleFullscreenLandscape = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        const docEl = document.documentElement as HTMLElement & {
          webkitRequestFullscreen?: () => Promise<void>
        }
        if (docEl.requestFullscreen) {
          await docEl.requestFullscreen()
        } else if (docEl.webkitRequestFullscreen) {
          await docEl.webkitRequestFullscreen()
        }
        if ('orientation' in screen && 'lock' in screen.orientation) {
          try {
            await (screen.orientation as unknown as { lock: (orientation: string) => Promise<void> }).lock('landscape')
          } catch {
            // Orientation lock can fail on unsupported devices
          }
        }
      } else {
        const doc = document as Document & {
          webkitExitFullscreen?: () => Promise<void>
        }
        if (doc.exitFullscreen) {
          await doc.exitFullscreen()
        } else if (doc.webkitExitFullscreen) {
          await doc.webkitExitFullscreen()
        }
        if ('orientation' in screen && 'unlock' in screen.orientation) {
          try {
            screen.orientation.unlock()
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // ignore
    }
  }, [])

  const metrics: TrendMetric[] = ['total', ...SUBJECT_CODES]

  const chartTheme = useMemo(() => (
    resolvedTheme === 'dark'
      ? { muted: '#aeb9b1', line: '#3d4942', split: '#232e27', tooltip: 'rgba(23,30,26,.98)', ink: '#eef3ef' }
      : { muted: '#58655d', line: '#cbd3cc', split: '#eef2ed', tooltip: 'rgba(255,254,251,.98)', ink: '#17231d' }
  ), [resolvedTheme])

  const isPeach = selectedProfile?.color_key === 'peach'
  const accentColor = isPeach
    ? (resolvedTheme === 'dark' ? '#e19b7d' : '#a65b41')
    : (resolvedTheme === 'dark' ? '#82af97' : '#3b6a56')
  const rankColor = isPeach
    ? (resolvedTheme === 'dark' ? '#89b5d9' : '#3f6382')
    : (resolvedTheme === 'dark' ? '#e19b7d' : '#a65b41')

  const points = useMemo(
    () => deriveTrendPoints(toTrendRecords(exams, subjectScores), metric),
    [exams, subjectScores, metric],
  )

  const suggestedMode = useMemo(() => defaultScoreDisplayMode(points), [points])
  const [displayMode, setDisplayMode] = useState<ScoreDisplayMode>(suggestedMode)

  useEffect(() => {
    setDisplayMode(suggestedMode)
  }, [suggestedMode, metric])

  const applyVisualProgress = useCallback((nextProgress: number) => {
    progressRef.current = nextProgress
    const maxIndex = Math.max(0, points.length - 1)
    const clipRight = clipRevealForProgress(nextProgress, maxIndex)
    const pct = percentForProgress(nextProgress, points.length)
    if (overlayRef.current) {
      const poly = `polygon(0 0, ${clipRight} 0, ${clipRight} 100%, 0 100%)`
      overlayRef.current.style.clipPath = poly
      overlayRef.current.style.setProperty('-webkit-clip-path', poly)
    }
    if (fillRef.current) {
      fillRef.current.style.width = pct
    }
    if (thumbRef.current) {
      thumbRef.current.style.left = pct
    }
  }, [points.length])

  useEffect(() => {
    if (points.length <= 1) {
      setIsPlaying(false)
      applyVisualProgress(0)
    } else {
      applyVisualProgress(progressRef.current)
    }
  }, [applyVisualProgress, points.length])

  const handleSeek = useCallback((index: number) => {
    const safeTarget = Math.max(0, Math.min(index, points.length - 1))
    setCurrentIndex(safeTarget)
    applyVisualProgress(safeTarget)
    setIsPlaying(false)
  }, [applyVisualProgress, points.length])

  // Continuous smooth playback via requestAnimationFrame without per-frame React state updates
  useEffect(() => {
    if (!isPlaying || isDragging || points.length <= 1) return

    const maxIndex = points.length - 1
    const stepDuration = Math.max(600, Math.round(1800 / playbackSpeed))
    let animationFrameId = 0
    let lastTime = performance.now()
    let lastFloorIndex = Math.floor(progressRef.current)
    let isDwelling = false
    let dwellTimer: ReturnType<typeof setTimeout> | null = null

    const step = (currentTime: number) => {
      if (isDwelling) return

      const dt = currentTime - lastTime
      lastTime = currentTime

      const next = progressRef.current + dt / stepDuration
      if (next >= maxIndex) {
        isDwelling = true
        applyVisualProgress(maxIndex)
        lastFloorIndex = maxIndex
        setCurrentIndex(maxIndex)
        dwellTimer = setTimeout(() => {
          if (isLoop) {
            applyVisualProgress(0)
            lastFloorIndex = 0
            setCurrentIndex(0)
            lastTime = performance.now()
            isDwelling = false
            animationFrameId = requestAnimationFrame(step)
          } else {
            setIsPlaying(false)
          }
        }, stepDuration)
        return
      }

      applyVisualProgress(next)
      const floorIdx = Math.floor(next)
      if (floorIdx !== lastFloorIndex) {
        lastFloorIndex = floorIdx
        setCurrentIndex(floorIdx)
      }
      animationFrameId = requestAnimationFrame(step)
    }

    animationFrameId = requestAnimationFrame(step)

    return () => {
      cancelAnimationFrame(animationFrameId)
      if (dwellTimer) clearTimeout(dwellTimer)
    }
  }, [applyVisualProgress, isPlaying, isDragging, points.length, playbackSpeed, isLoop])

  const updateProgressFromPointer = useCallback((clientX: number) => {
    if (!trackRef.current || points.length <= 1) return
    const rect = trackRef.current.getBoundingClientRect()
    if (rect.width <= 0) return
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    const maxIndex = points.length - 1
    const exactProgress = ratio * maxIndex
    const targetIndex = Math.round(exactProgress)
    applyVisualProgress(exactProgress)
    setCurrentIndex((prev) => (prev === targetIndex ? prev : targetIndex))
  }, [applyVisualProgress, points.length])

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (points.length <= 1 || !trackRef.current) return
    setIsDragging(true)
    setIsPlaying(false)
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // ignore
    }
    updateProgressFromPointer(e.clientX)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return
    updateProgressFromPointer(e.clientX)
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return
    setIsDragging(false)
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // ignore
    }
    const maxIndex = Math.max(0, points.length - 1)
    const nearestIndex = Math.max(0, Math.min(maxIndex, Math.round(progressRef.current)))
    applyVisualProgress(nearestIndex)
    setCurrentIndex(nearestIndex)
  }

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) return

      if (e.code === 'Space') {
        if (e.target instanceof HTMLButtonElement || e.target instanceof HTMLAnchorElement) return
        e.preventDefault()
        if (currentIndex >= points.length - 1 && !isPlaying) {
          setCurrentIndex(0)
          applyVisualProgress(0)
          if (points.length > 1) setIsPlaying(true)
        } else if (points.length > 1) {
          setIsPlaying((prev) => !prev)
        }
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault()
        handleSeek(Math.max(0, currentIndex - 1))
      } else if (e.code === 'ArrowRight') {
        e.preventDefault()
        handleSeek(Math.min(points.length - 1, currentIndex + 1))
      } else if (e.code === 'Home') {
        e.preventDefault()
        handleSeek(0)
      } else if (e.code === 'End') {
        e.preventDefault()
        handleSeek(Math.max(0, points.length - 1))
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [applyVisualProgress, currentIndex, points.length, isPlaying, handleSeek])

  const safeIndex = Math.min(Math.max(0, currentIndex), Math.max(0, points.length - 1))
  const currentPoint = points[safeIndex] as TrendPoint | undefined
  const currentExam = currentPoint ? exams.find((e) => e.id === currentPoint.examId) : undefined
  const currentSubjectScores = useMemo(
    () => (currentPoint ? subjectScores.filter((s) => s.exam_id === currentPoint.examId) : []),
    [currentPoint, subjectScores],
  )

  const labels = useMemo(() => points.map((p) => p.examDate.slice(5).replace('-', '/')), [points])
  const allScoreValues = useMemo(
    () => points.map((p) => (displayMode === 'percentage' ? p.scoreRate : p.score)),
    [displayMode, points],
  )
  const allRankValues = useMemo(() => points.map((p) => p.rank), [points])
  const scoreAxisBounds = useMemo(
    () => computeScoreAxisBounds(allScoreValues, displayMode, points.map((p) => p.maxScore)),
    [allScoreValues, displayMode, points],
  )
  const rankAxisBounds = useMemo(() => computeRankAxisBounds(allRankValues), [allRankValues])

  const areaGradient = useMemo(
    () => new echarts.graphic.LinearGradient(0, 0, 0, 1, [
      {
        offset: 0,
        color: isPeach
          ? (resolvedTheme === 'dark' ? 'rgba(225, 155, 125, 0.30)' : 'rgba(166, 91, 65, 0.24)')
          : (resolvedTheme === 'dark' ? 'rgba(130, 175, 151, 0.30)' : 'rgba(59, 106, 86, 0.24)'),
      },
      {
        offset: 1,
        color: isPeach
          ? (resolvedTheme === 'dark' ? 'rgba(225, 155, 125, 0.01)' : 'rgba(166, 91, 65, 0.01)')
          : (resolvedTheme === 'dark' ? 'rgba(130, 175, 151, 0.01)' : 'rgba(59, 106, 86, 0.01)'),
      },
    ]),
    [isPeach, resolvedTheme],
  )

  const baseOption = useMemo<EChartsOption>(() => {
    const revealedScoreValues = points.map((p, idx) => (idx <= safeIndex ? (displayMode === 'percentage' ? p.scoreRate : p.score) : null))
    const revealedRankValues = points.map((p, idx) => (idx <= safeIndex ? p.rank : null))
    return {
      animation: !prefersReducedMotion,
      animationDuration: 0,
      animationDurationUpdate: prefersReducedMotion ? 0 : 220,
      animationEasingUpdate: 'cubicOut',
      aria: { enabled: true },
      color: [accentColor, rankColor],
      grid: [
        { left: 52, right: 24, top: 34, height: '40%' },
        { left: 52, right: 24, top: '56%', height: '36%' },
      ],
      legend: {
        top: 2,
        data: [displayMode === 'percentage' ? '得分率' : '原始分', '年级排名'],
        textStyle: { color: chartTheme.muted, fontSize: 12 },
      },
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
          const scoreDeltaText = scoreDelta === null ? '无可比数据' : `${scoreDelta >= 0 ? '+' : ''}${scoreDelta.toFixed(1)}${displayMode === 'percentage' ? ' 个百分点' : ' 分'}`
          const rankText = point.rank === null ? '未录入' : `第 ${point.rank} 名${point.participantCount ? ` / ${point.participantCount} 人` : ''}`
          return `${point.examName}\n${point.examDate}\n分数：${scoreText}（${rateText}）\n变化：${scoreDeltaText}\n排名：${rankText}`
        },
      },
      axisPointer: {
        link: [{ xAxisIndex: 'all' }],
      },
      xAxis: [
        {
          type: 'category',
          gridIndex: 0,
          boundaryGap: false,
          data: labels,
          axisLabel: { show: false },
          axisTick: { show: false },
          axisLine: { lineStyle: { color: chartTheme.line } },
        },
        {
          type: 'category',
          gridIndex: 1,
          boundaryGap: false,
          data: labels,
          axisLabel: { color: chartTheme.muted, fontSize: 11 },
          axisTick: { show: false },
          axisLine: { lineStyle: { color: chartTheme.line } },
        },
      ],
      yAxis: [
        {
          type: 'value',
          gridIndex: 0,
          name: displayMode === 'percentage' ? '得分率 %' : '分数',
          min: scoreAxisBounds.min,
          max: scoreAxisBounds.max,
          interval: scoreAxisBounds.interval,
          nameTextStyle: { color: chartTheme.muted, fontSize: 11 },
          axisLabel: { color: chartTheme.muted, fontSize: 11 },
          splitLine: { lineStyle: { color: chartTheme.split } },
        },
        {
          type: 'value',
          gridIndex: 1,
          name: '年级排名',
          inverse: true,
          min: rankAxisBounds.min ?? 1,
          max: rankAxisBounds.max,
          interval: rankAxisBounds.interval,
          minInterval: 1,
          nameTextStyle: { color: chartTheme.muted, fontSize: 11 },
          axisLabel: { color: chartTheme.muted, fontSize: 11 },
          splitLine: { lineStyle: { color: chartTheme.split } },
        },
      ],
      series: [
        {
          name: '总览背景',
          type: 'line',
          xAxisIndex: 0,
          yAxisIndex: 0,
          smooth: 0.42,
          smoothMonotone: 'x',
          connectNulls: true,
          symbol: 'circle',
          symbolSize: 4,
          silent: true,
          tooltip: { show: false },
          lineStyle: {
            width: 1.5,
            type: 'dashed',
            color: resolvedTheme === 'dark' ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.09)',
          },
          itemStyle: {
            color: resolvedTheme === 'dark' ? 'rgba(255, 255, 255, 0.18)' : 'rgba(0, 0, 0, 0.12)',
          },
          data: allScoreValues,
          z: 1,
        },
        {
          name: displayMode === 'percentage' ? '得分率' : '原始分',
          type: 'line',
          xAxisIndex: 0,
          yAxisIndex: 0,
          smooth: 0.42,
          smoothMonotone: 'x',
          connectNulls: false,
          symbolSize: 8,
          cursor: 'pointer',
          triggerLineEvent: true,
          z: 3,
          lineStyle: { opacity: 0 },
          label: {
            show: true,
            position: 'top',
            distance: 6,
            fontSize: 11,
            fontWeight: 600,
            color: accentColor,
            formatter: (params) => {
              const index = Number(params.dataIndex ?? 0)
              if (index > safeIndex) return ''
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
          },
          data: revealedScoreValues.map((value, idx) => {
            const isCurrent = idx === safeIndex
            return {
              value,
              symbol: 'circle',
              symbolSize: isCurrent ? 14 : 7,
              itemStyle: isCurrent
                ? {
                    color: accentColor,
                    borderColor: chartTheme.tooltip,
                    borderWidth: 4,
                  }
                : { color: accentColor },
            }
          }),
        },
        {
          name: '排名背景',
          type: 'line',
          xAxisIndex: 1,
          yAxisIndex: 1,
          smooth: 0.42,
          smoothMonotone: 'x',
          connectNulls: true,
          symbol: 'diamond',
          symbolSize: 4,
          silent: true,
          tooltip: { show: false },
          lineStyle: {
            width: 1.5,
            type: 'dashed',
            color: resolvedTheme === 'dark' ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.09)',
          },
          itemStyle: {
            color: resolvedTheme === 'dark' ? 'rgba(255, 255, 255, 0.18)' : 'rgba(0, 0, 0, 0.12)',
          },
          data: allRankValues,
          z: 1,
        },
        {
          name: '年级排名',
          type: 'line',
          xAxisIndex: 1,
          yAxisIndex: 1,
          smooth: 0.42,
          smoothMonotone: 'x',
          connectNulls: false,
          symbol: 'diamond',
          symbolSize: 8,
          cursor: 'pointer',
          triggerLineEvent: true,
          z: 3,
          lineStyle: { opacity: 0 },
          label: {
            show: true,
            position: 'top',
            distance: 6,
            fontSize: 11,
            fontWeight: 600,
            color: rankColor,
            formatter: (params) => {
              const index = Number(params.dataIndex ?? 0)
              if (index > safeIndex) return ''
              const point = points[index]
              if (!point || point.rank === null) return ''
              return `${point.rank}名`
            },
          },
          labelLayout: { hideOverlap: true },
          emphasis: {
            scale: 1.35,
            focus: 'series',
          },
          data: revealedRankValues.map((value, idx) => {
            const isCurrent = idx === safeIndex
            return {
              value,
              symbol: 'diamond',
              symbolSize: isCurrent ? 14 : 7,
              itemStyle: isCurrent
                ? {
                    color: rankColor,
                    borderColor: chartTheme.tooltip,
                    borderWidth: 4,
                  }
                : { color: rankColor },
            }
          }),
        },
      ],
    }
  }, [accentColor, allRankValues, allScoreValues, chartTheme, displayMode, labels, points, prefersReducedMotion, rankAxisBounds, rankColor, resolvedTheme, safeIndex, scoreAxisBounds])

  const overlayOption = useMemo<EChartsOption>(() => ({
    animation: false,
    grid: [
      { left: 52, right: 24, top: 34, height: '40%' },
      { left: 52, right: 24, top: '56%', height: '36%' },
    ],
    legend: { show: false },
    tooltip: { show: false },
    xAxis: [
      {
        type: 'category',
        gridIndex: 0,
        boundaryGap: false,
        data: labels,
        axisLabel: { show: false },
        axisTick: { show: false },
        axisLine: { show: false },
      },
      {
        type: 'category',
        gridIndex: 1,
        boundaryGap: false,
        data: labels,
        axisLabel: { show: false },
        axisTick: { show: false },
        axisLine: { show: false },
      },
    ],
    yAxis: [
      {
        type: 'value',
        gridIndex: 0,
        min: scoreAxisBounds.min,
        max: scoreAxisBounds.max,
        interval: scoreAxisBounds.interval,
        axisLabel: { show: false },
        axisTick: { show: false },
        axisLine: { show: false },
        splitLine: { show: false },
      },
      {
        type: 'value',
        gridIndex: 1,
        inverse: true,
        min: rankAxisBounds.min ?? 1,
        max: rankAxisBounds.max,
        interval: rankAxisBounds.interval,
        minInterval: 1,
        axisLabel: { show: false },
        axisTick: { show: false },
        axisLine: { show: false },
        splitLine: { show: false },
      },
    ],
    series: [
      {
        name: displayMode === 'percentage' ? '得分率' : '原始分',
        type: 'line',
        xAxisIndex: 0,
        yAxisIndex: 0,
        smooth: 0.42,
        smoothMonotone: 'x',
        connectNulls: false,
        showSymbol: false,
        label: { show: false },
        silent: true,
        z: 3,
        lineStyle: { width: 3.5, color: accentColor },
        areaStyle: {
          origin: 'start',
          color: areaGradient,
        },
        data: allScoreValues,
      },
      {
        name: '年级排名',
        type: 'line',
        xAxisIndex: 1,
        yAxisIndex: 1,
        smooth: 0.42,
        smoothMonotone: 'x',
        connectNulls: false,
        showSymbol: false,
        label: { show: false },
        silent: true,
        z: 3,
        lineStyle: {
          width: 2.5,
          type: [6, 3],
          color: rankColor,
        },
        data: allRankValues,
      },
    ],
  }), [accentColor, allRankValues, allScoreValues, areaGradient, displayMode, labels, rankAxisBounds, rankColor, scoreAxisBounds])

  const baseEvents = useMemo(() => ({
    click: (params: { dataIndex?: number }) => {
      if (typeof params.dataIndex === 'number') {
        handleSeek(params.dataIndex)
      }
    },
  }), [handleSeek])

  const handleStudentChange = useCallback((nextId: string) => {
    setStudentId(nextId)
    setCurrentIndex(0)
    setIsPlaying(false)
    applyVisualProgress(0)
  }, [applyVisualProgress, setStudentId])

  const examIds = useMemo(() => points.map((p) => p.examId), [points])

  const handleExportPoster = useCallback(async () => {
    if (points.length === 0 || exportingPoster) return
    setExportingPoster(true)
    try {
      const model = buildReplayPosterModel({
        studentName: selectedProfile?.display_name ?? '成员',
        accentKey: selectedProfile?.color_key === 'peach' ? 'peach' : 'sage',
        metricLabel: METRIC_LABELS[metric],
        points,
        stamps: memories.stamps,
        notes: memories.notes,
      })
      const canvas = renderReplayPosterCanvas(model)
      const safeName = (selectedProfile?.display_name ?? '成长').replace(/[^\u4e00-\u9fa5a-zA-Z0-9_-]+/g, '-')
      await exportCanvasPng(canvas, `${safeName}-${METRIC_LABELS[metric]}-成长纪念长图.png`)
      showToast('成长纪念长图已导出。', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : '长图导出失败，请重试。', 'error')
    } finally {
      setExportingPoster(false)
    }
  }, [exportingPoster, memories.notes, memories.stamps, metric, points, selectedProfile?.color_key, selectedProfile?.display_name, showToast])

  useEffect(() => {
    const handleBeforePrint = () => setPrintSheetOpen(true)
    const handleAfterPrint = () => setPrintSheetOpen(false)
    window.addEventListener('beforeprint', handleBeforePrint)
    window.addEventListener('afterprint', handleAfterPrint)
    return () => {
      window.removeEventListener('beforeprint', handleBeforePrint)
      window.removeEventListener('afterprint', handleAfterPrint)
    }
  }, [])

  const handlePrintReview = useCallback(() => {
    flushSync(() => setPrintSheetOpen(true))
    window.print()
  }, [])

  if (isLoading) return <LoadingScreen />
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />

  const milestone = (() => {
    if (!currentPoint || points.length === 0) return null
    const historyPoints = points.slice(0, safeIndex + 1)
    if (safeIndex === 0) return { icon: Sprout, text: '成长起点' }

    const validRates = historyPoints.map((p) => p.scoreRate).filter((v): v is number => v !== null)
    if (currentPoint.scoreRate !== null && validRates.length > 0 && currentPoint.scoreRate >= Math.max(...validRates) - 1e-6) {
      return { icon: Sparkles, text: '创阶段最高得分率' }
    }

    const validPercentiles = historyPoints.map((p) => p.rankPercentile).filter((v): v is number => v !== null)
    if (currentPoint.rankPercentile !== null && validPercentiles.length > 0 && currentPoint.rankPercentile >= Math.max(...validPercentiles) - 1e-6) {
      return { icon: Trophy, text: '创阶段最好名次' }
    }

    if (currentPoint.scoreRateChange !== null && currentPoint.scoreRateChange >= 3) {
      return { icon: TrendingUp, text: `得分率跃升 (+${currentPoint.scoreRateChange.toFixed(1)} 个点)` }
    }
    if (currentPoint.rankPercentileChange !== null && currentPoint.rankPercentileChange >= 2) {
      return { icon: TrendingUp, text: `排名明显上升 (+${currentPoint.rankPercentileChange.toFixed(1)} 个点)` }
    }
    if (currentPoint.scoreRateChange !== null && currentPoint.scoreRateChange > 0) {
      return { icon: Sparkles, text: '稳步提升' }
    }
    return null
  })()

  const isAtEnd = safeIndex >= points.length - 1 && points.length > 1
  const netRateChange = points.length > 1 && points[points.length - 1]?.scoreRate !== null && points[0]?.scoreRate !== null
    ? points[points.length - 1]!.scoreRate! - points[0]!.scoreRate!
    : null
  const netScoreChange = points.length > 1 && points[points.length - 1]?.score !== null && points[0]?.score !== null
    ? points[points.length - 1]!.score! - points[0]!.score!
    : null
  const topPercent = currentPoint ? calculateTopPercent(currentPoint.rank, currentPoint.participantCount) : null

  const maxIndex = Math.max(0, points.length - 1)
  const initialClipRight = clipRevealForProgress(progressRef.current, maxIndex)

  const handleMetricChange = (newMetric: TrendMetric) => {
    setMetric(newMetric)
    setSearchParams({ metric: newMetric })
    setCurrentIndex(0)
    applyVisualProgress(0)
    setIsPlaying(!prefersReducedMotion)
  }

  return (
    <div className={`replay-page ${isLandscape ? 'replay-page--landscape' : ''} ${isFullscreen ? 'replay-page--fullscreen' : ''}`}>
      <header className="replay-page__topbar">
        <div className="replay-page__topbar-left">
          <Link to="/" className="replay-page__back-btn" aria-label="返回总览">
            <ArrowLeft size={17} />
            <span>返回总览</span>
          </Link>
          <div className="replay-page__heading">
            <h1>{selectedProfile?.display_name ?? '成员'}的{METRIC_LABELS[metric]}轨迹</h1>
            <span className="replay-page__sub">
              {points.length > 0 ? `第 ${safeIndex + 1} / ${points.length} 场 · ${points[0]?.examDate} ~ ${points[points.length - 1]?.examDate}` : '暂无数据'}
            </span>
          </div>
        </div>

        <div className="replay-page__topbar-right">
          {queryClient && profiles.length > 1 && (
            <PersonSwitch
              profiles={profiles}
              value={studentId}
              onChange={handleStudentChange}
            />
          )}

          <div className="replay-page__metric-tabs" role="tablist" aria-label="科目切换">
            {metrics.map((item) => (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={metric === item}
                className={`replay-page__metric-tab ${metric === item ? 'replay-page__metric-tab--active' : ''}`}
                onClick={() => handleMetricChange(item)}
              >
                {METRIC_LABELS[item]}
              </button>
            ))}
          </div>

          <div className="segmented segmented--small" role="group" aria-label="分数显示模式">
            <button
              type="button"
              aria-pressed={displayMode === 'raw'}
              className={displayMode === 'raw' ? 'active' : ''}
              onClick={() => setDisplayMode('raw')}
            >
              原始分
            </button>
            <button
              type="button"
              aria-pressed={displayMode === 'percentage'}
              className={displayMode === 'percentage' ? 'active' : ''}
              onClick={() => setDisplayMode('percentage')}
            >
              得分率
            </button>
          </div>

          <button
            type="button"
            className="replay-page__fs-btn"
            onClick={() => void handleExportPoster()}
            disabled={points.length === 0 || exportingPoster}
            title="导出 2× 高清成长纪念长图"
            aria-label="导出长图"
          >
            <Download size={15} />
            <span className="replay-page__fs-btn-text">{exportingPoster ? '生成中…' : '导出长图'}</span>
          </button>

          <button
            type="button"
            className="replay-page__fs-btn"
            onClick={handlePrintReview}
            disabled={points.length === 0}
            title="A4 打印成长回顾"
            aria-label="A4 打印"
          >
            <Printer size={15} />
            <span className="replay-page__fs-btn-text">A4 打印</span>
          </button>

          <button
            type="button"
            className={`replay-page__fs-btn ${isFullscreen ? 'replay-page__fs-btn--active' : ''}`}
            onClick={() => void toggleFullscreenLandscape()}
            title={isFullscreen ? '退出全屏' : '全屏横屏展示'}
            aria-label={isFullscreen ? '退出全屏' : '全屏横屏展示'}
          >
            {isFullscreen ? <Minimize size={15} /> : <Maximize size={15} />}
            <span className="replay-page__fs-btn-text">{isFullscreen ? '退出全屏' : '全屏横屏'}</span>
          </button>
        </div>
      </header>

      {points.length === 0 ? (
        <main className="replay-page__empty">
          <BookOpenCheck size={48} />
          <h2>还没有{METRIC_LABELS[metric]}记录</h2>
          <p>请选择其他科目，或先在主页录入考试成绩。</p>
          <Link to="/" className="button button--primary">
            返回主页
          </Link>
        </main>
      ) : (
        <main className="replay-page__stage">
          {currentPoint && (
            <section className="replay-card">
              <div className="replay-card__header">
                <div className="replay-card__tags">
                  <span className="replay-card__date">{formatDate(currentPoint.examDate)}</span>
                  <span className="replay-card__kind">
                    {currentExam?.kind === 'comprehensive' ? '综合考试' : '单科测验'}
                    {currentExam?.term ? ` · ${currentExam.term}` : ''}
                  </span>
                  {milestone && (
                    <span className="replay-card__milestone">
                      <milestone.icon size={13} aria-hidden="true" />
                      <span>{milestone.text}</span>
                    </span>
                  )}
                </div>
                <h2 key={currentPoint.examId} className="replay-card__title replay-card__animated-value">{currentPoint.examName}</h2>
                {currentExam?.kind === 'comprehensive' && currentSubjectScores.length > 0 && (
                  <div key={`${currentPoint.examId}-subs`} className="replay-card__subjects replay-card__animated-value">
                    {currentSubjectScores.map((subj) => (
                      <span key={subj.id} className="replay-card__subject-chip">
                        <strong>{METRIC_LABELS[subj.subject as SubjectCode] ?? subj.subject}</strong>
                        <span>{subj.score ?? '—'}{subj.full_score ? `/${subj.full_score}` : ''}</span>
                        {subj.rank_value && <small>#{subj.rank_value}</small>}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="replay-card__stats">
                <div className="replay-card__stat-item">
                  <span className="replay-card__stat-label">
                    <TrendingUp size={13} aria-hidden="true" /> 成绩与得分率
                  </span>
                  <div key={`${currentPoint.examId}-${displayMode}-score`} className="replay-card__stat-main replay-card__animated-value">
                    <strong>
                      {currentPoint.score !== null
                        ? formatScore(currentPoint.score, currentPoint.maxScore)
                        : '未录入'}
                    </strong>
                    {currentPoint.scoreRate !== null && (
                      <small className="replay-card__rate-badge">
                        {currentPoint.scoreRate.toFixed(1)}%
                      </small>
                    )}
                  </div>
                  {currentPoint.scoreRateChange !== null && (
                    <span className={`replay-card__delta change-text change-text--${currentPoint.scoreRateChange > 0 ? 'up' : currentPoint.scoreRateChange < 0 ? 'down' : 'steady'}`}>
                      较上次 {signed(currentPoint.scoreRateChange, ' 个百分点')}
                    </span>
                  )}
                </div>

                <div className="replay-card__stat-item">
                  <span className="replay-card__stat-label">
                    <Trophy size={13} aria-hidden="true" /> 年级排名
                  </span>
                  <div key={`${currentPoint.examId}-rank`} className="replay-card__stat-main replay-card__animated-value">
                    <strong>
                      {currentPoint.rank !== null ? `第 ${currentPoint.rank} 名` : '未录入'}
                    </strong>
                    {topPercent !== null && (
                      <small className="replay-card__rate-badge">
                        前 {topPercent.toFixed(1)}%
                      </small>
                    )}
                  </div>
                  {currentPoint.rankChange !== null ? (
                    <span className={`replay-card__delta change-text change-text--${currentPoint.rankChange > 0 ? 'up' : currentPoint.rankChange < 0 ? 'down' : 'steady'}`}>
                      较上次 {currentPoint.rankChange > 0 ? `提升 ${currentPoint.rankChange} 名` : currentPoint.rankChange < 0 ? `后退 ${Math.abs(currentPoint.rankChange)} 名` : '持平'}
                    </span>
                  ) : currentPoint.participantCount ? (
                    <span className="replay-card__delta">共 {currentPoint.participantCount} 人参考</span>
                  ) : null}
                </div>
              </div>

              {queryClient && examIds.length > 0 && (
                <ReplayMemoriesBridge
                  studentId={studentId}
                  examIds={examIds}
                  currentExamId={currentPoint.examId}
                  profiles={profiles}
                  onLoaded={setMemories}
                />
              )}
            </section>
          )}

          <section className="replay-chart-stage">
            <ReactEChartsCore
              key={`${studentId}-${metric}-base`}
              echarts={echarts}
              option={baseOption}
              className="replay-chart-canvas"
              style={{ width: '100%', height: '100%' }}
              notMerge={false}
              lazyUpdate={true}
              onEvents={baseEvents}
            />

            {points.length > 0 && (
              <div
                ref={overlayRef}
                className="replay-chart-overlay"
                style={{
                  position: 'absolute',
                  inset: 0,
                  pointerEvents: 'none',
                  clipPath: `polygon(0 0, ${initialClipRight} 0, ${initialClipRight} 100%, 0 100%)`,
                  WebkitClipPath: `polygon(0 0, ${initialClipRight} 0, ${initialClipRight} 100%, 0 100%)`,
                }}
              >
                <ReactEChartsCore
                  key={`${studentId}-${metric}-overlay`}
                  echarts={echarts}
                  option={overlayOption}
                  className="replay-chart-canvas"
                  style={{ width: '100%', height: '100%' }}
                  notMerge={false}
                  lazyUpdate={true}
                />
              </div>
            )}
          </section>
        </main>
      )}

      {points.length > 0 && (
        <footer className="replay-dock">
          <div
            className={`replay-dock__scrubber ${isDragging ? 'replay-dock__scrubber--dragging' : ''}`}
            role="slider"
            tabIndex={0}
            aria-label="成长轨迹播放进度"
            aria-valuemin={1}
            aria-valuemax={Math.max(1, points.length)}
            aria-valuenow={safeIndex + 1}
            aria-valuetext={currentPoint ? `第 ${safeIndex + 1} 场：${currentPoint.examName} (${currentPoint.examDate})` : undefined}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
          >
            <div className="replay-dock__track" ref={trackRef}>
              <div
                ref={fillRef}
                className={`replay-dock__fill ${isPlaying || isDragging ? 'replay-dock__fill--continuous' : ''}`}
                style={{ width: percentForProgress(progressRef.current, points.length) }}
              />
              {points.length > 1 && (
                <div
                  ref={thumbRef}
                  className="replay-dock__thumb"
                  style={{ left: percentForProgress(progressRef.current, points.length) }}
                  aria-hidden="true"
                />
              )}
              {points.map((point, index) => {
                const isPassed = index <= safeIndex
                const isCurrent = index === safeIndex
                return (
                  <button
                    key={point.examId}
                    type="button"
                    className={`replay-dock__node ${isPassed ? 'replay-dock__node--passed' : ''} ${isCurrent ? 'replay-dock__node--current' : ''}`}
                    style={{
                      left: points.length > 1 ? `${(index / (points.length - 1)) * 100}%` : '50%',
                    }}
                    onClick={(e) => {
                      e.stopPropagation()
                      handleSeek(index)
                    }}
                    title={`${point.examName} (${point.examDate})`}
                    aria-label={`跳转到第 ${index + 1} 场：${point.examName}`}
                  >
                    <span className="replay-dock__tooltip">
                      {point.examDate.slice(5)} {point.examName}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="replay-dock__controls">
            <div className="replay-dock__group-left">
              <button
                type="button"
                className={`replay-dock__loop-btn ${isLoop ? 'replay-dock__loop-btn--active' : ''}`}
                onClick={() => setIsLoop((prev) => !prev)}
                title={isLoop ? '循环播放：已开启' : '循环播放：单次'}
                aria-pressed={isLoop}
              >
                <Repeat size={13} />
                <span>{isLoop ? '循环' : '单次'}</span>
              </button>

              <div className="replay-dock__speed-group" role="group" aria-label="播放速度">
                {[1, 1.5, 2].map((speed) => (
                  <button
                    key={speed}
                    type="button"
                    aria-pressed={playbackSpeed === speed}
                    className={`replay-dock__speed-btn ${playbackSpeed === speed ? 'replay-dock__speed-btn--active' : ''}`}
                    onClick={() => setPlaybackSpeed(speed)}
                  >
                    {speed}x
                  </button>
                ))}
              </div>
            </div>

            <div className="replay-dock__group-center">
              <button
                type="button"
                className="icon-button replay-dock__icon-btn"
                onClick={() => handleSeek(0)}
                disabled={safeIndex === 0}
                title="第一场 (Home)"
                aria-label="跳转至第一场"
              >
                <SkipBack size={16} />
              </button>
              <button
                type="button"
                className="icon-button replay-dock__icon-btn"
                onClick={() => handleSeek(Math.max(0, safeIndex - 1))}
                disabled={safeIndex === 0}
                title="上一场 (←)"
                aria-label="上一场"
              >
                <ChevronLeft size={18} />
              </button>
              <button
                type="button"
                className="button button--primary replay-dock__play-btn"
                onClick={() => {
                  if (points.length <= 1) return
                  if (safeIndex >= points.length - 1 && !isPlaying) {
                    setCurrentIndex(0)
                    applyVisualProgress(0)
                    setIsPlaying(true)
                  } else {
                    setIsPlaying((prev) => !prev)
                  }
                }}
                disabled={points.length <= 1}
                title={isPlaying ? '暂停 (空格)' : '播放 (空格)'}
                aria-label={isPlaying ? '暂停' : isAtEnd ? '重新播放' : '播放'}
              >
                {isPlaying ? <Pause size={17} /> : isAtEnd ? <RotateCcw size={17} /> : <Play size={17} />}
                <span>{isPlaying ? '暂停' : isAtEnd ? '重播' : '播放'}</span>
              </button>
              <button
                type="button"
                className="icon-button replay-dock__icon-btn"
                onClick={() => handleSeek(Math.min(points.length - 1, safeIndex + 1))}
                disabled={safeIndex >= points.length - 1}
                title="下一场 (→)"
                aria-label="下一场"
              >
                <ChevronRight size={18} />
              </button>
              <button
                type="button"
                className="icon-button replay-dock__icon-btn"
                onClick={() => handleSeek(points.length - 1)}
                disabled={safeIndex >= points.length - 1}
                title="最新一场 (End)"
                aria-label="跳转至最新一场"
              >
                <SkipForward size={16} />
              </button>
            </div>

            <div className="replay-dock__group-right">
              {isAtEnd && (displayMode === 'percentage' ? netRateChange !== null : netScoreChange !== null) ? (
                <span className="replay-dock__status-badge">
                  <Sparkles size={13} />
                  <span>
                    已播完全部 {points.length} 场（{METRIC_LABELS[metric]}
                    {displayMode === 'percentage'
                      ? ` ${signed(netRateChange!, ' 个百分点')}`
                      : ` ${signed(netScoreChange!, '分')}`}
                    ）
                  </span>
                </span>
              ) : (
                <span className="replay-dock__hint-text">按空格键暂停 · 方向键切换</span>
              )}
            </div>
          </div>
        </footer>
      )}

      {printSheetOpen && points.length > 0 && (
        <section className="print-review-sheet" aria-label="A4 成长回顾打印单">
          <header className="print-review-sheet__header">
            <div>
              <p className="print-review-sheet__eyebrow">OUR GROWTH JOURNAL · 成长轨迹手账</p>
              <h1>{selectedProfile?.display_name ?? '成员'}的{METRIC_LABELS[metric]}阶段回顾</h1>
              <p>共 {points.length} 场 · {points[0]?.examDate} ~ {points[points.length - 1]?.examDate}</p>
            </div>
            <span>打印日期：{new Date().toISOString().slice(0, 10)}</span>
          </header>
          <table className="print-review-sheet__table">
            <thead>
              <tr>
                <th>日期</th>
                <th>考试名称</th>
                <th>成绩</th>
                <th>得分率</th>
                <th>年级排名</th>
              </tr>
            </thead>
            <tbody>
              {points.map((point) => (
                <tr key={point.examId}>
                  <td>{point.examDate}</td>
                  <td>{point.examName}</td>
                  <td>{point.score !== null ? formatScore(point.score, point.maxScore) : '—'}</td>
                  <td>{point.scoreRate !== null ? `${point.scoreRate.toFixed(1)}%` : '—'}</td>
                  <td>{point.rank !== null ? `第 ${point.rank} 名` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  )
}
