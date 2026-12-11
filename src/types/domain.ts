import type { ExamKind, RankScope, SubjectCode } from '../lib/score'

export type Visibility = 'shared' | 'private'
export type AttachmentCategory = 'answer_sheet' | 'paper' | 'correction' | 'other'

export interface LoginProfile {
  id: string
  display_name: string
  login_alias: string
  login_email: string
  color_key: 'sage' | 'peach' | string
  avatar_path?: string | null
}

export interface Profile {
  id: string
  display_name: string
  login_alias: string
  color_key: string
  avatar_path?: string | null
  created_at?: string
  updated_at?: string
}

export interface SpaceSettings {
  id: string
  name: string
  default_participant_count: number | null
  default_subject_full_scores: Record<SubjectCode, number>
}

export interface SpaceMember {
  space_id: string
  user_id: string
  joined_at?: string
}

export interface Exam {
  id: string
  space_id: string
  student_id: string
  title: string
  exam_date: string
  kind: ExamKind
  primary_subject: SubjectCode | null
  total_score: number | null
  total_full_score: number | null
  rank_value: number | null
  participant_count: number | null
  rank_scope: RankScope | null
  visibility: Visibility
  academic_year: string | null
  term: string | null
  category: string | null
  created_by: string
  updated_by: string
  version: number
  created_at: string
  updated_at: string
  deleted_at: string | null
  deleted_by: string | null
}

export interface SubjectScore {
  id: string
  exam_id: string
  subject: SubjectCode
  score: number | null
  full_score: number | null
  rank_value: number | null
  participant_count: number | null
  created_at?: string
  updated_at?: string
}

export interface ExamNote {
  id: string
  exam_id: string
  author_id: string
  parent_note_id?: string | null
  content: string
  created_at: string
  updated_at: string
  deleted_at: string | null
}

export type ExamStampType = 'flower' | 'star' | 'rocket' | 'hug' | 'medal' | 'sparkle'

export interface ExamStamp {
  id: string
  exam_id: string
  author_id: string
  stamp_type: ExamStampType
  message: string | null
  created_at: string
  updated_at: string
}

export interface Attachment {
  id: string
  exam_id: string
  uploader_id: string
  category: AttachmentCategory
  subject: SubjectCode | null
  storage_path: string
  thumbnail_path: string
  original_name: string
  mime_type: string
  byte_size: number
  thumbnail_byte_size: number
  width: number | null
  height: number | null
  page_order: number
  sha256: string | null
  created_at: string
  deleted_at: string | null
  deleted_by: string | null
}

export interface AiAttachmentInsightDetails {
  document_type: string
  overview: string
  visible_scores: Array<{ label: string; value: string }>
  mistakes: Array<{
    location: string
    observation: string
    likely_cause: string
    suggestion: string
  }>
  annotations: string[]
  study_signals: string[]
  uncertainties: string[]
}

export interface AiAttachmentInsightUsage {
  prompt_tokens?: number
  completion_tokens?: number
  total_tokens?: number
  [key: string]: unknown
}

export interface AiAttachmentInsight {
  id: string
  attachment_id: string
  exam_id: string
  sha256: string
  model: string
  prompt_version: string
  title: string
  summary: string
  key_findings: string[]
  confidence: number
  details: AiAttachmentInsightDetails
  usage: AiAttachmentInsightUsage | null
  analyzed_by: string
  created_at: string
  updated_at: string
}

export type AiImageAnalysisItemStatus = 'cached' | 'analyzed' | 'failed'

export interface AiImageAnalysisResult {
  examId: string
  model: string
  promptVersion: string
  counts: {
    total: number
    cached: number
    analyzed: number
    failed: number
  }
  items: Array<{
    attachmentId: string
    status: AiImageAnalysisItemStatus
    insight?: AiAttachmentInsight
    error?: string
  }>
  usage: AiAttachmentInsightUsage | null
}

export interface AuditEvent {
  id: string
  space_id: string
  exam_id: string | null
  actor_id: string
  entity_type: string
  entity_id: string
  action: 'create' | 'update' | 'delete' | 'restore' | string
  changes: Record<string, unknown> | null
  created_at: string
}

