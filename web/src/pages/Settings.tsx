import React, { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  Bell,
  Check,
  CheckCircle2,
  ClipboardList,
  Copy,
  CreditCard,
  ExternalLink,
  KeyRound,
  Mail,
  MailCheck,
  Plug,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  XCircle,
} from "lucide-react";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  CopyButton,
  Definition,
  EmptyState,
  Field,
  InfoNote,
  Input,
  LoadingBlock,
  Modal,
  PageHeader,
  Progress,
  StatusBadge,
  Tabs,
  Textarea,
} from "../components/ui";
import { useApiQuery } from "../lib/useApiQuery";
import { useSession } from "../lib/session";
import { useToast } from "../lib/toast";
import { ApiError, api } from "../lib/api";
import { formatBytes, formatDateTime, label, timeAgo } from "../lib/format";

const TABS = [
  { id: "organization", label: "Organization" },
  { id: "members", label: "Members & roles" },
  { id: "notifications", label: "Notifications" },
  { id: "plan", label: "Plan & usage" },
  { id: "integrations", label: "Integrations" },
  { id: "security", label: "Security" },
  { id: "audit", label: "Audit log" },
];

export default function Settings() {
  const { tab } = useParams();
  const navigate = useNavigate();
  const { can, singleCompany } = useSession();
  const allowedTabs = TABS.filter((entry) => {
    if (entry.id === "plan") return !singleCompany && can("billing.view");
    if (entry.id === "integrations") return can("org.manage");
    if (entry.id === "audit") return can("audit.view");
    return true;
  });
  const activeTab = allowedTabs.some((entry) => entry.id === tab) ? (tab as string) : allowedTabs[0]?.id ?? "organization";

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Workspace administration"
        title="Settings"
        description={singleCompany ? "Manage the company, team, notifications, integrations, security and the audit trail." : "Manage the organization, team, notifications, plan, security and the tenant audit trail."}
      />
      <Tabs tabs={allowedTabs} value={activeTab} onChange={(value) => navigate(`/settings/${value}`)} />
      {activeTab === "organization" && <OrganizationTab />}
      {activeTab === "members" && <MembersTab />}
      {activeTab === "notifications" && <NotificationsTab />}
      {activeTab === "plan" && <PlanTab />}
      {activeTab === "integrations" && <IntegrationsTab />}
      {activeTab === "security" && <SecurityTab />}
      {activeTab === "audit" && <AuditTab />}
    </div>
  );
}

function OrganizationTab() {
  const { current, can, refreshCurrent, singleCompany } = useSession();
  const { toast } = useToast();
  const [form, setForm] = useState<any>({ name: "", high: 85, medium: 70, notifyHighPriority: true, notifyWeeklyDigest: true, senderName: "", senderEmail: "" });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!current) return;
    const settings = current.tenant.settings ?? {};
    setForm({
      name: current.tenant.name,
      high: Number(settings.matchThresholdHigh ?? 85),
      medium: Number(settings.matchThresholdMedium ?? 70),
      notifyHighPriority: settings.notifyHighPriority !== false,
      notifyWeeklyDigest: settings.notifyWeeklyDigest !== false,
      senderName: settings.senderName ?? "",
      senderEmail: settings.senderEmail ?? "",
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.tenant.id, current?.tenant.name]);

  if (!current) return <LoadingBlock />;

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      await api("/tenants/current", {
        method: "PATCH",
        body: {
          name: form.name,
          settings: {
            matchThresholdHigh: Number(form.high),
            matchThresholdMedium: Number(form.medium),
            notifyHighPriority: Boolean(form.notifyHighPriority),
            notifyWeeklyDigest: Boolean(form.notifyWeeklyDigest),
            senderName: form.senderName || undefined,
            senderEmail: form.senderEmail || undefined,
          },
        },
      });
      await refreshCurrent();
      toast("Organization settings saved.");
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not save settings.", "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
      <Card>
        <CardHeader title="Organization profile" description="Visible to members of this tenant only. Data is isolated from every other workspace." />
        <form onSubmit={save} className="space-y-4 p-5">
          <Field label="Organization name" htmlFor="org-name"><Input id="org-name" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} disabled={!can("org.manage")} /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="High-priority threshold" htmlFor="threshold-high" hint="Score at or above this value is shown as high priority. Similarity is still not infringement.">
              <Input id="threshold-high" type="number" min={60} max={99} value={form.high} onChange={(event) => setForm({ ...form, high: event.target.value })} disabled={!can("org.manage")} />
            </Field>
            <Field label="Medium-priority threshold" htmlFor="threshold-medium" hint="Must be lower than the high threshold.">
              <Input id="threshold-medium" type="number" min={40} max={95} value={form.medium} onChange={(event) => setForm({ ...form, medium: event.target.value })} disabled={!can("org.manage")} />
            </Field>
          </div>
          <fieldset>
            <legend className="label">Tenant notifications</legend>
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-xs text-slate-600">
                <input type="checkbox" checked={Boolean(form.notifyHighPriority)} onChange={(event) => setForm({ ...form, notifyHighPriority: event.target.checked })} disabled={!can("org.manage")} className="h-3.5 w-3.5 rounded border-slate-300 text-brand-600" />
                In-app alert for new high-priority candidate matches
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-600">
                <input type="checkbox" checked={Boolean(form.notifyWeeklyDigest)} onChange={(event) => setForm({ ...form, notifyWeeklyDigest: event.target.checked })} disabled={!can("org.manage")} className="h-3.5 w-3.5 rounded border-slate-300 text-brand-600" />
                Weekly digest preference (delivery adapter must be configured)
              </label>
            </div>
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Sender name" htmlFor="sender-name" hint="Displayed on outbox emails."><Input id="sender-name" value={form.senderName} onChange={(event) => setForm({ ...form, senderName: event.target.value })} disabled={!can("org.manage")} /></Field>
            <Field label="Sender email" htmlFor="sender-email" hint="A production sending domain must be verified."><Input id="sender-email" type="email" value={form.senderEmail} onChange={(event) => setForm({ ...form, senderEmail: event.target.value })} disabled={!can("org.manage")} /></Field>
          </div>
          <div className="flex justify-end">
            <Button type="submit" loading={saving} disabled={!can("org.manage")}>Save organization</Button>
          </div>
        </form>
      </Card>
      <div className="space-y-4">
        <Card className="p-5">
          <h3 className="text-xs font-semibold text-ink-900">Workspace facts</h3>
          <dl className="mt-3 space-y-3">
            <Definition term="Organization ID"><span className="font-mono text-[10px]">{current.tenant.id}</span></Definition>
            <Definition term="Slug">{current.tenant.slug}</Definition>
            {!singleCompany && <Definition term="Plan">{current.plan.name} · {current.tenant.status}</Definition>}
            <Definition term="Your role">{current.roleLabel}</Definition>
            {singleCompany ? (
              <Definition term="Storage">{current.usage.storageMb} MB used</Definition>
            ) : (
              <>
                <Definition term="Seats">{current.usage.seatsIncludingPending} of {current.usage.seatsLimit} used</Definition>
                <Definition term="Storage">{current.usage.storageMb} MB of {Number(current.plan.limits.storageMb ?? 0)} MB</Definition>
              </>
            )}
            <Definition term="Data region">EU West (MVP single-region)</Definition>
          </dl>
        </Card>
        <InfoNote tone="slate" title="Tenant isolation">
          Every API request is checked against your active membership and role. File access derives the tenant from the storage key and verifies
          membership before serving bytes. Platform administrators have no route that opens customer evidence.
        </InfoNote>
        <InfoNote tone="amber" title="Retention">
          Retention periods are plan metadata in this build; automated deletion is not enabled. Production retention and legal hold must be reviewed
          with counsel before launch.
        </InfoNote>
      </div>
    </div>
  );
}

