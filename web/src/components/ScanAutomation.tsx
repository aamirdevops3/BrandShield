import React, { useEffect, useState } from "react";
import { Clock, RefreshCw } from "lucide-react";
import { Badge, Card, CardHeader } from "./ui";
import { api, ApiError } from "../lib/api";
import { timeAgo } from "../lib/format";
import { useApiQuery } from "../lib/useApiQuery";
import { useToast } from "../lib/toast";
import { useSession } from "../lib/session";

interface AutomationStatus {
  autoScan: {
    enabled: boolean;
    available: boolean;
    intervalMinutes: number;
    batchSize: number;
    running: boolean;
    lastRunAt: string | null;
    lastRunStatus: string | null;
    lastRunAssets: number | null;
    nextRunAt: string | null;
    totalAssets: number;
    position: number;
  };
  scheduledScans: { enabled: boolean; schedules: number; nextRunAt: string | null };
}

function Switch({ checked, disabled, label, onChange }: { checked: boolean; disabled?: boolean; label: string; onChange: (next: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition disabled:cursor-not-allowed disabled:opacity-50 ${checked ? "bg-brand-600" : "bg-slate-300"}`}
    >
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition ${checked ? "left-[22px]" : "left-0.5"}`} />
    </button>
  );
}

/** On/off switches for the two background automations, with live status. Changes apply on the server immediately. */
export function ScanAutomation() {
  const { can } = useSession();
  const { toast } = useToast();
  const status = useApiQuery<AutomationStatus>("/scans/automation");
  const [saving, setSaving] = useState<"autoScan" | "scheduledScans" | null>(null);
  const canManage = can("scans.manage");

  // Keep the status (running, last run, next run, progress) fresh while the page is open.
  useEffect(() => {
    const timer = window.setInterval(() => void status.refresh(), 15_000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status.refresh]);

  const update = async (key: "autoScan" | "scheduledScans", value: boolean) => {
    setSaving(key);
    try {
      const next = await api<AutomationStatus>("/scans/automation", { method: "PUT", body: { [key]: value } });
      status.setData(next);
      toast(
        key === "autoScan"
          ? value ? "Automatic scanning is ON. The next batch starts within a minute." : "Automatic scanning is OFF."
          : value ? "Scheduled scans are ON." : "Scheduled scans are OFF. Existing schedules are kept and resume when you switch them back on.",
      );
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not change the setting.", "error");
    } finally {
      setSaving(null);
    }
  };

  const data = status.data;
  const auto = data?.autoScan;
  const sched = data?.scheduledScans;
  const cycle = auto && auto.totalAssets > 0 ? Math.round((auto.position / auto.totalAssets) * 100) : 0;

  return (
    <Card>
      <CardHeader
        title="Automation"
        description="Background scanning that runs on the server, even when nobody is signed in. Switching takes effect straight away."
        actions={status.loading && !data ? <span className="text-[10px] text-slate-400">Loading…</span> : <RefreshCw className="h-3.5 w-3.5 text-slate-300" aria-hidden />}
      />
      {status.error && !data ? (
        <p className="px-5 pb-4 text-xs text-red-700">{status.error}</p>
      ) : (
        <div className="grid gap-px bg-slate-100 md:grid-cols-2">
          <div className="space-y-2 bg-white px-5 py-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <p className="text-xs font-semibold text-ink-900">Automatic scanning</p>
                  {auto?.enabled ? (auto.running ? <Badge tone="teal" dot>Scanning now</Badge> : <Badge tone="green" dot>On</Badge>) : <Badge tone="slate">Off</Badge>}
                </div>
                <p className="mt-0.5 text-[10px] leading-relaxed text-slate-500">
                  Every {auto?.intervalMinutes ?? 5} minutes the next {auto?.batchSize ?? 10} assets are searched with Google Lens (Serper.dev, SearchAPI.io, then SerpAPI), continuing through your whole
                  catalogue and starting over at the end. Each run is a normal scan.
                </p>
              </div>
              <Switch
                checked={Boolean(auto?.enabled)}
                disabled={!canManage || !auto || !auto.available || saving === "autoScan"}
                label="Automatic scanning"
                onChange={(value) => void update("autoScan", value)}
              />
            </div>
            {auto && !auto.available && <p className="text-[10px] text-amber-700">Disabled for this deployment (AUTO_SCAN_ENABLED=false in the server .env).</p>}
            {auto && (
              <>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-slate-500">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3 w-3" aria-hidden />
                    {auto.enabled ? (auto.running ? "Running now" : `Next batch ${timeAgo(auto.nextRunAt)}`) : "Not running"}
                  </span>
                  <span>
                    Last run: {auto.lastRunAt ? `${timeAgo(auto.lastRunAt)} · ${auto.lastRunAssets ?? 0} assets · ${auto.lastRunStatus}` : "never"}
                  </span>
                </div>
                {auto.totalAssets > 0 && (
                  <div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
                      <div className="h-full rounded-full bg-brand-500 transition-all" style={{ width: `${cycle}%` }} />
                    </div>
                    <p className="mt-1 text-[10px] text-slate-400">
                      Current cycle: {auto.position.toLocaleString()} of {auto.totalAssets.toLocaleString()} assets covered ({cycle}%)
                    </p>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="space-y-2 bg-white px-5 py-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <p className="text-xs font-semibold text-ink-900">Scheduled scans</p>
                  {sched?.enabled ? <Badge tone="green" dot>On</Badge> : <Badge tone="slate">Off</Badge>}
                </div>
                <p className="mt-0.5 text-[10px] leading-relaxed text-slate-500">
                  Runs the daily and weekly schedules listed below. Switching off pauses them without deleting them; they carry on when switched back on.
                </p>
              </div>
              <Switch
                checked={Boolean(sched?.enabled)}
                disabled={!canManage || !sched || saving === "scheduledScans"}
                label="Scheduled scans"
                onChange={(value) => void update("scheduledScans", value)}
              />
            </div>
            {sched && (
              <p className="text-[10px] text-slate-500">
                {sched.schedules} active schedule{sched.schedules === 1 ? "" : "s"}
                {sched.enabled ? (sched.nextRunAt ? ` · next run ${timeAgo(sched.nextRunAt)}` : "") : " · paused"}
              </p>
            )}
          </div>
        </div>
      )}
      {!canManage && <p className="border-t border-slate-100 px-5 py-2 text-[10px] text-slate-400">You can view the status. Only users who can manage scans can change these switches.</p>}
    </Card>
  );
}
