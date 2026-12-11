import type { EChartsOption } from 'echarts'
import { LineChart, RadarChart } from 'echarts/charts'
import { GridComponent, LegendComponent, RadarComponent, TooltipComponent } from 'echarts/components'
import * as echarts from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import ReactEChartsCoreImport from 'echarts-for-react/lib/core'
import { Award, Flame, HeartHandshake, LockKeyhole, Radar, TrendingUp, Users } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useAuth } from '../contexts/AuthContext'
import { useTheme } from '../contexts/ThemeContext'
import { useExamData } from '../hooks/useExamData'
import { buildDualTrackProgress, buildSubjectComplementarity } from '../lib/companion'
import { unwrapDefaultExport } from '../lib/module'
import { SUBJECT_CODES, type TrendMetric } from '../lib/score'
import { ErrorState } from './ErrorState'
import { PageSkeleton } from './PageSkeleton'
import { METRIC_LABELS } from './TrendCharts'

echarts.use([LineChart, RadarChart, GridComponent, RadarComponent, TooltipComponent, LegendComponent, CanvasRenderer])

const ReactEChartsCore = unwrapDefaultExport<typeof ReactEChartsCoreImport>(ReactEChartsCoreImport)

const WINDOW_OPTIONS: Array<{ label: string; days: number | null }> = [
  { label: '近 90 天', days: 90 },
  { label: '近半年', days: 180 },
  { label: '全部记录', days: null },
]

