import { getDocumentProxy } from "unpdf";
import { FileEvidenceError, resolveProviders, type FileEvidenceProviders, type TranscriptPart } from "./media-providers";
import { readOfficeEvidence, type OfficePart } from "./office";

const MiB = 1024 * 1024;
const MAX_PDF_PAGES = 60;
const MAX_OCR_PAGES = 20;
const MAX_TEXT = 300_000;
const CHUNK_CHARS = 8_000;
const MAX_STORED_CHARS = 20_000;
const MAX_LOCATIONS = 40;
const MAX_SEGMENTS = 5_000;

const formats = {
  pdf: { mime: ["application/pdf"], maxBytes: 15 * MiB, family: "document" },
  docx: { mime: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"], maxBytes: 15 * MiB, family: "document" },
  xlsx: { mime: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"], maxBytes: 15 * MiB, family: "document" },
  txt: { mime: ["text/plain"], maxBytes: MiB, family: "document" },
  md: { mime: ["text/markdown", "text/plain"], maxBytes: MiB, family: "document" },
  csv: { mime: ["text/csv", "text/plain"], maxBytes: MiB, family: "document" },
  png: { mime: ["image/png"], maxBytes: 10 * MiB, family: "image" },
  jpg: { mime: ["image/jpeg"], maxBytes: 10 * MiB, family: "image" },
  webp: { mime: ["image/webp"], maxBytes: 10 * MiB, family: "image" },
  mp3: { mime: ["audio/mpeg", "audio/mp3"], maxBytes: 50 * MiB, family: "media" },
  aac: { mime: ["audio/aac"], maxBytes: 50 * MiB, family: "media" },
  wav: { mime: ["audio/wav", "audio/wave", "audio/x-wav"], maxBytes: 50 * MiB, family: "media" },
  flac: { mime: ["audio/flac", "audio/x-flac"], maxBytes: 50 * MiB, family: "media" },
  ogg: { mime: ["audio/ogg", "application/ogg"], maxBytes: 50 * MiB, family: "media" },
  m4a: { mime: ["audio/mp4", "audio/x-m4a", "audio/m4a"], maxBytes: 50 * MiB, family: "media" },
  mp4: { mime: ["video/mp4"], maxBytes: 50 * MiB, family: "media" },
  mov: { mime: ["video/quicktime"], maxBytes: 50 * MiB, family: "media" },
  webm: { mime: ["video/webm", "audio/webm"], maxBytes: 50 * MiB, family: "media" },
} as const;

type Format = keyof typeof formats;
type Location = { page?: number; sheet?: string; row?: number; endRow?: number;
  paragraph?: number; endParagraph?: number; startSec?: number; endSec?: number };
type Unit = Location & { engine: string; text: string };
export type FileEvidenceType = {
  format: Format;
  family: (typeof formats)[Format]["family"];
  contentType: string;
  maxBytes: number;
};

export type FileEvidenceInput = {
  buffer: Buffer;
  fileName: string;
  contentType: string;
  transcript?: string;
};
export type FileEvidenceResult = { text: string; fields?: Record<string, unknown> };

export function fileEvidenceType(fileName: string, contentType?: string): FileEvidenceType {
  const ext = /\.([a-z0-9]+)$/i.exec(fileName)?.[1]?.toLowerCase();
  const key = ext === "jpeg" ? "jpg" : ext;
  if (!key || !Object.hasOwn(formats, key)) throw new FileEvidenceError("unsupported", "Unsupported file evidence format.");
  const format = key as Format;
  const { mime, maxBytes, family } = formats[format];
  const declared = contentType?.split(";")[0].trim().toLowerCase();
  if (declared && declared !== "application/octet-stream" && !(mime as readonly string[]).includes(declared)) {
    throw new FileEvidenceError("invalid", "File extension and content type do not match.");
  }
  const canonicalType = format === "webm" && declared === "audio/webm" ? declared : mime[0];
  return { format, contentType: canonicalType, maxBytes, family };
}

export function fileEvidenceAvailability(options: FileEvidenceProviders = {}) {
  const providers = resolveProviders(options);
  return {
    providedTranscript: true as const,
    localDocuments: ["pdf", "docx", "xlsx", "txt", "md", "csv"] as const,
    ocr: Boolean(providers.ocr),
    transcription: Boolean(providers.transcribe),
  };
}

function isFormat(bytes: Uint8Array, format: Format): boolean {
  const head = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.byteLength, 64));
  const has = (value: string, offset = 0) => head.toString("latin1", offset, offset + value.length) === value;
  switch (format) {
    case "pdf": return has("%PDF-");
    case "docx": case "xlsx": return has("PK\x03\x04");
    case "png": return has("\x89PNG\r\n\x1a\n");
    case "jpg": return has("\xff\xd8\xff");
    case "webp": return has("RIFF") && has("WEBP", 8);
    case "wav": return has("RIFF") && has("WAVE", 8);
    case "flac": return has("fLaC");
    case "ogg": return has("OggS");
    case "aac": return head.length >= 7 && head[0] === 0xff && (head[1] & 0xf6) === 0xf0;
    case "mp3": return has("ID3") || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0);
    case "m4a": case "mp4": return head.length >= 12 && has("ftyp", 4);
    case "mov": return has("ftyp", 4) && (has("qt  ", 8) || head.includes("qt  ", 16));
    case "webm": return has("\x1a\x45\xdf\xa3") && head.includes("webm");
    case "txt": case "md": case "csv": return true;
  }
}

