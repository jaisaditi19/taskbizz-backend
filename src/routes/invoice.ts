// src/routes/invoice.ts
import { Router } from "express";
import { authenticate } from "../middlewares/auth";
import { orgMiddleware } from "../middlewares/orgMiddleware";
import { authorize } from "../middlewares/authorize";
import { requireWriteAccess } from "../middlewares/subscription";
import {
  getInvoiceSettings,
  updateInvoiceSettings,
  getUnbilledTasks,
  createInvoice,
  listInvoices,
  getInvoiceById,
  updateInvoice,
  cancelInvoice,
  recordInvoicePayment,
  downloadInvoicePdf,
  sendInvoice,
} from "../controllers/invoiceController";

const router = Router();

router.use(authenticate, orgMiddleware);

// Settings & unbilled tasks
router.get("/settings", getInvoiceSettings);
router.put("/settings", authorize("ADMIN"), requireWriteAccess, updateInvoiceSettings);
router.get("/unbilled-tasks", getUnbilledTasks);

// Invoices CRUD
router.get("/", listInvoices);
router.post("/", authorize("ADMIN"), requireWriteAccess, createInvoice);
router.get("/:id", getInvoiceById);
router.put("/:id", authorize("ADMIN"), requireWriteAccess, updateInvoice);
router.delete("/:id", authorize("ADMIN"), requireWriteAccess, cancelInvoice);

// Payments, PDF & Delivery
router.post("/:id/payments", authorize("ADMIN"), requireWriteAccess, recordInvoicePayment);
router.get("/:id/pdf", downloadInvoicePdf);
router.post("/:id/send", authorize("ADMIN"), requireWriteAccess, sendInvoice);

export default router;
