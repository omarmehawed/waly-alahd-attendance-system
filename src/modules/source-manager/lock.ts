import type { Prisma, SourceMode } from "@/generated/prisma/client";
import { AppError } from "@/shared/api/kit";

// =============================================================================
// §05, §08 & §23.4 Concurrency-Safe Source Activation & Ingestion Locking
// -----------------------------------------------------------------------------
//  - Ingestion acquires `pg_advisory_xact_lock_shared(SOURCE_LOCK_NS, 1)`
//    allowing high-concurrency parallel ingestion from the active source while
//    blocking any concurrent source switch until in-flight transactions commit.
//  - Source switching acquires `pg_advisory_xact_lock(SOURCE_LOCK_NS, 1)`
//    (exclusive), guaranteeing zero race between source cutover and ingestion!
// =============================================================================

export const SOURCE_LOCK_KEY_1 = 77100;
export const SOURCE_LOCK_KEY_2 = 1222;

export interface ValidatedActiveSource {
  mode: SourceMode;
  configVersion: number;
  productionProcessingEnabled: boolean;
}

export async function acquireSharedSourceGuard(
  tx: Prisma.TransactionClient,
  expectedMode: Exclude<SourceMode, "DISABLED">,
  providedConfigVersion?: number,
): Promise<ValidatedActiveSource> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(${SOURCE_LOCK_KEY_1}, ${SOURCE_LOCK_KEY_2})`;

  const active = await tx.activeSourceConfiguration.findUnique({
    where: { id: 1 },
  });

  if (!active || active.mode === "DISABLED") {
    throw new AppError(
      "SOURCE_DISABLED",
      "Attendance acquisition is currently DISABLED",
      409,
    );
  }

  if (active.switchInProgress) {
    throw new AppError(
      "SOURCE_SWITCH_IN_PROGRESS",
      "A source switch is currently in progress; retry shortly",
      409,
    );
  }

  if (active.mode !== expectedMode) {
    throw new AppError(
      "INACTIVE_SOURCE_REJECTED",
      `Source '${expectedMode}' is inactive (current active mode: '${active.mode}')`,
      409,
    );
  }

  if (
    providedConfigVersion !== undefined &&
    providedConfigVersion !== active.configVersion
  ) {
    throw new AppError(
      "STALE_SOURCE_VERSION",
      `Stale source configuration version ${providedConfigVersion} (active: ${active.configVersion})`,
      409,
    );
  }

  return {
    mode: active.mode,
    configVersion: active.configVersion,
    productionProcessingEnabled: active.productionProcessingEnabled,
  };
}

export async function acquireExclusiveSourceLock(
  tx: Prisma.TransactionClient,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${SOURCE_LOCK_KEY_1}, ${SOURCE_LOCK_KEY_2})`;
}
