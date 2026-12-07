import { Prisma } from "@prisma/client";
import { db } from "./db";

export type HubspotLink = {
  contactId: string | null;
  companyId: string | null;
  dealId: string | null;
};

export type HubspotLinkStore = {
  claim(key: string): Promise<"owner" | HubspotLink>;
  complete(key: string, patch: Partial<HubspotLink>): Promise<void>;
  release(key: string): Promise<void>;
};

const EMPTY_LINK: HubspotLink = { contactId: null, companyId: null, dealId: null };
const CLAIM_WAIT_MS = 8_000;
const STALE_CLAIM_MS = 60_000;

export function memoryHubspotLinkStore(): HubspotLinkStore {
  const rows = new Map<string, HubspotLink>();
  const pending = new Set<string>();
  const waiters = new Map<string, Array<() => void>>();

  function wake(key: string) {
    for (const resolve of waiters.get(key) ?? []) resolve();
    waiters.delete(key);
  }

  return {
    async claim(key) {
      const existing = rows.get(key);
      if (!existing && !pending.has(key)) {
        pending.add(key);
        return "owner";
      }
      if (existing && (existing.companyId || existing.dealId || existing.contactId)) return { ...existing };
      await new Promise<void>((resolve) => {
        const queue = waiters.get(key) ?? [];
        queue.push(resolve);
        waiters.set(key, queue);
      });
      return { ...(rows.get(key) ?? EMPTY_LINK) };
    },
    async complete(key, patch) {
      rows.set(key, { ...(rows.get(key) ?? EMPTY_LINK), ...patch });
      pending.delete(key);
      wake(key);
    },
    async release(key) {
      if (!rows.has(key)) pending.delete(key);
      wake(key);
    },
  };
}

export function prismaHubspotLinkStore(): HubspotLinkStore {
  return {
    async claim(key) {
      try {
        await db.hubspotLink.create({ data: { key } });
        return "owner";
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
      }
      const started = Date.now();
      while (Date.now() - started < CLAIM_WAIT_MS) {
        const row = await db.hubspotLink.findUnique({ where: { key } });
        if (!row) return "owner";
        if (row.companyId || row.dealId || row.contactId) {
          return { contactId: row.contactId, companyId: row.companyId, dealId: row.dealId };
        }
        if (Date.now() - row.updatedAt.getTime() > STALE_CLAIM_MS) {
          const taken = await db.hubspotLink.updateMany({
            where: { key, updatedAt: row.updatedAt, dealId: null, companyId: null, contactId: null },
            data: { updatedAt: new Date() },
          });
          if (taken.count === 1) return "owner";
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      const row = await db.hubspotLink.findUnique({ where: { key } });
      return {
        contactId: row?.contactId ?? null,
        companyId: row?.companyId ?? null,
        dealId: row?.dealId ?? null,
      };
    },
    async complete(key, patch) {
      await db.hubspotLink.update({ where: { key }, data: patch });
    },
    async release(key) {
      await db.hubspotLink.deleteMany({
        where: { key, dealId: null, companyId: null, contactId: null },
      });
    },
  };
}
