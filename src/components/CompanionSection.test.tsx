import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CompanionSection } from './CompanionSection'

const capturedOptions: unknown[] = []

vi.mock('echarts-for-react/lib/core', () => ({
  default: ({ option }: { option: unknown }) => {
    capturedOptions.push(option)
    return <div data-testid="mock-companion-echarts" />
  },
}))

vi.mock('../contexts/ThemeContext', () => ({
  useTheme: () => ({ theme: 'light', resolvedTheme: 'light', setTheme: vi.fn() }),
}))

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    profiles: [
      { id: 'u1', display_name: '小芽', login_alias: 'sprout', color_key: 'sage' },
      { id: 'u2', display_name: '暖墨', login_alias: 'ink', color_key: 'peach' },
    ],
  }),
}))

vi.mock('../hooks/useExamData', () => ({
  useExamData: () => ({
    exams: [
      {
        id: 'e1',
        space_id: 'sp-1',
        student_id: 'u1',
        title: '十月月考',
        exam_date: '2026-10-01',
        kind: 'comprehensive',
        primary_subject: null,
        total_score: 600,
        total_full_score: 750,
        rank_value: 50,
        participant_count: 1400,
        rank_scope: 'overall',
        visibility: 'shared',
        academic_year: null,
        term: null,
        category: null,
        created_by: 'u1',
        updated_by: 'u1',
        version: 1,
        created_at: '2026-10-01T08:00:00Z',
        updated_at: '2026-10-01T08:00:00Z',
        deleted_at: null,
        deleted_by: null,
      },
      {
        id: 'e2',
        space_id: 'sp-1',
        student_id: 'u2',
        title: '十月联考',
        exam_date: '2026-10-02',
        kind: 'comprehensive',
        primary_subject: null,
        total_score: 540,
        total_full_score: 750,
        rank_value: 80,
        participant_count: 1400,
        rank_scope: 'overall',
        visibility: 'shared',
        academic_year: null,
        term: null,
        category: null,
        created_by: 'u2',
        updated_by: 'u2',
        version: 1,
        created_at: '2026-10-02T08:00:00Z',
        updated_at: '2026-10-02T08:00:00Z',
        deleted_at: null,
        deleted_by: null,
      },
    ],
    subjectScores: [
      { id: 's1', exam_id: 'e1', subject: 'math', score: 135, full_score: 150, rank_value: 15, participant_count: 1400 },
      { id: 's2', exam_id: 'e2', subject: 'math', score: 105, full_score: 150, rank_value: 90, participant_count: 1400 },
    ],
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  }),
}))

afterEach(() => {
  cleanup()
  capturedOptions.length = 0
})

describe('CompanionSection', () => {
  it('renders dual-track baseline curves, subject radar, and golden mentoring pairs', () => {
    render(<CompanionSection />)
    expect(screen.getByText(/同频进步曲线/)).toBeInTheDocument()
    expect(screen.getByText(/强弱科互补雷达/)).toBeInTheDocument()
    expect(screen.getAllByText('数学').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText(/分差 20.0 个点/)).toBeInTheDocument()
    expect(screen.getAllByTestId('mock-companion-echarts')).toHaveLength(2)
  })
})
