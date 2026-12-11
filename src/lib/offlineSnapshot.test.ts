import { beforeEach, describe, expect, it } from 'vitest'
import {
  buildOfflineExamDetails,
  clearOfflineSnapshots,
  getOfflineSnapshotMeta,
  loadOfflineSnapshot,
  saveOfflineSnapshot,
  type OfflineSpaceSnapshot,
} from './offlineSnapshot'

function createSnapshot(userId: string, examTitle: string): OfflineSpaceSnapshot {
  return {
    schemaVersion: 1,
    userId,
    savedAt: '2026-12-11T12:00:00.000Z',
    profile: { id: userId, display_name: userId === 'u1' ? '小芽' : '暖墨', login_alias: userId, color_key: 'sage' },
    membership: { space_id: 'space-1', user_id: userId },
    spaceSettings: {
      id: 'space-1',
      name: '我们的成绩手账',
      default_participant_count: 1400,
      default_subject_full_scores: { chinese: 150, math: 150, english: 150, biology: 100, chemistry: 100, physics: 100 },
    },
    profiles: [{ id: userId, display_name: '小芽', login_alias: userId, color_key: 'sage' }],
    exams: [
      {
        id: 'exam-1',
        space_id: 'space-1',
        student_id: userId,
        title: examTitle,
        exam_date: '2026-12-01',
        kind: 'comprehensive',
        primary_subject: null,
        total_score: 620,
        total_full_score: 750,
        rank_value: 35,
        participant_count: 1400,
        rank_scope: 'overall',
        visibility: 'private',
        academic_year: null,
        term: null,
        category: null,
        created_by: userId,
        updated_by: userId,
        version: 1,
        created_at: '2026-12-01T10:00:00Z',
        updated_at: '2026-12-01T10:00:00Z',
        deleted_at: null,
        deleted_by: null,
      },
    ],
    subjectScores: [
      { id: 's1', exam_id: 'exam-1', subject: 'math', score: 132, full_score: 150, rank_value: 20, participant_count: 1400 },
    ],
    notes: [
      {
        id: 'n1',
        exam_id: 'exam-1',
        author_id: userId,
        parent_note_id: null,
        content: '离线心得测试',
        created_at: '2026-12-01T11:00:00Z',
        updated_at: '2026-12-01T11:00:00Z',
        deleted_at: null,
      },
    ],
    stamps: [
      {
        id: 'st1',
        exam_id: 'exam-1',
        author_id: userId,
        stamp_type: 'star',
        message: '稳扎稳打',
        created_at: '2026-12-01T12:00:00Z',
        updated_at: '2026-12-01T12:00:00Z',
      },
    ],
    goals: [],
    countdowns: [],
  }
}

describe('offlineSnapshot', () => {
  beforeEach(async () => {
    await clearOfflineSnapshots()
  })

  it('persists, isolates per-user snapshots, and builds offline exam details', async () => {
    await saveOfflineSnapshot(createSnapshot('u1', '高三一模'))
    await saveOfflineSnapshot(createSnapshot('u2', '高三二模'))

    const loadedU1 = await loadOfflineSnapshot('u1')
    const loadedDefault = await loadOfflineSnapshot()
    expect(loadedU1?.exams[0].title).toBe('高三一模')
    expect(loadedDefault?.userId).toBe('u2')
    expect(await loadOfflineSnapshot('u-missing')).toBeNull()

    const meta = await getOfflineSnapshotMeta('u1')
    expect(meta).toEqual({
      userId: 'u1',
      savedAt: '2026-12-11T12:00:00.000Z',
      examCount: 1,
      noteCount: 1,
    })

    const detail = buildOfflineExamDetails(loadedU1!, 'exam-1')
    expect(detail?.title).toBe('高三一模')
    expect(detail?.subject_scores).toHaveLength(1)
    expect(detail?.exam_notes).toHaveLength(1)
    expect(detail?.stamps).toHaveLength(1)
    expect(detail?.attachments).toEqual([])
  })

  it('wipes all snapshots on sign-out / cache clear', async () => {
    await saveOfflineSnapshot(createSnapshot('u1', '高三一模'))
    expect(await loadOfflineSnapshot('u1')).not.toBeNull()

    await clearOfflineSnapshots()
    expect(await loadOfflineSnapshot('u1')).toBeNull()
    expect(await loadOfflineSnapshot()).toBeNull()
  })
})
