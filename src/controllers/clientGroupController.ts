// src/controllers/clientGroupController.ts
import type { Request, Response } from "express";
import { getOrgPrisma } from "../di/container";

async function resolveOrgPrisma(req: Request) {
  const maybe = (req as any).orgPrisma;
  if (maybe) return maybe;
  const orgId = (req.user as any)?.orgId;
  if (!orgId) throw new Error("Organization ID required");
  return await getOrgPrisma(orgId);
}

/**
 * POST /api/client-groups
 * Create a client group (e.g. a family or business group) and optionally assign members.
 */
export async function createClientGroup(req: Request, res: Response) {
  try {
    const prisma = await resolveOrgPrisma(req);
    const {
      name,
      primaryClientId,
      memberClientIds = [],
      billingName,
      billingEmail,
      billingMobile,
      billingAddress,
      billingGstin,
      billingState,
      notes,
    } = req.body;

    if (!name || !String(name).trim()) {
      return res.status(400).json({ ok: false, message: "Group name is required" });
    }

    const allMemberIds = Array.from(
      new Set(
        [...(Array.isArray(memberClientIds) ? memberClientIds : []), primaryClientId].filter(
          Boolean
        )
      )
    ) as string[];

    const group = await prisma.$transaction(async (tx: any) => {
      const created = await tx.clientGroup.create({
        data: {
          name: String(name).trim(),
          primaryClientId: primaryClientId || null,
          billingName: billingName || null,
          billingEmail: billingEmail || null,
          billingMobile: billingMobile || null,
          billingAddress: billingAddress || null,
          billingGstin: billingGstin || null,
          billingState: billingState || null,
          notes: notes || null,
        },
      });

      if (allMemberIds.length > 0) {
        await tx.client.updateMany({
          where: { id: { in: allMemberIds } },
          data: { groupId: created.id },
        });
      }

      return tx.clientGroup.findUnique({
        where: { id: created.id },
        include: {
          primaryClient: true,
          members: {
            select: {
              id: true,
              name: true,
              panNumber: true,
              gstNumber: true,
              email: true,
              mobile: true,
              status: true,
            },
          },
        },
      });
    });

    return res.status(201).json({ ok: true, group });
  } catch (err: any) {
    console.error("createClientGroup error:", err);
    return res.status(500).json({ ok: false, message: err.message || "Failed to create client group" });
  }
}

/**
 * GET /api/client-groups
 */
export async function listClientGroups(req: Request, res: Response) {
  try {
    const prisma = await resolveOrgPrisma(req);
    const search = String(req.query.search || "").trim();

    const where: any = {};
    if (search) {
      where.OR = [
        { name: { contains: search, mode: "insensitive" } },
        { billingName: { contains: search, mode: "insensitive" } },
      ];
    }

    const groups = await prisma.clientGroup.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: {
        primaryClient: {
          select: { id: true, name: true, email: true, mobile: true, gstNumber: true, panNumber: true },
        },
        members: {
          select: { id: true, name: true, panNumber: true, gstNumber: true, status: true },
        },
        _count: {
          select: { invoices: true },
        },
      },
    });

    return res.json({ ok: true, groups });
  } catch (err: any) {
    console.error("listClientGroups error:", err);
    return res.status(500).json({ ok: false, message: err.message || "Failed to list client groups" });
  }
}

/**
 * GET /api/client-groups/:id
 */
export async function getClientGroupById(req: Request, res: Response) {
  try {
    const prisma = await resolveOrgPrisma(req);
    const { id } = req.params;

    const group = await prisma.clientGroup.findUnique({
      where: { id },
      include: {
        primaryClient: true,
        members: true,
        invoices: {
          orderBy: { issueDate: "desc" },
          take: 20,
        },
      },
    });

    if (!group) {
      return res.status(404).json({ ok: false, message: "Client group not found" });
    }

    return res.json({ ok: true, group });
  } catch (err: any) {
    console.error("getClientGroupById error:", err);
    return res.status(500).json({ ok: false, message: err.message || "Failed to get client group" });
  }
}