function tooMuchText(): never {
  throw new FileEvidenceError("too_large", "File exceeds its evidence text or segment limit.");
}

function pieces(text: string): string[] {
  // Cut on newline/space when possible; don't split UTF-16 surrogate pairs.
  const out: string[] = [];
  for (let cursor = 0; cursor < text.length;) {
    let end = Math.min(cursor + CHUNK_CHARS, text.length);
    if (end < text.length) {
      const softBreak = Math.max(text.lastIndexOf("\n", end), text.lastIndexOf(" ", end));
      if (softBreak > cursor + CHUNK_CHARS / 2) end = softBreak;
      else if (/[\uDC00-\uDFFF]/.test(text[end])) end--;
    }
    const piece = text.slice(cursor, end).trim();
    if (piece) out.push(piece);
    cursor = end;
  }
  return out;
}

function transcriptUnits(input: string | readonly TranscriptPart[], engine: string): Unit[] {
  const segments = typeof input === "string" ? [{ text: input }] : input;
  const units: Unit[] = [];
  let total = 0;
  let lastStart = -1;
  if (!Array.isArray(segments) || segments.length > MAX_SEGMENTS) tooMuchText();
  for (const segment of segments) {
    if (segment == null || typeof segment.text !== "string") {
      throw new FileEvidenceError("invalid", "Transcript contains an invalid segment.");
    }
    total += segment.text.length;
    if (total > MAX_TEXT) tooMuchText();
    const text = segment.text.trim();
    if (!text) continue;
    const { startSec, endSec } = segment;
    if (startSec === undefined && endSec === undefined) {
      units.push({ engine, text });
      continue;
    }
    if (typeof startSec !== "number" || typeof endSec !== "number" || !Number.isFinite(startSec) ||
        !Number.isFinite(endSec) || startSec < 0 || endSec < startSec || startSec < lastStart) {
      throw new FileEvidenceError("invalid", "Transcript timestamps are invalid or out of order.");
    }
    lastStart = startSec;
    const previous = units.at(-1);
    if (previous?.startSec !== undefined && previous.endSec !== undefined &&
        startSec - previous.endSec <= 5 && endSec - previous.startSec <= 60 &&
        previous.text.length + text.length + 1 <= CHUNK_CHARS) {
      previous.endSec = Math.max(previous.endSec, endSec);
      previous.text += `\n${text}`;
    } else {
      units.push({ engine, text, startSec, endSec });
    }
  }
  return units;
}

function providedTranscript(raw: string): string | TranscriptPart[] {
  if (typeof raw !== "string") throw new FileEvidenceError("invalid", "Provided transcript must be text.");
  if (raw.length > MAX_TEXT) tooMuchText();
  if (raw.trimStart().startsWith("[")) {
    try {
      const input: unknown = JSON.parse(raw);
      if (Array.isArray(input) && input.length && input.every((item) => typeof item?.text === "string")) {
        return input;
      }
    } catch {
      // Plain transcript text can also start with a timestamp in brackets.
    }
  }
  return raw;
}

