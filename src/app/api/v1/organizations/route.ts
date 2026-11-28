import { apiHandler } from "@/shared/api/kit";
import {
  getPrimaryOrganization,
  OrganizationUpdateSchema,
  updateOrganizationInfo,
} from "@/modules/organizations/service";
import { z } from "zod";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/organizations",
    permission: "organizations:view",
  },
  async ({ actor }) => {
    return getPrimaryOrganization(actor);
  },
);

export const PATCH = apiHandler(
  {
    routePattern: "PATCH /api/v1/organizations",
    permission: "organizations:manage",
    bodySchema: OrganizationUpdateSchema.extend({
      id: z.string().uuid(),
    }),
    resolveScope: ({ body }) => ({ organizationId: body.id }),
  },
  async ({ actor, body }) => {
    const { id, ...rest } = body;
    return updateOrganizationInfo(actor, id, rest);
  },
);
