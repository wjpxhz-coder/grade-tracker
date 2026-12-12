import type { User } from '@supabase/supabase-js'
import type {
  AiAttachmentInsight,
  AiGrowthLetter,
  AiImageAnalysisResult,
  AiMistakeInsightWithContext,
  AiMistakeResolution,
  Attachment,
  AttachmentCategory,
  AuditEvent,
  Exam,
  ExamCountdown,
  ExamCountdownInput,
  ExamInput,
  ExamNote,
  ExamStamp,
  ExamStampType,
  ExamWithRelations,
  GenerateGrowthLetterResult,
  GrowthLetterPeriodKey,
  LoginProfile,
  Profile,
  ScannedExamScoresResult,
  SpaceActivityItem,
  SpaceGoal,
  SpaceGoalInput,
  SpaceMember,
  SpaceSettings,
  StorageUsage,
  SubjectScore,
} from '../types/domain'
import { ATTACHMENT_BUCKET, PROFILE_AVATAR_BUCKET, supabase } from './supabase'
import { DEFAULT_SUBJECT_FULL_SCORES } from './constants'
import { adaptHeic2Any, isHeicImage, optimizeImage } from './image'
import {
  getCachedAvatarUrl,
  invalidateAvatarCache,
  preloadImage,
  setCachedAvatarUrl,
} from './avatarCache'
import { buildOfflineExamDetails, clearOfflineSnapshots, loadOfflineSnapshot } from './offlineSnapshot'
import type { SubjectCode } from './score'

function fail(message: string, cause?: unknown): never {
  const detail = cause instanceof Error ? cause.message : String(cause ?? '')
  throw new Error(detail ? `${message}：${detail}` : message)
}

function isBrowserOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

function chunkArray<T>(items: readonly T[], size = 100): T[][] {
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size))
  }
  return chunks
}

async function fetchAllPaginated<T>(
  fetchPage: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>,
  pageSize = 500,
  maxPages = 200,
): Promise<{ data: T[]; error: unknown }> {
  const rows: T[] = []
  for (let page = 0; page < maxPages; page += 1) {
    const from = page * pageSize
    const to = from + pageSize - 1
    const { data, error } = await fetchPage(from, to)
    if (error) return { data: [], error }
    const batch = (data ?? []) as T[]
    rows.push(...batch)
    if (batch.length < pageSize) break
  }
  return { data: rows, error: null }
}

function isVersionConflict(error: { message?: string; details?: string } | null): boolean {
  return Boolean(error && /version_conflict|expected=.*actual=/i.test(`${error.message ?? ''} ${error.details ?? ''}`))
}

const AI_ANALYSIS_ERROR_MESSAGES: Record<string, string> = {
  invalid_json: '分析请求格式不正确，请刷新后重试。',
  invalid_request: '请选择有效的考试图片后重试。',
  too_many_attachments: '单批图片数量超过服务限制。',
  unauthorized: '登录已失效，请重新登录后再分析。',
  origin_not_allowed: '当前页面来源不允许调用 AI 分析。',
  exam_forbidden: '你没有权限分析这场考试的图片。',
  exam_not_found: '没有找到这场考试，可能已被删除。',
  method_not_allowed: 'AI 分析服务暂不接受这个请求。',
  server_not_configured: 'AI 分析服务尚未配置，请联系管理员。',
  provider_error: 'AI 服务暂时不可用，请稍后重试。',
  provider_auth_error: 'AI 服务认证配置无效，请联系管理员。',
  provider_rate_limited: 'AI 服务当前繁忙，请稍后重试。',
  provider_timeout: 'AI 分析等待超时，请稍后重试。',
  provider_unreachable: '暂时无法连接 AI 服务，请稍后重试。',
  provider_refusal: 'AI 未能分析这张图片，请检查图片内容后重试。',
  provider_incomplete: 'AI 返回内容不完整，请稍后重试。',
  invalid_provider_response: 'AI 返回内容无法保存，请稍后重试。',
  storage_download_failed: '无法读取原始图片，请重新上传或稍后重试。',
  invalid_image_size: '图片大小不符合分析要求，请重新上传后重试。',
  summary_save_failed: '摘要保存失败，请稍后重试。',
  invalid_attachment_selection: '所选图片无效或已被删除，请刷新后重试。',
  daily_rate_limited: '今日 AI 分析次数已达上限，请明天再试。',
  no_exams_in_period: '所选时间范围内还没有可回顾的考试记录。',
  not_space_member: '当前账号不在双人空间中。',
  letter_save_failed: '成长来信保存失败，请稍后重试。',
  internal_error: 'AI 分析服务发生内部错误，请稍后重试。',
}

export function aiAnalysisErrorMessage(codeOrMessage?: string): string {
  if (!codeOrMessage) return 'AI 图片分析失败，请稍后重试。'
  return AI_ANALYSIS_ERROR_MESSAGES[codeOrMessage] ?? codeOrMessage
}

async function readFunctionErrorCode(error: unknown): Promise<string | undefined> {
  const context = (error as { context?: unknown } | null)?.context
  if (!(context instanceof Response)) return undefined
  try {
    const payload = await context.clone().json() as { error?: unknown }
    return typeof payload.error === 'string' ? payload.error : undefined
  } catch {
    return undefined
  }
}

export async function listLoginProfiles(): Promise<LoginProfile[]> {
  const { data, error } = await supabase
    .from('login_profiles')
    .select('id, display_name, login_alias, login_email, color_key')
    .order('login_alias')
  if (error) fail('无法读取登录账号', error)
  return (data ?? []) as LoginProfile[]
}

function isCaptchaError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  if (error.code === 'captcha_failed') return true
  return /captcha|turnstile/i.test(error.message ?? '')
}

