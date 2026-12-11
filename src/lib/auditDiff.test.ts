import { describe, expect, it } from 'vitest'
import type { SpaceActivityItem } from '../types/domain'
import { coalesceSpaceActivity, describeAuditEvent, extractAuditFieldDiffs } from './auditDiff'

describe('auditDiff helpers', () => {
  it('extracts field-level diffs for exam updates and normalizes numeric formatting', () => {
    const diffs = extractAuditFieldDiffs({
      entity_type: 'exam',
      action: 'update',
      changes: {
        old: { total_score: 560, rank_value: 45, visibility: 'shared', title: '一模' },
        new: { total_score: '560.00', rank_value: 32, visibility: 'private', title: '高三一模' },
      },
    })

    expect(diffs).toHaveLength(3)
    expect(diffs.find((d) => d.field === 'rank_value')).toEqual({
      field: 'rank_value',
      label: '年级排名',
      before: '45',
      after: '32',
    })
    expect(diffs.find((d) => d.field === 'visibility')).toEqual({
      field: 'visibility',
      label: '可见范围',
      before: '双方可见',
      after: '仅自己可见',
    })
  })

  it('formats subject score, reply note, and stamp descriptions', () => {
    expect(describeAuditEvent({
      entity_type: 'subject_score',
      action: 'update',
      changes: { old: { subject: 'math', score: 120 }, new: { subject: 'math', score: 135 } },
    })).toBe('修改了数学成绩')

    expect(describeAuditEvent({
      entity_type: 'exam_note',
      action: 'create',
      changes: { new: { parent_note_id: 'note-root' } },
    })).toBe('回复了一条心得')

    expect(describeAuditEvent({
      entity_type: 'exam_stamp',
      action: 'create',
      changes: { new: { stamp_type: 'flower', message: '稳住啦' } },
    })).toContain('小红花')
  })

  it('coalesces burst save_exam subject_score audit rows into one summary item', () => {
    const events: SpaceActivityItem[] = [
      {
        id: '2',
        space_id: 'sp-1',
        exam_id: 'ex-1',
        actor_id: 'u-1',
        entity_type: 'subject_score',
        entity_id: 's-1',
        action: 'update',
        changes: null,
        created_at: '2026-12-10T10:00:01Z',
        exam_title: '月考',
      },
      {
        id: '1',
        space_id: 'sp-1',
        exam_id: 'ex-1',
        actor_id: 'u-1',
        entity_type: 'exam',
        entity_id: 'ex-1',
        action: 'update',
        changes: null,
        created_at: '2026-12-10T10:00:00Z',
        exam_title: '月考',
      },
    ]

    const merged = coalesceSpaceActivity(events)
    expect(merged).toHaveLength(1)
    expect(merged[0].entity_type).toBe('exam')
    expect(merged[0].grouped_count).toBe(2)
  })
})
