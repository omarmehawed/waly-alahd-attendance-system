import { z } from "zod";
import { apiHandler } from "@/shared/api/kit";
import {
  createAdminControlledUser,
  listUsersRolesAndPermissions,
  revokeSessions,
  updateUserAccess,
  upsertCustomRole,
} from "@/modules/administration/users.service";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/admin/users",
    permission: "users:view",
  },
  async () => {
    return listUsersRolesAndPermissions();
  },
);

const RoleAssignmentInputSchema = z.object({
  roleCode: z.string().min(1),
  scopeType: z.enum(["SYSTEM", "ORGANIZATION", "BRANCH", "DEPARTMENT"]),
  organizationId: z.string().uuid().nullable().optional(),
  branchId: z.string().uuid().nullable().optional(),
  departmentId: z.string().uuid().nullable().optional(),
});

const PostUsersSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create_user"),
    email: z.string().email(),
    name: z.string().min(2),
    displayNameAr: z.string().optional(),
    password: z.string().min(10),
    locale: z.enum(["ar", "en"]).optional(),
    employeeId: z.string().uuid().nullable().optional(),
    mustChangePassword: z.boolean().optional(),
    assignments: z.array(RoleAssignmentInputSchema).min(1),
  }),
  z.object({
    action: z.literal("update_access"),
    userId: z.string().min(1),
    status: z.enum(["ACTIVE", "INACTIVE", "ARCHIVED"]).optional(),
    banned: z.boolean().optional(),
    banReason: z.string().nullable().optional(),
    assignments: z.array(RoleAssignmentInputSchema).optional(),
  }),
  z.object({
    action: z.literal("upsert_role"),
    code: z.string().min(2).max(50),
    nameEn: z.string().min(2),
    nameAr: z.string().min(2),
    description: z.string().optional(),
    permissionCodes: z.array(z.string()),
  }),
  z.object({
    action: z.literal("revoke_session"),
    sessionId: z.string().optional(),
    userId: z.string().optional(),
  }),
]);

export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/admin/users",
    permission: "users:manage",
    bodySchema: PostUsersSchema,
  },
  async ({ actor, body }) => {
    switch (body.action) {
      case "create_user":
        return createAdminControlledUser(actor, body);
      case "update_access":
        return updateUserAccess(actor, body);
      case "upsert_role":
        return upsertCustomRole(actor, body);
      case "revoke_session":
        return revokeSessions(actor, body);
    }
  },
);
