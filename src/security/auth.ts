import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { twoFactor, admin } from "better-auth/plugins";
import { nextCookies } from "better-auth/next-js";
import { getPrisma } from "@/infrastructure/db/prisma";
import { getEnv } from "@/lib/env";
import { hashPassword, verifyPassword } from "@/security/crypto";

let authInstance: ReturnType<typeof createAuth> | null = null;

function createAuth() {
  const env = getEnv();
  const prisma = getPrisma();

  return betterAuth({
    appName: env.APP_NAME,
    baseURL: env.AUTH_URL,
    secret: env.AUTH_SECRET,
    database: prismaAdapter(prisma, {
      provider: "postgresql",
      transaction: true,
    }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: true, // §03 Administrator-controlled account creation only
      minPasswordLength: 10,
      maxPasswordLength: 128,
      revokeSessionsOnPasswordReset: true,
      password: {
        hash: hashPassword,
        verify: verifyPassword,
      },
    },
    session: {
      expiresIn: 60 * 60 * 12, // 12 hours
      updateAge: 60 * 30, // refresh at most every 30m (no write on every request)
    },
    rateLimit: {
      enabled: env.NODE_ENV !== "test",
      storage: "database",
      window: 60,
      max: 120,
      customRules: {
        "/sign-in/email": { window: 60, max: 10 },
        "/two-factor/*": { window: 60, max: 10 },
      },
    },
    user: {
      additionalFields: {
        username: { type: "string", required: false },
        displayNameAr: { type: "string", required: false },
        locale: { type: "string", required: false, defaultValue: "ar" },
        isSuperAdmin: { type: "boolean", required: false, defaultValue: false },
        employeeId: { type: "string", required: false },
        mustChangePassword: {
          type: "boolean",
          required: false,
          defaultValue: false,
        },
        status: { type: "string", required: false, defaultValue: "ACTIVE" },
      },
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            const user = await prisma.user.findUnique({
              where: { id: session.userId },
              select: { status: true, banned: true },
            });
            if (!user || user.status !== "ACTIVE" || user.banned) {
              return false;
            }
            return { data: session };
          },
          after: async (session) => {
            await prisma.user
              .update({
                where: { id: session.userId },
                data: { lastLoginAt: new Date() },
              })
              .catch(() => undefined);
          },
        },
      },
    },
    plugins: [
      twoFactor({
        issuer: env.APP_NAME,
      }),
      admin(),
      nextCookies(),
    ],
  });
}

export function getAuth() {
  if (!authInstance) {
    authInstance = createAuth();
  }
  return authInstance;
}
