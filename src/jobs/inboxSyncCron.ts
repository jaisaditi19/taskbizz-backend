// src/jobs/inboxSyncCron.ts
import cron from "node-cron";
import pLimit from "p-limit";
import { getCorePrisma, getOrgPrisma } from "../di/container";
import { syncOrgInbox } from "../services/inboxSyncService";

let isSyncing = false;
const imapEnabledOrgIds = new Set<string>();
let initialized = false;

/**
 * Updates the in-memory registry so only orgs with IMAP enabled are polled.
 */
export function setOrgImapSyncEnabled(orgId: string, enabled: boolean) {
  if (!orgId) return;
  if (enabled) {
    imapEnabledOrgIds.add(orgId);
  } else {
    imapEnabledOrgIds.delete(orgId);
  }
}

async function discoverImapEnabledOrgs() {
  try {
    const core = getCorePrisma();
    // Query ONLY organizations that have the email add-on enabled in Core DB
    const orgs = await core.organization.findMany({
      where: { emailAddonEnabled: true, NOT: { dbName: "" } },
      select: { id: true },
    });

    const limit = pLimit(4);
    await Promise.all(
      orgs.map((org) =>
        limit(async () => {
          try {
            const orgPrisma = (await getOrgPrisma(org.id)) as any;
            const cfg = await orgPrisma.orgEmailConfig
              .findFirst({
                select: { addonEnabled: true, imapEnabled: true, imapHost: true },
              })
              .catch(() => null);

            if (cfg && cfg.addonEnabled && cfg.imapEnabled && cfg.imapHost) {
              imapEnabledOrgIds.add(org.id);
            }
          } catch {
            // ignore unreachable org DB at boot
          }
        })
      )
    );

    initialized = true;
    console.log(
      `[inboxSyncCron] Discovered ${imapEnabledOrgIds.size} org(s) with Shared Inbox IMAP enabled.`
    );
  } catch (err: any) {
    console.error("[inboxSyncCron] Discovery failed:", err?.message || err);
  }
}

async function runInboxSyncSweep() {
  if (!initialized || isSyncing || imapEnabledOrgIds.size === 0) return;
  isSyncing = true;

  try {
    const orgIds = Array.from(imapEnabledOrgIds);
    const limit = pLimit(2);

    await Promise.all(
      orgIds.map((orgId) =>
        limit(async () => {
          try {
            const orgPrisma = (await getOrgPrisma(orgId)) as any;
            const cfg = await orgPrisma.orgEmailConfig
              .findFirst({
                select: { addonEnabled: true, imapEnabled: true, imapHost: true },
              })
              .catch(() => null);

            if (!cfg || !cfg.addonEnabled || !cfg.imapEnabled || !cfg.imapHost) {
              imapEnabledOrgIds.delete(orgId);
              return;
            }

            const { syncedCount } = await syncOrgInbox(orgId, orgPrisma);
            if (syncedCount > 0) {
              console.log(
                `[inboxSyncCron] org=${orgId} synced ${syncedCount} new email(s)`
              );
            }
          } catch (err: any) {
            console.warn(
              `[inboxSyncCron] Sync failed for org=${orgId}:`,
              err?.message || err
            );
          }
        })
      )
    );
  } finally {
    isSyncing = false;
  }
}

export function startInboxSyncCron() {
  void discoverImapEnabledOrgs();
  // Poll every 1 minute, ONLY for organizations in imapEnabledOrgIds
  cron.schedule("*/1 * * * *", () => {
    void runInboxSyncSweep();
  });
  console.log("Shared Inbox IMAP Sync Cron started — every 1 minute (enabled orgs only).");
}
