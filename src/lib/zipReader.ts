import { crc32, sanitizeArchivePath } from "./export";

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_DIR_SIGNATURE = 0x02014b50;
const LOCAL_FILE_SIGNATURE = 0x04034b50;
const UTF8_FLAG = 0x0800;

async function toUint8Array(
  input: Blob | ArrayBuffer | Uint8Array,
): Promise<Uint8Array> {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  return new Uint8Array(await input.arrayBuffer());
}

function findEocdOffset(bytes: Uint8Array, view: DataView): number {
  const minOffset = Math.max(0, bytes.length - (22 + 0xffff));
  for (let offset = bytes.length - 22; offset >= minOffset; offset -= 1) {
    if (view.getUint32(offset, true) === EOCD_SIGNATURE) {
      const commentLen = view.getUint16(offset + 20, true);
      if (offset + 22 + commentLen === bytes.length) {
        return offset;
      }
    }
  }
  return -1;
}

async function inflateRawBytes(payload: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("当前浏览器不支持解压 DEFLATE 压缩格式，请使用未压缩备份或新版浏览器。");
  }
  const stream = new DecompressionStream("deflate-raw");
  const writer = stream.writable.getWriter();
  const copy = new Uint8Array(payload.byteLength);
  copy.set(payload);
  await writer.write(copy);
  await writer.close();

  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function decodeZipFileName(raw: Uint8Array, flags: number): string {
  const encoding = (flags & UTF8_FLAG) !== 0 ? "utf-8" : "utf-8";
  return new TextDecoder(encoding).decode(raw);
}

/**
 * Safely extracts files from a ZIP archive (supports STORE=0 and DEFLATE=8)
 * with traversal guards and CRC-32 verification.
 */
export async function readZipEntries(
  input: Blob | ArrayBuffer | Uint8Array,
): Promise<Map<string, Uint8Array>> {
  const bytes = await toUint8Array(input);
  if (bytes.length < 22) {
    throw new Error("ZIP 备份文件不完整或格式无效。");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = findEocdOffset(bytes, view);
  if (eocdOffset < 0) {
    throw new Error("无法在压缩包中找到 ZIP 目录索引，请确认选择的是有效的备份 ZIP。");
  }

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const centralDirSize = view.getUint32(eocdOffset + 12, true);
  const centralDirOffset = view.getUint32(eocdOffset + 16, true);
  if (centralDirOffset + centralDirSize > eocdOffset) {
    throw new Error("ZIP 目录索引长度异常，文件可能已损坏。");
  }

  const files = new Map<string, Uint8Array>();
  let cursor = centralDirOffset;

  for (let i = 0; i < entryCount; i += 1) {
    if (cursor + 46 > bytes.length || view.getUint32(cursor, true) !== CENTRAL_DIR_SIGNATURE) {
      throw new Error("ZIP 文件目录项校验失败，文件可能已损坏。");
    }

    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const expectedCrc = view.getUint32(cursor + 16, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);

    const rawName = bytes.slice(cursor + 46, cursor + 46 + nameLen);
    const entryName = decodeZipFileName(rawName, flags);
    cursor += 46 + nameLen + extraLen + commentLen;

    if (entryName.endsWith("/")) continue;

    if (entryName.startsWith("/") || /^[A-Za-z]:/.test(entryName)) {
      throw new Error(`Unsafe ZIP entry path: ${entryName}`);
    }
    const safePath = sanitizeArchivePath(entryName);

    if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== LOCAL_FILE_SIGNATURE) {
      throw new Error(`ZIP 条目 ${safePath} 本地文件头损坏。`);
    }

    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > bytes.length) {
      throw new Error(`ZIP 条目 ${safePath} 数据截断。`);
    }

    const compressedSlice = bytes.slice(dataStart, dataEnd);
    let content: Uint8Array;
    if (method === 0) {
      content = compressedSlice;
    } else if (method === 8) {
      content = await inflateRawBytes(compressedSlice);
    } else {
      throw new Error(`ZIP 条目 ${safePath} 使用了不支持的压缩方法 (${method})。`);
    }

    if (content.byteLength !== uncompressedSize) {
      throw new Error(`ZIP 条目 ${safePath} 解压后大小校验失败。`);
    }
    if (crc32(content) !== expectedCrc) {
      throw new Error(`ZIP 条目 ${safePath} CRC-32 校验失败，文件可能已损坏。`);
    }

    files.set(safePath, content);
  }

  return files;
}

export function readZipText(
  entries: ReadonlyMap<string, Uint8Array>,
  path: string,
): string | null {
  const bytes = entries.get(path);
  if (!bytes) return null;
  return new TextDecoder("utf-8").decode(bytes);
}
