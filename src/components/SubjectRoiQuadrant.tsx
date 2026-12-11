import { Compass } from 'lucide-react'
import { useMemo } from 'react'
import { buildSubjectRoiQuadrant, type RoiQuadrantKey } from '../lib/companion'
import type { SubjectCode } from '../lib/score'
import type { Exam, SubjectScore } from '../types/domain'

const QUADRANT_BADGE_TONE: Record<RoiQuadrantKey, string> = {
  breakthrough: 'roi-tag--breakthrough',
  rebound: 'roi-tag--rebound',
  stable: 'roi-tag--stable',
  foundation: 'roi-tag--foundation',
}

export function SubjectRoiQuadrant({
  exams,
  subjectScores,
  activeMetric,
  onSelectSubject,
}: {
  exams: readonly Exam[]
  subjectScores: readonly SubjectScore[]
  activeMetric: string
  onSelectSubject: (subject: SubjectCode) => void
}) {
  const summary = useMemo(
    () => buildSubjectRoiQuadrant(exams, subjectScores),
    [exams, subjectScores],
  )

  if (summary.points.length < 2) return null

  // SVG plot geometry
  const W = 580
  const H = 310
  const padL = 48
  const padR = 24
  const padT = 26
  const padB = 38
  const plotW = W - padL - padR
  const plotH = H - padT - padB

  const xMin = 40
  const xMax = 100
  const yMax = Math.max(12, Math.ceil(Math.max(...summary.points.map((p) => p.volatility)) / 4) * 4 + 2)

  const toX = (meanRate: number) =>
    padL + ((Math.min(xMax, Math.max(xMin, meanRate)) - xMin) / (xMax - xMin)) * plotW
  const toY = (vol: number) =>
    padT + plotH - (Math.min(yMax, Math.max(0, vol)) / yMax) * plotH

  const midX = toX(summary.xThreshold)
  const midY = toY(summary.yThreshold)

  return (
    <section className="panel roi-quadrant" aria-labelledby="roi-quadrant-title">
      <div className="section-heading">
        <div>
          <p className="eyebrow">学科策略罗盘</p>
          <h2 id="roi-quadrant-title">提分性价比象限图</h2>
        </div>
        {summary.topPriority ? (
          <div className="roi-priority-pill">
            <Compass size={15} aria-hidden="true" />
            <span>
              当前最值得优先投入：<strong>{summary.topPriority.label}</strong>（{summary.topPriority.quadrantLabel}）
            </span>
          </div>
        ) : null}
      </div>

      <div className="roi-quadrant__layout">
        <div className="roi-quadrant__chart">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label="六科平均得分率与波动率四象限罗盘，点击科目气泡可切换上方曲线"
          >
            {/* Quadrant corner tints */}
            <rect x={padL} y={padT} width={midX - padL} height={midY - padT} className="roi-zone roi-zone--breakthrough" />
            <rect x={midX} y={padT} width={padL + plotW - midX} height={midY - padT} className="roi-zone roi-zone--rebound" />
            <rect x={padL} y={midY} width={midX - padL} height={padT + plotH - midY} className="roi-zone roi-zone--foundation" />
            <rect x={midX} y={midY} width={padL + plotW - midX} height={padT + plotH - midY} className="roi-zone roi-zone--stable" />

            {/* Threshold crosshairs */}
            <line x1={midX} y1={padT} x2={midX} y2={padT + plotH} className="roi-crosshair" />
            <line x1={padL} y1={midY} x2={padL + plotW} y2={midY} className="roi-crosshair" />

            {/* Frame */}
            <rect x={padL} y={padT} width={plotW} height={plotH} className="roi-frame" />

            {/* Quadrant corner labels */}
            <text x={padL + 10} y={padT + 18} className="roi-zone-label">冲刺突破区（高空间 · 高波动）</text>
            <text x={padL + plotW - 10} y={padT + 18} textAnchor="end" className="roi-zone-label">反弹红利区（高均分 · 有起伏）</text>
            <text x={padL + 10} y={padT + plotH - 10} className="roi-zone-label">夯实基础区（偏稳待拔高）</text>
            <text x={padL + plotW - 10} y={padT + plotH - 10} textAnchor="end" className="roi-zone-label">稳定基本盘（高均分 · 极稳定）</text>

            {/* Axis labels */}
            <text x={padL + plotW / 2} y={H - 8} textAnchor="middle" className="roi-axis-label">
              平均得分率（%） · 基准线 {summary.xThreshold.toFixed(0)}%
            </text>
            <text
              x={14}
              y={padT + plotH / 2}
              textAnchor="middle"
              transform={`rotate(-90 14 ${padT + plotH / 2})`}
              className="roi-axis-label"
            >
              成绩波动幅度 (σ)
            </text>

            {/* Subject bubbles */}
            {summary.points.map((pt) => {
              const cx = toX(pt.meanRate)
              const cy = toY(pt.volatility)
              const selected = activeMetric === pt.subject
              const r = selected ? 14 : 11
              return (
                <g
                  key={pt.subject}
                  className={`roi-bubble roi-bubble--${pt.quadrant}${selected ? ' is-selected' : ''}`}
                  role="button"
                  tabIndex={0}
                  aria-label={`${pt.label}：平均得分率 ${pt.meanRate}% ，波动 ${pt.volatility} 个点，属于${pt.quadrantLabel}`}
                  onClick={() => onSelectSubject(pt.subject)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      onSelectSubject(pt.subject)
                    }
                  }}
                >
                  <circle cx={cx} cy={cy} r={r} />
                  <text x={cx} y={cy - r - 6} textAnchor="middle">{pt.label}</text>
                </g>
              )
            })}
          </svg>
        </div>

        <ul className="roi-card-list">
          {summary.points.map((pt) => (
            <li key={pt.subject}>
              <button
                type="button"
                className={`roi-card${activeMetric === pt.subject ? ' is-selected' : ''}`}
                onClick={() => onSelectSubject(pt.subject)}
              >
                <div className="roi-card__head">
                  <strong>{pt.label}</strong>
                  <span className={`roi-tag ${QUADRANT_BADGE_TONE[pt.quadrant]}`}>{pt.quadrantLabel}</span>
                </div>
                <div className="roi-card__stats">
                  <span>均率 {pt.meanRate.toFixed(1)}%</span>
                  <span>最高 {pt.bestRate.toFixed(1)}%</span>
                  <span>{pt.sampleCount === 1 ? '仅 1 场样本' : `波动 σ ${pt.volatility.toFixed(1)}`}</span>
                </div>
                <p>{pt.advice}</p>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
