import { EXAM_STAMP_OPTIONS, SUBJECT_LABELS } from './constants'
import { downloadBlob } from './export'
import { formatDate, formatScore } from './format'
import { calculateScoreRate, type SubjectCode, type TrendPoint } from './score'
import type { AiAttachmentInsight, Exam, ExamNote, ExamStamp, SubjectScore } from '../types/domain'

export interface ReplayPosterModel {
  title: string
  subtitle: string
  studentName: string
  accentHex: string
  softHex: string
  points: Array<{ label: string; rate: number | null; scoreText: string; rankText: string }>
  latestTitle: string
  latestStats: Array<{ label: string; value: string }>
  stampLines: string[]
  noteSnippet: string | null
  footerDate: string
}

export interface ExamReviewPosterModel {
  title: string
  dateText: string
  ownerName: string
  accentHex: string
  softHex: string
  totalText: string
  rateText: string
  rankText: string
  comparableText: string
  subjects: Array<{ label: string; scoreText: string; rate: number | null; rankText: string }>
  stamps: string[]
  mistakes: string[]
  noteText: string | null
  footerDate: string
}

export function buildReplayPosterModel(options: {
  studentName: string
  accentKey?: 'sage' | 'peach'
  metricLabel: string
  points: readonly TrendPoint[]
  stamps?: readonly ExamStamp[]
  notes?: readonly ExamNote[]
  now?: Date
}): ReplayPosterModel {
  const isPeach = options.accentKey === 'peach'
  const latest = options.points[options.points.length - 1]
  const first = options.points[0]
  const rateDelta =
    latest && first && latest.scoreRate !== null && first.scoreRate !== null && options.points.length > 1
      ? latest.scoreRate - first.scoreRate
      : null

  const latestStamps = (options.stamps ?? []).slice(0, 2).map((stamp) => {
    const meta = EXAM_STAMP_OPTIONS.find((item) => item.type === stamp.stamp_type)
    return `${meta?.glyph ?? '★'} ${meta?.label ?? '鼓励印章'}${stamp.message ? `：「${stamp.message}」` : ''}`
  })
  const latestNote = options.notes?.find((n) => !n.parent_note_id)?.content?.trim() ?? null

  return {
    title: `${options.studentName}的${options.metricLabel}成长纪念`,
    subtitle: options.points.length > 0
      ? `共 ${options.points.length} 场轨迹 · ${first.examDate} ~ ${latest.examDate}`
      : '成长手账纪念页',
    studentName: options.studentName,
    accentHex: isPeach ? '#a65f46' : '#3f6e5a',
    softHex: isPeach ? '#f6e7e1' : '#e5efe9',
    points: options.points.slice(-12).map((p) => ({
      label: p.examDate.slice(5).replace('-', '/'),
      rate: p.scoreRate,
      scoreText: p.score !== null ? formatScore(p.score, p.maxScore) : '—',
      rankText: p.rank !== null ? `第 ${p.rank} 名` : '—',
    })),
    latestTitle: latest ? `${latest.examName}（${formatDate(latest.examDate)}）` : '暂未录入',
    latestStats: [
      { label: '最新成绩', value: latest?.score !== null && latest?.score !== undefined ? formatScore(latest.score, latest.maxScore) : '—' },
      { label: '最新得分率', value: latest?.scoreRate !== null && latest?.scoreRate !== undefined ? `${latest.scoreRate.toFixed(1)}%` : '—' },
      { label: '阶段净变化', value: rateDelta !== null ? `${rateDelta >= 0 ? '+' : ''}${rateDelta.toFixed(1)} 个点` : '—' },
      { label: '最新排名', value: latest?.rank !== null && latest?.rank !== undefined ? `第 ${latest.rank} 名` : '—' },
    ],
    stampLines: latestStamps,
    noteSnippet: latestNote ? latestNote.slice(0, 140) : null,
    footerDate: (options.now ?? new Date()).toISOString().slice(0, 10),
  }
}

