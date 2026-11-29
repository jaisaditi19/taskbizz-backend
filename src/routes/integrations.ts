import { Router } from "express";
import {
  getGstinDetails,
  fetchReturnStatus,
  getGstReturnStatus,
  getLatestBatch,
  syncAllClientsGstReturns,
  getGstSyncStatus,
} from "../controllers/gstController";
import { authenticate } from "../middlewares/auth";
import { orgMiddleware } from "../middlewares/orgMiddleware";
import {
  gstinLookupLimiter,
  gstReturnsFetchLimiter,
} from "../middlewares/gstRateLimit";

const router = Router();
router.get("/gst/gstin/:gstin", gstinLookupLimiter, getGstinDetails);
router.use(authenticate, orgMiddleware);
router.post("/gst/returns/fetch", gstReturnsFetchLimiter, fetchReturnStatus);
router.get("/gst/returns/:gstin", getGstReturnStatus);
router.post("/gst/returns/latest:batch", getLatestBatch);
router.post("/gst/returns/sync-all", syncAllClientsGstReturns);
router.get("/gst/returns/sync-status", getGstSyncStatus);

export default router;
