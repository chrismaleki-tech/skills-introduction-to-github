import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { extractVideoEvidence, isVideoEvidenceConfigured } from "../customer-context/video-evidence";

const ffmpeg = process.env.EROTA_FFMPEG_PATH || "ffmpeg";
const ffprobe = process.env.EROTA_FFPROBE_PATH || "ffprobe";
const toolsMissing = ![ffmpeg, ffprobe].every((tool) => spawnSync(tool, ["-version"], { timeout: 2_000 }).status === 0);
const hasVp8 = !toolsMissing && spawnSync(ffmpeg, ["-hide_banner", "-encoders"], {
  timeout: 2_000, encoding: "utf8",
}).stdout?.includes(" libvpx ");

function ffmpegRun(args: string[], input?: Buffer) {
  return execFileSync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-nostdin", ...args], {
    input, timeout: 5_000,
  });
}

test("video extraction is opt-in for workers and validates input before starting tools", async () => {
  assert.equal(isVideoEvidenceConfigured({}), false);
  assert.equal(isVideoEvidenceConfigured({ EROTA_FFMPEG_PATH: "/usr/bin/ffmpeg" }), false);
  assert.equal(isVideoEvidenceConfigured({ EROTA_FFMPEG_PATH: " ", EROTA_FFPROBE_PATH: "ffprobe" }), false);
  assert.equal(isVideoEvidenceConfigured({ EROTA_FFMPEG_PATH: "ffmpeg", EROTA_FFPROBE_PATH: "ffprobe" }), true);
  const ffprobePath = "/missing/ffprobe";
  await assert.rejects(extractVideoEvidence({
    buffer: Buffer.alloc(24_000_001), contentType: "video/mp4",
  }, { ffprobePath }), /24,000,000 bytes/);
  await assert.rejects(extractVideoEvidence({
    buffer: Buffer.from("#EXTM3U\n"), contentType: "video/mp4",
  }, { ffprobePath }), /mismatched video container/);
  await assert.rejects(extractVideoEvidence({
    buffer: Buffer.from("000000186674797069736f6d0000000069736f6d6d703431", "hex"), contentType: "video/webm",
  }, { ffprobePath }), /mismatched video container/);
});