function MembersTab() {
  const { current, can, user, singleCompany } = useSession();
  const memberRole = (role: string) => (singleCompany ? (role === "owner" ? "admin" : "user") : role);
  const roleName = (role: string) => (singleCompany ? (role === "owner" ? "Admin" : "User") : label(role));
  const { toast } = useToast();
  const members = useApiQuery<any>("/tenants/members");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [invite, setInvite] = useState({ email: "", role: singleCompany ? "user" : "reviewer" });
  const [saving, setSaving] = useState(false);
  const [devInvite, setDevInvite] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<any>(null);

  const inviteMember = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      const response = await api<{ devInviteUrl?: string }>("/tenants/invitations", { method: "POST", body: invite });
      toast("Invitation created.");
      setDevInvite(response.devInviteUrl ?? null);
      setInvite({ email: "", role: singleCompany ? "user" : "reviewer" });
      members.refresh();
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not create the invitation.", "error");
    } finally {
      setSaving(false);
    }
  };

  const changeRole = async (member: any, role: string) => {
    try {
      await api(`/tenants/members/${member.id}`, { method: "PATCH", body: { role } });
      toast("Member role updated.");
      members.refresh();
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not update the member.", "error");
    }
  };

  const toggleStatus = async (member: any) => {
    try {
      await api(`/tenants/members/${member.id}`, { method: "PATCH", body: { status: member.status === "active" ? "suspended" : "active" } });
      toast(member.status === "active" ? "Member suspended." : "Member reactivated.");
      members.refresh();
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not update the member.", "error");
    }
  };

  const removeMember = async () => {
    if (!confirmRemove) return;
    setSaving(true);
    try {
      await api(`/tenants/members/${confirmRemove.id}`, { method: "DELETE" });
      toast("Member removed from the tenant.");
      setConfirmRemove(null);
      members.refresh();
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not remove the member.", "error");
    } finally {
      setSaving(false);
    }
  };

  const revokeInvite = async (invitation: any) => {
    try {
      await api(`/tenants/invitations/${invitation.id}`, { method: "DELETE" });
      toast("Invitation revoked.");
      members.refresh();
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not revoke the invitation.", "error");
    }
  };

  if (members.loading && !members.data) return <LoadingBlock />;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          title="Team members"
          description={`${members.data?.members?.length ?? 0} active or suspended member${members.data?.members?.length === 1 ? "" : "s"}. Roles are enforced by the API on every request.`}
          actions={can("members.manage") && <Button size="sm" onClick={() => setInviteOpen(true)}><UserPlus className="h-3.5 w-3.5" aria-hidden /> Invite member</Button>}
        />
        <div className="overflow-x-auto">
          <table className="table-base">
            <thead>
              <tr><th>Member</th><th>Role</th><th>Status</th><th>Security</th><th>Joined</th><th /></tr>
            </thead>
            <tbody>
              {(members.data?.members ?? []).map((member: any) => (
                <tr key={member.id}>
                  <td>
                    <p className="text-xs font-semibold text-ink-900">{member.display_name}{member.user_id === user?.id ? " (you)" : ""}</p>
                    <p className="text-[10px] text-slate-400">{member.email}</p>
                  </td>
                  <td>
                    {can("members.manage") && (singleCompany ? member.user_id !== user?.id : member.role !== "owner") ? (
                      singleCompany ? (
                        <select className="field field-sm w-auto" value={memberRole(member.role)} onChange={(event) => changeRole(member, event.target.value)}>
                          <option value="admin">Admin</option>
                          <option value="user">User</option>
                        </select>
                      ) : (
                        <select className="field field-sm w-auto" value={member.role} onChange={(event) => changeRole(member, event.target.value)}>
                          <option value="manager">Brand Manager</option>
                          <option value="reviewer">Reviewer</option>
                          <option value="legal_approver">Legal Approver</option>
                          <option value="viewer">Viewer</option>
                        </select>
                      )
                    ) : (
                      <Badge tone={member.role === "owner" ? "teal" : "slate"}>{roleName(member.role)}</Badge>
                    )}
                  </td>
                  <td><StatusBadge value={member.status} /></td>
                  <td className="text-[10px] text-slate-500">
                    {member.email_verified_at ? "Email verified" : "Email unverified"}
                    <br />{member.mfa_enabled ? "MFA enabled" : "MFA off"}
                  </td>
                  <td className="text-[10px] text-slate-400">{formatDateTime(member.created_at)}</td>
                  <td className="text-right">
                    {can("members.manage") && member.user_id !== user?.id && (singleCompany || member.role !== "owner") && (
                      <div className="flex justify-end gap-1">
                        <Button size="sm" tone="ghost" onClick={() => toggleStatus(member)}>{member.status === "active" ? "Suspend" : "Reactivate"}</Button>
                        <Button size="sm" tone="ghost" onClick={() => setConfirmRemove(member)} aria-label="Remove member"><Trash2 className="h-3.5 w-3.5" aria-hidden /></Button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="border-t border-slate-100 px-5 py-3 text-[10px] leading-relaxed text-slate-400">
          {singleCompany
            ? "The company must always keep at least one active Admin. You cannot change or remove your own account."
            : "Brand Owners cannot be demoted or removed until ownership is transferred. Legal approvers count against the plan's approver limit."}
        </div>
      </Card>

      <Card>
        <CardHeader title="Pending invitations" description="Invitation links expire after 7 days." />
        {(members.data?.invitations ?? []).length === 0 ? (
          <p className="px-5 py-8 text-center text-xs text-slate-400">No pending invitations.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {(members.data?.invitations ?? []).map((invitation: any) => (
              <div key={invitation.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
                <div>
                  <p className="text-xs font-medium text-ink-900">{invitation.email}</p>
                  <p className="text-[10px] text-slate-400">{roleName(invitation.role)} · expires {formatDateTime(invitation.expires_at)}</p>
                </div>
                {can("members.manage") && <Button size="sm" tone="ghost" onClick={() => revokeInvite(invitation)}>Revoke</Button>}
              </div>
            ))}
          </div>
        )}
      </Card>

      <InfoNote tone="slate" title="Role summary">
        {singleCompany ? (
          <ul className="mt-1 space-y-1">
            <li><strong>Admin</strong> — full access: members, settings, integrations, audit log and and managing integrations.</li>
            <li><strong>User</strong> — day-to-day work: assets, scans, detection review and takedown requests. Cannot manage members or settings.</li>
          </ul>
        ) : (
        <ul className="mt-1 space-y-1">
          <li><strong>Brand Owner</strong> — full access including billing and members.</li>
          <li><strong>Brand Manager</strong> — brands, assets, scans, reviews and takedown requests; cannot change billing or ownership.</li>
          <li><strong>Reviewer / Analyst</strong> — reviews detections and takedown requests; cannot manage members or billing.</li>
          <li><strong>Legal Approver</strong> — reviews brand authority records and detections.</li>
          <li><strong>Viewer</strong> — read-only dashboards, reviews, takedown requests and reports.</li>
        </ul>
        )}
      </InfoNote>

      <Modal open={inviteOpen} onClose={() => { setInviteOpen(false); setDevInvite(null); }} title="Invite a team member" footer={<><Button tone="secondary" onClick={() => { setInviteOpen(false); setDevInvite(null); }}>Close</Button><Button type="submit" form="invite-form" loading={saving}>Create invitation</Button></>}>
        {devInvite ? (
          <div className="space-y-3">
            <InfoNote tone="teal" title="Demo outbox">
              This build does not send real email. Share this development invitation link with the team member:
            </InfoNote>
            <div className="break-all rounded-lg bg-slate-50 px-3 py-2 text-[10px] text-slate-600 ring-1 ring-slate-200">{devInvite}</div>
            <CopyButton text={devInvite} label="Copy invitation link" />
          </div>
        ) : (
          <form id="invite-form" onSubmit={inviteMember} className="space-y-4">
            <Field label="Email" htmlFor="invite-email"><Input id="invite-email" type="email" required value={invite.email} onChange={(event) => setInvite({ ...invite, email: event.target.value })} placeholder="teammate@brand.com" /></Field>
            <Field label="Role" htmlFor="invite-role">
              <select id="invite-role" className="field" value={invite.role} onChange={(event) => setInvite({ ...invite, role: event.target.value })}>
                {singleCompany ? (
                  <>
                    <option value="user">User</option>
                    <option value="admin">Admin</option>
                  </>
                ) : (
                  <>
                    <option value="manager">Brand Manager</option>
                    <option value="reviewer">Reviewer / Analyst</option>
                    <option value="legal_approver">Legal Approver</option>
                    <option value="viewer">Read-only Viewer</option>
                  </>
                )}
              </select>
            </Field>
            <InfoNote tone="slate">The invited person must verify their email before joining.</InfoNote>
          </form>
        )}
      </Modal>

      <Modal open={Boolean(confirmRemove)} onClose={() => setConfirmRemove(null)} title="Remove member" footer={<><Button tone="secondary" onClick={() => setConfirmRemove(null)}>Cancel</Button><Button tone="danger" loading={saving} onClick={removeMember}>Remove member</Button></>}>
        <p className="text-sm text-slate-600">
          Remove <strong>{confirmRemove?.display_name}</strong> from this tenant? They will immediately lose access to this workspace's assets,
          evidence and takedown requests. Their user account remains.
        </p>
      </Modal>
    </div>
  );
}

function NotificationsTab() {
  const { user } = useSession();
  const { toast } = useToast();
  const [emailNotifications, setEmailNotifications] = useState(true);
  const [saving, setSaving] = useState(false);

  const save = async (value: boolean) => {
    setEmailNotifications(value);
    setSaving(true);
    try {
      await api("/notifications/preferences", { method: "PATCH", body: { emailNotifications: value } });
      toast("Notification preference saved.");
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not save the preference.", "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[1.3fr_1fr]">
      <Card>
        <CardHeader title="Your notification preferences" description="In-app notifications are always recorded. Email delivery depends on the configured adapter." />
        <div className="space-y-3 p-5">
          <label className="flex items-start justify-between gap-4 rounded-lg border border-slate-200 p-3">
            <span>
              <span className="block text-xs font-semibold text-ink-900">Email notifications</span>
              <span className="mt-0.5 block text-[10px] leading-relaxed text-slate-500">Assignment and review updates. Local development uses a database outbox, not real email.</span>
            </span>
            <input type="checkbox" disabled={saving} checked={emailNotifications} onChange={(event) => save(event.target.checked)} className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600" />
          </label>
          <InfoNote tone="slate" title="Delivery status">
            The outbox adapter stores each message as queued. A production provider must verify the sending domain and record delivery events and
            failures. BrandShield does not claim delivery unless the adapter confirms it.
          </InfoNote>
        </div>
      </Card>
      <Card className="p-5">
        <h3 className="text-xs font-semibold text-ink-900">What triggers notifications</h3>
        <ul className="mt-2 space-y-1.5 text-[10px] leading-relaxed text-slate-500">
          <li>• High-priority candidate match discovered (tenant setting)</li>
          <li>• Takedown request emailed or email failed</li>
          <li>• Member invited or joined</li>
          <li>• Security changes such as MFA disabled</li>
        </ul>
        <p className="mt-3 text-[10px] leading-relaxed text-slate-400">Account: {user?.email}</p>
      </Card>
    </div>
  );
}

function PlanTab() {
  const { can } = useSession();
  const { toast } = useToast();
  const billing = useApiQuery<any>("/billing/subscription");
  const [selectedPlan, setSelectedPlan] = useState("");
  const [saving, setSaving] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");

  if (billing.loading && !billing.data) return <LoadingBlock />;
  const subscription = billing.data?.subscription;
  const usage = billing.data?.usage;
  const plans: any[] = billing.data?.plans ?? [];
  const limits = billing.data?.plan?.limits ?? {};

  const changePlan = async () => {
    if (!selectedPlan) return;
    setSaving(true);
    try {
      await api("/billing/change-plan", { method: "POST", body: { planId: selectedPlan } });
      toast("Plan changed in sandbox mode. No charge was made.");
      setSelectedPlan("");
      billing.refresh();
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not change the plan.", "error");
    } finally {
      setSaving(false);
    }
  };

  const cancel = async () => {
    setSaving(true);
    try {
      await api("/billing/cancel", { method: "POST", body: { reason: cancelReason } });
      toast("Subscription cancelled in sandbox mode. The workspace is now read-only.");
      setCancelOpen(false);
      billing.refresh();
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not cancel the subscription.", "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader title="Current subscription" description="Sandbox plan controls. No payment provider is integrated and no charge is made." actions={<Badge tone="amber">Sandbox</Badge>} />
          <div className="grid gap-4 p-5 sm:grid-cols-2">
            <Definition term="Plan">{billing.data?.plan?.name}</Definition>
            <Definition term="Status"><StatusBadge value={subscription?.status} /></Definition>
            <Definition term="Provider">{subscription?.provider ?? "sandbox"}</Definition>
            <Definition term="Renews / period ends">{formatDateTime(subscription?.current_period_end)}</Definition>
            <Definition term="Monthly price (indicative)">{billing.data?.plan?.price_monthly_cents ? `$${Math.round(billing.data.plan.price_monthly_cents / 100)}` : "Custom"}</Definition>
            <Definition term="Seats">{usage?.seats ?? 0} of {limits.seats ?? 0}</Definition>
          </div>
          <div className="border-t border-slate-100 p-5">
            <h3 className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Usage this period</h3>
            <div className="mt-3 space-y-3">
              {[
                ["Scan credits", usage?.scanCreditsUsed ?? 0, limits.scanCreditsPerMonth ?? 0],
                ["Protected assets", usage?.assets ?? 0, limits.assets ?? 0],
                ["Brands", usage?.brands ?? 0, limits.brands ?? 0],
                ["Seats", usage?.seats ?? 0, limits.seats ?? 0],
                ["Storage (MB)", Math.round(usage?.storageBytes ? usage.storageBytes / (1024 * 1024) : 0), limits.storageMb ?? 0],
              ].map(([title, used, max]) => (
                <div key={String(title)}>
                  <div className="mb-1 flex justify-between text-[10px]">
                    <span className="text-slate-500">{title}</span>
                    <span className="font-semibold text-ink-900">{used} / {max}</span>
                  </div>
                  <Progress value={Number(used)} max={Number(max)} />
                </div>
              ))}
            </div>
          </div>
        </Card>
        <Card className="p-5">
          <h3 className="text-xs font-semibold text-ink-900">Plan notes</h3>
          <p className="mt-1.5 text-[10px] leading-relaxed text-slate-500">{billing.data?.note}</p>
          <ul className="mt-3 space-y-1.5 text-[10px] leading-relaxed text-slate-500">
            {(billing.data?.plan?.features ?? []).map((feature: string) => (
              <li key={feature} className="flex items-start gap-1.5"><Check className="mt-0.5 h-3 w-3 shrink-0 text-brand-600" aria-hidden />{feature}</li>
            ))}
          </ul>
          {can("billing.manage") && (
            <div className="mt-4 space-y-2 border-t border-slate-100 pt-4">
              <select className="field" value={selectedPlan} onChange={(event) => setSelectedPlan(event.target.value)} aria-label="Choose a new plan">
                <option value="">Change plan…</option>
                {plans.map((plan) => <option key={plan.id} value={plan.id}>{plan.name} · ${Math.round(plan.price_monthly_cents / 100)}/mo</option>)}
              </select>
              <Button className="w-full" loading={saving} disabled={!selectedPlan} onClick={changePlan}>Apply sandbox plan change</Button>
              <Button tone="ghost" className="w-full" onClick={() => setCancelOpen(true)}>Cancel subscription</Button>
            </div>
          )}
        </Card>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {plans.map((plan) => (
          <Card key={plan.id} className={`p-4 ${plan.id === subscription?.plan_id ? "ring-2 ring-brand-400" : ""}`}>
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold text-ink-900">{plan.name}</p>
              {plan.id === subscription?.plan_id && <Badge tone="teal">Current</Badge>}
            </div>
            <p className="mt-1 text-lg font-semibold text-slate-700">{plan.price_monthly_cents ? `$${Math.round(plan.price_monthly_cents / 100)}` : "Custom"}<span className="text-[10px] font-normal text-slate-400">/mo</span></p>
            <p className="mt-2 text-[10px] leading-relaxed text-slate-500">{plan.limits.brands} brands · {plan.limits.assets} assets · {plan.limits.scanCreditsPerMonth} credits</p>
          </Card>
        ))}
      </div>
      <Modal open={cancelOpen} onClose={() => setCancelOpen(false)} title="Cancel subscription (sandbox)" description="This immediately makes the workspace read-only in the demo. It does not delete data." footer={<><Button tone="secondary" onClick={() => setCancelOpen(false)}>Keep subscription</Button><Button tone="danger" loading={saving} disabled={cancelReason.trim().length < 4} onClick={cancel}>Cancel subscription</Button></>}>
        <Field label="Reason" htmlFor="cancel-reason"><Textarea id="cancel-reason" value={cancelReason} onChange={(event) => setCancelReason(event.target.value)} placeholder="Why are you cancelling?" /></Field>
        <InfoNote tone="amber" title="No deletion" >Data retention and deletion require a separate confirmed workflow subject to legal retention and hold requirements. Nothing is deleted by this action.</InfoNote>
      </Modal>
    </div>
  );
}

function IntegrationsTab() {
  const { current } = useSession();
  const { toast } = useToast();
  const integration = useApiQuery<any>("/tenants/current/search-integration");
  const [selection, setSelection] = useState("platform");
  const [apiKey, setApiKey] = useState("");
  const [engineId, setEngineId] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testQuery, setTestQuery] = useState("");
  const [testResult, setTestResult] = useState<any>(null);

  useEffect(() => {
    const data = integration.data?.integration;
    if (!data) return;
    setSelection(
      data.source === "tenant" && data.provider !== "none"
        ? data.provider
        : data.source === "tenant" && data.provider === "none"
          ? "none"
          : data.platform.available
            ? "platform"
            : "serpapi",
    );
    setEngineId(data.engineId ?? "");
    setTestQuery(`${current?.tenant.name ?? "brand"} product`);
  }, [integration.data, current?.tenant.name]);

  if (integration.loading && !integration.data) return <LoadingBlock />;
  if (integration.error) return <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{integration.error}</div>;
  const data = integration.data?.integration;
  if (!data) return null;
  const isConfigured = data.available;
  const usingPlatform = data.source === "platform";
  const usingTenant = data.source === "tenant" && data.provider !== "none";

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setTestResult(null);
    try {
      if (selection === "platform") {
        await api("/tenants/current/search-integration", { method: "DELETE" });
        toast("Using the platform default search configuration.");
      } else if (selection === "none") {
        await api("/tenants/current/search-integration", { method: "PUT", body: { provider: "none" } });
        toast("Search discovery is disabled for this organization. Live crawl remains available.");
      } else {
        await api("/tenants/current/search-integration", {
          method: "PUT",
          body: {
            provider: selection,
            apiKey: apiKey || undefined,
            engineId: selection === "google_cse" ? engineId : undefined,
          },
        });
        toast("Search integration saved. The key is encrypted at rest.");
      }
      setApiKey("");
      integration.refresh();
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not save the integration.", "error");
    } finally {
      setSaving(false);
    }
  };

  const test = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const response = await api<any>("/tenants/current/search-integration/test", {
        method: "POST",
        body: { query: testQuery || undefined },
      });
      setTestResult(response);
      toast(`Search provider responded with ${response.resultCount} result${response.resultCount === 1 ? "" : "s"}.`, "success");
    } catch (error) {
      setTestResult({ error: error instanceof ApiError ? error.message : "The search provider test failed." });
      toast(error instanceof ApiError ? error.message : "The search provider test failed.", "error");
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader
            title="Search API discovery"
            description="Connect an official search API so BrandShield can generate brand/product queries and inspect result pages. Keys are encrypted at rest and never returned by the API."
            actions={<Badge tone={isConfigured ? "green" : "amber"}>{isConfigured ? "Configured" : "Not configured"}</Badge>}
          />
          <form onSubmit={save} className="space-y-4 p-5">
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-[11px] leading-relaxed text-slate-600">
              <p><strong>Current source:</strong> {usingTenant ? "This organization" : usingPlatform ? "Platform default" : "None"}</p>
              <p className="mt-0.5">{data.message}</p>
              {data.keyError && <p className="mt-1 font-semibold text-red-700">The stored key cannot be decrypted after a secret change. Re-enter it below.</p>}
            </div>

            <Field label="Provider" htmlFor="search-provider-setting" hint="Live public-page crawl works without any provider. This setting only enables internet-wide search discovery.">
              <select id="search-provider-setting" className="field" value={selection} onChange={(event) => setSelection(event.target.value)}>
                <option value="platform">
                  {data.platform.available ? `Use platform default (${data.platform.label})` : "Use platform default (none configured)"}
                </option>
                {data.providers.map((provider: any) => (
                  <option key={provider.key} value={provider.key}>{provider.label}</option>
                ))}
                <option value="none">Disable search discovery</option>
              </select>
            </Field>

            {selection !== "platform" && selection !== "none" && (
              <>
                <Field
                  label="API key"
                  htmlFor="search-api-key"
                  hint={usingTenant && data.keyConfigured ? "A key is already stored. Leave blank to keep it, or enter a new key to replace it." : "Required. Stored encrypted; never displayed again."}
                >
                  <Input
                    id="search-api-key"
                    type="password"
                    autoComplete="off"
                    value={apiKey}
                    onChange={(event) => setApiKey(event.target.value)}
                    placeholder={usingTenant && data.keyConfigured ? "•••••••• (leave blank to keep)" : "Paste the provider API key"}
                  />
                </Field>
                {selection === "google_cse" && (
                  <Field label="Programmable Search Engine ID (cx)" htmlFor="search-engine-id">
                    <Input id="search-engine-id" value={engineId} onChange={(event) => setEngineId(event.target.value)} placeholder="e.g. 0123456789:abcdefghijk" />
                  </Field>
                )}
              </>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[10px] text-slate-400">Changing provider or key does not affect live crawl scans.</p>
              <Button type="submit" loading={saving}>Save integration</Button>
            </div>
          </form>
        </Card>

        <Card>
          <CardHeader title="Test connection" description="Runs one small provider query and lists result hosts. No pages are scanned during this test. For image search this runs one real Google Lens search with a public sample image, so it uses one query on the first provider (Serper.dev, SearchAPI.io or SerpAPI). Image search also needs PUBLIC_BASE_URL." />
          <div className="space-y-3 p-5">
            <Field label="Test query" htmlFor="search-test-query">
              <Input id="search-test-query" value={testQuery} onChange={(event) => setTestQuery(event.target.value)} placeholder='e.g. "Aster & Row" linen shirt' />
            </Field>
            <Button tone="secondary" onClick={test} loading={testing} disabled={!isConfigured}>
              <RefreshCw className="h-4 w-4" aria-hidden /> Test search provider
            </Button>
            {!isConfigured && <p className="text-[10px] text-amber-700">Save a provider and key before testing.</p>}
            {testResult?.error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-800">{testResult.error}</div>}
            {testResult && !testResult.error && (
              <div className="rounded-lg border border-brand-200 bg-brand-50/60 px-3 py-2.5 text-[11px] text-brand-900">
                <p className="font-semibold">{testResult.provider}: {testResult.resultCount} result{testResult.resultCount === 1 ? "" : "s"}</p>
                <p className="mt-0.5 text-[10px] text-brand-800/80">Query: {testResult.query}</p>
                <ul className="mt-1.5 space-y-0.5 text-[10px]">
                  {testResult.sample?.map((entry: any, index: number) => <li key={index}>• {entry.host} — {entry.title}</li>)}
                  {testResult.resultCount === 0 && <li>No results returned for this query.</li>}
                </ul>
              </div>
            )}
          </div>
        </Card>
      </div>

      <Card className="p-5">
        <div className="flex items-start gap-3">
          <span className="rounded-lg bg-brand-50 p-2 text-brand-700"><Plug className="h-4 w-4" aria-hidden /></span>
          <div>
            <h3 className="text-xs font-semibold text-ink-900">Choose a provider</h3>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
              Image search tries Serper.dev (SERPER_API_KEY) first, then SearchAPI.io (SEARCHAPI_API_KEY), both set in the server environment. SerpAPI, saved here, is the last fallback. Bing and Google Programmable Search are text-search options used only when no image-search key is set.
              Provider terms, quotas, regional coverage and costs apply to your account. Verify them before production use.
            </p>
            <div className="mt-2 flex flex-wrap gap-3 text-[11px] font-semibold">
              <a href="https://serpapi.com/" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand-700 hover:underline">SerpAPI <ExternalLink className="h-3 w-3" aria-hidden /></a>
              <a href="https://www.microsoft.com/en-us/bing/apis/bing-web-search-api" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand-700 hover:underline">Bing Web Search <ExternalLink className="h-3 w-3" aria-hidden /></a>
              <a href="https://developers.google.com/custom-search/v1/overview" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand-700 hover:underline">Google Programmable Search <ExternalLink className="h-3 w-3" aria-hidden /></a>
            </div>
          </div>
        </div>
      </Card>
    </div>
  );
}

function SecurityTab() {
  const { user, refresh } = useSession();
  const { toast } = useToast();
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [passwords, setPasswords] = useState({ current: "", next: "", confirm: "" });
  const [saving, setSaving] = useState(false);
  const [devUrl, setDevUrl] = useState<string | null>(null);

  const beginMfa = async () => {
    try {
      const response = await api<{ secret: string; uri: string }>("/auth/mfa/setup", { method: "POST", tenantId: null });
      setSetup(response);
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not start MFA setup.", "error");
    }
  };

  const enableMfa = async () => {
    setSaving(true);
    try {
      await api("/auth/mfa/enable", { method: "POST", body: { code }, tenantId: null });
      toast("Multi-factor authentication enabled.");
      setSetup(null);
      setCode("");
      await refresh();
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not enable MFA.", "error");
    } finally {
      setSaving(false);
    }
  };

  const disableMfa = async () => {
    setSaving(true);
    try {
      await api("/auth/mfa/disable", { method: "POST", body: { password }, tenantId: null });
      toast("Multi-factor authentication disabled.");
      setPassword("");
      await refresh();
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not disable MFA.", "error");
    } finally {
      setSaving(false);
    }
  };

  const changePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    if (passwords.next !== passwords.confirm) {
      toast("The new passwords do not match.", "error");
      return;
    }
    setSaving(true);
    try {
      await api("/auth/change-password", {
        method: "POST",
        body: { currentPassword: passwords.current, newPassword: passwords.next },
        tenantId: null,
      });
      toast("Password changed. Other sessions were signed out.");
      setPasswords({ current: "", next: "", confirm: "" });
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not change the password.", "error");
    } finally {
      setSaving(false);
    }
  };

  const resendVerification = async () => {
    try {
      const response = await api<{ devVerifyUrl?: string }>("/auth/resend-verification", { method: "POST", tenantId: null });
      setDevUrl(response.devVerifyUrl ?? null);
      toast("Verification link created.");
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not create the verification link.", "error");
    }
  };

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card>
        <CardHeader title="Email verification" description="Your login email controls recovery, invitations and notifications." />
        <div className="space-y-3 p-5">
          <div className="flex items-center gap-2">
            {user?.emailVerifiedAt ? <CheckCircle2 className="h-4 w-4 text-brand-600" aria-hidden /> : <XCircle className="h-4 w-4 text-amber-600" aria-hidden />}
            <p className="text-xs text-slate-600">{user?.email}</p>
            <span className="ml-auto text-[10px] text-slate-400">{user?.emailVerifiedAt ? `verified ${timeAgo(user.emailVerifiedAt)}` : "not verified"}</span>
          </div>
          {!user?.emailVerifiedAt && (
            <>
              <Button size="sm" tone="secondary" onClick={resendVerification}><MailCheck className="h-3.5 w-3.5" aria-hidden /> Create verification link</Button>
              {devUrl && <a href={devUrl} className="block break-all rounded-lg bg-brand-50 px-3 py-2 text-[10px] text-brand-800 hover:underline">{devUrl}</a>}
            </>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader title="Password" description="At least 12 characters with upper case, lower case and a number. Other sessions are signed out after a change." />
        <form onSubmit={changePassword} className="space-y-3 p-5">
          <Field label="Current password" htmlFor="current-password"><Input id="current-password" type="password" required value={passwords.current} onChange={(event) => setPasswords({ ...passwords, current: event.target.value })} autoComplete="current-password" /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="New password" htmlFor="new-password"><Input id="new-password" type="password" required value={passwords.next} onChange={(event) => setPasswords({ ...passwords, next: event.target.value })} autoComplete="new-password" /></Field>
            <Field label="Confirm new password" htmlFor="confirm-password"><Input id="confirm-password" type="password" required value={passwords.confirm} onChange={(event) => setPasswords({ ...passwords, confirm: event.target.value })} autoComplete="new-password" /></Field>
          </div>
          <Button type="submit" tone="secondary" loading={saving}>Change password</Button>
        </form>
      </Card>

      <Card className="xl:col-span-2">
        <CardHeader title="Multi-factor authentication (TOTP)" description="Protects sign-in with a 6-digit code from an authenticator app. Recommended for owners and administrators." />
        <div className="space-y-3 p-5">
          {user?.mfaEnabled ? (
            <>
              <InfoNote tone="teal" title="MFA is enabled" icon={<ShieldCheck className="h-3.5 w-3.5" aria-hidden />}>
                Sign-in requires a current authenticator code. Disabling MFA requires your password and is recorded in the audit log.
              </InfoNote>
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Password" htmlFor="mfa-off-password"><Input id="mfa-off-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} /></Field>
                <Button tone="danger" onClick={disableMfa} loading={saving} disabled={!password}>Disable MFA</Button>
              </div>
            </>
          ) : setup ? (
            <>
              <InfoNote tone="slate" title="Add this secret to your authenticator app">
                <p className="mt-1 select-all break-all rounded bg-white px-2 py-1 font-mono text-[10px] ring-1 ring-slate-200">{setup.secret}</p>
                <p className="mt-2 break-all text-[9px] text-slate-400">{setup.uri}</p>
                <p className="mt-1 text-[9px] text-slate-500">No QR image is generated in this build. Copy the secret or the otpauth URI.</p>
              </InfoNote>
              <div className="flex flex-wrap items-end gap-2">
                <Field label="6-digit code" htmlFor="mfa-code"><Input id="mfa-code" inputMode="numeric" value={code} onChange={(event) => setCode(event.target.value)} placeholder="123456" /></Field>
                <Button onClick={enableMfa} loading={saving} disabled={code.replace(/\s/g, "").length !== 6}>Enable MFA</Button>
                <Button tone="ghost" onClick={() => setSetup(null)}>Cancel</Button>
              </div>
            </>
          ) : (
            <Button tone="secondary" onClick={beginMfa}><KeyRound className="h-4 w-4" aria-hidden /> Set up MFA</Button>
          )}
          <p className="text-[9px] leading-relaxed text-slate-400">Recovery codes are not implemented in this MVP. Production MFA must include secure recovery and session revocation.</p>
        </div>
      </Card>
    </div>
  );
}

function AuditTab() {
  const audit = useApiQuery<any>("/tenants/audit?limit=150");
  if (audit.loading && !audit.data) return <LoadingBlock />;
  return (
    <Card>
      <CardHeader title="Tenant audit log" description="Material changes with actor, action, entity and timestamp. Metadata is shown for authorized tenant members." actions={<span className="text-[10px] text-slate-400">{audit.data?.total ?? 0} events</span>} />
      <div className="overflow-x-auto">
        <table className="table-base">
          <thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Entity</th><th>Details</th><th>IP</th></tr></thead>
          <tbody>
            {(audit.data?.logs ?? []).length === 0 ? (
              <tr><td colSpan={6} className="py-10 text-center text-xs text-slate-400">No audit events yet.</td></tr>
            ) : (
              (audit.data?.logs ?? []).map((entry: any) => (
                <tr key={entry.id}>
                  <td className="whitespace-nowrap text-[10px] text-slate-500">{formatDateTime(entry.created_at)}</td>
                  <td className="text-[10px] text-slate-600">{entry.actor_email ?? "system"}</td>
                  <td><span className="text-[10px] font-semibold text-ink-900">{entry.action}</span></td>
                  <td className="text-[10px] text-slate-500">{entry.entity_type}{entry.entity_id ? <span className="block max-w-40 truncate font-mono text-[9px] text-slate-400">{entry.entity_id}</span> : null}</td>
                  <td className="max-w-72">
                    {entry.metadata && Object.keys(entry.metadata).length > 0 ? (
                      <details>
                        <summary className="cursor-pointer text-[10px] font-medium text-brand-700">View metadata</summary>
                        <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-all rounded bg-slate-50 p-2 text-[9px] text-slate-500">{JSON.stringify(entry.metadata, null, 2)}</pre>
                      </details>
                    ) : <span className="text-[10px] text-slate-300">—</span>}
                  </td>
                  <td className="text-[9px] text-slate-400">{entry.ip ?? "—"}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <div className="border-t border-slate-100 px-5 py-3 text-[10px] leading-relaxed text-slate-400">
        Audit records are append-only through the application. Production deployments should add database-level protections and off-site retention.
      </div>
    </Card>
  );
}
