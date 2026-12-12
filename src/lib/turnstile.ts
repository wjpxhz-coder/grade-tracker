export type TurnstileWidgetId = string
export type TurnstileTheme = 'light' | 'dark' | 'auto'
export type TurnstileSize = 'normal' | 'compact' | 'flexible'

export interface TurnstileRenderOptions {
  sitekey: string
  action?: string
  theme?: TurnstileTheme
  size?: TurnstileSize
  language?: string
  'refresh-expired'?: 'auto' | 'manual' | 'never'
  'refresh-timeout'?: 'auto' | 'manual' | 'never'
  callback?: (token: string) => void
  'expired-callback'?: () => void
  'timeout-callback'?: () => void
  'error-callback'?: (errorCode?: string) => void
}

export interface TurnstileApi {
  render: (container: HTMLElement, options: TurnstileRenderOptions) => TurnstileWidgetId | undefined
  reset: (widgetId?: TurnstileWidgetId) => void
  remove: (widgetId?: TurnstileWidgetId) => void
}

declare global {
  interface Window {
    turnstile?: TurnstileApi
  }
}

export const TURNSTILE_SCRIPT_SRC =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

const SCRIPT_LOAD_TIMEOUT_MS = 15_000
const PLACEHOLDER_TOKENS = ['REPLACE_ME', 'YOUR_SITEKEY', 'YOUR_TURNSTILE']

let scriptLoadPromise: Promise<TurnstileApi> | null = null

export function getTurnstileSiteKey(): string {
  const raw = import.meta.env.VITE_TURNSTILE_SITE_KEY?.trim() ?? ''
  if (!raw) return ''
  if (PLACEHOLDER_TOKENS.some((placeholder) => raw.includes(placeholder))) return ''
  return raw
}

export function isTurnstileConfigured(): boolean {
  return Boolean(getTurnstileSiteKey())
}

function getReadyTurnstileApi(): TurnstileApi | null {
  if (typeof window === 'undefined') return null
  const api = window.turnstile
  if (api && typeof api.render === 'function' && typeof api.reset === 'function') {
    return api
  }
  return null
}

export function resetTurnstileLoaderForTests(): void {
  scriptLoadPromise = null
}

export function loadTurnstileScript(): Promise<TurnstileApi> {
  const ready = getReadyTurnstileApi()
  if (ready) return Promise.resolve(ready)

  if (typeof document === 'undefined') {
    return Promise.reject(new Error('安全验证仅支持在浏览器中加载。'))
  }

  if (scriptLoadPromise) return scriptLoadPromise

  scriptLoadPromise = new Promise<TurnstileApi>((resolve, reject) => {
    let settled = false
    let pollTimer: number | null = null
    let timeoutTimer: number | null = null

    const existing = document.querySelector<HTMLScriptElement>(
      'script[data-cf-turnstile-script="true"], script[src*="challenges.cloudflare.com/turnstile/v0/api.js"]',
    )
    const createdScript = !existing
    const script = existing ?? document.createElement('script')

    const cleanup = () => {
      if (pollTimer !== null) window.clearInterval(pollTimer)
      if (timeoutTimer !== null) window.clearTimeout(timeoutTimer)
      script.removeEventListener('load', handleLoad)
      script.removeEventListener('error', handleError)
    }

    const failLoad = (message: string) => {
      if (settled) return
      settled = true
      cleanup()
      scriptLoadPromise = null
      if (createdScript && script.parentNode) {
        script.parentNode.removeChild(script)
      }
      reject(new Error(message))
    }

    const succeedLoad = (api: TurnstileApi) => {
      if (settled) return
      settled = true
      cleanup()
      resolve(api)
    }

    const checkReady = () => {
      const api = getReadyTurnstileApi()
      if (api) succeedLoad(api)
    }

    const handleLoad = () => {
      checkReady()
      if (!settled && pollTimer === null) {
        pollTimer = window.setInterval(checkReady, 50)
      }
    }

    const handleError = () => {
      failLoad('无法加载 Cloudflare 安全验证脚本，请检查网络或浏览器拦截设置。')
    }

    timeoutTimer = window.setTimeout(() => {
      failLoad('安全验证加载超时，请点击重试。')
    }, SCRIPT_LOAD_TIMEOUT_MS)

    script.addEventListener('load', handleLoad)
    script.addEventListener('error', handleError)

    if (createdScript) {
      script.src = TURNSTILE_SCRIPT_SRC
      script.async = true
      script.defer = true
      script.dataset.cfTurnstileScript = 'true'
      document.head.appendChild(script)
    } else {
      // Existing script tag may have already finished loading before listener attachment.
      checkReady()
      if (!settled) {
        pollTimer = window.setInterval(checkReady, 50)
      }
    }
  })

  return scriptLoadPromise
}
