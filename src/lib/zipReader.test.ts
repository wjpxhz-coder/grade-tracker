import { describe, expect, it } from "vitest";
import { buildDataExportArchive, createZipBlob } from "./export";
import { readZipEntries, readZipText } from "./zipReader";

describe("zipReader", () => {
  it("reads STORE ZIP archives including Unicode filenames and binary blobs", async () => {
    const archive = await buildDataExportArchive({
      schemaVersion: 2,
      exportedAt: new Date("2026-12-11T10:00:00.000Z"),
      data: { exams: [{ id: "exam-1", title: "高三一模" }] },
      csvFiles: { "成绩汇总": "考试,总分\r\n高三一模,625" },
      reflections: [
        {
          id: "n1",
          examName: "高三一模",
          authorName: "小芽",
          createdAt: "2026-12-11T10:00:00.000Z",
          content: "数学大题时间分配变稳了。",
        },
      ],
      attachments: [{ path: "高三一模/01-paper.bin", data: new Uint8Array([10, 20, 30, 40]) }],
    });

    const entries = await readZipEntries(archive.blob);
    expect(readZipText(entries, "manifest.json")).toContain('"schema_version": 2');
    expect(readZipText(entries, "data.json")).toContain("高三一模");
    expect(readZipText(entries, "csv/成绩汇总.csv")).toContain("625");
    expect([...entries.get("attachments/files/高三一模/01-paper.bin")!]).toEqual([10, 20, 30, 40]);
  });

  it("rejects corrupted CRC-32 or invalid ZIP buffers", async () => {
    const blob = await createZipBlob([{ path: "hello.txt", data: "hello world" }]);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const payload = new TextEncoder().encode("hello world");
    const idx = bytes.findIndex((_, i) => payload.every((b, j) => bytes[i + j] === b));
    expect(idx).toBeGreaterThan(-1);
    bytes[idx] ^= 0xff;

    await expect(readZipEntries(bytes)).rejects.toThrow(/CRC-32/);
    await expect(readZipEntries(new Uint8Array([1, 2, 3, 4]))).rejects.toThrow(/无效|不完整/);
  });

  it("rejects traversal paths hidden in central directory", async () => {
    const blob = await createZipBlob([{ path: "safe.txt", data: "ok" }]);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    // Patch 'safe.txt' (8 bytes) to '../a.txt' (8 bytes) inside both local & central directory headers
    const encoder = new TextEncoder();
    const evil = encoder.encode("../a.txt");
    const target = encoder.encode("safe.txt");
    for (let i = 0; i <= bytes.length - target.length; i += 1) {
      if (target.every((b, offset) => bytes[i + offset] === b)) {
        bytes.set(evil, i);
      }
    }

    await expect(readZipEntries(bytes)).rejects.toThrow(/Unsafe/);
  });
});