export async function signIn(
  loginEmail: string,
  password: string,
  captchaToken?: string,
): Promise<void> {
  const trimmedToken = captchaToken?.trim()
  const { error } = await supabase.auth.signInWithPassword({
    email: loginEmail,
    password,
    ...(trimmedToken ? { options: { captchaToken: trimmedToken } } : {}),
  })
  if (error) {
    if (isCaptchaError(error)) {
      throw new Error('安全验证未通过或已过期，请重新完成验证后再登录。')
    }
    fail('登录失败，请检查口令', error)
  }
}

export async function signOut(): Promise<void> {
  invalidateAvatarCache()
  await clearOfflineSnapshots()
  const { error } = await supabase.auth.signOut()
  if (error) {
    if (isBrowserOffline()) {
      await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined)
      return
    }
    fail('退出登录失败', error)
  }
}

export async function updateMyPassword(
  loginEmail: string,
  currentPassword: string,
  newPassword: string,
  captchaToken?: string,
): Promise<void> {
  if (isBrowserOffline()) {
    throw new Error('当前处于离线状态，修改口令需要联网验证。')
  }
  if (!loginEmail.trim()) {
    throw new Error('缺少账号邮箱信息，请刷新页面后再试。')
  }
  if (!currentPassword) {
    throw new Error('请先输入当前口令。')
  }
  if (newPassword.length < 8) {
    throw new Error('新口令长度至少需要 8 位。')
  }
  if (newPassword === currentPassword) {
    throw new Error('新口令不能与当前口令相同。')
  }

  const trimmedToken = captchaToken?.trim()
  const verify = await supabase.auth.signInWithPassword({
    email: loginEmail.trim(),
    password: currentPassword,
    ...(trimmedToken ? { options: { captchaToken: trimmedToken } } : {}),
  })
  if (verify.error) {
    if (isCaptchaError(verify.error)) {
      throw new Error('安全验证未通过或已过期，请重新完成验证后再试。')
    }
    throw new Error('当前口令不正确，请检查后再试。')
  }

  const { error } = await supabase.auth.updateUser({ password: newPassword })
  if (error) fail('修改口令失败', error)
}

export async function getProfile(user: User): Promise<Profile> {
  const { data, error } = await supabase
    .from('profiles')
    .select('id, display_name, login_alias, color_key, avatar_path, created_at, updated_at')
    .eq('id', user.id)
    .single()
  if (error) fail('无法读取个人资料', error)
  return data as Profile
}

export async function updateMyProfile(displayName: string, avatarPath: string | null): Promise<Profile> {
  const { data, error } = await supabase.rpc('update_my_profile', {
    p_display_name: displayName.trim(),
    p_avatar_path: avatarPath,
  })
  if (error) fail('保存个人资料失败', error)
  return (Array.isArray(data) ? data[0] : data) as Profile
}

export async function uploadProfileAvatar(userId: string, file: File): Promise<string> {
  const converted = await optimizeImage(file, {
    maxInputBytes: 10 * 1024 * 1024,
    maxLongEdge: 400,
    maxOutputBytes: 256 * 1024,
    quality: 0.80,
    outputType: 'image/webp',
    heicConverter: isHeicImage(file) ? await heicConverter() : undefined,
  })
  const path = `${userId}/${crypto.randomUUID()}.webp`
  const { error } = await supabase.storage.from(PROFILE_AVATAR_BUCKET).upload(path, converted.image, {
    contentType: 'image/webp',
    cacheControl: '3600',
    upsert: false,
  })
  if (error) fail('上传头像失败', error)
  return path
}

export async function deleteProfileAvatar(path: string): Promise<void> {
  invalidateAvatarCache(path)
  const { error } = await supabase.storage.from(PROFILE_AVATAR_BUCKET).remove([path])
  if (error) fail('删除旧头像失败', error)
}

export async function createProfileAvatarUrl(path: string, forceRefresh = false): Promise<string> {
  if (!forceRefresh) {
    const cached = getCachedAvatarUrl(path)
    if (cached) {
      preloadImage(cached)
      return cached
    }
  }

  const { data, error } = await supabase.storage.from(PROFILE_AVATAR_BUCKET).createSignedUrl(path, 60 * 60)
  if (error || !data?.signedUrl) fail('读取头像失败', error)

  setCachedAvatarUrl(path, data.signedUrl, 60 * 60)
  preloadImage(data.signedUrl)
  return data.signedUrl
}

export async function prefetchProfileAvatar(path: string | null | undefined): Promise<void> {
  if (!path) return
  try {
    await createProfileAvatarUrl(path)
  } catch {
    // Silently ignore prefetch failures.
  }
}

export { getCachedAvatarUrl, invalidateAvatarCache }

export async function getMembership(userId: string): Promise<SpaceMember> {
  const { data, error } = await supabase
    .from('space_members')
    .select('space_id, user_id, joined_at')
    .eq('user_id', userId)
    .single()
  if (error) fail('账号尚未加入双人空间', error)
  return data as SpaceMember
}

function normalizeSpaceSettings(row: {
  id: string
  name?: string | null
  default_participant_count?: number | null
  default_subject_full_scores?: Partial<Record<SubjectCode, unknown>> | null
}): SpaceSettings {
  const rawScores = row.default_subject_full_scores ?? {}
  const normalizedScores = { ...DEFAULT_SUBJECT_FULL_SCORES }
  for (const subject of Object.keys(DEFAULT_SUBJECT_FULL_SCORES) as SubjectCode[]) {
    const val = Number(rawScores[subject])
    if (Number.isFinite(val) && val > 0) normalizedScores[subject] = val
  }
  const rawParticipant = row.default_participant_count
  const participantCount = rawParticipant === null || rawParticipant === undefined
    ? null
    : Number.isInteger(Number(rawParticipant)) && Number(rawParticipant) > 0
      ? Number(rawParticipant)
      : 1400
  return {
    id: row.id,
    name: row.name?.trim() || '我们的成绩手账',
    default_participant_count: participantCount,
    default_subject_full_scores: normalizedScores,
  }
}

