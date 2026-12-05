import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react'
import { ConfirmDialog } from '../components/ConfirmDialog'

export interface NavigationGuardPrompt {
  title?: string
  description?: string
  confirmLabel?: string
  cancelLabel?: string
}

export type NavigationGuardCheck = () => NavigationGuardPrompt | false

interface NavigationGuardContextValue {
  registerGuard: (id: string, check: NavigationGuardCheck) => () => void
  attemptNavigate: (proceed: () => void) => void
}

const DEFAULT_VALUE: NavigationGuardContextValue = {
  registerGuard: () => () => undefined,
  attemptNavigate: (proceed) => proceed(),
}

const NavigationGuardContext = createContext<NavigationGuardContextValue>(DEFAULT_VALUE)

interface PendingConfirm {
  prompt: NavigationGuardPrompt
  proceed: () => void
}

export function NavigationGuardProvider({ children }: { children: ReactNode }) {
  const guardsRef = useRef<Map<string, NavigationGuardCheck>>(new Map())
  const [pending, setPending] = useState<PendingConfirm | null>(null)

  const registerGuard = useCallback((id: string, check: NavigationGuardCheck) => {
    guardsRef.current.set(id, check)
    return () => {
      if (guardsRef.current.get(id) === check) {
        guardsRef.current.delete(id)
      }
    }
  }, [])

  const attemptNavigate = useCallback((proceed: () => void) => {
    for (const check of guardsRef.current.values()) {
      const prompt = check()
      if (prompt) {
        setPending({ prompt, proceed })
        return
      }
    }
    proceed()
  }, [])

  return (
    <NavigationGuardContext.Provider value={{ registerGuard, attemptNavigate }}>
      {children}
      <ConfirmDialog
        open={Boolean(pending)}
        title={pending?.prompt.title ?? '放弃未保存的修改？'}
        description={pending?.prompt.description ?? '当前有尚未保存的内容（已暂存为本地草稿，但不包含待上传图片）。确认离开吗？'}
        confirmLabel={pending?.prompt.confirmLabel ?? '离开此页'}
        cancelLabel={pending?.prompt.cancelLabel ?? '继续填写'}
        tone="danger"
        onCancel={() => setPending(null)}
        onConfirm={() => {
          const next = pending?.proceed
          setPending(null)
          next?.()
        }}
      />
    </NavigationGuardContext.Provider>
  )
}

export function useNavigationGuard() {
  return useContext(NavigationGuardContext)
}
