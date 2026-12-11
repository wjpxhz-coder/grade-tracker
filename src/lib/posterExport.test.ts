import { describe, expect, it } from 'vitest'
import type { Exam, ExamNote, ExamStamp, SubjectScore } from '../types/domain'
import type { TrendPoint } from './score'
import { buildExamReviewPosterModel, buildReplayPosterModel } from './posterExport'

describe('posterExport model builders', () => {
  it('builds replay poster model with net change and companion stamps', () => {
    const points: TrendPoint[] = [
      {
        examId: 'e1',
        examName: '一模',
        examDate: '2026-10-01',
        score: 600,
        maxScore: 750,
        scoreRate: 80,
        rank: 60,
        participantCount: 1400,
        rankPercentile: 95.7,
        scoreChange: null,
        scoreRateChange: null,
        rankChange: null,
        rankPercentileChange: null,
      },
      {
        examId: 'e2',
        examName: '二模',
        examDate: '2026-11-15',
        score: 630,
        maxScore: 750,
        scoreRate: 84,
        rank: 42,
        participantCount: 1400,
        rankPercentile: 97,
        scoreChange: 30,
        scoreRateChange: 4,
        rankChange: 18,
        rankPercentileChange: 1.3,
      },
    ]
    const stamps: ExamStamp[] = [{
      id: 'st-1',
      exam_id: 'e2',
      author_id: 'u2',
      stamp_type: 'rocket',
      message: '太稳啦！',
      created_at: '2026-11-16T00:00:00Z',
      updated_at: '2026-11-16T00:00:00Z',
    }]
    const notes: ExamNote[] = [{
      id: 'n-1',
      exam_id: 'e2',
      author_id: 'u1',
      content: '今天解答题节奏好很多。',
      created_at: '2026-11-15T12:00:00Z',
      updated_at: '2026-11-15T12:00:00Z',
      deleted_at: null,
    }]

    const model = buildReplayPosterModel({
      studentName: '小芽',
      accentKey: 'sage',
      metricLabel: '总成绩',
      points,
      stamps,
      notes,
      now: new Date('2026-12-11T00:00:00Z'),
    })

    expect(model.title).toBe('小芽的总成绩成长纪念')
    expect(model.latestStats[2].value).toBe('+4.0 个点')
    expect(model.stampLines[0]).toContain('稳步跃升')
    expect(model.noteSnippet).toContain('解答题节奏')
    expect(model.footerDate).toBe('2026-12-11')
  })

  it('builds single-exam review poster model cleanly', () => {
    const exam: Exam = {
      id: 'e1',
      space_id: 'sp-1',
      student_id: 'u1',
      title: '期中测试',
      exam_date: '2026-11-05',
      kind: 'comprehensive',
      primary_subject: null,
      total_score: 640,
      total_full_score: 750,
      rank_value: 25,
      participant_count: 1400,
      rank_scope: 'overall',
      visibility: 'shared',
      academic_year: null,
      term: null,
      category: '期中',
      created_by: 'u1',
      updated_by: 'u1',
      version: 1,
      created_at: '2026-11-05T08:00:00Z',
      updated_at: '2026-11-05T08:00:00Z',
      deleted_at: null,
      deleted_by: null,
    }
    const scores: SubjectScore[] = [
      { id: 's1', exam_id: 'e1', subject: 'math', score: 138, full_score: 150, rank_value: 15, participant_count: 1400 },
    ]
    const model = buildExamReviewPosterModel({
      exam,
      ownerName: '暖墨',
      accentKey: 'peach',
      scores,
      stamps: [],
      notes: [],
      comparableText: '+2.3 个百分点',
      now: new Date('2026-12-11T00:00:00Z'),
    })

    expect(model.title).toBe('期中测试')
    expect(model.subjects[0].label).toBe('数学')
    expect(model.comparableText).toBe('+2.3 个百分点')
  })
})
