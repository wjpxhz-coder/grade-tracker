import {
  ArrowLeft,
  Calculator,
  Camera,
  Check,
  ClipboardPaste,
  CopyCheck,
  FileText,
  ImagePlus,
  Info,
  LoaderCircle,
  LockKeyhole,
  Save,
  Sparkles,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ErrorState } from '../components/ErrorState'
import { GuardedLink } from '../components/GuardedLink'
import { LoadingScreen } from '../components/LoadingScreen'
import { useAuth } from '../contexts/AuthContext'
import { useNavigationGuard } from '../contexts/NavigationGuardContext'
import { useStudentScope } from '../contexts/StudentScopeContext'
import { useToast } from '../contexts/ToastContext'
import {
  getExamDetails,
  listExams,
  listSubjectScores,
  saveExam,
  scanExamScores,
  uploadExamImage,
} from '../lib/api'
import { DEFAULT_SUBJECT_FULL_SCORES, SUBJECT_LABELS } from '../lib/constants'
import { clearExamDraft, type ExamFormDraft, formatDraftAge, loadExamDraft, saveExamDraft } from '../lib/examDraft'
import { validateImageFile } from '../lib/image'
import { SUBJECT_CODES, type ExamKind, type RankScope, type SubjectCode } from '../lib/score'
import { parseExamScoreText } from '../lib/scoreParser'
import type { ExamInput, ScannedExamScoresResult, Visibility } from '../types/domain'

export interface SubjectField {
  score: string
  fullScore: string
  rank: string
  participantCount: string
}

export interface FormState {
  studentId: string
  title: string
  examDate: string
  kind: ExamKind
  primarySubject: SubjectCode
  totalScore: string
  totalFullScore: string
  rankValue: string
  participantCount: string
  rankScope: RankScope
  visibility: Visibility
  academicYear: string
  term: string
  category: string
  subjects: Record<SubjectCode, SubjectField>
}

export interface ExamFormDefaults {
  participantCount?: number | null
  subjectFullScores?: Partial<Record<SubjectCode, number>>
}

interface PendingAnswerSheet {
  id: string
  subject: SubjectCode
  file: File
}

export type FormSectionStatus = 'complete' | 'needs-attention' | 'optional'

export interface FormSectionSummary {
  id: 'basics' | 'results' | 'subjects' | 'attachments' | 'visibility'
  label: string
  status: FormSectionStatus
  detail: string
}

export interface ExamFormSummary {
  sections: FormSectionSummary[]
  scoreRate: number | null
  missingFields: string[]
  pendingImageCount: number
}

function resolveParticipantDefault(defaults?: ExamFormDefaults): string {
  if (defaults && 'participantCount' in defaults) {
    return defaults.participantCount === null || defaults.participantCount === undefined
      ? ''
      : String(defaults.participantCount)
  }
  return '1400'
}

function resolveSubjectFullScore(subject: SubjectCode, defaults?: ExamFormDefaults): number {
  const custom = defaults?.subjectFullScores?.[subject]
  return typeof custom === 'number' && Number.isFinite(custom) && custom > 0
    ? custom
    : DEFAULT_SUBJECT_FULL_SCORES[subject]
}

export function emptySubjects(defaults?: ExamFormDefaults): Record<SubjectCode, SubjectField> {
  const participant = resolveParticipantDefault(defaults)
  return Object.fromEntries(SUBJECT_CODES.map((subject) => [subject, {
    score: '',
    fullScore: String(resolveSubjectFullScore(subject, defaults)),
    rank: '',
    participantCount: participant,
  }])) as Record<SubjectCode, SubjectField>
}

function optionalNumber(value: string): number | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  const number = Number(trimmed)
  return Number.isFinite(number) ? number : null
}

function isInvalidNumber(value: string): boolean {
  return value.trim() !== '' && !Number.isFinite(Number(value))
}

export function initialForm(studentId = '', defaults?: ExamFormDefaults): FormState {
  const now = new Date()
  const localDate = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
  const totalFull = SUBJECT_CODES.reduce((sum, subject) => sum + resolveSubjectFullScore(subject, defaults), 0)
  return {
    studentId,
    title: '',
    examDate: localDate,
    kind: 'comprehensive',
    primarySubject: 'math',
    totalScore: '',
    totalFullScore: String(totalFull),
    rankValue: '',
    participantCount: resolveParticipantDefault(defaults),
    rankScope: 'overall',
    visibility: 'shared',
    academicYear: '',
    term: '',
    category: '',
    subjects: emptySubjects(defaults),
  }
}

export function deriveExamFormSummary(form: FormState, pendingImageCount: number, userId?: string): ExamFormSummary {
  const missingFields: string[] = []
  if (!form.studentId) missingFields.push('成绩所属人')
  if (!form.title.trim()) missingFields.push('考试名称')
  if (!form.examDate) missingFields.push('考试日期')
  if (form.kind === 'single_subject' && !form.primarySubject) missingFields.push('测验科目')

  const totalScore = optionalNumber(form.totalScore)
  const totalFullScore = optionalNumber(form.totalFullScore)
  const totalRank = optionalNumber(form.rankValue)
  const totalParticipantCount = optionalNumber(form.participantCount)
  if (totalScore !== null && totalFullScore === null) missingFields.push('总满分')
  if (form.visibility === 'private' && form.studentId !== userId) missingFields.push('私密记录所属人')

  const subjectRowsWithContent = form.kind === 'comprehensive'
    ? SUBJECT_CODES.filter((subject) => {
      const row = form.subjects[subject]
      return row.score.trim() !== '' || row.rank.trim() !== ''
    })
    : []
  const incompleteSubjects = subjectRowsWithContent.filter((subject) => {
    const row = form.subjects[subject]
    return optionalNumber(row.score) !== null && optionalNumber(row.fullScore) === null
  })
  for (const subject of incompleteSubjects) missingFields.push(`${SUBJECT_LABELS[subject]}满分`)

  const basicsComplete = Boolean(form.studentId && form.title.trim() && form.examDate && (form.kind !== 'single_subject' || form.primarySubject))
  const totalHasContent = form.totalScore.trim() !== '' || form.rankValue.trim() !== ''
  const resultInvalid = [form.totalScore, form.totalFullScore, form.rankValue, form.participantCount].some(isInvalidNumber)
    || (totalScore !== null && (totalFullScore === null || totalScore < 0 || totalScore > totalFullScore))
    || (totalFullScore !== null && totalFullScore <= 0)
    || (totalRank !== null && (!Number.isInteger(totalRank) || totalRank < 1))
    || (totalParticipantCount !== null && (!Number.isInteger(totalParticipantCount) || totalParticipantCount < 1))
    || (totalRank !== null && totalParticipantCount !== null && totalRank > totalParticipantCount)
  const subjectInvalid = form.kind === 'comprehensive' && SUBJECT_CODES.some((subject) => {
    const row = form.subjects[subject]
    const score = optionalNumber(row.score)
    const fullScore = optionalNumber(row.fullScore)
    const rank = optionalNumber(row.rank)
    const participantCount = optionalNumber(row.participantCount)
    return [row.score, row.fullScore, row.rank, row.participantCount].some(isInvalidNumber)
      || (score !== null && (fullScore === null || score < 0 || score > fullScore))
      || (fullScore !== null && fullScore <= 0)
      || (rank !== null && (!Number.isInteger(rank) || rank < 1))
      || (participantCount !== null && (!Number.isInteger(participantCount) || participantCount < 1))
      || (rank !== null && participantCount !== null && rank > participantCount)
  })

  const sections: FormSectionSummary[] = [
    {
      id: 'basics',
      label: '基本信息',
      status: basicsComplete ? 'complete' : 'needs-attention',
      detail: basicsComplete ? '必填信息已完成' : '还有必填信息未完成',
    },
    {
      id: 'results',
      label: '成绩与排名',
      status: resultInvalid ? 'needs-attention' : totalHasContent ? 'complete' : 'optional',
      detail: resultInvalid ? '请检查分数与满分' : totalHasContent ? '已录入成绩信息' : '可以稍后补充',
    },
    {
      id: 'subjects',
      label: '分科成绩',
      status: form.kind === 'single_subject' ? 'complete' : subjectInvalid ? 'needs-attention' : subjectRowsWithContent.length ? 'complete' : 'optional',
      detail: form.kind === 'single_subject' ? '已合并在单科总成绩中' : subjectInvalid ? '请检查分科数据' : subjectRowsWithContent.length ? `已录入 ${subjectRowsWithContent.length} 科` : '可以稍后补充',
    },
    {
      id: 'attachments',
      label: '答题卡',
      status: pendingImageCount > 0 ? 'complete' : 'optional',
      detail: pendingImageCount > 0 ? `待上传 ${pendingImageCount} 张` : '本次未选择图片',
    },
    {
      id: 'visibility',
      label: '可见范围',
      status: form.visibility === 'private' && form.studentId !== userId ? 'needs-attention' : 'complete',
      detail: form.visibility === 'shared' ? '双方可见' : form.studentId === userId ? '仅自己可见' : '私密记录只能属于自己',
    },
  ]

  return {
    sections,
    scoreRate: totalScore !== null && totalFullScore !== null && totalFullScore > 0 && totalScore >= 0 && totalScore <= totalFullScore
      ? (totalScore / totalFullScore) * 100
      : null,
    missingFields: [...new Set(missingFields)],
    pendingImageCount,
  }
}