test("real MP4 fixture samples distinct visuals at observed, normalized frame timestamps", {
  skip: toolsMissing ? "FFmpeg and FFprobe are not installed" : false,
}, async () => {
  const directory = await mkdtemp(join(tmpdir(), "video-evidence-fixture-"));
  try {
    const path = join(directory, "three-slides.mp4");
    ffmpegRun([
      "-f", "lavfi", "-i", "color=red:s=1360x768:r=2:d=2",
      "-f", "lavfi", "-i", "color=lime:s=1360x768:r=2:d=2",
      "-f", "lavfi", "-i", "color=blue:s=1360x768:r=2:d=3",
      "-filter_complex_threads", "1", "-filter_complex", "[0:v][1:v][2:v]concat=n=3:v=1:a=0",
      "-threads", "1", "-c:v", "mpeg4", "-g", "4", "-output_ts_offset", "2", path,
    ]);
    const input = { buffer: readFileSync(path), contentType: "video/mp4; codecs=mp4v" };
    const before = (await readdir(tmpdir())).filter((name) => name.startsWith("erota-video-"));
    const evidence = await extractVideoEvidence(input, {
      ffmpegPath: ffmpeg, ffprobePath: ffprobe,
      // Identify the fixture slides by decoded pixels, not the requested time.
      // Production OCR uses the same JPEG callback; no provider credentials needed.
      ocr({ buffer, contentType, signal }) {
        assert.equal(contentType, "image/jpeg");
        assert.equal(signal.aborted, false);
        assert.ok(buffer.length < 1_048_576);
        const dimensions = execFileSync(ffprobe, [
          "-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0:s=x", "-i", "pipe:0",
        ], { input: buffer, timeout: 2_000, encoding: "utf8" }).trim();
        assert.equal(dimensions, "1280x723");
        const rgb = ffmpegRun([
          "-threads", "1", "-i", "pipe:0", "-filter_threads", "1",
          "-vf", "scale=1:1,format=rgb24", "-threads", "1", "-f", "rawvideo", "pipe:1",
        ], buffer);
        assert.equal(rgb.length, 3);
        const [red, green, blue] = rgb;
        if (red > 200 && green < 30 && blue < 30) return "Pricing";
        if (red < 30 && green > 200 && blue < 30) return "Implementation";
        if (red < 30 && green < 30 && blue > 200) return "Next steps";
        assert.fail(`Unrecognized fixture pixel: ${[...rgb]}`);
      },
    });
    assert.deepEqual(evidence.fields.video, {
      durationMs: 7000, width: 1360, height: 768,
      samples: [
        { timestampMs: 0, text: "Pricing" },
        { timestampMs: 1500, text: "Pricing" },
        { timestampMs: 2500, text: "Implementation" },
        { timestampMs: 3500, text: "Implementation" },
        { timestampMs: 5000, text: "Next steps" },
        { timestampMs: 6000, text: "Next steps" },
      ],
    });
    assert.match(evidence.text, /\[00:02.500\] Implementation/);
    assert.match(evidence.text, /\[00:06.000\] Next steps/);
    assert.deepEqual((await readdir(tmpdir())).filter((name) => name.startsWith("erota-video-")), before);
    await assert.rejects(extractVideoEvidence(input, { ffprobePath: join(directory, "missing") }), /FFmpeg\/FFprobe is unavailable/);
    assert.deepEqual((await readdir(tmpdir())).filter((name) => name.startsWith("erota-video-")), before);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("MOV frame evidence survives OCR failures and audio-only MP4 is rejected", {
  skip: toolsMissing ? "FFmpeg and FFprobe are not installed" : false,
}, async () => {
  const video = ffmpegRun([
    "-f", "lavfi", "-i", "color=blue:s=64x64:r=1:d=1", "-threads", "1", "-c:v", "mpeg4",
    "-movflags", "frag_keyframe+empty_moov", "-f", "mov", "pipe:1",
  ]);
  const evidence = await extractVideoEvidence({ buffer: video, contentType: "video/quicktime" }, {
    ffmpegPath: ffmpeg, ffprobePath: ffprobe,
    ocr() { throw new Error("Cannot reach OCR provider"); },
  });
  assert.deepEqual(evidence.fields.video.samples, [{ timestampMs: 0 }]);
  assert.equal(evidence.text, "Video frames sampled at 00:00.000.");
  const audio = ffmpegRun([
    "-f", "lavfi", "-i", "sine=r=8000:d=1", "-threads", "1", "-c:a", "aac",
    "-movflags", "frag_keyframe+empty_moov", "-f", "mp4", "pipe:1",
  ]);
  await assert.rejects(extractVideoEvidence({ buffer: audio, contentType: "video/mp4" }, {
    ffmpegPath: ffmpeg, ffprobePath: ffprobe,
  }), /No supported video stream/);
});

test("WebM evidence works without OCR and rejects Matroska mislabeled as WebM", {
  skip: !hasVp8 ? "FFmpeg with the VP8 encoder and FFprobe are not installed" : false,
}, async () => {
  const directory = await mkdtemp(join(tmpdir(), "video-evidence-webm-"));
  try {
    const path = join(directory, "slide.webm");
    const args = ["-f", "lavfi", "-i", "color=blue:s=64x64:r=3:d=1", "-threads", "1", "-c:v", "libvpx"];
    ffmpegRun([...args, path]);
    const evidence = await extractVideoEvidence({ buffer: readFileSync(path), contentType: "video/webm" }, {
      ffmpegPath: ffmpeg, ffprobePath: ffprobe,
    });
    assert.deepEqual(evidence.fields.video.samples, [
      { timestampMs: 0 }, { timestampMs: 333 }, { timestampMs: 667 },
    ]);
    const matroska = ffmpegRun([...args, "-f", "matroska", "pipe:1"]);
    await assert.rejects(extractVideoEvidence({ buffer: matroska, contentType: "video/webm" }), /mismatched video container/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
