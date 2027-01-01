import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { visibleRecord, usableConnection } from "./access";
import { customerContextEnabled, parseObject, provisionedSource, shortText } from "./config";
import { deriveFileEvidence, fileEvidenceAvailability, fileEvidenceType } from "./imports";
import { fetchGongRecording } from "./providers";
import { invalidateBriefs, lockConnection, removeRecords } from "./records";
import { extractVideoEvidence, isVideoEvidenceConfigured } from "./video-evidence";
import { assertScope, ContextError, type Scope } from "./workspace";
import {
  customerAssetRef, deleteCustomerAsset, prepareCustomerAsset, readCustomerAsset, verifyCustomerAsset, writeCustomerAsset,
} from "../storage";

type Viewer = Parameters<typeof visibleRecord>[0];

export const MAX_INLINE_FILE = 4_000_000;
export const MAX_CUSTOMER_FILE = 24_000_000;
const MAX_TRANSCRIPT = 20_000;
function fileInfo(fileName: unknown, length: unknown, inline: boolean) {
  const name = shortText(fileName, 200);
  if (!name || /[/\\]/.test(name)) throw new ContextError("Choose a supported document, image, audio, or video file.");
  let format: ReturnType<typeof fileEvidenceType>;
  try { format = fileEvidenceType(name); }
  catch { throw new ContextError("Choose a supported document, image, audio, or video file."); }
  if (typeof length !== "number" || !Number.isSafeInteger(length) || length < 1
    || length > Math.min(format.maxBytes, inline ? MAX_INLINE_FILE : MAX_CUSTOMER_FILE)) throw new ContextError("Invalid file size.", 413);
  return { name, contentType: format.contentType, length };
}

export async function registerCustomerFile(
  db: PrismaClient, user: Viewer, scope: Scope, input: {
    name: unknown; bytes: unknown; connectionId: string; transcript?: unknown;
  }, buffer?: Buffer,
) {
  const { name, length, contentType } = fileInfo(input.name, input.bytes, !!buffer);
  if (buffer && buffer.length !== length) throw new ContextError("File size does not match.");
  const id = randomUUID();
  const presigned = buffer ? null : await prepareCustomerAsset(user.orgId, id, length, contentType);
  const objectRef = presigned?.ref ?? customerAssetRef(user.orgId, id);
  const job = await db.$transaction(async (tx) => {
    const source = await lockConnection(tx, user.orgId, input.connectionId);
    if (source?.provider !== "FILES" || !await tx.customerConnection.findFirst({
      where: { id: input.connectionId, ...usableConnection(user) },
    })) throw new ContextError("File source not found.", 404);
    await assertScope(tx, user, scope);
    return tx.customerFileJob.create({
      data: {
        id, objectRef, byteLength: length, fileName: name, contentType,
        transcript: shortText(input.transcript, MAX_TRANSCRIPT) || null, status: "UPLOADING",
        record: { create: {
          orgId: user.orgId, connectionId: source.id, kind: "EVIDENCE", externalId: id,
          title: name, accountId: scope.accountId, dealId: scope.dealId, contactId: scope.contactId,
          matchStatus: "MANUAL", occurredAt: new Date(), visibility: "SELLER",
        } },
      },
    });
  });
  if (!buffer) return { uploadId: job.id, uploadUrl: presigned!.uploadUrl, contentType };
  await writeCustomerAsset(objectRef, user.orgId, buffer, contentType);
  await finishCustomerFile(db, user, job.id);
  return { uploadId: job.id };
}

export async function finishCustomerFile(db: PrismaClient, user: Viewer, id: string) {
  const job = await db.customerFileJob.findFirst({ where: { id, orgId: user.orgId, record: visibleRecord(user) } });
  if (!job) throw new ContextError("Upload not found.", 404);
  if (["QUEUED", "PROCESSING", "READY"].includes(job.status)) return;
  if (job.status !== "UPLOADING" || !await verifyCustomerAsset(job.objectRef, user.orgId, job.byteLength, job.contentType).catch(() => false)) {
    throw new ContextError("Upload is missing or does not match the requested size or format.", 409);
  }
  const updated = await db.customerFileJob.updateMany({
    where: { id, orgId: user.orgId, status: "UPLOADING", record: visibleRecord(user) }, data: { status: "QUEUED" },
  });
  if (!updated.count) throw new ContextError("Upload is no longer available.", 409);
}

