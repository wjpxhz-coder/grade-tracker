import type { MouseEvent } from 'react'
import { Link, useNavigate, type LinkProps } from 'react-router-dom'
import { useNavigationGuard } from '../contexts/NavigationGuardContext'

export function GuardedLink({ onClick, target, replace, state, to, ...rest }: LinkProps) {
  const navigate = useNavigate()
  const { attemptNavigate } = useNavigationGuard()

  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event)
    if (event.defaultPrevented) return
    // Respect modifier keys, middle clicks, and external/blank targets.
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.altKey ||
      event.ctrlKey ||
      event.shiftKey ||
      (target && target !== '_self')
    ) {
      return
    }
    event.preventDefault()
    attemptNavigate(() => {
      void navigate(to, { replace, state })
    })
  }

  return <Link to={to} target={target} replace={replace} state={state} onClick={handleClick} {...rest} />
}
