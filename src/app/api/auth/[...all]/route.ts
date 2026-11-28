import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@/security/auth";
import { telemetry } from "@/infrastructure/telemetry/collector";

function wrappedHandler() {
  const handler = toNextJsHandler(getAuth());
  return {
    GET: async (req: Request) => {
      telemetry.recordHttpRequest("/api/auth/*");
      return handler.GET(req);
    },
    POST: async (req: Request) => {
      telemetry.recordHttpRequest("/api/auth/*");
      return handler.POST(req);
    },
  };
}

export const { GET, POST } = wrappedHandler();
