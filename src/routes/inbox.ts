// src/routes/inbox.ts
import { Router } from "express";
import multer from "multer";
import { authenticate } from "../middlewares/auth";
import { orgMiddleware } from "../middlewares/orgMiddleware";
import { requireWriteAccess } from "../middlewares/subscription";
import {
  triggerInboxSync,
  listInboxThreads,
  getInboxThreadById,
  composeNewInboxEmail,
  replyToInboxThread,
  updateInboxThread,
  convertInboxThreadToTask,
} from "../controllers/inboxController";

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});

router.use(authenticate, orgMiddleware);

router.post("/sync", requireWriteAccess, triggerInboxSync);
router.get("/threads", listInboxThreads);
router.get("/threads/:id", getInboxThreadById);
router.post("/compose", requireWriteAccess, upload.array("files", 5), composeNewInboxEmail);
router.post("/threads/:id/reply", requireWriteAccess, upload.array("files", 5), replyToInboxThread);
router.patch("/threads/:id", requireWriteAccess, updateInboxThread);
router.post("/threads/:id/convert-to-task", requireWriteAccess, convertInboxThreadToTask);

export default router;
