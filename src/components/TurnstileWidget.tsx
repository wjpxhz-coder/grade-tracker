import { AlertCircle, LoaderCircle, RefreshCw, ShieldCheck } from 'lucide-react'
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { useOptionalTheme } from '../contexts/ThemeContext'
import {
  getTurnstileSiteKey,
  loadTurnstileScript,
  type TurnstileTheme,
  type TurnstileWidgetId,
} from '../lib/turnstile'

export interface TurnstileWidgetHandle {
  reset: () => void
}

export interface TurnstileWidgetProps {
  action: string
  onTokenChange: (token: string) => void
  offline?: boolean
  className?: string
  siteKey?: string
}

type WidgetStatus = 'loading' | 'ready' | 'verified' | 'expired' | 'error' | 'offline'

function resolveWidgetTheme(contextTheme: TurnstileTheme | undefined): TurnstileTheme {
  if (contextTheme === 'light' || contextTheme === 'dark') return contextTheme
  if (typeof document !== 'undefined') {
    const domTheme = document.documentElement.dataset.theme
    if (domTheme === 'light' || domTheme === 'dark') return domTheme
  }
  return 'auto'
}

export const TurnstileWidget = forwardRef<TurnstileWidgetHandle, TurnstileWidgetProps>(
  function TurnstileWidget({ action, onTokenChange, offline = false, className, siteKey }, ref) {
    const resolvedSiteKey = (siteKey ?? getTurnstileSiteKey()).trim()
    const themeContext = useOptionalTheme()
    const widgetTheme = resolveWidgetTheme(themeContext?.resolvedTheme)

    const containerRef = useRef<HTMLDivElement | null>(null)
    const widgetIdRef = useRef<TurnstileWidgetId | null>(null)
    const onTokenChangeRef = useRef(onTokenChange)
    onTokenChangeRef.current = onTokenChange

    const [status, setStatus] = useState<WidgetStatus>(offline ? 'offline' : 'loading')
    const [errorMessage, setErrorMessage] = useState('')
    const [reloadNonce, setReloadNonce] = useState(0)

    const notifyToken = useCallback((token: string) => {
      onTokenChangeRef.current(token)
    }, [])

    const resetWidget = useCallback(() => {
      notifyToken('')
      if (offline) {
        setStatus('offline')
        setErrorMessage('')
        return
      }
      const api = typeof window !== 'undefined' ? window.turnstile : undefined
      if (widgetIdRef.current && api && typeof api.reset === 'function') {
        try {
          setErrorMessage('')
          setStatus('ready')
          api.reset(widgetIdRef.current)
          return
        } catch {
          // Fall back to full remount if the widget handle is stale.
        }
      }
      setErrorMessage('')
      setStatus('loading')
      setReloadNonce((value) => value + 1)
    }, [notifyToken, offline])

    useImperativeHandle(ref, () => ({ reset: resetWidget }), [resetWidget])

    useEffect(() => {
      if (!resolvedSiteKey) return

      notifyToken('')
      if (offline) {
        setStatus('offline')
        setErrorMessage('')
        return
      }

      let active = true
      setStatus('loading')
      setErrorMessage('')

      void loadTurnstileScript()
        .then((api) => {
          if (!active || !containerRef.current) return
          containerRef.current.innerHTML = ''
          setStatus('ready')
          const renderedId = api.render(containerRef.current, {
            sitekey: resolvedSiteKey,
            action,
            theme: widgetTheme,
            size: 'flexible',
            language: 'zh-CN',
            'refresh-expired': 'auto',
            'refresh-timeout': 'auto',
            callback: (token: string) => {
              if (!active) return
              setErrorMessage('')
              setStatus('verified')
              notifyToken(token)
            },
            'expired-callback': () => {
              if (!active) return
              notifyToken('')
              setStatus('expired')
            },
            'timeout-callback': () => {
              if (!active) return
              notifyToken('')
              setStatus('error')
              setErrorMessage('安全验证已超时，请点击重新验证。')
            },
            'error-callback': () => {
              if (!active) return
              notifyToken('')
              setStatus('error')
              setErrorMessage('安全验证未能完成，请重试或检查浏览器隐私拦截设置。')
            },
          })
          if (typeof renderedId !== 'string' || !renderedId) {
            widgetIdRef.current = null
            notifyToken('')
            setStatus('error')
            setErrorMessage('安全验证初始化失败，请点击重试。')
            return
          }
          widgetIdRef.current = renderedId
        })
        .catch((error) => {
          if (!active) return
          notifyToken('')
          setStatus('error')
          setErrorMessage(
            error instanceof Error ? error.message : '安全验证加载失败，请点击重试。',
          )
        })

      return () => {
        active = false
        const currentId = widgetIdRef.current
        widgetIdRef.current = null
        if (currentId && typeof window !== 'undefined' && window.turnstile?.remove) {
          try {
            window.turnstile.remove(currentId)
          } catch {
            // Ignore cleanup errors if Turnstile already tore down the DOM node.
          }
        }
      }
    }, [action, notifyToken, offline, reloadNonce, resolvedSiteKey, widgetTheme])

    if (!resolvedSiteKey) return null

    const effectiveStatus: WidgetStatus = offline ? 'offline' : status

    return (
      <div
        className={['turnstile-field', className].filter(Boolean).join(' ')}
        data-turnstile-status={effectiveStatus}
      >
        <div className="turnstile-field__header">
          <span className="turnstile-field__label">
            <ShieldCheck size={14} aria-hidden="true" />
            安全验证
          </span>
          {offline ? (
            <span className="turnstile-field__state turnstile-field__state--warn">离线不可用</span>
          ) : status === 'verified' ? (
            <span className="turnstile-field__state turnstile-field__state--ok">已通过</span>
          ) : status === 'expired' ? (
            <span className="turnstile-field__state turnstile-field__state--warn">已过期，正在刷新…</span>
          ) : null}
        </div>

        {offline ? (
          <div className="turnstile-field__fallback" role="status">
            <AlertCircle size={16} aria-hidden="true" />
            <span>当前处于离线状态，联网后将自动加载安全验证。</span>
          </div>
        ) : (
          <>
            <div className="turnstile-field__stage">
              {status === 'loading' ? (
                <div className="turnstile-field__loading" role="status">
                  <LoaderCircle className="spin" size={16} aria-hidden="true" />
                  <span>正在加载安全验证…</span>
                </div>
              ) : null}
              <div
                ref={containerRef}
                className="turnstile-field__widget"
                data-testid={`turnstile-widget-${action}`}
              />
            </div>

            {status === 'error' ? (
              <div className="turnstile-field__error" role="alert">
                <span>{errorMessage || '安全验证未能完成，请重试。'}</span>
                <button
                  type="button"
                  className="turnstile-field__retry"
                  onClick={resetWidget}
                >
                  <RefreshCw size={13} aria-hidden="true" />
                  重新验证
                </button>
              </div>
            ) : null}
          </>
        )}
      </div>
    )
  },
)
