import type { Prisma, SourceKind, SourceMode } from "@/generated/prisma/client";
import { AppError } from "@/shared/api/kit";

// =============================================================================
// §02 & §03 Complementary Acquisition Authorization & Concurrency Locking
// -----------------------------------------------------------------------------
//  - Replaces the old mutually exclusive 3-source lock with independent
//    authorization controls for:
//      1. Method A: Automatic ZKBio Time Sync (`autoSyncEnabled`)
//      2. Method B: Manual File Import (`manualImportEnabled` — always available
//         regardless of whether automatic synchronization is enabled!)
//      3. Maintenance restrictions (`maintenanceLocked`)
//      4. Direct Cloud ADMS Retirement (`ADMS_RETIRED` — HTTP 410)
// =============================================================================

export const SOURCE_LOCK_KEY_1 = 77100;
export const SOURCE_LOCK_KEY_2 = 1222;

export interface ValidatedAcquisitionAuth {
  mode: SourceMode;
  autoSyncEnabled: boolean;
  manualImportEnabled: boolean;
  maintenanceLocked: boolean;
  configVersion: number;
  productionProcessingEnabled: boolean;
}

export async function authorizeAcquisitionIngestion(
  tx: Prisma.TransactionClient,
  sourceKind: SourceKind,
): Promise<ValidatedAcquisitionAuth> {
  if (sourceKind === "ADMS_PUSH") {
    throw new AppError(
      "ADMS_RETIRED",
      "Direct cloud ADMS acquisition is retired (§03). Use Local ZKBio Time Sync Agent or Manual File Import.",
      410,
    );
  }

  await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(${SOURCE_LOCK_KEY_1}, ${SOURCE_LOCK_KEY_2})`;

  const active = await tx.activeSourceConfiguration.upsert({
    where: { id: 1 },
    update: {},
    create: {
      id: 1,
      mode: "MANUAL_FILE_IMPORT",
      autoSyncEnabled: false,
      manualImportEnabled: true,
      admsRetired: true,
      maintenanceLocked: false,
      configVersion: 1,
    },
  });

  if (active.maintenanceLocked) {
    throw new AppError(
      "MAINTENANCE_LOCKED",
      "Attendance acquisition is temporarily paused for system maintenance",
      409,
    );
  }

  if (sourceKind === "MANUAL_FILE_IMPORT" && !active.manualImportEnabled) {
    throw new AppError(
      "MANUAL_IMPORT_DISABLED",
      "Manual file import is currently disabled by administrator policy",
      409,
    );
  }

  if (sourceKind === "ZKBIO_TIME" && !active.autoSyncEnabled) {
    throw new AppError(
      "AUTO_SYNC_DISABLED",
      "Automatic ZKBio Time synchronization is currently disabled",
      409,
    );
  }

  return {
    mode: active.mode,
    autoSyncEnabled: active.autoSyncEnabled,
    manualImportEnabled: active.manualImportEnabled,
    maintenanceLocked: active.maintenanceLocked,
    configVersion: active.configVersion,
    productionProcessingEnabled: active.productionProcessingEnabled,
  };
}

// Backward-compatible alias mapped to complementary authorization
export async function acquireSharedSourceGuard(
  tx: Prisma.TransactionClient,
  expectedMode: Exclude<SourceMode, "DISABLED">,
): Promise<ValidatedAcquisitionAuth> {
  return authorizeAcquisitionIngestion(tx, expectedMode as SourceKind);
}

export async function acquireExclusiveSourceLock(
  tx: Prisma.TransactionClient,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${SOURCE_LOCK_KEY_1}, ${SOURCE_LOCK_KEY_2})`;
}