export function buildExamReviewPosterModel(options: {
  exam: Exam
  ownerName: string
  accentKey?: 'sage' | 'peach'
  scores: readonly SubjectScore[]
  stamps: readonly ExamStamp[]
  notes: readonly ExamNote[]
  insights?: readonly AiAttachmentInsight[]
  comparableText?: string
  now?: Date
}): ExamReviewPosterModel {
  const isPeach = options.accentKey === 'peach'
  const rate = calculateScoreRate(options.exam.total_score, options.exam.total_full_score)
  const mistakes: string[] = []
  for (const ins of options.insights ?? []) {
    for (const m of ins.details?.mistakes ?? []) {
      mistakes.push(`【${m.location}】${m.observation}${m.suggestion ? ` → ${m.suggestion}` : ''}`)
      if (mistakes.length >= 5) break
    }
    if (mistakes.length >= 5) break
  }

  return {
    title: options.exam.title,
    dateText: `${formatDate(options.exam.exam_date)}${options.exam.category ? ` · ${options.exam.category}` : ''}`,
    ownerName: options.ownerName,
    accentHex: isPeach ? '#a65f46' : '#3f6e5a',
    softHex: isPeach ? '#f6e7e1' : '#e5efe9',
    totalText: formatScore(options.exam.total_score, options.exam.total_full_score),
    rateText: rate !== null ? `${rate.toFixed(1)}%` : '—',
    rankText: options.exam.rank_value !== null
      ? `第 ${options.exam.rank_value} 名${options.exam.participant_count ? ` / ${options.exam.participant_count} 人` : ''}`
      : '未录入',
    comparableText: options.comparableText ?? '记录已存档',
    subjects: options.scores
      .filter((s) => s.score !== null || s.rank_value !== null)
      .map((s) => ({
        label: SUBJECT_LABELS[s.subject as SubjectCode] ?? s.subject,
        scoreText: formatScore(s.score, s.full_score),
        rate: calculateScoreRate(s.score, s.full_score),
        rankText: s.rank_value !== null ? `#${s.rank_value}` : '',
      })),
    stamps: options.stamps.map((stamp) => {
      const meta = EXAM_STAMP_OPTIONS.find((item) => item.type === stamp.stamp_type)
      return `${meta?.glyph ?? '★'} ${meta?.label ?? '鼓励印章'}${stamp.message ? `：${stamp.message}` : ''}`
    }),
    mistakes,
    noteText: options.notes.find((n) => !n.parent_note_id)?.content?.trim().slice(0, 180) ?? null,
    footerDate: (options.now ?? new Date()).toISOString().slice(0, 10),
  }
}

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines = 4): string[] {
  const lines: string[] = []
  let line = ''
  for (const ch of text.replace(/\s+/g, ' ').trim()) {
    const test = line + ch
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line)
      line = ch
      if (lines.length >= maxLines) break
    } else {
      line = test
    }
  }
  if (line && lines.length < maxLines) lines.push(line)
  if (lines.length === maxLines && text.length > lines.join('').length) {
    lines[maxLines - 1] = `${lines[maxLines - 1].slice(0, Math.max(1, lines[maxLines - 1].length - 1))}…`
  }
  return lines
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

