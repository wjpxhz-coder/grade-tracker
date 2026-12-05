import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Check,
  Copy,
  Feather,
  LoaderCircle,
  LockKeyhole,
  RefreshCcw,
  Sparkles,
  Users,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { useToast } from '../contexts/ToastContext'
import { generateGrowthLetter, listGrowthLetters } from '../lib/api'
import { GROWTH_LETTER_PERIODS } from '../lib/constants'
import { formatDateTime } from '../lib/format'
import type { AiGrowthLetter, GrowthLetterPeriodKey } from '../types/domain'

function formatLetterClipboard(letter: AiGrowthLetter): string {
  const c = letter.content
  return [
    `《${letter.title}》（${letter.period_label}）`,
    '',
    c.salutation,
    c.opening,
    '',
    '【这一阶段的高光时刻】',
    ...c.highlights.map((item) => `• ${item}`),
    '',
    '【看见的成长脉络】',
    ...c.growth_patterns.map((item) => `• ${item}`),
    '',
    '【温柔的避坑提醒】',
    ...c.gentle_reminders.map((item) => `• ${item}`),
    '',
    '【下一步小目标】',
    ...c.next_steps.map((item) => `• ${item}`),
    '',
    c.closing,
    c.postscript,
  ].join('\n')
}

export function GrowthLetterSection({
  studentId,
  studentName,
  isSelf,
}: {
  studentId: string
  studentName: string
  isSelf: boolean
}) {
  const queryClient = useQueryClient()
  const { showToast } = useToast()
  const [periodKey, setPeriodKey] = useState<GrowthLetterPeriodKey>('recent_30d')
  const [includePrivate, setIncludePrivate] = useState(true)
  const [selectedLetterId, setSelectedLetterId] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const lettersQuery = useQuery({
    queryKey: ['ai-growth-letters', studentId],
    queryFn: () => listGrowthLetters(studentId),
    enabled: Boolean(studentId),
    staleTime: 60 * 1000,
  })

  useEffect(() => {
    setSelectedLetterId(null)
  }, [studentId])

  const letters = lettersQuery.data ?? []
  const activeLetter = letters.find((item) => item.id === selectedLetterId) ?? letters[0] ?? null

  const generateMutation = useMutation({
    mutationFn: (options: { force: boolean }) =>
      generateGrowthLetter({
        studentId,
        periodKey,
        includePrivate: isSelf ? includePrivate : false,
        force: options.force,
      }),
    onSuccess: async (res) => {
      setSelectedLetterId(res.letter.id)
      queryClient.setQueryData<AiGrowthLetter[]>(
        ['ai-growth-letters', studentId],
        (prev = []) => [res.letter, ...prev.filter((item) => item.id !== res.letter.id)],
      )
      await queryClient.invalidateQueries({ queryKey: ['ai-growth-letters', studentId] })
      showToast(
        res.cached ? '当前周期数据未变化，已为你打开缓存的《成长来信》' : '一封新的《成长来信》已经写好',
        'success',
      )
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : '生成成长来信失败，请稍后重试', 'error')
    },
  })

  async function handleCopy(letter: AiGrowthLetter) {
    try {
      await navigator.clipboard.writeText(formatLetterClipboard(letter))
      setCopiedId(letter.id)
      showToast('已复制整封成长来信', 'success')
      window.setTimeout(() => setCopiedId((cur) => (cur === letter.id ? null : cur)), 2000)
    } catch {
      showToast('复制失败，请手动选中复制', 'error')
    }
  }

  return (
    <section className="growth-letter-workspace" aria-label="AI 阶段成长来信">
      <div className="panel letter-controls">
        <div className="letter-controls__header">
          <div>
            <p className="eyebrow">AI 成长伴读</p>
            <h2>为{studentName}写一封阶段《成长来信》</h2>
            <p>仅复用已有的分数、你的心得与 AI 文字摘要（纯文本轻量生成），不重新扫描图片。</p>
          </div>
          <div className="letter-controls__actions">
            <button
              type="button"
              className="button button--primary"
              disabled={generateMutation.isPending}
              onClick={() => generateMutation.mutate({ force: false })}
            >
              {generateMutation.isPending ? <LoaderCircle className="spin" size={16} /> : <Feather size={16} />}
              {generateMutation.isPending ? '正在落笔…' : '写一封阶段来信'}
            </button>
            {activeLetter ? (
              <button
                type="button"
                className="button button--ghost"
                disabled={generateMutation.isPending}
                onClick={() => generateMutation.mutate({ force: true })}
              >
                <RefreshCcw size={15} />
                重新润色
              </button>
            ) : null}
          </div>
        </div>

        <div className="letter-controls__options">
          <div className="metric-tabs" role="radiogroup" aria-label="回顾周期">
            {GROWTH_LETTER_PERIODS.map((period) => (
              <button
                key={period.key}
                type="button"
                role="radio"
                aria-checked={periodKey === period.key}
                aria-selected={periodKey === period.key}
                onClick={() => setPeriodKey(period.key)}
                title={period.hint}
              >
                {period.label}
              </button>
            ))}
          </div>

          {isSelf ? (
            <label className="letter-privacy-toggle">
              <input
                type="checkbox"
                checked={includePrivate}
                onChange={(event) => setIncludePrivate(event.target.checked)}
              />
              <span>包含“仅自己可见”的考试（若命中私密考试，来信也会自动设为私密保存）</span>
            </label>
          ) : (
            <span className="letter-privacy-note">
              <Users size={14} aria-hidden="true" />
              仅读取{studentName}设置为“双方可见”的考试档案
            </span>
          )}
        </div>
      </div>

      {lettersQuery.isLoading ? (
        <div className="panel letter-empty" role="status">
          <LoaderCircle className="spin" size={24} />
          <p>正在翻阅成长来信档案…</p>
        </div>
      ) : activeLetter ? (
        <div className="letter-layout">
          <article className="letter-sheet" aria-label={activeLetter.title}>
            <header className="letter-sheet__header">
              <div className="letter-sheet__badges">
                <span><Sparkles size={13} />{activeLetter.period_label}</span>
                <span>参考 {activeLetter.exam_count} 场考试</span>
                <span>
                  {activeLetter.visibility === 'private' ? <><LockKeyhole size={13} />仅自己可见</> : <><Users size={13} />双方可见</>}
                </span>
              </div>
              <h3>{activeLetter.title}</h3>
              <div className="letter-sheet__meta-row">
                <time dateTime={activeLetter.updated_at}>写于 {formatDateTime(activeLetter.updated_at)}</time>
                <button
                  type="button"
                  className="button button--ghost"
                  onClick={() => void handleCopy(activeLetter)}
                >
                  {copiedId === activeLetter.id ? <Check size={15} /> : <Copy size={15} />}
                  {copiedId === activeLetter.id ? '已复制全文' : '复制整封信'}
                </button>
              </div>
            </header>

            <div className="letter-sheet__body">
              <p className="letter-sheet__salutation">{activeLetter.content.salutation}</p>
              <p className="letter-sheet__opening">{activeLetter.content.opening}</p>

              <div className="letter-sheet__grid">
                <section className="letter-card letter-card--sage">
                  <h4>高光时刻</h4>
                  <ul>{activeLetter.content.highlights.map((item, idx) => <li key={`hl-${idx}`}>{item}</li>)}</ul>
                </section>
                <section className="letter-card">
                  <h4>成长脉络</h4>
                  <ul>{activeLetter.content.growth_patterns.map((item, idx) => <li key={`gp-${idx}`}>{item}</li>)}</ul>
                </section>
                <section className="letter-card letter-card--peach">
                  <h4>温柔提醒</h4>
                  <ul>{activeLetter.content.gentle_reminders.map((item, idx) => <li key={`gr-${idx}`}>{item}</li>)}</ul>
                </section>
                <section className="letter-card">
                  <h4>下一步小目标</h4>
                  <ul>{activeLetter.content.next_steps.map((item, idx) => <li key={`ns-${idx}`}>{item}</li>)}</ul>
                </section>
              </div>

              <footer className="letter-sheet__footer">
                <p className="letter-sheet__closing">{activeLetter.content.closing}</p>
                <p className="letter-sheet__postscript">{activeLetter.content.postscript}</p>
              </footer>
            </div>
          </article>

          {letters.length > 1 ? (
            <aside className="panel letter-archive" aria-label="往期成长来信">
              <p className="eyebrow">书信档案</p>
              <h3>最近保存 ({letters.length})</h3>
              <ul>
                {letters.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      className={item.id === activeLetter.id ? 'is-active' : ''}
                      onClick={() => setSelectedLetterId(item.id)}
                    >
                      <strong>{item.title}</strong>
                      <span>
                        {item.period_label} · {item.exam_count} 场 ·{' '}
                        {item.visibility === 'private' ? '私密' : '共享'}
                      </span>
                      <time dateTime={item.created_at}>{formatDateTime(item.created_at)}</time>
                    </button>
                  </li>
                ))}
              </ul>
            </aside>
          ) : null}
        </div>
      ) : (
        <div className="panel letter-empty">
          <Feather size={30} aria-hidden="true" />
          <h3>还没有写成过《成长来信》</h3>
          <p>选择上方回顾周期并点击“写一封阶段来信”，手账会帮你梳理这一阶段的进步轨迹、避坑重心与下一步节奏。</p>
        </div>
      )}
    </section>
  )
}
