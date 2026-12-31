import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { mkdir, readFile, stat, unlink, writeFile } from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";

/**
 * Durable audio storage.
 * - With S3/R2 env: stores as `s3:<key>` and reads via GetObject
 * - Without: local `uploads/` as `local:<relativePath>` (dev / demo only)
 */

function s3Configured() {
  return Boolean(
    process.env.S3_BUCKET &&
      process.env.S3_ACCESS_KEY_ID &&
      process.env.S3_SECRET_ACCESS_KEY,
  );
}

export function s3(): S3Client {
  return new S3Client({
    region: process.env.S3_REGION || "auto",
    endpoint: process.env.S3_ENDPOINT || undefined,
    forcePathStyle: Boolean(process.env.S3_ENDPOINT),
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY_ID!,
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY!,
    },
  });
}

export function storageBackend(): "s3" | "local" {
  return s3Configured() ? "s3" : "local";
}

export function audioObjectKey(orgId: string, ext: string) {
  return `orgs/${orgId}/calls/${randomUUID()}.${ext.replace(/^\./, "")}`;
}

export async function createAudioUpload(opts: {
  orgId: string;
  ext: string;
  contentType: string;
}) {
  if (!s3Configured()) throw new Error("Durable audio storage is not configured.");
  const key = audioObjectKey(opts.orgId, opts.ext);
  const command = new PutObjectCommand({
    Bucket: process.env.S3_BUCKET!,
    Key: key,
    ContentType: opts.contentType,
  });
  const uploadUrl = await getSignedUrl(s3(), command, { expiresIn: 10 * 60 });
  return { uploadUrl, audioRef: `s3:${key}` };
}

export async function storeAudio(opts: {
  orgId: string;
  ext: string;
  buffer: Buffer;
  contentType: string;
}): Promise<string> {
  const key = audioObjectKey(opts.orgId, opts.ext);

  if (s3Configured()) {
    await s3().send(
      new PutObjectCommand({
        Bucket: process.env.S3_BUCKET!,
        Key: key,
        Body: opts.buffer,
        ContentType: opts.contentType,
      }),
    );
    return `s3:${key}`;
  }

  const relative = path.join("uploads", path.basename(key));
  await mkdir(path.join(process.cwd(), "uploads"), { recursive: true });
  await writeFile(path.join(process.cwd(), relative), opts.buffer);
  return `local:${relative}`;
}

export async function deleteAudio(audioPath: string) {
  if (audioPath.startsWith("s3:")) {
    await s3().send(
      new DeleteObjectCommand({
        Bucket: process.env.S3_BUCKET!,
        Key: audioPath.slice(3),
      }),
    );
    return;
  }

  // Local files are development-only. Avoid accepting arbitrary filesystem paths.
  if (audioPath.startsWith("local:uploads/")) {
    const { unlink } = await import("fs/promises");
    await unlink(path.join(/* turbopackIgnore: true */ process.cwd(), audioPath.slice("local:".length))).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      },
    );
  }
}

export async function probeStorage() {
  if (!s3Configured()) return { ok: false, backend: "local" as const };
  await s3().send(
    new ListObjectsV2Command({
      Bucket: process.env.S3_BUCKET!,
      MaxKeys: 1,
    }),
  );
  return { ok: true, backend: "s3" as const };
}

export async function readAudio(audioPath: string): Promise<{ buffer: Buffer; ext: string }> {
  // Back-compat: bare relative paths from pre-Phase-0 uploads
  if (!audioPath.includes(":")) {
    const full = path.isAbsolute(audioPath)
      ? audioPath
      : path.join(/* turbopackIgnore: true */ process.cwd(), audioPath);
    return { buffer: await readFile(full), ext: path.extname(full) };
  }

  const [scheme, ...rest] = audioPath.split(":");
  const ref = rest.join(":");

  if (scheme === "s3") {
    const out = await s3().send(
      new GetObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: ref }),
    );
    const bytes = await out.Body?.transformToByteArray();
    if (!bytes) throw new Error("Empty object body");
    return { buffer: Buffer.from(bytes), ext: path.extname(ref) };
  }

  if (scheme === "local") {
    const full = path.join(/* turbopackIgnore: true */ process.cwd(), ref);
    return { buffer: await readFile(full), ext: path.extname(ref) };
  }

  throw new Error(`Unknown audio storage scheme: ${scheme}`);
}

export function customerAssetRef(orgId: string, id: string, backend = storageBackend()) {
  if (!/^[\w-]{1,120}$/.test(orgId) || !/^[\w-]{1,120}$/.test(id)) throw new Error("Invalid asset identity.");
  return `${backend}:orgs/${orgId}/customer-assets/${id}`;
}

function customerAssetLocation(ref: string, orgId: string) {
  const [backend, key, extra] = ref.split(":");
  const id = key?.split("/").at(-1);
  if (extra || !id || (backend !== "s3" && backend !== "local") || ref !== customerAssetRef(orgId, id, backend)) {
    throw new Error("Invalid customer asset reference.");
  }
  return { backend, key, local: path.join(/* turbopackIgnore: true */ process.cwd(), "uploads", key) };
}

export async function prepareCustomerAsset(orgId: string, id: string, length: number, contentType: string) {
  if (!s3Configured()) throw new Error("Durable customer asset storage is not configured.");
  const ref = customerAssetRef(orgId, id, "s3");
  const { key } = customerAssetLocation(ref, orgId);
  const uploadUrl = await getSignedUrl(s3(), new PutObjectCommand({
    Bucket: process.env.S3_BUCKET!, Key: key, ContentLength: length, ContentType: contentType,
  }), { expiresIn: 5 * 60, signableHeaders: new Set(["content-type", "content-length"]) });
  return { ref, uploadUrl };
}

export async function writeCustomerAsset(ref: string, orgId: string, buffer: Buffer, contentType: string) {
  const { backend, key, local } = customerAssetLocation(ref, orgId);
  if (backend === "s3") {
    await s3().send(new PutObjectCommand({
      Bucket: process.env.S3_BUCKET!, Key: key, Body: buffer, ContentType: contentType, ContentLength: buffer.length,
    }));
  } else {
    await mkdir(path.dirname(local), { recursive: true });
    await writeFile(local, buffer, { flag: "wx" });
  }
}

export async function verifyCustomerAsset(ref: string, orgId: string, length: number, contentType: string) {
  const { backend, key, local } = customerAssetLocation(ref, orgId);
  if (backend === "local") return (await stat(local)).size === length;
  const result = await s3().send(new HeadObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: key }));
  return result.ContentLength === length && result.ContentType === contentType;
}

export async function readCustomerAsset(ref: string, orgId: string, length: number, contentType: string) {
  const { backend, key, local } = customerAssetLocation(ref, orgId);
  if (backend === "local") {
    if ((await stat(local)).size !== length) throw new Error("Asset size changed.");
    return readFile(local);
  }
  const result = await s3().send(new GetObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: key }));
  if (result.ContentLength !== length || result.ContentType !== contentType || !result.Body) {
    throw new Error("Asset size or type changed.");
  }
  const bytes = await result.Body.transformToByteArray();
  if (bytes.length !== length) throw new Error("Asset size changed.");
  return Buffer.from(bytes);
}

export async function deleteCustomerAsset(ref: string, orgId: string) {
  const { backend, key, local } = customerAssetLocation(ref, orgId);
  if (backend === "s3") {
    await s3().send(new DeleteObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: key }));
  } else {
    await unlink(local).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
}
