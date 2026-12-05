import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../contexts/AuthContext'
import { createProfileAvatarUrl, getCachedAvatarUrl } from '../lib/api'
import type { Profile } from '../types/domain'

interface ProfileAvatarProps {
  profile: Pick<Profile, 'display_name' | 'color_key' | 'avatar_path'> | null | undefined
  size?: 'small' | 'large'
  previewUrl?: string | null
}

export function ProfileAvatar({ profile, size, previewUrl }: ProfileAvatarProps) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const path = profile?.avatar_path ?? null
  const [retried, setRetried] = useState(false)
  const lastPathRef = useRef<string | null>(path)

  useEffect(() => {
    if (lastPathRef.current !== path) {
      lastPathRef.current = path
      setRetried(false)
    }
  }, [path])

  const avatarQuery = useQuery({
    queryKey: ['profile-avatar', path],
    queryFn: () => createProfileAvatarUrl(path!),
    initialData: () => (path ? getCachedAvatarUrl(path) : undefined),
    initialDataUpdatedAt: () => (path && getCachedAvatarUrl(path) ? Date.now() : undefined),
    enabled: Boolean(user && path),
    staleTime: 45 * 60 * 1000,
  })
  const className = `avatar avatar--${profile?.color_key ?? 'sage'}${size ? ` avatar--${size}` : ''}`
  const initial = profile?.display_name?.trim().slice(0, 1) ?? '我'
  const imageUrl = previewUrl ?? avatarQuery.data

  function handleImageError() {
    if (!path || previewUrl || retried) return
    setRetried(true)
    void createProfileAvatarUrl(path, true)
      .then((freshUrl) => {
        queryClient.setQueryData(['profile-avatar', path], freshUrl)
      })
      .catch(() => undefined)
  }

  return (
    <span className={className} aria-hidden="true">
      {imageUrl ? (
        <img
          src={imageUrl}
          alt=""
          decoding="async"
          fetchPriority={size === 'large' ? 'high' : 'auto'}
          onError={handleImageError}
        />
      ) : (
        initial
      )}
    </span>
  )
}