export async function getSpaceSettings(spaceId: string): Promise<SpaceSettings> {
  const { data, error } = await supabase
    .from('spaces')
    .select('id, name, default_participant_count, default_subject_full_scores')
    .eq('id', spaceId)
    .single()
  if (error) fail('无法读取空间默认配置', error)
  return normalizeSpaceSettings(data as Parameters<typeof normalizeSpaceSettings>[0])
}

export async function updateSpaceExamDefaults(
  spaceId: string,
  defaultParticipantCount: number | null,
  defaultSubjectFullScores: Record<SubjectCode, number>,
): Promise<SpaceSettings> {
  const { data, error } = await supabase.rpc('update_space_exam_defaults', {
    p_space_id: spaceId,
    p_default_participant_count: defaultParticipantCount,
    p_default_subject_full_scores: defaultSubjectFullScores,
  })
  if (error) fail('保存考试默认配置失败', error)
  const row = Array.isArray(data) ? data[0] : data
  return normalizeSpaceSettings(row as Parameters<typeof normalizeSpaceSettings>[0])
}

export async function listProfiles(): Promise<Profile[]> {
  const { data, error } = await supabase
    .from('profiles')
    .select('id, display_name, login_alias, color_key, avatar_path, created_at, updated_at')
    .order('created_at')
  if (error) fail('无法读取空间成员', error)
  return (data ?? []) as Profile[]
}

export async function listExams(options: {
  studentId?: string
  deleted?: boolean
} = {}): Promise<Exam[]> {
  if (isBrowserOffline() && !options.deleted) {
    const snapshot = await loadOfflineSnapshot()
    if (snapshot) {
      return snapshot.exams
        .filter((exam) => !exam.deleted_at && (!options.studentId || exam.student_id === options.studentId))
        .sort((a, b) => b.exam_date.localeCompare(a.exam_date) || b.created_at.localeCompare(a.created_at))
    }
  }

  const { data, error } = await fetchAllPaginated<Exam>((from, to) => {
    let query = supabase.from('exams').select('*')
    query = options.deleted ? query.not('deleted_at', 'is', null) : query.is('deleted_at', null)
    if (options.studentId) query = query.eq('student_id', options.studentId)
    return query.order('exam_date', { ascending: false }).order('created_at', { ascending: false }).range(from, to)
  })
  if (error) {
    if (!options.deleted) {
      const snapshot = await loadOfflineSnapshot()
      if (snapshot) {
        return snapshot.exams
          .filter((exam) => !exam.deleted_at && (!options.studentId || exam.student_id === options.studentId))
          .sort((a, b) => b.exam_date.localeCompare(a.exam_date) || b.created_at.localeCompare(a.created_at))
      }
    }
    fail('无法读取考试记录', error)
  }
  return data
}

export async function listSubjectScores(examIds?: string[]): Promise<SubjectScore[]> {
  if (examIds?.length === 0) return []
  if (isBrowserOffline()) {
    const snapshot = await loadOfflineSnapshot()
    if (snapshot) {
      const idSet = examIds ? new Set(examIds) : null
      return snapshot.subjectScores.filter((row) => !idSet || idSet.has(row.exam_id))
    }
  }

  if (examIds && examIds.length > 0) {
    const rows: SubjectScore[] = []
    for (const chunk of chunkArray(examIds, 100)) {
      const res = await fetchAllPaginated<SubjectScore>((from, to) =>
        supabase.from('subject_scores').select('*').in('exam_id', chunk).order('subject').order('id').range(from, to),
      )
      if (res.error) fail('无法读取分科成绩', res.error)
      rows.push(...res.data)
    }
    return rows
  }

  const { data, error } = await fetchAllPaginated<SubjectScore>((from, to) =>
    supabase.from('subject_scores').select('*').order('subject').order('id').range(from, to),
  )
  if (error) fail('无法读取分科成绩', error)
  return data
}

export async function getExamDetails(examId: string): Promise<ExamWithRelations> {
  if (isBrowserOffline()) {
    const snapshot = await loadOfflineSnapshot()
    const offline = snapshot ? buildOfflineExamDetails(snapshot, examId) : null
    if (offline) return offline
    throw new Error('当前处于离线状态，本地快照中暂未缓存这场考试。')
  }

  const [examResult, subjectsResult, notesResult, attachmentsResult, auditResult, stampsResult] = await Promise.all([
    supabase.from('exams').select('*').eq('id', examId).single(),
    supabase.from('subject_scores').select('*').eq('exam_id', examId).order('subject'),
    supabase.from('exam_notes').select('*').eq('exam_id', examId).is('deleted_at', null).order('created_at'),
    supabase.from('attachments').select('*').eq('exam_id', examId).is('deleted_at', null).order('page_order'),
    supabase.from('audit_events').select('*').eq('exam_id', examId).order('created_at', { ascending: false }).limit(50),
    supabase.from('exam_stamps').select('*').eq('exam_id', examId).order('created_at'),
  ])
  if (examResult.error || subjectsResult.error || notesResult.error || attachmentsResult.error || auditResult.error || stampsResult.error) {
    const snapshot = await loadOfflineSnapshot()
    const offline = snapshot ? buildOfflineExamDetails(snapshot, examId) : null
    if (offline && isBrowserOffline()) return offline
  }
  if (examResult.error) fail('无法读取考试详情', examResult.error)
  if (subjectsResult.error) fail('无法读取分科成绩', subjectsResult.error)
  if (notesResult.error) fail('无法读取心得', notesResult.error)
  if (attachmentsResult.error) fail('无法读取图片', attachmentsResult.error)
  if (auditResult.error) fail('无法读取修改记录', auditResult.error)
  if (stampsResult.error) fail('无法读取印章寄语', stampsResult.error)
  return {
    ...(examResult.data as Exam),
    subject_scores: (subjectsResult.data ?? []) as SubjectScore[],
    exam_notes: (notesResult.data ?? []) as ExamNote[],
    attachments: (attachmentsResult.data ?? []) as Attachment[],
    audit_events: (auditResult.data ?? []) as AuditEvent[],
    stamps: (stampsResult.data ?? []) as ExamStamp[],
  }
}

