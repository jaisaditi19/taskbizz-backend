// src/controllers/invoiceController.ts
import type { Request, Response } from "express";
import dayjs from "dayjs";
import { getCorePrisma, getOrgPrisma } from "../di/container";
import { paiseToRupees, rupeesToPaise } from "../config/walletRates";
import {
  generateClientInvoiceBuffer,
  uploadClientInvoicePdf,
  sendClientInvoiceEmail,
} from "../utils/clientInvoicePdf";
import { sendTaskBizzServiceUpdate } from "../integrations/whatsapp/myoperator";

async function resolveOrgPrisma(req: Request) {
  const maybe = (req as any).orgPrisma;
  if (maybe) return maybe;
  const orgId = (req.user as any)?.orgId;
  if (!orgId) throw new Error("Organization ID required");
  return (await getOrgPrisma(orgId)) as any;
}

async function getOrInitSettings(prisma: any, orgId: string) {
  let settings = await prisma.invoiceSettings.findFirst();
  if (!settings) {
    let firmName = "My Firm";
    try {
      const corePrisma = getCorePrisma();
      const org = await corePrisma.organization.findUnique({
        where: { id: orgId },
        select: { name: true },
      });
      if (org?.name) firmName = org.name;
    } catch {
      // Fallback to default name
    }

    settings = await prisma.invoiceSettings.create({
      data: {
        firmName,
        prefix: "INV",
        nextNumber: 1,
        padding: 4,
        gstEnabled: true,
        defaultTaxRate: 18,
        defaultSacCode: "998231",
        defaultDueDays: 15,
      },
    });
  }
  return settings;
}

function formatInvoice(inv: any) {
  if (!inv) return null;
  return {
    ...inv,
    subtotalRupees: paiseToRupees(inv.subtotalPaise),
    discountRupees: paiseToRupees(inv.discountPaise),
    cgstRupees: paiseToRupees(inv.cgstPaise),
    sgstRupees: paiseToRupees(inv.sgstPaise),
    igstRupees: paiseToRupees(inv.igstPaise),
    totalRupees: paiseToRupees(inv.totalPaise),
    paidRupees: paiseToRupees(inv.paidPaise),
    balanceRupees: paiseToRupees(inv.balancePaise),
    items: Array.isArray(inv.items)
      ? inv.items.map((it: any) => ({
          ...it,
          rateRupees: paiseToRupees(it.ratePaise),
          discountRupees: paiseToRupees(it.discountPaise),
          taxableRupees: paiseToRupees(it.taxablePaise),
          taxRupees: paiseToRupees(it.taxPaise),
          totalRupees: paiseToRupees(it.totalPaise),
        }))
      : undefined,
    payments: Array.isArray(inv.payments)
      ? inv.payments.map((p: any) => ({
          ...p,
          amountRupees: paiseToRupees(p.amountPaise),
        }))
      : undefined,
  };
}

