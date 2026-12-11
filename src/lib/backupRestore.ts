import { buildExamFingerprint } from "./csv";
import type { ExportSnapshot } from "./api";
import type { DataExportManifest } from "./export";
import type { SubjectCode } from "./score";
import { readZipEntries, readZipText } from "./zipReader";
import type {
  Attachment,
  Exam,
  ExamCountdown,
  ExamCountdownInput,
  ExamInput,
  ExamNote,
  ExamStamp,
  ExamStampType,
  Profile,
  SpaceGoal,
  SpaceGoalInput,
  SpaceSettings,
  SubjectScore,
} from "../types/domain";

export interface ParsedBackupArchive {
  schemaVersion: number;
  manifest: Partial<DataExportManifest> | null;
  snapshot: Partial<ExportSnapshot>;
  attachmentBlobs: Map<string, Uint8Array>;
}

export interface BackupExamRestoreItem {
  oldExamId: string;
  studentName: string;
  input: ExamInput;
}

export interface BackupNoteRestoreItem {
  oldNoteId: string;
  oldExamId: string;
  oldParentNoteId: string | null;
  authorId: string;
  authorName: string;
  content: string;
}

export interface BackupStampRestoreItem {
  oldExamId: string;
  stampType: ExamStampType;
  message: string | null;
}

export interface BackupAttachmentRestoreItem {
  oldAttachment: Attachment;
  oldExamId: string;
  bytes: Uint8Array;
}

export interface BackupRestorePlan {
  schemaVersion: number;
  examsToImport: BackupExamRestoreItem[];
  duplicateExams: Array<{ oldExamId: string; title: string; examDate: string }>;
  skippedPrivatePartnerExams: number;
  deletedExamsSkipped: number;
  myNotesToImport: BackupNoteRestoreItem[];
  partnerNotesToArchive: BackupNoteRestoreItem[];
  myStampsToImport: BackupStampRestoreItem[];
  partnerStampsCount: number;
  goalsToImport: SpaceGoalInput[];
  countdownsToImport: ExamCountdownInput[];
  duplicateCountdownsCount: number;
  spaceSettings: SpaceSettings | null;
  attachmentsToRestore: BackupAttachmentRestoreItem[];
  readOnlyArchiveCounts: {
    aiInsights: number;
    mistakeResolutions: number;
    growthLetters: number;
    auditEvents: number;
  };
  warnings: string[];
  errors: string[];
}

export interface BackupRestoreOptions {
  importExams: boolean;
  importNotes: boolean;
  archivePartnerNotesAsSelf: boolean;
  importStamps: boolean;
  importGoalsAndCountdowns: boolean;
  restoreSpaceDefaults: boolean;
  restoreAttachments: boolean;
}

export interface BackupRestoreCallbacks {
  saveExam: (input: ExamInput) => Promise<Exam>;
  addNote: (
    examId: string,
    authorId: string,
    content: string,
    parentNoteId?: string | null,
  ) => Promise<ExamNote>;
  upsertStamp: (options: {
    examId: string;
    authorId: string;
    stampType: ExamStampType;
    message?: string | null;
  }) => Promise<ExamStamp>;
  upsertGoal: (input: SpaceGoalInput) => Promise<SpaceGoal>;
  saveCountdown: (input: ExamCountdownInput) => Promise<ExamCountdown>;
  updateSpaceDefaults: (
    spaceId: string,
    defaultParticipantCount: number | null,
    defaultSubjectFullScores: Record<SubjectCode, number>,
  ) => Promise<SpaceSettings>;
  uploadAttachment: (options: {
    file: File;
    exam: Exam;
    uploaderId: string;
    category: Attachment["category"];
    subject?: Attachment["subject"];
    pageOrder: number;
  }) => Promise<Attachment>;
}

export interface BackupRestoreReport {
  examsImported: number;
  notesImported: number;
  stampsImported: number;
  goalsImported: number;
  countdownsImported: number;
  attachmentsImported: number;
  attachmentsDeduplicated: number;
  spaceDefaultsRestored: boolean;
  failures: string[];
}

function resolveMappedProfileId(
  sourceStudentId: string,
  sourceProfiles: readonly Profile[],
  targetProfiles: readonly Profile[],
  fallbackId: string,
): Profile | null {
  const byExactId = targetProfiles.find((p) => p.id === sourceStudentId);
  if (byExactId) return byExactId;

  const src = sourceProfiles.find((p) => p.id === sourceStudentId);
  if (src) {
    const byAlias = targetProfiles.find(
      (p) => p.login_alias.toLowerCase() === src.login_alias.toLowerCase(),
    );
    if (byAlias) return byAlias;
    const byName = targetProfiles.find(
      (p) => p.display_name.trim() === src.display_name.trim(),
    );
    if (byName) return byName;
  }

  return targetProfiles.find((p) => p.id === fallbackId) ?? targetProfiles[0] ?? null;
}

