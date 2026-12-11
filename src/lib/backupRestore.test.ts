import { describe, expect, it, vi } from "vitest";
import { buildBackupRestorePlan, executeBackupRestore, parseBackupFile } from "./backupRestore";
import { buildDataExportArchive } from "./export";
import type { Exam, ExamNote, ExamStamp, Profile } from "../types/domain";

const me: Profile = { id: "u1", display_name: "小芽", login_alias: "sprout", color_key: "sage" };
const partner: Profile = { id: "u2", display_name: "暖墨", login_alias: "ink", color_key: "peach" };

const baseExam: Exam = {
  id: "old-ex-1",
  space_id: "old-sp",
  student_id: "old-u1",
  title: "期中联考",
  exam_date: "2026-11-10",
  kind: "comprehensive",
  primary_subject: null,
  total_score: 615,
  total_full_score: 750,
  rank_value: 30,
  participant_count: 1400,
  rank_scope: "overall",
  visibility: "shared",
  academic_year: "2026-2027",
  term: "高三上",
  category: "期中",
  created_by: "old-u1",
  updated_by: "old-u1",
  version: 1,
  created_at: "2026-11-10T08:00:00Z",
  updated_at: "2026-11-10T08:00:00Z",
  deleted_at: null,
  deleted_by: null,
};

describe("backupRestore", () => {
  it("parses ZIP backups, maps profiles by alias, enforces RLS scope & detects duplicates", async () => {
    const archive = await buildDataExportArchive({
      schemaVersion: 2,
      data: {
        profiles: [
          { ...me, id: "old-u1" },
          { ...partner, id: "old-u2" },
        ],
        exams: [
          baseExam,
          { ...baseExam, id: "old-ex-private", student_id: "old-u2", title: "伴侣私密考", visibility: "private" },
          { ...baseExam, id: "old-ex-deleted", title: "已删场次", deleted_at: "2026-11-11T00:00:00Z" },
        ],
        subjectScores: [
          { id: "s1", exam_id: "old-ex-1", subject: "math", score: 135, full_score: 150, rank_value: 15, participant_count: 1400 },
        ],
        notes: [
          {
            id: "n-top",
            exam_id: "old-ex-1",
            author_id: "old-u1",
            parent_note_id: null,
            content: "计算题很稳",
            created_at: "2026-11-10T10:00:00Z",
            updated_at: "2026-11-10T10:00:00Z",
            deleted_at: null,
          },
          {
            id: "n-reply",
            exam_id: "old-ex-1",
            author_id: "old-u2",
            parent_note_id: "n-top",
            content: "继续保持节奏",
            created_at: "2026-11-10T11:00:00Z",
            updated_at: "2026-11-10T11:00:00Z",
            deleted_at: null,
          },
        ],
        stamps: [
          { id: "st1", exam_id: "old-ex-1", author_id: "old-u1", stamp_type: "star", message: "不错", created_at: "2026-11-10T12:00:00Z", updated_at: "2026-11-10T12:00:00Z" },
          { id: "st2", exam_id: "old-ex-1", author_id: "old-u2", stamp_type: "flower", message: "棒", created_at: "2026-11-10T12:00:00Z", updated_at: "2026-11-10T12:00:00Z" },
        ],
        goals: [],
        countdowns: [{ id: "cd1", space_id: "old-sp", title: "一模倒计时", target_date: "2027-01-15", note: null, is_pinned: true, created_by: "old-u1", updated_by: "old-u1", created_at: "2026-11-10T10:00:00Z", updated_at: "2026-11-10T10:00:00Z" }],
        aiAttachmentInsights: [{ id: "ai1" }],
      },
    });

    const file = new File([archive.blob], "backup.zip", { type: "application/zip" });
    const parsed = await parseBackupFile(file);
    const plan = buildBackupRestorePlan(parsed, {
      spaceId: "space-new",
      currentUserId: "u1",
      targetProfiles: [me, partner],
      existingExams: [],
      existingCountdowns: [],
    });

    expect(plan.errors).toEqual([]);
    expect(plan.examsToImport).toHaveLength(1);
    expect(plan.examsToImport[0].input.student_id).toBe("u1");
    expect(plan.skippedPrivatePartnerExams).toBe(1);
    expect(plan.deletedExamsSkipped).toBe(1);
    expect(plan.myNotesToImport).toHaveLength(1);
    expect(plan.partnerNotesToArchive).toHaveLength(1);
    expect(plan.myStampsToImport).toHaveLength(1);
    expect(plan.partnerStampsCount).toBe(1);
    expect(plan.countdownsToImport).toHaveLength(1);
    expect(plan.readOnlyArchiveCounts.aiInsights).toBe(1);

    const saveExam = vi.fn(async (input) => ({ ...baseExam, ...input, id: "new-ex-1" }));
    const addNote = vi.fn(async (examId: string, authorId: string, content: string, parentNoteId?: string | null) => ({
      id: parentNoteId ? "new-n-reply" : "new-n-top",
      exam_id: examId,
      author_id: authorId,
      parent_note_id: parentNoteId ?? null,
      content,
      created_at: "2026-11-10T12:00:00Z",
      updated_at: "2026-11-10T12:00:00Z",
      deleted_at: null,
    } satisfies ExamNote));
    const upsertStamp = vi.fn(async () => ({ id: "st-new" } as ExamStamp));
    const saveCountdown = vi.fn(async (input) => ({ id: "cd-new", ...input, note: input.note ?? null, is_pinned: Boolean(input.is_pinned), created_by: "u1", updated_by: "u1", created_at: "", updated_at: "" }));

    const report = await executeBackupRestore(
      plan,
      {
        importExams: true,
        importNotes: true,
        archivePartnerNotesAsSelf: true,
        importStamps: true,
        importGoalsAndCountdowns: true,
        restoreSpaceDefaults: false,
        restoreAttachments: false,
      },
      { spaceId: "space-new", currentUserId: "u1" },
      {
        saveExam,
        addNote,
        upsertStamp,
        upsertGoal: vi.fn(),
        saveCountdown,
        updateSpaceDefaults: vi.fn(),
        uploadAttachment: vi.fn(),
      },
    );

    expect(report.examsImported).toBe(1);
    expect(report.notesImported).toBe(2);
    expect(report.stampsImported).toBe(1);
    expect(report.countdownsImported).toBe(1);
    expect(addNote).toHaveBeenNthCalledWith(2, "new-ex-1", "u1", "[代伴侣 暖墨 归档] 继续保持节奏", "new-n-top");
  });
});