async function enrichInvoiceItems(db: any, items: any[]) {
  const itemClientIds = Array.from(
    new Set(items.map((i: any) => i.clientId).filter(Boolean))
  ) as string[];
  const itemClientMap = new Map<string, any>();
  if (itemClientIds.length > 0) {
    const foundClients = await db.client.findMany({
      where: { id: { in: itemClientIds } },
      select: { id: true, name: true, panNumber: true },
    });
    for (const c of foundClients) itemClientMap.set(c.id, c);
  }

  // Resolve taskId (accepts either Task.id or TaskOccurrence.id)
  const rawTaskIds = Array.from(
    new Set(items.map((i: any) => i.taskId).filter(Boolean))
  ) as string[];
  const validTaskIdMap = new Map<string, string>();
  if (rawTaskIds.length > 0) {
    const [foundTasks, foundOccurrences] = await Promise.all([
      db.task.findMany({
        where: { id: { in: rawTaskIds } },
        select: { id: true },
      }),
      db.taskOccurrence.findMany({
        where: { id: { in: rawTaskIds } },
        select: { id: true, taskId: true },
      }),
    ]);
    for (const t of foundTasks) validTaskIdMap.set(t.id, t.id);
    for (const o of foundOccurrences) {
      if (!validTaskIdMap.has(o.id)) {
        validTaskIdMap.set(o.id, o.taskId);
      }
    }
  }

  // Resolve optional catalog items (by catalogItemId or itemCode)
  const catalogIds = Array.from(
    new Set(items.map((i: any) => i.catalogItemId).filter(Boolean))
  ) as string[];
  const catalogCodes = Array.from(
    new Set(items.map((i: any) => i.itemCode).filter(Boolean).map((c: any) => String(c).trim().toUpperCase()))
  ) as string[];
  const catalogById = new Map<string, any>();
  const catalogByCode = new Map<string, any>();
  if (catalogIds.length > 0 || catalogCodes.length > 0) {
    const foundCatalog = await db.invoiceCatalogItem
      .findMany({
        where: {
          OR: [
            ...(catalogIds.length > 0 ? [{ id: { in: catalogIds } }] : []),
            ...(catalogCodes.length > 0 ? [{ itemCode: { in: catalogCodes } }] : []),
          ],
        },
      })
      .catch(() => []);
    for (const c of foundCatalog) {
      catalogById.set(c.id, c);
      catalogByCode.set(String(c.itemCode).toUpperCase(), c);
    }
  }

  return items.map((item: any) => {
    const member = item.clientId ? itemClientMap.get(item.clientId) : null;
    const resolvedTaskId = item.taskId
      ? validTaskIdMap.get(item.taskId) ?? null
      : null;
    const cat =
      (item.catalogItemId ? catalogById.get(item.catalogItemId) : null) ||
      (item.itemCode ? catalogByCode.get(String(item.itemCode).trim().toUpperCase()) : null);
    return {
      ...item,
      taskId: resolvedTaskId,
      catalogItemId: cat?.id ?? item.catalogItemId ?? null,
      itemCode: cat?.itemCode ?? item.itemCode ?? null,
      description:
        item.description ||
        (cat ? (cat.description ? `${cat.name} - ${cat.description}` : cat.name) : ""),
      sacCode: item.sacCode ?? cat?.hsnSacCode ?? undefined,
      ratePaise:
        item.ratePaise != null
          ? item.ratePaise
          : item.rate != null
            ? undefined
            : cat?.pricePaise,
      taxRate: item.taxRate !== undefined ? item.taxRate : cat?.taxRate,
      memberName: item.memberName || member?.name || null,
      memberPan: item.memberPan || member?.panNumber || null,
    };
  });
}

function computeLineItemsAndTotals(
  itemsInput: any[],
  settings: any,
  isInterState: boolean,
  type: string
) {
  let subtotalPaise = 0;
  let totalDiscountPaise = 0;
  let totalTaxPaise = 0;
  let grandTotalPaise = 0;

  const computedItems = itemsInput.map((item: any) => {
    const quantity = Math.max(0.01, Number(item.quantity ?? 1));
    const ratePaise =
      item.ratePaise != null
        ? Math.round(Number(item.ratePaise))
        : rupeesToPaise(Number(item.rate ?? 0));
    const discountPaise =
      item.discountPaise != null
        ? Math.round(Number(item.discountPaise))
        : rupeesToPaise(Number(item.discount ?? 0));

    const grossPaise = Math.round(quantity * ratePaise);
    const taxablePaise = Math.max(0, grossPaise - discountPaise);

    const applyTax =
      type !== "PROFORMA" ? settings.gstEnabled : settings.gstEnabled;
    const taxRate = applyTax
      ? Number(item.taxRate ?? settings.defaultTaxRate ?? 0)
      : 0;
    const taxPaise = Math.round((taxablePaise * taxRate) / 100);
    const totalPaise = taxablePaise + taxPaise;

    subtotalPaise += grossPaise;
    totalDiscountPaise += discountPaise;
    totalTaxPaise += taxPaise;
    grandTotalPaise += totalPaise;

    return {
      clientId: item.clientId || null,
      memberName: item.memberName || null,
      memberPan: item.memberPan || null,
      taskId: item.taskId || null,
      catalogItemId: item.catalogItemId || null,
      itemCode: item.itemCode || null,
      description: String(item.description || "").trim(),
      sacCode: item.sacCode || settings.defaultSacCode || null,
      quantity,
      ratePaise,
      discountPaise,
      taxRate,
      taxablePaise,
      taxPaise,
      totalPaise,
    };
  });

  const igstPaise = isInterState ? totalTaxPaise : 0;
  const cgstPaise = isInterState ? 0 : Math.floor(totalTaxPaise / 2);
  const sgstPaise = isInterState ? 0 : totalTaxPaise - cgstPaise;

  return {
    computedItems,
    subtotalPaise,
    discountPaise: totalDiscountPaise,
    cgstPaise,
    sgstPaise,
    igstPaise,
    totalPaise: grandTotalPaise,
  };
}

/* ------------------ Invoice Settings ------------------ */

export async function getInvoiceSettings(req: Request, res: Response) {
  try {
    const orgId = (req.user as any)?.orgId;
    const prisma = await resolveOrgPrisma(req);
    const settings = await getOrInitSettings(prisma, orgId);
    return res.json({ ok: true, settings });
  } catch (err: any) {
    console.error("getInvoiceSettings error:", err);
    return res.status(500).json({ ok: false, message: err.message || "Failed to load invoice settings" });
  }
}

