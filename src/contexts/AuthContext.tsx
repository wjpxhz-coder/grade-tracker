import type { Session, User } from '@supabase/supabase-js'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  getMembership,
  getProfile,
  getSpaceSettings,
  invalidateAvatarCache,
  listProfiles,
  loadOfflineSyncPayload,
  prefetchProfileAvatar,
} from '../lib/api'
import {
  clearOfflineSnapshots,
  getOfflineSnapshotMeta,
  loadOfflineSnapshot,
  saveOfflineSnapshot,
  type OfflineSpaceSnapshot,
} from '../lib/offlineSnapshot'
import { isSupabaseConfigured, supabase } from '../lib/supabase'
import type { Profile, SpaceMember, SpaceSettings } from '../types/domain'

interface AuthContextValue {
  session: Session | null
  user: User | null
  profile: Profile | null
  membership: SpaceMember | null
  spaceSettings?: SpaceSettings | null
  profiles: Profile[]
  loading: boolean
  configured: boolean
  refreshIdentity: () => Promise<void>
  isOnline?: boolean
  isOfflineReadOnly?: boolean
  offlineSnapshotAt?: string | null
  offlineSnapshotExamCount?: number
  syncOfflineSnapshotNow?: () => Promise<boolean>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [session, setSession] = useState<Session | null>(null)
  const [sessionLoading, setSessionLoading] = useState(isSupabaseConfigured)
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  )
  const [offlineFallback, setOfflineFallback] = useState<OfflineSpaceSnapshot | null>(null)
  const [offlineResolved, setOfflineResolved] = useState(false)
  const [offlineMeta, setOfflineMeta] = useState<{ savedAt: string | null; examCount: number }>({
    savedAt: null,
    examCount: 0,
  })
  const syncedUserRef = useRef<string | null>(null)
  const prevOnlineRef = useRef<boolean>(isOnline)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const handleOnline = () => setIsOnline(true)
    const handleOffline = () => setIsOnline(false)
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])

  useEffect(() => {
    if (isOnline && !prevOnlineRef.current) {
      setOfflineFallback(null)
      setOfflineResolved(false)
      void queryClient.invalidateQueries()
    }
    prevOnlineRef.current = isOnline
  }, [isOnline, queryClient])

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setSessionLoading(false)
      return
    }
    let active = true
    void supabase.auth.getSession().then(({ data }) => {
      if (active) {
        setSession(data.session)
        setSessionLoading(false)
      }
    }).catch(() => {
      if (active) setSessionLoading(false)
    })
    const { data } = supabase.auth.onAuthStateChange((event, nextSession) => {
      setSession(nextSession)
      setSessionLoading(false)
      if (!nextSession && (event === 'SIGNED_OUT' || navigator.onLine !== false)) {
        invalidateAvatarCache()
        void clearOfflineSnapshots()
        setOfflineFallback(null)
        setOfflineMeta({ savedAt: null, examCount: 0 })
        syncedUserRef.current = null
        queryClient.clear()
      }
    })
    return () => {
      active = false
      data.subscription.unsubscribe()
    }
  }, [queryClient])

  const user = session?.user ?? null
  const profileQuery = useQuery({
    queryKey: ['profile', user?.id],
    queryFn: () => getProfile(user!),
    enabled: Boolean(user),
  })
  const membershipQuery = useQuery({
    queryKey: ['membership', user?.id],
    queryFn: () => getMembership(user!.id),
    enabled: Boolean(user),
  })
  const profilesQuery = useQuery({
    queryKey: ['profiles', membershipQuery.data?.space_id],
    queryFn: listProfiles,
    enabled: Boolean(membershipQuery.data),
  })
  const spaceSettingsQuery = useQuery({
    queryKey: ['space-settings', membershipQuery.data?.space_id],
    queryFn: () => getSpaceSettings(membershipQuery.data!.space_id),
    enabled: Boolean(membershipQuery.data?.space_id),
    retry: 1,
  })

  useEffect(() => {
    if (profileQuery.data?.avatar_path) {
      void prefetchProfileAvatar(profileQuery.data.avatar_path)
    }
  }, [profileQuery.data?.avatar_path])

  useEffect(() => {
    const list = profilesQuery.data ?? []
    for (const p of list) {
      if (p.avatar_path) {
        void prefetchProfileAvatar(p.avatar_path)
      }
    }
  }, [profilesQuery.data])

  useEffect(() => {
    if (isOnline || !isSupabaseConfigured || sessionLoading) {
      if (isOnline) setOfflineResolved(false)
      return
    }
    let active = true
    void loadOfflineSnapshot(user?.id).then((snapshot) => {
      if (!active) return
      setOfflineFallback(snapshot)
      if (snapshot) {
        setOfflineMeta({
          savedAt: snapshot.savedAt,
          examCount: snapshot.exams.filter((e) => !e.deleted_at).length,
        })
      }
      setOfflineResolved(true)
    })
    return () => {
      active = false
    }
  }, [isOnline, sessionLoading, user?.id])

  useEffect(() => {
    if (!user?.id) return
    let active = true
    void getOfflineSnapshotMeta(user.id).then((meta) => {
      if (active && meta) {
        setOfflineMeta({ savedAt: meta.savedAt, examCount: meta.examCount })
      }
    })
    return () => {
      active = false
    }
  }, [user?.id])

  const syncOfflineSnapshotNow = useCallback(async (): Promise<boolean> => {
    const activeProfile = profileQuery.data
    const activeMembership = membershipQuery.data
    const activeProfiles = profilesQuery.data
    if (!isOnline || !activeProfile || !activeMembership || !activeProfiles?.length) return false

    const payload = await loadOfflineSyncPayload(activeMembership.space_id)
    const savedAt = new Date().toISOString()
    await saveOfflineSnapshot({
      schemaVersion: 1,
      userId: activeProfile.id,
      savedAt,
      profile: activeProfile,
      membership: activeMembership,
      spaceSettings: spaceSettingsQuery.data ?? null,
      profiles: activeProfiles,
      exams: payload.exams,
      subjectScores: payload.subjectScores,
      notes: payload.notes,
      stamps: payload.stamps,
      goals: payload.goals,
      countdowns: payload.countdowns,
    })
    setOfflineMeta({ savedAt, examCount: payload.exams.length })
    return true
  }, [isOnline, membershipQuery.data, profileQuery.data, profilesQuery.data, spaceSettingsQuery.data])

  useEffect(() => {
    if (!isOnline || !user || !profileQuery.data || !membershipQuery.data || !profilesQuery.data?.length) return
    if (syncedUserRef.current === user.id) return
    const timer = window.setTimeout(() => {
      syncedUserRef.current = user.id
      void syncOfflineSnapshotNow().catch(() => {
        syncedUserRef.current = null
      })
    }, 1500)
    return () => window.clearTimeout(timer)
  }, [isOnline, membershipQuery.data, profileQuery.data, profilesQuery.data, syncOfflineSnapshotNow, user])

  const resolvedProfile = profileQuery.data ?? (!isOnline ? offlineFallback?.profile ?? null : null)
  const resolvedMembership = membershipQuery.data ?? (!isOnline ? offlineFallback?.membership ?? null : null)
  const resolvedProfiles = profilesQuery.data?.length
    ? profilesQuery.data
    : !isOnline && offlineFallback?.profiles.length
      ? offlineFallback.profiles
      : []
  const resolvedSpaceSettings = spaceSettingsQuery.data ?? (!isOnline ? offlineFallback?.spaceSettings ?? null : null)
  const isOfflineReadOnly = Boolean(!isOnline && resolvedProfile && resolvedMembership)

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user,
      profile: resolvedProfile,
      membership: resolvedMembership,
      spaceSettings: resolvedSpaceSettings,
      profiles: resolvedProfiles,
      loading:
        isOfflineReadOnly
          ? false
          : !isOnline && !offlineResolved
            ? true
            : sessionLoading ||
              Boolean(user && (profileQuery.isLoading || membershipQuery.isLoading || profilesQuery.isLoading)),
      configured: isSupabaseConfigured,
      isOnline,
      isOfflineReadOnly,
      offlineSnapshotAt: offlineMeta.savedAt,
      offlineSnapshotExamCount: offlineMeta.examCount,
      syncOfflineSnapshotNow,
      refreshIdentity: async () => {
        await Promise.all([
          profileQuery.refetch(),
          membershipQuery.refetch(),
          profilesQuery.refetch(),
          ...(membershipQuery.data?.space_id ? [spaceSettingsQuery.refetch()] : []),
        ])
      },
    }),
    [
      session,
      user,
      resolvedProfile,
      resolvedMembership,
      resolvedSpaceSettings,
      resolvedProfiles,
      isOfflineReadOnly,
      isOnline,
      offlineResolved,
      sessionLoading,
      profileQuery.isLoading,
      profileQuery.refetch,
      membershipQuery.data?.space_id,
      membershipQuery.isLoading,
      membershipQuery.refetch,
      spaceSettingsQuery.refetch,
      profilesQuery.isLoading,
      profilesQuery.refetch,
      offlineMeta.savedAt,
      offlineMeta.examCount,
      syncOfflineSnapshotNow,
    ],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used inside AuthProvider')
  return context
}

export function useOptionalAuth(): AuthContextValue | null {
  return useContext(AuthContext)
}