export function renderReplayPosterCanvas(model: ReplayPosterModel): HTMLCanvasElement {
  const width = 900
  const extraHeight = (model.stampLines.length ? 90 : 0) + (model.noteSnippet ? 115 : 0)
  const height = 980 + extraHeight
  const scale = 2
  const canvas = document.createElement('canvas')
  canvas.width = width * scale
  canvas.height = height * scale
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas

  ctx.scale(scale, scale)
  ctx.fillStyle = '#f6f5f0'
  ctx.fillRect(0, 0, width, height)

  // Outer editorial border & top accent bar
  ctx.fillStyle = model.accentHex
  ctx.fillRect(0, 0, width, 10)
  ctx.fillStyle = '#fffefb'
  ctx.strokeStyle = '#d8ded9'
  ctx.lineWidth = 2
  roundRect(ctx, 40, 44, width - 80, height - 108, 22)
  ctx.fill()
  ctx.stroke()

  // Medallion with student initial (no remote image fetch -> taint-free!)
  ctx.fillStyle = model.softHex
  ctx.beginPath()
  ctx.arc(104, 114, 30, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = model.accentHex
  ctx.font = 'bold 24px Georgia, serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(model.studentName.slice(0, 1) || '芽', 104, 115)

  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = '#58655d'
  ctx.font = '600 14px system-ui, sans-serif'
  ctx.fillText('OUR GROWTH JOURNAL · 成长纪念手账', 152, 96)

  ctx.fillStyle = '#17231d'
  ctx.font = 'bold 30px Georgia, serif'
  ctx.fillText(model.title, 152, 134)

  ctx.fillStyle = '#58655d'
  ctx.font = '15px system-ui, sans-serif'
  ctx.fillText(model.subtitle, 80, 184)

  // Stat tiles
  let cursorY = 210
  const tileW = (width - 160 - 36) / 4
  model.latestStats.forEach((stat, idx) => {
    const x = 80 + idx * (tileW + 12)
    ctx.fillStyle = '#f8f8f4'
    ctx.strokeStyle = '#e2e7e2'
    ctx.lineWidth = 1.2
    roundRect(ctx, x, cursorY, tileW, 84, 12)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = '#58655d'
    ctx.font = '13px system-ui, sans-serif'
    ctx.fillText(stat.label, x + 14, cursorY + 28)
    ctx.fillStyle = idx === 1 ? model.accentHex : '#17231d'
    ctx.font = 'bold 20px system-ui, sans-serif'
    ctx.fillText(stat.value, x + 14, cursorY + 60)
  })

  // Trajectory canvas
  cursorY = 324
  const chartX = 80
  const chartW = width - 160
  const chartH = 290
  ctx.fillStyle = '#fffefb'
  ctx.strokeStyle = '#e2e7e2'
  roundRect(ctx, chartX, cursorY, chartW, chartH, 16)
  ctx.fill()
  ctx.stroke()

  ctx.fillStyle = '#58655d'
  ctx.font = '600 14px system-ui, sans-serif'
  ctx.fillText(`得分率轨迹概览 · 最新：${model.latestTitle}`, chartX + 20, cursorY + 30)

  const ratePts = model.points.filter((p) => p.rate !== null) as Array<{ label: string; rate: number }>
  if (ratePts.length > 0) {
    const rates = ratePts.map((p) => p.rate)
    const minRate = Math.max(0, Math.floor(Math.min(...rates) / 5) * 5 - 5)
    const maxRate = Math.min(100, Math.ceil(Math.max(...rates) / 5) * 5 + 5)
    const span = Math.max(10, maxRate - minRate)
    const plotLeft = chartX + 44
    const plotRight = chartX + chartW - 36
    const plotTop = cursorY + 64
    const plotBottom = cursorY + chartH - 46

    ctx.strokeStyle = '#ecefe9'
    ctx.lineWidth = 1
    for (let g = 0; g <= 3; g += 1) {
      const gy = plotTop + ((plotBottom - plotTop) * g) / 3
      ctx.beginPath()
      ctx.moveTo(plotLeft, gy)
      ctx.lineTo(plotRight, gy)
      ctx.stroke()
    }

    const coords = ratePts.map((pt, i) => ({
      x: ratePts.length === 1 ? (plotLeft + plotRight) / 2 : plotLeft + ((plotRight - plotLeft) * i) / (ratePts.length - 1),
      y: plotBottom - ((pt.rate - minRate) / span) * (plotBottom - plotTop),
      label: pt.label,
      rate: pt.rate,
    }))

    ctx.strokeStyle = model.accentHex
    ctx.lineWidth = 3.5
    ctx.beginPath()
    coords.forEach((pt, idx) => {
      if (idx === 0) ctx.moveTo(pt.x, pt.y)
      else ctx.lineTo(pt.x, pt.y)
    })
    ctx.stroke()

    coords.forEach((pt) => {
      ctx.fillStyle = '#fffefb'
      ctx.beginPath()
      ctx.arc(pt.x, pt.y, 6, 0, Math.PI * 2)
      ctx.fill()
      ctx.strokeStyle = model.accentHex
      ctx.lineWidth = 3
      ctx.stroke()

      ctx.fillStyle = '#17231d'
      ctx.font = 'bold 12px system-ui, sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText(`${pt.rate.toFixed(1)}%`, pt.x, pt.y - 12)
      ctx.fillStyle = '#6b786f'
      ctx.font = '11px system-ui, sans-serif'
      ctx.fillText(pt.label, pt.x, plotBottom + 22)
    })
    ctx.textAlign = 'left'
  }

  cursorY = 642
  if (model.stampLines.length) {
    ctx.fillStyle = '#f8f8f4'
    roundRect(ctx, 80, cursorY, width - 160, 72, 12)
    ctx.fill()
    ctx.fillStyle = '#a65f46'
    ctx.font = '600 14px system-ui, sans-serif'
    ctx.fillText('伴侣印章与寄语', 98, cursorY + 26)
    ctx.fillStyle = '#17231d'
    ctx.font = '15px system-ui, sans-serif'
    ctx.fillText(model.stampLines.join('   ·   ').slice(0, 62), 98, cursorY + 52)
    cursorY += 90
  }

  if (model.noteSnippet) {
    ctx.fillStyle = '#f8f8f4'
    roundRect(ctx, 80, cursorY, width - 160, 102, 12)
    ctx.fill()
    ctx.fillStyle = '#58655d'
    ctx.font = '600 14px system-ui, sans-serif'
    ctx.fillText('手账心得摘录', 98, cursorY + 26)
    ctx.fillStyle = '#334239'
    ctx.font = '14px system-ui, sans-serif'
    wrapTextLines(ctx, model.noteSnippet, width - 200, 3).forEach((ln, idx) => {
      ctx.fillText(ln, 98, cursorY + 50 + idx * 20)
    })
  }

  ctx.fillStyle = '#6b786f'
  ctx.font = '13px system-ui, sans-serif'
  ctx.fillText(`我们的成绩手账 · 导出于 ${model.footerDate}`, 80, height - 92)
  return canvas
}

export function renderExamReviewPosterCanvas(model: ExamReviewPosterModel): HTMLCanvasElement {
  const width = 900
  const height = 1120
  const scale = 2
  const canvas = document.createElement('canvas')
  canvas.width = width * scale
  canvas.height = height * scale
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas

  ctx.scale(scale, scale)
  ctx.fillStyle = '#f6f5f0'
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = model.accentHex
  ctx.fillRect(0, 0, width, 10)

  ctx.fillStyle = '#fffefb'
  ctx.strokeStyle = '#d8ded9'
  ctx.lineWidth = 2
  roundRect(ctx, 40, 44, width - 80, height - 108, 22)
  ctx.fill()
  ctx.stroke()

  ctx.fillStyle = '#58655d'
  ctx.font = '600 14px system-ui, sans-serif'
  ctx.fillText(`EXAM REVIEW CARD · ${model.ownerName}的成绩复盘卡`, 80, 96)

  ctx.fillStyle = '#17231d'
  ctx.font = 'bold 30px Georgia, serif'
  ctx.fillText(model.title.slice(0, 26), 80, 138)

  ctx.fillStyle = '#58655d'
  ctx.font = '15px system-ui, sans-serif'
  ctx.fillText(model.dateText, 80, 168)

  const stats = [
    { label: '总成绩', value: model.totalText },
    { label: '得分率', value: model.rateText },
    { label: '年级排名', value: model.rankText },
    { label: '可比变化', value: model.comparableText },
  ]
  const tileW = (width - 160 - 36) / 4
  stats.forEach((st, idx) => {
    const x = 80 + idx * (tileW + 12)
    ctx.fillStyle = '#f8f8f4'
    roundRect(ctx, x, 196, tileW, 82, 12)
    ctx.fill()
    ctx.fillStyle = '#58655d'
    ctx.font = '13px system-ui, sans-serif'
    ctx.fillText(st.label, x + 14, 222)
    ctx.fillStyle = idx === 1 ? model.accentHex : '#17231d'
    ctx.font = 'bold 18px system-ui, sans-serif'
    ctx.fillText(st.value.slice(0, 16), x + 14, 256)
  })

  let y = 312
  if (model.subjects.length) {
    ctx.fillStyle = '#17231d'
    ctx.font = 'bold 17px system-ui, sans-serif'
    ctx.fillText('分科明细', 80, y)
    y += 20
    model.subjects.slice(0, 6).forEach((sub) => {
      ctx.fillStyle = '#f8f8f4'
      roundRect(ctx, 80, y, width - 160, 42, 10)
      ctx.fill()
      ctx.fillStyle = '#17231d'
      ctx.font = '600 15px system-ui, sans-serif'
      ctx.fillText(sub.label, 98, y + 26)
      ctx.fillStyle = '#58655d'
      ctx.font = '14px system-ui, sans-serif'
      ctx.fillText(`${sub.scoreText} ${sub.rankText}`, 180, y + 26)

      const barX = 430
      const barW = 300
      ctx.fillStyle = '#e2e7e2'
      roundRect(ctx, barX, y + 17, barW, 8, 4)
      ctx.fill()
      if (sub.rate !== null) {
        ctx.fillStyle = model.accentHex
        roundRect(ctx, barX, y + 17, Math.max(8, (Math.min(100, sub.rate) / 100) * barW), 8, 4)
        ctx.fill()
        ctx.fillStyle = '#17231d'
        ctx.fillText(`${sub.rate.toFixed(1)}%`, barX + barW + 14, y + 26)
      }
      y += 50
    })
    y += 14
  }

  if (model.mistakes.length) {
    ctx.fillStyle = '#17231d'
    ctx.font = 'bold 17px system-ui, sans-serif'
    ctx.fillText('AI 错题提醒', 80, y)
    y += 22
    model.mistakes.slice(0, 4).forEach((m) => {
      ctx.fillStyle = '#334239'
      ctx.font = '14px system-ui, sans-serif'
      wrapTextLines(ctx, `• ${m}`, width - 170, 2).forEach((ln) => {
        ctx.fillText(ln, 84, y)
        y += 20
      })
      y += 4
    })
    y += 10
  }

  if (model.stamps.length) {
    ctx.fillStyle = '#a65f46'
    ctx.font = 'bold 15px system-ui, sans-serif'
    ctx.fillText(`伴侣印章：${model.stamps.join(' · ').slice(0, 56)}`, 80, y)
    y += 28
  }

  if (model.noteText) {
    ctx.fillStyle = '#58655d'
    ctx.font = 'bold 15px system-ui, sans-serif'
    ctx.fillText('心得摘要', 80, y)
    y += 22
    ctx.fillStyle = '#334239'
    ctx.font = '14px system-ui, sans-serif'
    wrapTextLines(ctx, model.noteText, width - 160, 4).forEach((ln) => {
      ctx.fillText(ln, 80, y)
      y += 21
    })
  }

  ctx.fillStyle = '#6b786f'
  ctx.font = '13px system-ui, sans-serif'
  ctx.fillText(`我们的成绩手账 · 导出于 ${model.footerDate}`, 80, height - 90)
  return canvas
}

export async function exportCanvasPng(canvas: HTMLCanvasElement, fileName: string): Promise<void> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => (result ? resolve(result) : reject(new Error('生成纪念长图失败，请重试。'))),
      'image/png',
    )
  })
  downloadBlob(blob, fileName)
}
