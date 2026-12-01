import { z } from "zod";
import { apiHandler } from "@/shared/api/kit";
import {
  configureIntegrationSource,
  ConfigureSourceSchema,
  getSourceManagerOverview,
  registerLocalZkbioAgent,
  switchActiveSource,
  updateAcquisitionAuthorization,
  UpdateAcquisitionAuthSchema,
} from "@/modules/source-manager/service";
import { probeZkbioTimeApiCompatibility } from "@/modules/source-manager/zkbio.service";
import { assertPermission } from "@/security/rbac";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/sources",
    permission: "sources:view",
  },
  async () => {
    return getSourceManagerOverview();
  },
);

export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/sources",
    permission: "sources:view",
    bodySchema: z.discriminatedUnion("op", [
      z.object({
        op: z.literal("UPDATE_AUTH"),
        data: UpdateAcquisitionAuthSchema,
      }),
      z.object({
        op: z.literal("SWITCH_MODE"),
        targetMode: z.enum([
          "DISABLED",
          "ZKBIO_TIME",
          "ADMS_PUSH",
          "MANUAL_FILE_IMPORT",
        ]),
        reason: z.string().min(3).max(400),
      }),
      z.object({
        op: z.literal("CONFIGURE"),
        data: ConfigureSourceSchema,
      }),
      z.object({
        op: z.literal("REGISTER_AGENT"),
        organizationId: z.string().uuid().optional(),
        name: z.string().min(2).max(120),
        syncIntervalSeconds: z.number().int().min(30).max(86_400).optional(),
      }),
      z.object({
        op: z.literal("TEST_ZKBIO"),
        baseUrl: z.string(),
        apiToken: z.string().optional(),
      }),
    ]),
  },
  async ({ actor, body }) => {
    if (body.op === "UPDATE_AUTH") {
      assertPermission(actor, "sources:switch");
      return updateAcquisitionAuthorization(actor, body.data);
    }

    if (body.op === "SWITCH_MODE") {
      assertPermission(actor, "sources:switch");
      return switchActiveSource(actor, {
        targetMode: body.targetMode,
        reason: body.reason,
      });
    }

    if (body.op === "CONFIGURE") {
      assertPermission(actor, "sources:configure");
      return configureIntegrationSource(actor, body.data);
    }

    if (body.op === "REGISTER_AGENT") {
      assertPermission(actor, "sources:configure");
      return registerLocalZkbioAgent(actor, body);
    }

    assertPermission(actor, "sources:configure");
    return probeZkbioTimeApiCompatibility({
      baseUrl: body.baseUrl,
      apiToken: body.apiToken,
    });
  },
);