function indexAttachmentBytesById(entries: ReadonlyMap<string, Uint8Array>): Map<string, Uint8Array> {
  const byId = new Map<string, Uint8Array>();
  for (const [path, bytes] of entries.entries()) {
    if (!path.startsWith("attachments/files/")) continue;
    const fileName = path.split("/").pop() ?? "";
    const match = fileName.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
    if (match) {
      byId.set(match[1].toLowerCase(), bytes);
    } else {
      byId.set(path, bytes);
    }
  }
  return byId;
}

export async function parseBackupFile(file: File): Promise<ParsedBackupArchive> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".json")) {
    const text = await file.text();
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new Error("JSON 备份文件格式无效，无法解析。");
    }
    const schemaVersion = Number(parsed.schema_version ?? 1) || 1;
    const rawData =
      parsed.data && typeof parsed.data === "object"
        ? (parsed.data as Partial<ExportSnapshot>)
        : (parsed as unknown as Partial<ExportSnapshot>);
    return {
      schemaVersion,
      manifest: null,
      snapshot: rawData,
      attachmentBlobs: new Map(),
    };
  }

  if (!lower.endsWith(".zip")) {
    throw new Error("请选择本系统导出的 .zip 备份包或 data.json 文件。");
  }

  const entries = await readZipEntries(file);
  const manifestText = readZipText(entries, "manifest.json");
  const dataText = readZipText(entries, "data.json");
  if (!dataText) {
    throw new Error("ZIP 备份包中缺少核心数据文件 data.json。");
  }

  let manifest: Partial<DataExportManifest> | null = null;
  if (manifestText) {
    try {
      manifest = JSON.parse(manifestText) as Partial<DataExportManifest>;
    } catch {
      throw new Error("ZIP 备份包中的 manifest.json 损坏。");
    }
    if (manifest.format && manifest.format !== "grade-journal-export") {
      throw new Error("该 ZIP 文件不是「我们的成绩手账」导出格式。");
    }
  }

  let rawJson: Record<string, unknown>;
  try {
    rawJson = JSON.parse(dataText) as Record<string, unknown>;
  } catch {
    throw new Error("ZIP 备份包中的 data.json 损坏。");
  }

  const schemaVersion = Number(rawJson.schema_version ?? manifest?.schema_version ?? 1) || 1;
  const snapshot =
    rawJson.data && typeof rawJson.data === "object"
      ? (rawJson.data as Partial<ExportSnapshot>)
      : (rawJson as unknown as Partial<ExportSnapshot>);

  return {
    schemaVersion,
    manifest,
    snapshot,
    attachmentBlobs: indexAttachmentBytesById(entries),
  };
}

