import type { FormState } from '../pages/ExamFormPage'

const DRAFT_PREFIX = 'grade_tracker_exam_draft_v1'
const MAX_DRAFT_AGE_MS = 7 * 24 * 60 * 60 * 1000

export interface ExamFormDraft {
  version: 1
  savedAt: string
  examVersion?: number | null
  autoTotal: boolean
  form: FormState
}

export function draftStorageKey(userId: string, examId?: string): string {
  return `${DRAFT_PREFIX}:${userId}:${examId ?? 'new'}`
}

export function saveExamDraft(
  userId: string,
  examId: string | undefined,
  draft: Omit<ExamFormDraft, 'version' | 'savedAt'>,
): void {
  try {
    const payload: ExamFormDraft = {
      version: 1,
      savedAt: new Date().toISOString(),
      ...draft,
    }
    localStorage.setItem(draftStorageKey(userId, examId), JSON.stringify(payload))
  } catch {
    // Ignore storage quota / private mode failures.
  }
}

export function loadExamDraft(userId: string, examId?: string, nowMs = Date.now()): ExamFormDraft | null {
  try {
    const key = draftStorageKey(userId, examId)
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<ExamFormDraft> | null
    if (
      !parsed ||
      parsed.version !== 1 ||
      typeof parsed.savedAt !== 'string' ||
      !parsed.form ||
      typeof parsed.autoTotal !== 'boolean'
    ) {
      localStorage.removeItem(key)
      return null
    }
    const savedMs = Date.parse(parsed.savedAt)
    if (!Number.isFinite(savedMs) || nowMs - savedMs > MAX_DRAFT_AGE_MS) {
      localStorage.removeItem(key)
      return null
    }
    return parsed as ExamFormDraft
  } catch {
    return null
  }
}

export function clearExamDraft(userId: string, examId?: string): void {
  try {
    localStorage.removeItem(draftStorageKey(userId, examId))
  } catch {
    // ignore
  }
}

export function formatDraftAge(savedAt: string, nowMs = Date.now()): string {
  const savedMs = Date.parse(savedAt)
  if (!Number.isFinite(savedMs)) return '刚才'
  const diffMin = Math.max(0, Math.floor((nowMs - savedMs) / 60_000))
  if (diffMin < 1) return '刚刚'
  if (diffMin < 60) return `${diffMin} 分钟前`
  const diffHours = Math.floor(diffMin / 60)
  if (diffHours < 24) return `${diffHours} 小时前`
  return `${Math.floor(diffHours / 24)} 天前`
}
