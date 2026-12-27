"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.setOrgImapSyncEnabled = setOrgImapSyncEnabled;
exports.startInboxSyncCron = startInboxSyncCron;
// src/jobs/inboxSyncCron.ts
const node_cron_1 = __importDefault(require("node-cron"));
const p_limit_1 = __importDefault(require("p-limit"));
const container_1 = require("../di/container");
const inboxSyncService_1 = require("../services/inboxSyncService");
let isSyncing = false;
const imapEnabledOrgIds = new Set();
let initialized = false;
/**
 * Updates the in-memory registry so only orgs with IMAP enabled are polled.
 */
function setOrgImapSyncEnabled(orgId, enabled) {
    if (!orgId)
        return;
    if (enabled) {
        imapEnabledOrgIds.add(orgId);
    }
    else {
        imapEnabledOrgIds.delete(orgId);
    }
}
async function discoverImapEnabledOrgs() {
    try {
        const core = (0, container_1.getCorePrisma)();
        // Query ONLY organizations that have the email add-on enabled in Core DB
        const orgs = await core.organization.findMany({
            where: { emailAddonEnabled: true, NOT: { dbName: "" } },
            select: { id: true },
        });
        const limit = (0, p_limit_1.default)(4);
        await Promise.all(orgs.map((org) => limit(async () => {
            try {
                const orgPrisma = (await (0, container_1.getOrgPrisma)(org.id));
                const cfg = await orgPrisma.orgEmailConfig
                    .findFirst({
                    select: { addonEnabled: true, imapEnabled: true, imapHost: true },
                })
                    .catch(() => null);
                if (cfg && cfg.addonEnabled && cfg.imapEnabled && cfg.imapHost) {
                    imapEnabledOrgIds.add(org.id);
                }
            }
            catch {
                // ignore unreachable org DB at boot
            }
        })));
        initialized = true;
        console.log(`[inboxSyncCron] Discovered ${imapEnabledOrgIds.size} org(s) with Shared Inbox IMAP enabled.`);
    }
    catch (err) {
        console.error("[inboxSyncCron] Discovery failed:", err?.message || err);
    }
}
async function runInboxSyncSweep() {
    if (!initialized || isSyncing || imapEnabledOrgIds.size === 0)
        return;
    isSyncing = true;
    try {
        const orgIds = Array.from(imapEnabledOrgIds);
        const limit = (0, p_limit_1.default)(2);
        await Promise.all(orgIds.map((orgId) => limit(async () => {
            try {
                const orgPrisma = (await (0, container_1.getOrgPrisma)(orgId));
                const cfg = await orgPrisma.orgEmailConfig
                    .findFirst({
                    select: { addonEnabled: true, imapEnabled: true, imapHost: true },
                })
                    .catch(() => null);
                if (!cfg || !cfg.addonEnabled || !cfg.imapEnabled || !cfg.imapHost) {
                    imapEnabledOrgIds.delete(orgId);
                    return;
                }
                const { syncedCount } = await (0, inboxSyncService_1.syncOrgInbox)(orgId, orgPrisma);
                if (syncedCount > 0) {
                    console.log(`[inboxSyncCron] org=${orgId} synced ${syncedCount} new email(s)`);
                }
            }
            catch (err) {
                console.warn(`[inboxSyncCron] Sync failed for org=${orgId}:`, err?.message || err);
            }
        })));
    }
    finally {
        isSyncing = false;
    }
}
function startInboxSyncCron() {
    void discoverImapEnabledOrgs();
    // Poll every 1 minute, ONLY for organizations in imapEnabledOrgIds
    node_cron_1.default.schedule("*/1 * * * *", () => {
        void runInboxSyncSweep();
    });
    console.log("Shared Inbox IMAP Sync Cron started — every 1 minute (enabled orgs only).");
}
