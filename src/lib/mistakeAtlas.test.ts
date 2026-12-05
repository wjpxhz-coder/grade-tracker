import { describe, expect, it } from 'vitest'
import type { AiMistakeInsightWithContext, AiMistakeResolution } from '../types/domain'
import {
  buildMistakeAtlas,
  classifyMistakeCause,
  computeMistakeFingerprint,
  formatMistakeQuote,
  formatPreExamChecklistText,
} from './mistakeAtlas'

function makeContextInsight(overrides: Partial<AiMistakeInsightWithContext> = {}): AiMistakeInsightWithContext {
  return {
    id: 'ins-1',
    attachment_id: 'att-1',
    exam_id: 'exam-1',
    sha256: 'a'.repeat(64),
    model: 'agnes-2.5-flash',
    prompt_version: 'exam-image-summary-v1',
    title: '数学答题卡分析',
    summary: '总体稳定，计算步骤需放慢检查。',
    key_findings: [],
    confidence: 0.9,
    details: {
      document_type: 'answer_sheet',
      overview: '数学答题卡',
      visible_scores: [],
      mistakes: [
        {
          location: '第 18 题第 (2) 问',
          observation: '移项时正负号抄反导致结果偏差',
          likely_cause: '步骤跳转过快且缺少计算验算',
          suggestion: '草稿纸对齐写每一步符号并回代检验',
        },
        {
          location: '第 21 题',
          observation: '忽略定义域 x > 0 条件',
          likely_cause: '审题漏看括号约束',
          suggestion: '圈出全部自变量取值范围再动笔',
        },
      ],
      annotations: [],
      study_signals: [],
      uncertainties: [],
    },
    usage: null,
    analyzed_by: 'user-1',
    created_at: '2026-12-01T08:00:00Z',
    updated_at: '2026-12-01T08:00:00Z',
    attachment: {
      id: 'att-1',
      category: 'answer_sheet',
      subject: 'math',
      original_name: '数学答题卡.png',
      page_order: 0,
      sha256: 'a'.repeat(64),
    },
    exam: {
      id: 'exam-1',
      student_id: 'user-1',
      title: '12 月月考',
      exam_date: '2026-12-01',
      kind: 'comprehensive',
      primary_subject: null,
      visibility: 'shared',
    },
    ...overrides,
  }
}

describe('mistakeAtlas helpers', () => {
  it('computes stable fingerprints immune to whitespace and case variation', () => {
    const a = computeMistakeFingerprint('第 18 题', '符号 处理  有误')
    const b = computeMistakeFingerprint(' 第 18 题 ', '符号 处理 有误')
    const c = computeMistakeFingerprint('第 19 题', '符号 处理 有误')
    expect(a).toBe(b)
    expect(a).not.toBe(c)
    expect(a).toMatch(/^m1_[0-9a-f]{16}$/)
  })

  it('classifies common mistake causes accurately', () => {
    expect(classifyMistakeCause({ likely_cause: '正负号抄反导致移项算错' })).toBe('calculation')
    expect(classifyMistakeCause({ likely_cause: '审题漏看定义域限制条件' })).toBe('reading')
    expect(classifyMistakeCause({ likely_cause: '分类讨论遗漏边界情况，步骤不完整' })).toBe('steps')
    expect(classifyMistakeCause({ likely_cause: '最后一道大题时间不够来不及写' })).toBe('time')
  })

  it('aggregates cross-exam mistakes, resolution progress, and pre-exam checklist', () => {
    const insight = makeContextInsight()
    const resolvedFp = computeMistakeFingerprint('第 21 题', '忽略定义域 x > 0 条件')
    const resolutions: AiMistakeResolution[] = [{
      id: 'res-1',
      exam_id: 'exam-1',
      attachment_id: 'att-1',
      mistake_fingerprint: resolvedFp,
      resolved_by: 'user-1',
      resolved_at: '2026-12-02T10:00:00Z',
    }]

    const atlas = buildMistakeAtlas([insight], resolutions)
    expect(atlas.totalMistakes).toBe(2)
    expect(atlas.resolvedCount).toBe(1)
    expect(atlas.unresolvedCount).toBe(1)
    expect(atlas.resolutionRate).toBe(50)
    expect(atlas.items[0].resolved).toBe(false)
    expect(atlas.items[0].location).toBe('第 18 题第 (2) 问')
    expect(atlas.preExamChecklist).toHaveLength(1)
    expect(atlas.preExamChecklist[0].headline).toContain('数学')

    const formatted = formatPreExamChecklistText('小芽', atlas.preExamChecklist)
    expect(formatted).toContain('【小芽 · 考前 5 分钟避坑清单】')
    expect(formatted).toContain('12 月月考')
  })

  it('formats structured quote snippets cleanly', () => {
    const text = formatMistakeQuote({
      subjectLabel: '数学',
      location: '第 18 题',
      observation: '移项变号错误',
      likelyCause: '无法从图片判断',
      suggestion: '逐步检查符号',
    })
    expect(text).toContain('【数学 · 第 18 题】移项变号错误')
    expect(text).not.toContain('无法从图片判断')
    expect(text).toContain('订正动作：逐步检查符号')
  })
})
