import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AiAttachmentInsight, Attachment } from '../types/domain'
import { PaperCorrectionWorkbench } from './PaperCorrectionWorkbench'

vi.mock('../lib/api', () => ({
  createAttachmentUrls: vi.fn().mockResolvedValue({
    full: 'data:image/png;base64,fallback-full',
    thumbnail: 'data:image/png;base64,fallback-thumb',
  }),
}))

const sampleAttachments: Attachment[] = [
  {
    id: 'att-1',
    exam_id: 'exam-1',
    uploader_id: 'user-1',
    category: 'answer_sheet',
    subject: 'math',
    storage_path: 'p1.webp',
    thumbnail_path: 'p1-t.webp',
    original_name: '数学第一页.png',
    mime_type: 'image/webp',
    byte_size: 1000,
    thumbnail_byte_size: 200,
    width: 1200,
    height: 1600,
    page_order: 0,
    sha256: 'a'.repeat(64),
    created_at: '2026-12-01T08:00:00Z',
    deleted_at: null,
    deleted_by: null,
  },
  {
    id: 'att-2',
    exam_id: 'exam-1',
    uploader_id: 'user-1',
    category: 'paper',
    subject: 'physics',
    storage_path: 'p2.webp',
    thumbnail_path: 'p2-t.webp',
    original_name: '物理第二页.png',
    mime_type: 'image/webp',
    byte_size: 1000,
    thumbnail_byte_size: 200,
    width: 1200,
    height: 1600,
    page_order: 1,
    sha256: 'b'.repeat(64),
    created_at: '2026-12-01T08:01:00Z',
    deleted_at: null,
    deleted_by: null,
  },
]

const sampleInsight: AiAttachmentInsight = {
  id: 'ins-1',
  attachment_id: 'att-1',
  exam_id: 'exam-1',
  sha256: 'a'.repeat(64),
  model: 'agnes-2.5-flash',
  prompt_version: 'exam-image-summary-v1',
  title: '数学导数专练批注',
  summary: '基础选填稳健，导数大题第二问讨论不完整。',
  key_findings: [],
  confidence: 0.91,
  details: {
    document_type: 'answer_sheet',
    overview: '数学第一页',
    visible_scores: [{ label: '总分', value: '132/150' }],
    mistakes: [{
      location: '第 20 题 (2)',
      observation: '未讨论参数 a <= 0 的情况',
      likely_cause: '习惯性预设参数为正',
      suggestion: '分类讨论开头先写边界表',
    }],
    annotations: ['老师批注：注意分类边界'],
    study_signals: [],
    uncertainties: [],
  },
  usage: null,
  analyzed_by: 'user-1',
  created_at: '2026-12-01T08:02:00Z',
  updated_at: '2026-12-01T08:02:00Z',
}

describe('PaperCorrectionWorkbench', () => {
  afterEach(() => {
    cleanup()
    document.body.style.overflow = ''
  })

  it('supports zoom/rotation, mistake resolution toggle, note quoting, multi-page switching, and Escape close', async () => {
    const user = userEvent.setup()
    const onToggleMistake = vi.fn()
    const onQuoteToNote = vi.fn()
    const onClose = vi.fn()
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

    render(
      <QueryClientProvider client={queryClient}>
        <PaperCorrectionWorkbench
          open
          attachments={sampleAttachments}
          initialAttachmentId="att-1"
          signedUrlsMap={{
            'att-1': { full: 'data:image/png;base64,full1', thumbnail: 'data:image/png;base64,t1' },
            'att-2': { full: 'data:image/png;base64,full2', thumbnail: 'data:image/png;base64,t2' },
          }}
          insightsMap={new Map([['att-1', sampleInsight]])}
          resolutions={[]}
          canEdit
          onToggleMistake={onToggleMistake}
          onQuoteToNote={onQuoteToNote}
          onClose={onClose}
        />
      </QueryClientProvider>,
    )

    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByText('已攻克 0 / 1')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '放大图片' }))
    expect(screen.getByText('125%')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '向右旋转 90 度' }))
    const img = screen.getByRole('img', { name: '数学第一页.png' })
    expect(img.getAttribute('style')).toContain('rotate(90deg)')

    await user.click(screen.getByRole('button', { name: '标记攻克' }))
    expect(onToggleMistake).toHaveBeenCalledWith('att-1', expect.stringMatching(/^m1_/), true)

    await user.click(screen.getByRole('button', { name: '填入心得草稿' }))
    expect(onQuoteToNote).toHaveBeenCalledWith(expect.stringContaining('未讨论参数 a <= 0 的情况'), 'draft')

    await user.click(screen.getByRole('button', { name: '下一张试卷' }))
    expect(screen.getByRole('img', { name: '物理第二页.png' })).toBeInTheDocument()
    expect(screen.getByText('这张图片还没有 AI 诊断')).toBeInTheDocument()

    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