export async function updateInvoiceSettings(req: Request, res: Response) {
  try {
    const orgId = (req.user as any)?.orgId;
    const prisma = await resolveOrgPrisma(req);
    const current = await getOrInitSettings(prisma, orgId);

    const allowedFields = [
      "firmName",
      "gstin",
      "pan",
      "address",
      "city",
      "state",
      "pincode",
      "email",
      "phone",
      "logoUrl",
      "prefix",
      "nextNumber",
      "padding",
      "gstEnabled",
      "defaultTaxRate",
      "defaultSacCode",
      "bankName",
      "accountName",
      "accountNumber",
      "ifscCode",
      "upiId",
      "defaultDueDays",
      "defaultNotes",
      "defaultTerms",
    ];

    const data: Record<string, any> = {};
    for (const key of allowedFields) {
      if (req.body[key] !== undefined) {
        data[key] = req.body[key];
      }
    }

    const settings = await prisma.invoiceSettings.update({
      where: { id: current.id },
      data,
    });

    return res.json({ ok: true, settings });
  } catch (err: any) {
    console.error("updateInvoiceSettings error:", err);
    return res.status(500).json({ ok: false, message: err.message || "Failed to update invoice settings" });
  }
}

/* ------------------ Unbilled Tasks Lookup ------------------ */

/**
 * GET /api/invoices/unbilled-tasks?clientId=... OR ?clientGroupId=...
 * Fetches unbilled tasks for a single client or across all members of a ClientGroup.
 */
