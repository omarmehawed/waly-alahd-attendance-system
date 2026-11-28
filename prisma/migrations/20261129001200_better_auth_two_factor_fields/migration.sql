-- AlterTable: Add Better Auth 1.7.29 twoFactor lockout columns
ALTER TABLE "two_factors"
  ADD COLUMN IF NOT EXISTS "failedVerificationCount" INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "lockedUntil" TIMESTAMPTZ(3);
