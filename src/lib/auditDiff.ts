import {
  ATTACHMENT_CATEGORY_LABELS,
  EXAM_STAMP_OPTIONS,
  SUBJECT_LABELS,
} from './constants'
import type { AuditEvent, SpaceActivityItem } from '../types/domain'

export interface AuditFieldDiff {
  field: string
  label: string
  before: string
  after: string
}

const EXAM_DIFF_FIELDS: Array<{ key: string; label: string; numeric?: boolean }> = [
  { key: 'title', label: '考试名称' },
  { key: 'exam_date', label: '考试日期' },
  { key: 'kind', label: '考试类型' },
  { key: 'primary_subject', label: '主要科目' },
  { key: 'total_score', label: '总分', numeric: true },
  { key: 'total_full_score', label: '总满分', numeric: true },
  { key: 'rank_value', label: '年级排名', numeric: true },
  { key: 'participant_count', label: '参考人数', numeric: true },
  { key: 'rank_scope', label: '排名范围' },
  { key: 'visibility', label: '可见范围' },
  { key: 'academic_year', label: '学年' },
  { key: 'term', label: '学期' },
  { key: 'category', label: '分类' },
]

const SUBJECT_DIFF_FIELDS: Array<{ key: string; label: string; numeric?: boolean }> = [
  { key: 'score', label: '得分', numeric: true },
  { key: 'full_score', label: '满分', numeric: true },
  { key: 'rank_value', label: '单科排名', numeric: true },
  { key: 'participant_count', label: '参考人数', numeric: true },
]

const ATTACHMENT_DIFF_FIELDS: Array<{ key: string; label: string; numeric?: boolean }> = [
  { key: 'category', label: '图片类别' },
  { key: 'subject', label: '所属科目' },
  { key: 'original_name', label: '文件名' },
  { key: 'page_order', label: '页码顺序', numeric: true },
]

const STAMP_DIFF_FIELDS: Array<{ key: string; label: string }> = [
  { key: 'stamp_type', label: '印章样式' },
  { key: 'message', label: '鼓励纸条' },
]

function sameFieldValue(a: unknown, b: unknown, numeric = false): boolean {
  if ((a === null || a === undefined || a === '') && (b === null || b === undefined || b === '')) {
    return true
  }
  if (numeric) {
    const na = Number(a)
    const nb = Number(b)
    if (Number.isFinite(na) && Number.isFinite(nb)) return Math.abs(na - nb) < 1e-6
  }
  return a === b
}

function formatFieldValue(field: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '未填写'
  if (field === 'kind') return value === 'comprehensive' ? '综合考试' : value === 'single_subject' ? '单科测验' : String(value)
  if (field === 'visibility') return value === 'shared' ? '双方可见' : value === 'private' ? '仅自己可见' : String(value)
  if (field === 'rank_scope') return value === 'overall' ? '综合年级排名' : value === 'subject' ? '单科年级排名' : String(value)
  if (field === 'primary_subject' || field === 'subject') {
    return SUBJECT_LABELS[String(value) as keyof typeof SUBJECT_LABELS] ?? String(value)
  }
  if (field === 'category') {
    return ATTACHMENT_CATEGORY_LABELS[String(value) as keyof typeof ATTACHMENT_CATEGORY_LABELS] ?? String(value)
  }
  if (field === 'stamp_type') {
    const stamp = EXAM_STAMP_OPTIONS.find((item) => item.type === value)
    return stamp ? `${stamp.glyph} ${stamp.label}` : String(value)
  }
  if (field === 'page_order' && Number.isFinite(Number(value))) {
    return `第 ${Number(value) + 1} 页`
  }
  return String(value)
}

export function extractAuditFieldDiffs(event: Pick<AuditEvent, 'entity_type' | 'action' | 'changes'>): AuditFieldDiff[] {
  if (event.action !== 'update') return []
  const changes = event.changes as { old?: Record<string, unknown>; new?: Record<string, unknown> } | null
  const oldData = changes?.old
  const newData = changes?.new
  if (!oldData || !newData) return []

  if (event.entity_type === 'exam') {
    return EXAM_DIFF_FIELDS.flatMap(({ key, label, numeric }) =>
      sameFieldValue(oldData[key], newData[key], numeric)
        ? []
        : [{ field: key, label, before: formatFieldValue(key, oldData[key]), after: formatFieldValue(key, newData[key]) }],
    )
  }

  if (event.entity_type === 'subject_score') {
    const subCode = String(newData.subject ?? oldData.subject ?? '')
    const subLabel = SUBJECT_LABELS[subCode as keyof typeof SUBJECT_LABELS] ?? '分科'
    return SUBJECT_DIFF_FIELDS.flatMap(({ key, label, numeric }) =>
      sameFieldValue(oldData[key], newData[key], numeric)
        ? []
        : [{ field: `${subCode}.${key}`, label: `${subLabel}${label}`, before: formatFieldValue(key, oldData[key]), after: formatFieldValue(key, newData[key]) }],
    )
  }

  if (event.entity_type === 'attachment') {
    return ATTACHMENT_DIFF_FIELDS.flatMap(({ key, label, numeric }) =>
      sameFieldValue(oldData[key], newData[key], numeric)
        ? []
        : [{ field: key, label, before: formatFieldValue(key, oldData[key]), after: formatFieldValue(key, newData[key]) }],
    )
  }

  if (event.entity_type === 'exam_stamp') {
    return STAMP_DIFF_FIELDS.flatMap(({ key, label }) =>
      sameFieldValue(oldData[key], newData[key])
        ? []
        : [{ field: key, label, before: formatFieldValue(key, oldData[key]), after: formatFieldValue(key, newData[key]) }],
    )
  }

  return []
}

