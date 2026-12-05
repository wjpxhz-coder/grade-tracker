import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Archive, Camera, CheckCircle2, Database, Download, HardDrive, LoaderCircle, LogOut, Monitor, MoonStar, Palette, RefreshCw, ShieldCheck, SlidersHorizontal, Smartphone, Sun, Trash2, UserRound } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { PageHeader } from '../components/PageHeader'
import { ProfileAvatar } from '../components/ProfileAvatar'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { useTheme, type ThemePreference } from '../contexts/ThemeContext'
import { usePwaInstall } from '../hooks/usePwaInstall'
import {
  deleteProfileAvatar,
  downloadAttachment,
  getStorageUsage,
  loadExportSnapshot,
  signOut,
  updateMyProfile,
  updateSpaceExamDefaults,
  uploadProfileAvatar,
} from '../lib/api'
import { DEFAULT_SUBJECT_FULL_SCORES, SUBJECT_LABELS } from '../lib/constants'
import { objectsToCsv } from '../lib/csv'
import { buildDataExportArchive, downloadBlob } from '../lib/export'
import { formatBytes } from '../lib/format'
import { validateImageFile } from '../lib/image'
import { clearWebsiteCache } from '../lib/cache'
import { reloadLatestVersion } from '../lib/recovery'
import { SUBJECT_CODES, type SubjectCode } from '../lib/score'

const FREE_STORAGE_BYTES = 1024 ** 3
const MAX_EXPORT_PART_BYTES = 180 * 1024 ** 2

function safePart(value: string): string {
  return value.replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80) || 'exam'
}