export async function getUnbilledTasks(req: Request, res: Response) {
  try {
    const prisma = await resolveOrgPrisma(req);
    const { clientId, clientGroupId, includeOpen } = req.query as {
      clientId?: string;
      clientGroupId?: string;
      includeOpen?: string;
    };

    if (!clientId && !clientGroupId) {
      return res.status(400).json({
        ok: false,
        message: "Provide either clientId or clientGroupId",
      });
    }

    let clientIds: string[] = [];
    let clientsMap = new Map<string, any>();

    if (clientGroupId) {
      const group = await prisma.clientGroup.findUnique({
        where: { id: clientGroupId },
        include: {
          members: {
            select: { id: true, name: true, panNumber: true, gstNumber: true },
          },
        },
      });
      if (!group) {
        return res.status(404).json({ ok: false, message: "Client group not found" });
      }
      for (const m of group.members) {
        clientIds.push(m.id);
        clientsMap.set(m.id, m);
      }
    } else if (clientId) {
      const client = await prisma.client.findUnique({
        where: { id: clientId },
        select: { id: true, name: true, panNumber: true, gstNumber: true },
      });
      if (!client) {
        return res.status(404).json({ ok: false, message: "Client not found" });
      }
      clientIds = [client.id];
      clientsMap.set(client.id, client);
    }

    if (clientIds.length === 0) {
      return res.json({ ok: true, tasks: [] });
    }

    const taskWhere: any = {
      clientId: { in: clientIds },
      isBilled: false,
    };

    if (includeOpen !== "true") {
      taskWhere.status = { in: ["COMPLETED", "APPROVED"] };
    }

    const occWhere: any = {
      clientId: { in: clientIds },
      task: { isBilled: false },
    };

    if (includeOpen !== "true") {
      occWhere.OR = [
        { isCompleted: true },
        { status: { in: ["COMPLETED", "APPROVED"] } },
      ];
    }

    const [tasks, occurrences] = await Promise.all([
      prisma.task.findMany({
        where: taskWhere,
        orderBy: { dueDate: "desc" },
        select: {
          id: true,
          title: true,
          description: true,
          status: true,
          dueDate: true,
          updatedAt: true,
          clientId: true,
          project: {
            select: {
              id: true,
              name: true,
              defaultCatalogItem: {
                select: {
                  id: true,
                  itemCode: true,
                  name: true,
                  description: true,
                  hsnSacCode: true,
                  pricePaise: true,
                  taxRate: true,
                  isActive: true,
                },
              },
            },
          },
        },
      }),
      prisma.taskOccurrence.findMany({
        where: occWhere,
        orderBy: { dueDate: "desc" },
        select: {
          id: true,
          taskId: true,
          title: true,
          description: true,
          status: true,
          isCompleted: true,
          completedAt: true,
          dueDate: true,
          updatedAt: true,
          clientId: true,
          task: {
            select: {
              project: {
                select: {
                  id: true,
                  name: true,
                  defaultCatalogItem: {
                    select: {
                      id: true,
                      itemCode: true,
                      name: true,
                      description: true,
                      hsnSacCode: true,
                      pricePaise: true,
                      taxRate: true,
                      isActive: true,
                    },
                  },
                },
              },
            },
          },
        },
      }),
    ]);

    // Prefer completed occurrences when present; include standalone completed master tasks too
    const taskIdsFromOccurrences = new Set(occurrences.map((o: any) => o.taskId));
    const standaloneTasks = tasks.filter(
      (t: any) => !taskIdsFromOccurrences.has(t.id)
    );

    const enrichedOccurrences = occurrences.map((o: any) => {
      const c = o.clientId ? clientsMap.get(o.clientId) : null;
      const isDone =
        o.isCompleted || o.status === "COMPLETED" || o.status === "APPROVED";
      const completedAt = o.completedAt ?? (isDone ? o.updatedAt : null);
      const rawCat = o.task?.project?.defaultCatalogItem;
      const catalogItem =
        rawCat && rawCat.isActive !== false
          ? {
              id: rawCat.id,
              itemCode: rawCat.itemCode,
              name: rawCat.name,
              description: rawCat.description,
              hsnSacCode: rawCat.hsnSacCode,
              pricePaise: rawCat.pricePaise,
              priceRupees: paiseToRupees(rawCat.pricePaise || 0),
              taxRate: rawCat.taxRate,
            }
          : null;
      return {
        id: o.id, // unique TaskOccurrence.id so recurring occurrences don't collide in UI selection
        taskId: o.taskId, // master Task.id for InvoiceItem linkage
        occurrenceId: o.id,
        title: o.title,
        description: o.description,
        status: o.isCompleted ? "COMPLETED" : o.status,
        dueDate: o.dueDate,
        dueDateFormatted: o.dueDate
          ? dayjs(o.dueDate).format("DD MMM YYYY")
          : null,
        completedAt,
        completedAtFormatted: completedAt
          ? dayjs(completedAt).format("DD MMM YYYY")
          : null,
        periodMonth: o.dueDate
          ? dayjs(o.dueDate).format("MMM YYYY")
          : completedAt
          ? dayjs(completedAt).format("MMM YYYY")
          : null,
        clientId: o.clientId,
        project: o.task?.project
          ? { id: o.task.project.id, name: o.task.project.name }
          : null,
        catalogItem,
        clientName: c?.name ?? null,
        clientPan: c?.panNumber ?? null,
      };
    });

    const enrichedTasks = standaloneTasks.map((t: any) => {
      const c = t.clientId ? clientsMap.get(t.clientId) : null;
      const isDone = t.status === "COMPLETED" || t.status === "APPROVED";
      const completedAt = isDone ? t.updatedAt : null;
      const rawCat = t.project?.defaultCatalogItem;
      const catalogItem =
        rawCat && rawCat.isActive !== false
          ? {
              id: rawCat.id,
              itemCode: rawCat.itemCode,
              name: rawCat.name,
              description: rawCat.description,
              hsnSacCode: rawCat.hsnSacCode,
              pricePaise: rawCat.pricePaise,
              priceRupees: paiseToRupees(rawCat.pricePaise || 0),
              taxRate: rawCat.taxRate,
            }
          : null;
      return {
        ...t,
        project: t.project ? { id: t.project.id, name: t.project.name } : null,
        catalogItem,
        taskId: t.id,
        occurrenceId: null,
        dueDateFormatted: t.dueDate
          ? dayjs(t.dueDate).format("DD MMM YYYY")
          : null,
        completedAt,
        completedAtFormatted: completedAt
          ? dayjs(completedAt).format("DD MMM YYYY")
          : null,
        periodMonth: t.dueDate
          ? dayjs(t.dueDate).format("MMM YYYY")
          : completedAt
          ? dayjs(completedAt).format("MMM YYYY")
          : null,
        clientName: c?.name ?? null,
        clientPan: c?.panNumber ?? null,
      };
    });

    return res.json({
      ok: true,
      tasks: [...enrichedOccurrences, ...enrichedTasks],
    });
  } catch (err: any) {
    console.error("getUnbilledTasks error:", err);
    return res.status(500).json({ ok: false, message: err.message || "Failed to load unbilled tasks" });
  }
}

/* ------------------ Create Invoice (Single or Group) ------------------ */

