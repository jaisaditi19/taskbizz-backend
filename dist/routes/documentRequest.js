"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// src/routes/documentRequest.ts
const express_1 = require("express");
const auth_1 = require("../middlewares/auth");
const orgMiddleware_1 = require("../middlewares/orgMiddleware");
const subscription_1 = require("../middlewares/subscription");
const documentRequestController_1 = require("../controllers/documentRequestController");
const router = (0, express_1.Router)();
router.use(auth_1.authenticate, orgMiddleware_1.orgMiddleware);
router.get("/", documentRequestController_1.listDocumentRequests);
router.post("/", subscription_1.requireWriteAccess, documentRequestController_1.createDocumentRequests);
router.patch("/:id/review", subscription_1.requireWriteAccess, documentRequestController_1.reviewDocumentRequest);
router.delete("/:id", subscription_1.requireWriteAccess, documentRequestController_1.deleteDocumentRequest);
exports.default = router;
