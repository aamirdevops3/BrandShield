import React, { useState } from "react";
import {
  Activity,
  Building2,
  Flag,
  Gauge,
  Globe2,
  Layers,
  Pencil,
  ServerCog,
  ShieldCheck,
  TriangleAlert,
  Users,
} from "lucide-react";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Definition,
  EmptyState,
  Field,
  InfoNote,
  Input,
  LoadingBlock,
  Modal,
  PageHeader,
  StatusBadge,
  Tabs,
  Textarea,
} from "../components/ui";
import { useApiQuery } from "../lib/useApiQuery";
import { useSession } from "../lib/session";
import { useToast } from "../lib/toast";
import { ApiError, api } from "../lib/api";
import { formatBytes, formatDateTime, formatSafeHref, label, timeAgo } from "../lib/format";

export default function Admin() {
  const { user } = useSession();
  if (!user?.isPlatformAdmin) {
    return (
      <div className="space-y-4">
        <PageHeader eyebrow="Platform" title="Admin console" />
        <EmptyState title="Platform administrator access required" description="This console is limited to SaaS administrators. Tenant evidence is never accessible from here." />
      </div>
    );
  }
  return <AdminConsole />;
}

function AdminConsole() {
  const { toast } = useToast();
  const [tab, setTab] = useState("overview");
  const overview = useApiQuery<any>("/admin/overview");
  const tenants = useApiQuery<any>("/admin/tenants");
  const flags = useApiQuery<any>("/admin/flags");
  const providers = useApiQuery<any>("/admin/providers");
  const abuse = useApiQuery<any>("/admin/abuse");
  const audit = useApiQuery<any>("/admin/audit");
  const [statusTenant, setStatusTenant] = useState<any>(null);
  const [statusForm, setStatusForm] = useState({ status: "active", reason: "" });
  const [saving, setSaving] = useState(false);

  const counts = overview.data?.counts ?? {};

  const changeTenantStatus = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      await api(`/admin/tenants/${statusTenant.id}/status`, { method: "PATCH", body: statusForm, tenantId: null });
      toast("Tenant status updated. The action is audited.");
      setStatusTenant(null);
      tenants.refresh();
      overview.refresh();
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not update the tenant.", "error");
    } finally {
      setSaving(false);
    }
  };

  const toggleFlag = async (flag: any) => {
    try {
      await api(`/admin/flags/${flag.key}`, { method: "PATCH", body: { enabled: !flag.enabled }, tenantId: null });
      toast(`Flag ${flag.key} ${flag.enabled ? "disabled" : "enabled"}.`);
      flags.refresh();
      overview.refresh();
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not update the flag.", "error");
    }
  };

  const updateAbuse = async (report: any, status: string) => {
    try {
      await api(`/admin/abuse/${report.id}`, { method: "PATCH", body: { status }, tenantId: null });
      toast("Abuse report updated.");
      abuse.refresh();
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not update the report.", "error");
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Platform administration"
        title="Admin console"
        description="Aggregate operations only. This console deliberately has no route that opens a customer's assets, evidence, brand profile or takedown request content."
        actions={<Badge tone="violet">Platform admin</Badge>}
      />

      <Tabs
        tabs={[
          { id: "overview", label: "Overview" },
          { id: "tenants", label: "Tenants" },
          { id: "providers", label: "Providers & flags" },
          { id: "abuse", label: "Abuse reports" },
          { id: "audit", label: "Audit" },
        ]}
        value={tab}
        onChange={setTab}
      />

      {tab === "overview" && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ["Tenants", counts.tenants ?? 0, `${counts.activeTenants ?? 0} active or trialing`],
              ["Users", counts.users ?? 0, "Across all tenants"],
              ["Protected assets", counts.assets ?? 0, "Count only; no content access"],
              ["Requests", counts.requests ?? 0, "Across all tenants"],
              ["Evidence items", counts.evidence ?? 0, "Count only"],
              ["Aggregate storage", formatBytes(counts.storageBytes ?? 0), "Assets and documents"],
              ["Open abuse reports", counts.openAbuse ?? 0, "Needs triage"],
            ].map(([title, value, detail]) => (
              <Card key={String(title)} className="p-4">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{title}</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums text-ink-900">{value}</p>
                <p className="mt-1 text-[9px] text-slate-400">{detail}</p>
              </Card>
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            <Card>
              <CardHeader title="Tenants by plan" />
              <div className="p-5">
                {(overview.data?.byPlan ?? []).map((row: any) => (
                  <div key={row.plan_id} className="flex justify-between border-b border-slate-100 py-2 text-xs last:border-0"><span className="text-slate-600">{label(row.plan_id)}</span><span className="font-semibold">{row.count}</span></div>
                ))}
              </div>
            </Card>
            <Card>
              <CardHeader title="Tenants by status" />
              <div className="p-5">
                {(overview.data?.byStatus ?? []).map((row: any) => (
                  <div key={row.status} className="flex justify-between border-b border-slate-100 py-2 text-xs last:border-0"><StatusBadge value={row.status} /><span className="font-semibold">{row.count}</span></div>
                ))}
              </div>
            </Card>
            <Card>
              <CardHeader title="Request statuses" />
              <div className="max-h-60 overflow-y-auto p-5 scrollbar-thin">
                {(overview.data?.requestStatuses ?? []).map((row: any) => (
                  <div key={row.status} className="flex justify-between border-b border-slate-100 py-2 text-xs last:border-0"><span className="text-slate-600">{label(row.status)}</span><span className="font-semibold">{row.count}</span></div>
                ))}
              </div>
            </Card>
          </div>
          <Card>
            <CardHeader title="Recent platform actions" description="No customer content or evidence metadata is included." />
            <div className="divide-y divide-slate-100">
              {(overview.data?.recentActions ?? []).map((row: any) => (
                <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-[11px]">
                  <div>
                    <span className="font-semibold text-ink-900">{row.action}</span>
                    <span className="ml-2 text-slate-400">{row.tenant_name ?? "platform"}</span>
                  </div>
                  <span className="text-[10px] text-slate-400">{row.actor_email ?? "system"} · {timeAgo(row.created_at)}</span>
                </div>
              ))}
            </div>
          </Card>
        </>
      )}

      {tab === "tenants" && (
        <Card>
          <CardHeader title="Tenants" description="Aggregate counts and subscription state. Status changes are audited." />
          <div className="overflow-x-auto">
            <table className="table-base">
              <thead><tr><th>Tenant</th><th>Plan</th><th>Status</th><th>Members</th><th>Assets</th><th>Requests</th><th>Created</th><th /></tr></thead>
              <tbody>
                {(tenants.data?.tenants ?? []).map((tenant: any) => (
                  <tr key={tenant.id}>
                    <td>
                      <p className="text-xs font-semibold text-ink-900">{tenant.name}</p>
                      <p className="text-[9px] text-slate-400">{tenant.slug}</p>
                    </td>
                    <td><Badge tone="slate">{label(tenant.plan_id)}</Badge></td>
                    <td><StatusBadge value={tenant.status} /></td>
                    <td className="text-xs tabular-nums">{tenant.members}</td>
                    <td className="text-xs tabular-nums">{tenant.assets}</td>
                    <td className="text-xs tabular-nums">{tenant.requests}</td>
                    <td className="text-[10px] text-slate-400">{formatDateTime(tenant.created_at)}</td>
                    <td className="text-right">
                      <Button size="sm" tone="secondary" onClick={() => { setStatusTenant(tenant); setStatusForm({ status: tenant.status, reason: "" }); }}>
                        <Pencil className="h-3.5 w-3.5" aria-hidden /> Status
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {tab === "providers" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader title="Provider health" description="Mock providers are labelled; no provider is presented as live when it is not." />
            <div className="divide-y divide-slate-100">
              {(providers.data?.providers ?? []).map((provider: any) => (
                <div key={provider.id} className="px-5 py-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-xs font-semibold text-ink-900">{provider.label}</p>
                    {provider.is_mock ? <Badge tone="orange">Mock</Badge> : <Badge tone="green">Live fetch</Badge>}
                    <StatusBadge value={provider.status} />
                    <span className="ml-auto text-[9px] text-slate-400">{timeAgo(provider.last_checked_at)}</span>
                  </div>
                  <p className="mt-1.5 text-[10px] leading-relaxed text-slate-500">{provider.detail}</p>
                </div>
              ))}
            </div>
          </Card>
          <Card>
            <CardHeader title="Feature flags" description="Changing a flag affects all tenants. Destructive or compliance-sensitive flags are visible to every environment." />
            <div className="divide-y divide-slate-100">
              {(flags.data?.flags ?? []).map((flag: any) => (
                <div key={flag.key} className="flex items-start justify-between gap-3 px-5 py-4">
                  <div>
                    <p className="text-xs font-semibold text-ink-900">{flag.key}</p>
                    <p className="mt-0.5 text-[10px] leading-relaxed text-slate-500">{flag.description}</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={flag.enabled === 1}
                    onClick={() => toggleFlag(flag)}
                    className={`relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition ${flag.enabled ? "bg-brand-600" : "bg-slate-300"}`}
                    aria-label={`Toggle ${flag.key}`}
                  >
                    <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition ${flag.enabled ? "left-4" : "left-0.5"}`} />
                  </button>
                </div>
              ))}
            </div>
          </Card>
          <InfoNote tone="red" className="lg:col-span-2" title="Compliance-sensitive automation">
            Takedown requests are emailed to the owner and submitted to the takedown Google Form; nothing else is sent to Google or any platform. Enabling a flag is not evidence
            that an automation method is permitted.
          </InfoNote>
        </div>
      )}

      {tab === "abuse" && (
        <Card>
          <CardHeader title="Abuse reports" description="Reports about platform misuse, not infringement notices. No customer evidence is exposed here." />
          {(abuse.data?.reports ?? []).length === 0 ? (
            <p className="px-5 py-10 text-center text-xs text-slate-400">No abuse reports.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {(abuse.data?.reports ?? []).map((report: any) => (
                <div key={report.id} className="px-5 py-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-xs font-semibold text-ink-900">{report.subject}</p>
                    <StatusBadge value={report.status} />
                    <span className="ml-auto text-[9px] text-slate-400">{timeAgo(report.created_at)}</span>
                  </div>
                  <p className="mt-1 text-[10px] text-slate-500">From {report.reporter_email} · tenant {report.tenant_id ?? "unlinked"}</p>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-slate-600">{report.details}</p>
                  <select className="field field-sm mt-2 w-auto" value={report.status} onChange={(event) => updateAbuse(report, event.target.value)} aria-label="Update abuse report status">
                    <option value="open">Open</option>
                    <option value="reviewing">Reviewing</option>
                    <option value="actioned">Actioned</option>
                    <option value="dismissed">Dismissed</option>
                  </select>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {tab === "audit" && (
        <div className="grid gap-4 lg:grid-cols-[1fr_1.6fr]">
          <Card>
            <CardHeader title="Actions by volume" />
            <div className="p-5">
              {(audit.data?.actions ?? []).map((row: any) => (
                <div key={row.action} className="flex justify-between border-b border-slate-100 py-2 text-[11px] last:border-0">
                  <span className="text-slate-600">{row.action}</span><span className="font-semibold tabular-nums">{row.count}</span>
                </div>
              ))}
            </div>
          </Card>
          <Card>
            <CardHeader title="Recent platform audit" description="Metadata and entity content are intentionally omitted." />
            <div className="max-h-[560px] overflow-y-auto scrollbar-thin">
              {(audit.data?.recent ?? []).map((event: any) => (
                <div key={event.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-50 px-5 py-2.5 text-[10px]">
                  <div>
                    <span className="font-semibold text-ink-900">{event.action}</span>
                    <span className="ml-2 text-slate-400">{event.tenant_name ?? "platform"}</span>
                  </div>
                  <span className="text-slate-400">{event.actor_email ?? "system"} · {formatDateTime(event.created_at)}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      <Modal open={Boolean(statusTenant)} onClose={() => setStatusTenant(null)} title={`Change status — ${statusTenant?.name ?? ""}`} footer={<><Button tone="secondary" onClick={() => setStatusTenant(null)}>Cancel</Button><Button type="submit" form="tenant-status" loading={saving} disabled={statusForm.reason.trim().length < 4}>Apply status</Button></>}>
        <form id="tenant-status" onSubmit={changeTenantStatus} className="space-y-4">
          <Field label="Status" htmlFor="tenant-status-value">
            <select id="tenant-status-value" className="field" value={statusForm.status} onChange={(event) => setStatusForm({ ...statusForm, status: event.target.value })}>
              <option value="active">Active</option>
              <option value="trialing">Trialing</option>
              <option value="suspended">Suspended</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </Field>
          <Field label="Reason (required)" htmlFor="tenant-status-reason"><Textarea id="tenant-status-reason" value={statusForm.reason} onChange={(event) => setStatusForm({ ...statusForm, reason: event.target.value })} placeholder="Why is this change necessary? This is written to the audit log." /></Field>
          <InfoNote tone="red" title="Customer impact">
            Suspended tenants lose access. Cancelled tenants become read-only. This console cannot open tenant evidence; support access would require a separate,
            time-limited grant visible to the tenant.
          </InfoNote>
        </form>
      </Modal>

    </div>
  );
}