export interface ExamWithRelations extends Exam {
  subject_scores: SubjectScore[]
  exam_notes: ExamNote[]
  attachments: Attachment[]
  audit_events: AuditEvent[]
  stamps: ExamStamp[]
}

export interface SubjectScoreInput {
  subject: SubjectCode
  score: number | null
  full_score: number | null
  rank_value?: number | null
  participant_count?: number | null
}

export interface ExamInput {
  id?: string
  space_id: string
  student_id: string
  title: string
  exam_date: string
  kind: ExamKind
  primary_subject: SubjectCode | null
  total_score: number | null
  total_full_score: number | null
  rank_value: number | null
  participant_count: number | null
  rank_scope: RankScope | null
  visibility: Visibility
  academic_year: string | null
  term: string | null
  category: string | null
  subject_scores: SubjectScoreInput[]
}

export interface StorageUsage {
  used_bytes: number
  file_count: number
}

export interface AiMistakeResolution {
  id: string
  exam_id: string
  attachment_id: string
  mistake_fingerprint: string
  resolved_by: string
  resolved_at: string
}

export interface AiMistakeInsightWithContext extends AiAttachmentInsight {
  attachment: {
    id: string
    category: AttachmentCategory
    subject: SubjectCode | null
    original_name: string
    page_order: number
    sha256: string | null
  }
  exam: {
    id: string
    student_id: string
    title: string
    exam_date: string
    kind: ExamKind
    primary_subject: SubjectCode | null
    visibility: Visibility
  }
}

export interface ScannedSubjectScore {
  subject: SubjectCode
  score: number | null
  full_score: number | null
  rank_value: number | null
  participant_count: number | null
  confidence: number
}

export interface ScannedExamScoresResult {
  model: string
  promptVersion: string
  title: string | null
  exam_date: string | null
  kind: ExamKind | null
  primary_subject: SubjectCode | null
  total_score: number | null
  total_full_score: number | null
  rank_value: number | null
  participant_count: number | null
  subjects: ScannedSubjectScore[]
  field_confidences: {
    title: number
    exam_date: number
    total_score: number
    rank_value: number
  }
  overall_confidence: number
  notes: string[]
  uncertainties: string[]
}

export type GrowthLetterPeriodKey = 'recent_30d' | 'recent_90d' | 'recent_180d' | 'all'

export interface AiGrowthLetterContent {
  title: string
  salutation: string
  opening: string
  highlights: string[]
  growth_patterns: string[]
  gentle_reminders: string[]
  next_steps: string[]
  closing: string
  postscript: string
}

export interface AiGrowthLetter {
  id: string
  space_id: string
  student_id: string
  generated_by: string
  visibility: Visibility
  period_key: GrowthLetterPeriodKey | string
  period_label: string
  source_fingerprint: string
  source_exam_ids: string[]
  exam_count: number
  model: string
  prompt_version: string
  title: string
  content: AiGrowthLetterContent
  usage: AiAttachmentInsightUsage | null
  created_at: string
  updated_at: string
}

export interface GenerateGrowthLetterResult {
  letter: AiGrowthLetter
  cached: boolean
}

export interface SpaceGoal {
  id: string
  space_id: string
  student_id: string
  metric: 'total' | SubjectCode
  target_score: number | null
  target_score_rate: number | null
  target_rank: number | null
  note: string | null
  updated_by: string
  created_at: string
  updated_at: string
}

export interface SpaceGoalInput {
  space_id: string
  student_id: string
  metric: 'total' | SubjectCode
  target_score: number | null
  target_score_rate: number | null
  target_rank?: number | null
  note?: string | null
  updated_by: string
}

export interface ExamCountdown {
  id: string
  space_id: string
  title: string
  target_date: string
  note: string | null
  is_pinned: boolean
  created_by: string
  updated_by: string
  created_at: string
  updated_at: string
}

export interface ExamCountdownInput {
  id?: string
  space_id: string
  title: string
  target_date: string
  note?: string | null
  is_pinned?: boolean
  actor_id: string
}

export interface SpaceActivityItem extends AuditEvent {
  exam_title?: string | null
  exam_date?: string | null
  exam_deleted_at?: string | null
  grouped_count?: number
}
