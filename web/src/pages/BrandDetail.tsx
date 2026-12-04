import React, { useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  CheckCircle2,
  Download,
  FileText,
  Globe2,
  Image as ImageIcon,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Plus,
  ShieldAlert,
  ShieldCheck,
  UploadCloud,
  XCircle,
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
  Textarea,
} from "../components/ui";
import { useApiQuery } from "../lib/useApiQuery";
import { useSession } from "../lib/session";
import { useToast } from "../lib/toast";
import { ApiError, api, upload } from "../lib/api";
import { formatBytes, formatDate, formatSafeHref, label } from "../lib/format";

export default function BrandDetail() {
  const { id } = useParams();
  const { can } = useSession();
  const { toast } = useToast();
  const detail = useApiQuery<any>(id ? `/brands/${id}` : null);

  const [editOpen, setEditOpen] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [docOpen, setDocOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [edit, setEdit] = useState<Record<string, string>>({});
  const [auth, setAuth] = useState({
    userId: "",
    authorityType: "copyright_owner",
    registrationReference: "",
    validFrom: "",
    validUntil: "",
    notes: "",
  });
  const [doc, setDoc] = useState({ title: "", docType: "authorization_letter", authorizationId: "", file: null as File | null });

  if (detail.loading && !detail.data) return <LoadingBlock label="Loading brand workspace…" />;
  if (detail.error) return <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{detail.error}</div>;
  const brand = detail.data?.brand;
  if (!brand) return null;
  const members: any[] = detail.data?.members ?? [];
  const authorizations: any[] = detail.data?.authorizations ?? [];
  const documents: any[] = detail.data?.documents ?? [];
  const approvedAuth = authorizations.find((entry) => entry.approval_status === "approved");
  const readiness = [
    { ok: Boolean(brand.legal_entity), label: "Legal entity recorded", hint: "The claimant entity that owns or represents the work." },
    { ok: Boolean(brand.country && brand.contact_address), label: "Country and postal address", hint: "The brand's postal address on record." },
    { ok: Boolean(approvedAuth), label: "Approved claimant authority", hint: "Who may act for the brand, and in what capacity." },
    { ok: Boolean(approvedAuth && approvedAuth.document_count > 0), label: "Supporting authority document", hint: "A registration reference alone is supporting context, not proof of ownership." },
    { ok: Number(brand.asset_count) > 0, label: "Protected assets uploaded", hint: "At least one original work to compare against discoveries." },
  ];

  const openEdit = () => {
    setEdit({
      brandName: brand.brand_name ?? "",
      website: brand.website ?? "",
      legalEntity: brand.legal_entity ?? "",
      country: brand.country ?? "",
      contactEmail: brand.contact_email ?? "",
      contactPhone: brand.contact_phone ?? "",
      contactAddress: brand.contact_address ?? "",
      description: brand.description ?? "",
    });
    setEditOpen(true);
  };

  const saveEdit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      await api(`/brands/${id}`, { method: "PATCH", body: edit });
      toast("Brand profile updated.");
      setEditOpen(false);
      detail.refresh();
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not update the brand.", "error");
    } finally {
      setSaving(false);
    }
  };

  const createAuthorization = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      await api(`/brands/${id}/authorizations`, {
        method: "POST",
        body: {
          userId: auth.userId,
          authorityType: auth.authorityType,
          registrationReference: auth.registrationReference || undefined,
          validFrom: auth.validFrom || undefined,
          validUntil: auth.validUntil || undefined,
          notes: auth.notes || undefined,
        },
      });
      toast("Claimant authority recorded. It stays pending until reviewed.");
      setAuthOpen(false);
      setAuth({ userId: "", authorityType: "copyright_owner", registrationReference: "", validFrom: "", validUntil: "", notes: "" });
      detail.refresh();
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not record the authority.", "error");
    } finally {
      setSaving(false);
    }
  };

  const setAuthorityStatus = async (authorization: any, approvalStatus: "approved" | "rejected" | "expired") => {
    try {
      await api(`/brands/${id}/authorizations/${authorization.id}`, { method: "PATCH", body: { approvalStatus } });
      toast(`Authority ${approvalStatus}.`);
      detail.refresh();
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not update the authority.", "error");
    }
  };

  const uploadDocument = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!doc.file) {
      toast("Choose a document file.", "error");
      return;
    }
    setSaving(true);
    try {
      const form = new FormData();
      form.append("file", doc.file);
      form.append("title", doc.title || doc.file.name);
      form.append("docType", doc.docType);
      if (doc.authorizationId) form.append("authorizationId", doc.authorizationId);
      await upload(`/brands/${id}/documents`, form);
      toast("Document uploaded.");
      setDocOpen(false);
      setDoc({ title: "", docType: "authorization_letter", authorizationId: "", file: null });
      detail.refresh();
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not upload the document.", "error");
    } finally {
      setSaving(false);
    }
  };

  const downloadDocument = async (documentId: string) => {
    try {
      const response = await api<{ url: string }>(`/brands/${id}/documents/${documentId}`);
      window.location.assign(response.url);
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not create the download link.", "error");
    }
  };

  return (
    <div className="space-y-6">
      <Link to="/brands" className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-ink-900">
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> All brands
      </Link>

      <PageHeader
        eyebrow="Brand workspace"
        title={brand.brand_name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <span>{brand.legal_entity || "Legal entity not recorded"}</span>
            {brand.country && <span className="inline-flex items-center gap-1 text-[11px] text-slate-400"><Globe2 className="h-3 w-3" aria-hidden />{brand.country}</span>}
            <StatusBadge value={approvedAuth ? "approved" : "pending"} />
          </span>
        }
        actions={
          <>
            <Link to={`/assets?brandId=${id}`}>
              <Button tone="secondary"><ImageIcon className="h-4 w-4" aria-hidden /> Assets</Button>
            </Link>
            {can("brands.manage") && (
              <Button onClick={openEdit}><Pencil className="h-4 w-4" aria-hidden /> Edit brand</Button>
            )}
          </>
        }
      />

      <div className="grid gap-4 xl:grid-cols-[1.6fr_1fr]">
        <div className="space-y-4">
          <Card>
            <CardHeader title="Brand profile" description="Legal and contact details kept on record for this brand." />
            <div className="grid gap-4 p-5 sm:grid-cols-2">
              <Definition term="Website">{formatSafeHref(brand.website) ? <a href={formatSafeHref(brand.website)} target="_blank" rel="noreferrer" className="font-medium text-brand-700 hover:underline">{brand.website}</a> : "—"}</Definition>
              <Definition term="Legal entity">{brand.legal_entity ?? "—"}</Definition>
              <Definition term="Country">{brand.country ?? "—"}</Definition>
              <Definition term="Contact email">{brand.contact_email ?? "—"}</Definition>
              <Definition term="Contact phone">{brand.contact_phone ?? "—"}</Definition>
              <Definition term="Created">{formatDate(brand.created_at)}</Definition>
              <div className="sm:col-span-2">
                <Definition term="Address">{brand.contact_address ?? "—"}</Definition>
              </div>
              <div className="sm:col-span-2">
                <Definition term="Description">{brand.description ?? "No description recorded."}</Definition>
              </div>
            </div>
          </Card>

          <Card>
            <CardHeader
              title="Claimant authorisations"
              description="Who is allowed to act for this brand, in what capacity, and until when."
              actions={can("authorizations.manage") && <Button size="sm" tone="secondary" onClick={() => setAuthOpen(true)}><Plus className="h-3.5 w-3.5" aria-hidden /> Add authority</Button>}
            />
            {authorizations.length === 0 ? (
              <div className="p-5">
                <EmptyState
                  icon={<ShieldAlert className="h-6 w-6" aria-hidden />}
                  title="No authority recorded"
                  description="Record who may act for this brand, in what capacity, with a supporting document."
                  action={can("authorizations.manage") ? <Button size="sm" onClick={() => setAuthOpen(true)}>Record authority</Button> : undefined}
                />
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {authorizations.map((authorization) => (
                  <div key={authorization.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-xs font-semibold text-ink-900">{authorization.claimant_name ?? "Unnamed claimant"}</p>
                        <StatusBadge value={authorization.approval_status} />
                        <Badge tone="slate">{label(authorization.authority_type)}</Badge>
                      </div>
                      <p className="mt-1 text-[11px] text-slate-500">{authorization.claimant_email}</p>
                      <p className="mt-1 text-[10px] text-slate-400">
                        {authorization.registration_reference ? `Reference: ${authorization.registration_reference} · ` : ""}
                        {authorization.valid_until ? `Valid until ${formatDate(authorization.valid_until)} · ` : ""}
                        {authorization.document_count} document{authorization.document_count === 1 ? "" : "s"}
                      </p>
                      {authorization.notes && <p className="mt-1 max-w-xl text-[10px] leading-relaxed text-slate-500">{authorization.notes}</p>}
                    </div>
                    {can("authorizations.manage") && (
                      <div className="flex flex-wrap gap-1.5">
                        {authorization.approval_status !== "approved" && (
                          <Button size="sm" tone="secondary" onClick={() => setAuthorityStatus(authorization, "approved")}>
                            <CheckCircle2 className="h-3.5 w-3.5 text-brand-700" aria-hidden /> Approve
                          </Button>
                        )}
                        {authorization.approval_status !== "rejected" && (
                          <Button size="sm" tone="ghost" onClick={() => setAuthorityStatus(authorization, "rejected")}>
                            <XCircle className="h-3.5 w-3.5" aria-hidden /> Reject
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
            <div className="border-t border-slate-100 px-5 py-3 text-[10px] leading-relaxed text-slate-400">
              Approving an authority record is an internal governance step. It does not make the claimant the legal owner and does not replace counsel's review.
            </div>
          </Card>

          <Card>
            <CardHeader
              title="Rights documents"
              description="Private evidence supporting ownership or authorisation. Documents are never public."
              actions={can("authorizations.manage") && <Button size="sm" tone="secondary" onClick={() => setDocOpen(true)}><UploadCloud className="h-3.5 w-3.5" aria-hidden /> Upload</Button>}
            />
            {documents.length === 0 ? (
              <p className="px-5 py-8 text-center text-xs text-slate-400">No documents uploaded. Attach an assignment, registration or authorisation letter.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {documents.map((document) => (
                  <div key={document.id} className="flex items-center gap-3 px-5 py-3">
                    <span className="rounded-lg bg-sand-100 p-2 text-slate-500"><FileText className="h-4 w-4" aria-hidden /></span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold text-ink-900">{document.title}</p>
                      <p className="mt-0.5 text-[10px] text-slate-400">{label(document.doc_type)} · {formatBytes(document.size_bytes)} · {formatDate(document.created_at)}</p>
                    </div>
                    {can("authorizations.manage") ? (
                      <Button size="sm" tone="ghost" onClick={() => downloadDocument(document.id)}>
                        <Download className="h-3.5 w-3.5" aria-hidden /> Download
                      </Button>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>

        <div className="space-y-4">
          <Card className="p-5">
            <h3 className="flex items-center gap-2 text-xs font-semibold text-ink-900"><ShieldCheck className="h-4 w-4 text-brand-700" aria-hidden /> Claimant readiness</h3>
            <ul className="mt-3 space-y-2.5">
              {readiness.map((item) => (
                <li key={item.label} className="flex items-start gap-2.5">
                  {item.ok ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-600" aria-hidden /> : <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-300" aria-hidden />}
                  <div>
                    <p className={`text-[11px] font-medium ${item.ok ? "text-slate-700" : "text-slate-500"}`}>{item.label}</p>
                    <p className="mt-0.5 text-[10px] leading-relaxed text-slate-400">{item.hint}</p>
                  </div>
                </li>
              ))}
            </ul>
            {!approvedAuth && (
              <InfoNote tone="amber" title="No approved authority yet" icon={<ShieldAlert className="h-3.5 w-3.5" aria-hidden />}>
                Add an authority record with a supporting document or registration reference to show who may act for this brand.
              </InfoNote>
            )}
          </Card>

          <Card className="p-5">
            <h3 className="text-xs font-semibold text-ink-900">Workspace totals</h3>
            <dl className="mt-3 grid grid-cols-2 gap-3">
              {[
                ["Assets", brand.asset_count],
                ["Takedown requests", brand.takedown_count],
                ["Approved authorities", brand.approved_authorizations],
              ].map(([term, value]) => (
                <div key={String(term)} className="rounded-lg bg-slate-50 p-3">
                  <dt className="text-[9px] font-semibold uppercase tracking-wide text-slate-400">{term}</dt>
                  <dd className="mt-0.5 text-lg font-semibold tabular-nums text-ink-900">{String(value)}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-3 space-y-2 text-[11px]">
              <Link to={`/assets?brandId=${id}`} className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 font-medium text-slate-700 hover:border-brand-300">
                View protected assets <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
              <Link to={`/scans?brandId=${id}`} className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 font-medium text-slate-700 hover:border-brand-300">
                Scan this brand <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
            </div>
          </Card>

          <Card className="p-5">
            <h3 className="text-xs font-semibold text-ink-900">Contact snapshot</h3>
            <ul className="mt-3 space-y-2 text-[11px] text-slate-600">
              <li className="flex items-center gap-2"><Mail className="h-3.5 w-3.5 text-slate-400" aria-hidden /> {brand.contact_email ?? "Not recorded"}</li>
              <li className="flex items-center gap-2"><Phone className="h-3.5 w-3.5 text-slate-400" aria-hidden /> {brand.contact_phone ?? "Not recorded"}</li>
              <li className="flex items-start gap-2"><MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden /> {brand.contact_address ?? "Not recorded"}</li>
            </ul>
          </Card>
        </div>
      </div>

      <Modal open={editOpen} onClose={() => setEditOpen(false)} title="Edit brand profile" footer={<><Button tone="secondary" onClick={() => setEditOpen(false)}>Cancel</Button><Button type="submit" form="edit-brand" loading={saving}>Save changes</Button></>}>
        <form id="edit-brand" onSubmit={saveEdit} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Brand name" htmlFor="edit-brand-name"><Input id="edit-brand-name" value={edit.brandName ?? ""} onChange={(event) => setEdit({ ...edit, brandName: event.target.value })} /></Field>
            <Field label="Legal entity" htmlFor="edit-legal"><Input id="edit-legal" value={edit.legalEntity ?? ""} onChange={(event) => setEdit({ ...edit, legalEntity: event.target.value })} /></Field>
            <Field label="Website" htmlFor="edit-website"><Input id="edit-website" value={edit.website ?? ""} onChange={(event) => setEdit({ ...edit, website: event.target.value })} /></Field>
            <Field label="Country" htmlFor="edit-country"><Input id="edit-country" value={edit.country ?? ""} onChange={(event) => setEdit({ ...edit, country: event.target.value })} /></Field>
            <Field label="Contact email" htmlFor="edit-email"><Input id="edit-email" type="email" value={edit.contactEmail ?? ""} onChange={(event) => setEdit({ ...edit, contactEmail: event.target.value })} /></Field>
            <Field label="Contact phone" htmlFor="edit-phone"><Input id="edit-phone" value={edit.contactPhone ?? ""} onChange={(event) => setEdit({ ...edit, contactPhone: event.target.value })} /></Field>
          </div>
          <Field label="Contact address" htmlFor="edit-address"><Textarea id="edit-address" value={edit.contactAddress ?? ""} onChange={(event) => setEdit({ ...edit, contactAddress: event.target.value })} /></Field>
          <Field label="Description" htmlFor="edit-description"><Textarea id="edit-description" value={edit.description ?? ""} onChange={(event) => setEdit({ ...edit, description: event.target.value })} /></Field>
        </form>
      </Modal>

      <Modal open={authOpen} onClose={() => setAuthOpen(false)} title="Record claimant authority" description="The person must be an active member of this organization. Approval remains subject to your internal policy." footer={<><Button tone="secondary" onClick={() => setAuthOpen(false)}>Cancel</Button><Button type="submit" form="auth-form" loading={saving}>Record authority</Button></>}>
        <form id="auth-form" onSubmit={createAuthorization} className="space-y-4">
          <Field label="Claimant" htmlFor="claimant">
            <select id="claimant" required className="field" value={auth.userId} onChange={(event) => setAuth({ ...auth, userId: event.target.value })}>
              <option value="">Select a team member…</option>
              {members.map((member) => (
                <option key={member.user_id} value={member.user_id}>{member.display_name} · {member.email} ({label(member.role)})</option>
              ))}
            </select>
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Capacity" htmlFor="authorityType">
              <select id="authorityType" className="field" value={auth.authorityType} onChange={(event) => setAuth({ ...auth, authorityType: event.target.value })}>
                <option value="copyright_owner">Copyright owner</option>
                <option value="authorized_agent">Authorised agent</option>
                <option value="trademark_owner">Trademark owner</option>
                <option value="other">Other</option>
              </select>
            </Field>
            <Field label="Registration / assignment reference" htmlFor="auth-ref"><Input id="auth-ref" value={auth.registrationReference} onChange={(event) => setAuth({ ...auth, registrationReference: event.target.value })} placeholder="Optional supporting reference" /></Field>
            <Field label="Valid from" htmlFor="auth-from"><Input id="auth-from" type="date" value={auth.validFrom} onChange={(event) => setAuth({ ...auth, validFrom: event.target.value })} /></Field>
            <Field label="Valid until" htmlFor="auth-until"><Input id="auth-until" type="date" value={auth.validUntil} onChange={(event) => setAuth({ ...auth, validUntil: event.target.value })} /></Field>
          </div>
          <Field label="Notes" htmlFor="auth-notes"><Textarea id="auth-notes" value={auth.notes} onChange={(event) => setAuth({ ...auth, notes: event.target.value })} placeholder="What evidence supports this authority?" /></Field>
          <InfoNote tone="slate">
            Record only what you can support. BrandShield does not determine ownership or validity, and a purchase or brand name alone does not prove copyright.
          </InfoNote>
        </form>
      </Modal>

      <Modal open={docOpen} onClose={() => setDocOpen(false)} title="Upload a rights document" footer={<><Button tone="secondary" onClick={() => setDocOpen(false)}>Cancel</Button><Button type="submit" form="doc-form" loading={saving}>Upload document</Button></>}>
        <form id="doc-form" onSubmit={uploadDocument} className="space-y-4">
          <Field label="File" htmlFor="doc-file" hint="PDF, JPG, PNG or WebP · max 10 MB.">
            <input id="doc-file" type="file" required accept="application/pdf,image/jpeg,image/png,image/webp" className="field py-2 text-xs" onChange={(event) => setDoc({ ...doc, file: event.target.files?.[0] ?? null })} />
          </Field>
          <Field label="Title" htmlFor="doc-title"><Input id="doc-title" value={doc.title} onChange={(event) => setDoc({ ...doc, title: event.target.value })} placeholder="Photographer assignment — 2025" /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Document type" htmlFor="doc-type">
              <select id="doc-type" className="field" value={doc.docType} onChange={(event) => setDoc({ ...doc, docType: event.target.value })}>
                <option value="authorization_letter">Authorisation letter</option>
                <option value="registration">Registration</option>
                <option value="ownership">Ownership / assignment</option>
                <option value="other">Other</option>
              </select>
            </Field>
            <Field label="Link to authority" htmlFor="doc-auth">
              <select id="doc-auth" className="field" value={doc.authorizationId} onChange={(event) => setDoc({ ...doc, authorizationId: event.target.value })}>
                <option value="">Brand-level document</option>
                {authorizations.map((entry) => (
                  <option key={entry.id} value={entry.id}>{entry.claimant_name ?? entry.id} · {label(entry.authority_type)}</option>
                ))}
              </select>
            </Field>
          </div>
          <InfoNote tone="slate">Documents are stored privately and served through short-lived signed links. Do not upload material you are not authorised to process.</InfoNote>
        </form>
      </Modal>
    </div>
  );
}