export async function createInvoice(req: Request, res: Response) {
  try {
    const orgId = (req.user as any)?.orgId;
    const userId = (req.user as any)?.id;
    const prisma = await resolveOrgPrisma(req);
    const settings = await getOrInitSettings(prisma, orgId);

    const {
      type = "TAX_INVOICE",
      status = "DRAFT",
      clientId,
      clientGroupId,
      issueDate,
      dueDate,
      items = [],
      notes,
      terms,
      billToOverride = {},
    } = req.body;

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ ok: false, message: "At least one invoice item is required" });
    }

    const isGroupInvoice = Boolean(clientGroupId);

    // Resolve Billing Snapshot
    let billToName = billToOverride.name || "";
    let billToGstin = billToOverride.gstin || null;
    let billToPan = billToOverride.pan || null;
    let billToAddress = billToOverride.address || null;
    let billToState = billToOverride.state || null;
    let billToEmail = billToOverride.email || null;
    let billToMobile = billToOverride.mobile || null;

    if (clientGroupId) {
      const group = await prisma.clientGroup.findUnique({
        where: { id: clientGroupId },
        include: { primaryClient: true },
      });
      if (!group) {
        return res.status(404).json({ ok: false, message: "Client group not found" });
      }
      const primary = group.primaryClient;
      billToName = billToName || group.billingName || primary?.name || group.name;
      billToGstin = billToGstin ?? group.billingGstin ?? primary?.gstNumber ?? null;
      billToPan = billToPan ?? primary?.panNumber ?? null;
      billToAddress =
        billToAddress ??
        group.billingAddress ??
        ([primary?.address, primary?.city, primary?.pincode].filter(Boolean).join(", ") || null);
      billToState = billToState ?? group.billingState ?? primary?.state ?? null;
      billToEmail = billToEmail ?? group.billingEmail ?? primary?.email ?? null;
      billToMobile = billToMobile ?? group.billingMobile ?? primary?.mobile ?? null;
    } else if (clientId) {
      const client = await prisma.client.findUnique({ where: { id: clientId } });
      if (!client) {
        return res.status(404).json({ ok: false, message: "Client not found" });
      }
      billToName = billToName || client.name;
      billToGstin = billToGstin ?? client.gstNumber ?? null;
      billToPan = billToPan ?? client.panNumber ?? null;
      billToAddress =
        billToAddress ??
        ([client.address, client.city, client.pincode].filter(Boolean).join(", ") || null);
      billToState = billToState ?? client.state ?? null;
      billToEmail = billToEmail ?? client.email ?? null;
      billToMobile = billToMobile ?? client.mobile ?? null;
    }

    if (!billToName) {
      return res.status(400).json({
        ok: false,
        message: "Provide clientId, clientGroupId, or billToOverride.name",
      });
    }

    const enrichedItems = await enrichInvoiceItems(prisma, items);

    const isInterState = Boolean(
      settings.state &&
        billToState &&
        settings.state.trim().toLowerCase() !== billToState.trim().toLowerCase()
    );

    const {
      computedItems,
      subtotalPaise,
      discountPaise,
      cgstPaise,
      sgstPaise,
      igstPaise,
      totalPaise,
    } = computeLineItemsAndTotals(enrichedItems, settings, isInterState, type);

    const parsedIssueDate = issueDate ? new Date(issueDate) : new Date();
    const parsedDueDate = dueDate
      ? new Date(dueDate)
      : dayjs(parsedIssueDate).add(settings.defaultDueDays || 15, "day").toDate();

    const taskIdsToMark = Array.from(
      new Set(computedItems.map((i) => i.taskId).filter(Boolean))
    ) as string[];

    const created = await prisma.$transaction(async (tx: any) => {
      // Atomically allocate next invoice number
      const freshSettings = await tx.invoiceSettings.findUnique({
        where: { id: settings.id },
      });
      const seq = freshSettings.nextNumber;
      const padded = String(seq).padStart(freshSettings.padding || 4, "0");
      const invoiceNumber =
        type === "PROFORMA"
          ? `PI-${padded}`
          : type === "CREDIT_NOTE"
          ? `CN-${padded}`
          : `${freshSettings.prefix || "INV"}-${padded}`;

      await tx.invoiceSettings.update({
        where: { id: settings.id },
        data: { nextNumber: { increment: 1 } },
      });

      const inv = await tx.invoice.create({
        data: {
          invoiceNumber,
          type,
          status: status === "SENT" ? "SENT" : "DRAFT",
          clientId: clientId || null,
          clientGroupId: clientGroupId || null,
          isGroupInvoice,
          billToName,
          billToGstin,
          billToPan,
          billToAddress,
          billToState,
          billToEmail,
          billToMobile,
          issueDate: parsedIssueDate,
          dueDate: parsedDueDate,
          placeOfSupply: billToState || settings.state || null,
          isInterState,
          subtotalPaise,
          discountPaise,
          cgstPaise,
          sgstPaise,
          igstPaise,
          totalPaise,
          paidPaise: 0,
          balancePaise: totalPaise,
          notes: notes ?? settings.defaultNotes ?? null,
          terms: terms ?? settings.defaultTerms ?? null,
          createdById: userId || null,
          items: {
            create: computedItems,
          },
        },
        include: {
          items: true,
          payments: true,
          clientGroup: { select: { id: true, name: true } },
          client: { select: { id: true, name: true } },
        },
      });

      if (taskIdsToMark.length > 0 && type !== "PROFORMA") {
        await tx.task.updateMany({
          where: { id: { in: taskIdsToMark } },
          data: { isBilled: true },
        });
      }

      return inv;
    });

    return res.status(201).json({ ok: true, invoice: formatInvoice(created) });
  } catch (err: any) {
    console.error("createInvoice error:", err);
    return res.status(500).json({ ok: false, message: err.message || "Failed to create invoice" });
  }
}

