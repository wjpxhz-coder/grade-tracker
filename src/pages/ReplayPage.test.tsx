import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuth, useOptionalAuth } from '../contexts/AuthContext'
import { useStudentScope } from '../contexts/StudentScopeContext'
import { useTheme } from '../contexts/ThemeContext'
import { useExamData } from '../hooks/useExamData'
import * as api from '../lib/api'
import * as posterExport from '../lib/posterExport'
import type { Exam, Profile, SubjectScore } from '../types/domain'
import { ReplayPage } from './ReplayPage'

const capturedOptions: unknown[] = []

vi.mock('echarts-for-react/lib/core', () => ({
  default: (props: { option?: unknown }) => {
    capturedOptions.push(props.option)
    return <div data-testid="mock-echarts" />
  },
}))

vi.mock('../contexts/AuthContext', () => ({
  useAuth: vi.fn(),
  useOptionalAuth: vi.fn(),
}))
vi.mock('../contexts/StudentScopeContext', () => ({ useStudentScope: vi.fn() }))
vi.mock('../contexts/ThemeContext', () => ({ useTheme: vi.fn() }))
vi.mock('../hooks/useExamData', () => ({ useExamData: vi.fn() }))

const profile: Profile = {
  id: 'student-1',
  display_name: '小溪',
  login_alias: 'stream',
  color_key: 'sage',
}

const exams: Exam[] = [
  {
    id: 'exam-1',
    title: '高二期末考试',
    exam_date: '2026-06-27',
    space_id: 'space-1',
    student_id: profile.id,
    kind: 'comprehensive',
    primary_subject: null,
    total_score: 523.5,
    total_full_score: 750,
    rank_value: 85,
    participant_count: 850,
    rank_scope: 'overall',
    visibility: 'shared',
    academic_year: '2025-2026',
    term: '高二下学期',
    category: '期末',
    created_by: profile.id,
    updated_by: profile.id,
    version: 1,
    created_at: '2026-06-27T08:00:00Z',
    updated_at: '2026-06-27T08:00:00Z',
    deleted_at: null,
    deleted_by: null,
  },
  {
    id: 'exam-2',
    title: '高二最后一次考试',
    exam_date: '2026-07-07',
    space_id: 'space-1',
    student_id: profile.id,
    kind: 'comprehensive',
    primary_subject: null,
    total_score: 560.5,
    total_full_score: 750,
    rank_value: 49,
    participant_count: 850,
    rank_scope: 'overall',
    visibility: 'shared',
    academic_year: '2025-2026',
    term: '高二下学期',
    category: '期末',
    created_by: profile.id,
    updated_by: profile.id,
    version: 1,
    created_at: '2026-07-07T08:00:00Z',
    updated_at: '2026-07-07T08:00:00Z',
    deleted_at: null,
    deleted_by: null,
  },
]

const subjectScores: SubjectScore[] = [
  {
    id: 'score-1',
    exam_id: 'exam-1',
    subject: 'math',
    score: 110,
    full_score: 150,
    rank_value: 70,
    participant_count: 850,
    created_at: '2026-06-27T08:00:00Z',
    updated_at: '2026-06-27T08:00:00Z',
  },
  {
    id: 'score-2',
    exam_id: 'exam-2',
    subject: 'math',
    score: 128,
    full_score: 150,
    rank_value: 35,
    participant_count: 850,
    created_at: '2026-07-07T08:00:00Z',
    updated_at: '2026-07-07T08:00:00Z',
  },
]

