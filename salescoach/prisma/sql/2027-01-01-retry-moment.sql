-- Production retry-moment migration for database neondb.
-- Additive columns so a scored role-play can retry one weak moment.
-- Run this once in Neon, with the production branch selected and the database
-- dropdown set to neondb, after a backup of neondb exists.
-- The guard and the schema changes are one statement. A different database
-- aborts before any column is added.
-- Do not run prisma db push. This script does not update or delete customer rows.
-- Apply this before deploying the matching app commit. Existing role-play rows
-- keep retryOfId null and retryContextCount 0.

DO $migration$
BEGIN
  IF current_database() IS DISTINCT FROM 'neondb' THEN
    RAISE EXCEPTION
      'Refusing to run: selected database is "%", expected neondb',
      current_database();
  END IF;

  EXECUTE 'ALTER TABLE "RoleplaySession" ADD COLUMN IF NOT EXISTS "retryOfId" TEXT';
  EXECUTE 'ALTER TABLE "RoleplaySession" ADD COLUMN IF NOT EXISTS "retrySkillKey" TEXT';
  EXECUTE 'ALTER TABLE "RoleplaySession" ADD COLUMN IF NOT EXISTS "retrySkillName" TEXT';
  EXECUTE 'ALTER TABLE "RoleplaySession" ADD COLUMN IF NOT EXISTS "retryContextCount" INTEGER NOT NULL DEFAULT 0';
END
$migration$;
