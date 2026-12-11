import type { AttachmentCategory, ExamStampType, GrowthLetterPeriodKey } from '../types/domain'
import type { SubjectCode } from './score'

export const SUBJECT_LABELS: Record<SubjectCode, string> = {
  chinese: '语文',
  math: '数学',
  english: '英语',
  biology: '生物',
  chemistry: '化学',
  physics: '物理',
}

export const DEFAULT_SUBJECT_FULL_SCORES: Record<SubjectCode, number> = {
  chinese: 150,
  math: 150,
  english: 150,
  biology: 100,
  chemistry: 100,
  physics: 100,
}

export const ATTACHMENT_CATEGORY_LABELS: Record<AttachmentCategory, string> = {
  answer_sheet: '答题卡',
  paper: '试卷',
  correction: '订正',
  other: '其他',
}

export const AI_DOCUMENT_TYPE_LABELS: Record<string, string> = {
  score_sheet: '成绩单',
  test_paper: '试卷原卷',
  answer_sheet: '答题卡',
  teacher_feedback: '教师评语',
  study_note: '学习笔记',
  mixed: '综合资料',
  other: '其他资料',
}

export const GROWTH_LETTER_PERIODS: Array<{ key: GrowthLetterPeriodKey; label: string; hint: string }> = [
  { key: 'recent_30d', label: '近 30 天', hint: '聚焦近期考况与错题订正节奏' },
  { key: 'recent_90d', label: '近 90 天', hint: '回望本季跨次起伏与稳定性' },
  { key: 'recent_180d', label: '近半年', hint: '适合期中/期末大跨度沉淀' },
  { key: 'all', label: '全部记录', hint: '串联最近 20 场代表性考试档案' },
]

export const AI_IMAGE_ANALYSIS_MODEL = 'agnes-2.5-flash'
export const AI_IMAGE_ANALYSIS_PROMPT_VERSION = 'exam-image-summary-v1'
export const AI_IMAGE_ANALYSIS_BATCH_SIZE = 4

export const PROFILE_ACCENTS: Record<string, string> = {
  sage: '#4f7c6a',
  peach: '#c57c5d',
}

export const EXAM_STAMP_OPTIONS: Array<{
  type: ExamStampType
  label: string
  caption: string
  glyph: string
  tone: 'vermilion' | 'sage' | 'amber' | 'steel'
}> = [
  { type: 'flower', label: '小红花', caption: '认真订正，值得肯定', glyph: '❀', tone: 'vermilion' },
  { type: 'star', label: '闪亮之星', caption: '发挥稳健，状态在线', glyph: '★', tone: 'amber' },
  { type: 'rocket', label: '稳步跃升', caption: '进步看得见，继续向前', glyph: '▲', tone: 'sage' },
  { type: 'hug', label: '暖心抱抱', caption: '起伏很正常，我在旁边', glyph: '♡', tone: 'vermilion' },
  { type: 'medal', label: '突破勋章', caption: '攻克难点，值得纪念', glyph: '◈', tone: 'steel' },
  { type: 'sparkle', label: '灵感时刻', caption: '找到手感了，记住这种节奏', glyph: '✦', tone: 'amber' },
]