export function validateExamForm(form: FormState, userId?: string): string | null {
  if (!form.studentId || !form.title.trim() || !form.examDate) return '请填写成绩所属人、考试名称和日期。'
  if (form.visibility === 'private' && form.studentId !== userId) return '仅自己可见的记录只能创建给自己。'
  if (form.kind === 'single_subject' && !form.primarySubject) return '请选择单科测验的科目。'
  if ([form.totalScore, form.totalFullScore, form.rankValue, form.participantCount].some(isInvalidNumber)) return '分数、满分、排名和参考人数只能填写数字。'
  const totalScore = optionalNumber(form.totalScore)
  const totalFull = optionalNumber(form.totalFullScore)
  if (totalScore !== null && totalFull === null) return '填写总得分时也需要填写总满分。'
  if (totalFull !== null && totalFull <= 0) return '总满分必须大于 0。'
  if (totalScore !== null && (totalScore < 0 || totalScore > totalFull!)) return '总分需要在 0 到满分之间。'
  for (const subject of form.kind === 'comprehensive' ? SUBJECT_CODES : []) {
    const row = form.subjects[subject]
    if ([row.score, row.fullScore, row.rank, row.participantCount].some(isInvalidNumber)) return `${SUBJECT_LABELS[subject]}中只能填写数字。`
    const score = optionalNumber(row.score)
    const full = optionalNumber(row.fullScore)
    const subjectRank = optionalNumber(row.rank)
    const subjectCount = optionalNumber(row.participantCount)
    if (score !== null && full === null) return `填写${SUBJECT_LABELS[subject]}得分时也需要填写满分。`
    if (full !== null && full <= 0) return `${SUBJECT_LABELS[subject]}满分必须大于 0。`
    if (score !== null && (score < 0 || score > full!)) return `${SUBJECT_LABELS[subject]}得分需要在 0 到满分之间。`
    if (subjectRank !== null && (!Number.isInteger(subjectRank) || subjectRank < 1)) return `${SUBJECT_LABELS[subject]}排名必须是大于等于 1 的整数。`
    if (subjectCount !== null && (!Number.isInteger(subjectCount) || subjectCount < 1)) return `${SUBJECT_LABELS[subject]}参考人数必须是大于等于 1 的整数。`
    if (subjectRank !== null && subjectCount !== null && subjectRank > subjectCount) return `${SUBJECT_LABELS[subject]}排名不能大于参考人数。`
  }
  const rank = optionalNumber(form.rankValue)
  const count = optionalNumber(form.participantCount)
  if (rank !== null && (!Number.isInteger(rank) || rank < 1)) return '排名必须是大于等于 1 的整数。'
  if (count !== null && (!Number.isInteger(count) || count < 1)) return '参考人数必须是大于等于 1 的整数。'
  if (rank !== null && count !== null && rank > count) return '排名不能大于参考人数。'
  return null
}

export function buildSubjectScoreInputs(form: FormState): ExamInput['subject_scores'] {
  const totalScore = optionalNumber(form.totalScore)
  const totalFullScore = optionalNumber(form.totalFullScore)
  const rankValue = optionalNumber(form.rankValue)
  const participantCount = optionalNumber(form.participantCount)
  if (form.kind === 'single_subject') {
    return [{ subject: form.primarySubject, score: totalScore, full_score: totalFullScore, rank_value: rankValue, participant_count: participantCount }]
  }
  return SUBJECT_CODES.flatMap((subject) => {
    const row = form.subjects[subject]
    const score = optionalNumber(row.score)
    const fullScore = optionalNumber(row.fullScore)
    const subjectRank = optionalNumber(row.rank)
    const subjectCount = optionalNumber(row.participantCount)
    // Only persist subjects where the user actually entered a score or rank,
    // avoiding dirty empty rows from prefilled fullScore/participantCount defaults.
    if (score === null && subjectRank === null) return []
    return [{ subject, score, full_score: fullScore, rank_value: subjectRank, participant_count: subjectCount }]
  })
}

export function computeScoredSubjectSummary(
  subjects: Record<SubjectCode, SubjectField>,
): {
  subjectSum: number
  subjectFullSum: number
  scoredSubjectCount: number
  unpairedSubjectCount: number
  subjectSummaryComplete: boolean
} {
  let subjectSum = 0
  let subjectFullSum = 0
  let scoredSubjectCount = 0
  let unpairedSubjectCount = 0

  for (const subject of SUBJECT_CODES) {
    const row = subjects[subject]
    const score = optionalNumber(row.score)
    if (score === null) continue
    scoredSubjectCount += 1
    subjectSum += score
    const full = optionalNumber(row.fullScore)
    if (full === null) {
      unpairedSubjectCount += 1
    } else {
      subjectFullSum += full
    }
  }

  return {
    subjectSum,
    subjectFullSum,
    scoredSubjectCount,
    unpairedSubjectCount,
    subjectSummaryComplete: scoredSubjectCount > 0 && unpairedSubjectCount === 0,
  }
}

function ConfidenceBadge({ confidence }: { confidence?: number }) {
  if (confidence === undefined) return null
  const pct = Math.round(confidence * 100)
  const level = confidence >= 0.85 ? 'high' : confidence >= 0.6 ? 'mid' : 'low'
  const label = level === 'high' ? `AI ${pct}%` : level === 'mid' ? `AI ${pct}% 待核` : `AI ${pct}% 存疑`
  return <em className={`ai-confidence-badge ai-confidence-badge--${level}`}>{label}</em>
}

