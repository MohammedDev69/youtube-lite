import { open, readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

export const ALLOWED_UPLOAD_EXTENSIONS: Record<string, "mp4" | "webm"> = {
  ".mp4": "mp4",
  ".m4v": "mp4",
  ".mov": "mp4",
  ".webm": "webm",
  ".mkv": "webm",
};

const ALLOWED_DECLARED_MIME = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "video/x-m4v",
  "video/x-matroska",
  "application/octet-stream",
  "",
]);

export const uploadFieldsSchema = z.object({
  title: z.string().trim().max(140).optional(),
  subtitleLanguage: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/)
    .max(20)
    .optional(),
  subtitleLabel: z.string().trim().max(40).optional(),
});

export type UploadFields = z.infer<typeof uploadFieldsSchema>;

export function validateDeclaredUpload(fileName: string, mimeType: string): "mp4" | "webm" {
  const extension = path.extname(fileName).toLowerCase();
  const container = ALLOWED_UPLOAD_EXTENSIONS[extension];
  if (!container) throw new Error("UNSUPPORTED_EXTENSION");
  if (!ALLOWED_DECLARED_MIME.has((mimeType ?? "").toLowerCase())) throw new Error("UNSUPPORTED_MIME");
  return container;
}

/** Reads the first bytes to confirm the file really is ISO-BMFF or Matroska/WebM. */
export async function sniffContainer(filePath: string): Promise<"mp4" | "webm" | null> {
  const handle = await open(filePath, "r");
  try {
    const buffer = Buffer.alloc(16);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead >= 8 && buffer.subarray(4, 8).toString("ascii") === "ftyp") return "mp4";
    if (bytesRead >= 4 && buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) {
      return "webm";
    }
    return null;
  } finally {
    await handle.close();
  }
}

export function sanitizeTitle(raw: string | undefined, fallbackFileName: string): string {
  const clean = (value: string) =>
    value
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 140);

  const provided = clean(raw ?? "");
  if (provided !== "") return provided;

  const base = path.basename(fallbackFileName, path.extname(fallbackFileName));
  const derived = clean(base.replace(/[-_]+/g, " "));
  return derived === "" ? "Untitled video" : derived;
}

export interface ValidatedSubtitle {
  buffer: Buffer;
  language: string;
  label: string;
}

export function validateSubtitleFile(
  file: { path: string; size: number; originalname: string },
  maxBytes: number,
  fields: UploadFields,
): Promise<ValidatedSubtitle> {
  return (async () => {
    if (!file.originalname.toLowerCase().endsWith(".vtt")) throw new Error("SUBTITLE_EXTENSION");
    if (file.size <= 0 || file.size > maxBytes) throw new Error("SUBTITLE_SIZE");
    const buffer = await readFile(file.path);
    const text = buffer.toString("utf8");
    if (text.includes("\uFFFD") || text.includes("\u0000")) throw new Error("SUBTITLE_ENCODING");
    const withoutBom = text.replace(/^\uFEFF/, "");
    if (!/^WEBVTT(?:[ \t\r\n]|$)/.test(withoutBom)) throw new Error("SUBTITLE_HEADER");
    return {
      buffer,
      language: fields.subtitleLanguage ?? "en",
      label: fields.subtitleLabel ?? "English",
    };
  })();
}