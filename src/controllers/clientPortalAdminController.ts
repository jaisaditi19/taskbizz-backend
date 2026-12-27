// src/controllers/clientPortalAdminController.ts
import type { Request, Response } from "express";
import { getCorePrisma, getOrgPrisma } from "../di/container";
import { sendOrgEmail } from "../utils/orgEmailDispatcher";
import { sendTaskBizzServiceUpdate } from "../integrations/whatsapp/myoperator";
import { logClientPortalActivity } from "../utils/clientPortalAudit";

async function resolveOrgPrisma(req: Request) {
  const maybe = (req as any).orgPrisma;
  if (maybe) return maybe;
  const orgId = (req.user as any)?.orgId;
  if (!orgId) throw new Error("Organization ID required");
  return (await getOrgPrisma(orgId)) as any;
}

function slugifyOrgName(raw: string): string {
  return String(raw || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * PATCH /api/client/:id/portal-access
 * Body: { portalEnabled: boolean }
 */
export async function toggleClientPortalAccess(req: Request, res: Response) {
  try {
    const prisma = await resolveOrgPrisma(req);
    const adminUserId = (req.user as any)?.id;
    const { id } = req.params;
    const { portalEnabled } = req.body || {};

    if (typeof portalEnabled !== "boolean") {
      return res.status(400).json({
        ok: false,
        message: "portalEnabled (boolean) is required",
      });
    }

    const existing = await prisma.client.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ ok: false, message: "Client not found" });
    }

    const updated = await prisma.client.update({
      where: { id },
      data: { portalEnabled },
      select: {
        id: true,
        name: true,
        email: true,
        mobile: true,
        portalEnabled: true,
        portalLastLoginAt: true,
      },
    });

    await logClientPortalActivity(prisma, {
      clientId: id,
      action: portalEnabled ? "PORTAL_ACCESS_ENABLED" : "PORTAL_ACCESS_DISABLED",
      resourceType: "PORTAL_ACCESS",
      details: { adminUserId, portalEnabled },
      req,
    });

    return res.json({ ok: true, client: updated });
  } catch (err: any) {
    console.error("toggleClientPortalAccess error:", err);
    return res.status(500).json({
      ok: false,
      message: err.message || "Failed to update portal access",
    });
  }
}

/**
 * POST /api/client/:id/portal-invite
 * Body: { sendEmail?: boolean, sendWhatsapp?: boolean }
 */
