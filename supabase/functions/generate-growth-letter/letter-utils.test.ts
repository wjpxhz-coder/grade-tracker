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

    const rich = validateGrowthLetterContent({
      title: "在起伏里稳步向前的这一程",
      salutation: "亲爱的小奚：",
      opening: "这几场考试连起来看，你能清楚感觉到节奏越来越稳，哪怕偶尔有波动，也能很快把重心拉回到可控的题型上。",
      highlights: ["高光一", "高光二", "高光三", "高光四", "高光五"],
      growth_patterns: ["脉络一", "脉络二"],
      gentle_reminders: ["提醒一", "提醒二"],
      next_steps: ["步骤一", "步骤二", "步骤三", "步骤四", "步骤五"],
      closing: "慢慢走，每一步都算数。",
      postscript: "P.S. 记得考前早点休息。",
    });
    expect(rich.next_steps).toHaveLength(5);
    expect(() => validateGrowthLetterContent({ ...rich, title: "字".repeat(161) })).toThrow();
  });

  it("keeps promptPayloadJson valid JSON when trimming oversized exam digests", () => {
    const manyExams: ExamDigestInput[] = Array.from({ length: 20 }, (_, i) => ({
      ...sampleExams[0],
      id: `exam-${i}`,
      title: `第${i + 1}次综合阶段检测与联考复盘记录`,
      exam_date: `2026-10-${String(i + 1).padStart(2, "0")}`,
    }));
    const manyNotes = manyExams.flatMap((exam) => [
      { exam_id: exam.id, content: "复盘笔记内容".repeat(25), updated_at: "2026-11-29T00:00:00Z" },
      { exam_id: exam.id, content: "补充总结内容".repeat(25), updated_at: "2026-11-29T01:00:00Z" },
      { exam_id: exam.id, content: "错题体会内容".repeat(25), updated_at: "2026-11-29T02:00:00Z" },
    ]);
    const manyInsights = manyExams.flatMap((exam) => [
      {
        exam_id: exam.id,
        attachment_id: `att-${exam.id}-1`,
        title: "试卷摘要",
        summary: "这是一段比较长的试卷错题分析摘要。".repeat(8),
        updated_at: "2026-11-29T00:00:00Z",
        details: {
          mistakes: [
            { location: "第18题", likely_cause: "步骤跳步导致扣分".repeat(5) },
            { location: "第20题", likely_cause: "分类讨论遗漏边界".repeat(5) },
            { location: "第21题", likely_cause: "计算符号出错".repeat(5) },
          ],
          study_signals: ["计算稳定性提升".repeat(4), "审题圈画关键词".repeat(4)],
        },
      },
    ]);

    const payload = buildLetterDigestPayload({
      studentName: "小奚",
      periodKey: "all",
      exams: manyExams,
      subjectScores: [],
      notes: manyNotes,
      insights: manyInsights,
      resolvedCount: 3,
      totalMistakeCount: 10,
    });
    expect(payload.promptPayloadJson.length).toBeLessThanOrEqual(12_500);
    expect(() => JSON.parse(payload.promptPayloadJson)).not.toThrow();
  });
});
