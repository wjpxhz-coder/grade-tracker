import { SUBJECT_LABELS } from './constants'
import { SUBJECT_CODES, type SubjectCode } from './score'

export interface ParsedSubjectMatch {
  score?: number
  fullScore?: number
  rank?: number
  participantCount?: number
  rawMatch: string
}

export interface ParsedExamScoreText {
  title?: string
  examDate?: string
  totalScore?: number
  totalFullScore?: number
  rankValue?: number
  participantCount?: number
  subjects: Partial<Record<SubjectCode, ParsedSubjectMatch>>
  matchedCount: number
  unmatchedLines: string[]
  warnings: string[]
}

const SUBJECT_ALIASES: Array<{ code: SubjectCode; pattern: RegExp }> = [
  { code: 'chinese', pattern: /(?:^|[\s,，;；|｜/])(语文|语)(?=[\s:：/|｜\d]|$)/ },
  { code: 'math', pattern: /(?:^|[\s,，;；|｜/])(数学|数)(?=[\s:：/|｜\d]|$)/ },
  { code: 'english', pattern: /(?:^|[\s,，;；|｜/])(英语|外语|英)(?=[\s:：/|｜\d]|$)/ },
  { code: 'biology', pattern: /(?:^|[\s,，;；|｜/])(生物|生)(?=[\s:：/|｜\d]|$)/ },
  { code: 'chemistry', pattern: /(?:^|[\s,，;；|｜/])(化学|化)(?=[\s:：/|｜\d]|$)/ },
  { code: 'physics', pattern: /(?:^|[\s,，;；|｜/])(物理|物)(?=[\s:：/|｜\d]|$)/ },
]

function detectSubjectTokens(line: string): Array<{ code: SubjectCode; index: number; end: number }> {
  const hits: Array<{ code: SubjectCode; index: number; end: number }> = []
  const re = /(语文|数学|英语|外语|生物|化学|物理|(?<![\u4e00-\u9fa5A-Za-z0-9])[语数英物化生](?=[\s:：/\d]|$))/g
  let match: RegExpExecArray | null
  while ((match = re.exec(line)) !== null) {
    const token = match[1]
    const code: SubjectCode | null =
      token === '语文' || token === '语' ? 'chinese'
        : token === '数学' || token === '数' ? 'math'
          : token === '英语' || token === '外语' || token === '英' ? 'english'
            : token === '生物' || token === '生' ? 'biology'
              : token === '化学' || token === '化' ? 'chemistry'
                : token === '物理' || token === '物' ? 'physics'
                  : null
    if (code) hits.push({ code, index: match.index, end: match.index + token.length })
  }
  return hits
}

