export type GrowthLetterPeriodKey =
  | "recent_30d"
  | "recent_90d"
  | "recent_180d"
  | "all";

export const PERIOD_LABELS: Record<GrowthLetterPeriodKey, string> = {
  recent_30d: "近 30 天",
  recent_90d: "近 90 天",
  recent_180d: "近半年",
  all: "全部记录",
};

const PERIOD_DAYS: Record<Exclude<GrowthLetterPeriodKey, "all">, number> = {
  recent_30d: 30,
  recent_90d: 90,
  recent_180d: 180,
};

export interface ExamDigestInput {
  id: string;
  title: string;
  exam_date: string;
  kind: string;
  primary_subject: string | null;
  total_score: number | null;
  total_full_score: number | null;
  rank_value: number | null;
  participant_count: number | null;
  visibility: "shared" | "private";
  version: number;
  created_at: string;
}

export interface SubjectScoreDigestInput {
  exam_id: string;
  subject: string;
  score: number | null;
  full_score: number | null;
  rank_value: number | null;
}

export interface NoteDigestInput {
  exam_id: string;
  content: string;
  updated_at: string;
}

export interface InsightDigestInput {
  exam_id: string;
  attachment_id: string;
  title: string;
  summary: string;
  updated_at: string;
  details: {
    mistakes?: Array<{
      location?: string;
      observation?: string;
      likely_cause?: string;
      suggestion?: string;
    }>;
    study_signals?: string[];
  } | null;
}

export interface GrowthLetterContent {
  title: string;
  salutation: string;
  opening: string;
  highlights: string[];
  growth_patterns: string[];
  gentle_reminders: string[];
  next_steps: string[];
  closing: string;
  postscript: string;
}

export function isPeriodKey(value: unknown): value is GrowthLetterPeriodKey {
  return (
    value === "recent_30d" ||
    value === "recent_90d" ||
    value === "recent_180d" ||
    value === "all"
  );
}

