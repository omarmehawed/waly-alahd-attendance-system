import { getPrisma } from "@/infrastructure/db/prisma";

// =============================================================================
// §30 Event-Driven Notifications with Grouping, Deduplication & Cooldown
// =============================================================================

export interface EmitNotificationInput {
  organizationId?: string | null;
  userId: string;
  type: string;
  severity?: "INFO" | "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  title: string;
  body?: string;
  link?: string;
  groupKey?: string;
  defaultCooldownSeconds?: number;
}

export async function emitNotification(
  input: EmitNotificationInput,
): Promise<{ notificationId: string; deduplicated: boolean }> {
  const prisma = getPrisma();

  const pref = await prisma.notificationPreference.findUnique({
    where: {
      userId_type_channel: {
        userId: input.userId,
        type: input.type,
        channel: "IN_APP",
      },
    },
  });

  if (pref && !pref.enabled) {
    return { notificationId: "SUPPRESSED_BY_PREFERENCE", deduplicated: true };
  }

  const cooldownSec = pref?.cooldownSeconds ?? input.defaultCooldownSeconds ?? 900;
  const cutoff = new Date(Date.now() - cooldownSec * 1000);

  if (input.groupKey) {
    const existing = await prisma.notification.findFirst({
      where: {
        userId: input.userId,
        groupKey: input.groupKey,
        lastOccurredAt: { gte: cutoff },
      },
      orderBy: { lastOccurredAt: "desc" },
    });

    if (existing) {
      const updated = await prisma.notification.update({
        where: { id: existing.id },
        data: {
          occurrences: { increment: 1 },
          lastOccurredAt: new Date(),
          readAt: null,
        },
      });
      return { notificationId: updated.id, deduplicated: true };
    }
  }

  const created = await prisma.notification.create({
    data: {
      organizationId: input.organizationId ?? null,
      userId: input.userId,
      type: input.type,
      severity: input.severity ?? "INFO",
      title: input.title,
      body: input.body ?? null,
      link: input.link ?? null,
      groupKey: input.groupKey ?? null,
    },
  });

  return { notificationId: created.id, deduplicated: false };
}
