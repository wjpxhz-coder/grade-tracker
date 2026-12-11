import { SUBJECT_LABELS } from "./constants";
import { SUBJECT_CODES, type ExamKind, type RankScope, type SubjectCode } from "./score";
import type { Exam, ExamInput, Profile, SpaceSettings, SubjectScore, Visibility } from "../types/domain";

export type CsvCell = string | number | boolean | Date | null | undefined;

export interface CsvOptions {
  delimiter?: string;
  lineEnding?: "\n" | "\r\n";
  includeBom?: boolean;
  /** Prefixes dangerous string cells with an apostrophe for spreadsheet apps. */
  protectFormulas?: boolean;
}

export interface CsvColumn<T> {
  header: string;
  value: (row: T) => CsvCell;
}

const FORMULA_PREFIX = /^[\t\r\n ]*[=+\-@]/;
const PROTECTED_FORMULA_CELL = /^'([\t\r\n ]*[=+\-@])/;
const VALID_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function cellToString(value: CsvCell): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

export function escapeCsvCell(
  value: CsvCell,
  options: Pick<CsvOptions, "delimiter" | "protectFormulas"> = {},
): string {
  const delimiter = options.delimiter ?? ",";
  const isText = typeof value === "string";
  let text = cellToString(value);

  if ((options.protectFormulas ?? true) && isText && FORMULA_PREFIX.test(text)) {
    text = `'${text}`;
  }

  if (
    text.includes(delimiter) ||
    text.includes('"') ||
    text.includes("\r") ||
    text.includes("\n")
  ) {
    return `"${text.replaceAll('"', '""')}"`;
  }

  return text;
}

export function rowsToCsv(
  rows: readonly (readonly CsvCell[])[],
  options: CsvOptions = {},
): string {
  const delimiter = options.delimiter ?? ",";
  if (delimiter.length !== 1) {
    throw new Error("CSV delimiter must be exactly one character.");
  }

  const lineEnding = options.lineEnding ?? "\r\n";
  const body = rows
    .map((row) =>
      row
        .map((cell) =>
          escapeCsvCell(cell, {
            delimiter,
            protectFormulas: options.protectFormulas,
          }),
        )
        .join(delimiter),
    )
    .join(lineEnding);

  return `${options.includeBom ?? true ? "\uFEFF" : ""}${body}`;
}

export function objectsToCsv<T>(
  records: readonly T[],
  columns: readonly CsvColumn<T>[],
  options: CsvOptions = {},
): string {
  const rows: CsvCell[][] = [
    columns.map((column) => column.header),
    ...records.map((record) =>
      columns.map((column) => column.value(record)),
    ),
  ];
  return rowsToCsv(rows, options);
}

/** Parses RFC 4180 CSV text, stripping UTF-8 BOM and spreadsheet formula apostrophe prefixes. */
export function parseCsv(text: string, delimiter = ","): string[][] {
  if (delimiter.length !== 1) {
    throw new Error("CSV delimiter must be exactly one character.");
  }
  const clean = text.startsWith("\uFEFF") ? text.slice(1) : text;
  if (!clean.trim()) return [];

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"' && cell === "") {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(stripFormulaPrefix(cell));
      cell = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && clean[i + 1] === "\n") i += 1;
      row.push(stripFormulaPrefix(cell));
      cell = "";
      if (row.some((item) => item.trim() !== "")) {
        rows.push(row);
      }
      row = [];
    } else {
      cell += ch;
    }
  }

  if (inQuotes) {
    throw new Error("CSV 格式错误：存在未闭合的双引号。");
  }

  row.push(stripFormulaPrefix(cell));
  if (row.some((item) => item.trim() !== "")) {
    rows.push(row);
  }

  return rows;
}

function stripFormulaPrefix(value: string): string {
  return PROTECTED_FORMULA_CELL.test(value) ? value.slice(1) : value;
}

export interface CsvImportCandidate {
  rowNumber: number;
  studentName: string;
  input: ExamInput;
}

