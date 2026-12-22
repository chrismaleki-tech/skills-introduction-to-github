import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const MAX_VIDEO_BYTES = 24_000_000;
const MAX_SOURCE_PIXELS = 4096 * 4096;
const MAX_FRAME_EDGE = 1280;
const MAX_FRAME_BYTES = 1_048_576;
const MAX_SAMPLES = 6;
const MAX_OCR_TEXT = 1000;
const PROCESS_TIMEOUT_MS = 4_000;
const OCR_TIMEOUT_MS = 6_000;
const TOTAL_TIMEOUT_MS = 25_000;

type VideoFrame = { buffer: Buffer; contentType: "image/jpeg"; timestampMs: number };
type Options = {
  ffmpegPath?: string;
  ffprobePath?: string;
  ocr?: (frame: VideoFrame & { signal: AbortSignal }) => string | Promise<string>;
};
type Demuxer = "mov" | "matroska";
type Probe = {
  format?: { start_time?: string; duration?: string };
  streams?: Array<{
    index: number; width: number; height: number; start_time?: string; duration?: string;
  }>;
};

/** Workers can opt in explicitly without spawning a process to check availability. */
export function isVideoEvidenceConfigured(env: Record<string, string | undefined> = process.env) {
  return Boolean(env.EROTA_FFMPEG_PATH?.trim() && env.EROTA_FFPROBE_PATH?.trim());
}

function ebmlVint(buffer: Buffer, offset: number, limit: number, keepMarker = false) {
  if (offset >= limit) return;
  const first = buffer[offset];
  if (!first) return;
  const width = Math.clz32(first) - 23;
  if (width > 4 || offset + width > limit) return;
  let value = keepMarker ? first : first & (0xff >> width);
  for (let i = 1; i < width; i++) value = value * 256 + buffer[offset + i];
  return { value, next: offset + width };
}

function isWebM(buffer: Buffer) {
  if (buffer.length < 5 || buffer.readUInt32BE(0) !== 0x1a45dfa3) return false;
  const header = ebmlVint(buffer, 4, buffer.length);
  if (!header || header.value > 4096 || header.next + header.value > buffer.length) return false;
  const end = header.next + header.value;
  for (let offset = header.next; offset < end;) {
    const id = ebmlVint(buffer, offset, end, true);
    if (!id) return false;
    const size = ebmlVint(buffer, id.next, end);
    if (!size || size.next + size.value > end) return false;
    if (id.value === 0x4282) return size.value === 4 && buffer.toString("latin1", size.next, size.next + 4) === "webm";
    offset = size.next + size.value;
  }
  return false;
}

function getDemuxer(buffer: Buffer, contentType: string): Demuxer {
  const mime = contentType.split(";", 1)[0].trim().toLowerCase();
  if (mime === "video/webm" && isWebM(buffer)) return "matroska";
  if (mime === "video/mp4" || mime === "video/quicktime") {
    // Legacy QuickTime files can start with a media or padding box instead of ftyp.
    const box = buffer.toString("latin1", 4, 8);
    const boxTypes = mime === "video/mp4" ? ["ftyp"] : ["ftyp", "moov", "mdat", "wide", "free", "skip"];
    if (buffer.length >= 8 && boxTypes.includes(box)) {
      const size = buffer.readUInt32BE(0);
      if (size === 1 && buffer.length >= 16) {
        const extendedSize = buffer.readBigUInt64BE(8);
        if (extendedSize >= BigInt(16) && extendedSize <= BigInt(buffer.length)) return "mov";
      } else if ((size >= 8 && size <= buffer.length) || (size === 0 && box === "mdat")) {
        return "mov";
      }
    }
  }
  throw new Error("Unsupported or mismatched video container; use MP4, MOV, or WebM.");
}