export function buildBackupRestorePlan(
  parsed: ParsedBackupArchive,
  context: {
    spaceId: string;
    currentUserId: string;
    targetProfiles: readonly Profile[];
    existingExams: readonly Exam[];
    existingCountdowns: readonly ExamCountdown[];
  },
): BackupRestorePlan {
  const warnings: string[] = [];
  const errors: string[] = [];
  const snap = parsed.snapshot;

  if (!Array.isArray(snap.exams)) {
    errors.push("备份缺少 exams 考试数组，无法恢复。");
  }
  if (errors.length > 0) {
    return {
      schemaVersion: parsed.schemaVersion,
      examsToImport: [],
      duplicateExams: [],
      skippedPrivatePartnerExams: 0,
      deletedExamsSkipped: 0,
      myNotesToImport: [],
      partnerNotesToArchive: [],
      myStampsToImport: [],
      partnerStampsCount: 0,
      goalsToImport: [],
      countdownsToImport: [],
      duplicateCountdownsCount: 0,
      spaceSettings: null,
      attachmentsToRestore: [],
      readOnlyArchiveCounts: {
        aiInsights: 0,
        mistakeResolutions: 0,
        growthLetters: 0,
        auditEvents: 0,
      },
      warnings,
      errors,
    };
  }

  const sourceProfiles = Array.isArray(snap.profiles) ? snap.profiles : [];
  const sourceExams = snap.exams ?? [];
  const sourceScores = Array.isArray(snap.subjectScores) ? snap.subjectScores : [];
  const sourceNotes = Array.isArray(snap.notes) ? snap.notes : [];
  const sourceStamps = Array.isArray(snap.stamps) ? snap.stamps : [];
  const sourceGoals = Array.isArray(snap.goals) ? snap.goals : [];
  const sourceCountdowns = Array.isArray(snap.countdowns) ? snap.countdowns : [];
  const sourceAttachments = Array.isArray(snap.attachments) ? snap.attachments : [];

  const scoresByExam = new Map<string, SubjectScore[]>();
  for (const score of sourceScores) {
    const list = scoresByExam.get(score.exam_id) ?? [];
    list.push(score);
    scoresByExam.set(score.exam_id, list);
  }

  const existingFingerprints = new Set(
    context.existingExams
      .filter((e) => !e.deleted_at)
      .map((e) => buildExamFingerprint(e.student_id, e.exam_date, e.title, e.kind)),
  );

  const examsToImport: BackupExamRestoreItem[] = [];
  const duplicateExams: BackupRestorePlan["duplicateExams"] = [];
  const restorableExamIds = new Set<string>();
  let skippedPrivatePartnerExams = 0;
  let deletedExamsSkipped = 0;

  for (const exam of sourceExams) {
    if (exam.deleted_at) {
      deletedExamsSkipped += 1;
      continue;
    }

    const owner = resolveMappedProfileId(
      exam.student_id,
      sourceProfiles,
      context.targetProfiles,
      context.currentUserId,
    );
    if (!owner) continue;

    if (exam.visibility === "private" && owner.id !== context.currentUserId) {
      skippedPrivatePartnerExams += 1;
      continue;
    }

    const fp = buildExamFingerprint(owner.id, exam.exam_date, exam.title, exam.kind);
    if (existingFingerprints.has(fp)) {
      duplicateExams.push({
        oldExamId: exam.id,
        title: exam.title,
        examDate: exam.exam_date,
      });
      continue;
    }

    existingFingerprints.add(fp);
    restorableExamIds.add(exam.id);
    const examScores = (scoresByExam.get(exam.id) ?? []).filter(
      (s) => exam.kind !== "single_subject" || s.subject === exam.primary_subject,
    );

    examsToImport.push({
      oldExamId: exam.id,
      studentName: owner.display_name,
      input: {
        space_id: context.spaceId,
        student_id: owner.id,
        title: exam.title,
        exam_date: exam.exam_date,
        kind: exam.kind,
        primary_subject: exam.primary_subject ?? null,
        total_score: exam.total_score,
        total_full_score: exam.total_full_score,
        rank_value: exam.rank_value,
        participant_count: exam.participant_count,
        rank_scope:
          exam.rank_value !== null
            ? exam.rank_scope ?? (exam.kind === "single_subject" ? "subject" : "overall")
            : null,
        visibility: exam.visibility,
        academic_year: exam.academic_year ?? null,
        term: exam.term ?? null,
        category: exam.category ?? null,
        subject_scores: examScores.map((s) => ({
          subject: s.subject,
          score: s.score,
          full_score: s.full_score,
          rank_value: s.rank_value,
          participant_count: s.participant_count,
        })),
      },
    });
  }

  const myNotesToImport: BackupNoteRestoreItem[] = [];
  const partnerNotesToArchive: BackupNoteRestoreItem[] = [];
  for (const note of sourceNotes) {
    if (note.deleted_at || !restorableExamIds.has(note.exam_id)) continue;
    const author = resolveMappedProfileId(
      note.author_id,
      sourceProfiles,
      context.targetProfiles,
      context.currentUserId,
    );
    const authorId = author?.id ?? context.currentUserId;
    const item: BackupNoteRestoreItem = {
      oldNoteId: note.id,
      oldExamId: note.exam_id,
      oldParentNoteId: note.parent_note_id ?? null,
      authorId,
      authorName: author?.display_name ?? "同伴",
      content: note.content,
    };
    if (authorId === context.currentUserId) {
      myNotesToImport.push(item);
    } else {
      partnerNotesToArchive.push(item);
    }
  }

  const myStampsToImport: BackupStampRestoreItem[] = [];
  let partnerStampsCount = 0;
  for (const stamp of sourceStamps) {
    if (!restorableExamIds.has(stamp.exam_id)) continue;
    const author = resolveMappedProfileId(
      stamp.author_id,
      sourceProfiles,
      context.targetProfiles,
      context.currentUserId,
    );
    if (author?.id === context.currentUserId) {
      myStampsToImport.push({
        oldExamId: stamp.exam_id,
        stampType: stamp.stamp_type,
        message: stamp.message,
      });
    } else {
      partnerStampsCount += 1;
    }
  }

  const goalsToImport: SpaceGoalInput[] = [];
  for (const goal of sourceGoals) {
    const owner = resolveMappedProfileId(
      goal.student_id,
      sourceProfiles,
      context.targetProfiles,
      context.currentUserId,
    );
    if (!owner) continue;
    goalsToImport.push({
      space_id: context.spaceId,
      student_id: owner.id,
      metric: goal.metric,
      target_score: goal.target_score,
      target_score_rate: goal.target_score_rate,
      target_rank: goal.target_rank,
      note: goal.note,
      updated_by: context.currentUserId,
    });
  }

  const existingCountdownKeys = new Set(
    context.existingCountdowns.map((c) => `${c.title.trim().toLowerCase()}::${c.target_date}`),
  );
  const countdownsToImport: ExamCountdownInput[] = [];
  let duplicateCountdownsCount = 0;
  for (const countdown of sourceCountdowns) {
    const key = `${countdown.title.trim().toLowerCase()}::${countdown.target_date}`;
    if (existingCountdownKeys.has(key)) {
      duplicateCountdownsCount += 1;
      continue;
    }
    existingCountdownKeys.add(key);
    countdownsToImport.push({
      space_id: context.spaceId,
      title: countdown.title,
      target_date: countdown.target_date,
      note: countdown.note,
      is_pinned: countdown.is_pinned,
      actor_id: context.currentUserId,
    });
  }

  const attachmentsToRestore: BackupAttachmentRestoreItem[] = [];
  for (const att of sourceAttachments) {
    if (att.deleted_at || !restorableExamIds.has(att.exam_id)) continue;
    const hitById = parsed.attachmentBlobs.get(att.id.toLowerCase());
    if (hitById) {
      attachmentsToRestore.push({
        oldAttachment: att,
        oldExamId: att.exam_id,
        bytes: hitById,
      });
    }
  }

  if (skippedPrivatePartnerExams > 0) {
    warnings.push(`有 ${skippedPrivatePartnerExams} 场伴侣私密考试受数据库权限策略保护，已自动跳过。`);
  }
  if (partnerStampsCount > 0) {
    warnings.push(`有 ${partnerStampsCount} 枚伴侣印章只能由伴侣账号本人登录恢复。`);
  }

  return {
    schemaVersion: parsed.schemaVersion,
    examsToImport,
    duplicateExams,
    skippedPrivatePartnerExams,
    deletedExamsSkipped,
    myNotesToImport,
    partnerNotesToArchive,
    myStampsToImport,
    partnerStampsCount,
    goalsToImport,
    countdownsToImport,
    duplicateCountdownsCount,
    spaceSettings: snap.spaceSettings ?? null,
    attachmentsToRestore,
    readOnlyArchiveCounts: {
      aiInsights: Array.isArray(snap.aiAttachmentInsights) ? snap.aiAttachmentInsights.length : 0,
      mistakeResolutions: Array.isArray(snap.aiMistakeResolutions) ? snap.aiMistakeResolutions.length : 0,
      growthLetters: Array.isArray(snap.aiGrowthLetters) ? snap.aiGrowthLetters.length : 0,
      auditEvents: Array.isArray(snap.auditEvents) ? snap.auditEvents.length : 0,
    },
    warnings,
    errors,
  };
}

