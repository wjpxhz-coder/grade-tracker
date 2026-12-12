import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  resetTurnstileLoaderForTests,
  type TurnstileRenderOptions,
} from '../lib/turnstile'
import { TurnstileWidget, type TurnstileWidgetHandle } from './TurnstileWidget'

describe('TurnstileWidget', () => {
  const renderMock = vi.fn()
  const resetMock = vi.fn()
  const removeMock = vi.fn()
  let lastOptions: TurnstileRenderOptions | null = null

  beforeEach(() => {
    lastOptions = null
    renderMock.mockReset().mockImplementation((_container: HTMLElement, options: TurnstileRenderOptions) => {
      lastOptions = options
      return 'widget-1'
    })
    resetMock.mockReset()
    removeMock.mockReset()
    resetTurnstileLoaderForTests()
    window.turnstile = {
      render: renderMock,
      reset: resetMock,
      remove: removeMock,
    }
    document.documentElement.dataset.theme = 'light'
  })

  afterEach(() => {
    cleanup()
    delete window.turnstile
    resetTurnstileLoaderForTests()
    vi.unstubAllEnvs()
  })

  it('renders nothing when site key is not configured', () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', '')
    const onTokenChange = vi.fn()
    const { container } = render(<TurnstileWidget action="login" onTokenChange={onTokenChange} />)
    expect(container.firstChild).toBeNull()
    expect(renderMock).not.toHaveBeenCalled()
  })

  it('renders explicitly, emits token on callback, resets via ref, and cleans up on unmount', async () => {
    const onTokenChange = vi.fn()
    const ref = createRef<TurnstileWidgetHandle>()

    const { unmount } = render(
      <TurnstileWidget
        ref={ref}
        action="login"
        siteKey="1x00000000000000000000AA"
        onTokenChange={onTokenChange}
      />,
    )

    await waitFor(() => {
      expect(renderMock).toHaveBeenCalledTimes(1)
    })

    expect(lastOptions).toMatchObject({
      sitekey: '1x00000000000000000000AA',
      action: 'login',
      theme: 'light',
      size: 'flexible',
      language: 'zh-CN',
      'refresh-expired': 'auto',
    })

    act(() => {
      lastOptions?.callback?.('valid-turnstile-token')
    })

    expect(onTokenChange).toHaveBeenLastCalledWith('valid-turnstile-token')
    expect(screen.getByText('已通过')).toBeInTheDocument()

    act(() => {
      ref.current?.reset()
    })

    expect(resetMock).toHaveBeenCalledWith('widget-1')
    expect(onTokenChange).toHaveBeenLastCalledWith('')

    unmount()
    expect(removeMock).toHaveBeenCalledWith('widget-1')
  })

  it('handles error callback and lets the user manually retry verification', async () => {
    const user = userEvent.setup()
    const onTokenChange = vi.fn()

    render(
      <TurnstileWidget
        action="login"
        siteKey="1x00000000000000000000AA"
        onTokenChange={onTokenChange}
      />,
    )

    await waitFor(() => {
      expect(renderMock).toHaveBeenCalledTimes(1)
    })

    act(() => {
      lastOptions?.['error-callback']?.('600010')
    })

    expect(screen.getByRole('alert')).toHaveTextContent('安全验证未能完成')
    expect(onTokenChange).toHaveBeenLastCalledWith('')

    await user.click(screen.getByRole('button', { name: '重新验证' }))
    expect(resetMock).toHaveBeenCalledWith('widget-1')
  })

  it('shows offline notice without mounting Turnstile when offline and recovers when back online', async () => {
    const onTokenChange = vi.fn()
    const { rerender } = render(
      <TurnstileWidget
        action="login"
        siteKey="1x00000000000000000000AA"
        offline={false}
        onTokenChange={onTokenChange}
      />,
    )

    await waitFor(() => {
      expect(renderMock).toHaveBeenCalledTimes(1)
    })

    rerender(
      <TurnstileWidget
        action="login"
        siteKey="1x00000000000000000000AA"
        offline
        onTokenChange={onTokenChange}
      />,
    )

    expect(screen.getByText(/当前处于离线状态/)).toBeInTheDocument()
    expect(removeMock).toHaveBeenCalledWith('widget-1')

    rerender(
      <TurnstileWidget
        action="login"
        siteKey="1x00000000000000000000AA"
        offline={false}
        onTokenChange={onTokenChange}
      />,
    )

    await waitFor(() => {
      expect(renderMock).toHaveBeenCalledTimes(2)
    })
    expect(screen.queryByText(/正在加载安全验证/)).not.toBeInTheDocument()
  })

  it('surfaces an error and avoids resetting/removing undefined when render returns undefined', async () => {
    renderMock.mockReturnValueOnce(undefined)
    const onTokenChange = vi.fn()
    const ref = createRef<TurnstileWidgetHandle>()

    const { unmount } = render(
      <TurnstileWidget
        ref={ref}
        action="login"
        siteKey="1x00000000000000000000AA"
        onTokenChange={onTokenChange}
      />,
    )

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('安全验证初始化失败')
    })

    act(() => {
      ref.current?.reset()
    })
    expect(resetMock).not.toHaveBeenCalled()

    await waitFor(() => {
      expect(renderMock).toHaveBeenCalledTimes(2)
    })

    unmount()
    expect(removeMock).toHaveBeenCalledWith('widget-1')
  })
})
