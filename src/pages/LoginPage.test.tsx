import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetTurnstileLoaderForTests, type TurnstileRenderOptions } from '../lib/turnstile'
import { LoginPage } from './LoginPage'

const mocks = vi.hoisted(() => ({
  signIn: vi.fn(),
  showToast: vi.fn(),
}))

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: null, configured: true }),
}))

vi.mock('../contexts/ToastContext', () => ({
  useToast: () => ({ showToast: mocks.showToast }),
}))

vi.mock('../lib/api', () => ({
  listLoginProfiles: vi.fn().mockResolvedValue([
    {
      id: '11111111-1111-1111-1111-111111111111',
      display_name: 'wjpxhz',
      login_alias: 'wjpxhz',
      login_email: 'wjpxhz@gmail.com',
      color_key: 'sage',
    },
    {
      id: '22222222-2222-2222-2222-222222222222',
      display_name: 'cutesnake521',
      login_alias: 'cutesnake521',
      login_email: 'cutesnake521@gmail.com',
      color_key: 'peach',
    },
  ]),
  signIn: mocks.signIn,
}))

describe('LoginPage', () => {
  beforeEach(() => {
    mocks.signIn.mockReset().mockResolvedValue(undefined)
    mocks.showToast.mockReset()
    vi.unstubAllEnvs()
    resetTurnstileLoaderForTests()
    delete window.turnstile
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllEnvs()
    resetTurnstileLoaderForTests()
    delete window.turnstile
  })

  it('submits an existing password without imposing the account-creation length policy', async () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', '')
    const user = userEvent.setup()
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <LoginPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await user.click(await screen.findByRole('radio', { name: /wjpxhz/i }))
    await user.type(screen.getByPlaceholderText('输入你的口令'), '1234567')
    await user.click(screen.getByRole('button', { name: '进入我们的手账' }))

    expect(mocks.signIn).toHaveBeenCalledWith('wjpxhz@gmail.com', '1234567')
    expect(mocks.showToast).toHaveBeenCalledWith('欢迎回来，wjpxhz', 'success')
  })

  it('gates login on Turnstile verification, passes captchaToken, and resets the widget after submit', async () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', '1x00000000000000000000AA')
    const captured: { options: TurnstileRenderOptions | null } = { options: null }
    const renderMock = vi.fn((_container: HTMLElement, options: TurnstileRenderOptions) => {
      captured.options = options
      return 'login-widget-id'
    })
    const resetMock = vi.fn()
    const removeMock = vi.fn()
    window.turnstile = { render: renderMock, reset: resetMock, remove: removeMock }

    const user = userEvent.setup()
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <LoginPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await user.click(await screen.findByRole('radio', { name: /wjpxhz/i }))
    await user.type(screen.getByPlaceholderText('输入你的口令'), 'my-secret-pass')

    const submitButton = screen.getByRole('button', { name: '进入我们的手账' })
    expect(submitButton).toBeDisabled()

    await waitFor(() => {
      expect(renderMock).toHaveBeenCalledTimes(1)
    })
    expect(captured.options?.action).toBe('login')

    act(() => {
      captured.options?.callback?.('turnstile-login-token-1')
    })

    expect(submitButton).toBeEnabled()
    await user.click(submitButton)

    expect(mocks.signIn).toHaveBeenCalledWith(
      'wjpxhz@gmail.com',
      'my-secret-pass',
      'turnstile-login-token-1',
    )
    expect(resetMock).toHaveBeenCalledWith('login-widget-id')
    expect(submitButton).toBeDisabled()
  })

  it('resets the single-use Turnstile widget even when login fails', async () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', '1x00000000000000000000AA')
    mocks.signIn.mockRejectedValueOnce(new Error('登录失败，请检查口令'))
    const captured: { options: TurnstileRenderOptions | null } = { options: null }
    const resetMock = vi.fn()
    window.turnstile = {
      render: vi.fn((_container: HTMLElement, options: TurnstileRenderOptions) => {
        captured.options = options
        return 'login-widget-fail'
      }),
      reset: resetMock,
      remove: vi.fn(),
    }

    const user = userEvent.setup()
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <LoginPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await user.click(await screen.findByRole('radio', { name: /wjpxhz/i }))
    await user.type(screen.getByPlaceholderText('输入你的口令'), 'wrong-pass')
    await waitFor(() => {
      expect(captured.options).not.toBeNull()
    })

    act(() => {
      captured.options?.callback?.('turnstile-single-use-token')
    })

    await user.click(screen.getByRole('button', { name: '进入我们的手账' }))

    await waitFor(() => {
      expect(mocks.showToast).toHaveBeenCalledWith('登录失败，请检查口令', 'error')
    })
    expect(resetMock).toHaveBeenCalledWith('login-widget-fail')
    expect(screen.getByRole('button', { name: '进入我们的手账' })).toBeDisabled()
  })
})