export async function executeBackupRestore(
  plan: BackupRestorePlan,
  options: BackupRestoreOptions,
  context: { spaceId: string; currentUserId: string },
  callbacks: BackupRestoreCallbacks,
  onProgress?: (label: string) => void,
): Promise<BackupRestoreReport> {
  const report: BackupRestoreReport = {
    examsImported: 0,
    notesImported: 0,
    stampsImported: 0,
    goalsImported: 0,
    countdownsImported: 0,
    attachmentsImported: 0,
    attachmentsDeduplicated: 0,
    spaceDefaultsRestored: false,
    failures: [],
  };

  const savedExamByOldId = new Map<string, Exam>();

  if (options.importExams) {
    for (let i = 0; i < plan.examsToImport.length; i += 1) {
      const item = plan.examsToImport[i];
      onProgress?.(`正在恢复考试 ${i + 1} / ${plan.examsToImport.length}：${item.input.title}`);
      try {
        const saved = await callbacks.saveExam(item.input);
        savedExamByOldId.set(item.oldExamId, saved);
        report.examsImported += 1;
      } catch (err) {
        report.failures.push(`考试「${item.input.title}」导入失败：${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  if (options.importNotes && savedExamByOldId.size > 0) {
    const candidates: BackupNoteRestoreItem[] = [
      ...plan.myNotesToImport,
      ...(options.archivePartnerNotesAsSelf
        ? plan.partnerNotesToArchive.map((n) => ({
            ...n,
            content: `[代伴侣 ${n.authorName} 归档] ${n.content}`,
          }))
        : []),
    ];

    const topNotes = candidates.filter((n) => !n.oldParentNoteId);
    const replyNotes = candidates.filter((n) => Boolean(n.oldParentNoteId));
    const oldToNewNoteId = new Map<string, string>();

    onProgress?.(`正在恢复心得笔记（共 ${candidates.length} 条）…`);
    for (const note of topNotes) {
      const newExam = savedExamByOldId.get(note.oldExamId);
      if (!newExam) continue;
      try {
        const savedNote = await callbacks.addNote(newExam.id, context.currentUserId, note.content, null);
        oldToNewNoteId.set(note.oldNoteId, savedNote.id);
        report.notesImported += 1;
      } catch (err) {
        report.failures.push(`心得导入失败：${err instanceof Error ? err.message : String(err)}`);
      }
    }

    for (const reply of replyNotes) {
      const newExam = savedExamByOldId.get(reply.oldExamId);
      const mappedParent = reply.oldParentNoteId ? oldToNewNoteId.get(reply.oldParentNoteId) : undefined;
      if (!newExam) continue;
      try {
        await callbacks.addNote(
          newExam.id,
          context.currentUserId,
          mappedParent ? reply.content : `[回复续记] ${reply.content}`,
          mappedParent ?? null,
        );
        report.notesImported += 1;
      } catch (err) {
        report.failures.push(`心得回复导入失败：${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  if (options.importStamps && savedExamByOldId.size > 0) {
    for (const stamp of plan.myStampsToImport) {
      const newExam = savedExamByOldId.get(stamp.oldExamId);
      if (!newExam) continue;
      try {
        await callbacks.upsertStamp({
          examId: newExam.id,
          authorId: context.currentUserId,
          stampType: stamp.stampType,
          message: stamp.message,
        });
        report.stampsImported += 1;
      } catch (err) {
        report.failures.push(`印章恢复失败：${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  if (options.importGoalsAndCountdowns) {
    onProgress?.("正在恢复阶段目标与大考倒计时…");
    for (const goal of plan.goalsToImport) {
      try {
        await callbacks.upsertGoal(goal);
        report.goalsImported += 1;
      } catch (err) {
        report.failures.push(`目标恢复失败：${err instanceof Error ? err.message : String(err)}`);
      }
    }
    for (const countdown of plan.countdownsToImport) {
      try {
        await callbacks.saveCountdown(countdown);
        report.countdownsImported += 1;
      } catch (err) {
        report.failures.push(`倒计时「${countdown.title}」恢复失败：${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  if (options.restoreSpaceDefaults && plan.spaceSettings) {
    try {
      await callbacks.updateSpaceDefaults(
        context.spaceId,
        plan.spaceSettings.default_participant_count,
        plan.spaceSettings.default_subject_full_scores,
      );
      report.spaceDefaultsRestored = true;
    } catch (err) {
      report.failures.push(`空间默认配置恢复失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (options.restoreAttachments && savedExamByOldId.size > 0) {
    for (let i = 0; i < plan.attachmentsToRestore.length; i += 1) {
      const item = plan.attachmentsToRestore[i];
      const newExam = savedExamByOldId.get(item.oldExamId);
      if (!newExam) continue;
      onProgress?.(`正在上传恢复试卷图片 ${i + 1} / ${plan.attachmentsToRestore.length}…`);
      try {
        const bytesCopy = new Uint8Array(item.bytes.byteLength);
        bytesCopy.set(item.bytes);
        const file = new File([bytesCopy], item.oldAttachment.original_name || "paper.webp", {
          type: item.oldAttachment.mime_type || "image/webp",
        });
        await callbacks.uploadAttachment({
          file,
          exam: newExam,
          uploaderId: context.currentUserId,
          category: item.oldAttachment.category,
          subject: item.oldAttachment.subject,
          pageOrder: item.oldAttachment.page_order,
        });
        report.attachmentsImported += 1;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes("已经上传过了")) {
          report.attachmentsDeduplicated += 1;
        } else {
          report.failures.push(`图片「${item.oldAttachment.original_name}」恢复失败：${msg}`);
        }
      }
    }
  }

  return report;
}