function normalizeDateToken(raw: string): string | undefined {
  const iso = raw.match(/\b(20\d{2})[-/.年](\d{1,2})[-/.月](\d{1,2})日?\b/)
  if (iso) {
    const [, y, m, d] = iso
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`
  }
  const md = raw.match(/(?<!\d)(\d{1,2})月(\d{1,2})日?(?!\d)/)
  if (md) {
    const year = new Date().getFullYear()
    return `${year}-${md[1].padStart(2, '0')}-${md[2].padStart(2, '0')}`
  }
  return undefined
}

function parseMetricsSegment(segment: string, warnings: Set<string>): {
  score?: number
  fullScore?: number
  rank?: number
  participantCount?: number
} {
  let working = segment
  let rank: number | undefined
  let participantCount: number | undefined
  let fullScore: number | undefined

  if (/班排|班级排名/.test(working)) {
    warnings.add('检测到“班排/班级排名”字样；系统仅记录年级或学科排名，请核对已提取的名次是否为级排。')
  }

  // Extract total participants explicitly mentioned: 共1400人 / 参考1400人 / 1400人参加
  const participantMatch = working.match(/(?:共|总人数|参考人数|参考)\s*[:：]?\s*(\d{2,6})\s*人?/)
  if (participantMatch) {
    participantCount = Number(participantMatch[1])
    working = working.replace(participantMatch[0], ' ')
  }

  // Extract explicit full score: 满分150 / 满分:150
  const explicitFullMatch = working.match(/满分\s*[:：]?\s*(\d{2,4}(?:\.\d{1,2})?)/)
  if (explicitFullMatch) {
    fullScore = Number(explicitFullMatch[1])
    working = working.replace(explicitFullMatch[0], ' ')
  }

  // Extract rank + optional denominator: 级排 35/1400, 年排35, 第35名, 排名: 18
  const rankSlashMatch = working.match(/(?:年级排名|级排|年排|校排|总排名|单科排名|排名|名次|第)\s*[:：]?\s*(\d{1,6})\s*(?:名)?\s*[/／]\s*(\d{2,6})/)
  if (rankSlashMatch) {
    rank = Number(rankSlashMatch[1])
    participantCount = participantCount ?? Number(rankSlashMatch[2])
    working = working.replace(rankSlashMatch[0], ' ')
  } else {
    const rankMatch = working.match(/(?:年级排名|级排|年排|校排|总排名|单科排名|排名|名次)\s*[:：]?\s*第?\s*(\d{1,6})\s*名?|第\s*(\d{1,6})\s*名/)
    if (rankMatch) {
      rank = Number(rankMatch[1] ?? rankMatch[2])
      working = working.replace(rankMatch[0], ' ')
    }
  }

  // Ignore "第X题" etc. if remaining numbers exist; extract score[/fullScore]
  let score: number | undefined
  const scoreSlashMatch = working.match(/(?<![\d.])(\d{1,4}(?:\.\d{1,2})?)\s*[/／]\s*(\d{2,4}(?:\.\d{1,2})?)/)
  if (scoreSlashMatch) {
    score = Number(scoreSlashMatch[1])
    fullScore = fullScore ?? Number(scoreSlashMatch[2])
  } else {
    const scoreExplicit = working.match(/(?:得分|成绩|分数)\s*[:：]?\s*(\d{1,4}(?:\.\d{1,2})?)/)
    if (scoreExplicit) {
      score = Number(scoreExplicit[1])
    } else {
      const plain = working.match(/(?<![\d.])(\d{1,4}(?:\.\d{1,2})?)(?:\s*分)?/)
      if (plain) score = Number(plain[1])
    }
  }

  if (score !== undefined && (!Number.isFinite(score) || score < 0 || score > 2000)) score = undefined
  if (fullScore !== undefined && (!Number.isFinite(fullScore) || fullScore <= 0 || fullScore > 2000)) fullScore = undefined
  if (score !== undefined && fullScore !== undefined && score > fullScore) {
    warnings.add(`数值 ${score}/${fullScore} 异常（得分大于满分），已忽略得分。`)
    score = undefined
  }
  if (rank !== undefined && (!Number.isInteger(rank) || rank < 1)) rank = undefined
  if (participantCount !== undefined && (!Number.isInteger(participantCount) || participantCount < 1)) participantCount = undefined
  if (rank !== undefined && participantCount !== undefined && rank > participantCount) {
    warnings.add(`排名 ${rank} 大于参考人数 ${participantCount}，请手动确认。`)
    rank = undefined
  }

  return { score, fullScore, rank, participantCount }
}

function tryParseTabularBlock(lines: string[], result: ParsedExamScoreText): boolean {
  if (lines.length < 2) return false
  const headerIdx = lines.findIndex((line) => detectSubjectTokens(line).length >= 3)
  if (headerIdx === -1 || headerIdx + 1 >= lines.length) return false

  const headerLine = lines[headerIdx]
  const valueLine = lines[headerIdx + 1]
  const headerCells = headerLine.split(/[\t|,，]+|\s{2,}/).map((c) => c.trim()).filter(Boolean)
  const valueCells = valueLine.split(/[\t|,，]+|\s{2,}/).map((c) => c.trim()).filter(Boolean)
  if (headerCells.length < 3 || valueCells.length < headerCells.length - 1) return false

  let assigned = 0
  headerCells.forEach((header, idx) => {
    const val = valueCells[idx]
    if (!val) return
    const numMatch = val.match(/^(\d{1,4}(?:\.\d{1,2})?)(?:\s*[/／]\s*(\d{2,4}))?$/)
    if (/总分|合计|总成绩/.test(header) && numMatch) {
      result.totalScore = Number(numMatch[1])
      if (numMatch[2]) result.totalFullScore = Number(numMatch[2])
      assigned += 1
      return
    }
    if (/年级排名|级排|年排|排名|名次/.test(header)) {
      const rm = val.match(/^(\d{1,6})(?:\s*[/／]\s*(\d{2,6}))?$/)
      if (rm) {
        result.rankValue = Number(rm[1])
        if (rm[2]) result.participantCount = Number(rm[2])
        assigned += 1
      }
      return
    }
    const subHit = detectSubjectTokens(header)[0]
    if (subHit && numMatch) {
      result.subjects[subHit.code] = {
        score: Number(numMatch[1]),
        ...(numMatch[2] ? { fullScore: Number(numMatch[2]) } : {}),
        rawMatch: `${header}: ${val}`,
      }
      assigned += 1
    }
  })
  return assigned >= 2
}

/**
 * Parses pasted WeChat notifications or school score system snippets into structured form values.
 */
export function parseExamScoreText(rawText: string): ParsedExamScoreText {
  const warnings = new Set<string>()
  const result: ParsedExamScoreText = {
    subjects: {},
    matchedCount: 0,
    unmatchedLines: [],
    warnings: [],
  }
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  if (!lines.length) {
    return { ...result, warnings: [] }
  }

  // First try tabular extraction (header line + row line from academic portal)
  const tabularMatched = tryParseTabularBlock(lines, result)

  for (const line of lines) {
    if (!result.examDate) {
      const dt = normalizeDateToken(line)
      if (dt) result.examDate = dt
    }

    // Check title heuristic: line containing exam keywords without leading subject score
    if (
      !result.title &&
      /(?:期中|期末|月考|模考|模拟|联考|统考|测验|调考|摸底|周测|质检|一模|二模|三模)/.test(line) &&
      detectSubjectTokens(line).length === 0 &&
      !/总分|级排|年级排名/.test(line)
    ) {
      const cleanedTitle = line
        .replace(/^(?:考试名称|考试|名称)\s*[:：]\s*/, '')
        .replace(/\b20\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}日?\b/, '')
        .trim()
      if (cleanedTitle.length >= 2 && cleanedTitle.length <= 80) {
        result.title = cleanedTitle
      }
    }

    if (tabularMatched && detectSubjectTokens(line).length >= 3) {
      continue
    }

    // Check inline multi-subject, total score, or explicit overall rank markers
    const subjectHits = detectSubjectTokens(line)
    const totalMatches = [...line.matchAll(/(?:总分|总成绩|合计|总计)/g)]
    const overallRankMatches = [...line.matchAll(/(?:年级排名|级排|年排|校排|总排名)/g)]

    if (subjectHits.length > 0 || totalMatches.length > 0) {
      const markers: Array<{ type: 'subject' | 'total' | 'overall_rank'; code?: SubjectCode; index: number; end: number }> = [
        ...subjectHits.map((h) => ({ type: 'subject' as const, code: h.code, index: h.index, end: h.end })),
        ...totalMatches
          .filter((m) => m.index !== undefined)
          .map((m) => ({ type: 'total' as const, index: m.index!, end: m.index! + m[0].length })),
        ...overallRankMatches
          .filter((m) => m.index !== undefined)
          .map((m) => ({ type: 'overall_rank' as const, index: m.index!, end: m.index! + m[0].length })),
      ].sort((a, b) => a.index - b.index)

      for (let i = 0; i < markers.length; i += 1) {
        const cur = markers[i]
        const nextIdx = i + 1 < markers.length ? markers[i + 1].index : line.length
        const seg = line.slice(cur.end, nextIdx)
        const parsed = parseMetricsSegment(
          cur.type === 'overall_rank' ? `年级排名${seg}` : seg,
          warnings,
        )

        if (cur.type === 'total' || cur.type === 'overall_rank') {
          if (cur.type === 'total' && parsed.score !== undefined) result.totalScore = parsed.score
          if (cur.type === 'total' && parsed.fullScore !== undefined) result.totalFullScore = parsed.fullScore
          if (parsed.rank !== undefined) result.rankValue = parsed.rank
          if (parsed.participantCount !== undefined) result.participantCount = parsed.participantCount
        } else if (cur.code) {
          const existing = result.subjects[cur.code]
          if (
            parsed.score !== undefined ||
            parsed.fullScore !== undefined ||
            parsed.rank !== undefined ||
            parsed.participantCount !== undefined
          ) {
            result.subjects[cur.code] = {
              score: parsed.score ?? existing?.score,
              fullScore: parsed.fullScore ?? existing?.fullScore,
              rank: parsed.rank ?? existing?.rank,
              participantCount: parsed.participantCount ?? existing?.participantCount,
              rawMatch: `${SUBJECT_LABELS[cur.code]}${seg.trim()}`,
            }
          }
        }
      }
      continue
    }

    // Check standalone rank / participant lines (no subject, no total label)
    if (/(?:年级排名|级排|年排|校排|排名|名次|第\s*\d+\s*名|参考人数|共\s*\d+\s*人)/.test(line)) {
      const parsed = parseMetricsSegment(line, warnings)
      if (parsed.rank !== undefined) result.rankValue = parsed.rank
      if (parsed.participantCount !== undefined) result.participantCount = parsed.participantCount
      if (parsed.rank !== undefined || parsed.participantCount !== undefined) continue
    }

    if (line.length > 2) {
      result.unmatchedLines.push(line)
    }
  }

  result.matchedCount =
    SUBJECT_CODES.filter((code) => result.subjects[code] !== undefined).length +
    (result.totalScore !== undefined ? 1 : 0) +
    (result.rankValue !== undefined ? 1 : 0)
  result.warnings = [...warnings]
  return result
}

void SUBJECT_ALIASES
