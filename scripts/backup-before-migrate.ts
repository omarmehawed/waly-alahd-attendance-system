import { closeDb, initDb } from "@/infrastructure/db/prisma";
import {
  createDatabaseBackup,
  verifyOrRestoreDatabaseBackup,
} from "@/modules/administration/retention.service";
import type { AuthenticatedActor } from "@/security/rbac";

const systemActor: AuthenticatedActor = {
  userId: "system-pre-migration-backup",
  email: "system@walyalahd.local",
  name: "Pre-Migration Backup Guard",
  locale: "ar",
  isSuperAdmin: true,
  employeeId: null,
  sessionId: "cli-backup",
  ipAddress: "127.0.0.1",
  userAgent: "backup-before-migrate",
  roles: ["SUPER_ADMIN"],
  grants: new Map(),
};

async function main() {
  initDb("web");
  const backup = await createDatabaseBackup(systemActor, {
    kind: "FULL",
    encrypt: true,
  });
  const verified = await verifyOrRestoreDatabaseBackup(systemActor, {
    backupId: backup.id,
    mode: "VERIFY_ONLY",
  });
  if (!verified.checksumVerified) {
    throw new Error("Backup SHA-256 verification failed — aborting migration!");
  }
  console.log(
    JSON.stringify(
      {
        ok: true,
        backupId: backup.id,
        filePath: backup.filePath,
        encrypted: backup.encrypted,
        checksum: backup.checksum,
        checksumVerified: verified.checksumVerified,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((err) => {
    console.error("Pre-migration backup failed:", err);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
