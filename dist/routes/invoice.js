"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// src/routes/invoice.ts
const express_1 = require("express");
const auth_1 = require("../middlewares/auth");
const orgMiddleware_1 = require("../middlewares/orgMiddleware");
const authorize_1 = require("../middlewares/authorize");
const subscription_1 = require("../middlewares/subscription");
const invoiceController_1 = require("../controllers/invoiceController");
const invoiceCatalogController_1 = require("../controllers/invoiceCatalogController");
const router = (0, express_1.Router)();
router.use(auth_1.authenticate, orgMiddleware_1.orgMiddleware);
// Settings & unbilled tasks
router.get("/settings", invoiceController_1.getInvoiceSettings);
router.put("/settings", (0, authorize_1.authorize)("ADMIN"), subscription_1.requireWriteAccess, invoiceController_1.updateInvoiceSettings);
router.get("/unbilled-tasks", invoiceController_1.getUnbilledTasks);
// Invoice Catalog Items (must be registered before /:id)
router.get("/items", invoiceCatalogController_1.listInvoiceCatalogItems);
router.get("/items/:itemId", invoiceCatalogController_1.getInvoiceCatalogItemById);
router.post("/items", (0, authorize_1.authorize)("ADMIN"), subscription_1.requireWriteAccess, invoiceCatalogController_1.createInvoiceCatalogItem);
router.put("/items/:itemId", (0, authorize_1.authorize)("ADMIN"), subscription_1.requireWriteAccess, invoiceCatalogController_1.updateInvoiceCatalogItem);
router.delete("/items/:itemId", (0, authorize_1.authorize)("ADMIN"), subscription_1.requireWriteAccess, invoiceCatalogController_1.deleteInvoiceCatalogItem);
// Invoices CRUD
router.get("/", invoiceController_1.listInvoices);
router.post("/", (0, authorize_1.authorize)("ADMIN"), subscription_1.requireWriteAccess, invoiceController_1.createInvoice);
router.get("/:id", invoiceController_1.getInvoiceById);
router.put("/:id", (0, authorize_1.authorize)("ADMIN"), subscription_1.requireWriteAccess, invoiceController_1.updateInvoice);
router.delete("/:id", (0, authorize_1.authorize)("ADMIN"), subscription_1.requireWriteAccess, invoiceController_1.cancelInvoice);
// Payments, PDF & Delivery
router.post("/:id/payments", (0, authorize_1.authorize)("ADMIN"), subscription_1.requireWriteAccess, invoiceController_1.recordInvoicePayment);
router.get("/:id/pdf", invoiceController_1.downloadInvoicePdf);
router.post("/:id/send", (0, authorize_1.authorize)("ADMIN"), subscription_1.requireWriteAccess, invoiceController_1.sendInvoice);
exports.default = router;