/* ------------------ List & Read Invoices ------------------ */

export async function listInvoices(req: Request, res: Response) {
  try {
    const prisma = await resolveOrgPrisma(req);
    const {
      status,
      type,
      clientId,
      clientGroupId,
      search,
      from,
      to,
      page = "1",
      limit = "20",
    } = req.query as Record<string, string | undefined>;

    const pageNum = Math.max(1, parseInt(page || "1", 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit || "20", 10) || 20));
    const skip = (pageNum - 1) * limitNum;

    const where: any = {};
    if (status) where.status = status;
    if (type) where.type = type;
    if (clientId) where.clientId = clientId;
    if (clientGroupId) where.clientGroupId = clientGroupId;
    if (from || to) {
      where.issueDate = {};
      if (from) where.issueDate.gte = new Date(from);
      if (to) where.issueDate.lte = new Date(to);
    }
    if (search && search.trim()) {
      const q = search.trim();
      where.OR = [
        { invoiceNumber: { contains: q, mode: "insensitive" } },
        { billToName: { contains: q, mode: "insensitive" } },
      ];
    }

    const [total, items, agg] = await Promise.all([
      prisma.invoice.count({ where }),
      prisma.invoice.findMany({
        where,
        orderBy: { issueDate: "desc" },
        skip,
        take: limitNum,
        include: {
          client: { select: { id: true, name: true } },
          clientGroup: { select: { id: true, name: true } },
          _count: { select: { items: true, payments: true } },
        },
      }),
      prisma.invoice.aggregate({
        where: { ...where, status: { not: "CANCELLED" }, type: "TAX_INVOICE" },
        _sum: { totalPaise: true, paidPaise: true, balancePaise: true },
      }),
    ]);

    return res.json({
      ok: true,
      page: pageNum,
      limit: limitNum,
      total,
      totalPages: Math.ceil(total / limitNum),
      summary: {
        totalBilledRupees: paiseToRupees(agg._sum.totalPaise || 0),
        totalCollectedRupees: paiseToRupees(agg._sum.paidPaise || 0),
        totalOutstandingRupees: paiseToRupees(agg._sum.balancePaise || 0),
      },
      items: items.map(formatInvoice),
    });
  } catch (err: any) {
    console.error("listInvoices error:", err);
    return res.status(500).json({ ok: false, message: err.message || "Failed to list invoices" });
  }
}

export async function getInvoiceById(req: Request, res: Response) {
  try {
    const prisma = await resolveOrgPrisma(req);
    const { id } = req.params;

    const invoice = await prisma.invoice.findUnique({
      where: { id },
      include: {
        items: true,
        payments: { orderBy: { paidAt: "desc" } },
        client: true,
        clientGroup: { include: { members: true } },
      },
    });

    if (!invoice) {
      return res.status(404).json({ ok: false, message: "Invoice not found" });
    }

    return res.json({ ok: true, invoice: formatInvoice(invoice) });
  } catch (err: any) {
    console.error("getInvoiceById error:", err);
    return res.status(500).json({ ok: false, message: err.message || "Failed to get invoice" });
  }
}

/* ------------------ Update / Cancel Invoice ------------------ */