function inputArgs(demuxer: Demuxer) {
  return [
    "-protocol_whitelist", "file,pipe", "-f", demuxer,
    "-max_alloc", "67108864", "-max_streams", "32", "-max_pixels", String(MAX_SOURCE_PIXELS),
    "-probesize", "2000000", "-analyzeduration", "2000000", "-threads", "1",
    ...(demuxer === "mov" ? ["-enable_drefs", "0", "-use_absolute_path", "0"] : []),
  ];
}

async function mediaTool(
  executable: string, args: string[], deadline: number, maxBuffer: number, failMessage: string,
) {
  const timeout = Math.min(PROCESS_TIMEOUT_MS, Math.floor(deadline - performance.now()));
  if (timeout < 1) throw new Error("Video processing timed out.");
  try {
    return await run(executable, args, {
      shell: false, encoding: "buffer", maxBuffer, timeout, killSignal: "SIGKILL",
      env: { PATH: process.env.PATH, LANG: "C", NODE_ENV: process.env.NODE_ENV },
    });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "EACCES") {
      throw new Error("FFmpeg/FFprobe is unavailable; check EROTA_FFMPEG_PATH and EROTA_FFPROBE_PATH.");
    }
    // Never return child diagnostics containing paths or customer-controlled metadata.
    throw new Error(failMessage);
  }
}

