import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { db } from "./db";
import { captureError } from "./monitoring";

export type HubspotLink = {
  contactId: string | null;
  companyId: string | null;
  dealId: string | null;
};

export type HubspotOwnership = { claimId: string };

export type HubspotLinkStore = {
  claim(key: string): Promise<HubspotOwnership | HubspotLink>;
  complete(key: string, claimId: string, patch: Partial<HubspotLink>): Promise<void>;
  release(key: string, claimId: string): Promise<void>;
  // Drop one saved id and take ownership, only if that id is still current.
  reopen(key: string, field: "companyId" | "dealId", currentId: string): Promise<HubspotOwnership | HubspotLink | null>;
};

const EMPTY_LINK: HubspotLink = { contactId: null, companyId: null, dealId: null };
const CLAIM_WAIT_MS = 8_000;
const STALE_CLAIM_MS = 60_000;

// Production was deployed before this table existed. Create it on first use
// so a demo request still becomes a deal without a separate schema push.
const HUBSPOT_LINK_TABLE = `
  CREATE TABLE IF NOT EXISTS "HubspotLink" (
    "key" TEXT NOT NULL,
    "claimId" TEXT NOT NULL,
    "contactId" TEXT,
    "companyId" TEXT,
    "dealId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "HubspotLink_pkey" PRIMARY KEY ("key")
  )
`;

let tableReady: Promise<void> | null = null;

export function ensureHubspotLinkTable(): Promise<void> {
  if (!tableReady) {
    tableReady = db
      .$executeRawUnsafe(HUBSPOT_LINK_TABLE)
      .then(() => undefined)
      .catch((error: unknown) => {
        tableReady = null;
        throw error;
      });
  }
  return tableReady;
}

export function isHubspotOwner(value: HubspotOwnership | HubspotLink): value is HubspotOwnership {
  return "claimId" in value;
}

type MemoryRow = HubspotLink & { claimId: string };

export function memoryHubspotLinkStore(): HubspotLinkStore {
  const rows = new Map<string, MemoryRow>();
  const waiters = new Map<string, Array<() => void>>();

  function wake(key: string) {
    const queued = waiters.get(key) ?? [];
    waiters.delete(key);
    for (const resolve of queued) resolve();
  }

  function linkOf(row: MemoryRow): HubspotLink {
    return { contactId: row.contactId, companyId: row.companyId, dealId: row.dealId };
  }

  return {
    async claim(key) {
      for (;;) {
        const existing = rows.get(key);
        if (!existing) {
          const claimId = randomUUID();
          rows.set(key, { ...EMPTY_LINK, claimId });
          return { claimId };
        }
        if (existing.companyId || existing.dealId || existing.contactId) return linkOf(existing);
        await new Promise<void>((resolve) => {
          const queue = waiters.get(key) ?? [];
          queue.push(resolve);
          waiters.set(key, queue);
        });
      }
    },
    async complete(key, claimId, patch) {
      const row = rows.get(key);
      if (!row || row.claimId !== claimId) {
        throw new Error(`HubSpot link ${key} is owned by a newer claim.`);
      }
      rows.set(key, { ...row, ...patch });
      wake(key);
    },
    async release(key, claimId) {
      const row = rows.get(key);
      if (!row || row.claimId !== claimId) return;
      if (row.dealId || row.companyId || row.contactId) return;
      rows.delete(key);
      wake(key);
    },
    async reopen(key, field, currentId) {
      const row = rows.get(key);
      if (!row || row[field] !== currentId) return row ? linkOf(row) : null;
      const claimId = randomUUID();
      rows.set(key, { ...row, [field]: null, claimId });
      return { claimId };
    },
  };
}

function rawPrismaHubspotLinkStore(): HubspotLinkStore {
  return {
    async claim(key) {
      const started = Date.now();
      for (;;) {
        const claimId = randomUUID();
        try {
          await db.hubspotLink.create({ data: { key, claimId } });
          return { claimId };
        } catch (error) {
          if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
        }
        while (Date.now() - started < CLAIM_WAIT_MS) {
          const row = await db.hubspotLink.findUnique({ where: { key } });
          if (!row) break;
          if (row.companyId || row.dealId || row.contactId) {
            return { contactId: row.contactId, companyId: row.companyId, dealId: row.dealId };
          }
          if (Date.now() - row.updatedAt.getTime() > STALE_CLAIM_MS) {
            const taken = await db.hubspotLink.updateMany({
              where: { key, updatedAt: row.updatedAt, dealId: null, companyId: null, contactId: null },
              data: { claimId, updatedAt: new Date() },
            });
            if (taken.count === 1) return { claimId };
          }
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
        if (Date.now() - started >= CLAIM_WAIT_MS) {
          const row = await db.hubspotLink.findUnique({ where: { key } });
          return {
            contactId: row?.contactId ?? null,
            companyId: row?.companyId ?? null,
            dealId: row?.dealId ?? null,
          };
        }
      }
    },
    async complete(key, claimId, patch) {
      const updated = await db.hubspotLink.updateMany({ where: { key, claimId }, data: patch });
      if (updated.count !== 1) throw new Error(`HubSpot link ${key} is owned by a newer claim.`);
    },
    async release(key, claimId) {
      await db.hubspotLink.deleteMany({
        where: { key, claimId, dealId: null, companyId: null, contactId: null },
      });
    },
    async reopen(key, field, currentId) {
      const claimId = randomUUID();
      const taken = await db.hubspotLink.updateMany({
        where: { key, [field]: currentId },
        data: { [field]: null, claimId },
      });
      if (taken.count === 1) return { claimId };
      const row = await db.hubspotLink.findUnique({ where: { key } });
      if (!row) return null;
      return { contactId: row.contactId, companyId: row.companyId, dealId: row.dealId };
    },
  };
}

export function prismaHubspotLinkStore(): HubspotLinkStore {
  const durable = rawPrismaHubspotLinkStore();
  const memory = memoryHubspotLinkStore();
  let useMemory = false;

  async function store(): Promise<HubspotLinkStore> {
    if (useMemory) return memory;
    try {
      await ensureHubspotLinkTable();
      return durable;
    } catch (error) {
      useMemory = true;
      await captureError(error, { scope: "hubspot-link-table" });
      return memory;
    }
  }

  return {
    async claim(key) {
      return (await store()).claim(key);
    },
    async complete(key, claimId, patch) {
      return (await store()).complete(key, claimId, patch);
    },
    async release(key, claimId) {
      return (await store()).release(key, claimId);
    },
    async reopen(key, field, currentId) {
      return (await store()).reopen(key, field, currentId);
    },
  };
}
