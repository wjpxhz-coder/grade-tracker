import { beforeEach, describe, expect, it, vi } from 'vitest'

const supabaseMocks = vi.hoisted(() => ({
  signInWithPassword: vi.fn(),
  updateUser: vi.fn(),
}))

vi.mock('./supabase', () => ({
  ATTACHMENT_BUCKET: 'exam-attachments',
  PROFILE_AVATAR_BUCKET: 'profile-avatars',
  supabase: {
    auth: {
      signInWithPassword: supabaseMocks.signInWithPassword,
      updateUser: supabaseMocks.updateUser,
    },
  },
}))

import { signIn, updateMyPassword } from './api'

describe('auth Turnstile integration in api', () => {
  beforeEach(() => {
    supabaseMocks.signInWithPassword.mockReset().mockResolvedValue({ data: {}, error: null })
    supabaseMocks.updateUser.mockReset().mockResolvedValue({ data: {}, error: null })
  })

  it('passes captchaToken in options when signing in with Turnstile', async () => {
    await signIn('user@example.com', 'pass1234', '  token-abc  ')
    expect(supabaseMocks.signInWithPassword).toHaveBeenCalledWith({
      email: 'user@example.com',
      password: 'pass1234',
      options: { captchaToken: 'token-abc' },
    })
  })

  it('omits options when no captchaToken is provided', async () => {
    await signIn('user@example.com', 'pass1234')
    expect(supabaseMocks.signInWithPassword).toHaveBeenCalledWith({
      email: 'user@example.com',
      password: 'pass1234',
    })
  })

  it('surfaces a dedicated Turnstile error message when Supabase rejects captcha on signIn', async () => {
    supabaseMocks.signInWithPassword.mockResolvedValueOnce({
      data: null,
      error: { code: 'captcha_failed', message: 'captcha verification process failed' },
    })
    await expect(signIn('user@example.com', 'pass1234', 'expired-token')).rejects.toThrow(
      '安全验证未通过或已过期',
    )
  })

  it('passes captchaToken during password verification and distinguishes captcha errors from wrong password', async () => {
    await updateMyPassword('user@example.com', 'old-pass-1', 'new-pass-2', 'pw-token-1')
    expect(supabaseMocks.signInWithPassword).toHaveBeenCalledWith({
      email: 'user@example.com',
      password: 'old-pass-1',
      options: { captchaToken: 'pw-token-1' },
    })
    expect(supabaseMocks.updateUser).toHaveBeenCalledWith({ password: 'new-pass-2' })

    supabaseMocks.signInWithPassword.mockResolvedValueOnce({
      data: null,
      error: { code: 'captcha_failed', message: 'captcha protection: request disallowed' },
    })
    await expect(
      updateMyPassword('user@example.com', 'old-pass-1', 'new-pass-2', 'bad-token'),
    ).rejects.toThrow('安全验证未通过或已过期')
  })
})
