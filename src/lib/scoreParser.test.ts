import { describe, expect, it } from 'vitest'
import { parseExamScoreText } from './scoreParser'

describe('parseExamScoreText', () => {
  it('parses WeChat multi-line notifications with scores, full scores, and ranks', () => {
    const input = `
      高二下期中联考 2026-04-12
      语文：126/150（排名 18）
      数学 138.5分 满分150 第12名
      英语：131/150
      物理 88 化学 91 生物 84
      总分 658.5 / 750 级排 24/1400
    `
    const parsed = parseExamScoreText(input)
    expect(parsed.title).toBe('高二下期中联考')
    expect(parsed.examDate).toBe('2026-04-12')
    expect(parsed.subjects.chinese).toMatchObject({ score: 126, fullScore: 150, rank: 18 })
    expect(parsed.subjects.math).toMatchObject({ score: 138.5, fullScore: 150, rank: 12 })
    expect(parsed.subjects.english).toMatchObject({ score: 131, fullScore: 150 })
    expect(parsed.subjects.physics).toMatchObject({ score: 88 })
    expect(parsed.subjects.chemistry).toMatchObject({ score: 91 })
    expect(parsed.subjects.biology).toMatchObject({ score: 84 })
    expect(parsed.totalScore).toBe(658.5)
    expect(parsed.totalFullScore).toBe(750)
    expect(parsed.rankValue).toBe(24)
    expect(parsed.participantCount).toBe(1400)
  })

  it('parses tab-separated academic portal tables', () => {
    const input = `
      语文\t数学\t英语\t物理\t化学\t生物\t总分\t级排
      121\t140\t133\t90\t86\t88\t658\t32/1350
    `
    const parsed = parseExamScoreText(input)
    expect(parsed.subjects.chinese?.score).toBe(121)
    expect(parsed.subjects.math?.score).toBe(140)
    expect(parsed.subjects.biology?.score).toBe(88)
    expect(parsed.totalScore).toBe(658)
    expect(parsed.rankValue).toBe(32)
    expect(parsed.participantCount).toBe(1350)
  })

  it('warns on class rank mentions and drops invalid score > fullScore', () => {
    const parsed = parseExamScoreText('数学 160/150 班排 3')
    expect(parsed.subjects.math?.score).toBeUndefined()
    expect(parsed.warnings.some((w) => w.includes('班排'))).toBe(true)
    expect(parsed.warnings.some((w) => w.includes('得分大于满分'))).toBe(true)
  })

  it('keeps trailing overall grade rank separate from the last subject on single-line summaries', () => {
    const parsed = parseExamScoreText('语文 125 数学 141 级排 19/1400')
    expect(parsed.subjects.math?.score).toBe(141)
    expect(parsed.subjects.math?.rank).toBeUndefined()
    expect(parsed.rankValue).toBe(19)
    expect(parsed.participantCount).toBe(1400)
  })
})
