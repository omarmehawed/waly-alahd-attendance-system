import { apiHandler } from "@/shared/api/kit";
import {
  RuleSimulationRequestSchema,
  SIMULATOR_PRESETS,
  runRuleSimulation,
} from "@/modules/administration/setup-simulator.service";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/simulator",
    permission: "policies:view",
  },
  async () => {
    return { presets: SIMULATOR_PRESETS };
  },
);

export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/simulator",
    permission: "policies:view",
    bodySchema: RuleSimulationRequestSchema,
  },
  async ({ body }) => {
    return runRuleSimulation(body);
  },
);