export async function listAiAttachmentInsights(examId: string): Promise<AiAttachmentInsight[]> {
  const { data, error } = await supabase
    .from('ai_attachment_insights')
    .select('id, attachment_id, exam_id, sha256, model, prompt_version, title, summary, key_findings, confidence, details, usage, analyzed_by, created_at, updated_at')
    .eq('exam_id', examId)
    .order('updated_at', { ascending: false })
  if (error) fail('无法读取 AI 图片摘要', error)
  return (data ?? []) as AiAttachmentInsight[]
}

export async function analyzeExamImages(options: {
  examId: string
  attachmentIds?: string[]
  force?: boolean
}): Promise<AiImageAnalysisResult> {
  const { data, error } = await supabase.functions.invoke('analyze-exam-images', {
    body: {
      examId: options.examId,
      ...(options.attachmentIds ? { attachmentIds: options.attachmentIds } : {}),
      ...(options.force ? { force: true } : {}),
    },
  })
  if (error) {
    const code = await readFunctionErrorCode(error)
    throw new Error(aiAnalysisErrorMessage(code ?? error.message))
  }
  if (!data || typeof data !== 'object' || !Array.isArray((data as AiImageAnalysisResult).items)) {
    throw new Error(aiAnalysisErrorMessage('invalid_provider_response'))
  }
  return data as AiImageAnalysisResult
}

export async function listExamMistakeResolutions(examId: string): Promise<AiMistakeResolution[]> {
  const { data, error } = await supabase
    .from('ai_mistake_resolutions')
    .select('id, exam_id, attachment_id, mistake_fingerprint, resolved_by, resolved_at')
    .eq('exam_id', examId)
  if (error) fail('无法读取错题攻克状态', error)
  return (data ?? []) as AiMistakeResolution[]
}

export async function setMistakeResolution(options: {
  examId: string
  attachmentId: string
  mistakeFingerprint: string
  resolvedBy: string
  resolved: boolean
}): Promise<void> {
  if (options.resolved) {
    const { error } = await supabase
      .from('ai_mistake_resolutions')
      .upsert({
        exam_id: options.examId,
        attachment_id: options.attachmentId,
        mistake_fingerprint: options.mistakeFingerprint,
        resolved_by: options.resolvedBy,
      }, { onConflict: 'attachment_id,mistake_fingerprint', ignoreDuplicates: true })
    if (error) fail('保存错题攻克状态失败', error)
    return
  }

  const { error } = await supabase
    .from('ai_mistake_resolutions')
    .delete()
    .eq('attachment_id', options.attachmentId)
    .eq('mistake_fingerprint', options.mistakeFingerprint)
  if (error) fail('取消错题攻克状态失败', error)
}

export async function listMistakeAtlasData(studentId?: string): Promise<{
  insights: AiMistakeInsightWithContext[]
  resolutions: AiMistakeResolution[]
}> {
  const [insightsRes, resolutionsRes] = await Promise.all([
    fetchAllPaginated<AiMistakeInsightWithContext>((from, to) => {
      let query = supabase
        .from('ai_attachment_insights')
        .select(`
          id, attachment_id, exam_id, sha256, model, prompt_version,
          title, summary, key_findings, confidence, details, usage, analyzed_by, created_at, updated_at,
          attachment:attachments!inner (
            id, category, subject, original_name, page_order, sha256
          ),
          exam:exams!inner (
            id, student_id, title, exam_date, kind, primary_subject, visibility
          )
        `)
        .is('exam.deleted_at', null)
        .is('attachment.deleted_at', null)
        .order('updated_at', { ascending: false })
      if (studentId) query = query.eq('exam.student_id', studentId)
      return query.range(from, to)
    }),
    fetchAllPaginated<AiMistakeResolution & { attachment?: unknown; exam?: unknown }>((from, to) => {
      let query = supabase
        .from('ai_mistake_resolutions')
        .select(`
          id, exam_id, attachment_id, mistake_fingerprint, resolved_by, resolved_at,
          attachment:attachments!inner ( id ),
          exam:exams!inner ( id, student_id )
        `)
        .is('exam.deleted_at', null)
        .is('attachment.deleted_at', null)
      if (studentId) query = query.eq('exam.student_id', studentId)
      return query.range(from, to)
    }),
  ])
  if (insightsRes.error) fail('无法读取错题基因图谱数据', insightsRes.error)
  if (resolutionsRes.error) fail('无法读取错题攻克记录', resolutionsRes.error)

  return {
    insights: insightsRes.data,
    resolutions: resolutionsRes.data.map(
      ({ id, exam_id, attachment_id, mistake_fingerprint, resolved_by, resolved_at }) => ({
        id,
        exam_id,
        attachment_id,
        mistake_fingerprint,
        resolved_by,
        resolved_at,
      }),
    ),
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result)
      else reject(new Error('无法读取图片编码'))
    }
    reader.onerror = () => reject(new Error('无法读取图片编码'))
    reader.readAsDataURL(blob)
  })
}

export async function scanExamScores(files: readonly File[]): Promise<ScannedExamScoresResult> {
  if (files.length === 0) throw new Error('请先选择至少一张成绩单或试卷图片。')
  const selected = files.slice(0, 2)
  const payloadImages: Array<{ dataUrl: string; filename: string }> = []
  for (const file of selected) {
    const converted = await optimizeImage(file, {
      maxLongEdge: 1600,
      maxOutputBytes: 900 * 1024,
      quality: 0.78,
      outputType: 'image/webp',
      heicConverter: isHeicImage(file) ? await heicConverter() : undefined,
    })
    const dataUrl = await blobToDataUrl(converted.image)
    payloadImages.push({ dataUrl, filename: file.name })
  }

  const { data, error } = await supabase.functions.invoke('scan-exam-scores', {
    body: { images: payloadImages },
  })
  if (error) {
    const code = await readFunctionErrorCode(error)
    throw new Error(aiAnalysisErrorMessage(code ?? error.message))
  }
  if (!data || typeof data !== 'object' || !Array.isArray((data as ScannedExamScoresResult).subjects)) {
    throw new Error(aiAnalysisErrorMessage('invalid_provider_response'))
  }
  return data as ScannedExamScoresResult
}