export function SettingsPage() {
  const { profile, profiles, membership, spaceSettings, refreshIdentity, user } = useAuth()
  const { showToast } = useToast()
  const { preference, resolvedTheme, setPreference } = useTheme()
  const { isInstallable, isInstalled, isIos, promptInstall } = usePwaInstall()
  const queryClient = useQueryClient()
  const [exporting, setExporting] = useState('')
  const [clearingCache, setClearingCache] = useState(false)
  const [confirmMode, setConfirmMode] = useState<null | { type: 'clear-cache' } | { type: 'multi-export'; partsCount: number }>(null)
  const [nickname, setNickname] = useState('')
  const [avatarFile, setAvatarFile] = useState<File | null>(null)
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null)
  const [removeAvatar, setRemoveAvatar] = useState(false)
  const [savingProfile, setSavingProfile] = useState(false)
  const [defaultParticipantCount, setDefaultParticipantCount] = useState('1400')
  const [defaultSubjectScores, setDefaultSubjectScores] = useState<Record<SubjectCode, string>>(
    () => Object.fromEntries(SUBJECT_CODES.map((code) => [code, String(DEFAULT_SUBJECT_FULL_SCORES[code])])) as Record<SubjectCode, string>,
  )
  const [savingDefaults, setSavingDefaults] = useState(false)
  const previewUrl = useRef<string | null>(null)
  const avatarInputRef = useRef<HTMLInputElement>(null)
  const storageQuery = useQuery({ queryKey: ['storage-usage'], queryFn: getStorageUsage })
  const usage = storageQuery.data?.used_bytes ?? 0
  const usagePercent = Math.min(100, (usage / FREE_STORAGE_BYTES) * 100)
  const storageLevelClass = usagePercent >= 95 ? 'storage-bar--danger' : usagePercent >= 80 ? 'storage-bar--warning' : ''

  useEffect(() => {
    setNickname(profile?.display_name ?? '')
  }, [profile?.display_name])

  useEffect(() => {
    if (!spaceSettings) return
    setDefaultParticipantCount(
      spaceSettings.default_participant_count === null
        ? ''
        : String(spaceSettings.default_participant_count),
    )
    setDefaultSubjectScores(
      Object.fromEntries(
        SUBJECT_CODES.map((code) => [
          code,
          String(spaceSettings.default_subject_full_scores[code] ?? DEFAULT_SUBJECT_FULL_SCORES[code]),
        ]),
      ) as Record<SubjectCode, string>,
    )
  }, [spaceSettings])

  useEffect(() => () => {
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current)
  }, [])

  function handleAvatarChange(file: File | null) {
    if (file) {
      try {
        validateImageFile(file)
      } catch (error) {
        showToast(error instanceof Error ? error.message : '请选择有效的图片文件', 'error')
        if (avatarInputRef.current) avatarInputRef.current.value = ''
        return
      }
    }
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current)
    previewUrl.current = file ? URL.createObjectURL(file) : null
    setAvatarFile(file)
    setAvatarPreview(previewUrl.current)
    setRemoveAvatar(false)
    if (avatarInputRef.current) avatarInputRef.current.value = ''
  }

  async function handleProfileSave() {
    if (!profile || !user) return
    const displayName = nickname.trim()
    if (!displayName) {
      showToast('昵称不能为空', 'error')
      return
    }
    if (displayName.length > 40) {
      showToast('昵称不能超过 40 个字符', 'error')
      return
    }
    setSavingProfile(true)
    let uploadedPath: string | null = null
    try {
      let avatarPath: string | null = removeAvatar ? null : (profile.avatar_path ?? null)
      if (avatarFile) {
        uploadedPath = await uploadProfileAvatar(user.id, avatarFile)
        avatarPath = uploadedPath
      }
      await updateMyProfile(displayName, avatarPath)
      if (profile.avatar_path && profile.avatar_path !== avatarPath) {
        void deleteProfileAvatar(profile.avatar_path).catch(() => undefined)
      }
      await refreshIdentity()
      handleAvatarChange(null)
      setRemoveAvatar(false)
      showToast('个人资料已保存', 'success')
    } catch (error) {
      if (uploadedPath) void deleteProfileAvatar(uploadedPath).catch(() => undefined)
      showToast(error instanceof Error ? error.message : '保存个人资料失败', 'error')
    } finally {
      setSavingProfile(false)
    }
  }

  async function handleSaveDefaults() {
    if (!membership?.space_id) return
    const trimmedCount = defaultParticipantCount.trim()
    let parsedCount: number | null = null
    if (trimmedCount !== '') {
      const value = Number(trimmedCount)
      if (!Number.isInteger(value) || value < 1 || value > 1_000_000) {
        showToast('默认参考人数需为 1 到 1,000,000 之间的整数，或留空。', 'error')
        return
      }
      parsedCount = value
    }

    const parsedScores = {} as Record<SubjectCode, number>
    for (const subject of SUBJECT_CODES) {
      const val = Number(defaultSubjectScores[subject]?.trim())
      if (!Number.isFinite(val) || val <= 0 || val > 1000) {
        showToast(`${SUBJECT_LABELS[subject]}默认满分需在 0 到 1000 之间。`, 'error')
        return
      }
      parsedScores[subject] = Math.round(val * 100) / 100
    }

    setSavingDefaults(true)
    try {
      const updated = await updateSpaceExamDefaults(membership.space_id, parsedCount, parsedScores)
      queryClient.setQueryData(['space-settings', membership.space_id], updated)
      await refreshIdentity()
      showToast('考试默认配置已保存', 'success')
    } catch (error) {
      showToast(error instanceof Error ? error.message : '保存考试默认配置失败', 'error')
    } finally {
      setSavingDefaults(false)
    }
  }

  async function runExport(skipMultiConfirm = false) {
    setExporting('正在整理结构化数据…')
    try {
      const snapshot = await loadExportSnapshot()
      const profileMap = new Map(snapshot.profiles.map((item) => [item.id, item]))
      const examMap = new Map(snapshot.exams.map((item) => [item.id, item]))
      const readableAttachments = snapshot.attachments.filter((item) => !item.deleted_at)
      const parts = readableAttachments.reduce<typeof readableAttachments[]>((groups, item) => {
        const current = groups.at(-1)
        const currentBytes = current?.reduce((sum, entry) => sum + entry.byte_size, 0) ?? 0
        if (!current || (current.length > 0 && currentBytes + item.byte_size > MAX_EXPORT_PART_BYTES)) groups.push([item])
        else current.push(item)
        return groups
      }, [])
      if (!parts.length) parts.push([])
      if (parts.length > 1 && !skipMultiConfirm) {
        setExporting('')
        setConfirmMode({ type: 'multi-export', partsCount: parts.length })
        return
      }

      const csvFiles = {
        exams: objectsToCsv(snapshot.exams, [
          { header: '考试ID', value: (row) => row.id },
          { header: '所属人', value: (row) => profileMap.get(row.student_id)?.display_name ?? row.student_id },
          { header: '考试名称', value: (row) => row.title },
          { header: '日期', value: (row) => row.exam_date },
          { header: '类型', value: (row) => row.kind },
          { header: '总分', value: (row) => row.total_score },
          { header: '满分', value: (row) => row.total_full_score },
          { header: '排名', value: (row) => row.rank_value },
          { header: '参考人数', value: (row) => row.participant_count },
          { header: '可见性', value: (row) => row.visibility },
          { header: '已删除', value: (row) => row.deleted_at },
        ]),
        subject_scores: objectsToCsv(snapshot.subjectScores, [
          { header: '考试ID', value: (row) => row.exam_id },
          { header: '科目', value: (row) => row.subject },
          { header: '得分', value: (row) => row.score },
          { header: '满分', value: (row) => row.full_score },
          { header: '排名', value: (row) => row.rank_value },
          { header: '参考人数', value: (row) => row.participant_count },
        ]),
      }
      const reflections = snapshot.notes.filter((note) => !note.deleted_at).map((note) => ({ id: note.id, examName: examMap.get(note.exam_id)?.title ?? note.exam_id, authorName: profileMap.get(note.author_id)?.display_name ?? note.author_id, createdAt: note.created_at, content: note.content }))
      let downloadedCount = 0
      for (let partIndex = 0; partIndex < parts.length; partIndex += 1) {
        const attachments = []
        for (const item of parts[partIndex]) {
          const exam = examMap.get(item.exam_id)
          if (!exam) continue
          downloadedCount += 1
          setExporting(`正在下载私有图片 ${downloadedCount} / ${readableAttachments.length}`)
          const extension = item.mime_type === 'image/webp' ? 'webp' : item.mime_type === 'image/png' ? 'png' : 'jpg'
          attachments.push({ path: `${exam.exam_date}-${safePart(exam.title)}-${exam.id}/${String(item.page_order + 1).padStart(2, '0')}-${item.id}.${extension}`, data: await downloadAttachment(item.storage_path), modifiedAt: new Date(item.created_at) })
        }
        setExporting(`正在生成 ZIP ${partIndex + 1} / ${parts.length}`)
        const archive = await buildDataExportArchive({
          schemaVersion: 1,
          data: { ...snapshot, exported_by: profile?.id, space_id: membership?.space_id, export_part: { number: partIndex + 1, total: parts.length } },
          csvFiles,
          reflections,
          attachmentManifest: snapshot.attachments,
          attachments,
        })
        const fileName = parts.length === 1 ? archive.fileName : archive.fileName.replace('.zip', `-part-${partIndex + 1}-of-${parts.length}.zip`)
        downloadBlob(archive.blob, fileName)
        if (partIndex < parts.length - 1) await new Promise((resolve) => window.setTimeout(resolve, 1_100))
      }
      showToast(`导出完成：${readableAttachments.length} 张图片，${parts.length} 个 ZIP`, 'success')
    } catch (error) {
      showToast(error instanceof Error ? error.message : '导出失败', 'error')
    } finally {
      setExporting('')
    }
  }

  async function handleSignOut() {
    try { await signOut() } catch (error) { showToast(error instanceof Error ? error.message : '退出失败', 'error') }
  }

  async function executeClearCache() {
    setConfirmMode(null)
    setClearingCache(true)
    queryClient.clear()
    await clearWebsiteCache()
    showToast('网站缓存已清理，正在刷新…', 'success')
    window.setTimeout(reloadLatestVersion, 350)
  }

  return (
    <div className="page">
      <PageHeader eyebrow="空间与安全" title="设置" description="管理主题外观、当前账号、空间默认配置、存储空间和离线备份。" />
      <div className="settings-grid">
        <section className="panel settings-card">
          <div className="settings-card__heading"><span><UserRound /></span><div><h2>当前账号</h2><p>固定双账号之一</p></div></div>
          <div className="account-profile"><ProfileAvatar profile={removeAvatar && profile ? { ...profile, avatar_path: null } : profile} size="large" previewUrl={avatarPreview} /><div><strong>{profile?.display_name}</strong><small>@{profile?.login_alias}</small></div></div>
          <div className="profile-editor">
            <label className="field"><span>昵称</span><input value={nickname} onChange={(event) => setNickname(event.target.value)} maxLength={40} placeholder="输入昵称" /></label>
            <div className="profile-editor__avatar">
              <span>头像</span>
              <div>
                <label className="button button--secondary profile-editor__upload">
                  <Camera size={16} />选择图片
                  <input ref={avatarInputRef} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif" onChange={(event) => handleAvatarChange(event.target.files?.[0] ?? null)} />
                </label>
                {(profile?.avatar_path || avatarPreview) && !removeAvatar ? <button type="button" className="button button--ghost" onClick={() => { handleAvatarChange(null); setRemoveAvatar(true) }}>移除头像</button> : null}
              </div>
              <small>支持 JPG、PNG、WebP、HEIC，图片会压缩为私有头像。</small>
            </div>
            <button className="button button--primary button--wide" type="button" onClick={() => void handleProfileSave()} disabled={savingProfile}>{savingProfile ? <LoaderCircle className="spin" size={17} /> : null}{savingProfile ? '正在保存' : '保存个人资料'}</button>
          </div>
          <div className="settings-fact"><span>双人空间成员</span><strong>{profiles.map((item) => item.display_name).join('、')}</strong></div>
          <button className="button button--secondary button--wide" type="button" onClick={() => void handleSignOut()}><LogOut size={17} />退出登录</button>
        </section>

        <section className="panel settings-card">
          <div className="settings-card__heading"><span><HardDrive /></span><div><h2>图片存储</h2><p>Supabase 免费层 1 GB</p></div></div>
          {storageQuery.isLoading ? (
            <p className="muted-copy">正在读取存储空间用量…</p>
          ) : storageQuery.isError ? (
            <p className="settings-note settings-note--error">无法读取存储用量：{storageQuery.error instanceof Error ? storageQuery.error.message : '请稍后重试'}</p>
          ) : (
            <>
              <div className="storage-number"><strong>{formatBytes(usage)}</strong><span>/ 1 GB</span></div>
              <div
                className={`storage-bar ${storageLevelClass}`.trim()}
                role="progressbar"
                aria-label="图片存储已用比例"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Number(usagePercent.toFixed(1))}
              >
                <i style={{ width: `${usagePercent}%` }} />
              </div>
              <div className="settings-fact"><span>文件对象</span><strong>{storageQuery.data?.file_count ?? '—'} 个（含高清图与缩略图）</strong></div>
            </>
          )}
          <p className="settings-note">达到 80% 时建议先导出，再前往回收站清理旧图片。上传的原图不会保存，只保留优化高清图和缩略图。</p>
        </section>

        <section className="panel settings-card settings-card--wide">
          <div className="settings-card__heading">
            <span><SlidersHorizontal /></span>
            <div>
              <h2>考试默认配置</h2>
              <p>双人空间共享；新建考试时自动填入，仍可在单场考试中随时修改</p>
            </div>
          </div>
          <div className="space-defaults-grid">
            <label className="field">
              <span>默认参考人数（可选）</span>
              <input
                inputMode="numeric"
                value={defaultParticipantCount}
                onChange={(event) => setDefaultParticipantCount(event.target.value)}
                placeholder="例如 1400，留空则不预设"
              />
            </label>
            {SUBJECT_CODES.map((subject) => (
              <label className="field" key={subject}>
                <span>{SUBJECT_LABELS[subject]}默认满分</span>
                <input
                  inputMode="decimal"
                  value={defaultSubjectScores[subject]}
                  onChange={(event) => setDefaultSubjectScores((current) => ({ ...current, [subject]: event.target.value }))}
                  placeholder={String(DEFAULT_SUBJECT_FULL_SCORES[subject])}
                />
              </label>
            ))}
          </div>
          <div className="settings-action-row">
            <p className="settings-note">综合考试默认总满分为六科默认满分之和；仅在新增考试时预填，不会改动已录入的历史考试。</p>
            <button className="button button--primary" type="button" onClick={() => void handleSaveDefaults()} disabled={savingDefaults || !membership?.space_id}>
              {savingDefaults ? <LoaderCircle className="spin" size={17} /> : null}
              {savingDefaults ? '正在保存…' : '保存默认配置'}
            </button>
          </div>
        </section>

        <section className="panel settings-card settings-card--wide">
          <div className="settings-card__heading"><span><Palette /></span><div><h2>主题外观</h2><p>当前使用{resolvedTheme === 'dark' ? '深色' : '浅色'}配色</p></div></div>
          <div className="theme-options" role="group" aria-label="主题外观">
            <button type="button" aria-pressed={preference === 'light'} className={preference === 'light' ? 'theme-option theme-option--active' : 'theme-option'} onClick={() => setPreference('light' satisfies ThemePreference)}><Sun /><span><strong>浅色</strong><small>始终使用明亮背景</small></span></button>
            <button type="button" aria-pressed={preference === 'dark'} className={preference === 'dark' ? 'theme-option theme-option--active' : 'theme-option'} onClick={() => setPreference('dark' satisfies ThemePreference)}><MoonStar /><span><strong>深色</strong><small>夜间阅读更柔和</small></span></button>
            <button type="button" aria-pressed={preference === 'system'} className={preference === 'system' ? 'theme-option theme-option--active' : 'theme-option'} onClick={() => setPreference('system' satisfies ThemePreference)}><Monitor /><span><strong>跟随系统</strong><small>随设备外观自动切换</small></span></button>
          </div>
          <p className="settings-note">选择会保存在当前浏览器中，不影响另一位成员的主题。</p>
        </section>

        <section className="panel settings-card settings-card--wide">
          <div className="settings-card__heading">
            <span><Smartphone /></span>
            <div>
              <h2>应用与安装</h2>
              <p>支持将网页安装为桌面或手机独立应用，全屏运行与静态资源秒开。</p>
            </div>
          </div>
          <div className="settings-action-row">
            <div>
              <strong>{isInstalled ? '已作为独立应用运行' : '安装为独立应用'}</strong>
              <p>
                {isInstalled
                  ? '当前正处于独立应用窗口中，支持全屏运行与静态资源秒开。'
                  : isInstallable
                    ? '一键添加到桌面或手机主屏幕，免去浏览器地址栏干扰。'
                    : isIos
                      ? '在 iOS Safari 中点击底部「分享」按钮，选择「添加到主屏幕」即可安装。'
                      : '若浏览器支持，可点击右侧按钮或在浏览器地址栏点击安装图标安装本应用。'}
              </p>
            </div>
            {isInstalled ? (
              <span className="pwa-installed-badge">
                <CheckCircle2 size={16} /> 已安装应用
              </span>
            ) : isInstallable ? (
              <button className="button button--primary" type="button" onClick={() => void promptInstall()}>
                <Download size={17} /> 安装应用
              </button>
            ) : (
              <button className="button button--secondary" type="button" onClick={() => showToast(isIos ? '请在 Safari 中点击分享按钮，选择「添加到主屏幕」' : '请使用支持 PWA 的现代浏览器（如 Chrome、Edge 或 Safari）并在菜单中选择安装', 'info')}>
                <Download size={17} /> 安装指引
              </button>
            )}
          </div>
        </section>

        <section className="panel settings-card settings-card--wide">
          <div className="settings-card__heading"><span><RefreshCw /></span><div><h2>网站缓存</h2><p>清除临时数据，并重新加载最新版本。</p></div></div>
          <div className="settings-action-row">
            <div><strong>清理网站缓存</strong><p>不会删除云端的成绩、图片和心得，也会保留主题等浏览器偏好。</p></div>
            <button className="button button--secondary" type="button" onClick={() => setConfirmMode({ type: 'clear-cache' })} disabled={clearingCache}>{clearingCache ? <LoaderCircle className="spin" size={17} /> : <RefreshCw size={17} />}{clearingCache ? '正在清理' : '清理缓存'}</button>
          </div>
        </section>

        <section className="panel settings-card settings-card--wide recovery-card">
          <div className="settings-card__heading"><span><Trash2 /></span><div><h2>数据与恢复</h2><p>误删内容会在回收站保留 30 天。</p></div></div>
          <div className="settings-action-row">
            <div><strong>回收站</strong><p>查看、恢复或提前彻底删除已移除的考试、试卷图片和心得记录。</p></div>
            <Link className="button button--secondary" to="/trash"><Trash2 size={16} />打开回收站</Link>
          </div>
        </section>

        <section className="panel settings-card settings-card--wide">
          <div className="settings-card__heading"><span><Archive /></span><div><h2>导出共享空间</h2><p>数据库免费备份不包含实际图片，请定期保存离线副本。</p></div></div>
          <div className="export-row"><div><strong>版本化 ZIP 备份</strong><p>包含 JSON、CSV、心得、附件清单，以及当前账号有权读取的全部图片；伴侣私密内容不会被导出（如需完整灾备请双方各自导出）。大体量图片会自动拆成约 180 MB 的分卷。</p></div><button className="button button--primary" type="button" onClick={() => void runExport(false)} disabled={Boolean(exporting)}>{exporting ? <LoaderCircle className="spin" size={17} /> : <Download size={17} />}{exporting || '一键导出'}</button></div>
        </section>

        <section className="panel settings-card settings-card--wide security-card">
          <div className="settings-card__heading"><span><ShieldCheck /></span><div><h2>安全边界</h2><p>由服务端策略保护，而不是只隐藏页面按钮。</p></div></div>
          <div className="security-points"><p><Database size={17} /><span><strong>数据库 RLS</strong>阻止访客和第三账号读取记录。</span></p><p><ShieldCheck size={17} /><span><strong>私有 Storage</strong>图片链接短时有效，不使用公开地址。</span></p><p><Archive size={17} /><span><strong>30 天回收站</strong>到期后图片和关联数据一起清除。</span></p></div>
        </section>
      </div>

      <ConfirmDialog
        open={Boolean(confirmMode)}
        title={confirmMode?.type === 'clear-cache' ? '清理网站缓存并刷新？' : '将拆分为多个分卷导出'}
        description={
          confirmMode?.type === 'clear-cache'
            ? '清理网站缓存会重新加载页面以获取最新版本，云端成绩、图片和主题设置不会受影响。'
            : `图片将自动分成 ${confirmMode?.type === 'multi-export' ? confirmMode.partsCount : 1} 个 ZIP，避免浏览器一次占用过多内存。浏览器可能询问是否允许下载多个文件。`
        }
        confirmLabel={confirmMode?.type === 'clear-cache' ? '清理并刷新' : '继续导出'}
        tone="primary"
        onCancel={() => setConfirmMode(null)}
        onConfirm={() => {
          if (confirmMode?.type === 'clear-cache') {
            void executeClearCache()
          } else {
            setConfirmMode(null)
            void runExport(true)
          }
        }}
      />
    </div>
  )
}
