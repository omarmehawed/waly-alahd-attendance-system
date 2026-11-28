import { describe, it, expect, beforeAll, afterAll } from "vitest";

process.env.DATABASE_URL =
  "postgresql://waly:waly_dev_pass@127.0.0.1:5433/waly_workforce_test?schema=public";

import { initDb, closeDb } from "@/infrastructure/db/prisma";
import { stopBoss } from "@/infrastructure/queue/boss";
import { bootstrapSystemCatalog } from "../../prisma/seed";
import { updateOrganizationInfo, buildDepartmentTree, upsertDepartment } from "@/modules/organizations/service";
import { updateEmployee, createVersionedEmployeeMapping } from "@/modules/employees/service";
import { ingestRawPunchBatch } from "@/modules/raw-events/ingestion.service";
import { processIngestedRawEvents } from "@/modules/attendance-engine/processor.service";
import type { AuthenticatedActor } from "@/security/rbac";

const testAdminActor: AuthenticatedActor = {
  userId: "test-admin",
  email: "admin@test.local",
  name: "Test Admin",
  locale: "ar",
  isSuperAdmin: true,
  employeeId: null,
  sessionId: "s1",
  ipAddress: "127.0.0.1",
  userAgent: "vitest",
  roles: ["SUPER_ADMIN"],
  grants: new Map(),
};

describe("P1 Organization, Hierarchy, HR-Owned Locking & Unmapped Event Recovery", () => {
  beforeAll(async () => {
    await bootstrapSystemCatalog();
  });

  afterAll(async () => {
    await stopBoss();
    await closeDb();
  });

  it("skips no-op org writes, builds department trees, locks HR-owned fields, supports same PIN across distinct devices, and recovers quarantined punches upon mapping", async () => {
    const { prisma } = initDb("web");
    const org = await prisma.organization.create({
      data: {
        code: `ORG-P1-${Date.now()}`,
        nameEn: "Waly Test",
        nameAr: "ولي العهد اختبار",
      },
    });

    // 1. No-op update does NOT increment version (§28)
    const noop = await updateOrganizationInfo(testAdminActor, org.id, {
      nameEn: "Waly Test",
    });
    expect(noop.version).toBe(1);

    const changed = await updateOrganizationInfo(testAdminActor, org.id, {
      city: "Giza",
    });
    expect(changed.version).toBe(2);

    // 2. Department hierarchy tree
    const parentDept = await upsertDepartment(testAdminActor, null, {
      organizationId: org.id,
      code: "SURG",
      nameEn: "Surgery",
      nameAr: "الجراحة",
      kind: "DEPARTMENT",
    });
    await upsertDepartment(testAdminActor, null, {
      organizationId: org.id,
      parentId: parentDept.id,
      code: "OR-1",
      nameEn: "Operating Room 1",
      nameAr: "غرفة العمليات 1",
      kind: "SUB_DEPARTMENT",
    });
    const allDepts = await prisma.department.findMany({
      where: { organizationId: org.id },
    });
    const tree = buildDepartmentTree(allDepts);
    expect(tree.length).toBe(1);
    expect(tree[0]!.children.length).toBe(1);

    // 3. HR-owned employee locks master fields while allowing attendanceNotes (§12)
    const hrEmp = await prisma.employee.create({
      data: {
        organizationId: org.id,
        hospitalStaffId: `HMS-${Date.now()}`,
        employeeCode: "HR-900",
        fullName: "Dr. Tarek",
        origin: "HOSPITAL_HR",
        hrOwnedFields: ["fullName", "employeeCode", "departmentId"],
      },
    });

    await expect(
      updateEmployee(testAdminActor, hrEmp.id, { fullName: "Unauthorized Rename" }),
    ).rejects.toThrow(/HR-owned/i);

    const allowedEdit = await updateEmployee(testAdminActor, hrEmp.id, {
      attendanceNotes: "Assigned ICU roster",
    });
    expect(allowedEdit.attendanceNotes).toBe("Assigned ICU roster");

    // 4. Identical PIN "77" on two DIFFERENT devices belonging to two DIFFERENT employees (§12, §33.7)
    const empA = await prisma.employee.create({
      data: { organizationId: org.id, employeeCode: "EA-1", fullName: "Emp A" },
    });
    const empB = await prisma.employee.create({
      data: { organizationId: org.id, employeeCode: "EB-1", fullName: "Emp B" },
    });
    const devA = await prisma.device.create({
      data: {
        organizationId: org.id,
        code: "DA",
        name: "Dev A",
        serialNumber: `SNA-${Date.now()}`,
        mode: "CHECK_IN_ONLY",
      },
    });
    const devB = await prisma.device.create({
      data: {
        organizationId: org.id,
        code: "DB",
        name: "Dev B",
        serialNumber: `SNB-${Date.now()}`,
        mode: "CHECK_IN_ONLY",
      },
    });

    await createVersionedEmployeeMapping(testAdminActor, {
      organizationId: org.id,
      employeeId: empA.id,
      scopeType: "DEVICE",
      deviceId: devA.id,
      pin: "77",
      recoverQuarantinedEvents: false,
    });
    // Same PIN "77" on devB for empB MUST succeed!
    await createVersionedEmployeeMapping(testAdminActor, {
      organizationId: org.id,
      employeeId: empB.id,
      scopeType: "DEVICE",
      deviceId: devB.id,
      pin: "77",
      recoverQuarantinedEvents: false,
    });

    // 5. Unmapped punch arrives -> Quarantined -> Mapping added -> Automatically recovered!
    await prisma.activeSourceConfiguration.update({
      where: { id: 1 },
      data: { mode: "MANUAL_FILE_IMPORT", configVersion: 10 },
    });

    const unmappedIngest = await ingestRawPunchBatch([
      {
        organizationId: org.id,
        sourceKind: "MANUAL_FILE_IMPORT",
        deviceId: devA.id,
        devicePin: "9999",
        originalTimestamp: "2026-11-12 08:02:00",
        sourceTimezone: "Africa/Cairo",
        payload: {},
      },
    ]);
    const qProc = await processIngestedRawEvents({
      organizationId: org.id,
      rawEventIds: unmappedIngest.insertedEventIds,
    });
    expect(qProc.quarantinedEvents).toBe(1);

    const recovery = await createVersionedEmployeeMapping(testAdminActor, {
      organizationId: org.id,
      employeeId: empA.id,
      scopeType: "DEVICE",
      deviceId: devA.id,
      pin: "9999",
      recoverQuarantinedEvents: true,
    });
    expect(recovery.recoveredCount).toBe(1);
  });
});
