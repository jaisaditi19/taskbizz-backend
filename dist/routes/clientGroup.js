"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// src/routes/clientGroup.ts
const express_1 = require("express");
const auth_1 = require("../middlewares/auth");
const orgMiddleware_1 = require("../middlewares/orgMiddleware");
const authorize_1 = require("../middlewares/authorize");
const subscription_1 = require("../middlewares/subscription");
const clientGroupController_1 = require("../controllers/clientGroupController");
const router = (0, express_1.Router)();
router.use(auth_1.authenticate, orgMiddleware_1.orgMiddleware);
router.get("/", clientGroupController_1.listClientGroups);
router.get("/:id", clientGroupController_1.getClientGroupById);
router.post("/", (0, authorize_1.authorize)("ADMIN"), subscription_1.requireWriteAccess, clientGroupController_1.createClientGroup);
router.put("/:id", (0, authorize_1.authorize)("ADMIN"), subscription_1.requireWriteAccess, clientGroupController_1.updateClientGroup);
router.post("/:id/members", (0, authorize_1.authorize)("ADMIN"), subscription_1.requireWriteAccess, clientGroupController_1.updateClientGroupMembers);
router.delete("/:id", (0, authorize_1.authorize)("ADMIN"), subscription_1.requireWriteAccess, clientGroupController_1.deleteClientGroup);
exports.default = router;
