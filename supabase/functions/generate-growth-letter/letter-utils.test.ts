import { describe, expect, it } from "vitest";
import {
  buildLetterDigestPayload,
  deriveLetterVisibility,
  filterExamsForLetter,
  validateGrowthLetterContent,
  type ExamDigestInput,
} from "./letter-utils";

const sampleExams: ExamDigestInput[] = [
  {
    id: "e1",
    title: "十月月考",
    exam_date: "2026-11-28",
    kind: "comprehensive",
    primary_subject: null,
    total_score: 615,
    total_full_score: 750,
    rank_value: 45,
    participant_count: 1400,
    visibility: "shared",
    version: 2,
    created_at: "2026-11-28T10:00:00Z",
  },
  {
    id: "e2",
    title: "数学小测",
    exam_date: "2026-12-03",
    kind: "single_subject",
    primary_subject: "math",
    total_score: 138,
    total_full_score: 150,
    rank_value: 20,
    participant_count: 1400,
    visibility: "private",
    version: 1,
    created_at: "2026-12-03T10:00:00Z",
  },
  {
    id: "e3",
    title: "开学摸底",
    exam_date: "2026-09-01",
    kind: "comprehensive",
    primary_subject: null,
    total_score: 580,
    total_full_score: 750,
    rank_value: 88,
    participant_count: 1400,
    visibility: "shared",
    version: 1,
    created_at: "2026-09-01T10:00:00Z",
  },
];

describe("generate-growth-letter utils", () => {
  it("filters exams by period window and respects includePrivate flag", () => {
    const now = new Date("2026-12-05T12:00:00Z");
    const sharedOnly = filterExamsForLetter(sampleExams, "recent_30d", false, now);
    expect(sharedOnly.map((e) => e.id)).toEqual(["e1"]);

    const withPrivate = filterExamsForLetter(sampleExams, "recent_30d", true, now);
    expect(withPrivate.map((e) => e.id)).toEqual(["e2", "e1"]);
    expect(deriveLetterVisibility(withPrivate)).toBe("private");
    expect(deriveLetterVisibility(sharedOnly)).toBe("shared");
  });

  it("builds deterministic digest payload and fingerprint inputs", () => {
    const one = buildLetterDigestPayload({
      studentName: "小芽",
      periodKey: "recent_30d",
      exams: [sampleExams[0]],
      subjectScores: [{ exam_id: "e1", subject: "math", score: 132, full_score: 150, rank_value: 30 }],
      notes: [{ exam_id: "e1", content: "压轴题第二问步骤拆解更快了。", updated_at: "2026-11-29T00:00:00Z" }],
      insights: [],
      resolvedCount: 2,
      totalMistakeCount: 5,
    });
    const two = buildLetterDigestPayload({
      studentName: "小芽",
      periodKey: "recent_30d",
      exams: [sampleExams[0]],
      subjectScores: [{ exam_id: "e1", subject: "math", score: 132, full_score: 150, rank_value: 30 }],
      notes: [{ exam_id: "e1", content: "压轴题第二问步骤拆解更快了。", updated_at: "2026-11-29T00:00:00Z" }],
      insights: [],
      resolvedCount: 2,
      totalMistakeCount: 5,
    });

    expect(one.fingerprintInput).toBe(two.fingerprintInput);
    expect(one.promptPayloadJson).toContain("压轴题第二问");
  });

  it("validates structured growth letter schema strictly", () => {
    const valid = validateGrowthLetterContent({
      title: "致最近认真前行的你",
      salutation: "亲爱的小芽：",
      opening: "这一个月里，你一步步把薄弱题型拆开消化，成绩曲线稳稳向上。",
      highlights: ["数学单科稳步进入前二十"],
      growth_patterns: ["计算与审题失误比上次减少"],
      gentle_reminders: ["理综最后一道大题仍要留够检查时间"],
      next_steps: ["考前再翻一遍导数分类讨论清单"],
      closing: "不急不躁，下一程继续并肩。——你的成绩手账",
      postscript: "P.S. 已攻克 2 道高频错题，很稳。",
    });
    expect(valid.title).toBe("致最近认真前行的你");
    expect(() => validateGrowthLetterContent({ title: "only title" })).toThrow();
  });
});
