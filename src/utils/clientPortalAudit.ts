// src/utils/clientPortalAudit.ts
import type { Request } from "express";

function extractIp(req?: Request): string | null {
  if (!req) return null;
  const fwd = req.headers["x-forwarded-for"];
  if (typeof fwd === "string" && fwd.trim()) {
    return fwd.split(",")[0].trim();
  }
  return req.ip || null;
}

export async function logClientPortalActivity(
  orgPrisma: any,
  params: {
    clientId: string;
    action: string;
    resourceType?: string | null;
    resourceId?: string | null;
    details?: Record<string, any> | null;
    req?: Request;
  }
): Promise<void> {
  try {
    await orgPrisma.clientPortalAuditLog.create({
      data: {
        clientId: params.clientId,
        action: params.action,
        resourceType: params.resourceType ?? null,
        resourceId: params.resourceId ?? null,
        details: params.details ?? undefined,
        ipAddress: extractIp(params.req),
        userAgent: params.req?.headers["user-agent"]
          ? String(params.req.headers["user-agent"]).slice(0, 500)
          : null,
      },
    });
  } catch (err) {
    console.warn("[clientPortalAudit] Failed to write audit log (non-fatal):", err);
  }
}
