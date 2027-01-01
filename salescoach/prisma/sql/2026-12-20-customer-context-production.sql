-- Production customer-context migration for database neondb.
-- Additive DDL for the customer workspace, source records, and private briefs.
-- Run this once in Neon, with the production branch selected and the database
-- dropdown set to neondb, after a backup of neondb exists.
-- The guard and the schema changes are one statement. A different database
-- aborts before any column or table is added.
-- Do not run prisma db push. This script does not update or delete customer rows.
-- Apply this before deploying the matching app commit. Existing role-play rows
-- keep a null customerBriefId.

DO $migration$
BEGIN
  IF current_database() IS DISTINCT FROM 'neondb' THEN
    RAISE EXCEPTION
      'Refusing to run: selected database is "%", expected neondb',
      current_database();
  END IF;

  EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS "User_orgId_id_key" ON "User"("orgId", "id")';
  EXECUTE 'ALTER TABLE "RoleplaySession" ADD COLUMN IF NOT EXISTS "customerBriefId" TEXT';

  EXECUTE $sql$
    CREATE TABLE IF NOT EXISTS "CustomerConnection" (
      "id" TEXT NOT NULL,
      "orgId" TEXT NOT NULL,
      "name" TEXT NOT NULL,
      "provider" TEXT NOT NULL,
      "credentialsKey" TEXT,
      "namespace" TEXT NOT NULL DEFAULT 'primary',
      "status" TEXT NOT NULL DEFAULT 'READY',
      "lastSyncedAt" TIMESTAMP(3),
      "error" TEXT,
      "windowStart" TIMESTAMP(3),
      "windowEnd" TIMESTAMP(3),
      "cursor" TEXT,
      "leaseId" TEXT,
      "leaseExpiresAt" TIMESTAMP(3),
      "nextAttemptAt" TIMESTAMP(3),
      "failures" INTEGER NOT NULL DEFAULT 0,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "CustomerConnection_pkey" PRIMARY KEY ("id")
    )
  $sql$;

  EXECUTE $sql$
    CREATE TABLE IF NOT EXISTS "CustomerConnectionGrant" (
      "orgId" TEXT NOT NULL,
      "connectionId" TEXT NOT NULL,
      "userId" TEXT NOT NULL,
      CONSTRAINT "CustomerConnectionGrant_pkey" PRIMARY KEY ("connectionId", "userId")
    )
  $sql$;

  EXECUTE $sql$
    CREATE TABLE IF NOT EXISTS "CustomerEntity" (
      "id" TEXT NOT NULL,
      "orgId" TEXT NOT NULL,
      "namespace" TEXT NOT NULL,
      "system" TEXT NOT NULL,
      "kind" TEXT NOT NULL,
      "externalId" TEXT NOT NULL,
      CONSTRAINT "CustomerEntity_pkey" PRIMARY KEY ("id")
    )
  $sql$;

  EXECUTE $sql$
    CREATE TABLE IF NOT EXISTS "CustomerRecord" (
      "id" TEXT NOT NULL,
      "orgId" TEXT NOT NULL,
      "connectionId" TEXT NOT NULL,
      "kind" TEXT NOT NULL,
      "externalId" TEXT NOT NULL,
      "title" TEXT NOT NULL,
      "fieldsJson" TEXT NOT NULL DEFAULT '{}',
      "text" TEXT,
      "sourceUrl" TEXT,
      "visibility" TEXT NOT NULL DEFAULT 'SELLER',
      "refsJson" TEXT NOT NULL DEFAULT '[]',
      "occurredAt" TIMESTAMP(3),
      "sourceUpdatedAt" TIMESTAMP(3),
      "sourceCheckedAt" TIMESTAMP(3),
      "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "deletedAt" TIMESTAMP(3),
      "suppressResync" BOOLEAN NOT NULL DEFAULT false,
      "manualRequired" BOOLEAN NOT NULL DEFAULT false,
      "matchStatus" TEXT NOT NULL DEFAULT 'UNMATCHED',
      "accountId" TEXT,
      "dealId" TEXT,
      "contactId" TEXT,
      "parentId" TEXT,
      CONSTRAINT "CustomerRecord_pkey" PRIMARY KEY ("id")
    )
  $sql$;

  EXECUTE $sql$
    CREATE TABLE IF NOT EXISTS "CustomerBrief" (
      "id" TEXT NOT NULL,
      "orgId" TEXT NOT NULL,
      "userId" TEXT NOT NULL,
      "scenarioId" TEXT NOT NULL,
      "title" TEXT NOT NULL,
      "objective" TEXT NOT NULL,
      "buyerJson" TEXT NOT NULL,
      "sellerJson" TEXT NOT NULL,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "invalidatedAt" TIMESTAMP(3),
      CONSTRAINT "CustomerBrief_pkey" PRIMARY KEY ("id")
    )
  $sql$;

  EXECUTE $sql$
    CREATE TABLE IF NOT EXISTS "CustomerBriefEvidence" (
      "orgId" TEXT NOT NULL,
      "briefId" TEXT NOT NULL,
      "recordId" TEXT NOT NULL,
      CONSTRAINT "CustomerBriefEvidence_pkey" PRIMARY KEY ("briefId", "recordId")
    )
  $sql$;

  EXECUTE $sql$
    CREATE TABLE IF NOT EXISTS "CustomerFileJob" (
      "id" TEXT NOT NULL,
      "orgId" TEXT NOT NULL,
      "recordId" TEXT NOT NULL,
      "objectRef" TEXT NOT NULL,
      "fileName" TEXT NOT NULL,
      "contentType" TEXT NOT NULL,
      "status" TEXT NOT NULL DEFAULT 'QUEUED',
      "transcript" TEXT,
      "byteLength" INTEGER NOT NULL,
      "remoteMedia" TEXT,
      "leaseId" TEXT,
      "leaseExpiresAt" TIMESTAMP(3),
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "CustomerFileJob_pkey" PRIMARY KEY ("id")
    )
  $sql$;

  EXECUTE 'CREATE INDEX IF NOT EXISTS "CustomerConnection_status_nextAttemptAt_idx" ON "CustomerConnection"("status", "nextAttemptAt")';
  EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS "CustomerConnection_orgId_id_key" ON "CustomerConnection"("orgId", "id")';
  EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS "CustomerConnection_orgId_credentialsKey_key" ON "CustomerConnection"("orgId", "credentialsKey")';
  EXECUTE 'CREATE INDEX IF NOT EXISTS "CustomerConnectionGrant_orgId_userId_idx" ON "CustomerConnectionGrant"("orgId", "userId")';
  EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS "CustomerEntity_orgId_id_key" ON "CustomerEntity"("orgId", "id")';
  EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS "CustomerEntity_orgId_namespace_system_kind_externalId_key" ON "CustomerEntity"("orgId", "namespace", "system", "kind", "externalId")';
  EXECUTE 'CREATE INDEX IF NOT EXISTS "CustomerRecord_orgId_accountId_dealId_contactId_idx" ON "CustomerRecord"("orgId", "accountId", "dealId", "contactId")';
  EXECUTE 'CREATE INDEX IF NOT EXISTS "CustomerRecord_orgId_matchStatus_kind_idx" ON "CustomerRecord"("orgId", "matchStatus", "kind")';
  EXECUTE 'CREATE INDEX IF NOT EXISTS "CustomerRecord_connectionId_sourceCheckedAt_idx" ON "CustomerRecord"("connectionId", "sourceCheckedAt")';
  EXECUTE 'CREATE INDEX IF NOT EXISTS "CustomerRecord_orgId_parentId_idx" ON "CustomerRecord"("orgId", "parentId")';
  EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS "CustomerRecord_orgId_id_key" ON "CustomerRecord"("orgId", "id")';
  EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS "CustomerRecord_connectionId_kind_externalId_key" ON "CustomerRecord"("connectionId", "kind", "externalId")';
  EXECUTE 'CREATE INDEX IF NOT EXISTS "CustomerBrief_orgId_userId_createdAt_idx" ON "CustomerBrief"("orgId", "userId", "createdAt")';
  EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS "CustomerBrief_orgId_id_key" ON "CustomerBrief"("orgId", "id")';
  EXECUTE 'CREATE INDEX IF NOT EXISTS "CustomerBriefEvidence_orgId_recordId_idx" ON "CustomerBriefEvidence"("orgId", "recordId")';
  EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS "CustomerFileJob_recordId_key" ON "CustomerFileJob"("recordId")';
  EXECUTE 'CREATE INDEX IF NOT EXISTS "CustomerFileJob_status_leaseExpiresAt_idx" ON "CustomerFileJob"("status", "leaseExpiresAt")';
  EXECUTE 'CREATE INDEX IF NOT EXISTS "CustomerFileJob_orgId_createdAt_idx" ON "CustomerFileJob"("orgId", "createdAt")';
  EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS "CustomerFileJob_orgId_recordId_key" ON "CustomerFileJob"("orgId", "recordId")';
  EXECUTE 'CREATE INDEX IF NOT EXISTS "RoleplaySession_orgId_customerBriefId_idx" ON "RoleplaySession"("orgId", "customerBriefId")';

  BEGIN
    EXECUTE 'ALTER TABLE "RoleplaySession" ADD CONSTRAINT "RoleplaySession_orgId_customerBriefId_fkey" FOREIGN KEY ("orgId", "customerBriefId") REFERENCES "CustomerBrief"("orgId", "id") ON DELETE RESTRICT ON UPDATE CASCADE';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    EXECUTE 'ALTER TABLE "CustomerConnection" ADD CONSTRAINT "CustomerConnection_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Org"("id") ON DELETE RESTRICT ON UPDATE CASCADE';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    EXECUTE 'ALTER TABLE "CustomerConnectionGrant" ADD CONSTRAINT "CustomerConnectionGrant_orgId_connectionId_fkey" FOREIGN KEY ("orgId", "connectionId") REFERENCES "CustomerConnection"("orgId", "id") ON DELETE CASCADE ON UPDATE CASCADE';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    EXECUTE 'ALTER TABLE "CustomerConnectionGrant" ADD CONSTRAINT "CustomerConnectionGrant_orgId_userId_fkey" FOREIGN KEY ("orgId", "userId") REFERENCES "User"("orgId", "id") ON DELETE CASCADE ON UPDATE CASCADE';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    EXECUTE 'ALTER TABLE "CustomerEntity" ADD CONSTRAINT "CustomerEntity_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Org"("id") ON DELETE RESTRICT ON UPDATE CASCADE';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    EXECUTE 'ALTER TABLE "CustomerRecord" ADD CONSTRAINT "CustomerRecord_orgId_connectionId_fkey" FOREIGN KEY ("orgId", "connectionId") REFERENCES "CustomerConnection"("orgId", "id") ON DELETE RESTRICT ON UPDATE CASCADE';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    EXECUTE 'ALTER TABLE "CustomerRecord" ADD CONSTRAINT "CustomerRecord_orgId_accountId_fkey" FOREIGN KEY ("orgId", "accountId") REFERENCES "CustomerEntity"("orgId", "id") ON DELETE RESTRICT ON UPDATE CASCADE';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    EXECUTE 'ALTER TABLE "CustomerRecord" ADD CONSTRAINT "CustomerRecord_orgId_dealId_fkey" FOREIGN KEY ("orgId", "dealId") REFERENCES "CustomerEntity"("orgId", "id") ON DELETE RESTRICT ON UPDATE CASCADE';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    EXECUTE 'ALTER TABLE "CustomerRecord" ADD CONSTRAINT "CustomerRecord_orgId_contactId_fkey" FOREIGN KEY ("orgId", "contactId") REFERENCES "CustomerEntity"("orgId", "id") ON DELETE RESTRICT ON UPDATE CASCADE';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    EXECUTE 'ALTER TABLE "CustomerRecord" ADD CONSTRAINT "CustomerRecord_orgId_parentId_fkey" FOREIGN KEY ("orgId", "parentId") REFERENCES "CustomerRecord"("orgId", "id") ON DELETE RESTRICT ON UPDATE CASCADE';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    EXECUTE 'ALTER TABLE "CustomerBrief" ADD CONSTRAINT "CustomerBrief_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Org"("id") ON DELETE RESTRICT ON UPDATE CASCADE';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    EXECUTE 'ALTER TABLE "CustomerBrief" ADD CONSTRAINT "CustomerBrief_orgId_userId_fkey" FOREIGN KEY ("orgId", "userId") REFERENCES "User"("orgId", "id") ON DELETE RESTRICT ON UPDATE CASCADE';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    EXECUTE 'ALTER TABLE "CustomerBriefEvidence" ADD CONSTRAINT "CustomerBriefEvidence_orgId_briefId_fkey" FOREIGN KEY ("orgId", "briefId") REFERENCES "CustomerBrief"("orgId", "id") ON DELETE CASCADE ON UPDATE CASCADE';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    EXECUTE 'ALTER TABLE "CustomerBriefEvidence" ADD CONSTRAINT "CustomerBriefEvidence_orgId_recordId_fkey" FOREIGN KEY ("orgId", "recordId") REFERENCES "CustomerRecord"("orgId", "id") ON DELETE RESTRICT ON UPDATE CASCADE';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    EXECUTE 'ALTER TABLE "CustomerFileJob" ADD CONSTRAINT "CustomerFileJob_orgId_recordId_fkey" FOREIGN KEY ("orgId", "recordId") REFERENCES "CustomerRecord"("orgId", "id") ON DELETE RESTRICT ON UPDATE CASCADE';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
END
$migration$;