export async function registerGongMedia(db: PrismaClient, user: Viewer, recordId: string, media: "audio" | "video") {
  return db.$transaction(async (tx) => {
    const candidate = await tx.customerRecord.findFirst({
      where: { ...visibleRecord(user), id: recordId, parentId: null, matchStatus: { in: ["MATCHED", "MANUAL"] } },
    });
    if (!candidate?.accountId) throw new ContextError("Recording not available.", 404);
    const source = await lockConnection(tx, user.orgId, candidate.connectionId);
    const record = await tx.customerRecord.findFirst({
      where: { ...visibleRecord(user), id: recordId, parentId: null, matchStatus: { in: ["MATCHED", "MANUAL"] } },
    });
    if (!record?.accountId || source?.provider !== "GONG" || !provisionedSource(user.orgId, "GONG", source.credentialsKey)?.config.includeMedia) {
      throw new ContextError("Recording not available.", 404);
    }
    const fields = parseObject(record.fieldsJson);
    if (fields[media === "audio" ? "audioLinkProvided" : "videoLinkProvided"] !== true) {
      throw new ContextError("Gong did not expose this recording for processing.", 409);
    }
    const externalId = `${record.externalId}:derived-${media}`;
    const derivative = await tx.customerRecord.upsert({
      where: { connectionId_kind_externalId: { connectionId: source.id, kind: "EVIDENCE", externalId } },
      create: {
        orgId: user.orgId, connectionId: source.id, parentId: record.id, kind: "EVIDENCE", externalId,
        title: `Gong ${media}: ${record.title}`.slice(0, 220), occurredAt: record.occurredAt,
        sourceUrl: record.sourceUrl, visibility: "SELLER", matchStatus: "MANUAL",
        accountId: record.accountId, dealId: record.dealId, contactId: record.contactId,
      },
      update: {},
    });
    if (derivative.deletedAt) throw new ContextError("This derived recording was removed.", 409);
    return tx.customerFileJob.upsert({
      where: { recordId: derivative.id },
      create: {
        orgId: user.orgId, recordId: derivative.id, objectRef: "", byteLength: 0,
        fileName: `${media}.${media === "audio" ? "mp3" : "mp4"}`, contentType: media === "audio" ? "audio/mpeg" : "video/mp4",
        remoteMedia: media,
      },
      update: {},
      select: { id: true, status: true },
    });
  });
}

export async function processCustomerFile(db: PrismaClient, orgId: string, id: string, now = new Date()) {
  const job = await db.customerFileJob.findFirst({
    where: { id, orgId, record: { deletedAt: null, connection: { status: "READY", error: null } } },
    include: { record: { include: { parent: true, connection: { include: { org: { select: { slug: true } } } } } } },
  });
  if (!job || !customerContextEnabled(orgId, job.record.connection.org.slug)) return;
  const leaseId = randomUUID();
  const claimed = await db.customerFileJob.updateMany({
    where: { id, orgId, OR: [{ status: "QUEUED" }, { status: "PROCESSING", leaseExpiresAt: { lte: now } }] },
    data: { status: "PROCESSING", leaseId, leaseExpiresAt: new Date(now.getTime() + 5 * 60_000) },
  });
  if (!claimed.count) return;
  try {
    let input = { fileName: job.fileName, contentType: job.contentType, transcript: job.transcript ?? undefined };
    let buffer: Buffer;
    if (job.remoteMedia === "audio" || job.remoteMedia === "video") {
      const source = provisionedSource(orgId, "GONG", job.record.connection.credentialsKey);
      if (!source || !job.record.parent || job.record.parent.deletedAt) throw new Error("Recording no longer available.");
      const recording = await fetchGongRecording({
        ...source, since: job.createdAt.toISOString(), until: now.toISOString(),
      }, job.record.parent.externalId, job.remoteMedia);
      buffer = Buffer.from(recording.bytes);
      const extensions: Record<string, string> = {
        "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/mp4": "m4a", "audio/x-m4a": "m4a",
        "audio/aac": "aac", "audio/wav": "wav", "audio/x-wav": "wav", "audio/webm": "webm",
        "audio/ogg": "ogg", "audio/flac": "flac", "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov",
      };
      input = { fileName: `gong-recording.${extensions[recording.mime] ?? ""}`, contentType: recording.mime, transcript: undefined };
      const existing = await db.customerRecord.findMany({
        where: {
          orgId, connectionId: job.record.connectionId, deletedAt: null,
          externalId: { in: [`${job.record.parent.externalId}:buyer`, `${job.record.parent.externalId}:seller`] },
        },
        select: { text: true }, orderBy: { externalId: "asc" },
      });
      input.transcript = shortText(existing.map(({ text }) => text ?? "").filter(Boolean).join("\n"), MAX_TRANSCRIPT) || undefined;
    } else {
      buffer = await readCustomerAsset(job.objectRef, orgId, job.byteLength, job.contentType);
    }
    const speech = await deriveFileEvidence({ buffer, ...input }).catch((error: unknown) => {
      if (!input.contentType.startsWith("video/")) throw error;
      return null;
    });
    const visuals = input.contentType.startsWith("video/") && isVideoEvidenceConfigured()
      ? await extractVideoEvidence({ buffer, contentType: input.contentType }, {
        ocr: fileEvidenceAvailability().ocr ? async (image) =>
          (await deriveFileEvidence({ buffer: image.buffer, fileName: "frame.jpg", contentType: image.contentType })).text : undefined,
      }).catch(() => null)
      : null;
    const text = shortText([visuals?.text, speech?.text].filter(Boolean).join("\n\n"), 20_000);
    const fields = JSON.stringify({ ...(speech?.fields ?? {}), ...(visuals?.fields ?? {}) });
    if (!text && fields === "{}") throw new Error("No usable evidence found.");
    await db.$transaction(async (tx) => {
      const source = await lockConnection(tx, orgId, job.record.connectionId);
      if (!source || source.status !== "READY" || source.error) return;
      const updated = await tx.customerFileJob.updateMany({
        where: { id, orgId, leaseId, status: "PROCESSING", record: { deletedAt: null } },
        data: { status: "READY", leaseId: null, leaseExpiresAt: null, transcript: null },
      });
      if (!updated.count) return;
      await tx.customerRecord.update({
        where: { id: job.recordId },
        data: { text, fieldsJson: fields.length <= 16_000 ? fields : "{}", syncedAt: now },
      });
      await tx.customerConnection.update({ where: { id: source.id }, data: { lastSyncedAt: now } });
    });
  } catch {
    await db.customerFileJob.updateMany({
      where: { id, orgId, leaseId, status: "PROCESSING" },
      data: { status: "ERROR", leaseId: null, leaseExpiresAt: null, transcript: null },
    });
  }
}

