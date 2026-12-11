import { describe, expect, it } from "vitest";

import {
  escapeCsvCell,
  generateExamImportCsvTemplate,
  objectsToCsv,
  parseCsv,
  parseExamCsvImport,
  rowsToCsv,
} from "./csv";
import type { Exam, Profile } from "../types/domain";

const profiles: Profile[] = [
  { id: "u1", display_name: "小芽", login_alias: "sprout", color_key: "sage" },
  { id: "u2", display_name: "暖墨", login_alias: "ink", color_key: "peach" },
];

describe("CSV helpers", () => {
  it("quotes delimiters, line breaks and double quotes", () => {
    expect(escapeCsvCell('期中,"优秀"')).toBe('"期中,""优秀"""');
    expect(escapeCsvCell("第一行\n第二行")).toBe('"第一行\n第二行"');
  });

  it("protects spreadsheet formula injection without changing numbers", () => {
    expect(escapeCsvCell("=HYPERLINK(\"bad\")")).toBe(
      '"\'=HYPERLINK(""bad"")"',
    );
    expect(escapeCsvCell(-12)).toBe("-12");
    expect(escapeCsvCell("-12")).toBe("'-12");
  });

  it("writes Excel-friendly UTF-8 CSV with stable columns", () => {
    const csv = objectsToCsv(
      [{ name: "期中考试", score: 588, note: null }],
      [
        { header: "考试", value: (row) => row.name },
        { header: "得分", value: (row) => row.score },
        { header: "备注", value: (row) => row.note },
      ],
    );

    expect(csv).toBe("\uFEFF考试,得分,备注\r\n期中考试,588,");
  });

  it("supports opt-out of BOM and formula protection", () => {
    expect(
      rowsToCsv([["=safe-by-choice"]], {
        includeBom: false,
        protectFormulas: false,
      }),
    ).toBe("=safe-by-choice");
  });

  it("parses RFC 4180 CSV with BOM, multiline quotes, and apostrophe formula prefixes", () => {
    const raw = '\uFEFF标题,备注\r\n"期中\n联考","\'=SUM(1,2)"\r\n"期末,""好""",-12';
    const parsed = parseCsv(raw);
    expect(parsed).toEqual([
      ["标题", "备注"],
      ["期中\n联考", "=SUM(1,2)"],
      ['期末,"好"', "-12"],
    ]);
  });

  it("parses generated wide CSV template and validates constraints and duplicates", () => {
    const template = generateExamImportCsvTemplate("小芽");
    const existingExams: Exam[] = [
      {
        id: "ex-old",
        space_id: "sp-1",
        student_id: "u1",
        title: "已存在月考",
        exam_date: "2026-09-10",
        kind: "comprehensive",
        primary_subject: null,
        total_score: 600,
        total_full_score: 750,
        rank_value: null,
        participant_count: null,
        rank_scope: null,
        visibility: "shared",
        academic_year: null,
        term: null,
        category: null,
        created_by: "u1",
        updated_by: "u1",
        version: 1,
        created_at: "",
        updated_at: "",
        deleted_at: null,
        deleted_by: null,
      },
    ];

    const extraRows = [
      template.trimEnd(),
      "已存在月考,2026-09-10,小芽,综合,,600,750,,,共享,,,,,,,,,,,,,,,,,,,,",
      "伴侣私密考,2026-09-11,暖墨,单科,数学,140,150,,,私密,,,,,,,,,,,,,,,,,,,,",
      "坏日期,2026/09/12,小芽,综合,,600,750,,,共享,,,,,,,,,,,,,,,,,,,,",
    ].join("\r\n");

    const plan = parseExamCsvImport(extraRows, {
      spaceId: "sp-1",
      currentUserId: "u1",
      profiles,
      existingExams,
    });

    expect(plan.mode).toBe("wide");
    expect(plan.validRows).toHaveLength(1);
    expect(plan.validRows[0].input.subject_scores).toHaveLength(6);
    expect(plan.duplicateRows).toHaveLength(1);
    expect(plan.errorRows).toHaveLength(2);
    expect(plan.errorRows[0].reason).toContain("私密");
  });

  it("supports normalized exams.csv paired with subject_scores.csv roundtrip", () => {
    const examsCsv = [
      "考试ID,所属人ID,所属人,考试名称,日期,类型,主科目,总分,满分,排名,参考人数,排名范围,可见性,已删除",
      "e-1,u2,暖墨,十月诊断,2026-10-05,comprehensive,,630,750,25,1200,overall,shared,",
    ].join("\r\n");
    const scoresCsv = [
      "考试ID,科目,得分,满分,排名,参考人数",
      "e-1,math,138,150,12,1200",
    ].join("\r\n");

    const plan = parseExamCsvImport(examsCsv, {
      spaceId: "sp-1",
      currentUserId: "u1",
      profiles,
      existingExams: [],
      subjectScoresCsvText: scoresCsv,
    });

    expect(plan.mode).toBe("normalized");
    expect(plan.validRows).toHaveLength(1);
    expect(plan.validRows[0].input.student_id).toBe("u2");
    expect(plan.validRows[0].input.subject_scores[0].score).toBe(138);
  });
});
