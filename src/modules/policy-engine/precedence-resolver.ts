import type { Prisma } from "@/generated/prisma/client";
import {
  PolicyConfigSchema,
  type PolicyConfig,
  type ResolvedAttendancePolicy,
} from "@/shared/contracts/attendance";
import { AppError } from "@/shared/api/kit";

// =============================================================================
// §14 Deterministic 7-Level Attendance Policy & 4-Mode Precedence Resolver
// =============================================================================

export interface EmployeeScopeContext {
  organizationId: string;
  employeeId: string;
  branchId: string | null;
  departmentId: string | null;
  teamId: string | null;
  groupIds: string[];
}

const SCOPE_PRECEDENCE: Record<
  string,
  {
    level: number;
    label: ResolvedAttendancePolicy["resolvedFromScope"];
  }
> = {
  EMPLOYEE: { level: 2, label: "EMPLOYEE" },
  TEAM: { level: 3, label: "EMPLOYEE_GROUP" },
  EMPLOYEE_GROUP: { level: 3, label: "EMPLOYEE_GROUP" },
  DEPARTMENT: { level: 4, label: "DEPARTMENT" },
  BRANCH: { level: 5, label: "BRANCH" },
  ORGANIZATION: { level: 6, label: "ORGANIZATION" },
};

export async function resolvePoliciesForDateRange(
  tx: Prisma.TransactionClient,
  emp: EmployeeScopeContext,
  datesYmd: string[],
): Promise<Record<string, ResolvedAttendancePolicy>> {
  if (datesYmd.length === 0) return {};
  const minDate = new Date(`${datesYmd[0]!}T00:00:00.000Z`);
  const maxDate = new Date(`${datesYmd[datesYmd.length - 1]!}T00:00:00.000Z`);

  const scopeFilters: Array<{ scopeType: never; scopeId: string }> = [
    { scopeType: "EMPLOYEE" as never, scopeId: emp.employeeId },
    { scopeType: "ORGANIZATION" as never, scopeId: emp.organizationId },
  ];
  if (emp.branchId) {
    scopeFilters.push({ scopeType: "BRANCH" as never, scopeId: emp.branchId });
  }
  if (emp.departmentId) {
    scopeFilters.push({
      scopeType: "DEPARTMENT" as never,
      scopeId: emp.departmentId,
    });
  }
  if (emp.teamId) {
    scopeFilters.push({ scopeType: "TEAM" as never, scopeId: emp.teamId });
  }
  for (const gid of emp.groupIds) {
    scopeFilters.push({ scopeType: "EMPLOYEE_GROUP" as never, scopeId: gid });
  }

  const [assignments, overrides, arrangements, empRecord, org] = await Promise.all([
    tx.policyAssignment.findMany({
      where: {
        organizationId: emp.organizationId,
        OR: scopeFilters,
        effectiveFrom: { lte: maxDate },
        AND: [{ OR: [{ effectiveTo: null }, { effectiveTo: { gte: minDate } }] }],
      },
      include: {
        policy: {
          include: {
            versions: {
              where: { status: "ACTIVE" },
              orderBy: { version: "desc" },
            },
          },
        },
      },
    }),
    tx.temporaryPolicyOverride.findMany({
      where: {
        organizationId: emp.organizationId,
        employeeId: emp.employeeId,
        status: "APPROVED",
        dateFrom: { lte: maxDate },
        dateTo: { gte: minDate },
      },
    }),
    tx.employeeWorkArrangement.findMany({
      where: {
        organizationId: emp.organizationId,
        employeeId: emp.employeeId,
        effectiveFrom: { lte: maxDate },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: minDate } }],
      },
      orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
    }),
    tx.employee.findUnique({
      where: { id: emp.employeeId },
      select: {
        workMode: true,
        requiredDailySeconds: true,
        requiredWeeklySeconds: true,
        requiredMonthlySeconds: true,
        fixedStartLocal: true,
        fixedEndLocal: true,
        workingDays: true,
        graceInMinutes: true,
        graceOutMinutes: true,
        maxSessionHours: true,
        rollingWindowHours: true,
      },
    }),
    tx.organization.findUnique({
      where: { id: emp.organizationId },
      select: {
        timezone: true,
        workingDays: true,
        businessDayBoundary: true,
        defaultWorkStart: true,
        defaultWorkEnd: true,
        defaultPolicyId: true,
      },
    }),
  ]);

  const extraPolicyIds = [
    ...overrides.map((o) => o.policyId),
    ...arrangements.map((a) => a.policyId),
  ].filter((x): x is string => Boolean(x));
  const overridePolicies =
    extraPolicyIds.length > 0
      ? await tx.attendancePolicy.findMany({
          where: { id: { in: [...new Set(extraPolicyIds)] } },
          include: {
            versions: {
              where: { status: "ACTIVE" },
              orderBy: { version: "desc" },
            },
          },
        })
      : [];
  const overridePolicyMap = new Map(overridePolicies.map((p) => [p.id, p]));

  const systemBaseConfig: PolicyConfig = PolicyConfigSchema.parse({
    timezone: org?.timezone ?? "Africa/Cairo",
    workingDays: org?.workingDays ?? [0, 1, 2, 3, 4],
    businessDayBoundaryLocal: org?.businessDayBoundary ?? "00:00",
    scheduledStartLocal: org?.defaultWorkStart ?? "08:00",
    scheduledEndLocal: org?.defaultWorkEnd ?? "16:00",
  });

  const out: Record<string, ResolvedAttendancePolicy> = {};

  for (const ymd of datesYmd) {
    const dt = new Date(`${ymd}T00:00:00.000Z`);

    const activeOverride = overrides.find(
      (o) => o.dateFrom <= dt && o.dateTo >= dt,
    );

    const matchingAssignments = assignments.filter(
      (a) =>
        a.effectiveFrom <= dt &&
        (!a.effectiveTo || a.effectiveTo >= dt) &&
        a.policy.status === "ACTIVE",
    );

    let bestLevel = 7;
    let chosenList: typeof matchingAssignments = [];

    for (const a of matchingAssignments) {
      const meta = SCOPE_PRECEDENCE[a.scopeType];
      if (!meta) continue;
      if (meta.level < bestLevel) {
        bestLevel = meta.level;
        chosenList = [a];
      } else if (meta.level === bestLevel) {
        chosenList.push(a);
      }
    }

    const distinctPolicyIds = new Set(chosenList.map((c) => c.policyId));
    if (distinctPolicyIds.size > 1) {
      throw new AppError(
        "POLICY_PRECEDENCE_CONFLICT",
        `Conflicting attendance policies (${[...distinctPolicyIds].join(", ")}) at precedence level ${bestLevel} on ${ymd}`,
        409,
      );
    }

    let resolved: ResolvedAttendancePolicy;
    const chosen = chosenList[0];

    if (chosen) {
      const ver =
        chosen.policy.versions.find(
          (v) =>
            v.effectiveFrom <= dt && (!v.effectiveTo || v.effectiveTo >= dt),
        ) ?? chosen.policy.versions[0];

      if (ver) {
        const meta = SCOPE_PRECEDENCE[chosen.scopeType]!;
        resolved = {
          policyId: chosen.policy.id,
          policyCode: chosen.policy.code,
          policyVersionId: ver.id,
          policyVersion: ver.version,
          precedenceLevel: meta.level,
          resolvedFromScope: meta.label,
          overrideId: null,
          config: PolicyConfigSchema.parse({
            ...systemBaseConfig,
            ...(ver.config as Record<string, unknown>),
          }),
        };
      } else {
        resolved = {
          policyId: chosen.policy.id,
          policyCode: chosen.policy.code,
          policyVersionId: "00000000-0000-0000-0000-000000000000",
          policyVersion: 0,
          precedenceLevel: 7,
          resolvedFromScope: "SYSTEM_DEFAULT",
          overrideId: null,
          config: systemBaseConfig,
        };
      }
    } else {
      resolved = {
        policyId: "00000000-0000-0000-0000-000000000000",
        policyCode: "SYSTEM_DEFAULT",
        policyVersionId: "00000000-0000-0000-0000-000000000000",
        policyVersion: 1,
        precedenceLevel: 7,
        resolvedFromScope: "SYSTEM_DEFAULT",
        overrideId: null,
        config: systemBaseConfig,
      };
    }

    // Apply Effective-Dated EmployeeWorkArrangement (or direct Employee 4-mode config — §14)
    const activeArrangement = arrangements.find(
      (ar) => ar.effectiveFrom <= dt && (!ar.effectiveTo || ar.effectiveTo >= dt),
    );
    const effectiveModeSource = activeArrangement ?? empRecord;
    if (effectiveModeSource) {
      let arrConfigPatch: Record<string, unknown> = {};
      if (activeArrangement?.policyId && bestLevel > 2) {
        const arrPol = overridePolicyMap.get(activeArrangement.policyId);
        const arrVer = arrPol?.versions[0];
        if (arrPol && arrVer) {
          resolved = {
            policyId: arrPol.id,
            policyCode: arrPol.code,
            policyVersionId: arrVer.id,
            policyVersion: arrVer.version,
            precedenceLevel: 2,
            resolvedFromScope: "EMPLOYEE",
            overrideId: null,
            config: PolicyConfigSchema.parse({
              ...systemBaseConfig,
              ...(arrVer.config as Record<string, unknown>),
            }),
          };
        }
      }

      if (effectiveModeSource.workMode === "FIXED_HOURS") {
        arrConfigPatch = {
          ...arrConfigPatch,
          attendanceType: "FIXED",
          requireExplicitShiftForRoster: false,
          scheduledStartLocal:
            effectiveModeSource.fixedStartLocal ??
            resolved.config.scheduledStartLocal ??
            org?.defaultWorkStart ??
            "08:00",
          scheduledEndLocal:
            effectiveModeSource.fixedEndLocal ??
            resolved.config.scheduledEndLocal ??
            org?.defaultWorkEnd ??
            "16:00",
        };
      } else if (effectiveModeSource.workMode === "SCHEDULED_ROSTER") {
        // §01–§03 Flexible-by-Default: unassigned days default to FLEXIBLE,
        // and any published shift assignment activates SCHEDULED_SHIFT automatically!
        arrConfigPatch = {
          ...arrConfigPatch,
          requireExplicitShiftForRoster: false,
          workingDays: [0, 1, 2, 3, 4, 5, 6],
        };
      } else if (effectiveModeSource.workMode === "FLEXIBLE") {
        arrConfigPatch = {
          ...arrConfigPatch,
          attendanceType: "FLEXIBLE",
          calculationMethod: "FLEXIBLE_ACCUMULATION",
          requireExplicitShiftForRoster: false,
          scheduledStartLocal: null,
          scheduledEndLocal: null,
        };
      } else if (effectiveModeSource.workMode === "OPEN") {
        arrConfigPatch = {
          ...arrConfigPatch,
          attendanceType: "OPEN",
          calculationMethod: "ALL_PAIRED_SESSIONS",
          requireExplicitShiftForRoster: false,
          scheduledStartLocal: null,
          scheduledEndLocal: null,
          workingDays: [0, 1, 2, 3, 4, 5, 6],
          dailyRequiredSeconds: effectiveModeSource.requiredDailySeconds ?? 0,
        };
      }

      if (
        effectiveModeSource.workMode !== "OPEN" &&
        effectiveModeSource.workingDays &&
        effectiveModeSource.workingDays.length > 0
      ) {
        arrConfigPatch.workingDays = effectiveModeSource.workingDays;
      }
      if (effectiveModeSource.graceInMinutes !== null && effectiveModeSource.graceInMinutes !== undefined) {
        arrConfigPatch.graceInSeconds = effectiveModeSource.graceInMinutes * 60;
      }
      if (effectiveModeSource.graceOutMinutes !== null && effectiveModeSource.graceOutMinutes !== undefined) {
        arrConfigPatch.graceOutSeconds = effectiveModeSource.graceOutMinutes * 60;
      }
      if (effectiveModeSource.maxSessionHours !== null && effectiveModeSource.maxSessionHours !== undefined) {
        arrConfigPatch.maxSessionSeconds = effectiveModeSource.maxSessionHours * 3600;
      }
      if (effectiveModeSource.rollingWindowHours !== null && effectiveModeSource.rollingWindowHours !== undefined) {
        arrConfigPatch.rollingWorkdayWindowSeconds = effectiveModeSource.rollingWindowHours * 3600;
      }
      if (effectiveModeSource.requiredDailySeconds !== null && effectiveModeSource.requiredDailySeconds !== undefined) {
        arrConfigPatch.dailyRequiredSeconds = effectiveModeSource.requiredDailySeconds;
      }
      if (effectiveModeSource.requiredWeeklySeconds !== null && effectiveModeSource.requiredWeeklySeconds !== undefined) {
        arrConfigPatch.weeklyRequiredSeconds = effectiveModeSource.requiredWeeklySeconds;
      }
      if (effectiveModeSource.requiredMonthlySeconds !== null && effectiveModeSource.requiredMonthlySeconds !== undefined) {
        arrConfigPatch.requiredMonthlySeconds = effectiveModeSource.requiredMonthlySeconds;
      }

      if (Object.keys(arrConfigPatch).length > 0) {
        resolved = {
          ...resolved,
          config: PolicyConfigSchema.parse({
            ...resolved.config,
            ...arrConfigPatch,
          }),
        };
      }
    }

    if (activeOverride) {
      if (activeOverride.policyId) {
        const ovPol = overridePolicyMap.get(activeOverride.policyId);
        const ovVer = ovPol?.versions[0];
        if (ovPol && ovVer) {
          resolved = {
            policyId: ovPol.id,
            policyCode: ovPol.code,
            policyVersionId: ovVer.id,
            policyVersion: ovVer.version,
            precedenceLevel: 1,
            resolvedFromScope: "TEMPORARY_OVERRIDE",
            overrideId: activeOverride.id,
            config: PolicyConfigSchema.parse({
              ...resolved.config,
              ...(ovVer.config as Record<string, unknown>),
              ...((activeOverride.overrides as Record<string, unknown>) ?? {}),
            }),
          };
        }
      } else if (activeOverride.overrides) {
        resolved = {
          ...resolved,
          precedenceLevel: 1,
          resolvedFromScope: "TEMPORARY_OVERRIDE",
          overrideId: activeOverride.id,
          config: PolicyConfigSchema.parse({
            ...resolved.config,
            ...(activeOverride.overrides as Record<string, unknown>),
          }),
        };
      }
    }

    out[ymd] = resolved;
  }

  return out;
}
