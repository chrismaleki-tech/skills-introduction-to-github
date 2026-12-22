import { after, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { currentUser } from "@/lib/session";
import { checkRateLimit } from "@/lib/rate-limit";
import { customerContextEnabled, object, shortText } from "@/lib/customer-context/config";
import {
  finishCustomerFile, MAX_INLINE_FILE, processCustomerFile, registerCustomerFile, registerGongMedia,
} from "@/lib/customer-context/files";
import { ContextError, readScope } from "@/lib/customer-context/workspace";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

function json(value: unknown, status: number) {
  return NextResponse.json(value, { status, headers: { "Cache-Control": "no-store" } });
}

async function boundedRequest(req: Request, limit: number) {
  const reader = req.body?.getReader();
  if (!reader) throw new ContextError("File request body required.");
  let bytes = 0;
  const parts: Buffer[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > limit) {
      await reader.cancel();
      throw new ContextError("Use direct storage upload for files over 4 MB.", 413);
    }
    parts.push(Buffer.from(value));
  }
  return Buffer.concat(parts);
}

export async function POST(req: Request) {
  try {
    const user = await currentUser();
    if (user.removedAt || !customerContextEnabled(user.orgId, user.org.slug)) return json({ error: "Not found." }, 404);
    const limit = await checkRateLimit({ scope: "customer-files", identity: user.id, limit: 30, windowSeconds: 60 });
    if (!limit.allowed) return json({ error: "Too many uploads. Try again shortly." }, 429);
    const contentType = req.headers.get("content-type") ?? "";
    if (contentType.startsWith("application/json")) {
      let input;
      try { input = object(JSON.parse((await boundedRequest(req, 60_000)).toString("utf8"))); }
      catch (error) {
        if (error instanceof ContextError) throw error;
        throw new ContextError("Invalid upload request.");
      }
      if (input.action === "prepare") {
        const upload = await registerCustomerFile(db, user, readScope(input), {
          name: input.name, bytes: input.bytes, connectionId: shortText(input.connectionId, 120), transcript: input.transcript,
        });
        return json(upload, 201);
      }
      if (input.action === "finish") {
        const uploadId = shortText(input.uploadId, 120);
        await finishCustomerFile(db, user, uploadId);
        after(() => processCustomerFile(db, user.orgId, uploadId));
        return json({ uploadId, status: "QUEUED" }, 202);
      }
      if (input.action === "deriveGong") {
        if (input.media !== "audio" && input.media !== "video") throw new ContextError("Choose Gong audio or video.");
        const job = await registerGongMedia(db, user, shortText(input.recordId, 120), input.media);
        after(() => processCustomerFile(db, user.orgId, job.id));
        return json({ uploadId: job.id, status: job.status }, 202);
      }
      throw new ContextError("Unknown upload action.");
    }
    if (!contentType.startsWith("multipart/form-data")) throw new ContextError("Choose a file to upload.");
    const body = await boundedRequest(req, MAX_INLINE_FILE + 60_000);
    const form = await new Request(req.url, {
      method: "POST", headers: { "Content-Type": contentType }, body: new Uint8Array(body),
    }).formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new ContextError("Choose a file to upload.");
    const result = await registerCustomerFile(db, user, readScope(Object.fromEntries(form)), {
      connectionId: shortText(form.get("connectionId"), 120), transcript: form.get("transcript"),
      name: file.name, bytes: file.size,
    }, Buffer.from(await file.arrayBuffer()));
    after(() => processCustomerFile(db, user.orgId, result.uploadId));
    return json({ ...result, status: "QUEUED" }, 202);
  } catch (error) {
    return error instanceof ContextError
      ? json({ error: error.message }, error.status)
      : json({ error: "Erota could not prepare this file. Check the file format and storage setup." }, 500);
  }
}
