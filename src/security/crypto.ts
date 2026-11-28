import { hash, verify, type Options as Argon2Options } from "@node-rs/argon2";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { getEnv } from "@/lib/env";

// Argon2id (default normative algorithm = 2) tuned for secure interactive login without CPU starvation
const ARGON2_OPTIONS: Argon2Options = {
  memoryCost: 19_456, // 19 MiB (OWASP recommended minimum)
  timeCost: 2,
  parallelism: 1,
};

export async function hashPassword(plain: string): Promise<string> {
  return hash(plain, ARGON2_OPTIONS);
}

export async function verifyPassword(params: {
  hash: string;
  password: string;
}): Promise<boolean> {
  try {
    return await verify(params.hash, params.password);
  } catch {
    return false;
  }
}

function getMasterKey(): Buffer {
  const hex = getEnv().CREDENTIAL_ENCRYPTION_KEY;
  return Buffer.from(hex, "hex");
}

/**
 * Encrypts sensitive secrets at rest using AES-256-GCM (v1:iv:tag:ciphertext).
 */
export function encryptSecret(plaintext: string): string {
  const key = getMasterKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    "v1",
    iv.toString("base64url"),
    tag.toString("base64url"),
    encrypted.toString("base64url"),
  ].join(":");
}

export function decryptSecret(encoded: string): string {
  const parts = encoded.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("Invalid encrypted secret format");
  }
  const [, ivB64, tagB64, dataB64] = parts;
  const key = getMasterKey();
  const iv = Buffer.from(ivB64!, "base64url");
  const tag = Buffer.from(tagB64!, "base64url");
  const data = Buffer.from(dataB64!, "base64url");
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString(
    "utf8",
  );
}

export function sha256Hex(input: string | Buffer): string {
  return createHash("sha256").update(input).digest("hex");
}

export function hmacSha256Hex(secret: string, message: string): string {
  return createHmac("sha256", secret).update(message).digest("hex");
}

export function safeEqualHex(aHex: string, bHex: string): boolean {
  try {
    const a = Buffer.from(aHex, "hex");
    const b = Buffer.from(bHex, "hex");
    if (a.length === 0 || a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function generateApiKey(prefix = "wak"): {
  rawKey: string;
  keyPrefix: string;
  keyHash: string;
} {
  const rand = randomBytes(24).toString("base64url");
  const keyId = randomBytes(4).toString("hex");
  const keyPrefix = `${prefix}_${keyId}`;
  const rawKey = `${keyPrefix}_${rand}`;
  return {
    rawKey,
    keyPrefix,
    keyHash: sha256Hex(rawKey),
  };
}

/**
 * Signed request verification: X-Signature = hex(HMAC_SHA256(secret, `${timestamp}.${rawBody}`))
 * with replay window enforcement (default 300s).
 */
export function signPayload(
  secret: string,
  timestampSec: number,
  rawBody: string,
): string {
  return hmacSha256Hex(secret, `${timestampSec}.${rawBody}`);
}

export function verifySignedPayload(params: {
  secret: string;
  timestampHeader: string | null;
  signatureHeader: string | null;
  rawBody: string;
  maxSkewSeconds?: number;
  nowMs?: number;
}): { valid: boolean; reason?: string } {
  const {
    secret,
    timestampHeader,
    signatureHeader,
    rawBody,
    maxSkewSeconds = 300,
    nowMs = Date.now(),
  } = params;
  if (!secret) return { valid: false, reason: "SECRET_NOT_CONFIGURED" };
  if (!timestampHeader || !signatureHeader) {
    return { valid: false, reason: "MISSING_SIGNATURE_HEADERS" };
  }
  const ts = Number(timestampHeader);
  if (!Number.isFinite(ts)) {
    return { valid: false, reason: "INVALID_TIMESTAMP" };
  }
  const skew = Math.abs(Math.floor(nowMs / 1000) - ts);
  if (skew > maxSkewSeconds) {
    return { valid: false, reason: "TIMESTAMP_OUT_OF_WINDOW" };
  }
  const cleanSig = signatureHeader.replace(/^sha256=/i, "");
  const expected = signPayload(secret, ts, rawBody);
  if (!safeEqualHex(cleanSig, expected)) {
    return { valid: false, reason: "INVALID_SIGNATURE" };
  }
  return { valid: true };
}
