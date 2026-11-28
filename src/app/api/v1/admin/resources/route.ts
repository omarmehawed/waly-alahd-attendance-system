import { z } from "zod";
import { apiHandler } from "@/shared/api/kit";
import { assertPermission } from "@/security/rbac";
import {
  applyPerformanceProfile,
  getResourceControlCenterData,
  previewPerformanceProfileSwitch,
  restoreDefaultResourceSettings,
  toggleDeviceAcquisitionPause,
  updateSystemSettingValue,
} from "@/modules/administration/resources.service";

const ResourceQuerySchema = z.object({
  process: z.string().optional(),
  hours: z.coerce.number().int().min(1).max(720).optional(),
});

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/admin/resources",
    permission: "resources:view",
    querySchema: ResourceQuerySchema,
  },
  async ({ query }) => {
    return getResourceControlCenterData(query);
  },
);

const PostResourceActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("preview_profile"),
    profileName: z.string().min(1),
    customSettings: z.record(z.string(), z.unknown()).optional(),
  }),
  z.object({
    action: z.literal("apply_profile"),
    profileName: z.string().min(1),
    customSettings: z.record(z.string(), z.unknown()).optional(),
    reason: z.string().optional(),
  }),
  z.object({
    action: z.literal("restore_defaults"),
  }),
  z.object({
    action: z.literal("update_setting"),
    key: z.string().min(1),
    value: z.unknown(),
    reason: z.string().optional(),
  }),
  z.object({
    action: z.literal("toggle_device_pause"),
    deviceId: z.string().uuid(),
    paused: z.boolean(),
    reason: z.string().optional(),
  }),
]);

export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/admin/resources",
    bodySchema: PostResourceActionSchema,
  },
  async ({ actor, body }) => {
    if (body.action === "preview_profile") {
      assertPermission(actor, "settings:view");
      return previewPerformanceProfileSwitch(body);
    }
    if (body.action === "apply_profile") {
      assertPermission(actor, "settings:manage");
      return applyPerformanceProfile(actor, body);
    }
    if (body.action === "restore_defaults") {
      assertPermission(actor, "resources:manage");
      return restoreDefaultResourceSettings(actor);
    }
    if (body.action === "update_setting") {
      assertPermission(actor, "settings:manage");
      return updateSystemSettingValue(actor, body);
    }
    assertPermission(actor, "resources:manage");
    return toggleDeviceAcquisitionPause(actor, body);
  },
);
