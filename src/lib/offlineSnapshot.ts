import type {
  Exam,
  ExamCountdown,
  ExamNote,
  ExamStamp,
  ExamWithRelations,
  Profile,
  SpaceGoal,
  SpaceMember,
  SpaceSettings,
  SubjectScore,
} from '../types/domain'

export interface OfflineSpaceSnapshot {
  schemaVersion: 1
  userId: string
  savedAt: string
  profile: Profile
  membership: SpaceMember
  spaceSettings: SpaceSettings | null
  profiles: Profile[]
  exams: Exam[]
  subjectScores: SubjectScore[]
  notes: ExamNote[]
  stamps: ExamStamp[]
  goals: SpaceGoal[]
  countdowns: ExamCountdown[]
}

export interface OfflineSnapshotMeta {
  userId: string
  savedAt: string
  examCount: number
  noteCount: number
}

const DB_NAME = 'our-growth-journal-offline-v1'
const DB_VERSION = 1
const STORE_SNAPSHOTS = 'snapshots'
const STORE_META = 'meta'
const META_LAST_USER_KEY = 'last_user_id'

interface MetaRecord {
  key: string
  userId: string
}

const memorySnapshots = new Map<string, OfflineSpaceSnapshot>()
let memoryLastUserId: string | null = null

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && typeof indexedDB.open === 'function'
}

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE_SNAPSHOTS)) {
        db.createObjectStore(STORE_SNAPSHOTS, { keyPath: 'userId' })
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('无法打开离线存储'))
  })
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('离线存储读写失败'))
  })
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('离线事务失败'))
    tx.onabort = () => reject(tx.error ?? new Error('离线事务已中止'))
  })
}

function isValidSnapshot(value: unknown): value is OfflineSpaceSnapshot {
  if (!value || typeof value !== 'object') return false
  const record = value as Partial<OfflineSpaceSnapshot>
  return (
    record.schemaVersion === 1 &&
    typeof record.userId === 'string' &&
    record.userId.length > 0 &&
    typeof record.savedAt === 'string' &&
    Boolean(record.profile && typeof record.profile.id === 'string') &&
    Boolean(record.membership && typeof record.membership.space_id === 'string') &&
    Array.isArray(record.profiles) &&
    Array.isArray(record.exams) &&
    Array.isArray(record.subjectScores)
  )
}

export async function saveOfflineSnapshot(snapshot: OfflineSpaceSnapshot): Promise<void> {
  if (!isValidSnapshot(snapshot)) return
  memorySnapshots.set(snapshot.userId, snapshot)
  memoryLastUserId = snapshot.userId

  if (!hasIndexedDb()) return

  let db: IDBDatabase | null = null
  try {
    db = await openOfflineDb()
    const tx = db.transaction([STORE_SNAPSHOTS, STORE_META], 'readwrite')
    tx.objectStore(STORE_SNAPSHOTS).put(snapshot)
    tx.objectStore(STORE_META).put({ key: META_LAST_USER_KEY, userId: snapshot.userId } satisfies MetaRecord)
    await transactionDone(tx)
  } catch {
    // Keep memory fallback when IndexedDB is unavailable or quota-limited.
  } finally {
    db?.close()
  }
}

export async function loadOfflineSnapshot(userId?: string): Promise<OfflineSpaceSnapshot | null> {
  if (!hasIndexedDb()) {
    const targetId = userId ?? memoryLastUserId
    if (!targetId) return null
    const hit = memorySnapshots.get(targetId) ?? null
    return hit && (!userId || hit.userId === userId) ? hit : null
  }

  let db: IDBDatabase | null = null
  try {
    db = await openOfflineDb()
    const tx = db.transaction([STORE_SNAPSHOTS, STORE_META], 'readonly')
    let targetUserId = userId
    if (!targetUserId) {
      const meta = (await requestToPromise(tx.objectStore(STORE_META).get(META_LAST_USER_KEY))) as MetaRecord | undefined
      targetUserId = meta?.userId
    }
    if (!targetUserId) return null
    const raw = await requestToPromise(tx.objectStore(STORE_SNAPSHOTS).get(targetUserId))
    if (!isValidSnapshot(raw)) return null
    if (userId && raw.userId !== userId) return null
    return raw
  } catch {
    const targetId = userId ?? memoryLastUserId
    if (!targetId) return null
    const hit = memorySnapshots.get(targetId) ?? null
    return hit && (!userId || hit.userId === userId) ? hit : null
  } finally {
    db?.close()
  }
}

export async function getOfflineSnapshotMeta(userId?: string): Promise<OfflineSnapshotMeta | null> {
  const snapshot = await loadOfflineSnapshot(userId)
  if (!snapshot) return null
  return {
    userId: snapshot.userId,
    savedAt: snapshot.savedAt,
    examCount: snapshot.exams.filter((exam) => !exam.deleted_at).length,
    noteCount: snapshot.notes.filter((note) => !note.deleted_at).length,
  }
}

export async function clearOfflineSnapshots(): Promise<void> {
  memorySnapshots.clear()
  memoryLastUserId = null

  if (!hasIndexedDb()) return

  let db: IDBDatabase | null = null
  try {
    db = await openOfflineDb()
    const tx = db.transaction([STORE_SNAPSHOTS, STORE_META], 'readwrite')
    tx.objectStore(STORE_SNAPSHOTS).clear()
    tx.objectStore(STORE_META).clear()
    await transactionDone(tx)
  } catch {
    // Ignore cleanup errors on restricted origins.
  } finally {
    db?.close()
  }
}

export function buildOfflineExamDetails(
  snapshot: OfflineSpaceSnapshot,
  examId: string,
): ExamWithRelations | null {
  const exam = snapshot.exams.find((item) => item.id === examId && !item.deleted_at)
  if (!exam) return null
  return {
    ...exam,
    subject_scores: snapshot.subjectScores
      .filter((score) => score.exam_id === examId)
      .sort((a, b) => a.subject.localeCompare(b.subject)),
    exam_notes: snapshot.notes
      .filter((note) => note.exam_id === examId && !note.deleted_at)
      .sort((a, b) => a.created_at.localeCompare(b.created_at)),
    attachments: [],
    audit_events: [],
    stamps: snapshot.stamps
      .filter((stamp) => stamp.exam_id === examId)
      .sort((a, b) => a.created_at.localeCompare(b.created_at)),
  }
}
