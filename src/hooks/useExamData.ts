import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useOptionalAuth } from '../contexts/AuthContext'
import { listExams, listSubjectScores } from '../lib/api'
import { loadOfflineSnapshot, type OfflineSpaceSnapshot } from '../lib/offlineSnapshot'

export function useExamData(studentId?: string) {
  const auth = useOptionalAuth()
  const isOffline = auth?.isOnline === false || Boolean(auth?.isOfflineReadOnly)
  const [offlineSnapshot, setOfflineSnapshot] = useState<OfflineSpaceSnapshot | null>(null)

  useEffect(() => {
    if (!isOffline) return
    let active = true
    void loadOfflineSnapshot(auth?.profile?.id).then((snap) => {
      if (active) setOfflineSnapshot(snap)
    })
    return () => {
      active = false
    }
  }, [auth?.profile?.id, isOffline])

  const examsQuery = useQuery({
    queryKey: ['exams', studentId ?? 'all', 'active'],
    queryFn: () => listExams({ studentId }),
    enabled: !isOffline,
  })
  const examIds = examsQuery.data?.map((exam) => exam.id) ?? []
  const subjectScoresQuery = useQuery({
    queryKey: ['subject-scores', ...examIds],
    queryFn: () => listSubjectScores(examIds),
    enabled: !isOffline && examsQuery.isSuccess,
  })

  if (isOffline && offlineSnapshot) {
    const filteredExams = offlineSnapshot.exams
      .filter((exam) => !exam.deleted_at && (!studentId || exam.student_id === studentId))
      .sort((a, b) => b.exam_date.localeCompare(a.exam_date) || b.created_at.localeCompare(a.created_at))
    const idSet = new Set(filteredExams.map((exam) => exam.id))
    const filteredScores = offlineSnapshot.subjectScores.filter((score) => idSet.has(score.exam_id))
    return {
      exams: filteredExams,
      subjectScores: filteredScores,
      isLoading: false,
      error: null,
      refetch: async () => {
        await examsQuery.refetch()
        await subjectScoresQuery.refetch()
      },
    }
  }

  return {
    exams: examsQuery.data ?? [],
    subjectScores: subjectScoresQuery.data ?? [],
    isLoading: examsQuery.isLoading || subjectScoresQuery.isLoading,
    error: examsQuery.error ?? subjectScoresQuery.error,
    refetch: async () => {
      await examsQuery.refetch()
      await subjectScoresQuery.refetch()
    },
  }
}
