import React, { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, BadgeCheck, Building2, Globe2, Images, Plus, Tag, TriangleAlert } from "lucide-react";
import { Button, Card, EmptyState, Field, Input, LoadingBlock, Modal, PageHeader, SearchInput, StatusBadge, Textarea } from "../components/ui";
import { useApiQuery } from "../lib/useApiQuery";
import { useSession } from "../lib/session";
import { useToast } from "../lib/toast";
import { ApiError, api } from "../lib/api";
import { formatDate, timeAgo } from "../lib/format";

const initialForm = {
  brandName: "",
  legalEntity: "",
  website: "",
  country: "",
  contactEmail: "",
  contactPhone: "",
  contactAddress: "",
  description: "",
};

export default function Brands() {
  const { can } = useSession();
  const { toast } = useToast();
  const brands = useApiQuery<any>("/brands");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(initialForm);
  const [saving, setSaving] = useState(false);

  const filtered = (brands.data?.brands ?? []).filter((brand: any) =>
    `${brand.brand_name} ${brand.legal_entity ?? ""} ${brand.country ?? ""}`.toLowerCase().includes(search.toLowerCase()),
  );

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      const response = await api<{ brand: { id: string } }>("/brands", {
        method: "POST",
        body: {
          brandName: form.brandName,
          legalEntity: form.legalEntity || undefined,
          website: form.website || undefined,
          country: form.country || undefined,
          contactEmail: form.contactEmail || undefined,
          contactPhone: form.contactPhone || undefined,
          contactAddress: form.contactAddress || undefined,
          description: form.description || undefined,
        },
      });
      toast("Brand created. Add the claimant authority next.");
      setOpen(false);
      setForm(initialForm);
      brands.refresh();
      window.location.assign(`/brands/${response.brand.id}`);
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not create the brand.", "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Brand workspace"
        title="Brands and rights holders"
        description="Each brand keeps its own protected assets, claimant authority records and takedown requests. A brand name alone does not prove copyright ownership."
        actions={
          can("brands.manage") && (
            <Button onClick={() => setOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden /> Add brand
            </Button>
          )
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <SearchInput value={search} onChange={setSearch} placeholder="Search brands…" className="w-full sm:w-72" />
        <p className="text-[11px] text-slate-400">{(brands.data?.brands ?? []).length} brand{(brands.data?.brands ?? []).length === 1 ? "" : "s"} in this workspace</p>
      </div>

      {brands.loading && !brands.data ? (
        <LoadingBlock label="Loading brands…" />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Tag className="h-6 w-6" aria-hidden />}
          title={search ? "No brands match that search" : "No brands yet"}
          description="Create a brand workspace, then add its legal entity, claimant authority and protected assets."
          action={can("brands.manage") && !search ? <Button size="sm" onClick={() => setOpen(true)}>Add your first brand</Button> : undefined}
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((brand: any) => (
            <Link key={brand.id} to={`/brands/${brand.id}`}>
              <Card className="h-full p-5 card-hover">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-base font-semibold text-ink-900">{brand.brand_name}</p>
                    <p className="mt-0.5 truncate text-[11px] text-slate-500">{brand.legal_entity || "Legal entity not recorded"}</p>
                  </div>
                  <span className="rounded-lg bg-sand-100 p-2 text-slate-600"><Tag className="h-4 w-4" aria-hidden /></span>
                </div>
                <div className="mt-4 flex flex-wrap gap-1.5">
                  <StatusBadge value={brand.approved_authorizations > 0 ? "approved" : "pending"} />
                  {brand.country && <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-600"><Globe2 className="h-3 w-3" aria-hidden />{brand.country}</span>}
                </div>
                <dl className="mt-4 grid grid-cols-3 gap-2 rounded-lg bg-slate-50/80 px-3 py-2.5 text-center">
                  <div>
                    <dt className="text-[9px] uppercase tracking-wide text-slate-400">Assets</dt>
                    <dd className="text-sm font-semibold tabular-nums text-ink-900">{brand.asset_count}</dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-[9px] uppercase tracking-wide text-slate-400">Takedown requests</dt>
                    <dd className="text-sm font-semibold tabular-nums text-ink-900">{brand.takedown_count}</dd>
                  </div>
                </dl>
                <div className="mt-3 flex items-center justify-between text-[10px] text-slate-400">
                  <span>{brand.last_scan_at ? `Last scan ${timeAgo(brand.last_scan_at)}` : "No scans yet"}</span>
                  <span className="inline-flex items-center gap-1 font-semibold text-brand-700">Open <ArrowRight className="h-3 w-3" aria-hidden /></span>
                </div>
                {brand.approved_authorizations === 0 && (
                  <p className="mt-3 flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-[10px] text-amber-800">
                    <TriangleAlert className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
                    No approved claimant authority recorded yet.
                  </p>
                )}
              </Card>
            </Link>
          ))}
        </div>
      )}

      <Card className="p-5">
        <div className="flex items-start gap-3">
          <span className="rounded-lg bg-brand-50 p-2 text-brand-700"><BadgeCheck className="h-4 w-4" aria-hidden /></span>
          <div>
            <h3 className="text-xs font-semibold text-ink-900">Claimant readiness checklist</h3>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
              Keep the brand's legal entity, country, contact address and an approved authority record with a supporting document or
              registration reference up to date, so you can show who may act for the brand.
            </p>
          </div>
        </div>
      </Card>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Add a brand"
        description="You can complete the claimant details and rights evidence after creating the brand."
        footer={
          <>
            <Button tone="secondary" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" form="brand-form" loading={saving}>Create brand</Button>
          </>
        }
      >
        <form id="brand-form" onSubmit={create} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Brand name" htmlFor="brandName">
              <Input id="brandName" required value={form.brandName} onChange={(event) => setForm({ ...form, brandName: event.target.value })} placeholder="Aster & Row" />
            </Field>
            <Field label="Legal entity" htmlFor="legalEntity">
              <Input id="legalEntity" value={form.legalEntity} onChange={(event) => setForm({ ...form, legalEntity: event.target.value })} placeholder="Aster & Row Apparel Ltd" />
            </Field>
            <Field label="Website" htmlFor="website">
              <Input id="website" type="url" value={form.website} onChange={(event) => setForm({ ...form, website: event.target.value })} placeholder="https://brand.example" />
            </Field>
            <Field label="Country" htmlFor="country">
              <Input id="country" value={form.country} onChange={(event) => setForm({ ...form, country: event.target.value })} placeholder="United Kingdom" />
            </Field>
            <Field label="Contact email" htmlFor="contactEmail">
              <Input id="contactEmail" type="email" value={form.contactEmail} onChange={(event) => setForm({ ...form, contactEmail: event.target.value })} />
            </Field>
            <Field label="Contact phone" htmlFor="contactPhone">
              <Input id="contactPhone" value={form.contactPhone} onChange={(event) => setForm({ ...form, contactPhone: event.target.value })} />
            </Field>
          </div>
          <Field label="Contact address" htmlFor="contactAddress" hint="Recorded on the brand profile.">
            <Textarea id="contactAddress" value={form.contactAddress} onChange={(event) => setForm({ ...form, contactAddress: event.target.value })} className="min-h-16" />
          </Field>
          <Field label="Description" htmlFor="description" hint="Used to prefill the original-work description in a request.">
            <Textarea id="description" value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} />
          </Field>
        </form>
      </Modal>
    </div>
  );
}
