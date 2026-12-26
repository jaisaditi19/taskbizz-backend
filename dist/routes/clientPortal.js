"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
// src/routes/clientPortal.ts
const express_1 = require("express");
const multer_1 = __importDefault(require("multer"));
const express_rate_limit_1 = __importDefault(require("express-rate-limit"));
const authenticateClient_1 = require("../middlewares/authenticateClient");
const clientPortalController_1 = require("../controllers/clientPortalController");
const router = (0, express_1.Router)();
const upload = (0, multer_1.default)({
    storage: multer_1.default.memoryStorage(),
    limits: { fileSize: 15 * 1024 * 1024 }, // 15 MB max per client upload
});
const otpLimiter = (0, express_rate_limit_1.default)({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { ok: false, message: "Too many OTP requests. Please try again later." },
});
// Public Firm Branding & OTP Auth
router.get("/org/:orgKey", clientPortalController_1.getPortalOrgInfo);
router.post("/auth/request-otp", otpLimiter, clientPortalController_1.requestClientOtp);
router.post("/auth/verify-otp", otpLimiter, clientPortalController_1.verifyClientOtp);
router.post("/auth/logout", clientPortalController_1.logoutClientPortal);
// Protected Client Portal Routes (strictly scoped to client JWT)
router.use(authenticateClient_1.authenticateClient);
router.get("/me", clientPortalController_1.getClientProfile);
router.get("/tasks", clientPortalController_1.getClientTasks);
router.get("/invoices", clientPortalController_1.getClientInvoices);
router.get("/invoices/:id/pdf", clientPortalController_1.downloadClientPortalInvoicePdf);
router.get("/documents", clientPortalController_1.getClientDocuments);
router.post("/documents/upload", upload.single("file"), clientPortalController_1.uploadClientDocument);
router.get("/document-requests", clientPortalController_1.getClientDocumentRequests);
router.post("/document-requests/:id/upload", upload.single("file"), clientPortalController_1.uploadForDocumentRequest);
router.get("/gst-returns", clientPortalController_1.getClientGstReturns);
router.get("/licenses", clientPortalController_1.getClientLicenses);
exports.default = router;
