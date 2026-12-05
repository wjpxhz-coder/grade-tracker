import { describe, expect, it } from "vitest";
import { sanitizeScannedExamScores, validateDataUrlImage } from "./schema";

describe("scan-exam-scores schema helpers", () => {
  it("validates webp/jpeg/png data URLs and rejects invalid or oversized payloads", () => {
    const small = `data:image/webp;base64,${"AAAA".repeat(16)}`;
    const valid = validateDataUrlImage(small);
    expect(valid).not.toBeNull();
    expect(valid?.mimeType).toBe("image/webp");
    expect(valid?.byteLength).toBe(48);

    expect(validateDataUrlImage("data:image/gif;base64,R0lGOD==")).toBeNull();
    expect(validateDataUrlImage("https://example.com/a.webp")).toBeNull();
  });

  it("sanitizes recognized scores and drops impossible score/rank values", () => {
    const result = sanitizeScannedExamScores({
      title: "高二下期中考试",
      exam_date: "2026-04-31", // invalid calendar date
      kind: "comprehensive",
      primary_subject: "math",
      total_score: 800,
      total_full_score: 750,
      rank_value: 1500,
      participant_count: 1400,
      subjects: [
        { subject: "math", score: 142, full_score: 150, rank_value: 12, participant_count: 1400, confidence: 0.92 },
        { subject: "math", score: 100, full_score: 150, rank_value: null, participant_count: null, confidence: 0.5 },
        { subject: "physics", score: 120, full_score: 100, rank_value: null, participant_count: null, confidence: 0.6 },
      ],
      field_confidences: { title: 0.9, exam_date: 0.3, total_score: 1.5, rank_value: -0.2 },
      overall_confidence: 0.85,
      notes: ["总分由成绩单截图读取"],
      uncertainties: [],
    });

    expect(result.title).toBe("高二下期中考试");
    expect(result.exam_date).toBeNull();
    expect(result.primary_subject).toBeNull();
    expect(result.total_score).toBeNull();
    expect(result.rank_value).toBeNull();
    expect(result.subjects).toHaveLength(2);
    expect(result.subjects[0]).toMatchObject({ subject: "math", score: 142, confidence: 0.92 });
    expect(result.subjects[1]).toMatchObject({ subject: "physics", score: null, full_score: 100 });
    expect(result.field_confidences.total_score).toBe(1);
    expect(result.field_confidences.rank_value).toBe(0);
    expect(result.uncertainties.length).toBeGreaterThanOrEqual(3);
  });
});
