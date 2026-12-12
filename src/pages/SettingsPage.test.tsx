import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuth } from '../contexts/AuthContext'
import * as api from '../lib/api'
import { resetTurnstileLoaderForTests, type TurnstileRenderOptions } from '../lib/turnstile'
import { SettingsPage } from './SettingsPage'

const showToastMock = vi.fn()

vi.mock('../contexts/AuthContext', () => ({
  useAuth: vi.fn(),
}))

vi.mock('../contexts/ToastContext', () => ({
  useToast: () => ({ showToast: showToastMock }),
}))

vi.mock('../contexts/ThemeContext', () => ({
  useTheme: () => ({ preference: 'light', resolvedTheme: 'light', setPreference: vi.fn() }),
  useOptionalTheme: () => ({ preference: 'light', resolvedTheme: 'light', setPreference: vi.fn() }),
}))

vi.mock('../hooks/usePwaInstall', () => ({
  usePwaInstall: () => ({ isInstallable: false, isInstalled: false, isIos: false, promptInstall: vi.fn() }),
}))

vi.mock('../components/ProfileAvatar', () => ({
  ProfileAvatar: () => <span data-testid="avatar" />,
}))

const profile = { id: 'u1', display_name: '小芽', login_alias: 'sprout', color_key: 'sage' }

describe('SettingsPage', () => {
  beforeEach(() => {
    showToastMock.mockReset()
    vi.mocked(useAuth).mockReturnValue({
      session: null,
      user: { id: 'u1', email: 'sprout@example.com' } as never,
      profile,
      membership: { space_id: 'space-1', user_id: 'u1' },
      spaceSettings: {
        id: 'space-1',
        name: '我们的成绩手账',
        default_participant_count: 1400,
        default_subject_full_scores: { chinese: 150, math: 150, english: 150, biology: 100, chemistry: 100, physics: 100 },
      },
      profiles: [profile],
      loading: false,
      configured: true,
      refreshIdentity: vi.fn().mockResolvedValue(undefined),
      isOnline: true,
      offlineSnapshotAt: '2026-12-11T10:00:00Z',
      offlineSnapshotExamCount: 12,
      syncOfflineSnapshotNow: vi.fn().mockResolvedValue(true),
    })
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    resetTurnstileLoaderForTests()
    delete window.turnstile
  })

  it('saves default participant count, syncs offline snapshot, updates password, and opens import wizard', async () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', '')
    vi.spyOn(api, 'getStorageUsage').mockResolvedValue({ used_bytes: 1024, file_count: 2 })
    const defaultsSpy = vi.spyOn(api, 'updateSpaceExamDefaults').mockResolvedValue({
      id: 'space-1',
      name: '我们的成绩手账',
      default_participant_count: 980,
      default_subject_full_scores: { chinese: 150, math: 150, english: 150, biology: 100, chemistry: 100, physics: 100 },
    })
    const passwordSpy = vi.spyOn(api, 'updateMyPassword').mockResolvedValue()

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <SettingsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(screen.getByText(/已缓存 12 场考试成绩与心得/)).toBeInTheDocument()

    // Save participant count default
    const participantInput = screen.getByLabelText(/默认参考人数/)
    fireEvent.change(participantInput, { target: { value: '980' } })
    fireEvent.click(screen.getByRole('button', { name: '保存默认配置' }))
    await waitFor(() => {
      expect(defaultsSpy).toHaveBeenCalledWith('space-1', 980, expect.objectContaining({ math: 150 }))
    })

    // Self-service password change
    fireEvent.change(screen.getByLabelText('当前口令'), { target: { value: 'old-pass-123' } })
    fireEvent.change(screen.getByLabelText('新口令'), { target: { value: 'NewStrongPass99!' } })
    fireEvent.change(screen.getByLabelText('确认新口令'), { target: { value: 'NewStrongPass99!' } })
    fireEvent.click(screen.getByRole('button', { name: '更新登录口令' }))
    await waitFor(() => {
      expect(passwordSpy).toHaveBeenCalledWith('sprout@example.com', 'old-pass-123', 'NewStrongPass99!')
    })

    // Open import wizard modal on CSV tab
    fireEvent.click(screen.getByRole('button', { name: 'CSV 批量导入' }))
    expect(screen.getByRole('dialog', { name: '数据导入与备份恢复' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '下载标准 CSV 模板' })).toBeInTheDocument()
  })

  it('requires Turnstile verification for password change when configured and resets after submit', async () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', '1x00000000000000000000AA')
    const captured: { options: TurnstileRenderOptions | null } = { options: null }
    const resetMock = vi.fn()
    window.turnstile = {
      render: vi.fn((_container: HTMLElement, options: TurnstileRenderOptions) => {
        captured.options = options
        return 'settings-pw-widget'
      }),
      reset: resetMock,
      remove: vi.fn(),
    }

    vi.spyOn(api, 'getStorageUsage').mockResolvedValue({ used_bytes: 1024, file_count: 2 })
    const passwordSpy = vi.spyOn(api, 'updateMyPassword').mockResolvedValue()

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <SettingsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    fireEvent.change(screen.getByLabelText('当前口令'), { target: { value: 'old-pass-123' } })
    fireEvent.change(screen.getByLabelText('新口令'), { target: { value: 'NewStrongPass99!' } })
    fireEvent.change(screen.getByLabelText('确认新口令'), { target: { value: 'NewStrongPass99!' } })

    const submitButton = screen.getByRole('button', { name: '更新登录口令' })
    expect(submitButton).toBeDisabled()

    await waitFor(() => {
      expect(captured.options).not.toBeNull()
    })
    expect(captured.options?.action).toBe('change-password')

    act(() => {
      captured.options?.callback?.('settings-turnstile-token')
    })

    expect(submitButton).toBeEnabled()
    fireEvent.click(submitButton)

    await waitFor(() => {
      expect(passwordSpy).toHaveBeenCalledWith(
        'sprout@example.com',
        'old-pass-123',
        'NewStrongPass99!',
        'settings-turnstile-token',
      )
    })
    expect(resetMock).toHaveBeenCalledWith('settings-pw-widget')
  })
})