export async function listGrowthLetters(studentId: string): Promise<AiGrowthLetter[]> {
  const { data, error } = await supabase
    .from('ai_growth_letters')
    .select('*')
    .eq('student_id', studentId)
    .order('created_at', { ascending: false })
    .limit(12)
  if (error) fail('无法读取成长来信档案', error)
  return (data ?? []) as AiGrowthLetter[]
}

export async function generateGrowthLetter(options: {
  studentId: string
  periodKey: GrowthLetterPeriodKey
  includePrivate?: boolean
  force?: boolean
}): Promise<GenerateGrowthLetterResult> {
  const { data, error } = await supabase.functions.invoke('generate-growth-letter', {
    body: {
      studentId: options.studentId,
      periodKey: options.periodKey,
      ...(options.includePrivate === false ? { includePrivate: false } : {}),
      ...(options.force ? { force: true } : {}),
    },
  })
  if (error) {
    const code = await readFunctionErrorCode(error)
    throw new Error(aiAnalysisErrorMessage(code ?? error.message))
  }
  if (!data || typeof data !== 'object' || !(data as GenerateGrowthLetterResult).letter) {
    throw new Error(aiAnalysisErrorMessage('invalid_provider_response'))
  }
  return data as GenerateGrowthLetterResult
}

export async function saveExam(input: ExamInput, expectedVersion?: number): Promise<Exam> {
  const { data, error } = await supabase.rpc('save_exam', {
    payload: input,
    expected_version: expectedVersion ?? null,
  })
  if (error) {
    if (isVersionConflict(error)) {
      throw new Error('这条考试记录已被另一方修改，请刷新后再保存。')
    }
    fail('保存考试失败', error)
  }
  return (Array.isArray(data) ? data[0] : data) as Exam
}

export async function softDeleteExam(exam: Pick<Exam, 'id' | 'version'>): Promise<Exam> {
  const { data, error } = await supabase.rpc('soft_delete_exam', {
    exam_id: exam.id,
    expected_version: exam.version,
  })
  if (isVersionConflict(error)) throw new Error('这条考试记录已被另一方修改，请刷新后再删除。')
  if (error) fail('移入回收站失败', error)
  return (Array.isArray(data) ? data[0] : data) as Exam
}

export async function restoreExam(exam: Pick<Exam, 'id' | 'version'>): Promise<Exam> {
  const { data, error } = await supabase.rpc('restore_exam', {
    exam_id: exam.id,
    expected_version: exam.version,
  })
  if (isVersionConflict(error)) throw new Error('这条考试记录已发生变化，请刷新回收站后再恢复。')
  if (error) fail('恢复考试失败', error)
  return (Array.isArray(data) ? data[0] : data) as Exam
}

export async function addNote(
  examId: string,
  authorId: string,
  content: string,
  parentNoteId?: string | null,
): Promise<ExamNote> {
  const { data, error } = await supabase
    .from('exam_notes')
    .insert({
      exam_id: examId,
      author_id: authorId,
      content: content.trim(),
      ...(parentNoteId ? { parent_note_id: parentNoteId } : {}),
    })
    .select('*')
    .single()
  if (error) fail('添加心得失败', error)
  return data as ExamNote
}

export async function updateNote(noteId: string, content: string): Promise<ExamNote> {
  const { data, error } = await supabase
    .from('exam_notes')
    .update({ content: content.trim() })
    .eq('id', noteId)
    .select('*')
    .single()
  if (error) fail('修改心得失败', error)
  return data as ExamNote
}

export async function upsertExamStamp(options: {
  examId: string
  authorId: string
  stampType: ExamStampType
  message?: string | null
}): Promise<ExamStamp> {
  const { data, error } = await supabase
    .from('exam_stamps')
    .upsert({
      exam_id: options.examId,
      author_id: options.authorId,
      stamp_type: options.stampType,
      message: options.message?.trim() || null,
    }, { onConflict: 'exam_id,author_id' })
    .select('*')
    .single()
  if (error) fail('保存印章寄语失败', error)
  return data as ExamStamp
}

export async function deleteExamStamp(examId: string, authorId: string): Promise<void> {
  const { error } = await supabase
    .from('exam_stamps')
    .delete()
    .eq('exam_id', examId)
    .eq('author_id', authorId)
  if (error) fail('撤回印章失败', error)
}

export async function listExamNotesBatch(examIds: string[]): Promise<ExamNote[]> {
  if (examIds.length === 0) return []
  if (isBrowserOffline()) {
    const snapshot = await loadOfflineSnapshot()
    if (snapshot) {
      const idSet = new Set(examIds)
      return snapshot.notes.filter((note) => !note.deleted_at && idSet.has(note.exam_id))
    }
  }
  const rows: ExamNote[] = []
  for (const chunk of chunkArray(examIds, 100)) {
    const res = await fetchAllPaginated<ExamNote>((from, to) =>
      supabase
        .from('exam_notes')
        .select('*')
        .in('exam_id', chunk)
        .is('deleted_at', null)
        .order('created_at', { ascending: true })
        .range(from, to),
    )
    if (res.error) fail('无法读取考试心得汇总', res.error)
    rows.push(...res.data)
  }
  return rows
}

