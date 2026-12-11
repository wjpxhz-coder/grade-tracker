import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Dna,
  Feather,
  Filter,
  Flame,
  HeartHandshake,
  Printer,
  ShieldAlert,
  Sparkles,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { CompanionSection } from '../components/CompanionSection'
import { ErrorState } from '../components/ErrorState'
import { GrowthLetterSection } from '../components/GrowthLetterSection'
import { PageHeader } from '../components/PageHeader'
import { PageSkeleton } from '../components/PageSkeleton'
import { useAuth } from '../contexts/AuthContext'
import { useStudentScope } from '../contexts/StudentScopeContext'
import { useToast } from '../contexts/ToastContext'
import { listMistakeAtlasData, setMistakeResolution } from '../lib/api'
import { SUBJECT_LABELS } from '../lib/constants'
import { formatDate } from '../lib/format'
import {
  buildMistakeAtlas,
  formatPreExamChecklistText,
  MISTAKE_GENE_META,
  type MistakeGeneKey,
} from '../lib/mistakeAtlas'
import type { SubjectCode } from '../lib/score'

export function InsightsPage() {
  const { user, profile } = useAuth()
  const { studentId, selectedProfile } = useStudentScope()
  const { showToast } = useToast()
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()

  const tabParam = searchParams.get('tab')
  const activeTab =
    tabParam === 'letter' ? 'letter' : tabParam === 'companion' ? 'companion' : 'atlas'
  const [geneFilter, setGeneFilter] = useState<MistakeGeneKey | 'all'>('all')
  const [subjectFilter, setSubjectFilter] = useState<SubjectCode | 'unassigned' | 'all'>('all')
  const [statusFilter, setStatusFilter] = useState<'unresolved' | 'all' | 'resolved'>('unresolved')
  const [copiedChecklist, setCopiedChecklist] = useState(false)

  const targetStudentId = studentId || user?.id || ''
  const studentName = selectedProfile?.display_name ?? profile?.display_name ?? '成员'
  const isSelf = Boolean(user?.id && targetStudentId === user.id)

  const atlasQuery = useQuery({
    queryKey: ['ai-mistake-atlas', targetStudentId || 'all'],
    queryFn: () => listMistakeAtlasData(targetStudentId || undefined),
    enabled: Boolean(targetStudentId),
    staleTime: 60 * 1000,
  })

  const atlas = useMemo(
    () => buildMistakeAtlas(atlasQuery.data?.insights ?? [], atlasQuery.data?.resolutions ?? []),
    [atlasQuery.data],
  )

  const toggleMutation = useMutation({
    mutationFn: (vars: { examId: string; attachmentId: string; fingerprint: string; resolved: boolean }) =>
      setMistakeResolution({
        examId: vars.examId,
        attachmentId: vars.attachmentId,
        mistakeFingerprint: vars.fingerprint,
        resolvedBy: user!.id,
        resolved: vars.resolved,
      }),
    onSuccess: async (_data, vars) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['ai-mistake-atlas'] }),
        queryClient.invalidateQueries({ queryKey: ['ai-mistake-resolutions', vars.examId] }),
      ])
      showToast(vars.resolved ? '已标记为已攻克' : '已恢复为待攻克', 'success')
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : '更新状态失败', 'error')
    },
  })

  const filteredItems = useMemo(() => atlas.items.filter((item) => {
    if (geneFilter !== 'all' && item.geneKey !== geneFilter) return false
    if (subjectFilter === 'unassigned' && item.subject !== null) return false
    if (subjectFilter !== 'all' && subjectFilter !== 'unassigned' && item.subject !== subjectFilter) return false
    if (statusFilter === 'unresolved' && item.resolved) return false
    if (statusFilter === 'resolved' && !item.resolved) return false
    return true
  }), [atlas.items, geneFilter, statusFilter, subjectFilter])

  async function handleCopyChecklist() {
    try {
      await navigator.clipboard.writeText(formatPreExamChecklistText(studentName, atlas.preExamChecklist))
      setCopiedChecklist(true)
      showToast('已复制「考前 5 分钟避坑清单」', 'success')
      window.setTimeout(() => setCopiedChecklist(false), 2000)
    } catch {
      showToast('复制失败，请手动复制或使用打印速览', 'error')
    }
  }

  return (
    <div className="page insights-page">
      <PageHeader
        eyebrow="AI 错题与伴读"
        title={`${studentName}的错题基因与成长来信`}
        description="把每一次卷面错题沉淀为可攻克的避坑清单，再用文字写下这一段成长。"
      />

      <div className="insights-tabs" role="tablist" aria-label="AI 复盘板块">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'atlas'}
          className={activeTab === 'atlas' ? 'is-active' : ''}
          onClick={() => setSearchParams({}, { replace: true })}
        >
          <Dna size={16} aria-hidden="true" />
          错题基因与避坑清单
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'letter'}
          className={activeTab === 'letter' ? 'is-active' : ''}
          onClick={() => setSearchParams({ tab: 'letter' }, { replace: true })}
        >
          <Feather size={16} aria-hidden="true" />
          AI 阶段成长来信
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'companion'}
          className={activeTab === 'companion' ? 'is-active' : ''}
          onClick={() => setSearchParams({ tab: 'companion' }, { replace: true })}
        >
          <HeartHandshake size={16} aria-hidden="true" />
          双人同频与互补
        </button>
      </div>

      {activeTab === 'companion' ? (
        <CompanionSection />
      ) : activeTab === 'letter' ? (
        <GrowthLetterSection
          studentId={targetStudentId}
          studentName={studentName}
          isSelf={isSelf}
        />
      ) : atlasQuery.isLoading ? (
        <PageSkeleton variant="dashboard" label="正在汇聚跨考试错题图谱…" />
      ) : atlasQuery.error ? (
        <ErrorState error={atlasQuery.error} onRetry={() => void atlasQuery.refetch()} />
      ) : atlas.totalMistakes === 0 ? (
        <section className="panel insights-empty">
          <Sparkles size={30} aria-hidden="true" />
          <h2>还没有可聚类的 AI 错题记录</h2>
          <p>进入任意一场有试卷/答题卡图片的考试详情页，点击「分析图片」，系统就会自动沉淀每道失分题并为你生成避坑清单。</p>
          <Link className="button button--primary" to="/exams">前往考试档案</Link>
        </section>
      ) : (
        <div className="atlas-stack">
          <section className="insight-strip" aria-label="错题订正概览">
            <div className="insight-strip__primary">
              <span>累计 AI 诊断错题</span>
              <strong>{atlas.totalMistakes} 题</strong>
              <small>来自 {atlas.coveredExamCount} 场考试 · {atlas.coveredAttachmentCount} 页卷面</small>
            </div>
            <div className="insight-strip__item">
              <CheckCircle2 aria-hidden="true" />
              <span>已攻克率</span>
              <strong>{atlas.resolutionRate}%</strong>
              <small>已攻克 {atlas.resolvedCount} / {atlas.totalMistakes} 题</small>
            </div>
            <div className="insight-strip__item">
              <Flame aria-hidden="true" />
              <span>最高频失分基因</span>
              <strong>{atlas.topGene?.label ?? '—'}</strong>
              <small>{atlas.topGene ? `占比 ${atlas.topGene.sharePercent}%（${atlas.topGene.unresolvedCount} 题待攻克）` : '暂无归因'}</small>
            </div>
            <div className="insight-strip__item">
              <ShieldAlert aria-hidden="true" />
              <span>待重点复盘</span>
              <strong>{atlas.unresolvedCount} 题</strong>
              <small>{atlas.unresolvedCount === 0 ? '全部已攻克！' : '可直接在下方勾选消项'}</small>
            </div>
          </section>

          <div className="atlas-grid">
            <section className="panel atlas-gene-panel" aria-labelledby="atlas-gene-title">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">高频归因</p>
                  <h2 id="atlas-gene-title">错题基因图谱</h2>
                </div>
                {geneFilter !== 'all' ? (
                  <button type="button" className="button button--ghost" onClick={() => setGeneFilter('all')}>
                    显示全部基因
                  </button>
                ) : null}
              </div>
              <p className="atlas-panel__hint">点击任意失分基因条，可在下方错题台账中联动筛选。</p>
              <ul className="gene-bars">
                {atlas.geneStats.map((stat) => {
                  const selected = geneFilter === stat.key
                  return (
                    <li key={stat.key}>
                      <button
                        type="button"
                        className={`gene-bar-btn${selected ? ' is-selected' : ''}`}
                        aria-pressed={selected}
                        onClick={() => setGeneFilter((cur) => (cur === stat.key ? 'all' : stat.key))}
                      >
                        <div className="gene-bar-btn__head">
                          <strong>{stat.label}</strong>
                          <span>
                            未攻克 {stat.unresolvedCount} / 共 {stat.totalCount} 题（{stat.sharePercent}%）
                          </span>
                        </div>
                        <div className="gene-bar-btn__track" aria-hidden="true">
                          <span style={{ width: `${Math.max(8, stat.sharePercent)}%` }} />
                        </div>
                        <small>{stat.description}</small>
                      </button>
                    </li>
                  )
                })}
              </ul>

              {atlas.subjectStats.length > 0 ? (
                <div className="atlas-subject-chips" aria-label="分科错题分布">
                  {atlas.subjectStats.map((sub) => (
                    <button
                      key={sub.subject}
                      type="button"
                      className={`atlas-subject-chip${subjectFilter === sub.subject ? ' is-selected' : ''}`}
                      onClick={() => setSubjectFilter((cur) => (cur === sub.subject ? 'all' : sub.subject))}
                    >
                      <span>{sub.label}</span>
                      <small>余 {sub.unresolvedCount}/{sub.totalCount}</small>
                    </button>
                  ))}
                </div>
              ) : null}
            </section>

            <section className="panel pre-exam-checklist" aria-labelledby="pre-exam-checklist-title">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">高频止损铁律</p>
                  <h2 id="pre-exam-checklist-title">考前 5 分钟避坑清单</h2>
                </div>
                <div className="pre-exam-checklist__actions">
                  <button type="button" className="button button--secondary" onClick={() => void handleCopyChecklist()}>
                    {copiedChecklist ? <ClipboardCheck size={15} /> : <Copy size={15} />}
                    {copiedChecklist ? '已复制' : '复制清单'}
                  </button>
                  <button type="button" className="button button--ghost print-hide" onClick={() => window.print()}>
                    <Printer size={15} />
                    打印速览
                  </button>
                </div>
              </div>

              {atlas.preExamChecklist.length ? (
                <ol className="checklist-cards">
                  {atlas.preExamChecklist.map((entry, idx) => (
                    <li key={entry.id}>
                      <span className="checklist-cards__index">{idx + 1}</span>
                      <div className="checklist-cards__body">
                        <div className="checklist-cards__head">
                          <strong>{entry.headline}</strong>
                          <span>未攻克 {entry.unresolvedCount}/{entry.occurrenceCount}</span>
                        </div>
                        <p>{entry.actionHint}</p>
                        <Link to={`/exams/${entry.latestExamId}`}>
                          出自《{entry.latestExamTitle}》
                          <ArrowUpRight size={13} aria-hidden="true" />
                        </Link>
                      </div>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="muted-copy">目前没有高优先级未攻克错题。</p>
              )}
            </section>
          </div>

          <section className="panel atlas-ledger" aria-labelledby="atlas-ledger-title">
            <div className="section-heading">
              <div>
                <p className="eyebrow">错题台账</p>
                <h2 id="atlas-ledger-title">跨考试 AI 错题明细 ({filteredItems.length})</h2>
              </div>
              <div className="atlas-ledger__filters">
                <span className="atlas-filter-icon"><Filter size={14} aria-hidden="true" />筛选</span>
                <select
                  aria-label="按攻克状态筛选"
                  value={statusFilter}
                  onChange={(event) => setStatusFilter(event.target.value as 'unresolved' | 'all' | 'resolved')}
                >
                  <option value="unresolved">仅看未攻克 ({atlas.unresolvedCount})</option>
                  <option value="all">全部错题 ({atlas.totalMistakes})</option>
                  <option value="resolved">已攻克 ({atlas.resolvedCount})</option>
                </select>
                <select
                  aria-label="按科目筛选"
                  value={subjectFilter}
                  onChange={(event) => setSubjectFilter(event.target.value as SubjectCode | 'unassigned' | 'all')}
                >
                  <option value="all">全部科目</option>
                  {atlas.subjectStats.map((sub) => (
                    <option key={sub.subject} value={sub.subject}>
                      {sub.label} ({sub.totalCount})
                    </option>
                  ))}
                </select>
                <select
                  aria-label="按失分基因筛选"
                  value={geneFilter}
                  onChange={(event) => setGeneFilter(event.target.value as MistakeGeneKey | 'all')}
                >
                  <option value="all">全部失分类型</option>
                  {atlas.geneStats.map((gene) => (
                    <option key={gene.key} value={gene.key}>
                      {gene.label} ({gene.totalCount})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {filteredItems.length ? (
              <ul className="atlas-item-list">
                {filteredItems.map((item) => (
                  <li key={item.id} className={`atlas-item${item.resolved ? ' atlas-item--resolved' : ''}`}>
                    <div className="atlas-item__main">
                      <div className="atlas-item__meta">
                        <span className="ai-chip">{item.subject ? SUBJECT_LABELS[item.subject] : '综合'}</span>
                        <span className="ai-chip ai-chip--signal">{MISTAKE_GENE_META[item.geneKey].label}</span>
                        <span className="atlas-item__exam">
                          <Link to={`/exams/${item.examId}`}>{item.examTitle}</Link>
                          <small> · {formatDate(item.examDate)} · {item.location}</small>
                        </span>
                      </div>
                      <p className="atlas-item__obs">{item.observation}</p>
                      <div className="ai-mistake-item__meta">
                        <span><b>可能原因：</b>{item.likelyCause}</span>
                        {item.suggestion ? <span><b>改进建议：</b>{item.suggestion}</span> : null}
                      </div>
                    </div>
                    <div className="atlas-item__actions">
                      <button
                        type="button"
                        className={`mistake-resolve-btn${item.resolved ? ' mistake-resolve-btn--done' : ''}`}
                        aria-pressed={item.resolved}
                        disabled={toggleMutation.isPending}
                        onClick={() =>
                          toggleMutation.mutate({
                            examId: item.examId,
                            attachmentId: item.attachmentId,
                            fingerprint: item.fingerprint,
                            resolved: !item.resolved,
                          })
                        }
                      >
                        <Check size={14} aria-hidden="true" />
                        {item.resolved ? '已攻克' : '标记攻克'}
                      </button>
                      <Link className="button button--ghost" to={`/exams/${item.examId}`}>
                        去原卷对照
                        <ArrowUpRight size={14} aria-hidden="true" />
                      </Link>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted-copy">当前筛选条件下没有错题；可以切换为“查看全部”回顾已攻克记录。</p>
            )}
          </section>
        </div>
      )}
    </div>
  )
}