describe('ReplayPage', () => {
  beforeEach(() => {
    vi.mocked(useAuth).mockReturnValue({
      session: null,
      user: null,
      profile: null,
      membership: null,
      spaceSettings: null,
      profiles: [],
      loading: false,
      configured: true,
      refreshIdentity: vi.fn(),
    })
    vi.mocked(useOptionalAuth).mockReturnValue(null)
    vi.mocked(useStudentScope).mockReturnValue({
      studentId: profile.id,
      selectedProfile: profile,
      setStudentId: vi.fn(),
    })
    vi.mocked(useTheme).mockReturnValue({
      preference: 'light',
      resolvedTheme: 'light',
      setPreference: vi.fn(),
    })
    vi.mocked(useExamData).mockReturnValue({
      exams,
      subjectScores,
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    })
  })

  afterEach(cleanup)

  it('renders clean replay page with back link, title, and initial exam spotlight', () => {
    render(
      <MemoryRouter initialEntries={['/replay']}>
        <ReplayPage />
      </MemoryRouter>,
    )

    expect(screen.getByRole('link', { name: /返回总览/ })).toHaveAttribute('href', '/')
    expect(screen.getByRole('heading', { name: /小溪的总成绩轨迹/ })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '高二期末考试' })).toBeInTheDocument()
    expect(screen.getByText(/523.5 \/ 750/)).toBeInTheDocument()
    expect(screen.getByText(/第 85 名/)).toBeInTheDocument()
  })

  it('advances and rewinds exam frames via playback buttons', () => {
    render(
      <MemoryRouter initialEntries={['/replay']}>
        <ReplayPage />
      </MemoryRouter>,
    )

    const nextBtn = screen.getByRole('button', { name: '下一场' })
    fireEvent.click(nextBtn)

    expect(screen.getByRole('heading', { name: '高二最后一次考试' })).toBeInTheDocument()
    expect(screen.getByText(/560.5 \/ 750/)).toBeInTheDocument()
    expect(screen.getByText(/第 49 名/)).toBeInTheDocument()

    const prevBtn = screen.getByRole('button', { name: '上一场' })
    fireEvent.click(prevBtn)

    expect(screen.getByRole('heading', { name: '高二期末考试' })).toBeInTheDocument()
  })

  it('handles keyboard navigation (ArrowRight, Space, ArrowLeft)', () => {
    render(
      <MemoryRouter initialEntries={['/replay']}>
        <ReplayPage />
      </MemoryRouter>,
    )

    fireEvent.keyDown(window, { code: 'ArrowRight' })
    expect(screen.getByRole('heading', { name: '高二最后一次考试' })).toBeInTheDocument()

    fireEvent.keyDown(window, { code: 'Space' })

    fireEvent.keyDown(window, { code: 'ArrowLeft' })
    expect(screen.getByRole('heading', { name: '高二期末考试' })).toBeInTheDocument()
  })

  it('supports switching metrics and score display modes', () => {
    render(
      <MemoryRouter initialEntries={['/replay']}>
        <ReplayPage />
      </MemoryRouter>,
    )

    const mathTab = screen.getByRole('tab', { name: '数学' })
    fireEvent.click(mathTab)
    expect(screen.getByRole('heading', { name: /小溪的数学轨迹/ })).toBeInTheDocument()

    const percentBtn = screen.getByRole('button', { name: '得分率' })
    fireEvent.click(percentBtn)
    expect(percentBtn).toHaveClass('active')
  })

  it('renders empty state when there are no exams', () => {
    vi.mocked(useExamData).mockReturnValue({
      exams: [],
      subjectScores: [],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    })

    render(
      <MemoryRouter initialEntries={['/replay']}>
        <ReplayPage />
      </MemoryRouter>,
    )

    expect(screen.getByText(/还没有总成绩记录/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '返回主页' })).toHaveAttribute('href', '/')
  })

  it('provides a fullscreen landscape toggle button', () => {
    render(
      <MemoryRouter initialEntries={['/replay']}>
        <ReplayPage />
      </MemoryRouter>,
    )

    const fsBtn = screen.getByRole('button', { name: /全屏横屏/ })
    expect(fsBtn).toBeInTheDocument()
    fireEvent.click(fsBtn)
  })

  it('handles loading transition without violating React hook rules', () => {
    vi.mocked(useExamData).mockReturnValue({
      exams: [],
      subjectScores: [],
      isLoading: true,
      error: null,
      refetch: vi.fn(),
    })

    const { rerender } = render(
      <MemoryRouter initialEntries={['/replay']}>
        <ReplayPage />
      </MemoryRouter>,
    )

    expect(screen.queryByRole('heading', { name: /小溪的总成绩轨迹/ })).not.toBeInTheDocument()

    vi.mocked(useExamData).mockReturnValue({
      exams,
      subjectScores,
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    })

    rerender(
      <MemoryRouter initialEntries={['/replay']}>
        <ReplayPage />
      </MemoryRouter>,
    )

    expect(screen.getByRole('heading', { name: /小溪的总成绩轨迹/ })).toBeInTheDocument()
  })

  it('uses identical dynamic Y-axis bounds across base and overlay layers', () => {
    capturedOptions.length = 0
    render(
      <MemoryRouter initialEntries={['/replay']}>
        <ReplayPage />
      </MemoryRouter>,
    )

    expect(capturedOptions.length).toBeGreaterThanOrEqual(2)
    const baseOption = capturedOptions[capturedOptions.length - 2] as {
      yAxis: Array<{ min?: number; max?: number; interval?: number }>
    }
    const overlayOption = capturedOptions[capturedOptions.length - 1] as {
      yAxis: Array<{ min?: number; max?: number; interval?: number }>
      series: Array<{ areaStyle?: { origin?: string } }>
    }

    // Score axis should not anchor at 0 for scores 523.5..560.5
    expect(baseOption.yAxis[0].min).toBeGreaterThanOrEqual(480)
    expect(baseOption.yAxis[0].min).toBeLessThan(523.5)
    expect(baseOption.yAxis[0].max).toBeGreaterThan(560.5)

    // Both layers must share identical bounds so the reveal clip stays perfectly aligned
    expect(overlayOption.yAxis[0].min).toBe(baseOption.yAxis[0].min)
    expect(overlayOption.yAxis[0].max).toBe(baseOption.yAxis[0].max)
    expect(overlayOption.yAxis[0].interval).toBe(baseOption.yAxis[0].interval)
    expect(overlayOption.yAxis[1].min).toBe(baseOption.yAxis[1].min)
    expect(overlayOption.yAxis[1].max).toBe(baseOption.yAxis[1].max)
    expect(overlayOption.yAxis[1].interval).toBe(baseOption.yAxis[1].interval)
    expect(overlayOption.series[0].areaStyle?.origin).toBe('start')
  })

  it('uses safe richText tooltip, calculates rank top percent accurately, and sanitizes invalid metric param', () => {
    capturedOptions.length = 0
    vi.mocked(useStudentScope).mockReturnValue({
      studentId: profile.id,
      selectedProfile: { ...profile, color_key: 'peach' },
      setStudentId: vi.fn(),
    })
    vi.mocked(useExamData).mockReturnValue({
      exams: [{ ...exams[0], title: '<img src=x onerror=alert(1)>', rank_value: 1, participant_count: 1000 }],
      subjectScores: [],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    })

    render(
      <MemoryRouter initialEntries={['/replay?metric=invalid_subject']}>
        <ReplayPage />
      </MemoryRouter>,
    )

    expect(screen.getByRole('heading', { name: /小溪的总成绩轨迹/ })).toBeInTheDocument()
    expect(screen.getByText('前 0.1%')).toBeInTheDocument()

    const baseOption = capturedOptions[capturedOptions.length - 2] as {
      color: string[]
      tooltip: { renderMode?: string; formatter?: (raw: unknown) => string }
    }
    expect(baseOption.tooltip.renderMode).toBe('richText')
    expect(baseOption.color[0]).not.toBe(baseOption.color[1])
    expect(baseOption.tooltip.formatter?.([{ dataIndex: 0 }])).toContain('<img src=x onerror=alert(1)>')
  })

  it('supports PersonSwitch, renders node notes & stamps, and exports replay poster PNG', async () => {
    const partnerProfile: Profile = {
      id: 'student-2',
      display_name: '阿芽',
      login_alias: 'sprout',
      color_key: 'peach',
    }
    const setStudentId = vi.fn()
    vi.mocked(useStudentScope).mockReturnValue({
      studentId: profile.id,
      selectedProfile: profile,
      setStudentId,
    })
    const authValue = {
      session: null,
      user: null,
      profile,
      membership: null,
      spaceSettings: null,
      profiles: [profile, partnerProfile],
      loading: false,
      configured: true,
      refreshIdentity: vi.fn(),
    }
    vi.mocked(useAuth).mockReturnValue(authValue)
    vi.mocked(useOptionalAuth).mockReturnValue(authValue)

    const notesSpy = vi.spyOn(api, 'listExamNotesBatch').mockResolvedValue([
      {
        id: 'note-1',
        exam_id: 'exam-1',
        author_id: profile.id,
        content: '这道压轴题思路终于通了',
        parent_note_id: null,
        created_at: '2026-06-27T12:00:00Z',
        updated_at: '2026-06-27T12:00:00Z',
        deleted_at: null,
      },
    ])
    const stampsSpy = vi.spyOn(api, 'listExamStampsBatch').mockResolvedValue([
      {
        id: 'stamp-1',
        exam_id: 'exam-1',
        author_id: partnerProfile.id,
        stamp_type: 'rocket',
        message: '稳住节奏',
        created_at: '2026-06-27T13:00:00Z',
        updated_at: '2026-06-27T13:00:00Z',
      },
    ])
    const canvasSpy = vi.spyOn(posterExport, 'renderReplayPosterCanvas').mockReturnValue(document.createElement('canvas'))
    const exportSpy = vi.spyOn(posterExport, 'exportCanvasPng').mockResolvedValue()

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/replay']}>
          <ReplayPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByText(/阿芽 · 稳步跃升/)).toBeInTheDocument()
    expect(screen.getByText(/这道压轴题思路终于通了/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '阿芽' }))
    expect(setStudentId).toHaveBeenCalledWith('student-2')

    fireEvent.click(screen.getByRole('button', { name: '导出长图' }))
    await waitFor(() => {
      expect(canvasSpy).toHaveBeenCalled()
      expect(exportSpy).toHaveBeenCalledWith(expect.any(HTMLCanvasElement), '小溪-总成绩-成长纪念长图.png')
    })

    expect(screen.getByRole('button', { name: 'A4 打印' })).toBeInTheDocument()

    notesSpy.mockRestore()
    stampsSpy.mockRestore()
    canvasSpy.mockRestore()
    exportSpy.mockRestore()
  })
})
