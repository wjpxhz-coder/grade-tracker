import { CheckCircle2, CircleAlert, Info, X } from 'lucide-react'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

type ToastTone = 'success' | 'error' | 'info'

interface ToastItem {
  id: string
  message: string
  tone: ToastTone
  duration: number
}

interface ToastContextValue {
  showToast: (message: string, tone?: ToastTone) => void
}

const ToastContext = createContext<ToastContextValue | null>(null)
const MAX_VISIBLE_TOASTS = 4

function ToastRow({ item, onRemove }: { item: ToastItem; onRemove: (id: string) => void }) {
  const timerRef = useRef<number | null>(null)
  const pausedRef = useRef(false)
  const remainingRef = useRef(item.duration)
  const startedAtRef = useRef(Date.now())

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const startTimer = useCallback(() => {
    clearTimer()
    if (pausedRef.current || remainingRef.current <= 0) return
    startedAtRef.current = Date.now()
    timerRef.current = window.setTimeout(() => onRemove(item.id), remainingRef.current)
  }, [clearTimer, item.id, onRemove])

  useEffect(() => {
    startTimer()
    return clearTimer
  }, [clearTimer, startTimer])

  const pause = () => {
    if (pausedRef.current) return
    pausedRef.current = true
    remainingRef.current = Math.max(800, remainingRef.current - (Date.now() - startedAtRef.current))
    clearTimer()
  }

  const resume = () => {
    if (!pausedRef.current) return
    pausedRef.current = false
    startTimer()
  }

  const Icon = item.tone === 'success' ? CheckCircle2 : item.tone === 'error' ? CircleAlert : Info
  return (
    <div
      className={`toast toast--${item.tone}`}
      role={item.tone === 'error' ? 'alert' : 'status'}
      aria-live={item.tone === 'error' ? 'assertive' : 'polite'}
      onMouseEnter={pause}
      onMouseLeave={resume}
      onFocus={pause}
      onBlur={resume}
    >
      <Icon size={18} aria-hidden="true" />
      <span>{item.message}</span>
      <button type="button" onClick={() => onRemove(item.id)} aria-label="关闭通知">
        <X size={16} />
      </button>
    </div>
  )
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])
  const remove = useCallback((id: string) => {
    setItems((current) => current.filter((item) => item.id !== id))
  }, [])
  const showToast = useCallback((message: string, tone: ToastTone = 'info') => {
    const id = crypto.randomUUID()
    const duration = tone === 'error' ? 6500 : 4200
    setItems((current) => [...current.slice(-(MAX_VISIBLE_TOASTS - 1)), { id, message, tone, duration }])
  }, [])
  const value = useMemo(() => ({ showToast }), [showToast])

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toast-region" aria-label="通知">
        {items.map((item) => (
          <ToastRow key={item.id} item={item} onRemove={remove} />
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext)
  if (!context) throw new Error('useToast must be used inside ToastProvider')
  return context
}

export function useOptionalToast(): ToastContextValue {
  const context = useContext(ToastContext)
  return useMemo(() => context ?? { showToast: () => {} }, [context])
}
