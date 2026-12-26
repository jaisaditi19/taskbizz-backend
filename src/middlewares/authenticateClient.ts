// src/middlewares/authenticateClient.ts
import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { getCorePrisma, getOrgPrisma } from "../di/container";

export type ClientJwtPayload = {
  type: "CLIENT";
  clientId: string;
  orgId: string;
  groupId?: string | null;
};

export type ClientPortalContext = {
  clientId: string;
  orgId: string;
  orgName: string;
  clientName: string;
  groupId: string | null;
  isGroupPrimary: boolean;
  allowedClientIds: string[];
  orgPrisma: any;
};

declare global {
  namespace Express {
    interface Request {
      clientUser?: ClientPortalContext;
    }
  }
}

export async function authenticateClient(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const authHeader = req.headers.authorization;
  const cookieToken = req.cookies?.clientPortalToken as string | undefined;
  const headerToken =
    authHeader && authHeader.startsWith("Bearer ")
      ? authHeader.split(" ")[1]
      : undefined;

  const token = cookieToken || headerToken;
  if (!token) {
    return res.status(401).json({ ok: false, message: "No client token provided" });
  }

  try {
    const decoded = jwt.verify(
      token,
      process.env.JWT_SECRET as string
    ) as ClientJwtPayload;

    if (!decoded || decoded.type !== "CLIENT" || !decoded.clientId || !decoded.orgId) {
      return res.status(403).json({ ok: false, message: "Invalid client portal token" });
    }

    const orgPrisma = (await getOrgPrisma(decoded.orgId)) as any;

    const client = await orgPrisma.client.findUnique({
      where: { id: decoded.clientId },
      include: {
        primaryForGroups: {
          include: {
            members: {
              select: { id: true },
            },
          },
        },
      },
    });

    if (!client || client.status !== "ACTIVE" || client.portalEnabled === false) {
      return res.status(403).json({
        ok: false,
        message: "Client portal access is disabled or client is inactive",
      });
    }

    const allowedSet = new Set<string>([client.id]);
    const isGroupPrimary =
      Array.isArray(client.primaryForGroups) && client.primaryForGroups.length > 0;

    if (isGroupPrimary) {
      for (const grp of client.primaryForGroups) {
        for (const m of grp.members || []) {
          allowedSet.add(m.id);
        }
      }
    }

    let orgName = "Firm";
    try {
      const corePrisma = getCorePrisma();
      const org = await corePrisma.organization.findUnique({
        where: { id: decoded.orgId },
        select: { name: true },
      });
      if (org?.name) orgName = org.name;
    } catch {
      // ignore
    }

    req.clientUser = {
      clientId: client.id,
      orgId: decoded.orgId,
      orgName,
      clientName: client.name,
      groupId: client.groupId ?? null,
      isGroupPrimary,
      allowedClientIds: Array.from(allowedSet),
      orgPrisma,
    };

    return next();
  } catch (err) {
    return res.status(401).json({ ok: false, message: "Invalid or expired client token" });
  }
}