export async function listExamStampsBatch(examIds: string[]): Promise<ExamStamp[]> {
  if (examIds.length === 0) return []
  if (isBrowserOffline()) {
    const snapshot = await loadOfflineSnapshot()
    if (snapshot) {
      const idSet = new Set(examIds)
      return snapshot.stamps.filter((stamp) => idSet.has(stamp.exam_id))
    }
  }
  const rows: ExamStamp[] = []
  for (const chunk of chunkArray(examIds, 100)) {
    const res = await fetchAllPaginated<ExamStamp>((from, to) =>
      supabase
        .from('exam_stamps')
        .select('*')
        .in('exam_id', chunk)
        .order('created_at', { ascending: true })
        .range(from, to),
    )
    if (res.error) fail('无法读取印章寄语汇总', res.error)
    rows.push(...res.data)
  }
  return rows
}

export async function listSpaceGoals(spaceId: string): Promise<SpaceGoal[]> {
  if (isBrowserOffline()) {
    const snapshot = await loadOfflineSnapshot()
    if (snapshot && snapshot.membership.space_id === spaceId) {
      return snapshot.goals
    }
  }
  const { data, error } = await supabase
    .from('space_goals')
    .select('*')
    .eq('space_id', spaceId)
  if (error) fail('无法读取目标设置', error)
  return (data ?? []) as SpaceGoal[]
}

export async function upsertSpaceGoal(input: SpaceGoalInput): Promise<SpaceGoal> {
  const { data, error } = await supabase
    .from('space_goals')
    .upsert({
      space_id: input.space_id,
      student_id: input.student_id,
      metric: input.metric,
      target_score: input.target_score,
      target_score_rate: input.target_score_rate,
      target_rank: input.target_rank ?? null,
      note: input.note?.trim() || null,
      updated_by: input.updated_by,
    }, { onConflict: 'space_id,student_id,metric' })
    .select('*')
    .single()
  if (error) fail('保存目标失败', error)
  return data as SpaceGoal
}

export async function deleteSpaceGoal(goalId: string): Promise<void> {
  const { error } = await supabase
    .from('space_goals')
    .delete()
    .eq('id', goalId)
  if (error) fail('删除目标失败', error)
}

export async function listExamCountdowns(spaceId: string): Promise<ExamCountdown[]> {
  if (isBrowserOffline()) {
    const snapshot = await loadOfflineSnapshot()
    if (snapshot && snapshot.membership.space_id === spaceId) {
      return snapshot.countdowns
    }
  }
  const { data, error } = await supabase
    .from('exam_countdowns')
    .select('*')
    .eq('space_id', spaceId)
    .order('is_pinned', { ascending: false })
    .order('target_date', { ascending: true })
  if (error) fail('无法读取考试倒计时', error)
  return (data ?? []) as ExamCountdown[]
}

export async function saveExamCountdown(input: ExamCountdownInput): Promise<ExamCountdown> {
  if (input.id) {
    const { data, error } = await supabase
      .from('exam_countdowns')
      .update({
        title: input.title.trim(),
        target_date: input.target_date,
        note: input.note?.trim() || null,
        is_pinned: Boolean(input.is_pinned),
        updated_by: input.actor_id,
      })
      .eq('id', input.id)
      .select('*')
      .single()
    if (error) fail('更新倒计时失败', error)
    return data as ExamCountdown
  }
  const { data, error } = await supabase
    .from('exam_countdowns')
    .insert({
      space_id: input.space_id,
      title: input.title.trim(),
      target_date: input.target_date,
      note: input.note?.trim() || null,
      is_pinned: Boolean(input.is_pinned),
      created_by: input.actor_id,
      updated_by: input.actor_id,
    })
    .select('*')
    .single()
  if (error) fail('添加倒计时失败', error)
  return data as ExamCountdown
}

export async function deleteExamCountdown(countdownId: string): Promise<void> {
  const { error } = await supabase
    .from('exam_countdowns')
    .delete()
    .eq('id', countdownId)
  if (error) fail('删除倒计时失败', error)
}

export async function listRecentSpaceActivity(spaceId: string, limit = 40): Promise<SpaceActivityItem[]> {
  const { data, error } = await supabase
    .from('audit_events')
    .select('*')
    .eq('space_id', spaceId)
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) fail('无法读取空间动态', error)
  const events = (data ?? []) as AuditEvent[]
  const examIds = [...new Set(events.map((item) => item.exam_id).filter((id): id is string => Boolean(id)))]
  const examMap = new Map<string, { title: string; exam_date: string; deleted_at: string | null }>()
  if (examIds.length > 0) {
    const { data: examRows } = await supabase
      .from('exams')
      .select('id, title, exam_date, deleted_at')
      .in('id', examIds)
    for (const row of (examRows ?? []) as Array<{ id: string; title: string; exam_date: string; deleted_at: string | null }>) {
      examMap.set(row.id, { title: row.title, exam_date: row.exam_date, deleted_at: row.deleted_at })
    }
  }
  return events.map((event) => {
    const meta = event.exam_id ? examMap.get(event.exam_id) : undefined
    return {
      ...event,
      id: String(event.id),
      exam_title: meta?.title ?? null,
      exam_date: meta?.exam_date ?? null,
      exam_deleted_at: meta?.deleted_at ?? null,
    }
  })
}

export async function deleteNote(noteId: string): Promise<void> {
  const { error } = await supabase
    .from('exam_notes')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', noteId)
    .is('deleted_at', null)
    .select('id')
    .single()
  if (error) fail('删除心得失败', error)
}

export async function listDeletedNotes(): Promise<ExamNote[]> {
  const { data, error } = await supabase
    .from('exam_notes')
    .select('*')
    .not('deleted_at', 'is', null)
    .order('deleted_at', { ascending: false })
  if (error) fail('无法读取已删除心得', error)
  return (data ?? []) as ExamNote[]
}

export async function restoreNote(noteId: string): Promise<void> {
  const { error } = await supabase
    .from('exam_notes')
    .update({ deleted_at: null, deleted_by: null })
    .eq('id', noteId)
    .not('deleted_at', 'is', null)
    .select('id')
    .single()
  if (error) fail('恢复心得失败', error)
}