export async function runCustomerFiles(db: PrismaClient, now = new Date()) {
  const jobs = await db.customerFileJob.findMany({
    where: {
      record: { deletedAt: null, connection: { status: "READY" } },
      OR: [{ status: "QUEUED" }, { status: "PROCESSING", leaseExpiresAt: { lte: now } }],
    },
    orderBy: { createdAt: "asc" }, take: 4, select: { id: true, orgId: true },
  });
  await Promise.all(jobs.map((job) => processCustomerFile(db, job.orgId, job.id, now)));
  return { processedFiles: jobs.length };
}

export async function retainCustomerContext(db: PrismaClient, orgId: string, before: Date, now: Date) {
  const staleUpload = new Date(now.getTime() - 15 * 60_000);
  const records = await db.customerRecord.findMany({
    where: { orgId, deletedAt: null, OR: [
      { connection: { status: "REVOKED" } },
      { kind: { in: ["EVIDENCE", "PIPELINE_EVENT"] }, OR: [{ occurredAt: { lt: before } }, { occurredAt: null, syncedAt: { lt: before } }] },
      { fileJob: { status: "UPLOADING", createdAt: { lt: staleUpload } } },
    ] },
    select: { id: true }, take: 100,
  });
  await db.$transaction(async (tx) => {
    await removeRecords(tx, orgId, records.map(({ id }) => id), now, true);
    await invalidateBriefs(tx, orgId, { createdAt: { lt: before } }, now);
  });

  // Wait beyond the presign lifetime so an unused link cannot recreate an
  // object after cleanup. Originals are temporary even on successful imports.
  const jobs = await db.customerFileJob.findMany({
    where: {
      orgId, objectRef: { not: "" }, status: { in: ["READY", "PURGE", "ERROR"] },
      createdAt: { lt: new Date(now.getTime() - 6 * 60_000) },
    },
    orderBy: { createdAt: "asc" }, take: 50,
  });
  let removed = 0;
  for (const job of jobs) {
    try { await deleteCustomerAsset(job.objectRef, orgId); }
    catch { continue; } // Leave the reference for the next cleanup pass.
    await db.customerFileJob.updateMany({ where: { id: job.id, orgId }, data: { objectRef: "", transcript: null } });
    removed++;
  }
  return { customerRecordsRemoved: records.length, customerOriginalsRemoved: removed };
}
