import { get, run } from "../db";
import { config } from "../config";
import { nowIso } from "../lib/crypto";
import { assetsForScan } from "./discovery";

/**
 * The two background automations a company can switch on and off from Scan Center. The switches are stored in the
 * company's settings and read by the background runner on every tick, so a change takes effect immediately and
 * survives restarts.
 *  - autoScan:       rotating-batch search of the whole asset catalogue every few minutes. OFF until switched on.
 *  - scheduledScans: the daily/weekly schedules listed in Scan Center. ON by default (existing behaviour).
 */
export interface AutomationSwitches {
  autoScan: boolean;
  scheduledScans: boolean;
}

interface RawSettings {
  autoScanEnabled?: boolean;
  scheduledScansEnabled?: boolean;
  [key: string]: unknown;
}

async function readSettings(tenantId: string): Promise<RawSettings> {
  const row = await get<{ settings_json: string }>("SELECT settings_json FROM tenants WHERE id = ?", tenantId);
  try {
    return JSON.parse(row?.settings_json ?? "{}") as RawSettings;
  } catch {
    return {};
  }
}

export async function getAutomation(tenantId: string): Promise<AutomationSwitches> {
  const settings = await readSettings(tenantId);
  return {
    autoScan: settings.autoScanEnabled === true,
    scheduledScans: settings.scheduledScansEnabled !== false,
  };
}

export async function setAutomation(tenantId: string, patch: Partial<AutomationSwitches>): Promise<AutomationSwitches> {
  // Merge into the existing settings so none of the other settings are touched.
  const settings = await readSettings(tenantId);
  if (patch.autoScan !== undefined) settings.autoScanEnabled = patch.autoScan;
  if (patch.scheduledScans !== undefined) settings.scheduledScansEnabled = patch.scheduledScans;
  await run("UPDATE tenants SET settings_json = ?, updated_at = ? WHERE id = ?", JSON.stringify(settings), nowIso(), tenantId);
  return getAutomation(tenantId);
}

export interface AutomationStatus {
  autoScan: {
    enabled: boolean;
    /** False when the deployment disabled automatic scanning (AUTO_SCAN_ENABLED=false in .env). */
    available: boolean;
    intervalMinutes: number;
    batchSize: number;
    running: boolean;
    lastRunAt: string | null;
    lastRunStatus: string | null;
    lastRunAssets: number | null;
    nextRunAt: string | null;
    totalAssets: number;
    /** How many assets of the catalogue the rotation has covered in the current cycle. */
    position: number;
  };
  scheduledScans: {
    enabled: boolean;
    schedules: number;
    nextRunAt: string | null;
  };
}

export async function automationStatus(tenantId: string): Promise<AutomationStatus> {
  const switches = await getAutomation(tenantId);
  const last = await get<{ status: string; created_at: string; query_json: string }>(
    `SELECT status, created_at, query_json FROM scans
     WHERE tenant_id = ? AND mode = 'scheduled' AND provider = 'search' ORDER BY created_at DESC LIMIT 1`,
    tenantId,
  );
  const brand = await get<{ id: string }>(
    `SELECT b.id FROM brands b WHERE b.tenant_id = ?
     AND EXISTS (SELECT 1 FROM assets a WHERE a.brand_id = b.id AND a.status = 'ready') ORDER BY b.created_at LIMIT 1`,
    tenantId,
  );
  const ids = brand ? (await assetsForScan(tenantId, brand.id)).map((asset) => asset.id) : [];
  let position = 0;
  let lastRunAssets: number | null = null;
  if (last) {
    try {
      const searched = (JSON.parse(last.query_json) as { assetIds?: string[] }).assetIds ?? [];
      lastRunAssets = searched.length;
      const index = searched.length ? ids.indexOf(searched[searched.length - 1]) : -1;
      position = index >= 0 ? index + 1 : 0;
    } catch {
      position = 0;
    }
  }
  const intervalMs = config.autoScanIntervalMinutes * 60_000;
  const due = last ? new Date(last.created_at).getTime() + intervalMs : Date.now();
  const available = config.autoScanEnabled;
  const enabled = available && switches.autoScan;
  const schedule = await get<{ count: number; next: string | null }>(
    "SELECT COUNT(*) AS count, MIN(next_run_at) AS next FROM scan_schedules WHERE tenant_id = ? AND enabled = 1",
    tenantId,
  );
  return {
    autoScan: {
      enabled,
      available,
      intervalMinutes: config.autoScanIntervalMinutes,
      batchSize: config.autoScanBatchSize,
      running: last?.status === "running" || last?.status === "queued",
      lastRunAt: last?.created_at ?? null,
      lastRunStatus: last?.status ?? null,
      lastRunAssets,
      nextRunAt: enabled ? new Date(Math.max(due, Date.now())).toISOString() : null,
      totalAssets: ids.length,
      position,
    },
    scheduledScans: {
      enabled: switches.scheduledScans,
      schedules: schedule?.count ?? 0,
      nextRunAt: switches.scheduledScans ? (schedule?.next ?? null) : null,
    },
  };
}

