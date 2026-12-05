import { afterEach, describe, expect, it } from 'vitest'
import { emptySubjects, type FormState } from '../pages/ExamFormPage'
import { clearExamDraft, draftStorageKey, formatDraftAge, loadExamDraft, saveExamDraft } from './examDraft'

function sampleForm(): FormState {
  return {
    studentId: 'user-1',
    title: '一模测试',
    examDate: '2026-12-05',
    kind: 'comprehensive',
    primarySubject: 'math',
    totalScore: '620',
    totalFullScore: '750',
    rankValue: '28',
    participantCount: '1400',
    rankScope: 'overall',
    visibility: 'shared',
    academicYear: '',
    term: '',
    category: '模考',
    subjects: emptySubjects(),
  }
}

describe('examDraft persistence', () => {
  afterEach(() => {
    localStorage.clear()
  })

  it('saves, loads, and clears exam drafts by user and exam id', () => {
    saveExamDraft('user-1', undefined, { form: sampleForm(), autoTotal: true })
    const loaded = loadExamDraft('user-1', undefined)
    expect(loaded).not.toBeNull()
    expect(loaded?.form.title).toBe('一模测试')
    expect(loaded?.autoTotal).toBe(true)

    clearExamDraft('user-1', undefined)
    expect(loadExamDraft('user-1', undefined)).toBeNull()
  })

  it('evicts stale drafts older than 7 days', () => {
    const key = draftStorageKey('user-1', 'exam-9')
    localStorage.setItem(key, JSON.stringify({
      version: 1,
      savedAt: '2026-11-01T00:00:00Z',
      autoTotal: false,
      form: sampleForm(),
    }))
    const loaded = loadExamDraft('user-1', 'exam-9', Date.parse('2026-12-05T00:00:00Z'))
    expect(loaded).toBeNull()
    expect(localStorage.getItem(key)).toBeNull()
  })

  it('formats draft age concisely in Chinese', () => {
    const base = Date.parse('2026-12-05T12:00:00Z')
    expect(formatDraftAge('2026-12-05T11:59:45Z', base)).toBe('刚刚')
    expect(formatDraftAge('2026-12-05T11:42:00Z', base)).toBe('18 分钟前')
    expect(formatDraftAge('2026-12-05T09:00:00Z', base)).toBe('3 小时前')
  })
})
