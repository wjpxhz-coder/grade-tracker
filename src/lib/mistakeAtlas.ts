import {
  AI_IMAGE_ANALYSIS_MODEL,
  AI_IMAGE_ANALYSIS_PROMPT_VERSION,
  SUBJECT_LABELS,
} from './constants'
import type { SubjectCode } from './score'
import type {
  AiAttachmentInsight,
  AiMistakeInsightWithContext,
  AiMistakeResolution,
} from '../types/domain'

export type MistakeGeneKey =
  | 'calculation'
  | 'reading'
  | 'concept'
  | 'steps'
  | 'strategy'
  | 'time'
  | 'other'

export const MISTAKE_GENE_META: Record<MistakeGeneKey, { label: string; description: string }> = {
  calculation: { label: '运算与符号', description: '符号正负、通分约分、移项、小数小数点及粗心抄错' },
  reading: { label: '审题与漏条件', description: '忽略题干限制条件、单位换算、所问非所答或看错题图' },
  concept: { label: '概念与公式', description: '定理适用前提、定义理解偏差、化学方程式或物理模型混淆' },
  steps: { label: '步骤与规范', description: '跳步丢分、讨论不全面、分类讨论遗漏、答题卡书写格式失分' },
  strategy: { label: '思路与压轴拆解', description: '辅助线或转化卡壳、压轴小问切入角度受阻、迁移应用不足' },
  time: { label: '节奏与检查', description: '前紧后松、时间分配失衡、会做却来不及或草率未验算' },
  other: { label: '综合 / 其他', description: '待结合原卷进一步归因的其他失分点' },
}

export interface NormalizedMistakeItem {
  id: string
  examId: string
  examTitle: string
  examDate: string
  attachmentId: string
  attachmentName: string
  pageOrder: number
  subject: SubjectCode | null
  fingerprint: string
  location: string
  observation: string
  likelyCause: string
  suggestion: string
  geneKey: MistakeGeneKey
  resolved: boolean
  resolvedAt: string | null
  updatedAt: string
}

export interface MistakeGeneStat {
  key: MistakeGeneKey
  label: string
  description: string
  totalCount: number
  unresolvedCount: number
  resolvedCount: number
  sharePercent: number
}

export interface SubjectMistakeStat {
  subject: SubjectCode | 'unassigned'
  label: string
  totalCount: number
  unresolvedCount: number
  resolvedCount: number
}

export interface PreExamChecklistItem {
  id: string
  geneKey: MistakeGeneKey
  geneLabel: string
  subject: SubjectCode | null
  subjectLabel: string
  headline: string
  actionHint: string
  occurrenceCount: number
  unresolvedCount: number
  latestExamTitle: string
  latestExamId: string
  attachmentId: string
}

export interface MistakeAtlasSummary {
  items: NormalizedMistakeItem[]
  totalMistakes: number
  resolvedCount: number
  unresolvedCount: number
  resolutionRate: number
  coveredExamCount: number
  coveredAttachmentCount: number
  topGene: MistakeGeneStat | null
  geneStats: MistakeGeneStat[]
  subjectStats: SubjectMistakeStat[]
  preExamChecklist: PreExamChecklistItem[]
}

