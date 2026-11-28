import pino, { type Logger } from "pino";
import { getEnv } from "./env";

let rootLogger: Logger | null = null;

export function getLogger(component?: string): Logger {
  if (!rootLogger) {
    const env = getEnv();
    rootLogger = pino({
      level: env.NODE_ENV === "test" ? "silent" : env.LOG_LEVEL,
      redact: {
        paths: [
          "password",
          "*.password",
          "secret",
          "*.secret",
          "token",
          "*.token",
          "authorization",
          "headers.authorization",
          "headers.cookie",
          "valueEncrypted",
          "*.valueEncrypted",
          "secretEncrypted",
          "hmacSecretEncrypted",
          "apiKey",
        ],
        censor: "[REDACTED]",
      },
      base: {
        service: "waly-workforce",
        pid: process.pid,
      },
      timestamp: pino.stdTimeFunctions.isoTime,
    });
  }
  return component ? rootLogger.child({ component }) : rootLogger;
}

export function setLogLevel(level: string): void {
  const logger = getLogger();
  logger.level = level;
}
