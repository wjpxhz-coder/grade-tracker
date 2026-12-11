import { Check, LoaderCircle, Stamp, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { EXAM_STAMP_OPTIONS } from '../lib/constants'
import { formatDateTime } from '../lib/format'
import type { ExamStamp, ExamStampType, Profile } from '../types/domain'
import { ProfileAvatar } from './ProfileAvatar'

export function ExamStampBar({
  stamps,
  currentUserId,
  profileMap,
  canEdit,
  onSaveStamp,
  onDeleteStamp,
}: {
  stamps: readonly ExamStamp[]
  currentUserId?: string
  profileMap: ReadonlyMap<string, Profile>
  canEdit: boolean
  onSaveStamp: (stampType: ExamStampType, message: string) => Promise<void>
  onDeleteStamp: () => Promise<void>
}) {
  const myStamp = currentUserId ? stamps.find((item) => item.author_id === currentUserId) : undefined
  const [editing, setEditing] = useState(false)
  const [selectedType, setSelectedType] = useState<ExamStampType>(myStamp?.stamp_type ?? 'flower')
  const [message, setMessage] = useState(myStamp?.message ?? '')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setSelectedType(myStamp?.stamp_type ?? 'flower')
    setMessage(myStamp?.message ?? '')
  }, [myStamp?.id, myStamp?.message, myStamp?.stamp_type])

  async function handleSave() {
    setBusy(true)
    try {
      await onSaveStamp(selectedType, message)
      setEditing(false)
    } finally {
      setBusy(false)
    }
  }

  async function handleDelete() {
    setBusy(true)
    try {
      await onDeleteStamp()
      setEditing(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel stamp-bar" aria-label="手账印章与鼓励纸条">
      <div className="stamp-bar__head">
        <div>
          <p className="eyebrow">卷面印章</p>
          <h2>手账印章与寄语</h2>
        </div>
        {canEdit && currentUserId ? (
          <div className="stamp-bar__head-actions">
            <button
              type="button"
              className="button button--secondary"
              onClick={() => setEditing((v) => !v)}
            >
              <Stamp size={15} aria-hidden="true" />
              {myStamp ? (editing ? '收起修改' : '换个印章 / 纸条') : '盖一枚鼓励章'}
            </button>
          </div>
        ) : null}
      </div>

      {stamps.length > 0 ? (
        <div className="stamp-cards">
          {stamps.map((stamp) => {
            const meta = EXAM_STAMP_OPTIONS.find((item) => item.type === stamp.stamp_type) ?? EXAM_STAMP_OPTIONS[0]
            const author = profileMap.get(stamp.author_id)
            return (
              <article key={stamp.id} className={`stamp-card stamp-card--${meta.tone}`}>
                <div className="stamp-seal" aria-hidden="true">
                  <span>{meta.glyph}</span>
                  <small>{meta.label}</small>
                </div>
                <div className="stamp-card__body">
                  <header>
                    <ProfileAvatar profile={author} size="small" />
                    <strong>{author?.display_name ?? '成员'}</strong>
                    <time dateTime={stamp.updated_at}>{formatDateTime(stamp.updated_at)}</time>
                  </header>
                  <p>{stamp.message?.trim() || meta.caption}</p>
                </div>
              </article>
            )
          })}
        </div>
      ) : (
        <p className="muted-copy">还没有人盖章留纸条。为这一页盖上一枚手账印章吧。</p>
      )}

      {editing && canEdit && currentUserId ? (
        <div className="stamp-editor">
          <div className="stamp-picker" role="radiogroup" aria-label="选择手账印章">
            {EXAM_STAMP_OPTIONS.map((option) => {
              const active = selectedType === option.type
              return (
                <button
                  key={option.type}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`stamp-picker__item stamp-picker__item--${option.tone}${active ? ' is-selected' : ''}`}
                  onClick={() => setSelectedType(option.type)}
                >
                  <span aria-hidden="true">{option.glyph}</span>
                  <strong>{option.label}</strong>
                </button>
              )
            })}
          </div>
          <div className="stamp-editor__note">
            <input
              type="text"
              maxLength={200}
              aria-label="写一句鼓励纸条"
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              placeholder={`写一句贴在卷头的短纸条（可选，如：${EXAM_STAMP_OPTIONS.find((o) => o.type === selectedType)?.caption ?? ''}）`}
            />
            <div className="stamp-editor__actions">
              {myStamp ? (
                <button
                  type="button"
                  className="button button--ghost stamp-editor__remove"
                  disabled={busy}
                  onClick={() => void handleDelete()}
                >
                  <Trash2 size={14} aria-hidden="true" />
                  撤回印章
                </button>
              ) : null}
              <button
                type="button"
                className="button button--primary"
                disabled={busy}
                onClick={() => void handleSave()}
              >
                {busy ? <LoaderCircle className="spin" size={15} /> : <Check size={15} />}
                盖上印章
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  )
}