function fnv1a32(text: string, seed: number): string {
  let hash = seed >>> 0
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

function normalizePart(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase()
}

/**
 * Computes a deterministic, content-addressed fingerprint for a structured mistake item.
 * Re-analyzing an image preserves checkmarks when (location, observation) remain stable,
 * and avoids index-shifting bugs if the model reorders mistakes.
 */
export function computeMistakeFingerprint(location: string, observation: string): string {
  const canonical = `${normalizePart(location)}||${normalizePart(observation)}`
  return `m1_${fnv1a32(canonical, 0x811c9dc5)}${fnv1a32(canonical, 0x9e3779b1)}`
}

export function classifyMistakeCause(mistake: {
  location?: string
  observation?: string
  likely_cause?: string
  suggestion?: string
}): MistakeGeneKey {
  const haystack = `${mistake.likely_cause ?? ''} ${mistake.observation ?? ''} ${mistake.suggestion ?? ''}`.toLowerCase()
  if (/超时|时间|来不及|节奏|速度|匆忙|检查不够|未验算|留白/.test(haystack)) return 'time'
  if (/审题|看错|漏读|漏看|忽略条件|题干|题意|单位|问法|所问|范围条件/.test(haystack)) return 'reading'
  if (/计算|运算|正负号|符号|移项|小数|约分|通分|抄错|算错|口算|代值|数值/.test(haystack)) return 'calculation'
  if (/步骤|书写|格式|规范|漏写|跳步|分类讨论|讨论不全|漏解|边界|过程不完整|作图/.test(haystack)) return 'steps'
  if (/概念|公式|定理|定义|规律|混淆|性质|机理|方程式|记忆|背诵|词汇|语法/.test(haystack)) return 'concept'
  if (/思路|转化|切入|辅助线|建模|压轴|综合应用|分析方法|突破/.test(haystack)) return 'strategy'
  return 'other'
}

export function formatMistakeQuote(options: {
  subjectLabel?: string
  attachmentName?: string
  location: string
  observation: string
  likelyCause?: string
  suggestion?: string
}): string {
  const headerParts = [options.subjectLabel, options.location || options.attachmentName].filter(Boolean)
  const lines = [`【${headerParts.join(' · ') || '试卷错题'}】${options.observation.trim()}`]
  if (options.likelyCause && options.likelyCause.trim() && options.likelyCause.trim() !== '无法从图片判断') {
    lines.push(`可能原因：${options.likelyCause.trim()}`)
  }
  if (options.suggestion && options.suggestion.trim()) {
    lines.push(`订正动作：${options.suggestion.trim()}`)
  }
  return lines.join('\n')
}

export function selectPreferredInsights<T extends Pick<AiAttachmentInsight, 'attachment_id' | 'sha256' | 'model' | 'prompt_version' | 'updated_at'>>(
  insights: readonly T[],
  attachmentShaMap?: ReadonlyMap<string, string | null>,
): T[] {
  const selected = new Map<string, T>()
  const scoreOf = (row: T) => {
    const attachmentSha = attachmentShaMap?.get(row.attachment_id)
    const shaMatch = attachmentSha && row.sha256 === attachmentSha ? 4 : 0
    const analyzerMatch =
      row.model === AI_IMAGE_ANALYSIS_MODEL && row.prompt_version === AI_IMAGE_ANALYSIS_PROMPT_VERSION
        ? 2
        : 0
    return shaMatch + analyzerMatch
  }
  for (const row of insights) {
    const existing = selected.get(row.attachment_id)
    if (!existing) {
      selected.set(row.attachment_id, row)
      continue
    }
    const diff = scoreOf(row) - scoreOf(existing)
    if (diff > 0 || (diff === 0 && row.updated_at > existing.updated_at)) {
      selected.set(row.attachment_id, row)
    }
  }
  return [...selected.values()]
}

export function buildMistakeAtlas(
  insights: readonly AiMistakeInsightWithContext[],
  resolutions: readonly AiMistakeResolution[],
): MistakeAtlasSummary {
  const attachmentShaMap = new Map(insights.map((row) => [row.attachment_id, row.attachment?.sha256 ?? null]))
  const latestInsights = selectPreferredInsights(insights, attachmentShaMap)
  const resolutionMap = new Map<string, AiMistakeResolution>()
  for (const res of resolutions) {
    resolutionMap.set(`${res.attachment_id}:${res.mistake_fingerprint}`, res)
  }

  const items: NormalizedMistakeItem[] = []
  const examIds = new Set<string>()
  const attachmentIds = new Set<string>()

  for (const row of latestInsights) {
    const mistakes = Array.isArray(row.details?.mistakes) ? row.details.mistakes : []
    if (!mistakes.length) continue
    examIds.add(row.exam.id)
    attachmentIds.add(row.attachment.id)
    const subject: SubjectCode | null = row.attachment.subject ?? (row.exam.kind === 'single_subject' ? row.exam.primary_subject : null)
    const seenFingerprints = new Set<string>()

    mistakes.forEach((mistake) => {
      const location = (mistake.location ?? '').trim()
      const observation = (mistake.observation ?? '').trim()
      if (!location && !observation) return
      const fp = computeMistakeFingerprint(location, observation)
      if (seenFingerprints.has(fp)) return
      seenFingerprints.add(fp)
      const res = resolutionMap.get(`${row.attachment.id}:${fp}`)
      items.push({
        id: `${row.attachment.id}:${fp}`,
        examId: row.exam.id,
        examTitle: row.exam.title,
        examDate: row.exam.exam_date,
        attachmentId: row.attachment.id,
        attachmentName: row.attachment.original_name,
        pageOrder: row.attachment.page_order,
        subject,
        fingerprint: fp,
        location: location || '题目定位未标注',
        observation,
        likelyCause: (mistake.likely_cause ?? '').trim() || '无法从图片判断',
        suggestion: (mistake.suggestion ?? '').trim(),
        geneKey: classifyMistakeCause(mistake),
        resolved: Boolean(res),
        resolvedAt: res?.resolved_at ?? null,
        updatedAt: row.updated_at,
      })
    })
  }

  items.sort((a, b) => {
    if (a.resolved !== b.resolved) return a.resolved ? 1 : -1
    const dateCmp = b.examDate.localeCompare(a.examDate)
    if (dateCmp !== 0) return dateCmp
    return a.pageOrder - b.pageOrder
  })

  const totalMistakes = items.length
  const resolvedCount = items.filter((item) => item.resolved).length
  const unresolvedCount = totalMistakes - resolvedCount
  const resolutionRate = totalMistakes > 0 ? Math.round((resolvedCount / totalMistakes) * 100) : 0

  const geneCounts = new Map<MistakeGeneKey, { total: number; resolved: number }>()
  for (const key of Object.keys(MISTAKE_GENE_META) as MistakeGeneKey[]) {
    geneCounts.set(key, { total: 0, resolved: 0 })
  }
  const subjectCounts = new Map<SubjectCode | 'unassigned', { total: number; resolved: number }>()

  for (const item of items) {
    const gc = geneCounts.get(item.geneKey)!
    gc.total += 1
    if (item.resolved) gc.resolved += 1

    const subKey = item.subject ?? 'unassigned'
    const sc = subjectCounts.get(subKey) ?? { total: 0, resolved: 0 }
    sc.total += 1
    if (item.resolved) sc.resolved += 1
    subjectCounts.set(subKey, sc)
  }

  const geneStats: MistakeGeneStat[] = (Object.keys(MISTAKE_GENE_META) as MistakeGeneKey[])
    .map((key) => {
      const counts = geneCounts.get(key)!
      return {
        key,
        label: MISTAKE_GENE_META[key].label,
        description: MISTAKE_GENE_META[key].description,
        totalCount: counts.total,
        resolvedCount: counts.resolved,
        unresolvedCount: counts.total - counts.resolved,
        sharePercent: totalMistakes > 0 ? Math.round((counts.total / totalMistakes) * 100) : 0,
      }
    })
    .filter((stat) => stat.totalCount > 0)
    .sort((a, b) => b.totalCount - a.totalCount || b.unresolvedCount - a.unresolvedCount)

  const subjectStats: SubjectMistakeStat[] = [...subjectCounts.entries()]
    .map(([subject, counts]) => ({
      subject,
      label: subject === 'unassigned' ? '未指定科目' : SUBJECT_LABELS[subject],
      totalCount: counts.total,
      resolvedCount: counts.resolved,
      unresolvedCount: counts.total - counts.resolved,
    }))
    .sort((a, b) => b.unresolvedCount - a.unresolvedCount || b.totalCount - a.totalCount)

  // Group candidate checklist bullets by (subject, geneKey) prioritizing unresolved patterns
  const bucketMap = new Map<string, { items: NormalizedMistakeItem[]; unresolvedCount: number }>()
  for (const item of items) {
    const bucketKey = `${item.subject ?? 'unassigned'}:${item.geneKey}`
    const bucket = bucketMap.get(bucketKey) ?? { items: [], unresolvedCount: 0 }
    bucket.items.push(item)
    if (!item.resolved) bucket.unresolvedCount += 1
    bucketMap.set(bucketKey, bucket)
  }

  const preExamChecklist: PreExamChecklistItem[] = [...bucketMap.entries()]
    .filter(([, bucket]) => bucket.unresolvedCount > 0 || items.every((i) => i.resolved))
    .map(([bucketKey, bucket]) => {
      const lead = bucket.items[0]
      const subjectLabel = lead.subject ? SUBJECT_LABELS[lead.subject] : '综合提醒'
      const geneMeta = MISTAKE_GENE_META[lead.geneKey]
      const actionHint = lead.suggestion || lead.observation
      return {
        id: bucketKey,
        geneKey: lead.geneKey,
        geneLabel: geneMeta.label,
        subject: lead.subject,
        subjectLabel,
        headline: `${subjectLabel} · ${geneMeta.label}`,
        actionHint,
        occurrenceCount: bucket.items.length,
        unresolvedCount: bucket.unresolvedCount,
        latestExamTitle: lead.examTitle,
        latestExamId: lead.examId,
        attachmentId: lead.attachmentId,
      }
    })
    .sort((a, b) => b.unresolvedCount - a.unresolvedCount || b.occurrenceCount - a.occurrenceCount)
    .slice(0, 8)

  return {
    items,
    totalMistakes,
    resolvedCount,
    unresolvedCount,
    resolutionRate,
    coveredExamCount: examIds.size,
    coveredAttachmentCount: attachmentIds.size,
    topGene: geneStats[0] ?? null,
    geneStats,
    subjectStats,
    preExamChecklist,
  }
}

export function formatPreExamChecklistText(
  studentName: string,
  checklist: readonly PreExamChecklistItem[],
): string {
  if (!checklist.length) return `${studentName}的考前 5 分钟避坑清单暂无可提醒条目。`
  const header = `【${studentName} · 考前 5 分钟避坑清单】`
  const lines = checklist.map(
    (item, idx) =>
      `${idx + 1}. [${item.headline}｜未攻克 ${item.unresolvedCount}/${item.occurrenceCount}] ${item.actionHint}（出自《${item.latestExamTitle}》）`,
  )
  return [header, ...lines].join('\n')
}