function timestampLabel(timestampMs: number) {
  const minutes = Math.floor(timestampMs / 60_000);
  const seconds = Math.floor(timestampMs / 1000) % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(timestampMs % 1000).padStart(3, "0")}`;
}

async function recognize(frame: VideoFrame, ocr: NonNullable<Options["ocr"]>, deadline: number) {
  const timeout = Math.min(OCR_TIMEOUT_MS, Math.floor(deadline - performance.now()));
  if (timeout < 1) return { timedOut: true };
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(async () => {
        const text = (await ocr({ ...frame, signal: controller.signal }))
          .slice(0, MAX_OCR_TEXT * 2).replace(/\p{Cc}/gu, " ").trim().slice(0, MAX_OCR_TEXT);
        return { timedOut: false, text };
      }),
      new Promise<{ timedOut: true }>((resolve) => {
        timer = setTimeout(() => {
          resolve({ timedOut: true });
          controller.abort();
        }, timeout);
      }),
    ]);
  } catch {
    // OCR failure must not discard verified frame timestamps.
    return { timedOut: false };
  } finally {
    clearTimeout(timer);
  }
}

export async function extractVideoEvidence(
  { buffer, contentType }: { buffer: Buffer; contentType: string }, options: Options = {},
) {
  if (!buffer.length || buffer.length > MAX_VIDEO_BYTES) {
    throw new Error("Video must be between 1 and 24,000,000 bytes.");
  }
  const demuxer = getDemuxer(buffer, contentType);
  const ffprobe = options.ffprobePath ?? (process.env.EROTA_FFPROBE_PATH?.trim() || "ffprobe");
  const ffmpeg = options.ffmpegPath ?? (process.env.EROTA_FFMPEG_PATH?.trim() || "ffmpeg");
  const deadline = performance.now() + TOTAL_TIMEOUT_MS;
  const directory = await mkdtemp(join(tmpdir(), "erota-video-"));
  const path = join(directory, "input");
  const frames: VideoFrame[] = [];
  let durationMs: number;
  let width: number;
  let height: number;
  try {
    await writeFile(path, buffer, { flag: "wx", mode: 0o600 });
    const { stdout } = await mediaTool(ffprobe, [
      "-v", "error", ...inputArgs(demuxer), "-select_streams", "V:0",
      "-show_entries", "format=start_time,duration:stream=index,width,height,start_time,duration",
      "-of", "json", "-i", path,
    ], deadline, 64 * 1024, "Could not read the video container.");
    const probe = JSON.parse(stdout.toString("utf8")) as Probe;
    const stream = probe.streams?.[0];
    if (!stream || !Number.isInteger(stream.index) || stream.index < 0 ||
      !Number.isInteger(stream.width) || stream.width < 1 || stream.width > 8192 ||
      !Number.isInteger(stream.height) || stream.height < 1 || stream.height > 8192 ||
      stream.width * stream.height > MAX_SOURCE_PIXELS) {
      throw new Error("No supported video stream or video dimensions exceed the decoding limit.");
    }
    ({ width, height } = stream);
    const origin = Number(probe.format?.start_time);
    const start = Number.isFinite(origin) ? origin : 0;
    const streamStart = Number(stream.start_time);
    const first = Number.isFinite(streamStart) ? Math.max(0, streamStart - start) : 0;
    const streamDuration = Number(stream.duration);
    const end = Number.isFinite(streamDuration) && streamDuration > 0
      ? first + streamDuration : Number(probe.format?.duration);
    if (!Number.isFinite(end) || end <= first || end > Number.MAX_SAFE_INTEGER / 1000) {
      throw new Error("Could not determine the video duration.");
    }
    durationMs = Math.round(end * 1000);

    let frameError: unknown;
    for (let i = 0; i < MAX_SAMPLES && performance.now() < deadline; i++) {
      const target = first + (end - first) * (i / MAX_SAMPLES);
      try {
        const { stdout: image, stderr } = await mediaTool(ffmpeg, [
          "-hide_banner", "-nostdin", "-loglevel", "error", "-copyts", "-ss", target.toFixed(6),
          ...inputArgs(demuxer), "-i", path, "-map", `0:${stream.index}`, "-an", "-sn", "-dn",
          "-filter_threads", "1",
          // Print the decoded frame PTS without logging customer-supplied container metadata.
          "-vf", [
            `scale=w='min(iw,${MAX_FRAME_EDGE})':h='min(ih,${MAX_FRAME_EDGE})':force_original_aspect_ratio=decrease`,
            "metadata=mode=add:key=erota_sample:value=1",
            String.raw`metadata=mode=print:key=erota_sample:file=pipe\\\:2:direct=1`,
          ].join(","),
          "-frames:v", "1", "-threads", "1", "-c:v", "mjpeg", "-q:v", "3", "-f", "image2pipe", "pipe:1",
        ], deadline, MAX_FRAME_BYTES, "Could not decode a sampled video frame.");
        const log = stderr.toString("utf8");
        const pts = log.match(/^frame:0[ \t]+pts:[ \t]*-?\d+[ \t]+pts_time:(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)\r?\nerota_sample=1\r?$/im)?.[1];
        const elapsedMs = Math.round((Number(pts) - start) * 1000);
        if (image.length < 4 || image[0] !== 0xff || image[1] !== 0xd8 ||
          !Number.isSafeInteger(elapsedMs) || elapsedMs < 0 || elapsedMs > durationMs ||
          frames.some((frame) => frame.timestampMs === elapsedMs)) continue;
        frames.push({ buffer: image, contentType: "image/jpeg", timestampMs: elapsedMs });
      } catch (error) {
        frameError = error;
      }
    }
    if (!frames.length) throw frameError ?? new Error("No video frames could be sampled.");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }

  const samples = frames.sort((a, b) => a.timestampMs - b.timestampMs)
    .map(({ timestampMs }) => ({ timestampMs, text: "" }));
  if (options.ocr) {
    for (let i = 0; i < frames.length; i++) {
      const recognized = await recognize(frames[i], options.ocr, deadline);
      if (recognized.timedOut) break;
      samples[i].text = "text" in recognized ? recognized.text ?? "" : "";
    }
  }
  const captions = samples.filter(({ text }) => text)
    .map(({ timestampMs, text }) => `[${timestampLabel(timestampMs)}] ${text}`);
  return {
    text: captions.length
      ? `On-screen text from sampled video frames:\n${captions.join("\n")}`
      : `Video frames sampled at ${samples.map(({ timestampMs }) => timestampLabel(timestampMs)).join(", ")}.`,
    fields: {
      video: {
        durationMs, width, height,
        samples: samples.map(({ timestampMs, text }) => ({ timestampMs, ...(text ? { text } : {}) })),
      },
    },
  };
}
