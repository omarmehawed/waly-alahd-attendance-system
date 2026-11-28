import { z } from "zod";
import { apiHandler } from "@/shared/api/kit";
import {
  activateProductionProcessing,
  getSetupWizardStatus,
  markSetupWizardStep,
} from "@/modules/administration/setup-simulator.service";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/setup",
    permission: "setup:manage",
  },
  async () => {
    return getSetupWizardStatus();
  },
);

const PostSetupSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("mark_step"),
    stepKey: z.string().min(1),
    done: z.boolean(),
    notes: z.string().optional(),
  }),
  z.object({
    action: z.literal("activate_production"),
    reason: z.string().optional(),
  }),
]);

export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/setup",
    permission: "setup:manage",
    bodySchema: PostSetupSchema,
  },
  async ({ actor, body }) => {
    if (body.action === "mark_step") {
      return markSetupWizardStep(actor, body);
    }
    return activateProductionProcessing(actor, body);
  },
);
