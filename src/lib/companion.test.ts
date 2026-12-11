import { describe, expect, it } from 'vitest'
import type { Exam, Profile, SubjectScore } from '../types/domain'
import {
  buildDualTrackProgress,
  buildSubjectComplementarity,
  buildSubjectRoiQuadrant,
} from './companion'

const profiles: Profile[] = [
  { id: 'u1', display_name: '小芽', login_alias: 'sprout', color_key: 'sage' },
  { id: 'u2', display_name: '暖墨', login_alias: 'ink', color_key: 'peach' },
]

function makeExam(
  id: string,
  studentId: string,
  date: string,
  score: number,
  fullScore = 750,
  visibility: 'shared' | 'private' = 'shared',
): Exam {
  return {
    id,
    space_id: 'sp-1',
    student_id: studentId,
    title: `${studentId}-${date}`,
    exam_date: date,
    kind: 'comprehensive',
    primary_subject: null,
    total_score: score,
    total_full_score: fullScore,
    rank_value: null,
    participant_count: null,
    rank_scope: 'overall',
    visibility,
    academic_year: null,
    term: null,
    category: null,
    created_by: studentId,
    updated_by: studentId,
    version: 1,
    created_at: `${date}T08:00:00Z`,
    updated_at: `${date}T08:00:00Z`,
    deleted_at: null,
    deleted_by: null,
  }
}

function makeSubject(examId: string, subject: SubjectScore['subject'], score: number, full = 100): SubjectScore {
  return {
    id: `${examId}-${subject}`,
    exam_id: examId,
    subject,
    score,
    full_score: full,
    rank_value: null,
    participant_count: null,
  }
}

describe('companion analytics helpers', () => {
  it('normalizes each student relative to their own baseline without mixing students', () => {
    const exams = [
      makeExam('e1', 'u1', '2026-10-01', 600, 750), // 80.0%
      makeExam('e2', 'u1', '2026-11-01', 630, 750), // 84.0% (+4.0)
      makeExam('e3', 'u2', '2026-10-10', 300, 500), // 60.0% (different scale!)
      makeExam('e4', 'u2', '2026-11-12', 330, 500), // 66.0% (+6.0)
    ]

    const result = buildDualTrackProgress({
      profiles,
      exams,
      subjectScores: [],
      metric: 'total',
    })

    expect(result.series[0].baselineRate).toBe(80)
    expect(result.series[0].latestGain).toBe(4)
    expect(result.series[1].baselineRate).toBe(60)
    expect(result.series[1].latestGain).toBe(6)
    expect(result.companionSummary).toContain('双向正增长')
  })

  it('excludes private exams when sharedOnly is enabled', () => {
    const exams = [
      makeExam('e1', 'u1', '2026-10-01', 600, 750, 'shared'),
      makeExam('e2', 'u1', '2026-11-01', 700, 750, 'private'),
    ]

    const shared = buildDualTrackProgress({
      profiles,
      exams,
      subjectScores: [],
      metric: 'total',
      sharedOnly: true,
    })
    expect(shared.series[0].points).toHaveLength(1)
  })

  it('detects golden mentoring subject pairs from 6-subject radar means', () => {
    const exams = [
      makeExam('e1', 'u1', '2026-11-01', 600),
      makeExam('e2', 'u2', '2026-11-02', 560),
    ]
    const scores = [
      makeSubject('e1', 'math', 135, 150), // 90%
      makeSubject('e2', 'math', 105, 150), // 70% -> u1 mentor u2 (+20)
      makeSubject('e1', 'english', 105, 150), // 70%
      makeSubject('e2', 'english', 132, 150), // 88% -> u2 mentor u1 (+18)
      makeSubject('e1', 'physics', 85, 100),
      makeSubject('e2', 'physics', 84, 100), // dual strong
    ]

    const comp = buildSubjectComplementarity({ profiles, exams, subjectScores: scores })
    expect(comp.goldenMentors.map((g) => g.subject)).toEqual(['math', 'english'])
    expect(comp.goldenMentors[0].mentor.id).toBe('u1')
    expect(comp.goldenMentors[1].mentor.id).toBe('u2')
    expect(comp.dualStrongSubjects.map((d) => d.subject)).toContain('physics')
  })

  it('classifies subjects into ROI quadrants and prioritizes rebound/breakthrough subjects', () => {
    const exams = [
      makeExam('e1', 'u1', '2026-10-01', 600),
      makeExam('e2', 'u1', '2026-11-01', 610),
    ]
    const scores = [
      makeSubject('e1', 'chinese', 120, 150), // 80%
      makeSubject('e2', 'chinese', 120, 150), // 80%, vol 0 -> stable
      makeSubject('e1', 'physics', 55, 100), // 55%
      makeSubject('e2', 'physics', 75, 100), // 75% -> mean 65, vol 10 -> breakthrough
    ]

    const roi = buildSubjectRoiQuadrant(exams, scores)
    const chinese = roi.points.find((p) => p.subject === 'chinese')
    const physics = roi.points.find((p) => p.subject === 'physics')
    expect(chinese?.quadrant).toBe('stable')
    expect(physics?.quadrant).toBe('breakthrough')
    expect(roi.topPriority?.subject).toBe('physics')
  })
})