export function CompanionSection() {
  const { profiles } = useAuth()
  const { resolvedTheme } = useTheme()
  const { exams, subjectScores, isLoading, error, refetch } = useExamData(undefined)

  const [metric, setMetric] = useState<TrendMetric>('total')
  const [windowDays, setWindowDays] = useState<number | null>(null)
  const [sharedOnly, setSharedOnly] = useState(true)

  const orderedProfiles = useMemo(() => {
    const list = [...profiles]
    list.sort((a, b) => (a.color_key === 'sage' ? -1 : b.color_key === 'sage' ? 1 : 0))
    return list
  }, [profiles])

  const dualTrack = useMemo(
    () =>
      buildDualTrackProgress({
        profiles: orderedProfiles,
        exams,
        subjectScores,
        metric,
        windowDays,
        sharedOnly,
      }),
    [exams, metric, orderedProfiles, sharedOnly, subjectScores, windowDays],
  )

  const complementarity = useMemo(
    () =>
      buildSubjectComplementarity({
        profiles: orderedProfiles,
        exams,
        subjectScores,
        sharedOnly,
      }),
    [exams, orderedProfiles, sharedOnly, subjectScores],
  )

  const palette = useMemo(
    () =>
      resolvedTheme === 'dark'
        ? { sage: '#82af97', peach: '#e19b7d', muted: '#aeb9b1', line: '#313a35', split: '#25302a', tooltip: 'rgba(23,30,26,.98)', ink: '#eef3ef' }
        : { sage: '#3f6e5a', peach: '#a65f46', muted: '#58655d', line: '#d8ded9', split: '#e9ede9', tooltip: 'rgba(255,254,251,.98)', ink: '#17231d' },
    [resolvedTheme],
  )

  const colorForProfile = (colorKey: string, idx: number) =>
    colorKey === 'peach' ? palette.peach : colorKey === 'sage' ? palette.sage : idx === 0 ? palette.sage : palette.peach

  const dualTrackOption = useMemo<EChartsOption | null>(() => {
    const hasPoints = dualTrack.series.some((s) => s.points.length > 0)
    if (!hasPoints) return null

    const seriesData = dualTrack.series.map((s, idx) => {
      const color = colorForProfile(s.profile.color_key, idx)
      return {
        name: `${s.profile.display_name}${s.baselineRate !== null ? ` (基线 ${s.baselineRate.toFixed(1)}%)` : ''}`,
        type: 'line' as const,
        smooth: 0.25,
        connectNulls: true,
        symbol: idx === 0 ? ('circle' as const) : ('diamond' as const),
        symbolSize: 9,
        lineStyle: { width: 2.8, color },
        itemStyle: { color },
        data: s.points.map((p) => ({
          value: [p.examDate, p.gainFromBaseline],
          examName: p.examName,
          scoreRate: p.scoreRate,
        })),
      }
    })

    return {
      tooltip: {
        trigger: 'axis',
        renderMode: 'richText',
        confine: true,
        backgroundColor: palette.tooltip,
        borderColor: palette.line,
        textStyle: { color: palette.ink },
        formatter: (raw) => {
          const list = Array.isArray(raw) ? raw : [raw]
          const lines: string[] = []
          list.forEach((item) => {
            const p = item as { seriesName?: string; value?: [string, number]; data?: { examName?: string; scoreRate?: number } }
            const date = p.value?.[0] ?? ''
            const gain = p.value?.[1] ?? 0
            if (!lines.length && date) lines.push(date)
            lines.push(
              `${p.seriesName ?? ''}：${gain >= 0 ? '+' : ''}${gain.toFixed(1)} 个点${p.data?.scoreRate !== undefined ? `（${p.data.scoreRate.toFixed(1)}% · ${p.data.examName ?? ''}）` : ''}`,
            )
          })
          return lines.join('\n')
        },
      },
      legend: { top: 4, itemGap: 18, textStyle: { color: palette.muted } },
      grid: { left: 52, right: 24, top: 58, bottom: 32 },
      xAxis: {
        type: 'time',
        axisLabel: { color: palette.muted },
        axisLine: { lineStyle: { color: palette.line } },
      },
      yAxis: {
        type: 'value',
        name: '相对基线净变化 (点)',
        nameGap: 16,
        nameTextStyle: { color: palette.muted, align: 'left' },
        axisLabel: {
          color: palette.muted,
          formatter: (val: number) => `${val > 0 ? '+' : ''}${val}`,
        },
        splitLine: { lineStyle: { color: palette.split } },
      },
      series: seriesData,
    }
  }, [dualTrack.series, palette])

  const radarOption = useMemo<EChartsOption | null>(() => {
    const activeProfiles = orderedProfiles.filter((p) =>
      complementarity.subjects.some((s) => s.rates[p.id] !== null),
    )
    if (activeProfiles.length === 0) return null

    return {
      tooltip: {
        trigger: 'item',
        renderMode: 'richText',
        backgroundColor: palette.tooltip,
        borderColor: palette.line,
        textStyle: { color: palette.ink },
      },
      legend: {
        top: 4,
        data: activeProfiles.map((p) => p.display_name),
        textStyle: { color: palette.muted },
      },
      radar: {
        center: ['50%', '56%'],
        radius: '64%',
        indicator: complementarity.subjects.map((s) => ({ name: s.label, max: 100, min: 0 })),
        axisName: { color: palette.ink, fontSize: 12, fontWeight: 600 },
        splitLine: { lineStyle: { color: palette.split } },
        splitArea: { areaStyle: { color: ['transparent', resolvedTheme === 'dark' ? 'rgba(255,255,255,0.02)' : 'rgba(23,35,29,0.02)'] } },
        axisLine: { lineStyle: { color: palette.line } },
      },
      series: [
        {
          type: 'radar',
          data: activeProfiles.map((profile, idx) => {
            const color = colorForProfile(profile.color_key, idx)
            return {
              name: profile.display_name,
              value: complementarity.subjects.map((s) => s.rates[profile.id] ?? 0),
              lineStyle: { width: 2.5, color },
              itemStyle: { color },
              areaStyle: { color, opacity: 0.14 },
            }
          }),
        },
      ],
    }
  }, [complementarity.subjects, orderedProfiles, palette, resolvedTheme])

  if (isLoading) return <PageSkeleton variant="dashboard" label="正在并肩整理双人陪伴视图…" />
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />

  return (
    <section className="companion-workspace" aria-label="双人同频与互补分析">
      <div className="panel companion-controls">
        <div className="companion-controls__row">
          <div className="companion-controls__intro">
            <p className="eyebrow">非内卷双人视角</p>
            <h2>同频进步曲线 · 各自超越昨天的自己</h2>
            <p className="companion-controls__summary">{dualTrack.companionSummary}</p>
          </div>
          <div className="companion-controls__filters">
            <div className="segmented segmented--small" role="group" aria-label="时间范围">
              {WINDOW_OPTIONS.map((w) => (
                <button
                  key={w.label}
                  type="button"
                  aria-pressed={windowDays === w.days}
                  className={windowDays === w.days ? 'active' : ''}
                  onClick={() => setWindowDays(w.days)}
                >
                  {w.label}
                </button>
              ))}
            </div>
            <label className="letter-privacy-toggle">
              <input
                type="checkbox"
                checked={sharedOnly}
                onChange={(e) => setSharedOnly(e.target.checked)}
              />
              <span>仅看双方可见考试（<Users size={13} /> / 取消勾选可纳入自己的<LockKeyhole size={12} />私密记录）</span>
            </label>
          </div>
        </div>

        <div className="metric-tabs" role="tablist" aria-label="同频对比科目">
          {(['total', ...SUBJECT_CODES] as TrendMetric[]).map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={metric === item}
              onClick={() => setMetric(item)}
            >
              {METRIC_LABELS[item]}
            </button>
          ))}
        </div>

        <div className="companion-stat-pills">
          {dualTrack.series.map((s, idx) => (
            <div className="companion-stat-pill" key={s.profile.id}>
              <span
                className="companion-dot"
                style={{ background: colorForProfile(s.profile.color_key, idx) }}
                aria-hidden="true"
              />
              <strong>{s.profile.display_name}</strong>
              {s.baselineRate !== null ? (
                <span>
                  基线 {s.baselineRate.toFixed(1)}% → 最新变化{' '}
                  <b>
                    {s.latestGain! >= 0 ? '+' : ''}
                    {s.latestGain!.toFixed(1)} 个点
                  </b>
                  （共 {s.points.length} 场）
                </span>
              ) : (
                <span>当前范围暂无数据</span>
              )}
            </div>
          ))}
        </div>

        {dualTrackOption ? (
          <ReactEChartsCore
            echarts={echarts}
            option={dualTrackOption}
            className="companion-chart"
            style={{ height: 320 }}
            notMerge={true}
          />
        ) : (
          <p className="muted-copy">所选周期与科目下暂无可对齐曲线的记录。</p>
        )}
      </div>

      <div className="companion-radar-grid">
        <section className="panel companion-radar-panel" aria-labelledby="companion-radar-title">
          <div className="section-heading">
            <div>
              <p className="eyebrow">六科画像</p>
              <h2 id="companion-radar-title"><Radar size={18} aria-hidden="true" /> 强弱科互补雷达</h2>
            </div>
          </div>
          {radarOption ? (
            <ReactEChartsCore
              echarts={echarts}
              option={radarOption}
              className="companion-chart"
              style={{ height: 330 }}
              notMerge={true}
            />
          ) : (
            <p className="muted-copy">录入分科成绩后，系统会自动绘出双方六科雷达。</p>
          )}
        </section>

        <section className="panel companion-pairs-panel" aria-labelledby="companion-pairs-title">
          <div className="section-heading">
            <div>
              <p className="eyebrow">黄金结对建议</p>
              <h2 id="companion-pairs-title"><HeartHandshake size={18} aria-hidden="true" /> 互相讲题分工卡</h2>
            </div>
          </div>

          {complementarity.goldenMentors.length > 0 ? (
            <ul className="golden-pair-cards">
              {complementarity.goldenMentors.map((pair) => (
                <li key={`${pair.mentor.id}-${pair.subject}`} className="golden-pair-card">
                  <div className="golden-pair-card__head">
                    <strong>{pair.label}</strong>
                    <span>分差 {pair.gap.toFixed(1)} 个点</span>
                  </div>
                  <p>
                    <TrendingUp size={14} aria-hidden="true" />
                    <span>
                      建议 <b>{pair.mentor.display_name}</b>（近期均率 {pair.mentorRate.toFixed(1)}%）带着{' '}
                      <b>{pair.learner.display_name}</b>（{pair.learnerRate.toFixed(1)}%）一起过错题思路
                    </span>
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted-copy">双方六科近期得分率节奏非常接近，还没有显著单科分差；适合同步刷题对答案！</p>
          )}

          {complementarity.dualStrongSubjects.length > 0 ? (
            <div className="companion-tags-block">
              <strong><Award size={14} aria-hidden="true" /> 双强稳阵科目</strong>
              <div className="ai-chip-row">
                {complementarity.dualStrongSubjects.map((item) => (
                  <span key={item.subject} className="ai-chip ai-chip--type">
                    {item.label}（均稳 80%+）
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          {complementarity.jointFocusSubjects.length > 0 ? (
            <div className="companion-tags-block">
              <strong><Flame size={14} aria-hidden="true" /> 携手攻坚科目</strong>
              <div className="ai-chip-row">
                {complementarity.jointFocusSubjects.map((item) => (
                  <span key={item.subject} className="ai-chip">
                    {item.label}（联手均率 {item.avgRate.toFixed(1)}%）
                  </span>
                ))}
              </div>
            </div>
          ) : null}
        </section>
      </div>
    </section>
  )
}
