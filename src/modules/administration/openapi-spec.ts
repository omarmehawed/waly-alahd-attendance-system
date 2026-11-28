import { z } from "zod";
import {
  CanonicalAttendanceResultSchema,
  PolicyConfigSchema,
  SourceModeSchema,
} from "@/shared/contracts/attendance";
import { RuleSimulationRequestSchema } from "@/modules/administration/setup-simulator.service";

export interface OpenApiDocument {
  openapi: "3.1.0";
  info: {
    title: string;
    version: string;
    description: string;
  };
  servers: Array<{ url: string; description: string }>;
  components: {
    securitySchemes: Record<string, unknown>;
    schemas: Record<string, unknown>;
  };
  paths: Record<string, Record<string, unknown>>;
}

export function buildOpenApiDocument(): OpenApiDocument {
  const endpoints: Array<{
    method: "get" | "post" | "patch";
    path: string;
    tag: string;
    summary: string;
    security?: Array<Record<string, string[]>>;
  }> = [
    { method: "get", path: "/api/health", tag: "Health", summary: "System & PostgreSQL liveness check", security: [] },
    { method: "get", path: "/api/v1/organizations", tag: "Organization", summary: "List organizations, branches, departments, teams & job titles" },
    { method: "post", path: "/api/v1/organizations", tag: "Organization", summary: "Create or update organization profile" },
    { method: "get", path: "/api/v1/branches", tag: "Organization", summary: "List branches within authorized scope" },
    { method: "post", path: "/api/v1/branches", tag: "Organization", summary: "Create or update branch" },
    { method: "get", path: "/api/v1/departments", tag: "Organization", summary: "List departments, teams, groups & job titles" },
    { method: "post", path: "/api/v1/departments", tag: "Organization", summary: "Manage departments, teams, groups & job titles" },
    { method: "get", path: "/api/v1/employees", tag: "Employees", summary: "List employees with scoped RBAC filtering" },
    { method: "post", path: "/api/v1/employees", tag: "Employees", summary: "Create standalone employee or update attendance-owned fields" },
    { method: "get", path: "/api/v1/employees/{id}", tag: "Employees", summary: "Get full 15-tab employee workforce profile" },
    { method: "post", path: "/api/v1/employees/import-export", tag: "Employees", summary: "Bulk CSV/XLSX employee import & export" },
    { method: "get", path: "/api/v1/mappings", tag: "Biometric", summary: "List effective-dated employee biometric PIN mappings" },
    { method: "post", path: "/api/v1/mappings", tag: "Biometric", summary: "Create or close non-overlapping biometric PIN mapping" },
    { method: "get", path: "/api/v1/devices", tag: "Biometric", summary: "List registered biometric devices & capability summaries" },
    { method: "post", path: "/api/v1/devices", tag: "Biometric", summary: "Register or update biometric device & configuration version" },
    { method: "get", path: "/api/v1/devices/{id}", tag: "Biometric", summary: "Get 13-tab device details, capabilities, commands & diagnostics" },
    { method: "post", path: "/api/v1/device-commands", tag: "Biometric", summary: "Enqueue capability-checked physical device command" },
    { method: "get", path: "/api/v1/rules", tag: "RuleEngine", summary: "List 10-stage rules, versions, assignments & templates" },
    { method: "post", path: "/api/v1/rules", tag: "RuleEngine", summary: "Create, version, activate, or assign 10-stage deterministic rule" },
    { method: "get", path: "/api/v1/policies", tag: "Workforce", summary: "List attendance, break & overtime policies" },
    { method: "post", path: "/api/v1/policies", tag: "Workforce", summary: "Create, version, activate & assign attendance policy" },
    { method: "get", path: "/api/v1/shifts", tag: "Workforce", summary: "List shift templates, roster assignments & rotating patterns" },
    { method: "post", path: "/api/v1/shifts", tag: "Workforce", summary: "Create shift templates, assign rosters & publish schedules" },
    { method: "get", path: "/api/v1/calendars", tag: "Workforce", summary: "List working calendars, holidays & employee leaves" },
    { method: "post", path: "/api/v1/calendars", tag: "Workforce", summary: "Manage working calendars, holidays, leaves & temporary overrides" },
    { method: "get", path: "/api/v1/sources", tag: "Sources", summary: "Get exclusive Source Manager status, history & reconciliation runs" },
    { method: "post", path: "/api/v1/sources", tag: "Sources", summary: "Configure source adapter or execute exclusive source cutover" },
    { method: "post", path: "/api/v1/ingest/zkbio", tag: "Sources", summary: "Signed HMAC upload endpoint for ZKBio Time local SQLite agent", security: [{ hmacWebhook: [] }] },
    { method: "get", path: "/iclock/{endpoint}", tag: "Sources", summary: "ZKTeco ADMS Push protocol gateway (cdata, getrequest, devicecmd, ping)", security: [] },
    { method: "post", path: "/iclock/{endpoint}", tag: "Sources", summary: "ZKTeco ADMS Push transaction & command acknowledgement ingestion", security: [] },
    { method: "get", path: "/api/v1/imports", tag: "Sources", summary: "List manual attendance file import batches & templates" },
    { method: "post", path: "/api/v1/imports", tag: "Sources", summary: "Upload, preview, confirm, or reverse manual attendance file import" },
    { method: "get", path: "/api/v1/coverage", tag: "Coverage", summary: "Inspect data coverage calendar, missing windows & readiness" },
    { method: "post", path: "/api/v1/coverage", tag: "Coverage", summary: "Confirm verified data coverage or authorize exceptional override" },
    { method: "get", path: "/api/v1/attendance", tag: "Attendance", summary: "Query daily, weekly, monthly matrix, statements, sessions & explanations" },
    { method: "get", path: "/api/v1/raw-events", tag: "Attendance", summary: "Inspect immutable raw biometric transactions & duplicate links" },
    { method: "post", path: "/api/v1/raw-events", tag: "Attendance", summary: "Exclude/include raw event interpretation with mandatory audit reason" },
    { method: "get", path: "/api/v1/exceptions", tag: "Workflows", summary: "List attendance exceptions, manual adjustments & approval requests" },
    { method: "post", path: "/api/v1/exceptions", tag: "Workflows", summary: "Resolve exceptions, submit manual corrections, or decide multi-level approvals" },
    { method: "get", path: "/api/v1/recalculation", tag: "Workflows", summary: "List recalculation runs, attendance periods & payroll readiness" },
    { method: "post", path: "/api/v1/recalculation", tag: "Workflows", summary: "Preview/execute/rollback recalculation or close/lock/reopen attendance period" },
    { method: "post", path: "/api/v1/webhooks/hospital-hr", tag: "Integrations", summary: "Signed HMAC webhook receiver for Laravel Hospital HR events (v1)", security: [{ hmacWebhook: [] }] },
    { method: "get", path: "/api/v1/integrations", tag: "Integrations", summary: "Inspect Hospital HR mappings, Payroll export batches, credentials & outbox" },
    { method: "post", path: "/api/v1/integrations", tag: "Integrations", summary: "Sync HR directory, rotate API credentials, or export approved payroll batch" },
    { method: "get", path: "/api/v1/reports", tag: "Reports", summary: "List all report families (including 12 governance reports) or run preview" },
    { method: "post", path: "/api/v1/reports", tag: "Reports", summary: "Execute report export in PDF, XLSX, CSV, JSON, DAT, or HTML" },
    { method: "get", path: "/api/v1/dashboard", tag: "Overview", summary: "Get cached executive dashboard KPIs, live presence & notifications" },
    { method: "get", path: "/api/v1/events/stream", tag: "Overview", summary: "Optional bounded Server-Sent Events (SSE) live stream" },
    { method: "get", path: "/api/v1/setup", tag: "Administration", summary: "Get 17-step initial Setup Wizard status & pre-flight verification" },
    { method: "post", path: "/api/v1/setup", tag: "Administration", summary: "Mark setup step or activate production attendance processing" },
    { method: "get", path: "/api/v1/simulator", tag: "Administration", summary: "Get Rule Simulator presets including §32 benchmark scenario" },
    { method: "post", path: "/api/v1/simulator", tag: "Administration", summary: "Run pure in-memory Rule Simulator & side-by-side Policy A vs B comparison" },
    { method: "get", path: "/api/v1/admin/resources", tag: "Administration", summary: "Get System Resources & Cost Control telemetry, profiles & settings" },
    { method: "post", path: "/api/v1/admin/resources", tag: "Administration", summary: "Preview/apply performance profiles, update settings, or pause device acquisition" },
    { method: "get", path: "/api/v1/admin/users", tag: "Administration", summary: "List users, 12+ roles, permissions catalog & active sessions" },
    { method: "post", path: "/api/v1/admin/users", tag: "Administration", summary: "Create admin-controlled user, assign scoped roles, or revoke sessions" },
    { method: "get", path: "/api/v1/admin/operations", tag: "Administration", summary: "Inspect immutable hash-chained audit logs, queues/DLQ, backups & retention" },
    { method: "post", path: "/api/v1/admin/operations", tag: "Administration", summary: "Verify audit hash chain, redrive DLQ, run pg_dump backup/restore, or run retention" },
  ];

  const paths: Record<string, Record<string, unknown>> = {};
  for (const ep of endpoints) {
    paths[ep.path] = paths[ep.path] ?? {};
    paths[ep.path]![ep.method] = {
      tags: [ep.tag],
      summary: ep.summary,
      security: ep.security ?? [{ sessionCookie: [] }],
      responses: {
        "200": {
          description: "Successful response",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ApiEnvelopeOk" },
            },
          },
        },
      },
    };
  }

  return {
    openapi: "3.1.0",
    info: {
      title: "Waly Al Ahd Workforce & Biometric Management System API",
      version: "1.0.0",
      description:
        "Standalone Enterprise Workforce Management, Biometric Device Management, Exclusive Multi-Source Acquisition, Deterministic Attendance Engine, and Hospital HR/Payroll Integration API (v1).",
    },
    servers: [
      {
        url: "http://localhost:3000",
        description: "Standalone Web Application Server",
      },
    ],
    components: {
      securitySchemes: {
        sessionCookie: {
          type: "apiKey",
          in: "cookie",
          name: "better-auth.session_token",
          description: "Better Auth HTTP-only database session cookie",
        },
        hmacWebhook: {
          type: "apiKey",
          in: "header",
          name: "X-Signature",
          description:
            "HMAC-SHA256 signature over `${X-Timestamp}.${rawBody}` paired with X-Timestamp and X-Api-Key",
        },
      },
      schemas: {
        ApiEnvelopeOk: {
          type: "object",
          required: ["ok", "data"],
          properties: {
            ok: { const: true },
            data: {},
          },
        },
        SourceMode: z.toJSONSchema(SourceModeSchema, { unrepresentable: "any" }),
        PolicyConfig: z.toJSONSchema(PolicyConfigSchema, { unrepresentable: "any" }),
        CanonicalAttendanceResult: z.toJSONSchema(
          CanonicalAttendanceResultSchema,
          { unrepresentable: "any" },
        ),
        RuleSimulationRequest: z.toJSONSchema(RuleSimulationRequestSchema, {
          unrepresentable: "any",
        }),
      },
    },
    paths,
  };
}