async function heicConverter() {
  const module = await import('heic2any')
  return adaptHeic2Any(module.default)
}

export async function uploadExamImage(options: {
  file: File
  exam: Exam
  uploaderId: string
  category: AttachmentCategory
  subject?: SubjectCode | null
  pageOrder: number
}): Promise<Attachment> {
  const converted = await optimizeImage(options.file, {
    heicConverter: isHeicImage(options.file) ? await heicConverter() : undefined,
  })
  const objectId = crypto.randomUUID()
  const extension = converted.image.type === 'image/webp'
    ? 'webp'
    : converted.image.type === 'image/png'
      ? 'png'
      : 'jpg'
  const prefix = `${options.exam.space_id}/${options.exam.id}/${objectId}`
  const storagePath = `${prefix}.${extension}`
  const thumbnailPath = `${prefix}-thumb.${extension}`

  const fullUpload = await supabase.storage.from(ATTACHMENT_BUCKET).upload(storagePath, converted.image, {
    contentType: converted.image.type,
    cacheControl: '3600',
    upsert: false,
  })
  if (fullUpload.error) fail('上传高清图片失败', fullUpload.error)

  const thumbnailUpload = await supabase.storage
    .from(ATTACHMENT_BUCKET)
    .upload(thumbnailPath, converted.thumbnail, {
      contentType: converted.thumbnail.type,
      cacheControl: '3600',
      upsert: false,
    })
  if (thumbnailUpload.error) {
    await supabase.storage.from(ATTACHMENT_BUCKET).remove([storagePath])
    fail('上传缩略图失败', thumbnailUpload.error)
  }

  const { data, error } = await supabase
    .from('attachments')
    .insert({
      id: objectId,
      exam_id: options.exam.id,
      uploader_id: options.uploaderId,
      category: options.category,
      subject: options.subject ?? null,
      storage_path: storagePath,
      thumbnail_path: thumbnailPath,
      original_name: options.file.name,
      mime_type: converted.image.type,
      byte_size: converted.image.size,
      thumbnail_byte_size: converted.thumbnail.size,
      width: converted.width,
      height: converted.height,
      page_order: options.pageOrder,
      sha256: converted.sha256,
    })
    .select('*')
    .single()
  if (error) {
    await supabase.storage.from(ATTACHMENT_BUCKET).remove([storagePath, thumbnailPath])
    if (error.code === '23505') throw new Error('这张图片已经上传过了。')
    fail('保存图片信息失败', error)
  }
  return data as Attachment
}

export async function softDeleteAttachment(attachment: Attachment, userId: string): Promise<void> {
  const { error } = await supabase
    .from('attachments')
    .update({ deleted_at: new Date().toISOString(), deleted_by: userId })
    .eq('id', attachment.id)
    .is('deleted_at', null)
    .select('id')
    .single()
  if (error) fail('删除图片失败', error)
}

export async function listDeletedAttachments(): Promise<Attachment[]> {
  const { data, error } = await supabase
    .from('attachments')
    .select('*')
    .not('deleted_at', 'is', null)
    .order('deleted_at', { ascending: false })
  if (error) fail('无法读取已删除图片', error)
  return (data ?? []) as Attachment[]
}

export async function restoreAttachment(attachmentId: string): Promise<void> {
  const { error } = await supabase
    .from('attachments')
    .update({ deleted_at: null, deleted_by: null })
    .eq('id', attachmentId)
    .not('deleted_at', 'is', null)
    .select('id')
    .single()
  if (error?.code === '23505') throw new Error('当前考试中已有相同图片，不能重复恢复。')
  if (error) fail('恢复图片失败', error)
}

export async function permanentlyDeleteExam(examId: string): Promise<void> {
  const { data, error } = await supabase.rpc('permanently_delete_exam', {
    p_exam_id: examId,
  })
  if (error) fail('彻底删除考试失败', error)
  const paths = [...new Set(((data ?? []) as string[]).filter(Boolean))]
  if (paths.length) {
    await supabase.storage.from(ATTACHMENT_BUCKET).remove(paths).catch(() => undefined)
  }
}

export async function permanentlyDeleteAttachment(attachmentId: string): Promise<void> {
  const { data, error } = await supabase.rpc('permanently_delete_attachment', {
    p_attachment_id: attachmentId,
  })
  if (error) fail('彻底删除图片失败', error)
  const paths = [...new Set(((data ?? []) as string[]).filter(Boolean))]
  if (paths.length) {
    await supabase.storage.from(ATTACHMENT_BUCKET).remove(paths).catch(() => undefined)
  }
}

export async function permanentlyDeleteNote(noteId: string): Promise<void> {
  const { error } = await supabase.rpc('permanently_delete_note', {
    p_note_id: noteId,
  })
  if (error) fail('彻底删除心得失败', error)
}

export async function createAttachmentUrls(attachment: Attachment): Promise<{ full: string; thumbnail: string }> {
  const { data, error } = await supabase.storage
    .from(ATTACHMENT_BUCKET)
    .createSignedUrls([attachment.storage_path, attachment.thumbnail_path], 10 * 60)
  if (error) fail('读取私有图片失败', error)
  return {
    full: data?.[0]?.signedUrl ?? '',
    thumbnail: data?.[1]?.signedUrl ?? '',
  }
}

export async function createBatchAttachmentUrls(
  attachments: readonly Attachment[],
): Promise<Record<string, { full: string; thumbnail: string }>> {
  if (attachments.length === 0) return {}
  const paths = attachments.flatMap((item) => [item.storage_path, item.thumbnail_path])
  const { data, error } = await supabase.storage
    .from(ATTACHMENT_BUCKET)
    .createSignedUrls(paths, 10 * 60)
  if (error) fail('批量读取私有图片失败', error)
  const map: Record<string, { full: string; thumbnail: string }> = {}
  attachments.forEach((item, index) => {
    map[item.id] = {
      full: data?.[index * 2]?.signedUrl ?? '',
      thumbnail: data?.[index * 2 + 1]?.signedUrl ?? '',
    }
  })
  return map
}

