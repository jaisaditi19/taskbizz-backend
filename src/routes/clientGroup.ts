// src/routes/clientGroup.ts
import { Router } from "express";
import { authenticate } from "../middlewares/auth";
import { orgMiddleware } from "../middlewares/orgMiddleware";
import { authorize } from "../middlewares/authorize";
import { requireWriteAccess } from "../middlewares/subscription";
import {
  createClientGroup,
  listClientGroups,
  getClientGroupById,
  updateClientGroup,
  updateClientGroupMembers,
  deleteClientGroup,
} from "../controllers/clientGroupController";

const router = Router();

router.use(authenticate, orgMiddleware);

router.get("/", listClientGroups);
router.get("/:id", getClientGroupById);
router.post("/", authorize("ADMIN"), requireWriteAccess, createClientGroup);
router.put("/:id", authorize("ADMIN"), requireWriteAccess, updateClientGroup);
router.post("/:id/members", authorize("ADMIN"), requireWriteAccess, updateClientGroupMembers);
router.delete("/:id", authorize("ADMIN"), requireWriteAccess, deleteClientGroup);

export default router;
