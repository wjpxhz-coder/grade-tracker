import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../contexts/ToastContext'
import { generateGrowthLetter, listGrowthLetters, listMistakeAtlasData, setMistakeResolution } from '../lib/api'
import { InsightsPage } from './InsightsPage'

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'user-1' },
    profile: { id: 'user-1', display_name: '小芽', login_alias: 'sprout', color_key: 'sage' },
    profiles: [{ id: 'user-1', display_name: '小芽', login_alias: 'sprout', color_key: 'sage' }],
  }),
}))

vi.mock('../contexts/StudentScopeContext', () => ({
  useStudentScope: () => ({
    studentId: 'user-1',
    selectedProfile: { id: 'user-1', display_name: '小芽', login_alias: 'sprout', color_key: 'sage' },
    setStudentId: vi.fn(),
  }),
}))

vi.mock('../lib/api', () => ({
  listMistakeAtlasData: vi.fn(),
  setMistakeResolution: vi.fn().mockResolvedValue(undefined),
  listGrowthLetters: vi.fn().mockResolvedValue([]),
  generateGrowthLetter: vi.fn(),
}))

function renderInsights(initialEntry = '/insights') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <ToastProvider>
          <InsightsPage />
        </ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('InsightsPage', () => {
  afterEach(cleanup)
  beforeEach(() => {
    vi.mocked(listMistakeAtlasData).mockReset()
    vi.mocked(setMistakeResolution).mockReset().mockResolvedValue(undefined)
    vi.mocked(listGrowthLetters).mockReset().mockResolvedValue([])
    vi.mocked(generateGrowthLetter).mockReset()
  })

  it('renders mistake gene atlas, pre-exam checklist, and allows marking resolved', async () => {
    const user = userEvent.setup()
    vi.mocked(listMistakeAtlasData).mockResolvedValue({
      insights: [{
        id: 'ins-1',
        attachment_id: 'att-1',
        exam_id: 'exam-1',
        sha256: 'a'.repeat(64),
        model: 'agnes-2.5-flash',
        prompt_version: 'exam-image-summary-v1',
        title: '数学答题卡',
        summary: '计算细节有疏漏。',
        key_findings: [],
        confidence: 0.9,
        details: {
          document_type: 'answer_sheet',
          overview: '数学答题卡',
          visible_scores: [],
          mistakes: [{
            location: '第 17 题',
            observation: '通分时分子符号写反',
            likely_cause: '计算太急未验算',
            suggestion: '分母括号保留到底再展开',
          }],
          annotations: [],
          study_signals: [],
          uncertainties: [],
        },
        usage: null,
        analyzed_by: 'user-1',
        created_at: '2026-12-01T08:00:00Z',
        updated_at: '2026-12-01T08:00:00Z',
        attachment: {
          id: 'att-1',
          category: 'answer_sheet',
          subject: 'math',
          original_name: '数学答题卡.png',
          page_order: 0,
          sha256: 'a'.repeat(64),
        },
        exam: {
          id: 'exam-1',
          student_id: 'user-1',
          title: '十二月阶段测',
          exam_date: '2026-12-01',
          kind: 'comprehensive',
          primary_subject: null,
          visibility: 'shared',
        },
      }],
      resolutions: [],
    })

    renderInsights()

    expect(await screen.findByText('错题基因图谱')).toBeInTheDocument()
    expect(screen.getByText('考前 5 分钟避坑清单')).toBeInTheDocument()
    expect(screen.getAllByText(/分母括号保留到底再展开/).length).toBeGreaterThanOrEqual(1)

    await user.click(screen.getByRole('button', { name: '标记攻克' }))
    await waitFor(() => expect(setMistakeResolution).toHaveBeenCalledWith(expect.objectContaining({
      examId: 'exam-1',
      attachmentId: 'att-1',
      resolved: true,
    })))
  })

  it('switches to AI growth letter tab and generates a letter', async () => {
    const user = userEvent.setup()
    vi.mocked(listMistakeAtlasData).mockResolvedValue({ insights: [], resolutions: [] })
    const generatedLetter = {
      id: 'let-1',
      space_id: 'space-1',
      student_id: 'user-1',
      generated_by: 'user-1',
      visibility: 'shared' as const,
      period_key: 'recent_30d',
      period_label: '近 30 天',
      source_fingerprint: 'a'.repeat(64),
      source_exam_ids: ['exam-1'],
      exam_count: 2,
      model: 'agnes-2.5-flash',
      prompt_version: 'growth-letter-v1',
      title: '写给冬日认真奔跑的你',
      content: {
        title: '写给冬日认真奔跑的你',
        salutation: '亲爱的小芽：',
        opening: '这两周你把每一次订正都写得很扎实。',
        highlights: ['数学大题步骤完整度显著提高'],
        growth_patterns: ['能主动在心得中写下验算节奏'],
        gentle_reminders: ['审题时再把范围条件划出来'],
        next_steps: ['考前五分钟重看错题清单'],
        closing: '慢慢走，一步一个脚印。',
        postscript: 'P.S. 我一直都在为你记录。',
      },
      usage: null,
      created_at: '2026-12-05T12:00:00Z',
      updated_at: '2026-12-05T12:00:00Z',
    }
    vi.mocked(generateGrowthLetter).mockImplementation(async () => {
      vi.mocked(listGrowthLetters).mockResolvedValue([generatedLetter])
      return { cached: false, letter: generatedLetter }
    })

    renderInsights()
    await user.click(screen.getByRole('tab', { name: /AI 阶段成长来信/ }))

    expect(await screen.findByText(/还没有写成过《成长来信》/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '写一封阶段来信' }))

    expect(await screen.findByRole('heading', { name: '写给冬日认真奔跑的你' })).toBeInTheDocument()
    expect(screen.getByText('数学大题步骤完整度显著提高')).toBeInTheDocument()
  })
})
