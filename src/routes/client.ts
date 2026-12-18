import { Router } from "express";
import { authenticate } from "../middlewares/auth";
import {
  createClient,
  getClients,
  updateClient,
  deleteClient,
  bulkUpload,
  bulkUpdateClientCommunication,
  bulkDeleteClients
} from "../controllers/clientController";
import { authorize } from "../middlewares/authorize";
import { requireWriteAccess } from "../middlewares/subscription";
import {
  toggleClientPortalAccess,
  sendClientPortalInvite,
  listClientPortalAuditLogs,
  getClientPortalAuditLogsByClient,
} from "../controllers/clientPortalAdminController";

const router = Router();

// Admin Client Portal Controls & Audit Logs
router.get("/portal/audit-logs", authenticate, authorize("ADMIN"), listClientPortalAuditLogs);
router.get("/:id/portal-audit-logs", authenticate, authorize("ADMIN"), getClientPortalAuditLogsByClient);
router.patch("/:id/portal-access", authenticate, authorize("ADMIN"), requireWriteAccess, toggleClientPortalAccess);
router.post("/:id/portal-invite", authenticate, authorize("ADMIN"), requireWriteAccess, sendClientPortalInvite);

router.post("/", authenticate, authorize("ADMIN"),requireWriteAccess, createClient);
router.get("/", authenticate, getClients);
router.put("/:id", authenticate, authorize("ADMIN"),requireWriteAccess, updateClient);
router.delete("/:id", authenticate, authorize("ADMIN"), requireWriteAccess, deleteClient);
// POST /client/bulk
router.post("/bulk", authenticate, authorize("ADMIN"),requireWriteAccess, bulkUpload);

router.post("/bulk/client-communication", bulkUpdateClientCommunication);
router.post("/bulk/delete", bulkDeleteClients);

export default router;