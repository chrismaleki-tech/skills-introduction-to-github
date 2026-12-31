import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { s3, storageBackend } from "../storage";
import type { VisibilityReport } from "./report";

export type Snapshot =
  | { state: "running"; startedAt: string }
  | { state: "complete"; report: VisibilityReport };

export interface Archive {
  read(month: string): Promise<{ snapshot: Snapshot; version: string } | null>;
  write(month: string, snapshot: Snapshot, version?: string): Promise<string | null>;
}

export function validMonth(month: string) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(month);
}

export function visibilityArchive(): Archive {
  if (storageBackend() !== "s3") throw new Error("Private storage required");
  const client = s3();
  const location = (month: string) => {
    if (!validMonth(month)) throw new Error("Invalid report month");
    return { Bucket: process.env.S3_BUCKET!, Key: `operations/visibility/${month}.json` };
  };

  return {
    async read(month) {
      try {
        const result = await client.send(new GetObjectCommand(location(month)));
        if (!result.Body || !result.ETag) throw new Error("Missing snapshot or version");
        const snapshot: Snapshot = JSON.parse(await result.Body.transformToString());
        return { snapshot, version: result.ETag };
      } catch (error) {
        if (error instanceof Error && error.name === "NoSuchKey") return null;
        throw error;
      }
    },
    async write(month, snapshot, version) {
      try {
        const result = await client.send(new PutObjectCommand({
          ...location(month),
          ...(version ? { IfMatch: version } : { IfNoneMatch: "*" }),
          Body: JSON.stringify(snapshot),
          ContentType: "application/json",
          CacheControl: "private, no-store",
        }));
        if (!result.ETag) throw new Error("No snapshot version returned");
        return result.ETag;
      } catch (error) {
        if (error instanceof Error && error.name === "PreconditionFailed") return null;
        throw error;
      }
    },
  };
}