async function ocrUnits(provider: NonNullable<FileEvidenceProviders["ocr"]>, bytes: Uint8Array,
  contentType: string, pages: number[]): Promise<Unit[]> {
  if (pages.length > MAX_OCR_PAGES) {
    throw new FileEvidenceError("too_large", "Split the PDF into files with at most 20 pages needing OCR.");
  }
  const results = await provider({ bytes, contentType, pages });
  if (!Array.isArray(results) || results.length !== pages.length) {
    throw new FileEvidenceError("provider", "OCR provider did not return every requested page.");
  }
  const requested = new Set(pages);
  return results.map((item) => {
    if (!item || !requested.delete(item.page) || typeof item.text !== "string") {
      throw new FileEvidenceError("provider", "OCR provider returned invalid page data.");
    }
    return { page: item.page, text: item.text, engine: "ocr" };
  });
}

async function pdfUnits(bytes: Uint8Array, ocr: FileEvidenceProviders["ocr"]) {
  const units: Unit[] = [];
  const missing: number[] = [];
  let textLength = 0;
  try {
    const pdf = await getDocumentProxy(new Uint8Array(bytes), {
      stopAtErrors: true, isImageDecoderSupported: false, disableFontFace: true,
    });
    try {
      if (pdf.numPages > MAX_PDF_PAGES) throw new FileEvidenceError("too_large", "File exceeds 60 PDF pages.");
      for (let page = 1; page <= pdf.numPages; page++) {
        const proxy = await pdf.getPage(page);
        const reader = proxy.streamTextContent().getReader();
        let text = "";
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            for (const atom of value.items) {
              if (!("str" in atom)) continue;
              textLength += atom.str.length + 1;
              if (textLength > MAX_TEXT) tooMuchText();
              if (atom.str || atom.hasEOL) text += atom.str + (atom.hasEOL ? "\n" : " ");
            }
          }
        } finally {
          await reader.cancel().catch(() => undefined);
          proxy.cleanup();
        }
        if (text.trim()) units.push({ page, text, engine: "pdf-text" });
        else missing.push(page);
      }
    } finally {
      await pdf.loadingTask.destroy();
    }
  } catch (error) {
    if (error instanceof FileEvidenceError) throw error;
    throw new FileEvidenceError("invalid", "Cannot read PDF evidence; the document is malformed or encrypted.");
  }
  if (missing.length && ocr) {
    const blank: number[] = [];
    for (const unit of await ocrUnits(ocr, bytes, "application/pdf", missing)) {
      if (unit.text.trim()) units.push(unit);
      else if (unit.page !== undefined) blank.push(unit.page);
    }
    return { units: units.sort((a, b) => (a.page ?? 0) - (b.page ?? 0)), pagesWithoutText: blank.length ? blank : undefined };
  }
  if (!units.length && missing.length) {
    throw new FileEvidenceError("unavailable", "This PDF has no text layer and OCR is not configured.");
  }
  return { units, pagesWithoutText: missing.length ? missing : undefined };
}

function officeUnits(parts: OfficePart[], format: "docx" | "xlsx"): Unit[] {
  const units: Unit[] = [];
  for (const part of parts) {
    const previous = units.at(-1);
    const text = part.row ? `Row ${part.row}: ${part.text}` : part.text;
    if (previous && previous.sheet === part.sheet && previous.text.length + text.length + 1 <= CHUNK_CHARS) {
      previous.text += `\n${text}`;
      if (part.row !== undefined) previous.endRow = part.row;
      if (part.paragraph !== undefined) previous.endParagraph = part.paragraph;
    } else {
      units.push({ ...part, text, engine: format });
    }
  }
  return units;
}

function citation(location: Location): string {
  const range = (start: number, end?: number) => end === undefined || start === end ? `${start}` : `${start}–${end}`;
  if (location.page !== undefined) return `Page ${location.page}`;
  if (location.sheet !== undefined && location.row !== undefined) {
    return `${location.sheet}, rows ${range(location.row, location.endRow)}`;
  }
  if (location.paragraph !== undefined) return `Paragraphs ${range(location.paragraph, location.endParagraph)}`;
  if (location.startSec !== undefined && location.endSec !== undefined) {
    return `${location.startSec}s–${location.endSec}s`;
  }
  return "";
}