export function ExamFormPage() {
  const { examId } = useParams()
  const isEditing = Boolean(examId)
  const { user, profile, profiles, membership, spaceSettings } = useAuth()
  const { studentId: scopedStudentId } = useStudentScope()
  const { showToast } = useToast()
  const { registerGuard } = useNavigationGuard()
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const defaults = useMemo<ExamFormDefaults | undefined>(() => (
    spaceSettings
      ? {
          participantCount: spaceSettings.default_participant_count,
          subjectFullScores: spaceSettings.default_subject_full_scores,
        }
      : undefined
  ), [spaceSettings])

  const [form, setForm] = useState<FormState>(() => initialForm(scopedStudentId || profile?.id, defaults))
  const [autoTotal, setAutoTotal] = useState(true)
  const [pendingSubject, setPendingSubject] = useState<SubjectCode>('math')
  const [pendingAnswerSheets, setPendingAnswerSheets] = useState<PendingAnswerSheet[]>([])
  const [uploadStatus, setUploadStatus] = useState('')
  const [pendingDraft, setPendingDraft] = useState<ExamFormDraft | null>(null)
  const [activeTool, setActiveTool] = useState<'none' | 'paste' | 'scan'>('none')
  const [pasteText, setPasteText] = useState('')
  const [scanResult, setScanResult] = useState<ScannedExamScoresResult | null>(null)
  const [fieldConfidences, setFieldConfidences] = useState<Record<string, number>>({})
  const [reusingStructure, setReusingStructure] = useState(false)

  const answerSheetInput = useRef<HTMLInputElement>(null)
  const scanSheetInput = useRef<HTMLInputElement>(null)
  const studentSelectionTouched = useRef(false)
  const formTouchedRef = useRef(false)
  const hydratedExamKeyRef = useRef<string | null>(null)
  const appliedDefaultsRef = useRef(false)
  const draftCheckedKeyRef = useRef<string | null>(null)
  const skipGuardRef = useRef(false)
  const dirtyRef = useRef(false)

  const detailQuery = useQuery({ queryKey: ['exam', examId], queryFn: () => getExamDetails(examId!), enabled: isEditing })
  const recentExamsQuery = useQuery({
    queryKey: ['exams', form.studentId || 'pending', 'active'],
    queryFn: () => listExams({ studentId: form.studentId }),
    enabled: !isEditing && Boolean(form.studentId),
    staleTime: 60 * 1000,
  })
  const latestExam = recentExamsQuery.data?.[0]

  useEffect(() => {
    const defaultStudentId = scopedStudentId || profile?.id
    if (!isEditing && defaultStudentId && !studentSelectionTouched.current) {
      setForm((current) => current.studentId === defaultStudentId ? current : ({ ...current, studentId: defaultStudentId }))
    }
  }, [isEditing, profile?.id, scopedStudentId])

  useEffect(() => {
    if (isEditing || !defaults || formTouchedRef.current || appliedDefaultsRef.current) return
    appliedDefaultsRef.current = true
    setForm((current) => initialForm(current.studentId, defaults))
  }, [defaults, isEditing])

  useEffect(() => {
    if (!user?.id) return
    const checkKey = `${user.id}:${examId ?? 'new'}`
    if (draftCheckedKeyRef.current === checkKey) return
    draftCheckedKeyRef.current = checkKey
    const draft = loadExamDraft(user.id, examId)
    if (draft) setPendingDraft(draft)
  }, [examId, user?.id])

  useEffect(() => {
    if (!user?.id || skipGuardRef.current) return
    if (!formTouchedRef.current && pendingAnswerSheets.length === 0) return
    const timer = window.setTimeout(() => {
      saveExamDraft(user.id, examId, {
        examVersion: detailQuery.data?.version ?? null,
        autoTotal,
        form,
      })
    }, 400)
    return () => window.clearTimeout(timer)
  }, [autoTotal, detailQuery.data?.version, examId, form, pendingAnswerSheets.length, user?.id])

  useEffect(() => {
    const exam = detailQuery.data
    if (!exam) return
    const key = `${exam.id}:${exam.version}`
    if (hydratedExamKeyRef.current === key) return
    hydratedExamKeyRef.current = key

    const empty = Object.fromEntries(SUBJECT_CODES.map((subject) => [subject, {
      score: '',
      fullScore: String(resolveSubjectFullScore(subject, defaults)),
      rank: '',
      participantCount: resolveParticipantDefault(defaults),
    }])) as Record<SubjectCode, SubjectField>
    for (const item of exam.subject_scores) {
      empty[item.subject] = {
        score: item.score?.toString() ?? '',
        fullScore: item.full_score?.toString() ?? '',
        rank: item.rank_value?.toString() ?? '',
        participantCount: item.participant_count?.toString() ?? '',
      }
    }
    const primaryScore = exam.primary_subject
      ? exam.subject_scores.find((item) => item.subject === exam.primary_subject)
      : undefined
    setForm({
      studentId: exam.student_id,
      title: exam.title,
      examDate: exam.exam_date,
      kind: exam.kind,
      primarySubject: exam.primary_subject ?? 'math',
      totalScore: (exam.total_score ?? primaryScore?.score)?.toString() ?? '',
      totalFullScore: (exam.total_full_score ?? primaryScore?.full_score)?.toString() ?? '',
      rankValue: (exam.rank_value ?? primaryScore?.rank_value)?.toString() ?? '',
      participantCount: (exam.participant_count ?? primaryScore?.participant_count)?.toString() ?? '',
      rankScope: exam.rank_scope ?? (exam.kind === 'single_subject' ? 'subject' : 'overall'),
      visibility: exam.visibility,
      academicYear: exam.academic_year ?? '',
      term: exam.term ?? '',
      category: exam.category ?? '',
      subjects: empty,
    })
    setAutoTotal(false)
  }, [defaults, detailQuery.data])

  const {
    subjectSum,
    subjectFullSum,
    scoredSubjectCount,
    unpairedSubjectCount,
    subjectSummaryComplete,
  } = useMemo(() => computeScoredSubjectSummary(form.subjects), [form.subjects])

  const defaultComprehensiveFullScore = useMemo(
    () => SUBJECT_CODES.reduce((sum, subject) => sum + resolveSubjectFullScore(subject, defaults), 0),
    [defaults],
  )

  function clearConfidenceKey(...keys: string[]) {
    setFieldConfidences((prev) => {
      if (!keys.some((k) => k in prev)) return prev
      const next = { ...prev }
      for (const k of keys) delete next[k]
      return next
    })
  }

  function updateForm(updater: (current: FormState) => FormState) {
    formTouchedRef.current = true
    setForm(updater)
  }

  function applySubjectSum() {
    clearConfidenceKey('totalScore')
    updateForm((current) => ({
      ...current,
      totalScore: subjectSummaryComplete ? String(subjectSum) : '',
      totalFullScore: scoredSubjectCount > 0 ? String(subjectFullSum) : String(defaultComprehensiveFullScore),
    }))
    setAutoTotal(true)
  }

  function updateSubject(subject: SubjectCode, field: keyof SubjectField, value: string) {
    if (field === 'score') clearConfidenceKey(`subject:${subject}`, 'totalScore')
    updateForm((current) => {
      const subjects = { ...current.subjects, [subject]: { ...current.subjects[subject], [field]: value } }
      if (!autoTotal || (field !== 'score' && field !== 'fullScore')) return { ...current, subjects }
      const summary = computeScoredSubjectSummary(subjects)
      return {
        ...current,
        subjects,
        totalScore: summary.subjectSummaryComplete ? String(summary.subjectSum) : '',
        totalFullScore: summary.scoredSubjectCount > 0
          ? String(summary.subjectFullSum)
          : String(defaultComprehensiveFullScore),
      }
    })
  }

  function changeExamKind(kind: ExamKind) {
    const defaultFullScore = kind === 'single_subject'
      ? resolveSubjectFullScore(form.primarySubject, defaults)
      : defaultComprehensiveFullScore
    updateForm((current) => ({
      ...current,
      kind,
      rankScope: kind === 'single_subject' ? 'subject' : 'overall',
      totalFullScore: String(defaultFullScore),
    }))
    if (kind === 'single_subject') {
      setPendingSubject(form.primarySubject)
      setPendingAnswerSheets((current) => current.map((item) => ({ ...item, subject: form.primarySubject })))
    }
    setAutoTotal(true)
  }

  function changePrimarySubject(subject: SubjectCode) {
    updateForm((current) => ({
      ...current,
      primarySubject: subject,
      totalFullScore: String(resolveSubjectFullScore(subject, defaults)),
    }))
    setPendingSubject(subject)
    setPendingAnswerSheets((current) => current.map((item) => ({ ...item, subject })))
    setAutoTotal(true)
  }

  function queueAnswerSheets(files: FileList | File[] | null, preferredSubject?: SubjectCode) {
    if (!files?.length) return
    const valid: PendingAnswerSheet[] = []
    for (const file of [...files]) {
      try {
        validateImageFile(file)
        const alreadyQueued = pendingAnswerSheets.some(
          (item) => item.file.name === file.name && item.file.size === file.size,
        )
        if (alreadyQueued) continue
        valid.push({
          id: crypto.randomUUID(),
          subject: form.kind === 'single_subject' ? form.primarySubject : (preferredSubject ?? pendingSubject),
          file,
        })
      } catch (error) {
        showToast(error instanceof Error ? error.message : `${file.name} 不是可用图片`, 'error')
      }
    }
    if (valid.length) setPendingAnswerSheets((current) => [...current, ...valid])
    if (answerSheetInput.current) answerSheetInput.current.value = ''
  }

  const parsedPaste = useMemo(() => parseExamScoreText(pasteText), [pasteText])

  const scanMutation = useMutation({
    mutationFn: async (files: File[]) => {
      for (const file of files) validateImageFile(file)
      const result = await scanExamScores(files)
      return { result, files }
    },
    onSuccess: ({ result, files }) => {
      setScanResult(result)
      setActiveTool('scan')
      const inferredSubject = result.kind === 'single_subject' && result.primary_subject
        ? result.primary_subject
        : result.subjects.length === 1
          ? result.subjects[0].subject
          : undefined
      queueAnswerSheets(files, inferredSubject)
      showToast('试卷分数已识别，请核对预览后填入表单', 'success')
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : '拍卷识分失败，请稍后重试', 'error')
    },
  })

  function handleRestoreDraft() {
    if (!pendingDraft) return
    formTouchedRef.current = true
    studentSelectionTouched.current = true
    setForm(pendingDraft.form)
    setAutoTotal(pendingDraft.autoTotal)
    setPendingDraft(null)
    showToast('已恢复未保存草稿（本地待上传图片需重新选择）', 'success')
  }

  function handleDiscardDraft() {
    if (user?.id) clearExamDraft(user.id, examId)
    setPendingDraft(null)
  }

  async function handleReuseLastStructure() {
    if (!latestExam || reusingStructure) return
    setReusingStructure(true)
    try {
      const scores = await queryClient.fetchQuery({
        queryKey: ['subject-scores', latestExam.id],
        queryFn: () => listSubjectScores([latestExam.id]),
        staleTime: 60 * 1000,
      })
      const baseParticipant = latestExam.participant_count !== null
        ? String(latestExam.participant_count)
        : resolveParticipantDefault(defaults)
      const nextSubjects = emptySubjects(defaults)
      for (const subject of SUBJECT_CODES) {
        const matched = scores.find((s) => s.subject === subject)
        if (matched?.full_score !== null && matched?.full_score !== undefined) {
          nextSubjects[subject].fullScore = String(matched.full_score)
        }
        nextSubjects[subject].participantCount = matched?.participant_count !== null && matched?.participant_count !== undefined
          ? String(matched.participant_count)
          : baseParticipant
      }
      updateForm((current) => ({
        ...current,
        kind: latestExam.kind,
        primarySubject: latestExam.primary_subject ?? current.primarySubject,
        academicYear: latestExam.academic_year ?? '',
        term: latestExam.term ?? '',
        category: latestExam.category ?? '',
        rankScope: latestExam.rank_scope ?? (latestExam.kind === 'single_subject' ? 'subject' : 'overall'),
        participantCount: baseParticipant,
        totalFullScore: latestExam.total_full_score !== null ? String(latestExam.total_full_score) : current.totalFullScore,
        visibility: latestExam.visibility === 'private' && current.studentId === user?.id ? 'private' : 'shared',
        subjects: nextSubjects,
      }))
      setAutoTotal(true)
      showToast(`已复用《${latestExam.title}》的考试结构与满分设置`, 'success')
    } catch (error) {
      showToast(error instanceof Error ? error.message : '读取上次考试结构失败', 'error')
    } finally {
      setReusingStructure(false)
    }
  }

  function applyParsedTextToForm() {
    if (parsedPaste.matchedCount === 0 && !parsedPaste.title && !parsedPaste.examDate) {
      showToast('未从文本中识别到可填入的成绩信息', 'error')
      return
    }
    const nextSubjects = { ...form.subjects }
    let hasAnySubjectScore = false
    for (const code of SUBJECT_CODES) {
      const match = parsedPaste.subjects[code]
      if (!match) continue
      hasAnySubjectScore = true
      nextSubjects[code] = {
        ...nextSubjects[code],
        score: match.score !== undefined ? String(match.score) : nextSubjects[code].score,
        fullScore: match.fullScore !== undefined ? String(match.fullScore) : nextSubjects[code].fullScore,
        rank: match.rank !== undefined ? String(match.rank) : nextSubjects[code].rank,
        participantCount: match.participantCount !== undefined
          ? String(match.participantCount)
          : parsedPaste.participantCount !== undefined
            ? String(parsedPaste.participantCount)
            : nextSubjects[code].participantCount,
      }
    }
    const summary = computeScoredSubjectSummary(nextSubjects)
    const shouldKeepAutoTotal = parsedPaste.totalScore === undefined && hasAnySubjectScore && summary.subjectSummaryComplete
    setAutoTotal(shouldKeepAutoTotal)
    updateForm((current) => ({
      ...current,
      title: parsedPaste.title ?? current.title,
      examDate: parsedPaste.examDate ?? current.examDate,
      kind: hasAnySubjectScore ? 'comprehensive' : current.kind,
      totalScore: parsedPaste.totalScore !== undefined
        ? String(parsedPaste.totalScore)
        : shouldKeepAutoTotal
          ? String(summary.subjectSum)
          : current.totalScore,
      totalFullScore: parsedPaste.totalFullScore !== undefined
        ? String(parsedPaste.totalFullScore)
        : shouldKeepAutoTotal && summary.scoredSubjectCount > 0
          ? String(summary.subjectFullSum)
          : current.totalFullScore,
      rankValue: parsedPaste.rankValue !== undefined ? String(parsedPaste.rankValue) : current.rankValue,
      participantCount: parsedPaste.participantCount !== undefined ? String(parsedPaste.participantCount) : current.participantCount,
      subjects: nextSubjects,
    }))
    setFieldConfidences({})
    setActiveTool('none')
    showToast('已将解析成绩填入表单，请核对后保存', 'success')
  }

  function applyScanResultToForm() {
    if (!scanResult) return
    const nextConf: Record<string, number> = {}
    if (scanResult.title) nextConf.title = scanResult.field_confidences.title
    if (scanResult.exam_date) nextConf.examDate = scanResult.field_confidences.exam_date
    if (scanResult.total_score !== null) nextConf.totalScore = scanResult.field_confidences.total_score
    if (scanResult.rank_value !== null) nextConf.rankValue = scanResult.field_confidences.rank_value

    const nextSubjects = { ...form.subjects }
    const detectedSingleSubject =
      scanResult.kind === 'single_subject'
        ? (scanResult.primary_subject ?? scanResult.subjects[0]?.subject)
        : null
    const nextKind: ExamKind =
      scanResult.kind === 'single_subject' && detectedSingleSubject
        ? 'single_subject'
        : scanResult.subjects.length > 1
          ? 'comprehensive'
          : form.kind

    for (const item of scanResult.subjects) {
      if (item.score !== null) nextConf[`subject:${item.subject}`] = item.confidence
      nextSubjects[item.subject] = {
        ...nextSubjects[item.subject],
        score: item.score !== null ? String(item.score) : nextSubjects[item.subject].score,
        fullScore: item.full_score !== null ? String(item.full_score) : nextSubjects[item.subject].fullScore,
        rank: item.rank_value !== null ? String(item.rank_value) : nextSubjects[item.subject].rank,
        participantCount: item.participant_count !== null
          ? String(item.participant_count)
          : scanResult.participant_count !== null
            ? String(scanResult.participant_count)
            : nextSubjects[item.subject].participantCount,
      }
    }

    const summary = computeScoredSubjectSummary(nextSubjects)
    const singleMatched = detectedSingleSubject
      ? scanResult.subjects.find((s) => s.subject === detectedSingleSubject)
      : undefined
    const resolvedTotalScore = scanResult.total_score ?? (nextKind === 'single_subject' ? singleMatched?.score ?? null : null)
    const resolvedTotalFull = scanResult.total_full_score ?? (nextKind === 'single_subject' ? singleMatched?.full_score ?? null : null)
    const useComputedSum = resolvedTotalScore === null && nextKind === 'comprehensive' && summary.subjectSummaryComplete

    setAutoTotal(useComputedSum)
    setFieldConfidences(nextConf)
    updateForm((current) => ({
      ...current,
      title: scanResult.title ?? current.title,
      examDate: scanResult.exam_date ?? current.examDate,
      kind: nextKind,
      primarySubject: detectedSingleSubject ?? current.primarySubject,
      rankScope: nextKind === 'single_subject' ? 'subject' : current.rankScope,
      totalScore: resolvedTotalScore !== null
        ? String(resolvedTotalScore)
        : useComputedSum
          ? String(summary.subjectSum)
          : current.totalScore,
      totalFullScore: resolvedTotalFull !== null
        ? String(resolvedTotalFull)
        : useComputedSum && summary.scoredSubjectCount > 0
          ? String(summary.subjectFullSum)
          : current.totalFullScore,
      rankValue: scanResult.rank_value !== null ? String(scanResult.rank_value) : current.rankValue,
      participantCount: scanResult.participant_count !== null ? String(scanResult.participant_count) : current.participantCount,
      subjects: nextSubjects,
    }))
    setActiveTool('none')
    showToast('已按 AI 识别结果预填表单（待上传答题卡已同步排队）', 'success')
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      const validation = validateExamForm(form, user?.id)
      if (validation) throw new Error(validation)
      const totalScore = optionalNumber(form.totalScore)
      const totalFullScore = optionalNumber(form.totalFullScore)
      const rankValue = optionalNumber(form.rankValue)
      const participantCount = optionalNumber(form.participantCount)
      const subjectScores = buildSubjectScoreInputs(form)
      const payload: ExamInput = {
        id: examId,
        space_id: membership!.space_id,
        student_id: form.studentId,
        title: form.title.trim(),
        exam_date: form.examDate,
        kind: form.kind,
        primary_subject: form.kind === 'single_subject' ? form.primarySubject : null,
        total_score: totalScore,
        total_full_score: totalFullScore,
        rank_value: rankValue,
        participant_count: participantCount,
        rank_scope: form.rankValue ? (form.kind === 'single_subject' ? 'subject' : form.rankScope) : null,
        visibility: form.visibility,
        academic_year: form.academicYear.trim() || null,
        term: form.term.trim() || null,
        category: form.category.trim() || null,
        subject_scores: subjectScores,
      }
      const saved = await saveExam(payload, detailQuery.data?.version)
      let uploadedCount = 0
      let uploadError: string | null = null
      const pageOrderBase = Math.max(-1, ...(detailQuery.data?.attachments ?? []).map((item) => item.page_order)) + 1
      for (let index = 0; index < pendingAnswerSheets.length; index += 1) {
        setUploadStatus(`正在上传答题卡 ${index + 1} / ${pendingAnswerSheets.length}`)
        try {
          await uploadExamImage({
            file: pendingAnswerSheets[index].file,
            exam: saved,
            uploaderId: user!.id,
            category: 'answer_sheet',
            subject: pendingAnswerSheets[index].subject,
            pageOrder: pageOrderBase + index,
          })
          uploadedCount += 1
        } catch (error) {
          uploadError = error instanceof Error ? error.message : '图片上传失败'
          break
        }
      }
      setUploadStatus('')
      return { saved, uploadedCount, uploadError }
    },
    onSuccess: async ({ saved, uploadedCount, uploadError }) => {
      skipGuardRef.current = true
      if (user?.id) clearExamDraft(user.id, examId)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['exams'] }),
        queryClient.invalidateQueries({ queryKey: ['exam', saved.id] }),
        queryClient.invalidateQueries({ queryKey: ['subject-scores'] }),
        queryClient.invalidateQueries({ queryKey: ['storage-usage'] }),
      ])
      if (uploadError) {
        showToast(`考试已保存，已上传 ${uploadedCount} 张答题卡；其余图片失败：${uploadError}`, 'error')
      } else {
        showToast(pendingAnswerSheets.length ? `考试已保存，${uploadedCount} 张答题卡已上传` : (isEditing ? '考试记录已更新' : '考试记录已添加'), 'success')
      }
      void navigate(`/exams/${saved.id}`, { replace: true })
    },
    onError: (error) => { setUploadStatus(''); showToast(error.message, 'error') },
  })

  dirtyRef.current = (formTouchedRef.current || pendingAnswerSheets.length > 0) && !saveMutation.isPending && !skipGuardRef.current

  useEffect(() => {
    const unregister = registerGuard('exam-form', () =>
      dirtyRef.current
        ? {
            title: '放弃未保存的考试内容？',
            description: '表单修改已自动暂存在本地草稿中，但尚未上传的本地图片不会随草稿保留。确认离开此页吗？',
            confirmLabel: '确认离开',
            cancelLabel: '继续编辑',
          }
        : false,
    )
    function handleBeforeUnload(event: BeforeUnloadEvent) {
      if (!dirtyRef.current) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => {
      unregister()
      window.removeEventListener('beforeunload', handleBeforeUnload)
    }
  }, [registerGuard])

  if (detailQuery.isLoading) return <LoadingScreen label="正在准备考试记录…" />
  if (detailQuery.error) return <div className="page"><ErrorState error={detailQuery.error} onRetry={() => void detailQuery.refetch()} /></div>

  const totalDiff = subjectSummaryComplete && optionalNumber(form.totalScore) !== null && Math.abs((optionalNumber(form.totalScore) ?? 0) - subjectSum) > 0.001
  const formSummary = deriveExamFormSummary(form, pendingAnswerSheets.length, user?.id)
  const readySectionCount = formSummary.sections.filter((section) => section.status !== 'needs-attention').length
  const sectionStatusLabel: Record<FormSectionStatus, string> = {
    complete: '已完成',
    'needs-attention': '待处理',
    optional: '可选',
  }

  return (
    <form className="page form-page" onSubmit={(event) => { event.preventDefault(); saveMutation.mutate() }} noValidate>
      <header className="form-page__header">
        <GuardedLink to={examId ? `/exams/${examId}` : '/exams'} className="icon-button" aria-label="返回"><ArrowLeft /></GuardedLink>
        <div><p className="eyebrow">{isEditing ? '共同编辑' : '新的记录'}</p><h1>{isEditing ? '编辑考试' : '添加一场考试'}</h1></div>
        <button className="button button--primary form-page__save-btn" type="submit" disabled={saveMutation.isPending}>
          {saveMutation.isPending ? <LoaderCircle className="spin" size={17} /> : <Save size={17} />}
          <span>{uploadStatus || (saveMutation.isPending ? '保存中…' : '保存')}</span>
        </button>
      </header>

      {pendingDraft ? (
        <div className="form-draft-banner" role="region" aria-label="未保存草稿提示">
          <FileText size={18} aria-hidden="true" />
          <div className="form-draft-banner__copy">
            <strong>发现 {formatDraftAge(pendingDraft.savedAt)} 未保存草稿</strong>
            <p>
              草稿可恢复文字与分科数值（不包含未上传图片）。
              {isEditing && detailQuery.data && pendingDraft.examVersion && pendingDraft.examVersion !== detailQuery.data.version
                ? '注意：服务端记录自上次草稿后已有更新版本。'
                : ''}
            </p>
          </div>
          <div className="form-draft-banner__actions">
            <button type="button" className="button button--secondary" onClick={handleRestoreDraft}>恢复草稿</button>
            <button type="button" className="button button--ghost" onClick={handleDiscardDraft}>丢弃</button>
          </div>
        </div>
      ) : null}

      <div className="form-quick-bar" aria-label="极速录分工具栏">
        <div className="form-quick-bar__buttons">
          <button
            type="button"
            className="button button--secondary"
            disabled={scanMutation.isPending}
            onClick={() => scanSheetInput.current?.click()}
          >
            {scanMutation.isPending ? <LoaderCircle className="spin" size={16} /> : <Camera size={16} />}
            {scanMutation.isPending ? '正在拍卷识分…' : '拍卷即建档 (AI 识分)'}
          </button>
          <input
            ref={scanSheetInput}
            hidden
            type="file"
            accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif"
            multiple
            onChange={(event) => {
              const picked = event.target.files ? [...event.target.files].slice(0, 2) : []
              event.target.value = ''
              if (picked.length) scanMutation.mutate(picked)
            }}
          />
          <button
            type="button"
            className={`button ${activeTool === 'paste' ? 'button--primary' : 'button--secondary'}`}
            onClick={() => setActiveTool((cur) => cur === 'paste' ? 'none' : 'paste')}
          >
            <ClipboardPaste size={16} />
            粘贴成绩文本拆入
          </button>
          {!isEditing && latestExam ? (
            <button
              type="button"
              className="button button--ghost"
              disabled={reusingStructure}
              onClick={() => void handleReuseLastStructure()}
            >
              {reusingStructure ? <LoaderCircle className="spin" size={16} /> : <CopyCheck size={16} />}
              复用上次结构（{latestExam.title}）
            </button>
          ) : null}
        </div>

        {activeTool === 'paste' ? (
          <div className="form-quick-drawer">
            <div className="form-quick-drawer__head">
              <div>
                <strong>粘贴微信 / 教务成绩文本</strong>
                <p>支持“语文 126/150 数学 138…”、多行列表或教务系统带表头的 Tab/空格复制文本。</p>
              </div>
              <button type="button" className="icon-button" onClick={() => setActiveTool('none')} aria-label="关闭文本解析"><X size={16} /></button>
            </div>
            <textarea
              className="form-quick-drawer__textarea"
              rows={4}
              value={pasteText}
              onChange={(event) => setPasteText(event.target.value)}
              placeholder={'例如：\n高二下期中联考 2026-04-12\n语文 126/150 数学 139 英语 132 物理 88 化学 91 生物 85\n总分 661/750 级排 24/1400'}
            />
            {pasteText.trim() ? (
              <div className="form-quick-preview">
                <div className="form-quick-preview__chips">
                  {parsedPaste.title ? <span className="ai-chip">名称：{parsedPaste.title}</span> : null}
                  {parsedPaste.examDate ? <span className="ai-chip">日期：{parsedPaste.examDate}</span> : null}
                  {parsedPaste.totalScore !== undefined ? <span className="ai-chip ai-chip--score">总分：{parsedPaste.totalScore}{parsedPaste.totalFullScore ? `/${parsedPaste.totalFullScore}` : ''}</span> : null}
                  {parsedPaste.rankValue !== undefined ? <span className="ai-chip ai-chip--score">排名：第 {parsedPaste.rankValue} 名{parsedPaste.participantCount ? ` / ${parsedPaste.participantCount}人` : ''}</span> : null}
                  {SUBJECT_CODES.map((code) => {
                    const m = parsedPaste.subjects[code]
                    if (!m) return null
                    return (
                      <span className="ai-chip" key={`parse-${code}`}>
                        {SUBJECT_LABELS[code]} {m.score ?? '—'}{m.fullScore ? `/${m.fullScore}` : ''}{m.rank ? ` (#${m.rank})` : ''}
                      </span>
                    )
                  })}
                </div>
                {parsedPaste.warnings.length ? (
                  <ul className="form-quick-warnings">
                    {parsedPaste.warnings.map((w, idx) => <li key={idx}>{w}</li>)}
                  </ul>
                ) : null}
                <div className="form-quick-drawer__actions">
                  <button type="button" className="button button--primary" onClick={applyParsedTextToForm}>
                    <Check size={16} />
                    确认填入表单
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {activeTool === 'scan' && scanResult ? (
          <div className="form-quick-drawer">
            <div className="form-quick-drawer__head">
              <div>
                <strong><Sparkles size={15} aria-hidden="true" /> AI 识分预览 <ConfidenceBadge confidence={scanResult.overall_confidence} /></strong>
                <p>请确认无误后预填；已选图片已同步加入下方「待上传答题卡」。</p>
              </div>
              <button type="button" className="icon-button" onClick={() => setActiveTool('none')} aria-label="收起识分预览"><X size={16} /></button>
            </div>
            <div className="form-quick-preview__chips">
              {scanResult.title ? <span className="ai-chip">名称：{scanResult.title} <ConfidenceBadge confidence={scanResult.field_confidences.title} /></span> : null}
              {scanResult.exam_date ? <span className="ai-chip">日期：{scanResult.exam_date} <ConfidenceBadge confidence={scanResult.field_confidences.exam_date} /></span> : null}
              {scanResult.total_score !== null ? <span className="ai-chip ai-chip--score">总分：{scanResult.total_score}{scanResult.total_full_score ? `/${scanResult.total_full_score}` : ''} <ConfidenceBadge confidence={scanResult.field_confidences.total_score} /></span> : null}
              {scanResult.rank_value !== null ? <span className="ai-chip">级排：第 {scanResult.rank_value} 名 <ConfidenceBadge confidence={scanResult.field_confidences.rank_value} /></span> : null}
              {scanResult.subjects.map((item) => (
                <span className="ai-chip" key={`scan-sub-${item.subject}`}>
                  {SUBJECT_LABELS[item.subject]} {item.score ?? '—'}{item.full_score ? `/${item.full_score}` : ''} <ConfidenceBadge confidence={item.confidence} />
                </span>
              ))}
            </div>
            {scanResult.uncertainties.length ? (
              <ul className="form-quick-warnings">
                {scanResult.uncertainties.map((u, idx) => <li key={idx}>{u}</li>)}
              </ul>
            ) : null}
            <div className="form-quick-drawer__actions">
              <button type="button" className="button button--primary" onClick={applyScanResultToForm}>
                <Check size={16} />
                应用识别结果到表单
              </button>
            </div>
          </div>
        ) : null}
      </div>

      <div className="form-workspace">
        <nav className="form-section-nav" aria-label="考试表单章节">
          <p className="eyebrow">填写进度</p>
          <ol>
            {formSummary.sections.map((section, index) => (
              <li key={section.id}>
                <button type="button" onClick={() => document.getElementById(`exam-section-${section.id}`)?.scrollIntoView({ block: 'start' })} data-status={section.status}>
                  <span>{index + 1}</span>
                  <span><strong>{section.label}</strong><small>{sectionStatusLabel[section.status]}</small></span>
                </button>
              </li>
            ))}
          </ol>
        </nav>

        <div className="form-layout form-workspace__main">
        <section id="exam-section-basics" className="panel form-section" aria-labelledby="exam-section-basics-title">
          <div className="form-section__heading"><span>1</span><div><h2 id="exam-section-basics-title">这是一场什么考试？</h2><p>先写下基本信息，成绩可以之后再补。</p></div></div>
          <div className="form-grid">
            <label className="field field--span-2"><span>考试名称 * <ConfidenceBadge confidence={fieldConfidences.title} /></span><input required aria-required="true" value={form.title} onChange={(event) => { clearConfidenceKey('title'); updateForm((current) => ({ ...current, title: event.target.value })) }} placeholder="例如：高二上学期期中考试" maxLength={120} /></label>
            <label className="field"><span>成绩属于 *</span><select value={form.studentId} disabled={isEditing} onChange={(event) => { studentSelectionTouched.current = true; updateForm((current) => ({ ...current, studentId: event.target.value })) }}>{profiles.map((item) => <option key={item.id} value={item.id}>{item.display_name}</option>)}</select>{isEditing ? <small>创建后不能更改成绩所属人。</small> : null}</label>
            <label className="field"><span>考试日期 * <ConfidenceBadge confidence={fieldConfidences.examDate} /></span><input required aria-required="true" type="date" value={form.examDate} onChange={(event) => { clearConfidenceKey('examDate'); updateForm((current) => ({ ...current, examDate: event.target.value })) }} /></label>
            <label className="field"><span>考试类型</span><select value={form.kind} onChange={(event) => changeExamKind(event.target.value as ExamKind)}><option value="comprehensive">综合考试</option><option value="single_subject">单科测验</option></select></label>
            {form.kind === 'single_subject' ? <label className="field"><span>测验科目</span><select value={form.primarySubject} onChange={(event) => changePrimarySubject(event.target.value as SubjectCode)}>{SUBJECT_CODES.map((subject) => <option key={subject} value={subject}>{SUBJECT_LABELS[subject]}</option>)}</select></label> : null}
            <label className="field"><span>学年（可选）</span><input value={form.academicYear} onChange={(event) => updateForm((current) => ({ ...current, academicYear: event.target.value }))} placeholder="2026-2027" maxLength={30} /></label>
            <label className="field"><span>学期（可选）</span><input value={form.term} onChange={(event) => updateForm((current) => ({ ...current, term: event.target.value }))} placeholder="高二上学期" maxLength={40} /></label>
            <label className="field"><span>分类（可选）</span><input value={form.category} onChange={(event) => updateForm((current) => ({ ...current, category: event.target.value }))} placeholder="月考、期中、模拟考…" maxLength={60} /></label>
          </div>
        </section>

        <section id="exam-section-results" className="panel form-section" aria-labelledby="exam-section-results-title">
          <div className="form-section__heading"><span>2</span><div><h2 id="exam-section-results-title">{form.kind === 'single_subject' ? `${SUBJECT_LABELS[form.primarySubject]}成绩与排名` : '总成绩与排名'}</h2><p>不知道的项目可以留空，不会按 0 处理。</p></div></div>
          <div className="form-grid">
            <label className="field"><span>{form.kind === 'single_subject' ? '得分' : '总得分'} <ConfidenceBadge confidence={fieldConfidences.totalScore} /></span><input inputMode="decimal" value={form.totalScore} onChange={(event) => { clearConfidenceKey('totalScore'); setAutoTotal(false); updateForm((current) => ({ ...current, totalScore: event.target.value })) }} placeholder="例如 612" /></label>
            <label className="field"><span>{form.kind === 'single_subject' ? '满分' : '总满分'}</span><input inputMode="decimal" value={form.totalFullScore} onChange={(event) => { setAutoTotal(false); updateForm((current) => ({ ...current, totalFullScore: event.target.value })) }} placeholder="例如 750" /></label>
            <label className="field"><span>年级排名 <ConfidenceBadge confidence={fieldConfidences.rankValue} /></span><input inputMode="numeric" value={form.rankValue} onChange={(event) => { clearConfidenceKey('rankValue'); updateForm((current) => ({ ...current, rankValue: event.target.value })) }} placeholder="例如 38" /></label>
            <label className="field"><span>参考人数</span><input inputMode="numeric" value={form.participantCount} onChange={(event) => updateForm((current) => ({ ...current, participantCount: event.target.value }))} placeholder="例如 860" /></label>
            <label className="field"><span>排名范围</span><select value={form.kind === 'single_subject' ? 'subject' : form.rankScope} disabled={form.kind === 'single_subject'} onChange={(event) => updateForm((current) => ({ ...current, rankScope: event.target.value as RankScope }))}><option value="overall">综合年级排名</option><option value="subject">单科年级排名</option></select></label>
          </div>
        </section>

        <section id="exam-section-subjects" className="panel form-section form-section--wide" aria-labelledby="exam-section-subjects-title">
          <div className="form-section__heading"><span>3</span><div><h2 id="exam-section-subjects-title">可选分科成绩</h2><p>{form.kind === 'comprehensive' ? '填写任意科目后，系统会自动汇总已填科目的得分与满分；未填科目不会写入。' : '单科测验的成绩已在上一节统一填写。'}</p></div></div>
          {form.kind === 'comprehensive' ? <>
            <div className="subject-table" role="table" aria-label="分科成绩">
              <div className="subject-table__head" role="row">
                <span role="columnheader">科目</span>
                <span role="columnheader">得分</span>
                <span role="columnheader">满分</span>
                <span role="columnheader">单科排名</span>
                <span role="columnheader">参考人数</span>
              </div>
              {SUBJECT_CODES.map((subject) => (
                <div className="subject-table__row" role="row" key={subject}>
                  <strong role="rowheader">
                    {SUBJECT_LABELS[subject]}
                    <ConfidenceBadge confidence={fieldConfidences[`subject:${subject}`]} />
                  </strong>
                  <label className="subject-table__cell" role="cell"><span>得分</span><input aria-label={`${SUBJECT_LABELS[subject]}得分`} inputMode="decimal" value={form.subjects[subject].score} onChange={(event) => updateSubject(subject, 'score', event.target.value)} placeholder="—" /></label>
                  <label className="subject-table__cell" role="cell"><span>满分</span><input aria-label={`${SUBJECT_LABELS[subject]}满分`} inputMode="decimal" value={form.subjects[subject].fullScore} onChange={(event) => updateSubject(subject, 'fullScore', event.target.value)} placeholder="—" /></label>
                  <label className="subject-table__cell" role="cell"><span>单科排名</span><input aria-label={`${SUBJECT_LABELS[subject]}排名`} inputMode="numeric" value={form.subjects[subject].rank} onChange={(event) => updateSubject(subject, 'rank', event.target.value)} placeholder="—" /></label>
                  <label className="subject-table__cell" role="cell"><span>参考人数</span><input aria-label={`${SUBJECT_LABELS[subject]}参考人数`} inputMode="numeric" value={form.subjects[subject].participantCount} onChange={(event) => updateSubject(subject, 'participantCount', event.target.value)} placeholder="—" /></label>
                </div>
              ))}
            </div>
            {scoredSubjectCount ? <div className={`sum-hint${totalDiff || !subjectSummaryComplete ? ' sum-hint--warning' : ''}`}><Calculator size={18} /><span>{subjectSummaryComplete ? `已填 ${scoredSubjectCount} 科合计：${subjectSum} / ${subjectFullSum}${totalDiff ? '，与手动总分不同' : '，已同步到总分'}` : `有 ${unpairedSubjectCount} 科填写得分后缺少满分，未自动汇总得分`}</span>{subjectSummaryComplete && (totalDiff || !autoTotal) ? <button type="button" onClick={applySubjectSum}>使用分科合计</button> : subjectSummaryComplete ? <Check size={17} /> : <Info size={17} />}</div> : null}
          </> : <div className="form-section__not-applicable"><Check size={18} /><span><strong>{SUBJECT_LABELS[form.primarySubject]}单科记录</strong><small>无需重复填写分科表。</small></span></div>}
        </section>

        <section id="exam-section-attachments" className="panel form-section form-section--wide" aria-labelledby="exam-section-attachments-title">
          <div className="form-section__heading"><span>4</span><div><h2 id="exam-section-attachments-title">单科答题卡（可选）</h2><p>现在选择图片，保存考试后会自动压缩并上传。</p></div></div>
          <div className="answer-sheet-picker">
            {form.kind === 'comprehensive' ? <label className="field"><span>所属科目</span><select value={pendingSubject} onChange={(event) => setPendingSubject(event.target.value as SubjectCode)}>{SUBJECT_CODES.map((subject) => <option key={subject} value={subject}>{SUBJECT_LABELS[subject]}</option>)}</select></label> : <div className="answer-sheet-picker__subject"><span>所属科目</span><strong>{SUBJECT_LABELS[form.primarySubject]}</strong></div>}
            <button className="button button--secondary" type="button" onClick={() => answerSheetInput.current?.click()}><Upload size={16} />选择答题卡图片</button>
            <input ref={answerSheetInput} hidden type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif" multiple onChange={(event) => queueAnswerSheets(event.target.files)} />
          </div>
          {pendingAnswerSheets.length ? <div className="pending-answer-sheets">{pendingAnswerSheets.map((item) => <div key={item.id}><ImagePlus size={18} /><span><strong>{SUBJECT_LABELS[item.subject]}答题卡</strong><small>{item.file.name}</small></span><button type="button" aria-label={`移除${item.file.name}`} onClick={() => setPendingAnswerSheets((current) => current.filter((candidate) => candidate.id !== item.id))}><Trash2 size={16} /></button></div>)}</div> : <p className="muted-copy answer-sheet-empty">还没有选择图片；支持 JPG、PNG、WebP、HEIC/HEIF，可一次选择多张。</p>}
        </section>

        <section id="exam-section-visibility" className="panel form-section form-section--wide" aria-labelledby="exam-section-visibility-title">
          <div className="form-section__heading"><span>5</span><div><h2 id="exam-section-visibility-title">谁可以看到？</h2><p>默认双方共享；私密记录只能创建给自己。</p></div></div>
          <div className="visibility-options">
            <button type="button" aria-pressed={form.visibility === 'shared'} className={form.visibility === 'shared' ? 'visibility-option visibility-option--active' : 'visibility-option'} onClick={() => updateForm((current) => ({ ...current, visibility: 'shared' }))}><Users /><span><strong>双方可见</strong><small>两个人都能查看和共同编辑</small></span>{form.visibility === 'shared' ? <Check /> : null}</button>
            <button type="button" aria-pressed={form.visibility === 'private'} disabled={isEditing && form.studentId !== user?.id} className={form.visibility === 'private' ? 'visibility-option visibility-option--active' : 'visibility-option'} onClick={() => { studentSelectionTouched.current = true; updateForm((current) => ({ ...current, visibility: 'private', studentId: isEditing ? current.studentId : (user?.id ?? current.studentId) })) }}><LockKeyhole /><span><strong>仅自己可见</strong><small>{isEditing && form.studentId !== user?.id ? '只有成绩所属人可以转为私密' : '只有当前账号可以查看和维护'}</small></span>{form.visibility === 'private' ? <Check /> : null}</button>
          </div>
          <div className="privacy-hint"><Info size={16} />共享后，对方仍可能截图或下载已看到的内容。</div>
        </section>
        </div>

        <aside className="form-live-summary" aria-labelledby="form-live-summary-title">
          <header>
            <p className="eyebrow">实时摘要</p>
            <h2 id="form-live-summary-title">保存前检查</h2>
          </header>
          <div className="form-live-summary__progress">
            <span><strong>{readySectionCount}</strong> / 5 节已就绪</span>
            <progress value={readySectionCount} max={5}>{readySectionCount} / 5</progress>
          </div>
          <div className="form-live-summary__score">
            <span>当前得分率</span>
            <strong>{formSummary.scoreRate === null ? '—' : `${formSummary.scoreRate.toFixed(1)}%`}</strong>
            <small>{formSummary.scoreRate === null ? '填写有效得分与满分后计算' : `${form.totalScore} / ${form.totalFullScore}`}</small>
          </div>
          <ol className="form-live-summary__sections">
            {formSummary.sections.map((section) => (
              <li key={section.id} data-status={section.status}>
                <span aria-hidden="true">{section.status === 'complete' ? <Check size={15} /> : section.status === 'needs-attention' ? '!' : '·'}</span>
                <span><strong>{section.label}</strong><small>{section.detail}</small></span>
              </li>
            ))}
          </ol>
          <div className="form-live-summary__meta">
            <span><ImagePlus size={16} />待上传图片 <strong>{formSummary.pendingImageCount}</strong> 张</span>
            {formSummary.missingFields.length ? (
              <div className="form-live-summary__missing">
                <strong>还需处理</strong>
                <p>{formSummary.missingFields.join('、')}</p>
              </div>
            ) : <p className="form-live-summary__ready"><Check size={15} />必填信息已齐全</p>}
          </div>
        </aside>
      </div>
      <div className="form-actions">
        <GuardedLink className="button button--ghost" to={examId ? `/exams/${examId}` : '/exams'}>取消</GuardedLink>
        <button className="button button--primary" type="submit" disabled={saveMutation.isPending}>
          {saveMutation.isPending ? <LoaderCircle className="spin" size={17} /> : <Save size={17} />}
          {uploadStatus || (saveMutation.isPending ? '保存中…' : '保存考试')}
        </button>
      </div>
    </form>
  )
}