/**
 * PUT /api/client-groups/:id
 */
export async function updateClientGroup(req: Request, res: Response) {
  try {
    const prisma = await resolveOrgPrisma(req);
    const { id } = req.params;
    const {
      name,
      primaryClientId,
      memberClientIds,
      billingName,
      billingEmail,
      billingMobile,
      billingAddress,
      billingGstin,
      billingState,
      notes,
    } = req.body;

    const existing = await prisma.clientGroup.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ ok: false, message: "Client group not found" });
    }

    const updated = await prisma.$transaction(async (tx: any) => {
      await tx.clientGroup.update({
        where: { id },
        data: {
          ...(name !== undefined ? { name: String(name).trim() } : {}),
          ...(primaryClientId !== undefined ? { primaryClientId: primaryClientId || null } : {}),
          ...(billingName !== undefined ? { billingName: billingName || null } : {}),
          ...(billingEmail !== undefined ? { billingEmail: billingEmail || null } : {}),
          ...(billingMobile !== undefined ? { billingMobile: billingMobile || null } : {}),
          ...(billingAddress !== undefined ? { billingAddress: billingAddress || null } : {}),
          ...(billingGstin !== undefined ? { billingGstin: billingGstin || null } : {}),
          ...(billingState !== undefined ? { billingState: billingState || null } : {}),
          ...(notes !== undefined ? { notes: notes || null } : {}),
        },
      });

      if (Array.isArray(memberClientIds)) {
        const desiredIds = Array.from(
          new Set(
            [...memberClientIds, primaryClientId ?? existing.primaryClientId].filter(
              Boolean
            )
          )
        ) as string[];

        // Clear old members not in desiredIds
        await tx.client.updateMany({
          where: { groupId: id, id: { notIn: desiredIds } },
          data: { groupId: null },
        });

        // Assign desired members
        if (desiredIds.length > 0) {
          await tx.client.updateMany({
            where: { id: { in: desiredIds } },
            data: { groupId: id },
          });
        }
      }

      return tx.clientGroup.findUnique({
        where: { id },
        include: {
          primaryClient: true,
          members: true,
        },
      });
    });

    return res.json({ ok: true, group: updated });
  } catch (err: any) {
    console.error("updateClientGroup error:", err);
    return res.status(500).json({ ok: false, message: err.message || "Failed to update client group" });
  }
}

/**
 * POST /api/client-groups/:id/members
 * Add or remove clients from a group without replacing the whole list.
 */
export async function updateClientGroupMembers(req: Request, res: Response) {
  try {
    const prisma = await resolveOrgPrisma(req);
    const { id } = req.params;
    const { addClientIds = [], removeClientIds = [] } = req.body;

    const existing = await prisma.clientGroup.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ ok: false, message: "Client group not found" });
    }

    await prisma.$transaction(async (tx: any) => {
      if (Array.isArray(addClientIds) && addClientIds.length > 0) {
        await tx.client.updateMany({
          where: { id: { in: addClientIds } },
          data: { groupId: id },
        });
      }
      if (Array.isArray(removeClientIds) && removeClientIds.length > 0) {
        await tx.client.updateMany({
          where: { id: { in: removeClientIds }, groupId: id },
          data: { groupId: null },
        });
      }
    });

    const group = await prisma.clientGroup.findUnique({
      where: { id },
      include: { primaryClient: true, members: true },
    });

    return res.json({ ok: true, group });
  } catch (err: any) {
    console.error("updateClientGroupMembers error:", err);
    return res.status(500).json({ ok: false, message: err.message || "Failed to update group members" });
  }
}

/**
 * DELETE /api/client-groups/:id
 */
export async function deleteClientGroup(req: Request, res: Response) {
  try {
    const prisma = await resolveOrgPrisma(req);
    const { id } = req.params;

    await prisma.clientGroup.delete({ where: { id } });
    return res.json({ ok: true, message: "Client group deleted" });
  } catch (err: any) {
    console.error("deleteClientGroup error:", err);
    return res.status(500).json({ ok: false, message: err.message || "Failed to delete client group" });
  }
}