export function describeAuditEvent(event: Pick<AuditEvent, 'entity_type' | 'action' | 'changes'>): string {
  const changes = event.changes as { old?: Record<string, unknown>; new?: Record<string, unknown> } | null
  const oldData = changes?.old ?? {}
  const newData = changes?.new ?? {}

  if (event.entity_type === 'exam') {
    if (event.action === 'create') return '创建了这场考试'
    if (event.action === 'delete') return '将考试移入了回收站'
    if (event.action === 'restore') return '恢复了这场考试'
    const diffs = extractAuditFieldDiffs(event)
    if (!diffs.length) return '更新了考试记录'
    return `修改了${diffs.slice(0, 3).map((d) => d.label).join('、')}${diffs.length > 3 ? ` 等 ${diffs.length} 项` : ''}`
  }

  if (event.entity_type === 'subject_score') {
    const subject = String(newData.subject ?? oldData.subject ?? '')
    const label = SUBJECT_LABELS[subject as keyof typeof SUBJECT_LABELS] ?? '分科'
    return event.action === 'create' ? `添加了${label}成绩` : event.action === 'delete' ? `删除了${label}成绩` : `修改了${label}成绩`
  }

  if (event.entity_type === 'exam_stamp') {
    const stampType = String(newData.stamp_type ?? oldData.stamp_type ?? '')
    const stamp = EXAM_STAMP_OPTIONS.find((item) => item.type === stampType)
    const label = stamp ? `${stamp.glyph} ${stamp.label}` : '鼓励印章'
    if (event.action === 'create') return `盖上了「${label}」印章`
    if (event.action === 'delete') return `撤回了「${label}」印章`
    return `更新了「${label}」印章与寄语`
  }

  if (event.entity_type === 'exam_note') {
    const isReply = Boolean(newData.parent_note_id ?? oldData.parent_note_id)
    if (event.action === 'create') return isReply ? '回复了一条心得' : '添加了心得'
    if (event.action === 'delete') return isReply ? '删除了一条回复' : '删除了心得'
    if (event.action === 'restore') return isReply ? '恢复了一条回复' : '恢复了心得'
    return isReply ? '修改了一条回复' : '修改了心得'
  }

  const entity = event.entity_type === 'attachment' ? '图片' : '内容'
  const verb = event.action === 'create' ? '添加了' : event.action === 'delete' ? '删除了' : event.action === 'restore' ? '恢复了' : '修改了'
  return `${verb}${entity}`
}

/**
 * Coalesces burst events generated by a single save_exam transaction (exam + multiple subject_scores)
 * by grouping adjacent events from the same actor on the same exam within 6 seconds.
 */
export function coalesceSpaceActivity(events: readonly SpaceActivityItem[]): SpaceActivityItem[] {
  const result: SpaceActivityItem[] = []
  for (const item of events) {
    const prev = result[result.length - 1]
    const itemMs = Date.parse(item.created_at)
    const prevMs = prev ? Date.parse(prev.created_at) : Number.NaN
    const withinWindow =
      prev &&
      prev.exam_id &&
      prev.exam_id === item.exam_id &&
      prev.actor_id === item.actor_id &&
      Number.isFinite(itemMs) &&
      Number.isFinite(prevMs) &&
      Math.abs(prevMs - itemMs) <= 6000 &&
      ((prev.entity_type === 'exam' && item.entity_type === 'subject_score') ||
        (prev.entity_type === 'subject_score' && item.entity_type === 'subject_score') ||
        (prev.entity_type === 'subject_score' && item.entity_type === 'exam'))

    if (withinWindow) {
      prev.grouped_count = (prev.grouped_count ?? 1) + 1
      if (item.entity_type === 'exam') {
        // Prefer keeping the parent exam row as the primary summary entry.
        result[result.length - 1] = { ...item, grouped_count: prev.grouped_count }
      }
      continue
    }
    result.push({ ...item, grouped_count: 1 })
  }
  return result
}
