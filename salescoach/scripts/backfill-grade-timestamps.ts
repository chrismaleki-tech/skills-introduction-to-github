/**
 * Correct stored coaching timestamps from the original transcript.
 *
 * Default is a dry run. Nothing is written unless --apply is passed.
 * This script does not call a grading model and does not change scores,
 * billing, usage, or transcript text.
 *
 * Dry run:
 *   npx tsx scripts/backfill-grade-timestamps.ts
 * Apply, after reviewing the summary:
 *   npx tsx scripts/backfill-grade-timestamps.ts --apply --backup ./timestamp-backfill-backup.json
 *
 * Rollback:
 *   npx tsx scripts/backfill-grade-timestamps.ts --rollback ./timestamp-backfill-backup.json
 *
 * A quote is updated only when its text matches exactly one turn in the same
 * session, or when its stored turn id belongs to that session. Ambiguous
 * matches are left unchanged and counted in the summary.
 */
import { writeFileSync, readFileSync } from "node:fs";
import { db } from "../src/lib/db";
import { parseDimensionScores, parseMessages, parseSegments } from "../src/lib/types";
import {
  normalizeMessages,
  quoteFromEvidence,
  resolveEvidence,
  turnsFromMessages,
  turnsFromSegments,
  type TimelineTurn,
} from "../src/lib/conversation-time";

interface BackupRow {
  gradeId: string;
  dimensionScoresJson: string;
}

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function turnsForGrade(grade: {
  callId: string | null;
  roleplayId: string | null;
}): Promise<TimelineTurn[] | null> {
  if (grade.roleplayId) {
    const session = await db.roleplaySession.findUnique({
      where: { id: grade.roleplayId },
      select: { messagesJson: true },
    });
    if (!session) return null;
    return turnsFromMessages(normalizeMessages(parseMessages(session.messagesJson)));
  }
  if (grade.callId) {
    const transcript = await db.transcript.findUnique({
      where: { callId: grade.callId },
      select: { segmentsJson: true },
    });
    if (!transcript) return null;
    return turnsFromSegments(parseSegments(transcript.segmentsJson));
  }
  return null;
}

async function rollback(path: string) {
  const rows = JSON.parse(readFileSync(path, "utf8")) as BackupRow[];
  for (const row of rows) {
    await db.grade.update({
      where: { id: row.gradeId },
      data: { dimensionScoresJson: row.dimensionScoresJson },
    });
  }
  console.log(JSON.stringify({ rolledBack: rows.length }));
}

async function main() {
  const rollbackPath = arg("--rollback");
  if (rollbackPath) {
    await rollback(rollbackPath);
    return;
  }

  const apply = process.argv.includes("--apply");
  const backupPath = arg("--backup");
  if (apply && !backupPath) {
    throw new Error("Refusing to apply without --backup <file>.");
  }

  const grades = await db.grade.findMany({
    select: { id: true, callId: true, roleplayId: true, dimensionScoresJson: true },
  });

  let examined = 0;
  let quotesCorrected = 0;
  let quotesUnchanged = 0;
  let quotesAmbiguous = 0;
  let gradesChanged = 0;
  const backup: BackupRow[] = [];
  const pending: { gradeId: string; dimensionScoresJson: string }[] = [];

  for (const grade of grades) {
    examined += 1;
    const turns = await turnsForGrade(grade);
    if (!turns) {
      quotesUnchanged += parseDimensionScores(grade.dimensionScoresJson).reduce((n, d) => n + d.quotes.length, 0);
      continue;
    }
    const dimensions = parseDimensionScores(grade.dimensionScoresJson);
    let changed = false;
    const next = dimensions.map((dimension) => ({
      ...dimension,
      quotes: dimension.quotes.map((quote) => {
        const resolved = resolveEvidence(turns, { turnId: quote.turnId, text: quote.text });
        if (!resolved) {
          const matches = turns.filter((turn) =>
            turn.text.toLowerCase().includes(quote.text.trim().toLowerCase()),
          );
          if (matches.length > 1) quotesAmbiguous += 1;
          else quotesUnchanged += 1;
          return quote;
        }
        const corrected = quoteFromEvidence({ ...resolved, text: quote.text || resolved.text });
        const same =
          quote.turnId === corrected.turnId &&
          quote.atMs === corrected.atMs &&
          quote.speaker === corrected.speaker;
        if (same) {
          quotesUnchanged += 1;
          return quote;
        }
        quotesCorrected += 1;
        changed = true;
        return { ...quote, ...corrected, text: quote.text || corrected.text };
      }),
    }));

    if (!changed) continue;
    gradesChanged += 1;
    backup.push({ gradeId: grade.id, dimensionScoresJson: grade.dimensionScoresJson });
    pending.push({ gradeId: grade.id, dimensionScoresJson: JSON.stringify(next) });
  }

  // Write the rollback file before any grade row changes.
  if (apply && backupPath) writeFileSync(backupPath, JSON.stringify(backup));
  if (apply) {
    for (const row of pending) {
      await db.grade.update({
        where: { id: row.gradeId },
        data: { dimensionScoresJson: row.dimensionScoresJson },
      });
    }
  }

  console.log(
    JSON.stringify({
      mode: apply ? "apply" : "dry-run",
      gradesExamined: examined,
      gradesChanged,
      quotesCorrected,
      quotesUnchanged,
      quotesAmbiguous,
    }),
  );
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : "Backfill failed");
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.$disconnect();
  });
