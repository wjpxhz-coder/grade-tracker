import { SUBJECT_LABELS } from './constants'
import {
  deriveTrendPoints,
  SUBJECT_CODES,
  toTrendRecords,
  type SubjectCode,
  type TrendMetric,
  type TrendPoint,
} from './score'
import type { Exam, Profile, SubjectScore } from '../types/domain'

export interface DualTrackPoint {
  examId: string
  examName: string
  examDate: string
  scoreRate: number
  gainFromBaseline: number
}

export interface DualTrackSeries {
  profile: Profile
  baselineRate: number | null
  latestGain: number | null
  points: DualTrackPoint[]
}

export interface DualTrackResult {
  series: DualTrackSeries[]
  dates: string[]
  companionSummary: string
}

export interface RadarSubjectPair {
  subject: SubjectCode
  label: string
  rates: Record<string, number | null>
  sampleCounts: Record<string, number>
  diff: number | null
  leaderProfileId: string | null
  partnerRole: 'mentor_a_to_b' | 'mentor_b_to_a' | 'dual_strong' | 'joint_focus' | 'single_only'
}

export interface ComplementarityResult {
  subjects: RadarSubjectPair[]
  goldenMentors: Array<{
    mentor: Profile
    learner: Profile
    subject: SubjectCode
    label: string
    mentorRate: number
    learnerRate: number
    gap: number
  }>
  jointFocusSubjects: Array<{ subject: SubjectCode; label: string; avgRate: number }>
  dualStrongSubjects: Array<{ subject: SubjectCode; label: string; minRate: number }>
}

export type RoiQuadrantKey = 'stable' | 'rebound' | 'breakthrough' | 'foundation'

export interface SubjectRoiPoint {
  subject: SubjectCode
  label: string
  meanRate: number
  volatility: number
  bestRate: number
  latestRate: number
  roomToGain: number
  reboundPotential: number
  sampleCount: number
  quadrant: RoiQuadrantKey
  quadrantLabel: string
  advice: string
}

