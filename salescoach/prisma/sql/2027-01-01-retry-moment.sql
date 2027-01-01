-- Additive columns for Retry This Moment.
-- Apply to the production database before deploying the matching app commit.
-- Existing role-play rows keep retryOfId null and retryContextCount 0.
-- Do not run prisma db push against production.

ALTER TABLE "RoleplaySession" ADD COLUMN IF NOT EXISTS "retryOfId" TEXT;
ALTER TABLE "RoleplaySession" ADD COLUMN IF NOT EXISTS "retrySkillKey" TEXT;
ALTER TABLE "RoleplaySession" ADD COLUMN IF NOT EXISTS "retrySkillName" TEXT;
ALTER TABLE "RoleplaySession" ADD COLUMN IF NOT EXISTS "retryContextCount" INTEGER NOT NULL DEFAULT 0;