/**
 * Pure job handler for a single approved source file. The worker must enforce
 * tenant-scoped object access before reading bytes. No object paths, arbitrary
 * remote access, or fake transcripts.
 */
export async function deriveFileEvidence(input: FileEvidenceInput, options: FileEvidenceProviders = {}): Promise<FileEvidenceResult> {
  const { fileName, buffer: bytes } = input;
  if (typeof fileName !== "string" || fileName.length > 255 || /[\u0000-\u001f/\\]/.test(fileName)) {
    throw new FileEvidenceError("invalid", "Invalid file evidence name.");
  }
  const file = fileEvidenceType(fileName, input.contentType);
  const providers = resolveProviders(options);
  let units: Unit[];
  let pagesWithoutText: number[] | undefined;
  if (input.transcript !== undefined) {
    if (file.family !== "media") throw new FileEvidenceError("invalid", "Only media files accept a provided transcript.");
    units = transcriptUnits(providedTranscript(input.transcript), "provided");
  } else {
    if (!(bytes instanceof Uint8Array) || !bytes.byteLength) {
      throw new FileEvidenceError("invalid", "File evidence has no bytes.");
    }
    if (bytes.byteLength > file.maxBytes) throw new FileEvidenceError("too_large", "File exceeds its approved format size.");
    if (!isFormat(bytes, file.format)) throw new FileEvidenceError("invalid", "File signature does not match its format.");
    if (file.format === "pdf") {
      ({ units, pagesWithoutText } = await pdfUnits(bytes, providers.ocr));
    } else if (file.format === "docx" || file.format === "xlsx") {
      try {
        units = officeUnits(await readOfficeEvidence(file.format, bytes), file.format);
      } catch {
        throw new FileEvidenceError("invalid", "Cannot read Office evidence; the file is malformed, encrypted, or exceeds extraction limits.");
      }
    } else if (file.format === "txt" || file.format === "md" || file.format === "csv") {
      try {
        units = [{ engine: "text", text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) }];
      } catch {
        throw new FileEvidenceError("invalid", "Text file must use UTF-8.");
      }
    } else if (file.family === "image") {
      if (!providers.ocr) throw new FileEvidenceError("unavailable", "OCR is not configured.");
      units = await ocrUnits(providers.ocr, bytes, file.contentType, [1]);
    } else {
      if (!providers.transcribe) throw new FileEvidenceError("unavailable", "Transcription is not configured; provide a transcript instead.");
      units = transcriptUnits(await providers.transcribe({ bytes, contentType: file.contentType }), "transcription");
    }
  }
  const locations: (Location & { engine: string; citation?: string })[] = [];
  const excerpts: string[] = [];
  let total = 0;
  let retained = 0;
  let truncated = false;
  for (const { text, ...location } of units) {
    total += text.length;
    if (total > MAX_TEXT) tooMuchText();
    if (text.includes("\0")) throw new FileEvidenceError("invalid", "File contains invalid evidence text.");
    const label = citation(location);
    for (const chunk of pieces(text)) {
      const prefix = label ? `[${label}]\n` : "";
      const remaining = MAX_STORED_CHARS - retained - (retained ? 2 : 0) - prefix.length;
      if (truncated || locations.length >= MAX_LOCATIONS || remaining < 2) {
        truncated = true;
        break;
      }
      let end = Math.min(chunk.length, remaining);
      if (/[\uDC00-\uDFFF]/.test(chunk[end] ?? "")) end--;
      const excerpt = prefix + chunk.slice(0, end).trimEnd();
      retained += (retained ? 2 : 0) + excerpt.length;
      excerpts.push(excerpt);
      locations.push({ ...location, ...(label ? { citation: label } : {}) });
      truncated = end < chunk.length;
    }
  }
  if (!excerpts.length) throw new FileEvidenceError("empty", "No usable evidence text was found in the file.");
  return {
    text: excerpts.join("\n\n"),
    fields: {
      fileName, format: file.format, mediaType: file.contentType, locations, truncated,
      ...(pagesWithoutText ? {
        pagesWithoutText: pagesWithoutText.slice(0, MAX_LOCATIONS),
        pagesWithoutTextCount: pagesWithoutText.length,
      } : {}),
    },
  };
}
