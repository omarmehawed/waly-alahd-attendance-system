import { z } from "zod";

try {
  process.loadEnvFile?.(".env");
} catch {
  // .env is optional when environment variables are injected by runtime
}

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_NAME: z.string().default("Waly Al Ahd Workforce"),
  APP_URL: z.string().default("http://localhost:3000"),
  DATABASE_URL: z
    .string()
    .default(
      "postgresql://waly:waly_dev_pass@127.0.0.1:5433/waly_workforce?schema=public",
    ),
  DB_POOL_MAX_WEB: z.coerce.number().int().min(1).max(50).default(5),
  DB_POOL_MAX_WORKER: z.coerce.number().int().min(1).max(50).default(4),
  DB_POOL_MAX_ADMS: z.coerce.number().int().min(1).max(20).default(2),

  AUTH_SECRET: z
    .string()
    .min(32)
    .default("waly-alahd-dev-secret-key-min-32-chars-2026-secure"),
  AUTH_URL: z.string().default("http://localhost:3000"),
  CREDENTIAL_ENCRYPTION_KEY: z
    .string()
    .length(64)
    .default("4f8b2e91c3a765d08e1f4b7c29a3d6e80f12b4c6d8e9a0b1c2d3e4f5a6b7c8d9"),

  APP_TIMEZONE: z.string().default("Africa/Cairo"),
  DEFAULT_LOCALE: z.enum(["ar", "en"]).default("ar"),

  HOSPITAL_INTEGRATION_ENABLED: z
    .string()
    .transform((v) => v === "true")
    .default(false),
  HOSPITAL_API_URL: z.string().optional().default(""),
  HOSPITAL_API_TOKEN: z.string().optional().default(""),
  HOSPITAL_WEBHOOK_SECRET: z.string().optional().default(""),
  HOSPITAL_PAYROLL_API_URL: z.string().optional().default(""),
  HOSPITAL_PAYROLL_API_TOKEN: z.string().optional().default(""),

  ZKBIO_API_URL: z.string().optional().default(""),
  ZKBIO_API_TOKEN: z.string().optional().default(""),
  LOCAL_AGENT_SECRET: z.string().optional().default(""),

  ADMS_ENABLED: z
    .string()
    .transform((v) => v === "true")
    .default(false),
  ADMS_PORT: z.coerce.number().int().min(1).max(65535).default(8088),
  ADMS_PUBLIC_URL: z.string().optional().default(""),
  ADMS_HEARTBEAT_FLUSH_SECONDS: z.coerce.number().int().min(10).default(60),

  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(2),
  SYNC_BATCH_SIZE: z.coerce.number().int().min(10).max(5000).default(500),
  LIVE_UPDATES_ENABLED: z
    .string()
    .transform((v) => v === "true")
    .default(false),
  SSE_MAX_CONNECTIONS: z.coerce.number().int().min(1).max(500).default(25),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
  CHROMIUM_EXECUTABLE_PATH: z.string().default("/snap/bin/chromium"),

  STORAGE_DIR: z.string().default("./storage"),
  BACKUP_ENABLED: z
    .string()
    .transform((v) => v === "true")
    .default(false),
  BACKUP_STORAGE_URL: z.string().default("./storage/backups"),

  SMTP_URL: z.string().optional().default(""),
  SMTP_FROM: z.string().optional().default(""),
  TELEGRAM_BOT_TOKEN: z.string().optional().default(""),
  TELEGRAM_DEFAULT_CHAT_ID: z.string().optional().default(""),
});

export type AppEnv = z.infer<typeof EnvSchema>;

let cachedEnv: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (!cachedEnv) {
    cachedEnv = EnvSchema.parse(process.env);
  }
  return cachedEnv;
}

export function resetEnvCacheForTests(): void {
  cachedEnv = null;
}
