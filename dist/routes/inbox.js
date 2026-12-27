"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
// src/routes/inbox.ts
const express_1 = require("express");
const multer_1 = __importDefault(require("multer"));
const auth_1 = require("../middlewares/auth");
const orgMiddleware_1 = require("../middlewares/orgMiddleware");
const subscription_1 = require("../middlewares/subscription");
const inboxController_1 = require("../controllers/inboxController");
const router = (0, express_1.Router)();
const upload = (0, multer_1.default)({
    storage: multer_1.default.memoryStorage(),
    limits: { fileSize: 15 * 1024 * 1024 },
});
router.use(auth_1.authenticate, orgMiddleware_1.orgMiddleware);
router.post("/sync", subscription_1.requireWriteAccess, inboxController_1.triggerInboxSync);
router.get("/threads", inboxController_1.listInboxThreads);
router.get("/threads/:id", inboxController_1.getInboxThreadById);
router.post("/compose", subscription_1.requireWriteAccess, upload.array("files", 5), inboxController_1.composeNewInboxEmail);
router.post("/threads/:id/reply", subscription_1.requireWriteAccess, upload.array("files", 5), inboxController_1.replyToInboxThread);
router.patch("/threads/:id", subscription_1.requireWriteAccess, inboxController_1.updateInboxThread);
router.post("/threads/:id/convert-to-task", subscription_1.requireWriteAccess, inboxController_1.convertInboxThreadToTask);
exports.default = router;
