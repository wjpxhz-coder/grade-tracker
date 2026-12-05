import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ExamFormPage } from './ExamFormPage'

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'user-1' },
    profile: { id: 'user-1', display_name: '芽', login_alias: 'sprout', color_key: 'sage' },
    profiles: [
      { id: 'user-1', display_name: '芽', login_alias: 'sprout', color_key: 'sage' },
      { id: 'user-2', display_name: '暖墨', login_alias: 'ink', color_key: 'peach' },
    ],
    membership: { space_id: 'space-1', user_id: 'user-1' },
  }),
}))

vi.mock('../contexts/StudentScopeContext', () => ({
  useStudentScope: () => ({ studentId: 'user-2', selectedProfile: null, setStudentId: vi.fn() }),
}))

vi.mock('../contexts/ToastContext', () => ({
  useToast: () => ({ showToast: vi.fn() }),
}))

vi.mock('../lib/api', () => ({
  getExamDetails: vi.fn(),
  listExams: vi.fn().mockResolvedValue([]),
  listSubjectScores: vi.fn().mockResolvedValue([]),
  saveExam: vi.fn(),
  scanExamScores: vi.fn(),
  uploadExamImage: vi.fn(),
}))

afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe('ExamFormPage student scope', () => {
  it('defaults a new record to the globally selected student', () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/exams/new']}>
          <ExamFormPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(screen.getByRole('combobox', { name: /成绩属于/ })).toHaveValue('user-2')
  })

  it('parses pasted WeChat score text into comprehensive subjects and metadata', async () => {
    const user = userEvent.setup()
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/exams/new']}>
          <ExamFormPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await user.click(screen.getByRole('button', { name: '粘贴成绩文本拆入' }))
    const box = screen.getByPlaceholderText(/高二下期中联考/)
    await user.type(box, '高二期末考 2026-07-10\n语文 125 数学 141 级排 19/1400')
    await user.click(screen.getByRole('button', { name: '确认填入表单' }))

    expect(screen.getByPlaceholderText('例如：高二上学期期中考试')).toHaveValue('高二期末考')
    expect(screen.getByLabelText('语文得分')).toHaveValue('125')
    expect(screen.getByLabelText('数学得分')).toHaveValue('141')
    expect(screen.getByPlaceholderText('例如 38')).toHaveValue('19')
  })
})
