// src/routes/clientPortal.ts
import { Router } from "express";
import multer from "multer";
import rateLimit from "express-rate-limit";
import { authenticateClient } from "../middlewares/authenticateClient";
import {
  getPortalOrgInfo,
  requestClientOtp,
  verifyClientOtp,
  logoutClientPortal,
  getClientProfile,
  getClientTasks,
  getClientInvoices,
  downloadClientPortalInvoicePdf,
  getClientDocuments,
  uploadClientDocument,
  getClientGstReturns,
  getClientLicenses,
  getClientDocumentRequests,
  uploadForDocumentRequest,
} from "../controllers/clientPortalController";

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }, // 15 MB max per client upload
});

const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, message: "Too many OTP requests. Please try again later." },
});

// Public Firm Branding & OTP Auth
router.get("/org/:orgKey", getPortalOrgInfo);
router.post("/auth/request-otp", otpLimiter, requestClientOtp);
router.post("/auth/verify-otp", otpLimiter, verifyClientOtp);
router.post("/auth/logout", logoutClientPortal);

// Protected Client Portal Routes (strictly scoped to client JWT)
router.use(authenticateClient);

router.get("/me", getClientProfile);
router.get("/tasks", getClientTasks);
router.get("/invoices", getClientInvoices);
router.get("/invoices/:id/pdf", downloadClientPortalInvoicePdf);
router.get("/documents", getClientDocuments);
router.post("/documents/upload", upload.single("file"), uploadClientDocument);
router.get("/document-requests", getClientDocumentRequests);
router.post("/document-requests/:id/upload", upload.single("file"), uploadForDocumentRequest);
router.get("/gst-returns", getClientGstReturns);
router.get("/licenses", getClientLicenses);

export default router;
