import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  ArchiveRestore,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileUp,
  LoaderCircle,
  X,
} from 'lucide-react'
import { useEffect, useId, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import {
  addNote,
  listExamCountdowns,
  listExams,
  saveExam,
  saveExamCountdown,
  updateSpaceExamDefaults,
  uploadExamImage,
  upsertExamStamp,
  upsertSpaceGoal,
} from '../lib/api'
import {
  buildBackupRestorePlan,
  executeBackupRestore,
  parseBackupFile,
  type BackupRestoreOptions,
  type BackupRestorePlan,
  type BackupRestoreReport,
  type ParsedBackupArchive,
} from '../lib/backupRestore'
import {
  generateExamImportCsvTemplate,
  parseExamCsvImport,
  type CsvExamImportPlan,
} from '../lib/csv'
import { downloadBlob } from '../lib/export'

export type ImportWizardTab = 'zip' | 'csv'

interface DataImportWizardModalProps {
  open: boolean
  initialTab?: ImportWizardTab
  onClose: () => void
}

export function DataImportWizardModal({
  open,
  initialTab = 'zip',
  onClose,
}: DataImportWizardModalProps) {
  const titleId = useId()
  const { profile, profiles, membership, spaceSettings, isOnline, syncOfflineSnapshotNow } = useAuth()
  const { showToast } = useToast()
  const queryClient = useQueryClient()

  const [tab, setTab] = useState<ImportWizardTab>(initialTab)
  const [busy, setBusy] = useState(false)
  const [progressLabel, setProgressLabel] = useState('')

  // ZIP/JSON restore states
  const [zipFileName, setZipFileName] = useState('')
  const [parsedBackup, setParsedBackup] = useState<ParsedBackupArchive | null>(null)
  const [zipError, setZipError] = useState('')
  const [restoreReport, setRestoreReport] = useState<BackupRestoreReport | null>(null)
  const [options, setOptions] = useState<BackupRestoreOptions>({
    importExams: true,
    importNotes: true,
    archivePartnerNotesAsSelf: false,
    importStamps: true,
    importGoalsAndCountdowns: true,
    restoreSpaceDefaults: false,
    restoreAttachments: true,
  })

  // CSV import states
  const [csvFileName, setCsvFileName] = useState('')
  const [csvText, setCsvText] = useState('')
  const [scoresCsvFileName, setScoresCsvFileName] = useState('')
  const [scoresCsvText, setScoresCsvText] = useState('')
  const [csvReport, setCsvReport] = useState<{ imported: number; failed: string[] } | null>(null)

  useEffect(() => {
    if (open) {
      setTab(initialTab)
    }
  }, [initialTab, open])

  useEffect(() => {
    if (!open) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [busy, onClose, open])

  const existingExamsQuery = useQuery({
    queryKey: ['import-existing-exams', membership?.space_id],
    queryFn: () => listExams(),
    enabled: open && Boolean(membership?.space_id) && isOnline !== false,
  })

  const existingCountdownsQuery = useQuery({
    queryKey: ['import-existing-countdowns', membership?.space_id],
    queryFn: () => listExamCountdowns(membership!.space_id),
    enabled: open && Boolean(membership?.space_id) && isOnline !== false,
  })

  const restorePlan: BackupRestorePlan | null = useMemo(() => {
    if (!parsedBackup || !membership?.space_id || !profile?.id) return null
    return buildBackupRestorePlan(parsedBackup, {
      spaceId: membership.space_id,
      currentUserId: profile.id,
      targetProfiles: profiles,
      existingExams: existingExamsQuery.data ?? [],
      existingCountdowns: existingCountdownsQuery.data ?? [],
    })
  }, [
    existingCountdownsQuery.data,
    existingExamsQuery.data,
    membership?.space_id,
    parsedBackup,
    profile?.id,
    profiles,
  ])

  const { csvPlan, csvError } = useMemo<{ csvPlan: CsvExamImportPlan | null; csvError: string }>(() => {
    if (!csvText.trim() || !membership?.space_id || !profile?.id) {
      return { csvPlan: null, csvError: '' }
    }
    try {
      const plan = parseExamCsvImport(csvText, {
        spaceId: membership.space_id,
        currentUserId: profile.id,
        profiles,
        spaceSettings,
        existingExams: existingExamsQuery.data ?? [],
        subjectScoresCsvText: scoresCsvText || undefined,
      })
      return { csvPlan: plan, csvError: '' }
    } catch (error) {
      return { csvPlan: null, csvError: error instanceof Error ? error.message : '无法解析该 CSV 文件。' }
    }
  }, [csvText, existingExamsQuery.data, membership?.space_id, profile?.id, profiles, scoresCsvText, spaceSettings])

  async function handleSelectBackupFile(file: File | null) {
    setRestoreReport(null)
    setZipError('')
    setParsedBackup(null)
    setZipFileName(file?.name ?? '')
    if (!file) return
    try {
      const parsed = await parseBackupFile(file)
      setParsedBackup(parsed)
    } catch (error) {
      setZipError(error instanceof Error ? error.message : '读取备份文件失败。')
    }
  }

  async function handleSelectCsvFile(file: File | null, isScores = false) {
    setCsvReport(null)
    if (!file) {
      if (isScores) {
        setScoresCsvFileName('')
        setScoresCsvText('')
      } else {
        setCsvFileName('')
        setCsvText('')
      }
      return
    }
    const text = await file.text()
    if (isScores) {
      setScoresCsvFileName(file.name)
      setScoresCsvText(text)
    } else {
      setCsvFileName(file.name)
      setCsvText(text)
    }
  }

  async function handleExecuteZipRestore() {
    if (!restorePlan || !membership?.space_id || !profile?.id || busy) return
    setBusy(true)
    setProgressLabel('正在准备恢复…')
    try {
      const report = await executeBackupRestore(
        restorePlan,
        options,
        { spaceId: membership.space_id, currentUserId: profile.id },
        {
          saveExam: (input) => saveExam(input),
          addNote,
          upsertStamp: upsertExamStamp,
          upsertGoal: upsertSpaceGoal,
          saveCountdown: saveExamCountdown,
          updateSpaceDefaults: updateSpaceExamDefaults,
          uploadAttachment: uploadExamImage,
        },
        setProgressLabel,
      )
      setRestoreReport(report)
      await queryClient.invalidateQueries()
      void syncOfflineSnapshotNow?.().catch(() => undefined)
      if (report.failures.length === 0) {
        showToast(`恢复完成：新增 ${report.examsImported} 场考试、${report.notesImported} 条心得`, 'success')
      } else {
        showToast(`部分项目恢复完成，${report.failures.length} 项遇到问题`, 'info')
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : '备份恢复失败', 'error')
    } finally {
      setBusy(false)
      setProgressLabel('')
    }
  }

  async function handleExecuteCsvImport() {
    if (!csvPlan || csvPlan.validRows.length === 0 || busy) return
    setBusy(true)
    const failed: string[] = []
    let imported = 0
    try {
      for (let i = 0; i < csvPlan.validRows.length; i += 1) {
        const candidate = csvPlan.validRows[i]
        setProgressLabel(`正在导入第 ${i + 1} / ${csvPlan.validRows.length} 场：${candidate.input.title}`)
        try {
          await saveExam(candidate.input)
          imported += 1
        } catch (error) {
          failed.push(`第 ${candidate.rowNumber} 行（${candidate.input.title}）：${error instanceof Error ? error.message : '导入失败'}`)
        }
      }
      setCsvReport({ imported, failed })
      await queryClient.invalidateQueries()
      void syncOfflineSnapshotNow?.().catch(() => undefined)
      if (failed.length === 0) {
        showToast(`成功批量导入 ${imported} 场考试记录！`, 'success')
      } else {
        showToast(`已导入 ${imported} 场，${failed.length} 行失败`, 'info')
      }
    } finally {
      setBusy(false)
      setProgressLabel('')
    }
  }

  function handleDownloadTemplate() {
    const csv = generateExamImportCsvTemplate(profile?.display_name ?? '小芽')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    downloadBlob(blob, '成绩批量导入模板.csv')
    showToast('已下载标准 CSV 导入模板', 'success')
  }

  if (!open) return null

  const modal = (
    <div
      className="confirm-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose()
      }}
    >
      <section
        className="confirm-dialog import-wizard"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="confirm-dialog__head">
          <span className="confirm-dialog__icon confirm-dialog__icon--primary" aria-hidden="true">
            {tab === 'zip' ? <ArchiveRestore size={20} /> : <FileSpreadsheet size={20} />}
          </span>
          <div>
            <h2 id={titleId}>数据导入与备份恢复</h2>
            <p className="muted-copy">导入前自动核验格式、成员映射与重复指纹，不会覆盖现有记录。</p>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            disabled={busy}
            aria-label="关闭导入向导"
          >
            <X size={18} />
          </button>
        </div>

        <div className="insights-tabs" role="tablist" aria-label="导入模式切换">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'zip'}
            className={tab === 'zip' ? 'is-active' : ''}
            disabled={busy}
            onClick={() => setTab('zip')}
          >
            <ArchiveRestore size={15} />
            ZIP / JSON 备份恢复
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'csv'}
            className={tab === 'csv' ? 'is-active' : ''}
            disabled={busy}
            onClick={() => setTab('csv')}
          >
            <FileSpreadsheet size={15} />
            CSV 批量导入成绩
          </button>
        </div>

        {tab === 'zip' ? (
          <div className="import-wizard__body">
            <div className="import-dropzone">
              <label className="button button--secondary">
                <FileUp size={16} />
                {zipFileName ? `已选择：${zipFileName}` : '选择本系统导出的 .zip 或 data.json'}
                <input
                  type="file"
                  accept=".zip,.json,application/zip,application/json"
                  hidden
                  disabled={busy}
                  onChange={(event) => void handleSelectBackupFile(event.target.files?.[0] ?? null)}
                />
              </label>
              <small>支持 schema v1 / v2 全量备份包；自动跳过已存在考试和对方私密考试。</small>
            </div>

            {zipError && (
              <div className="import-alert import-alert--error" role="alert">
                <AlertTriangle size={16} />
                <span>{zipError}</span>
              </div>
            )}

            {restorePlan && (
              <>
                {restorePlan.errors.length > 0 ? (
                  <div className="import-alert import-alert--error" role="alert">
                    <AlertTriangle size={16} />
                    <span>{restorePlan.errors.join('；')}</span>
                  </div>
                ) : (
                  <>
                    <div className="import-summary-grid">
                      <div><span>备份格式版本</span><strong>v{restorePlan.schemaVersion}</strong></div>
                      <div><span>可恢复考试</span><strong>{restorePlan.examsToImport.length} 场</strong></div>
                      <div><span>重复将跳过</span><strong>{restorePlan.duplicateExams.length} 场</strong></div>
                      <div><span>我的心得 / 印章</span><strong>{restorePlan.myNotesToImport.length} / {restorePlan.myStampsToImport.length}</strong></div>
                      <div><span>目标 / 倒计时</span><strong>{restorePlan.goalsToImport.length} / {restorePlan.countdownsToImport.length}</strong></div>
                      <div><span>可恢复原图</span><strong>{restorePlan.attachmentsToRestore.length} 张</strong></div>
                    </div>

                    {(restorePlan.warnings.length > 0 || restorePlan.readOnlyArchiveCounts.aiInsights > 0 || restorePlan.readOnlyArchiveCounts.auditEvents > 0) && (
                      <div className="import-alert import-alert--info">
                        <AlertTriangle size={16} />
                        <div>
                          {restorePlan.warnings.map((w) => (
                            <p key={w}>{w}</p>
                          ))}
                          {(restorePlan.readOnlyArchiveCounts.aiInsights > 0 || restorePlan.readOnlyArchiveCounts.growthLetters > 0 || restorePlan.readOnlyArchiveCounts.auditEvents > 0) && (
                            <p>
                              备份中含 {restorePlan.readOnlyArchiveCounts.aiInsights} 条 AI 摘要、{restorePlan.readOnlyArchiveCounts.growthLetters} 封成长来信与 {restorePlan.readOnlyArchiveCounts.auditEvents} 条审计日志（受安全策略保护仅作离线留档，不从前端伪造写入）。
                            </p>
                          )}
                        </div>
                      </div>
                    )}

                    <div className="import-options-list">
                      <label>
                        <input
                          type="checkbox"
                          checked={options.importExams}
                          onChange={(e) => setOptions((prev) => ({ ...prev, importExams: e.target.checked }))}
                        />
                        <span>恢复可导入的考试及分科成绩（{restorePlan.examsToImport.length} 场）</span>
                      </label>
                      <label>
                        <input
                          type="checkbox"
                          checked={options.importNotes}
                          onChange={(e) => setOptions((prev) => ({ ...prev, importNotes: e.target.checked }))}
                        />
                        <span>恢复我的心得笔记与回复（{restorePlan.myNotesToImport.length} 条）</span>
                      </label>
                      {restorePlan.partnerNotesToArchive.length > 0 && (
                        <label>
                          <input
                            type="checkbox"
                            checked={options.archivePartnerNotesAsSelf}
                            onChange={(e) => setOptions((prev) => ({ ...prev, archivePartnerNotesAsSelf: e.target.checked }))}
                          />
                          <span>以我的名义代为归档伴侣心得（{restorePlan.partnerNotesToArchive.length} 条，前附原作者标注）</span>
                        </label>
                      )}
                      <label>
                        <input
                          type="checkbox"
                          checked={options.importStamps}
                          onChange={(e) => setOptions((prev) => ({ ...prev, importStamps: e.target.checked }))}
                        />
                        <span>恢复我的鼓励印章（{restorePlan.myStampsToImport.length} 枚）</span>
                      </label>
                      <label>
                        <input
                          type="checkbox"
                          checked={options.importGoalsAndCountdowns}
                          onChange={(e) => setOptions((prev) => ({ ...prev, importGoalsAndCountdowns: e.target.checked }))}
                        />
                        <span>恢复阶段目标与大考倒计时（{restorePlan.goalsToImport.length + restorePlan.countdownsToImport.length} 项）</span>
                      </label>
                      {restorePlan.spaceSettings && (
                        <label>
                          <input
                            type="checkbox"
                            checked={options.restoreSpaceDefaults}
                            onChange={(e) => setOptions((prev) => ({ ...prev, restoreSpaceDefaults: e.target.checked }))}
                          />
                          <span>覆盖恢复空间默认参考人数与六科满分</span>
                        </label>
                      )}
                      {restorePlan.attachmentsToRestore.length > 0 && (
                        <label>
                          <input
                            type="checkbox"
                            checked={options.restoreAttachments}
                            onChange={(e) => setOptions((prev) => ({ ...prev, restoreAttachments: e.target.checked }))}
                          />
                          <span>重新上传备份包内的试卷原图（{restorePlan.attachmentsToRestore.length} 张）</span>
                        </label>
                      )}
                    </div>
                  </>
                )}
              </>
            )}

            {restoreReport && (
              <div className="import-alert import-alert--success" role="status">
                <CheckCircle2 size={16} />
                <div>
                  <p>
                    恢复完毕：导入考试 {restoreReport.examsImported} 场、心得 {restoreReport.notesImported} 条、印章 {restoreReport.stampsImported} 枚、目标 {restoreReport.goalsImported} 个、倒计时 {restoreReport.countdownsImported} 个、图片 {restoreReport.attachmentsImported} 张
                    {restoreReport.attachmentsDeduplicated > 0 ? `（去重跳过 ${restoreReport.attachmentsDeduplicated} 张）` : ''}。
                  </p>
                  {restoreReport.failures.map((msg) => (
                    <p key={msg} className="settings-note settings-note--error">{msg}</p>
                  ))}
                </div>
              </div>
            )}

            {progressLabel && <p className="import-progress">{progressLabel}</p>}

            <div className="confirm-dialog__actions">
              <button type="button" className="button button--secondary" onClick={onClose} disabled={busy}>
                关闭
              </button>
              <button
                type="button"
                className="button button--primary"
                disabled={
                  busy ||
                  isOnline === false ||
                  !restorePlan ||
                  restorePlan.errors.length > 0 ||
                  (restorePlan.examsToImport.length === 0 &&
                    restorePlan.goalsToImport.length === 0 &&
                    restorePlan.countdownsToImport.length === 0 &&
                    !(options.restoreSpaceDefaults && restorePlan.spaceSettings))
                }
                onClick={() => void handleExecuteZipRestore()}
              >
                {busy ? <LoaderCircle className="spin" size={16} /> : <ArchiveRestore size={16} />}
                开始恢复备份
              </button>
            </div>
          </div>
        ) : (
          <div className="import-wizard__body">
            <div className="import-dropzone">
              <div className="import-dropzone__actions">
                <button type="button" className="button button--ghost" onClick={handleDownloadTemplate} disabled={busy}>
                  <Download size={16} />
                  下载标准 CSV 模板
                </button>
                <label className="button button--secondary">
                  <FileUp size={16} />
                  {csvFileName ? `已选：${csvFileName}` : '选择成绩 CSV（宽表或 exams.csv）'}
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    hidden
                    disabled={busy}
                    onChange={(event) => void handleSelectCsvFile(event.target.files?.[0] ?? null, false)}
                  />
                </label>
              </div>
              {csvPlan?.mode === 'normalized' && (
                <label className="button button--ghost">
                  <FileUp size={15} />
                  {scoresCsvFileName ? `分科表：${scoresCsvFileName}` : '配对选择 subject_scores.csv（可选）'}
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    hidden
                    disabled={busy}
                    onChange={(event) => void handleSelectCsvFile(event.target.files?.[0] ?? null, true)}
                  />
                </label>
              )}
              <small>兼容 Excel 导出的 UTF-8 BOM CSV 及本系统导出的双表备份 CSV。</small>
            </div>

            {csvError && (
              <div className="import-alert import-alert--error" role="alert">
                <AlertTriangle size={16} />
                <span>{csvError}</span>
              </div>
            )}

            {csvPlan && (
              <>
                <div className="import-summary-grid">
                  <div><span>识别格式</span><strong>{csvPlan.mode === 'wide' ? '单表宽表' : '双表备份格式'}</strong></div>
                  <div><span>校验通过可导入</span><strong>{csvPlan.validRows.length} 行</strong></div>
                  <div><span>重复将跳过</span><strong>{csvPlan.duplicateRows.length} 行</strong></div>
                  <div><span>校验未通过</span><strong>{csvPlan.errorRows.length} 行</strong></div>
                </div>

                {csvPlan.errorRows.length > 0 && (
                  <div className="import-preview-box">
                    <strong>校验失败明细（不会导入）：</strong>
                    <table className="import-preview-table">
                      <thead>
                        <tr><th>行号</th><th>考试名称</th><th>失败原因</th></tr>
                      </thead>
                      <tbody>
                        {csvPlan.errorRows.slice(0, 8).map((err) => (
                          <tr key={`${err.rowNumber}-${err.title}`}>
                            <td>第 {err.rowNumber} 行</td>
                            <td>{err.title}</td>
                            <td>{err.reason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {csvPlan.validRows.length > 0 && (
                  <div className="import-preview-box">
                    <strong>待导入预览（前 {Math.min(6, csvPlan.validRows.length)} 条）：</strong>
                    <table className="import-preview-table">
                      <thead>
                        <tr><th>日期</th><th>所属人</th><th>考试名称</th><th>总分</th><th>分科</th></tr>
                      </thead>
                      <tbody>
                        {csvPlan.validRows.slice(0, 6).map((row) => (
                          <tr key={row.rowNumber}>
                            <td>{row.input.exam_date}</td>
                            <td>{row.studentName}</td>
                            <td>{row.input.title}</td>
                            <td>{row.input.total_score ?? '—'}</td>
                            <td>{row.input.subject_scores.length} 科</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}

            {csvReport && (
              <div className="import-alert import-alert--success" role="status">
                <CheckCircle2 size={16} />
                <div>
                  <p>已成功导入 {csvReport.imported} 场历史考试。</p>
                  {csvReport.failed.map((f) => (
                    <p key={f} className="settings-note settings-note--error">{f}</p>
                  ))}
                </div>
              </div>
            )}

            {progressLabel && <p className="import-progress">{progressLabel}</p>}

            <div className="confirm-dialog__actions">
              <button type="button" className="button button--secondary" onClick={onClose} disabled={busy}>
                关闭
              </button>
              <button
                type="button"
                className="button button--primary"
                disabled={busy || isOnline === false || !csvPlan || csvPlan.validRows.length === 0}
                onClick={() => void handleExecuteCsvImport()}
              >
                {busy ? <LoaderCircle className="spin" size={16} /> : <FileSpreadsheet size={16} />}
                确认导入（{csvPlan?.validRows.length ?? 0} 场）
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal
}