export interface SubjectRoiSummary {
  points: SubjectRoiPoint[]
  xThreshold: number
  yThreshold: number
  topPriority: SubjectRoiPoint | null
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

export function buildDualTrackProgress(options: {
  profiles: readonly Profile[]
  exams: readonly Exam[]
  subjectScores: readonly SubjectScore[]
  metric: TrendMetric
  windowDays?: number | null
  sharedOnly?: boolean
  now?: Date
}): DualTrackResult {
  const cutoffDate = options.windowDays && options.windowDays > 0
    ? new Date((options.now ?? new Date()).getTime() - options.windowDays * 86_400_000).toISOString().slice(0, 10)
    : null

  const filteredExams = options.exams.filter((exam) => {
    if (options.sharedOnly && exam.visibility !== 'shared') return false
    if (cutoffDate && exam.exam_date < cutoffDate) return false
    return true
  })

  const dateSet = new Set<string>()
  const series: DualTrackSeries[] = options.profiles.map((profile) => {
    // Isolate per-student exams before calling deriveTrendPoints to avoid cross-student interpolation.
    const studentExams = filteredExams.filter((exam) => exam.student_id === profile.id)
    const trendPoints = deriveTrendPoints(
      toTrendRecords(studentExams, options.subjectScores),
      options.metric,
    ).filter((pt): pt is TrendPoint & { scoreRate: number } => pt.scoreRate !== null)

    if (trendPoints.length === 0) {
      return { profile, baselineRate: null, latestGain: null, points: [] }
    }

    const baselineRate = round1(trendPoints[0].scoreRate)
    const points: DualTrackPoint[] = trendPoints.map((pt) => {
      dateSet.add(pt.examDate)
      return {
        examId: pt.examId,
        examName: pt.examName,
        examDate: pt.examDate,
        scoreRate: round1(pt.scoreRate),
        gainFromBaseline: round1(pt.scoreRate - baselineRate),
      }
    })
    return {
      profile,
      baselineRate,
      latestGain: points[points.length - 1]?.gainFromBaseline ?? null,
      points,
    }
  })

  const dates = [...dateSet].sort((a, b) => a.localeCompare(b))
  const activeTracks = series.filter((s) => s.points.length >= 2 && s.latestGain !== null)
  let companionSummary = '两人各自以本段首场成绩作为 0 起跑线，对比相对自己基线的净进步（不被绝对分差异干扰）。'
  if (activeTracks.length === 2) {
    const [a, b] = activeTracks
    if (a.latestGain! >= 0 && b.latestGain! >= 0) {
      companionSummary = `双向正增长！${a.profile.display_name} 较基线 +${a.latestGain!.toFixed(1)} 个点，${b.profile.display_name} 较基线 +${b.latestGain!.toFixed(1)} 个点，步调同频稳步上扬。`
    } else {
      const rising = a.latestGain! >= b.latestGain! ? a : b
      companionSummary = `${rising.profile.display_name} 近期相对自身基线领先 ${rising.latestGain! >= 0 ? '+' : ''}${rising.latestGain!.toFixed(1)} 个百分点，彼此节奏互补。`
    }
  }

  return { series, dates, companionSummary }
}

export function buildSubjectComplementarity(options: {
  profiles: readonly Profile[]
  exams: readonly Exam[]
  subjectScores: readonly SubjectScore[]
  sharedOnly?: boolean
  recentLimit?: number
}): ComplementarityResult {
  const recentLimit = options.recentLimit ?? 5
  const filteredExams = options.sharedOnly
    ? options.exams.filter((exam) => exam.visibility === 'shared')
    : options.exams

  const perProfileSubjectMean = new Map<string, Map<SubjectCode, { rate: number | null; count: number }>>()
  for (const profile of options.profiles) {
    const studentExams = filteredExams.filter((exam) => exam.student_id === profile.id)
    const records = toTrendRecords(studentExams, options.subjectScores)
    const map = new Map<SubjectCode, { rate: number | null; count: number }>()
    for (const subject of SUBJECT_CODES) {
      const pts = deriveTrendPoints(records, subject)
        .filter((p): p is TrendPoint & { scoreRate: number } => p.scoreRate !== null)
        .slice(-recentLimit)
      if (!pts.length) {
        map.set(subject, { rate: null, count: 0 })
      } else {
        const avg = pts.reduce((sum, p) => sum + p.scoreRate, 0) / pts.length
        map.set(subject, { rate: round1(avg), count: pts.length })
      }
    }
    perProfileSubjectMean.set(profile.id, map)
  }

  const first = options.profiles[0]
  const second = options.profiles[1]
  const goldenMentors: ComplementarityResult['goldenMentors'] = []
  const jointFocusSubjects: ComplementarityResult['jointFocusSubjects'] = []
  const dualStrongSubjects: ComplementarityResult['dualStrongSubjects'] = []

  const subjects: RadarSubjectPair[] = SUBJECT_CODES.map((subject) => {
    const rates: Record<string, number | null> = {}
    const sampleCounts: Record<string, number> = {}
    for (const profile of options.profiles) {
      const entry = perProfileSubjectMean.get(profile.id)?.get(subject)
      rates[profile.id] = entry?.rate ?? null
      sampleCounts[profile.id] = entry?.count ?? 0
    }

    const r1 = first ? rates[first.id] : null
    const r2 = second ? rates[second.id] : null
    let diff: number | null = null
    let leaderProfileId: string | null = null
    let partnerRole: RadarSubjectPair['partnerRole'] = 'single_only'

    if (first && second && r1 !== null && r2 !== null) {
      diff = round1(Math.abs(r1 - r2))
      leaderProfileId = r1 >= r2 ? first.id : second.id
      if (r1 - r2 >= 5 && r1 >= 72) {
        partnerRole = 'mentor_a_to_b'
        goldenMentors.push({
          mentor: first,
          learner: second,
          subject,
          label: SUBJECT_LABELS[subject],
          mentorRate: r1,
          learnerRate: r2,
          gap: round1(r1 - r2),
        })
      } else if (r2 - r1 >= 5 && r2 >= 72) {
        partnerRole = 'mentor_b_to_a'
        goldenMentors.push({
          mentor: second,
          learner: first,
          subject,
          label: SUBJECT_LABELS[subject],
          mentorRate: r2,
          learnerRate: r1,
          gap: round1(r2 - r1),
        })
      } else if (r1 >= 80 && r2 >= 80) {
        partnerRole = 'dual_strong'
        dualStrongSubjects.push({ subject, label: SUBJECT_LABELS[subject], minRate: Math.min(r1, r2) })
      } else {
        partnerRole = 'joint_focus'
        jointFocusSubjects.push({ subject, label: SUBJECT_LABELS[subject], avgRate: round1((r1 + r2) / 2) })
      }
    }

    return {
      subject,
      label: SUBJECT_LABELS[subject],
      rates,
      sampleCounts,
      diff,
      leaderProfileId,
      partnerRole,
    }
  })

  goldenMentors.sort((a, b) => b.gap - a.gap)
  return { subjects, goldenMentors, jointFocusSubjects, dualStrongSubjects }
}

const QUADRANT_COPY: Record<RoiQuadrantKey, { label: string; advice: string }> = {
  rebound: { label: '反弹红利科', advice: '历史证明能考更高但波动偏大，规范审题/计算即可快速稳回收益' },
  breakthrough: { label: '冲刺突破科', advice: '距离满分空间大且有波动，优先攻克高频失分点性价比极高' },
  stable: { label: '稳定基本盘', advice: '均分高且波动极小，保持日常保温手感即可放心压阵' },
  foundation: { label: '夯实基础科', advice: '目前发挥平稳偏保守，适合系统补一轮核心概念与中档题模板' },
}

export function buildSubjectRoiQuadrant(
  exams: readonly Exam[],
  subjectScores: readonly SubjectScore[],
): SubjectRoiSummary {
  const records = toTrendRecords(exams, subjectScores)
  const raw: Array<Omit<SubjectRoiPoint, 'quadrant' | 'quadrantLabel' | 'advice'>> = []

  for (const subject of SUBJECT_CODES) {
    const pts = deriveTrendPoints(records, subject)
      .filter((pt): pt is TrendPoint & { scoreRate: number } => pt.scoreRate !== null)
    if (!pts.length) continue
    const rates = pts.map((p) => p.scoreRate)
    const mean = rates.reduce((a, b) => a + b, 0) / rates.length
    const variance = rates.reduce((sum, val) => sum + (val - mean) ** 2, 0) / rates.length
    const stdDev = Math.sqrt(variance)
    const best = Math.max(...rates)
    const latest = rates[rates.length - 1]
    raw.push({
      subject,
      label: SUBJECT_LABELS[subject],
      meanRate: round1(mean),
      volatility: round1(stdDev),
      bestRate: round1(best),
      latestRate: round1(latest),
      roomToGain: round1(Math.max(0, 100 - mean)),
      reboundPotential: round1(Math.max(0, best - mean)),
      sampleCount: pts.length,
    })
  }

  if (raw.length === 0) {
    return { points: [], xThreshold: 75, yThreshold: 4, topPriority: null }
  }

  const xThreshold = round1(
    Math.min(88, Math.max(60, raw.reduce((s, item) => s + item.meanRate, 0) / raw.length)),
  )
  const nonZeroVols = raw.map((item) => item.volatility).filter((v) => v > 0)
  const yThreshold = nonZeroVols.length
    ? round1(Math.max(3, nonZeroVols.reduce((s, v) => s + v, 0) / nonZeroVols.length))
    : 4

  const points: SubjectRoiPoint[] = raw.map((item) => {
    const highMean = item.meanRate >= xThreshold
    const highVol = item.volatility >= yThreshold
    const quadrant: RoiQuadrantKey =
      highMean && !highVol ? 'stable'
        : highMean && highVol ? 'rebound'
          : !highMean && highVol ? 'breakthrough'
            : 'foundation'
    return {
      ...item,
      quadrant,
      quadrantLabel: QUADRANT_COPY[quadrant].label,
      advice: QUADRANT_COPY[quadrant].advice,
    }
  })

  const priorityRank = (pt: SubjectRoiPoint) => {
    const quadrantWeight = pt.quadrant === 'breakthrough' ? 3 : pt.quadrant === 'rebound' ? 2 : pt.quadrant === 'foundation' ? 1 : 0
    return quadrantWeight * 100 + pt.roomToGain + pt.reboundPotential
  }
  const topPriority = [...points].sort((a, b) => priorityRank(b) - priorityRank(a))[0] ?? null

  return { points, xThreshold, yThreshold, topPriority }
}
