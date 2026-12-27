"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// src/routes/auditLog.ts
const express_1 = require("express");
const auditLogController_1 = require("../controllers/auditLogController");
const router = (0, express_1.Router)();
router.get("/", auditLogController_1.listAuditLogs);
exports.default = router;