export async function downloadAttachment(path: string): Promise<Blob> {
  const { data, error } = await supabase.storage.from(ATTACHMENT_BUCKET).download(path)
  if (error || !data) fail('下载图片失败', error)
  return data
}

export async function getStorageUsage(): Promise<StorageUsage> {
  const { data, error } = await supabase.rpc('get_storage_usage')
  if (error) fail('无法读取存储用量', error)
  const value = Array.isArray(data) ? data[0] : data
  return (value ?? { used_bytes: 0, file_count: 0 }) as StorageUsage
}

export interface OfflineSyncPayload {
  exams: Exam[]
  subjectScores: SubjectScore[]
  notes: ExamNote[]
  stamps: ExamStamp[]
  goals: SpaceGoal[]
  countdowns: ExamCountdown[]
}

export async function loadOfflineSyncPayload(spaceId: string): Promise<OfflineSyncPayload> {
  const exams = await listExams()
  const activeExamIds = exams.map((exam) => exam.id)
  const [subjectScores, notes, stamps, goals, countdowns] = await Promise.all([
    listSubjectScores(activeExamIds),
    listExamNotesBatch(activeExamIds),
    listExamStampsBatch(activeExamIds),
    listSpaceGoals(spaceId),
    listExamCountdowns(spaceId),
  ])
  return { exams, subjectScores, notes, stamps, goals, countdowns }
}

export interface ExportSnapshot {
  spaceSettings: SpaceSettings | null
  profiles: Profile[]
  exams: Exam[]
  subjectScores: SubjectScore[]
  notes: ExamNote[]
  stamps: ExamStamp[]
  goals: SpaceGoal[]
  countdowns: ExamCountdown[]
  attachments: Attachment[]
  aiAttachmentInsights: AiAttachmentInsight[]
  aiMistakeResolutions: AiMistakeResolution[]
  aiGrowthLetters: AiGrowthLetter[]
  auditEvents: AuditEvent[]
}

export async function loadExportSnapshot(spaceId?: string): Promise<ExportSnapshot> {
  const [
    spaceRes,
    profilesRes,
    examsRes,
    scoresRes,
    notesRes,
    stampsRes,
    goalsRes,
    countdownsRes,
    attachmentsRes,
    insightsRes,
    resolutionsRes,
    lettersRes,
    auditRes,
  ] = await Promise.all([
    spaceId
      ? supabase.from('spaces').select('id, name, default_participant_count, default_subject_full_scores').eq('id', spaceId).maybeSingle()
      : supabase.from('spaces').select('id, name, default_participant_count, default_subject_full_scores').limit(1).maybeSingle(),
    fetchAllPaginated<Profile>((from, to) =>
      supabase.from('profiles').select('id, display_name, login_alias, color_key, avatar_path, created_at, updated_at').order('created_at').range(from, to),
    ),
    fetchAllPaginated<Exam>((from, to) =>
      supabase.from('exams').select('*').order('exam_date').order('id').range(from, to),
    ),
    fetchAllPaginated<SubjectScore>((from, to) =>
      supabase.from('subject_scores').select('*').order('exam_id').order('subject').range(from, to),
    ),
    fetchAllPaginated<ExamNote>((from, to) =>
      supabase.from('exam_notes').select('*').order('created_at').order('id').range(from, to),
    ),
    fetchAllPaginated<ExamStamp>((from, to) =>
      supabase.from('exam_stamps').select('*').order('created_at').order('id').range(from, to),
    ),
    fetchAllPaginated<SpaceGoal>((from, to) =>
      supabase.from('space_goals').select('*').order('created_at').order('id').range(from, to),
    ),
    fetchAllPaginated<ExamCountdown>((from, to) =>
      supabase.from('exam_countdowns').select('*').order('target_date').order('id').range(from, to),
    ),
    fetchAllPaginated<Attachment>((from, to) =>
      supabase.from('attachments').select('*').order('exam_id').order('page_order').order('id').range(from, to),
    ),
    fetchAllPaginated<AiAttachmentInsight>((from, to) =>
      supabase.from('ai_attachment_insights').select('*').order('created_at').order('id').range(from, to),
    ),
    fetchAllPaginated<AiMistakeResolution>((from, to) =>
      supabase.from('ai_mistake_resolutions').select('*').order('resolved_at').order('id').range(from, to),
    ),
    fetchAllPaginated<AiGrowthLetter>((from, to) =>
      supabase.from('ai_growth_letters').select('*').order('created_at').order('id').range(from, to),
    ),
    fetchAllPaginated<AuditEvent>((from, to) =>
      supabase.from('audit_events').select('*').order('created_at', { ascending: false }).order('id').range(from, to),
    ),
  ])

  const allErrors = [
    spaceRes.error,
    profilesRes.error,
    examsRes.error,
    scoresRes.error,
    notesRes.error,
    stampsRes.error,
    goalsRes.error,
    countdownsRes.error,
    attachmentsRes.error,
    insightsRes.error,
    resolutionsRes.error,
    lettersRes.error,
    auditRes.error,
  ]
  for (const error of allErrors) {
    if (error) fail('准备导出数据失败', error)
  }

  return {
    spaceSettings: spaceRes.data
      ? normalizeSpaceSettings(spaceRes.data as Parameters<typeof normalizeSpaceSettings>[0])
      : null,
    profiles: profilesRes.data,
    exams: examsRes.data,
    subjectScores: scoresRes.data,
    notes: notesRes.data,
    stamps: stampsRes.data,
    goals: goalsRes.data,
    countdowns: countdownsRes.data,
    attachments: attachmentsRes.data,
    aiAttachmentInsights: insightsRes.data,
    aiMistakeResolutions: resolutionsRes.data,
    aiGrowthLetters: lettersRes.data,
    auditEvents: auditRes.data,
  }
}
