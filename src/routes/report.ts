import { Router } from "express";
import { getEmployeeSummaryReport,exportEmployeeSummaryReport } from "../controllers/reportController";
import { authenticate } from "../middlewares/auth";
import { authorize, authorizeAny } from "../middlewares/authorize";
import { requireWriteAccess } from "../middlewares/subscription";
import { generateTaskReport } from "../reports/generateTaskReport";
import { getInteractiveDashboard, getDashboardDrilldown } from "../controllers/dashboardController";
import {
  getCustomReportMeta,
  runCustomReport,
  exportCustomReport,
} from "../controllers/customReportController";


const router = Router();

// Only allow authenticated users to create org
router.get("/employee-summary", authenticate, authorizeAny(["ADMIN", "MANAGER"]), getEmployeeSummaryReport);
router.get(
  "/employee-summary/export",
  authenticate,
  authorizeAny(["ADMIN", "MANAGER"]),
  exportEmployeeSummaryReport,
);
router.post("/tasks", authenticate, authorizeAny(["ADMIN", "MANAGER"]), generateTaskReport);
router.get("/dashboard", authenticate, getInteractiveDashboard);
router.get("/dashboard/drilldown", authenticate, getDashboardDrilldown);
router.get("/custom/meta", authenticate, getCustomReportMeta);
router.post("/custom/run", authenticate, runCustomReport);
router.post("/custom/export", authenticate, exportCustomReport);

export default router;