export interface CsvImportError {
  rowNumber: number;
  title: string;
  reason: string;
}

export interface CsvExamImportPlan {
  mode: "wide" | "normalized";
  validRows: CsvImportCandidate[];
  duplicateRows: Array<CsvImportCandidate & { reason: string }>;
  errorRows: CsvImportError[];
}

export function generateExamImportCsvTemplate(sampleStudentName = "小芽"): string {
  const headers = [
    "考试名称",
    "日期",
    "所属人",
    "类型",
    "主科目",
    "总分",
    "总满分",
    "排名",
    "参考人数",
    "可见性",
    "学年",
    "学期",
    "考试类别",
    ...SUBJECT_CODES.flatMap((code) => [
      SUBJECT_LABELS[code],
      `${SUBJECT_LABELS[code]}满分`,
      `${SUBJECT_LABELS[code]}排名`,
    ]),
  ];

  const exampleRow: CsvCell[] = [
    "高三第一次阶段考（示例，可修改或删除）",
    "2026-10-18",
    sampleStudentName,
    "综合",
    "",
    612.5,
    750,
    42,
    1400,
    "共享",
    "2026-2027",
    "高三上学期",
    "月考",
    118,
    150,
    58,
    132,
    150,
    31,
    126,
    150,
    45,
    82,
    100,
    60,
    76,
    100,
    72,
    78.5,
    100,
    51,
  ];

  return rowsToCsv([headers, exampleRow]);
}

function normalizeHeader(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, "");
}

function parseOptionalNumber(raw: string | undefined): number | null | "invalid" {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num)) return "invalid";
  return num;
}

function parseOptionalInt(raw: string | undefined): number | null | "invalid" {
  const num = parseOptionalNumber(raw);
  if (num === null || num === "invalid") return num;
  if (!Number.isInteger(num)) return "invalid";
  return num;
}

function parseSubjectToken(raw: string | undefined): SubjectCode | null {
  const token = raw?.trim().toLowerCase() ?? "";
  if (!token) return null;
  for (const code of SUBJECT_CODES) {
    if (token === code || raw?.trim() === SUBJECT_LABELS[code]) return code;
  }
  return null;
}

function parseExamKindToken(raw: string | undefined): ExamKind | null {
  const token = raw?.trim().toLowerCase() ?? "";
  if (!token || token === "综合" || token === "综合考试" || token === "comprehensive") {
    return "comprehensive";
  }
  if (token === "单科" || token === "单科测验" || token === "single_subject") {
    return "single_subject";
  }
  return null;
}

function parseVisibilityToken(raw: string | undefined): Visibility | null {
  const token = raw?.trim().toLowerCase() ?? "";
  if (!token || token === "共享" || token === "shared") return "shared";
  if (token === "私密" || token === "private") return "private";
  return null;
}

function parseRankScopeToken(raw: string | undefined, kind: ExamKind): RankScope | null {
  const token = raw?.trim().toLowerCase() ?? "";
  if (!token) return kind === "single_subject" ? "subject" : "overall";
  if (token === "overall" || token === "总分" || token === "年级") return "overall";
  if (token === "subject" || token === "单科") return "subject";
  return null;
}

function resolveProfileByToken(
  token: string | undefined,
  profiles: readonly Profile[],
  fallbackProfileId: string,
): Profile | null {
  const trimmed = token?.trim();
  if (!trimmed) {
    return profiles.find((p) => p.id === fallbackProfileId) ?? profiles[0] ?? null;
  }
  return (
    profiles.find((p) => p.id === trimmed) ??
    profiles.find((p) => p.login_alias.toLowerCase() === trimmed.toLowerCase()) ??
    profiles.find((p) => p.display_name.trim() === trimmed) ??
    null
  );
}

export function buildExamFingerprint(
  studentId: string,
  examDate: string,
  title: string,
  kind: ExamKind,
): string {
  return `${studentId}::${examDate}::${title.trim().toLowerCase()}::${kind}`;
}