export async function updateInvoice(req: Request, res: Response) {
  try {
    const orgId = (req.user as any)?.orgId;
    const prisma = await resolveOrgPrisma(req);
    const { id } = req.params;

    const existing = await prisma.invoice.findUnique({
      where: { id },
      include: { items: true },
    });
    if (!existing) {
      return res.status(404).json({ ok: false, message: "Invoice not found" });
    }
    if (existing.status !== "DRAFT") {
      return res.status(400).json({
        ok: false,
        message: `Only DRAFT invoices can be edited (current status: ${existing.status})`,
      });
    }

    const settings = await getOrInitSettings(prisma, orgId);
    const { items, dueDate, notes, terms, status } = req.body;

    const updated = await prisma.$transaction(async (tx: any) => {
      let totalsUpdate: Record<string, any> = {};

      if (Array.isArray(items) && items.length > 0) {
        // Release previously billed tasks
        const oldTaskIds = existing.items.map((i: any) => i.taskId).filter(Boolean);
        if (oldTaskIds.length > 0) {
          await tx.task.updateMany({
            where: { id: { in: oldTaskIds } },
            data: { isBilled: false },
          });
        }

        const enrichedItems = await enrichInvoiceItems(tx, items);

        const {
          computedItems,
          subtotalPaise,
          discountPaise,
          cgstPaise,
          sgstPaise,
          igstPaise,
          totalPaise,
        } = computeLineItemsAndTotals(
          enrichedItems,
          settings,
          existing.isInterState,
          existing.type
        );

        await tx.invoiceItem.deleteMany({ where: { invoiceId: id } });
        await tx.invoiceItem.createMany({
          data: computedItems.map((ci) => ({ ...ci, invoiceId: id })),
        });

        const newTaskIds = computedItems.map((i) => i.taskId).filter(Boolean) as string[];
        if (newTaskIds.length > 0 && existing.type !== "PROFORMA") {
          await tx.task.updateMany({
            where: { id: { in: newTaskIds } },
            data: { isBilled: true },
          });
        }

        const newBalance = Math.max(0, totalPaise - existing.paidPaise);
        totalsUpdate = {
          subtotalPaise,
          discountPaise,
          cgstPaise,
          sgstPaise,
          igstPaise,
          totalPaise,
          balancePaise: newBalance,
        };
      }

      return tx.invoice.update({
        where: { id },
        data: {
          ...(dueDate ? { dueDate: new Date(dueDate) } : {}),
          ...(notes !== undefined ? { notes } : {}),
          ...(terms !== undefined ? { terms } : {}),
          ...(status ? { status } : {}),
          ...totalsUpdate,
        },
        include: {
          items: true,
          payments: true,
          client: true,
          clientGroup: true,
        },
      });
    });

    return res.json({ ok: true, invoice: formatInvoice(updated) });
  } catch (err: any) {
    console.error("updateInvoice error:", err);
    return res.status(500).json({ ok: false, message: err.message || "Failed to update invoice" });
  }
}

export async function cancelInvoice(req: Request, res: Response) {
  try {
    const prisma = await resolveOrgPrisma(req);
    const { id } = req.params;

    const existing = await prisma.invoice.findUnique({
      where: { id },
      include: { items: true },
    });
    if (!existing) {
      return res.status(404).json({ ok: false, message: "Invoice not found" });
    }

    const updated = await prisma.$transaction(async (tx: any) => {
      const taskIds = existing.items.map((i: any) => i.taskId).filter(Boolean);
      if (taskIds.length > 0) {
        await tx.task.updateMany({
          where: { id: { in: taskIds } },
          data: { isBilled: false },
        });
      }

      return tx.invoice.update({
        where: { id },
        data: { status: "CANCELLED" },
      });
    });

    return res.json({ ok: true, invoice: formatInvoice(updated) });
  } catch (err: any) {
    console.error("cancelInvoice error:", err);
    return res.status(500).json({ ok: false, message: err.message || "Failed to cancel invoice" });
  }
}

/* ------------------ Record Payment ------------------ */

export async function recordInvoicePayment(req: Request, res: Response) {
  try {
    const userId = (req.user as any)?.id;
    const prisma = await resolveOrgPrisma(req);
    const { id } = req.params;
    const { amount, amountPaise: rawAmountPaise, method = "BANK_TRANSFER", referenceNo, paidAt, notes } = req.body;

    const amountPaise =
      rawAmountPaise != null
        ? Math.round(Number(rawAmountPaise))
        : rupeesToPaise(Number(amount ?? 0));

    if (!amountPaise || amountPaise <= 0) {
      return res.status(400).json({ ok: false, message: "Payment amount must be greater than 0" });
    }

    const existing = await prisma.invoice.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ ok: false, message: "Invoice not found" });
    }
    if (existing.status === "CANCELLED") {
      return res.status(400).json({ ok: false, message: "Cannot record payment on a cancelled invoice" });
    }

    const updated = await prisma.$transaction(async (tx: any) => {
      await tx.invoicePayment.create({
        data: {
          invoiceId: id,
          amountPaise,
          method,
          referenceNo: referenceNo || null,
          paidAt: paidAt ? new Date(paidAt) : new Date(),
          notes: notes || null,
          recordedById: userId || null,
        },
      });

      const newPaidPaise = existing.paidPaise + amountPaise;
      const newBalancePaise = Math.max(0, existing.totalPaise - newPaidPaise);
      const newStatus =
        newBalancePaise === 0 ? "PAID" : "PARTIALLY_PAID";

      return tx.invoice.update({
        where: { id },
        data: {
          paidPaise: newPaidPaise,
          balancePaise: newBalancePaise,
          status: newStatus,
        },
        include: {
          items: true,
          payments: { orderBy: { paidAt: "desc" } },
          client: true,
          clientGroup: true,
        },
      });
    });

    return res.json({ ok: true, invoice: formatInvoice(updated) });
  } catch (err: any) {
    console.error("recordInvoicePayment error:", err);
    return res.status(500).json({ ok: false, message: err.message || "Failed to record payment" });
  }
}