export async function sendClientPortalInvite(req: Request, res: Response) {
  try {
    const orgId = (req.user as any)?.orgId;
    const adminUserId = (req.user as any)?.id;
    const prisma = await resolveOrgPrisma(req);
    const { id } = req.params;
    const { sendEmail = true, sendWhatsapp = false } = req.body || {};

    const client = await prisma.client.findUnique({ where: { id } });
    if (!client) {
      return res.status(404).json({ ok: false, message: "Client not found" });
    }

    if (client.status !== "ACTIVE") {
      return res.status(400).json({
        ok: false,
        message: "Cannot invite an inactive client",
      });
    }

    // Ensure portal access is enabled when sending an invite
    if (!client.portalEnabled) {
      await prisma.client.update({
        where: { id },
        data: { portalEnabled: true },
      });
    }

    const corePrisma = getCorePrisma();
    const org = await corePrisma.organization.findUnique({
      where: { id: orgId },
      select: { id: true, name: true, dbName: true },
    });

    const orgSlug = org?.dbName || slugifyOrgName(org?.name || "") || orgId;
    const portalBase = (
      process.env.CLIENT_PORTAL_BASE_URL ||
      process.env.WEB_ORIGIN?.split(",")[0]?.trim() ||
      "https://portal.taskbizz.com"
    ).replace(/\/+$/, "");
    const portalUrl = `${portalBase}/c/${orgSlug}/login`;

    let emailSent = false;
    if (sendEmail && client.email) {
      await sendOrgEmail(prisma, {
        to: client.email,
        subject: `You're invited to the ${org?.name || "TaskBizz"} Client Portal`,
        text: `Hello ${client.name},\n\n${org?.name || "Your firm"} has enabled Client Portal access for you.\n\nSign in using your registered email (${client.email}) via OTP at:\n${portalUrl}\n\nThank you!`,
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; color: #111827;">
            <h2 style="color: #1E3A8A;">${org?.name || "TaskBizz"} — Client Portal</h2>
            <p>Hello <strong>${client.name}</strong>,</p>
            <p>Your Client Portal access is ready. You can track your tasks, upload documents, and view/download invoices anytime.</p>
            <p style="margin: 20px 0;">
              <a href="${portalUrl}" style="background:#2563eb;color:#ffffff;padding:12px 22px;text-decoration:none;border-radius:6px;font-weight:bold;display:inline-block;">
                Open Client Portal
              </a>
            </p>
            <p style="font-size: 13px; color: #4B5563;">
              Sign in using your registered email (<strong>${client.email}</strong>) with a one-time OTP.<br/>
              Portal URL: <a href="${portalUrl}">${portalUrl}</a>
            </p>
          </div>
        `,
      });
      emailSent = true;
    }

    let whatsappResult: { success: boolean; error?: string } | null = null;
    if (sendWhatsapp && client.mobile) {
      whatsappResult = await sendTaskBizzServiceUpdate({
        phone: client.mobile,
        organizationName: org?.name || "TaskBizz",
        clientName: client.name,
        work: `Client Portal Access (${portalUrl})`,
        dueDate: new Date().toLocaleDateString("en-IN"),
        assignedTo: org?.name || "Team",
        status: "ACTIVE",
        refId: `INVITE-${client.id}`,
        orgPrisma: prisma,
        clientId: client.id,
        userId: adminUserId,
      });
    }

    await logClientPortalActivity(prisma, {
      clientId: id,
      action: "PORTAL_INVITE_SENT",
      resourceType: "PORTAL_ACCESS",
      details: {
        adminUserId,
        portalUrl,
        emailSent,
        whatsappSent: Boolean(whatsappResult?.success),
      },
      req,
    });

    return res.json({
      ok: true,
      portalUrl,
      emailSent,
      whatsappResult,
    });
  } catch (err: any) {
    console.error("sendClientPortalInvite error:", err);
    return res.status(500).json({
      ok: false,
      message: err.message || "Failed to send portal invite",
    });
  }
}

/**
 * GET /api/client/portal/audit-logs
 * Query: ?clientId=&action=&from=&to=&page=1&limit=30
 */
export async function listClientPortalAuditLogs(req: Request, res: Response) {
  try {
    const prisma = await resolveOrgPrisma(req);
    const {
      clientId,
      action,
      from,
      to,
      page = "1",
      limit = "30",
    } = req.query as Record<string, string | undefined>;

    const pageNum = Math.max(1, parseInt(page || "1", 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit || "30", 10) || 30));
    const skip = (pageNum - 1) * limitNum;

    const where: any = {};
    if (clientId) where.clientId = clientId;
    if (action) where.action = action;
    if (from || to) {
      where.createdAt = {};
      if (from) where.createdAt.gte = new Date(from);
      if (to) where.createdAt.lte = new Date(to);
    }

    const [total, logs] = await Promise.all([
      prisma.clientPortalAuditLog.count({ where }),
      prisma.clientPortalAuditLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: limitNum,
        include: {
          client: {
            select: {
              id: true,
              name: true,
              email: true,
              mobile: true,
              portalEnabled: true,
              portalLastLoginAt: true,
            },
          },
        },
      }),
    ]);

    return res.json({
      ok: true,
      page: pageNum,
      limit: limitNum,
      total,
      totalPages: Math.ceil(total / limitNum),
      logs,
    });
  } catch (err: any) {
    console.error("listClientPortalAuditLogs error:", err);
    return res.status(500).json({
      ok: false,
      message: err.message || "Failed to fetch client portal audit logs",
    });
  }
}

/**
 * GET /api/client/:id/portal-audit-logs
 */
export async function getClientPortalAuditLogsByClient(
  req: Request,
  res: Response
) {
  try {
    const prisma = await resolveOrgPrisma(req);
    const { id } = req.params;
    const pageNum = Math.max(1, parseInt(String(req.query.page || "1"), 10) || 1);
    const limitNum = Math.min(
      100,
      Math.max(1, parseInt(String(req.query.limit || "30"), 10) || 30)
    );
    const skip = (pageNum - 1) * limitNum;

    const client = await prisma.client.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        email: true,
        mobile: true,
        portalEnabled: true,
        portalLastLoginAt: true,
      },
    });
    if (!client) {
      return res.status(404).json({ ok: false, message: "Client not found" });
    }

    const [total, logs] = await Promise.all([
      prisma.clientPortalAuditLog.count({ where: { clientId: id } }),
      prisma.clientPortalAuditLog.findMany({
        where: { clientId: id },
        orderBy: { createdAt: "desc" },
        skip,
        take: limitNum,
      }),
    ]);

    return res.json({
      ok: true,
      client,
      page: pageNum,
      limit: limitNum,
      total,
      totalPages: Math.ceil(total / limitNum),
      logs,
    });
  } catch (err: any) {
    console.error("getClientPortalAuditLogsByClient error:", err);
    return res.status(500).json({
      ok: false,
      message: err.message || "Failed to fetch client audit logs",
    });
  }
}