export function parseExamCsvImport(
  csvText: string,
  options: {
    spaceId: string;
    currentUserId: string;
    profiles: readonly Profile[];
    spaceSettings?: SpaceSettings | null;
    existingExams: readonly Exam[];
    subjectScoresCsvText?: string;
  },
): CsvExamImportPlan {
  const table = parseCsv(csvText);
  if (table.length < 2) {
    throw new Error("CSV 文件至少需要包含表头和一行成绩数据。");
  }

  const rawHeaders = table[0];
  const headerIndex = new Map<string, number>();
  rawHeaders.forEach((h, idx) => headerIndex.set(normalizeHeader(h), idx));

  const getCell = (row: readonly string[], aliases: readonly string[]): string => {
    for (const alias of aliases) {
      const idx = headerIndex.get(normalizeHeader(alias));
      if (idx !== undefined) return row[idx] ?? "";
    }
    return "";
  };

  const hasWideSubjects = SUBJECT_CODES.some((code) =>
    headerIndex.has(normalizeHeader(SUBJECT_LABELS[code])) ||
    headerIndex.has(normalizeHeader(code)),
  );
  const isNormalized = headerIndex.has(normalizeHeader("考试ID")) && !hasWideSubjects;
  const mode: CsvExamImportPlan["mode"] = isNormalized ? "normalized" : "wide";

  const subjectScoresByExamId = new Map<string, SubjectScore[]>();
  if (mode === "normalized" && options.subjectScoresCsvText?.trim()) {
    const scoreRows = parseCsv(options.subjectScoresCsvText);
    if (scoreRows.length >= 2) {
      const sHeaders = new Map<string, number>();
      scoreRows[0].forEach((h, idx) => sHeaders.set(normalizeHeader(h), idx));
      const getSCell = (r: readonly string[], aliases: readonly string[]) => {
        for (const a of aliases) {
          const i = sHeaders.get(normalizeHeader(a));
          if (i !== undefined) return r[i] ?? "";
        }
        return "";
      };
      for (const r of scoreRows.slice(1)) {
        const examId = getSCell(r, ["考试ID", "exam_id"]).trim();
        const subject = parseSubjectToken(getSCell(r, ["科目", "subject"]));
        const score = parseOptionalNumber(getSCell(r, ["得分", "score"]));
        const fullScore = parseOptionalNumber(getSCell(r, ["满分", "full_score"]));
        const rankValue = parseOptionalInt(getSCell(r, ["排名", "rank_value"]));
        const partCount = parseOptionalInt(getSCell(r, ["参考人数", "participant_count"]));
        if (!examId || !subject || score === "invalid" || fullScore === "invalid") continue;
        const list = subjectScoresByExamId.get(examId) ?? [];
        list.push({
          id: `${examId}-${subject}`,
          exam_id: examId,
          subject,
          score,
          full_score: fullScore,
          rank_value: rankValue === "invalid" ? null : rankValue,
          participant_count: partCount === "invalid" ? null : partCount,
        });
        subjectScoresByExamId.set(examId, list);
      }
    }
  }

  const existingFingerprints = new Set(
    options.existingExams
      .filter((e) => !e.deleted_at)
      .map((e) => buildExamFingerprint(e.student_id, e.exam_date, e.title, e.kind)),
  );
  const seenInCsv = new Set<string>();

  const validRows: CsvImportCandidate[] = [];
  const duplicateRows: CsvExamImportPlan["duplicateRows"] = [];
  const errorRows: CsvImportError[] = [];

  for (let i = 1; i < table.length; i += 1) {
    const row = table[i];
    const rowNumber = i + 1;
    const deletedRaw = getCell(row, ["已删除", "deleted_at"]).trim();
    if (deletedRaw) continue;

    const title = getCell(row, ["考试名称", "title", "名称"]).trim();
    const examDate = getCell(row, ["日期", "exam_date", "考试日期"]).trim();
    const studentToken = getCell(row, ["所属人ID", "student_id", "所属人", "成员"]);

    if (!title) {
      errorRows.push({ rowNumber, title: "（未填写）", reason: "缺少考试名称" });
      continue;
    }
    if (!VALID_DATE_RE.test(examDate)) {
      errorRows.push({ rowNumber, title, reason: "日期格式需为 YYYY-MM-DD" });
      continue;
    }

    const owner = resolveProfileByToken(studentToken, options.profiles, options.currentUserId);
    if (!owner) {
      errorRows.push({ rowNumber, title, reason: `未找到所属人「${studentToken}」` });
      continue;
    }

    const kind = parseExamKindToken(getCell(row, ["类型", "kind"]));
    if (!kind) {
      errorRows.push({ rowNumber, title, reason: "类型需为 综合 或 单科" });
      continue;
    }

    const primarySubject = parseSubjectToken(getCell(row, ["主科目", "primary_subject"]));
    if (kind === "single_subject" && !primarySubject) {
      errorRows.push({ rowNumber, title, reason: "单科测验必须填写有效的主科目" });
      continue;
    }

    const visibility = parseVisibilityToken(getCell(row, ["可见性", "visibility"]));
    if (!visibility) {
      errorRows.push({ rowNumber, title, reason: "可见性需为 共享 或 私密" });
      continue;
    }
    if (visibility === "private" && owner.id !== options.currentUserId) {
      errorRows.push({ rowNumber, title, reason: "权限边界限制：无法代伴侣导入「私密」考试" });
      continue;
    }

    const totalScore = parseOptionalNumber(getCell(row, ["总分", "total_score", "得分"]));
    const totalFullScore = parseOptionalNumber(getCell(row, ["总满分", "满分", "total_full_score"]));
    const rankValue = parseOptionalInt(getCell(row, ["排名", "rank_value"]));
    const participantCount = parseOptionalInt(getCell(row, ["参考人数", "participant_count"]));

    if (
      totalScore === "invalid" ||
      totalFullScore === "invalid" ||
      rankValue === "invalid" ||
      participantCount === "invalid"
    ) {
      errorRows.push({ rowNumber, title, reason: "总分、满分、排名或参考人数包含非数字字符" });
      continue;
    }

    if (totalScore !== null && totalScore < 0) {
      errorRows.push({ rowNumber, title, reason: "总分不能为负数" });
      continue;
    }
    if (totalFullScore !== null && totalFullScore <= 0) {
      errorRows.push({ rowNumber, title, reason: "满分必须大于 0" });
      continue;
    }
    if (totalScore !== null && totalFullScore !== null && totalScore > totalFullScore) {
      errorRows.push({ rowNumber, title, reason: "总分不能高于总满分" });
      continue;
    }
    if (rankValue !== null && rankValue < 1) {
      errorRows.push({ rowNumber, title, reason: "排名必须大于或等于 1" });
      continue;
    }
    if (participantCount !== null && participantCount < 1) {
      errorRows.push({ rowNumber, title, reason: "参考人数必须大于或等于 1" });
      continue;
    }
    if (rankValue !== null && participantCount !== null && rankValue > participantCount) {
      errorRows.push({ rowNumber, title, reason: "排名不能大于参考人数" });
      continue;
    }

    const rankScope = rankValue !== null
      ? parseRankScopeToken(getCell(row, ["排名范围", "rank_scope"]), kind)
      : null;
    if (rankValue !== null && !rankScope) {
      errorRows.push({ rowNumber, title, reason: "存在排名时必须指定有效排名范围（overall/subject）" });
      continue;
    }

    const subjectScores: ExamInput["subject_scores"] = [];
    let subjectError: string | null = null;

    if (mode === "wide") {
      const targets = kind === "single_subject" && primarySubject ? [primarySubject] : SUBJECT_CODES;
      for (const code of targets) {
        const label = SUBJECT_LABELS[code];
        const rawScore = getCell(row, [label, code]);
        const rawFull = getCell(row, [`${label}满分`, `${code}_full_score`]);
        const rawRank = getCell(row, [`${label}排名`, `${code}_rank`]);
        const score = parseOptionalNumber(rawScore);
        const fullScore = parseOptionalNumber(rawFull);
        const subRank = parseOptionalInt(rawRank);

        if (score === "invalid" || fullScore === "invalid" || subRank === "invalid") {
          subjectError = `${label} 成绩/满分/排名格式无效`;
          break;
        }
        if (score === null && subRank === null && !rawFull.trim()) continue;
        const resolvedFull =
          fullScore ??
          options.spaceSettings?.default_subject_full_scores?.[code] ??
          null;
        if (score !== null && score < 0) {
          subjectError = `${label} 得分不能为负数`;
          break;
        }
        if (resolvedFull !== null && resolvedFull <= 0) {
          subjectError = `${label} 满分必须大于 0`;
          break;
        }
        if (score !== null && resolvedFull !== null && score > resolvedFull) {
          subjectError = `${label} 得分不能超过满分`;
          break;
        }
        subjectScores.push({
          subject: code,
          score,
          full_score: resolvedFull,
          rank_value: subRank,
          participant_count: participantCount,
        });
      }
    } else {
      const legacyId = getCell(row, ["考试ID", "exam_id"]).trim();
      const matched = (subjectScoresByExamId.get(legacyId) ?? []).filter(
        (s) => kind !== "single_subject" || s.subject === primarySubject,
      );
      for (const item of matched) {
        subjectScores.push({
          subject: item.subject,
          score: item.score,
          full_score: item.full_score,
          rank_value: item.rank_value,
          participant_count: item.participant_count,
        });
      }
    }

    if (subjectError) {
      errorRows.push({ rowNumber, title, reason: subjectError });
      continue;
    }

    const defaultFullSum = kind === "comprehensive"
      ? SUBJECT_CODES.reduce((acc, c) => acc + (options.spaceSettings?.default_subject_full_scores?.[c] ?? (c === "chinese" || c === "math" || c === "english" ? 150 : 100)), 0)
      : (primarySubject ? (options.spaceSettings?.default_subject_full_scores?.[primarySubject] ?? 100) : null);

    const computedTotal =
      totalScore ??
      (subjectScores.length > 0 && subjectScores.some((s) => s.score !== null)
        ? Number(subjectScores.reduce((sum, s) => sum + (s.score ?? 0), 0).toFixed(2))
        : null);

    const candidate: CsvImportCandidate = {
      rowNumber,
      studentName: owner.display_name,
      input: {
        space_id: options.spaceId,
        student_id: owner.id,
        title,
        exam_date: examDate,
        kind,
        primary_subject: kind === "single_subject" ? primarySubject : null,
        total_score: computedTotal,
        total_full_score: totalFullScore ?? defaultFullSum,
        rank_value: rankValue,
        participant_count: participantCount,
        rank_scope: rankScope,
        visibility,
        academic_year: getCell(row, ["学年", "academic_year"]).trim() || null,
        term: getCell(row, ["学期", "term"]).trim() || null,
        category: getCell(row, ["考试类别", "类别", "category"]).trim() || null,
        subject_scores: subjectScores,
      },
    };

    const fingerprint = buildExamFingerprint(owner.id, examDate, title, kind);
    if (existingFingerprints.has(fingerprint)) {
      duplicateRows.push({ ...candidate, reason: "与现有档案中同日同名同成员考试重复" });
    } else if (seenInCsv.has(fingerprint)) {
      duplicateRows.push({ ...candidate, reason: "CSV 文件内部存在重复行" });
    } else {
      seenInCsv.add(fingerprint);
      validRows.push(candidate);
    }
  }

  return { mode, validRows, duplicateRows, errorRows };
}
