import React, { useMemo, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  FileUp,
  Image as ImageIcon,
  Loader2,
  MailCheck,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { Badge, Button, Field, InfoNote, Input, Select, Textarea } from "../components/ui";
import { useSession } from "../lib/session";
import { useToast } from "../lib/toast";
import { ApiError, api, upload } from "../lib/api";

const PLANS = [
  { id: "starter", name: "Starter", price: "$199", detail: "1 brand · 25 assets · 2 seats" },
  { id: "growth", name: "Growth", price: "$499", detail: "3 brands · 250 assets · 5 seats" },
  { id: "professional", name: "Professional", price: "$1,299", detail: "10 brands · 2,000 assets · 15 seats" },
];

export default function Onboarding() {
  const { user, memberships, tenantId, refresh, selectTenant, refreshCurrent, loading } = useSession();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [step, setStep] = useState(1);
  const [busy, setBusy] = useState(false);
  const [orgName, setOrgName] = useState("");
  const [planId, setPlanId] = useState("growth");
  const [brand, setBrand] = useState({
    brandName: "",
    legalEntity: "",
    website: "",
    country: "United Kingdom",
    contactEmail: user?.email ?? "",
    contactPhone: "",
    contactAddress: "",
    description: "",
  });
  const [authority, setAuthority] = useState({
    authorityType: "copyright_owner",
    registrationReference: "",
    validUntil: "",
  });
  const [documentFile, setDocumentFile] = useState<File | null>(null);
  const [assetFile, setAssetFile] = useState<File | null>(null);
  const [assetTitle, setAssetTitle] = useState("");
  const [brandId, setBrandId] = useState<string | null>(null);
  const [authorizationId, setAuthorizationId] = useState<string | null>(null);
  const [newTenantId, setNewTenantId] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verificationNotice, setVerificationNotice] = useState<string | null>(null);

  const stepCount = 3;
  const progress = useMemo(() => Math.round(((step - 1) / stepCount) * 100), [step]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-brand-600" aria-hidden />
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;

  const verifyEmailInDemo = async () => {
    setVerifying(true);
    setVerificationNotice(null);
    try {
      const response = await api<{ devVerifyUrl?: string }>("/auth/resend-verification", {
        method: "POST",
        tenantId: null,
      });
      if (!response.devVerifyUrl) {
        setVerificationNotice(
          "A verification message was queued, but this deployment has no live email adapter. Ask an administrator to deliver the link, then sign in again.",
        );
        return;
      }
      const token = new URL(response.devVerifyUrl, window.location.origin).searchParams.get("token");
      if (!token) throw new Error("The verification link did not contain a token.");
      await api("/auth/verify-email", { method: "POST", body: { token }, tenantId: null });
      await refresh();
      toast("Email verified. You can create your organization now.");
    } catch (error) {
      setVerificationNotice(
        error instanceof ApiError ? error.message : "Could not verify the email. Try again or use the verification page.",
      );
    } finally {
      setVerifying(false);
    }
  };

  const createOrganization = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const response = await api<{ tenant: { id: string } }>("/tenants", {
        method: "POST",
        body: { name: orgName, planId },
        tenantId: null,
      });
      setNewTenantId(response.tenant.id);
      await refresh();
      selectTenant(response.tenant.id);
      setStep(2);
      toast("Organization created. Add the brand and authority details.");
    } catch (caught) {
      toast(caught instanceof ApiError ? caught.message : "Could not create the organization.", "error");
    } finally {
      setBusy(false);
    }
  };

  const createBrand = async (event: React.FormEvent) => {
    event.preventDefault();
    const activeTenant = newTenantId ?? tenantId;
    if (!activeTenant) {
      toast("Create the organization first.", "error");
      return;
    }
    setBusy(true);
    try {
      const response = await api<{ brand: { id: string } }>("/brands", {
        method: "POST",
        body: {
          brandName: brand.brandName,
          legalEntity: brand.legalEntity || undefined,
          website: brand.website || undefined,
          country: brand.country || undefined,
          contactEmail: brand.contactEmail || undefined,
          contactPhone: brand.contactPhone || undefined,
          contactAddress: brand.contactAddress || undefined,
          description: brand.description || undefined,
        },
        tenantId: activeTenant,
      });
      setBrandId(response.brand.id);
      const authResponse = await api<{ authorization: { id: string } }>(`/brands/${response.brand.id}/authorizations`, {
        method: "POST",
        body: {
          userId: user.id,
          authorityType: authority.authorityType,
          registrationReference: authority.registrationReference || undefined,
          validUntil: authority.validUntil || undefined,
        },
        tenantId: activeTenant,
      });
      setAuthorizationId(authResponse.authorization.id);
      if (documentFile) {
        const form = new FormData();
        form.append("file", documentFile);
        form.append("title", "Claimant authorisation document");
        form.append("docType", "authorization_letter");
        form.append("authorizationId", authResponse.authorization.id);
        await upload(`/brands/${response.brand.id}/documents`, form);
      }
      if (authority.registrationReference || documentFile) {
        await api(`/brands/${response.brand.id}/authorizations/${authResponse.authorization.id}`, {
          method: "PATCH",
          body: { approvalStatus: "approved" },
          tenantId: activeTenant,
        });
        toast("Brand and claimant authority created.");
      } else {
        toast("Brand created. The claimant authority is pending — add a document or reference in Brand settings.", "info");
      }
      setStep(3);
    } catch (caught) {
      toast(caught instanceof ApiError ? caught.message : "Could not save the brand profile.", "error");
    } finally {
      setBusy(false);
    }
  };

  const uploadFirstAsset = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!assetFile || !brandId) {
      setStep(3);
      navigate("/dashboard");
      return;
    }
    const activeTenant = newTenantId ?? tenantId;
    setBusy(true);
    try {
      const form = new FormData();
      form.append("file", assetFile);
      form.append("brandId", brandId);
      form.append("title", assetTitle || assetFile.name.replace(/\.[^.]+$/, ""));
      form.append("assetType", "product_photo");
      await upload("/assets", form);
      toast("First asset uploaded and fingerprinted.");
      await refreshCurrent();
      navigate("/dashboard");
    } catch (caught) {
      toast(caught instanceof ApiError ? caught.message : "Could not upload the asset.", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-sand-50 app-bg">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between px-5">
          <Link to="/" className="flex items-center gap-2 text-sm font-bold text-ink-900">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-ink-900">
              <ShieldCheck className="h-4 w-4 text-brand-300" aria-hidden />
            </span>
            BrandShield
          </Link>
          {memberships.length > 0 && (
            <Link to="/dashboard" className="text-xs font-semibold text-slate-500 hover:text-ink-900">Skip to workspace</Link>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-5 py-10">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-brand-700">Onboarding</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight">Set up your brand protection workspace.</h1>
            <p className="mt-1.5 text-sm text-slate-500">
              Three short steps. You can complete the rights evidence and scans after this.
            </p>
          </div>
          <Badge tone="green">Live discovery available</Badge>
        </div>

        <div className="mt-7">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
            <span>Step {step} of {stepCount}</span>
            <span>{progress}% complete</span>
          </div>
          <div className="mt-2 h-1.5 rounded-full bg-slate-200">
            <div className="h-full rounded-full bg-brand-500 transition-all" style={{ width: `${Math.max(8, progress)}%` }} />
          </div>
          <ol className="mt-4 grid grid-cols-3 gap-2 text-[11px]">
            {["Organization", "Brand & claimant", "First asset"].map((item, index) => {
              const number = index + 1;
              const complete = step > number;
              const active = step === number;
              return (
                <li key={item} className={`flex items-center gap-2 rounded-lg border px-3 py-2 ${active ? "border-brand-300 bg-brand-50/60 text-brand-900" : "border-slate-200 bg-white text-slate-500"}`}>
                  <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold ${complete ? "bg-brand-600 text-white" : active ? "bg-brand-100 text-brand-800" : "bg-slate-100 text-slate-500"}`}>
                    {complete ? <Check className="h-3 w-3" aria-hidden /> : number}
                  </span>
                  {item}
                </li>
              );
            })}
          </ol>
        </div>

        <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-card">
          {!user.emailVerifiedAt ? (
            <div className="mx-auto max-w-lg py-4 text-center">
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-amber-700 ring-1 ring-amber-200">
                <MailCheck className="h-5 w-5" aria-hidden />
              </span>
              <h2 className="mt-4 text-base font-semibold text-ink-900">Verify your email before creating an organization</h2>
              <p className="mt-2 text-xs leading-relaxed text-slate-500">
                The server only allows verified accounts to create a tenant, so recovery links, invitations and notices reach the
                right person. Your account <strong className="text-slate-700">{user.email}</strong> is not verified yet.
              </p>
              <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-left text-[11px] leading-relaxed text-amber-900">
                <strong>This demo does not send real email.</strong> Verification messages are stored in the local outbox. Use the button below
                to apply the queued demo link instantly. In a production deployment you would check your inbox instead.
              </div>
              {verificationNotice && (
                <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-left text-[11px] text-red-800">
                  {verificationNotice}
                </p>
              )}
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                <Button onClick={verifyEmailInDemo} loading={verifying}>
                  <MailCheck className="h-4 w-4" aria-hidden /> Verify my email now (demo)
                </Button>
                <Link to={`/verify-email?email=${encodeURIComponent(user.email)}`}>
                  <Button tone="secondary">Open verification page</Button>
                </Link>
              </div>
              <p className="mt-4 text-[10px] text-slate-400">
                Already clicked the link? <Link to="/login" className="font-semibold text-brand-700 hover:underline">Sign in again</Link> to refresh
                your session.
              </p>
            </div>
          ) : (
            <>
          {step === 1 && (
            <form onSubmit={createOrganization} className="space-y-5">
              <div>
                <h2 className="text-base font-semibold">Organization</h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-500">
                  This tenant isolates all your brands, assets, evidence and takedown requests from every other customer.
                </p>
              </div>
              <Field label="Organization name" htmlFor="orgName">
                <Input id="orgName" required minLength={2} value={orgName} onChange={(event) => setOrgName(event.target.value)} placeholder="Aster & Row" />
              </Field>
              <fieldset>
                <legend className="label">Plan</legend>
                <div className="grid gap-2 sm:grid-cols-3">
                  {PLANS.map((plan) => (
                    <button
                      key={plan.id}
                      type="button"
                      onClick={() => setPlanId(plan.id)}
                      className={`rounded-xl border p-3 text-left transition ${planId === plan.id ? "border-brand-400 bg-brand-50/60 ring-1 ring-brand-300" : "border-slate-200 bg-white hover:border-slate-300"}`}
                    >
                      <div className="flex items-center justify-between">
                        <p className="text-xs font-semibold text-ink-900">{plan.name}</p>
                        <span className="text-[10px] font-semibold text-slate-500">{plan.price}/mo</span>
                      </div>
                      <p className="mt-1 text-[10px] leading-relaxed text-slate-500">{plan.detail}</p>
                    </button>
                  ))}
                </div>
              </fieldset>
              <InfoNote tone="slate" icon={<Sparkles className="h-3.5 w-3.5" aria-hidden />} title="Sandbox billing">
                The 14-day trial and all plan changes are sandbox operations in this build. No payment details are requested and no charge is made.
              </InfoNote>
              <div className="flex justify-end">
                <Button type="submit" loading={busy} disabled={!orgName.trim()}>
                  Create organization <ArrowRight className="h-4 w-4" aria-hidden />
                </Button>
              </div>
            </form>
          )}

          {step === 2 && (
            <form onSubmit={createBrand} className="space-y-5">
              <div>
                <h2 className="text-base font-semibold">Brand and claimant</h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-500">
                  These details are kept on record for the brand. Do not assume a brand name alone proves copyright ownership.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Brand name" htmlFor="brandName">
                  <Input id="brandName" required value={brand.brandName} onChange={(event) => setBrand({ ...brand, brandName: event.target.value })} placeholder="Aster & Row" />
                </Field>
                <Field label="Legal entity" htmlFor="legalEntity">
                  <Input id="legalEntity" value={brand.legalEntity} onChange={(event) => setBrand({ ...brand, legalEntity: event.target.value })} placeholder="Aster & Row Apparel Ltd" />
                </Field>
                <Field label="Website" htmlFor="website">
                  <Input id="website" type="url" value={brand.website} onChange={(event) => setBrand({ ...brand, website: event.target.value })} placeholder="https://brand.example" />
                </Field>
                <Field label="Country" htmlFor="country">
                  <Input id="country" value={brand.country} onChange={(event) => setBrand({ ...brand, country: event.target.value })} />
                </Field>
                <Field label="Contact email" htmlFor="contactEmail">
                  <Input id="contactEmail" type="email" value={brand.contactEmail} onChange={(event) => setBrand({ ...brand, contactEmail: event.target.value })} />
                </Field>
                <Field label="Contact phone" htmlFor="contactPhone">
                  <Input id="contactPhone" value={brand.contactPhone} onChange={(event) => setBrand({ ...brand, contactPhone: event.target.value })} />
                </Field>
              </div>
              <Field label="Contact address" htmlFor="contactAddress" hint="Kept on the brand profile. A full postal address is recommended.">
                <Textarea id="contactAddress" value={brand.contactAddress} onChange={(event) => setBrand({ ...brand, contactAddress: event.target.value })} className="min-h-16" />
              </Field>
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
                <h3 className="text-xs font-semibold text-ink-900">Claimant authority</h3>
                <p className="mt-1 text-[10px] leading-relaxed text-slate-500">
                  Record why you may act for this brand: as the copyright owner or an authorised representative.
                </p>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <Field label="Capacity" htmlFor="authorityType">
                    <Select id="authorityType" value={authority.authorityType} onChange={(event) => setAuthority({ ...authority, authorityType: event.target.value })}>
                      <option value="copyright_owner">Copyright owner</option>
                      <option value="authorized_agent">Authorised agent</option>
                      <option value="trademark_owner">Trademark owner</option>
                      <option value="other">Other</option>
                    </Select>
                  </Field>
                  <Field label="Registration / assignment reference" htmlFor="registrationReference" hint="Optional but recommended.">
                    <Input id="registrationReference" value={authority.registrationReference} onChange={(event) => setAuthority({ ...authority, registrationReference: event.target.value })} placeholder="UK-CR-2026-091" />
                  </Field>
                  <Field label="Valid until" htmlFor="validUntil">
                    <Input id="validUntil" type="date" value={authority.validUntil} onChange={(event) => setAuthority({ ...authority, validUntil: event.target.value })} />
                  </Field>
                  <Field label="Supporting document" htmlFor="docFile" hint="PDF or image, max 10 MB.">
                    <input id="docFile" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="field py-2 text-xs" onChange={(event) => setDocumentFile(event.target.files?.[0] ?? null)} />
                  </Field>
                </div>
                <p className="mt-2 text-[10px] text-amber-700">
                  Without a reference or document the authority stays pending until it is reviewed.
                </p>
              </div>
              <div className="flex flex-wrap justify-between gap-2">
                <Button type="button" tone="ghost" onClick={() => setStep(1)}>
                  <ArrowLeft className="h-4 w-4" aria-hidden /> Back
                </Button>
                <Button type="submit" loading={busy} disabled={!brand.brandName.trim()}>
                  Save brand and continue <ArrowRight className="h-4 w-4" aria-hidden />
                </Button>
              </div>
            </form>
          )}

          {step === 3 && (
            <form onSubmit={uploadFirstAsset} className="space-y-5">
              <div>
                <h2 className="text-base font-semibold">Upload your first protected asset</h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-500">
                  Upload an original product photo, print or logo. BrandShield validates it, stores it privately and creates perceptual hashes.
                </p>
              </div>
              <div className="grid gap-4 sm:grid-cols-[1fr_1.2fr]">
                <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/60 px-4 py-10 text-center transition hover:border-brand-400 hover:bg-brand-50/40">
                  {assetFile ? (
                    <>
                      <ImageIcon className="h-8 w-8 text-brand-600" aria-hidden />
                      <span className="mt-2 line-clamp-2 max-w-full text-xs font-semibold text-ink-900">{assetFile.name}</span>
                      <span className="mt-1 text-[10px] text-slate-500">Click to replace</span>
                    </>
                  ) : (
                    <>
                      <FileUp className="h-8 w-8 text-slate-400" aria-hidden />
                      <span className="mt-2 text-xs font-semibold text-ink-900">Choose a JPG, PNG or WebP</span>
                      <span className="mt-1 text-[10px] text-slate-500">Up to 15 MB · at least 64 × 64 px</span>
                    </>
                  )}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    onChange={(event) => {
                      const file = event.target.files?.[0] ?? null;
                      setAssetFile(file);
                      if (file && !assetTitle) setAssetTitle(file.name.replace(/\.[^.]+$/, ""));
                    }}
                  />
                </label>
                <div className="space-y-3">
                  <Field label="Asset title" htmlFor="assetTitle">
                    <Input id="assetTitle" value={assetTitle} onChange={(event) => setAssetTitle(event.target.value)} placeholder="Linen Overshirt — Sage" />
                  </Field>
                  <Field label="Rights notes" htmlFor="rightsNotes">
                    <Textarea id="rightsNotes" className="min-h-20" placeholder="Photographed in-house. Photographer assignment and model release held." disabled />
                  </Field>
                  <InfoNote tone="teal" icon={<ShieldCheck className="h-3.5 w-3.5" aria-hidden />} title="Private by default">
                    Assets are stored outside the web root and served only through membership-checked routes or short-lived signed links.
                  </InfoNote>
                </div>
              </div>
              <div className="flex flex-wrap justify-between gap-2">
                <Button type="button" tone="ghost" onClick={() => setStep(2)}>
                  <ArrowLeft className="h-4 w-4" aria-hidden /> Back
                </Button>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" tone="secondary" onClick={() => {
                    refreshCurrent().catch(() => null);
                    navigate("/dashboard");
                  }}>
                    Skip for now
                  </Button>
                  <Button type="submit" loading={busy} disabled={!assetFile}>
                    Finish onboarding <ArrowRight className="h-4 w-4" aria-hidden />
                  </Button>
                </div>
              </div>
              {authorizationId && (
                <p className="text-[10px] text-slate-400">
                  Claimant authorisation {authorizationId} recorded. You can review it in Brand settings.
                </p>
              )}
            </form>
          )}
            </>
          )}
        </div>

        <div className="mt-6 grid gap-3 sm:grid-cols-3">
          {[
            ["Human review", "Borderline matches become takedown requests only after review."],
            ["Evidence integrity", "Captures and exports carry SHA-256 hashes."],
            ["Email and form", "Requests are emailed to the owner and submitted to the takedown Google Form."],
          ].map(([title, text]) => (
            <div key={title} className="rounded-xl border border-slate-200 bg-white/70 p-3.5">
              <p className="text-[11px] font-semibold text-ink-900">{title}</p>
              <p className="mt-1 text-[10px] leading-relaxed text-slate-500">{text}</p>
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
