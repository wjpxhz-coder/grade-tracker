export const SUBJECT_CODES = [
  "chinese",
  "math",
  "english",
  "biology",
  "chemistry",
  "physics",
] as const;

export type SubjectCode = (typeof SUBJECT_CODES)[number];
export type ExamKind = "comprehensive" | "single_subject";

export interface ScannedSubjectScore {
  subject: SubjectCode;
  score: number | null;
  full_score: number | null;
  rank_value: number | null;
  participant_count: number | null;
  confidence: number;
}

export interface ScannedExamScores {
  title: string | null;
  exam_date: string | null;
  kind: ExamKind | null;
  primary_subject: SubjectCode | null;
  total_score: number | null;
  total_full_score: number | null;
  rank_value: number | null;
  participant_count: number | null;
  subjects: ScannedSubjectScore[];
  field_confidences: {
    title: number;
    exam_date: number;
    total_score: number;
    rank_value: number;
  };
  overall_confidence: number;
  notes: string[];
  uncertainties: string[];
}

export const MAX_IMAGE_DATA_URL_BYTES = 1_500_000;
const DATA_URL_RE = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/i;
const SUBJECT_SET = new Set<string>(SUBJECT_CODES);

export function validateDataUrlImage(dataUrl: unknown): {
  mimeType: string;
  byteLength: number;
  normalized: string;
} | null {
  if (typeof dataUrl !== "string") return null;
  const trimmed = dataUrl.trim();
  const match = trimmed.match(DATA_URL_RE);
  if (!match) return null;
  const base64 = match[2];
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  const byteLength = Math.floor((base64.length * 3) / 4) - padding;
  if (byteLength <= 0 || byteLength > MAX_IMAGE_DATA_URL_BYTES) return null;
  return { mimeType: match[1].toLowerCase(), byteLength, normalized: trimmed };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clampConfidence(value: unknown, fallback = 0): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(1, Math.max(0, Math.round(num * 1000) / 1000));
}

function optionalString(value: unknown, maxLen: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLen);
}

function optionalValidDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  const [y, m, d] = trimmed.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() + 1 !== m ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return trimmed;
}

function optionalNonNegativeNumber(value: unknown, maxVal = 2000): number | null {
  if (value === null || value === undefined || value === "") return null;
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num) || num < 0 || num > maxVal) return null;
  return Math.round(num * 100) / 100;
}

function optionalPositiveNumber(value: unknown, maxVal = 2000): number | null {
  const num = optionalNonNegativeNumber(value, maxVal);
  return num !== null && num > 0 ? num : null;
}

function optionalPositiveInt(value: unknown, maxVal = 500_000): number | null {
  if (value === null || value === undefined || value === "") return null;
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(num) || num < 1 || num > maxVal) return null;
  return num;
}

function readStringList(value: unknown, maxItems = 10, maxLen = 160): string[] {
  if (!Array.isArray(value)) return [];
  const items: string[] = [];
  for (const entry of value) {
    if (typeof entry === "string" && entry.trim()) {
      items.push(entry.trim().slice(0, maxLen));
      if (items.length >= maxItems) break;
    }
  }
  return items;
}

export function sanitizeScannedExamScores(raw: unknown): ScannedExamScores {
  if (!isRecord(raw)) {
    throw new Error("invalid_provider_response");
  }

  const uncertainties = readStringList(raw.uncertainties, 12, 160);
  const notes = readStringList(raw.notes, 10, 160);

  const title = optionalString(raw.title, 120);
  const rawDate = raw.exam_date;
  let examDate = optionalValidDate(rawDate);
  if (typeof rawDate === "string" && rawDate.trim() && !examDate) {
    uncertainties.push("识别到的考试日期格式无效，已忽略并需手动确认。");
  }

  const kind: ExamKind | null =
    raw.kind === "comprehensive" || raw.kind === "single_subject"
      ? raw.kind
      : null;

  const primarySubject: SubjectCode | null =
    typeof raw.primary_subject === "string" && SUBJECT_SET.has(raw.primary_subject)
      ? (raw.primary_subject as SubjectCode)
      : null;

  let totalScore = optionalNonNegativeNumber(raw.total_score, 2000);
  const totalFullScore = optionalPositiveNumber(raw.total_full_score, 2000);
  if (totalScore !== null && totalFullScore !== null && totalScore > totalFullScore) {
    totalScore = null;
    uncertainties.push("识别到的总分大于总满分，已置空，请以试卷原图为准。");
  }

  let rankValue = optionalPositiveInt(raw.rank_value);
  const participantCount = optionalPositiveInt(raw.participant_count);
  if (rankValue !== null && participantCount !== null && rankValue > participantCount) {
    rankValue = null;
    uncertainties.push("识别到的年级排名大于参考人数，已置空，请手动核对。");
  }

  const subjects: ScannedSubjectScore[] = [];
  const seenSubjects = new Set<SubjectCode>();
  if (Array.isArray(raw.subjects)) {
    for (const item of raw.subjects) {
      if (!isRecord(item) || typeof item.subject !== "string" || !SUBJECT_SET.has(item.subject)) {
        continue;
      }
      const subject = item.subject as SubjectCode;
      if (seenSubjects.has(subject)) continue;
      seenSubjects.add(subject);

      let score = optionalNonNegativeNumber(item.score, 500);
      const fullScore = optionalPositiveNumber(item.full_score, 500);
      if (score !== null && fullScore !== null && score > fullScore) {
        score = null;
        uncertainties.push(`${subject} 识别得分高于满分，已置空待核对。`);
      }

      let subRank = optionalPositiveInt(item.rank_value);
      const subParticipants = optionalPositiveInt(item.participant_count);
      if (subRank !== null && subParticipants !== null && subRank > subParticipants) {
        subRank = null;
        uncertainties.push(`${subject} 单科排名高于参考人数，已置空待核对。`);
      }

      if (score !== null || fullScore !== null || subRank !== null || subParticipants !== null) {
        subjects.push({
          subject,
          score,
          full_score: fullScore,
          rank_value: subRank,
          participant_count: subParticipants,
          confidence: clampConfidence(item.confidence, score !== null ? 0.75 : 0.4),
        });
      }
    }
  }

  const rawFieldConf = isRecord(raw.field_confidences) ? raw.field_confidences : {};
  return {
    title,
    exam_date: examDate,
    kind,
    primary_subject: kind === "single_subject" ? primarySubject : null,
    total_score: totalScore,
    total_full_score: totalFullScore,
    rank_value: rankValue,
    participant_count: participantCount,
    subjects,
    field_confidences: {
      title: clampConfidence(rawFieldConf.title, title ? 0.7 : 0),
      exam_date: clampConfidence(rawFieldConf.exam_date, examDate ? 0.7 : 0),
      total_score: clampConfidence(rawFieldConf.total_score, totalScore !== null ? 0.75 : 0),
      rank_value: clampConfidence(rawFieldConf.rank_value, rankValue !== null ? 0.7 : 0),
    },
    overall_confidence: clampConfidence(raw.overall_confidence, 0.7),
    notes,
    uncertainties: [...new Set(uncertainties)].slice(0, 12),
  };
}