/* ------------------ Download PDF & Send Invoice ------------------ */

export async function downloadInvoicePdf(req: Request, res: Response) {
  try {
    const orgId = (req.user as any)?.orgId;
    const prisma = await resolveOrgPrisma(req);
    const { id } = req.params;

    const invoice = await prisma.invoice.findUnique({
      where: { id },
      include: {
        items: true,
        clientGroup: { select: { name: true } },
      },
    });
    if (!invoice) {
      return res.status(404).json({ ok: false, message: "Invoice not found" });
    }

    const settings = await getOrInitSettings(prisma, orgId);
    const buffer = await generateClientInvoiceBuffer({ invoice, settings });

    const filename = `${invoice.invoiceNumber.replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf`;
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="${filename}"`);
    return res.send(buffer);
  } catch (err: any) {
    console.error("downloadInvoicePdf error:", err);
    return res.status(500).json({ ok: false, message: err.message || "Failed to generate PDF" });
  }
}

export async function sendInvoice(req: Request, res: Response) {
  try {
    const orgId = (req.user as any)?.orgId;
    const userId = (req.user as any)?.id;
    const prisma = await resolveOrgPrisma(req);
    const { id } = req.params;
    const { email, sendWhatsapp = false } = req.body || {};

    const invoice = await prisma.invoice.findUnique({
      where: { id },
      include: {
        items: true,
        clientGroup: { select: { name: true } },
      },
    });
    if (!invoice) {
      return res.status(404).json({ ok: false, message: "Invoice not found" });
    }

    const settings = await getOrInitSettings(prisma, orgId);
    const pdfBuffer = await generateClientInvoiceBuffer({ invoice, settings });

    // Upload to Spaces if configured
    let pdfKey: string | null = invoice.pdfKey || null;
    let pdfUrl: string | null = invoice.pdfUrl || null;
    try {
      const uploaded = await uploadClientInvoicePdf(
        orgId,
        invoice.invoiceNumber,
        pdfBuffer
      );
      if (uploaded) {
        pdfKey = uploaded.key;
        pdfUrl = uploaded.url;
      }
    } catch (uploadErr) {
      console.warn("Spaces upload failed (non-fatal):", uploadErr);
    }

    const recipientEmail = email || invoice.billToEmail;
    let emailSent = false;
    if (recipientEmail) {
      await sendClientInvoiceEmail({
        to: recipientEmail,
        firmName: settings.firmName,
        billToName: invoice.billToName,
        invoiceNumber: invoice.invoiceNumber,
        totalPaise: invoice.totalPaise,
        balancePaise: invoice.balancePaise,
        dueDate: invoice.dueDate,
        pdfBuffer,
        pdfUrl,
        orgPrisma: prisma,
      });
      emailSent = true;
    }

    let whatsappResult: { success: boolean; error?: string } | null = null;
    if (sendWhatsapp && invoice.billToMobile) {
      whatsappResult = await sendTaskBizzServiceUpdate({
        phone: invoice.billToMobile,
        organizationName: settings.firmName,
        clientName: invoice.billToName,
        work: `Invoice ${invoice.invoiceNumber} (${paiseToRupees(invoice.totalPaise)} INR)`,
        dueDate: dayjs(invoice.dueDate).format("DD/MM/YYYY"),
        assignedTo: settings.firmName,
        status: invoice.status === "DRAFT" ? "SENT" : invoice.status,
        refId: `INV-${invoice.id}`,
        orgPrisma: prisma,
        clientId: invoice.clientId || undefined,
        userId,
      });
    }

    const updated = await prisma.invoice.update({
      where: { id },
      data: {
        status: invoice.status === "DRAFT" ? "SENT" : invoice.status,
        sentAt: new Date(),
        pdfKey,
        pdfUrl,
      },
      include: { items: true, payments: true, client: true, clientGroup: true },
    });

    return res.json({
      ok: true,
      emailSent,
      whatsappResult,
      invoice: formatInvoice(updated),
    });
  } catch (err: any) {
    console.error("sendInvoice error:", err);
    return res.status(500).json({ ok: false, message: err.message || "Failed to send invoice" });
  }
}