export function periodCutoffDate(
  periodKey: GrowthLetterPeriodKey,
  now = new Date(),
): string | null {
  if (periodKey === "all") return null;
  const days = PERIOD_DAYS[periodKey];
  const cutoff = new Date(now.getTime() - days * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(cutoff);
}

export function filterExamsForLetter(
  exams: readonly ExamDigestInput[],
  periodKey: GrowthLetterPeriodKey,
  includePrivate: boolean,
  now = new Date(),
  maxExams = 20,
): ExamDigestInput[] {
  const cutoff = periodCutoffDate(periodKey, now);
  return exams
    .filter((exam) => includePrivate || exam.visibility === "shared")
    .filter((exam) => !cutoff || exam.exam_date >= cutoff)
    .slice()
    .sort((a, b) => {
      const dateCmp = b.exam_date.localeCompare(a.exam_date);
      if (dateCmp !== 0) return dateCmp;
      return b.created_at.localeCompare(a.created_at);
    })
    .slice(0, maxExams);
}

export function deriveLetterVisibility(
  exams: readonly Pick<ExamDigestInput, "visibility">[],
): "shared" | "private" {
  return exams.some((exam) => exam.visibility === "private")
    ? "private"
    : "shared";
}

function truncateText(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length <= maxLen ? clean : `${clean.slice(0, maxLen - 1)}…`;
}

export function buildLetterDigestPayload(options: {
  studentName: string;
  periodKey: GrowthLetterPeriodKey;
  exams: readonly ExamDigestInput[];
  subjectScores: readonly SubjectScoreDigestInput[];
  notes: readonly NoteDigestInput[];
  insights: readonly InsightDigestInput[];
  resolvedCount: number;
  totalMistakeCount: number;
}): { fingerprintInput: string; promptPayloadJson: string } {
  const scoreMap = new Map<string, SubjectScoreDigestInput[]>();
  for (const s of options.subjectScores) {
    const arr = scoreMap.get(s.exam_id) ?? [];
    arr.push(s);
    scoreMap.set(s.exam_id, arr);
  }
  const noteMap = new Map<string, NoteDigestInput[]>();
  for (const n of options.notes) {
    const arr = noteMap.get(n.exam_id) ?? [];
    arr.push(n);
    noteMap.set(n.exam_id, arr);
  }
  const insightMap = new Map<string, InsightDigestInput[]>();
  for (const ins of options.insights) {
    const arr = insightMap.get(ins.exam_id) ?? [];
    arr.push(ins);
    insightMap.set(ins.exam_id, arr);
  }

  const fingerprintParts = options.exams.map((exam) => {
    const noteStamp = (noteMap.get(exam.id) ?? [])
      .map((n) => n.updated_at)
      .sort()
      .join(",");
    const insightStamp = (insightMap.get(exam.id) ?? [])
      .map((i) => `${i.attachment_id}:${i.updated_at}`)
      .sort()
      .join(",");
    return `${exam.id}@v${exam.version}[${noteStamp}][${insightStamp}]`;
  });
  const fingerprintInput = `${options.periodKey}|res:${options.resolvedCount}/${options.totalMistakeCount}|${fingerprintParts.join(";")}`;

  const digest = {
    student: options.studentName,
    period: PERIOD_LABELS[options.periodKey],
    exam_count: options.exams.length,
    mistake_resolution_progress: `${options.resolvedCount}/${options.totalMistakeCount}`,
    exams_chronological: options.exams
      .slice()
      .reverse()
      .map((exam) => ({
        title: truncateText(exam.title, 48),
        date: exam.exam_date,
        kind: exam.kind,
        primary_subject: exam.primary_subject,
        total: exam.total_score !== null && exam.total_full_score !== null
          ? `${exam.total_score}/${exam.total_full_score}`
          : null,
        rank: exam.rank_value !== null
          ? (exam.participant_count
            ? `${exam.rank_value}/${exam.participant_count}`
            : String(exam.rank_value))
          : null,
        subjects: (scoreMap.get(exam.id) ?? [])
          .filter((s) => s.score !== null)
          .map((s) => `${s.subject}:${s.score}${s.full_score ? `/${s.full_score}` : ""}`),
        notes: (noteMap.get(exam.id) ?? [])
          .slice(0, 3)
          .map((n) => truncateText(n.content, 160)),
        ai_summaries: (insightMap.get(exam.id) ?? [])
          .slice(0, 3)
          .map((i) => ({
            summary: truncateText(i.summary, 140),
            mistakes: (i.details?.mistakes ?? []).slice(0, 3).map((m) =>
              truncateText(`${m.location ?? ""} ${m.likely_cause ?? m.observation ?? ""}`, 80),
            ),
            signals: (i.details?.study_signals ?? []).slice(0, 2).map((sig) => truncateText(sig, 60)),
          })),
      })),
  };

  let promptPayloadJson = JSON.stringify(digest);
  while (promptPayloadJson.length > 12_500 && digest.exams_chronological.length > 1) {
    digest.exams_chronological.shift();
    promptPayloadJson = JSON.stringify(digest);
  }
  if (promptPayloadJson.length > 12_500) {
    promptPayloadJson = promptPayloadJson.slice(0, 12_500);
  }
  return { fingerprintInput, promptPayloadJson };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireText(value: unknown, maxLen: number): string {
  if (typeof value !== "string") throw new Error("invalid_provider_response");
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen) {
    throw new Error("invalid_provider_response");
  }
  return trimmed;
}

function requireTextList(
  value: unknown,
  minItems: number,
  maxItems: number,
  maxLen: number,
): string[] {
  if (!Array.isArray(value) || value.length < minItems || value.length > maxItems) {
    throw new Error("invalid_provider_response");
  }
  return value.map((item) => requireText(item, maxLen));
}

export function validateGrowthLetterContent(value: unknown): GrowthLetterContent {
  if (!isRecord(value)) throw new Error("invalid_provider_response");
  return {
    title: requireText(value.title, 160),
    salutation: requireText(value.salutation, 120),
    opening: requireText(value.opening, 1500),
    highlights: requireTextList(value.highlights, 1, 6, 360),
    growth_patterns: requireTextList(value.growth_patterns, 1, 6, 360),
    gentle_reminders: requireTextList(value.gentle_reminders, 1, 6, 360),
    next_steps: requireTextList(value.next_steps, 1, 6, 360),
    closing: requireText(value.closing, 400),
    postscript: requireText(value.postscript, 400),
  };
}
