// src/routes/documentRequest.ts
import { Router } from "express";
import { authenticate } from "../middlewares/auth";
import { orgMiddleware } from "../middlewares/orgMiddleware";
import { requireWriteAccess } from "../middlewares/subscription";
import {
  createDocumentRequests,
  listDocumentRequests,
  reviewDocumentRequest,
  deleteDocumentRequest,
} from "../controllers/documentRequestController";

const router = Router();

router.use(authenticate, orgMiddleware);

router.get("/", listDocumentRequests);
router.post("/", requireWriteAccess, createDocumentRequests);
router.patch("/:id/review", requireWriteAccess, reviewDocumentRequest);
router.delete("/:id", requireWriteAccess, deleteDocumentRequest);

export default router;
