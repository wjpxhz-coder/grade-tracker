import { useEffect, useState } from 'react'

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[]
  readonly userChoice: Promise<{
    outcome: 'accepted' | 'dismissed'
    platform: string
  }>
  prompt(): Promise<void>
}

interface PwaInstallState {
  deferredPrompt: BeforeInstallPromptEvent | null
  isInstalled: boolean
  isIos: boolean
}

let initialized = false
let state: PwaInstallState = {
  deferredPrompt: null,
  isInstalled: false,
  isIos: false,
}
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

function checkStandalone(): boolean {
  if (typeof window === 'undefined') return false
  const isStandaloneMedia = window.matchMedia?.('(display-mode: standalone)').matches ?? false
  const isIosStandalone = Boolean((window.navigator as unknown as { standalone?: boolean })?.standalone)
  return isStandaloneMedia || isIosStandalone
}

function syncEnvironment() {
  if (typeof window === 'undefined') return
  const installed = checkStandalone()
  const userAgent = window.navigator.userAgent.toLowerCase()
  const ios = /iphone|ipad|ipod/.test(userAgent) && !installed
  state = { ...state, isInstalled: installed, isIos: ios }
}

export function initPwaInstallCapture(): void {
  if (typeof window === 'undefined' || initialized) return
  initialized = true
  syncEnvironment()

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault()
    state = { ...state, deferredPrompt: e as BeforeInstallPromptEvent }
    emit()
  })

  window.addEventListener('appinstalled', () => {
    state = { ...state, deferredPrompt: null, isInstalled: true }
    emit()
  })
}

export function usePwaInstall() {
  const [, setVersion] = useState(0)

  useEffect(() => {
    initPwaInstallCapture()
    syncEnvironment()
    const listener = () => setVersion((v) => v + 1)
    listeners.add(listener)
    listener()
    return () => {
      listeners.delete(listener)
    }
  }, [])

  async function promptInstall(): Promise<boolean> {
    const promptEvent = state.deferredPrompt
    if (!promptEvent) return false
    try {
      await promptEvent.prompt()
      const choiceResult = await promptEvent.userChoice
      if (choiceResult.outcome === 'accepted') {
        state = { ...state, deferredPrompt: null }
        emit()
        return true
      }
      return false
    } catch {
      return false
    }
  }

  return {
    isInstallable: Boolean(state.deferredPrompt),
    isInstalled: state.isInstalled,
    isIos: state.isIos,
    promptInstall,
  }
}
