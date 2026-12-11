import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AuditEvent, Profile } from '../types/domain'
import { AuditDrawer } from './ExamDetailPage'

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: null }),
  useOptionalAuth: () => null,
}))

afterEach(cleanup)

function DrawerHarness({ events = [] }: { events?: AuditEvent[] }) {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button ref={triggerRef} type="button" onClick={() => setOpen(true)}>查看活动</button>
      <AuditDrawer
        open={open}
        onClose={() => setOpen(false)}
        events={events}
        profileMap={new Map<string, Profile>([['u1', { id: 'u1', display_name: '小芽', login_alias: 'sprout', color_key: 'sage' }]])}
        returnFocusRef={triggerRef}
      />
    </>
  )
}

describe('ExamDetailPage activity drawer', () => {
  it('acts as a modal, traps focus, closes with Escape and restores focus', async () => {
    const user = userEvent.setup()
    render(<DrawerHarness />)
    const trigger = screen.getByRole('button', { name: '查看活动' })

    await user.click(trigger)
    const dialog = screen.getByRole('dialog', { name: '活动记录' })
    const close = screen.getByRole('button', { name: '关闭活动记录' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(close).toHaveFocus()
    expect(document.body.style.overflow).toBe('hidden')

    await user.tab()
    expect(close).toHaveFocus()
    await user.keyboard('{Escape}')

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(trigger).toHaveFocus()
    expect(document.body.style.overflow).toBe('')
  })

  it('displays field-level before and after diffs inside the audit drawer', async () => {
    const user = userEvent.setup()
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <DrawerHarness
          events={[{
            id: 'ev-1',
            space_id: 'sp-1',
            exam_id: 'ex-1',
            actor_id: 'u1',
            entity_type: 'exam',
            entity_id: 'ex-1',
            action: 'update',
            changes: { old: { total_score: 590, rank_value: 45 }, new: { total_score: 612, rank_value: 31 } },
            created_at: '2026-12-10T10:00:00Z',
          }]}
        />
      </QueryClientProvider>,
    )

    await user.click(screen.getByRole('button', { name: '查看活动' }))
    expect(screen.getByText('总分')).toBeInTheDocument()
    expect(screen.getByText('590')).toBeInTheDocument()
    expect(screen.getByText('612')).toBeInTheDocument()
    expect(screen.getByText('45')).toBeInTheDocument()
    expect(screen.getByText('31')).toBeInTheDocument()
  })
})
