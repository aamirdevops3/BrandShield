import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  Check,
  FileCheck2,
  Fingerprint,
  Gavel,
  Image as ImageIcon,
  Lock,
  Radar,
  ScanSearch,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { Logo } from "../components/Logo";
import { Button } from "../components/ui";
import { api } from "../lib/api";

interface Plan {
  id: string;
  name: string;
  price_monthly_cents: number;
  currency: string;
  limits: Record<string, number | boolean>;
  features: string[];
}

const FALLBACK_PLANS: Plan[] = [
  {
    id: "starter",
    name: "Starter",
    price_monthly_cents: 19900,
    currency: "USD",
    limits: { brands: 1, assets: 25, seats: 2, scanCreditsPerMonth: 100 },
    features: ["1 brand", "25 protected assets", "100 scan credits / month", "Core review and takedown workflow"],
  },
  {
    id: "growth",
    name: "Growth",
    price_monthly_cents: 49900,
    currency: "USD",
    limits: { brands: 3, assets: 250, seats: 5, scanCreditsPerMonth: 500 },
    features: ["3 brands", "250 protected assets", "500 scan credits / month", "Scheduled scans", "Team roles"],
  },
  {
    id: "professional",
    name: "Professional",
    price_monthly_cents: 129900,
    currency: "USD",
    limits: { brands: 10, assets: 2000, seats: 15, scanCreditsPerMonth: 2000 },
    features: ["10 brands", "2,000 protected assets", "Multiple reviewers", "Evidence bundles and exports"],
  },
  {
    id: "enterprise",
    name: "Enterprise",
    price_monthly_cents: 0,
    currency: "USD",
    limits: { brands: 100, assets: 100000, seats: 100, scanCreditsPerMonth: 50000 },
    features: ["Custom quotas", "SSO option (roadmap)", "Dedicated support", "Custom retention"],
  },
];

const modules = [
  {
    icon: ImageIcon,
    title: "Protected asset library",
    body: "Private, versioned originals with perceptual hashes, thumbnails, rights notes and product context.",
  },
  {
    icon: Radar,
    title: "Discovery and scans",
    body: "Manual URL inspection today, provider adapters for licensed discovery tomorrow. Every source is named.",
  },
  {
    icon: ScanSearch,
    title: "Explainable matching",
    body: "Similarity broken into hash, colour and aspect signals. Scored leads — never automatic infringement findings.",
  },
  {
    icon: Fingerprint,
    title: "Evidence vault",
    body: "Timestamped snapshots, SHA-256 hashes, limitations and a manifest for every exported bundle.",
  },
  {
    icon: FileCheck2,
    title: "Takedown emails",
    body: "High-confidence detections become takedown requests, one per detection, emailed to the owner's private mailbox and submitted to the takedown Google Form.",
  },
  {
    icon: Gavel,
    title: "Review and tracking",
    body: "Reviewers decide the borderline cases. Every request is tracked as pending, emailed or email failed, with one-click resend.",
  },
];

const guardrails = [
  {
    title: "Humans decide",
    body: "Only exact matches are kept. Those outside social media become pending requests (never emailed automatically); matches on social media wait for a person to decide, and every decision is audited.",
  },
  {
    title: "Receipts, not promises",
    body: "BrandShield records whether each email was sent and each form submitted. Removal is never promised.",
  },
  {
    title: "Similarity is not infringement",
    body: "Scores are leads. Anything that is not an exact match is discarded, and a human reviews matches on social media.",
  },
];

export default function Landing() {
  const [plans, setPlans] = useState<Plan[]>(FALLBACK_PLANS);

  useEffect(() => {
    api<{ plans: Plan[] }>("/plans")
      .then((data) => setPlans(data.plans))
      .catch(() => null);
  }, []);

  return (
    <div className="min-h-screen bg-sand-50">
      <header className="absolute inset-x-0 top-0 z-30">
        <div className="mx-auto flex h-20 max-w-7xl items-center justify-between px-5 sm:px-8">
          <Logo inverted />
          <nav className="hidden items-center gap-7 text-xs font-medium text-slate-300 md:flex" aria-label="Landing navigation">
            <a href="#workflow" className="hover:text-white">How it works</a>
            <a href="#guardrails" className="hover:text-white">Guardrails</a>
            <a href="#platform" className="hover:text-white">Platform</a>
            <a href="#pricing" className="hover:text-white">Pricing</a>
            <a href="#faq" className="hover:text-white">FAQ</a>
          </nav>
          <div className="flex items-center gap-2">
            <Link to="/login" className="hidden rounded-lg px-3 py-2 text-xs font-semibold text-slate-200 transition hover:text-white sm:inline-block">
              Sign in
            </Link>
            <Link to="/register">
              <Button size="sm" className="bg-brand-500 hover:bg-brand-400">
                Start free trial <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Button>
            </Link>
          </div>
        </div>
      </header>

      <section className="relative overflow-hidden bg-ink-950 pb-20 pt-32 text-white sm:pb-28">
        <div className="absolute inset-0 grid-pattern opacity-60" aria-hidden />
        <div className="absolute -left-40 top-20 h-96 w-96 rounded-full bg-brand-500/10 blur-3xl" aria-hidden />
        <div className="absolute -right-20 top-0 h-[30rem] w-[30rem] rounded-full bg-indigo-500/20 blur-3xl" aria-hidden />
        <div className="relative mx-auto grid max-w-7xl gap-14 px-5 sm:px-8 lg:grid-cols-[1.05fr_0.95fr] lg:items-center">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-[11px] font-semibold text-brand-200">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
              Built for clothing, fashion and lifestyle brands
            </div>
            <h1 className="mt-6 max-w-2xl text-4xl font-semibold leading-[1.06] tracking-tight sm:text-5xl lg:text-[56px]">
              Find the copies.
              <br />
              Keep the proof.
              <br />
              <span className="text-brand-300">Decide with a human.</span>
            </h1>
            <p className="mt-6 max-w-xl text-sm leading-relaxed text-slate-300 sm:text-base">
              BrandShield gives fashion labels one auditable workspace to discover suspected misuse of product photography,
              prints and logos, verify the evidence, and send takedown requests to the owner's mailbox for follow-up.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link to="/register">
                <Button size="lg" className="bg-brand-500 hover:bg-brand-400">
                  Start 14-day trial <ArrowRight className="h-4 w-4" aria-hidden />
                </Button>
              </Link>
              <Link to="/login">
                <Button size="lg" tone="secondary" className="border-white/20 bg-white/5 text-white hover:bg-white/10">
                  Explore the demo
                </Button>
              </Link>
            </div>
            <div className="mt-7 flex flex-wrap gap-x-6 gap-y-2 text-[11px] text-slate-400">
              <span className="inline-flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-brand-300" aria-hidden /> No automatic submissions</span>
              <span className="inline-flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-brand-300" aria-hidden /> Tenant-isolated evidence</span>
              <span className="inline-flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-brand-300" aria-hidden /> Audit history on every step</span>
            </div>
          </div>

          <div className="relative">
            <div className="absolute -inset-3 rounded-3xl bg-brand-400/10 blur-2xl" aria-hidden />
            <div className="relative rounded-2xl border border-white/10 bg-white/[0.06] p-3 shadow-lift backdrop-blur">
              <div className="rounded-xl bg-white p-4 text-ink-900">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-brand-700">Detection review</p>
                    <p className="mt-0.5 text-sm font-semibold">Linen Overshirt — Sage</p>
                  </div>
                  <span className="rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-bold text-red-700 ring-1 ring-inset ring-red-200">91 · High</span>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <div className="overflow-hidden rounded-lg border border-slate-200">
                    <div className="relative aspect-[4/5] bg-gradient-to-br from-[#dde6dc] via-[#cfd9ce] to-[#eef2ec]">
                      <div className="absolute inset-x-[18%] inset-y-[12%] rounded-t-[45%] bg-[#8aa38d]/90" />
                      <div className="absolute inset-x-[26%] top-[8%] h-6 rounded-t-full border border-[#22352b]/30" />
                      <span className="absolute bottom-2 left-2 rounded bg-white/90 px-1.5 py-0.5 text-[9px] font-semibold text-slate-600">Original</span>
                    </div>
                  </div>
                  <div className="overflow-hidden rounded-lg border border-slate-200">
                    <div className="relative aspect-[4/5] bg-gradient-to-br from-[#e7e1d7] via-[#d5c9ba] to-[#f4f0e9]">
                      <div className="absolute inset-x-[20%] inset-y-[15%] rounded-t-[45%] bg-[#92a894]/90" />
                      <div className="absolute inset-x-0 bottom-0 bg-ink-950/55 px-2 py-1 text-[8px] font-semibold tracking-wider text-white/85">
                        MOCK REPOST · SIMULATED
                      </div>
                    </div>
                  </div>
                </div>
                <div className="mt-3 space-y-1.5">
                  {[
                    ["Gradient perceptual hash", "94%", 94],
                    ["Average luminance hash", "88%", 88],
                    ["Dominant colour", "97%", 97],
                  ].map(([name, value, width]) => (
                    <div key={String(name)}>
                      <div className="flex justify-between text-[9px] text-slate-500">
                        <span>{name}</span>
                        <span className="font-semibold text-slate-700">{value}</span>
                      </div>
                      <div className="mt-0.5 h-1 rounded-full bg-slate-100">
                        <div className="h-full rounded-full bg-brand-500" style={{ width: `${width}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
                <div className="mt-3 flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-2">
                  <span className="text-[9px] text-slate-500">Similarity is a lead, not a legal finding.</span>
                  <span className="rounded bg-ink-900 px-2 py-1 text-[9px] font-semibold text-white">Human review</span>
                </div>
              </div>
            </div>
            <div className="absolute -bottom-6 -left-4 w-52 rounded-xl border border-white/10 bg-ink-900/95 p-3 shadow-lift backdrop-blur">
              <div className="flex items-center gap-2">
                <span className="rounded-lg bg-brand-500/15 p-1.5 text-brand-300"><Lock className="h-3.5 w-3.5" aria-hidden /></span>
                <div>
                  <p className="text-[10px] font-semibold text-white">Human review</p>
                  <p className="text-[9px] text-slate-400">Borderline matches</p>
                </div>
              </div>
              <div className="mt-2 h-1.5 rounded-full bg-white/10">
                <div className="h-full w-2/3 rounded-full bg-brand-400" />
              </div>
              <p className="mt-1.5 text-[9px] text-slate-500">Nothing is submitted automatically.</p>
            </div>
          </div>
        </div>
      </section>

      <section className="border-b border-slate-200 bg-white">
        <div className="mx-auto grid max-w-7xl grid-cols-2 gap-6 px-5 py-8 sm:px-8 md:grid-cols-4">
          {[
            ["Evidence-first", "Every capture is hashed and timestamped"],
            ["Exact URLs", "Homepages are rejected by validation"],
            ["Separate recipients", "Search delisting ≠ host removal"],
            ["Auditable", "Actor, time and before/after values"],
          ].map(([title, text]) => (
            <div key={title}>
              <p className="text-xs font-semibold text-ink-900">{title}</p>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-500">{text}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="workflow" className="mx-auto max-w-7xl px-5 py-20 sm:px-8">
        <div className="max-w-2xl">
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-brand-700">The workflow</p>
          <h2 className="mt-2 text-3xl font-semibold tracking-tight">From a suspicious repost to a defensible request.</h2>
          <p className="mt-3 text-sm leading-relaxed text-slate-500">
            Each step produces a record. The platform keeps discovery, review, evidence and takedown email status as separate,
            inspectable states — because they are not interchangeable.
          </p>
        </div>
        <div className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          {[
            { icon: ImageIcon, step: "01", title: "Protect", body: "Upload originals with rights notes. BrandShield fingerprints them privately." },
            { icon: Radar, step: "02", title: "Discover", body: "Run a scan or inspect a URL you found. Coverage and mock status are always shown." },
            { icon: ScanSearch, step: "03", title: "Verify", body: "Compare originals side by side, read the signals and record a human decision." },
            { icon: FileCheck2, step: "04", title: "Respond", body: "Strong matches become pending takedown requests; you press Send email, and the rest wait for your decision." },
          ].map((item) => (
            <div key={item.step} className="relative rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
              <span className="absolute right-4 top-4 text-[11px] font-bold text-slate-300">{item.step}</span>
              <item.icon className="h-5 w-5 text-brand-600" aria-hidden />
              <h3 className="mt-4 text-sm font-semibold">{item.title}</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-500">{item.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="guardrails" className="bg-ink-950 py-20 text-white">
        <div className="mx-auto max-w-7xl px-5 sm:px-8">
          <div className="grid gap-10 lg:grid-cols-[0.8fr_1.2fr] lg:items-start">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-brand-300">Guardrails by design</p>
              <h2 className="mt-2 text-3xl font-semibold tracking-tight">Serious about what we won't automate.</h2>
              <p className="mt-3 max-w-md text-sm leading-relaxed text-slate-400">
                Takedown workflows affect real businesses. The product is deliberately slower than a one-click accusation — by design.
              </p>
              <div className="mt-6 rounded-xl border border-white/10 bg-white/5 p-4">
                <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">Operating principle</p>
                <p className="mt-2 font-serif text-lg leading-snug text-slate-100">
                  AI finds potential infringement.
                  <br />
                  Humans verify it.
                  <br />
                  BrandShield prepares and manages the response.
                </p>
              </div>
            </div>
            <div className="space-y-3">
              {guardrails.map((item) => (
                <div key={item.title} className="rounded-xl border border-white/10 bg-white/[0.04] p-5">
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 rounded-lg bg-brand-500/15 p-1.5 text-brand-300">
                      <ShieldCheck className="h-4 w-4" aria-hidden />
                    </span>
                    <div>
                      <h3 className="text-sm font-semibold text-white">{item.title}</h3>
                      <p className="mt-1 text-xs leading-relaxed text-slate-400">{item.body}</p>
                    </div>
                  </div>
                </div>
              ))}
              <div className="rounded-xl border border-amber-400/20 bg-amber-400/5 p-4 text-[11px] leading-relaxed text-amber-200/90">
                BrandShield is not a law firm and does not decide ownership, validity, fair use or infringement. Qualified counsel should
                review workflows for each launch market.
              </div>
            </div>
          </div>
        </div>
      </section>

      <section id="platform" className="mx-auto max-w-7xl px-5 py-20 sm:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-brand-700">The platform</p>
            <h2 className="mt-2 text-3xl font-semibold tracking-tight">One workspace, from asset to outcome.</h2>
          </div>
          <p className="max-w-sm text-xs leading-relaxed text-slate-500">
            Discovery, review, evidence, takedown requests and reporting share one tenant-scoped data model — with private storage and an
            audit trail behind every material change.
          </p>
        </div>
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {modules.map((module) => (
            <div key={module.title} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card card-hover">
              <module.icon className="h-5 w-5 text-brand-600" aria-hidden />
              <h3 className="mt-4 text-sm font-semibold">{module.title}</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-500">{module.body}</p>
            </div>
          ))}
        </div>
        <div className="mt-4 grid gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-card sm:grid-cols-3">
          {[
            [Users, "Role-based access", "Owner, manager, reviewer and read-only roles, enforced server-side."],
            [Lock, "Tenant isolation", "Every query, file and export is scoped to your organization."],
            [Sparkles, "Honest labelling", "Mock, sandbox and unverified states are visible — never disguised as live."],
          ].map(([Icon, title, body]) => {
            const Component = Icon as React.ElementType;
            return (
              <div key={String(title)} className="flex items-start gap-3">
                <span className="rounded-lg bg-sand-100 p-2 text-slate-600"><Component className="h-4 w-4" aria-hidden /></span>
                <div>
                  <p className="text-xs font-semibold text-ink-900">{String(title)}</p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500">{String(body)}</p>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section id="pricing" className="border-y border-slate-200 bg-white py-20">
        <div className="mx-auto max-w-7xl px-5 sm:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-brand-700">Indicative plans</p>
            <h2 className="mt-2 text-3xl font-semibold tracking-tight">Start small. Scale the evidence operation.</h2>
            <p className="mt-3 text-sm leading-relaxed text-slate-500">
              Published here as placeholders for pilot planning. Final quotas and pricing depend on provider, model, storage and support
              costs — do not treat these as a public price list.
            </p>
          </div>
          <div className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            {plans.map((plan) => (
              <div
                key={plan.id}
                className={`relative flex flex-col rounded-2xl border p-5 ${
                  plan.id === "growth" ? "border-brand-400 bg-brand-50/40 shadow-lift" : "border-slate-200 bg-white shadow-card"
                }`}
              >
                {plan.id === "growth" && (
                  <span className="absolute -top-2.5 left-4 rounded-full bg-brand-600 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white">
                    Most popular
                  </span>
                )}
                <h3 className="text-sm font-semibold">{plan.name}</h3>
                <p className="mt-2 text-2xl font-semibold tracking-tight">
                  {plan.price_monthly_cents === 0 ? "Custom" : `$${Math.round(plan.price_monthly_cents / 100)}`}
                  {plan.price_monthly_cents > 0 && <span className="text-xs font-normal text-slate-400"> /month</span>}
                </p>
                <p className="mt-1 text-[10px] text-slate-400">Sandbox plan · indicative</p>
                <ul className="mt-4 flex-1 space-y-2">
                  {plan.features.slice(0, 5).map((feature) => (
                    <li key={feature} className="flex items-start gap-2 text-[11px] leading-relaxed text-slate-600">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-600" aria-hidden />
                      {feature}
                    </li>
                  ))}
                </ul>
                <Link to="/register" className="mt-5">
                  <Button tone={plan.id === "growth" ? "primary" : "secondary"} size="sm" className="w-full">
                    {plan.id === "enterprise" ? "Talk to us" : "Start free trial"}
                  </Button>
                </Link>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="faq" className="mx-auto max-w-4xl px-5 py-20 sm:px-8">
        <div className="text-center">
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-brand-700">FAQ</p>
          <h2 className="mt-2 text-3xl font-semibold tracking-tight">The questions that matter.</h2>
        </div>
        <div className="mt-8 space-y-2">
          {[
            [
              "Does BrandShield remove content automatically?",
              "No. BrandShield emails a takedown request to the owner's private mailbox, submits it to the takedown Google Form, and records both outcomes. The platform cannot guarantee removal and never claims that it does.",
            ],
            [
              "Is an AI match proof of infringement?",
              "No. A match is a similarity lead. It may be a false positive, an authorised use, a different product or a lawful exception. A human reviews the comparison and records the decision before a borderline detection can become a takedown request.",
            ],
            [
              "Are any emails sent automatically?",
              "After a scan, only exact matches are kept. A match that is not on social media becomes a pending takedown request automatically, and is emailed only when you press Send email. A match on social media goes to Detection review for a person to decide. Anything lower is discarded.",
            ],
            [
              "What if the email cannot be sent?",
              "The request is still saved, marked as email failed, with an explanation. Fix the email settings and press resend (or retry all) from Takedown requests.",
            ],
            [
              "What is real in this demo?",
              "Authentication, roles, tenant isolation, asset validation, perceptual hashing, evidence hashing, takedown request emails and status tracking are real. Demo discovery results are clearly labelled mock, and billing is sandbox-only.",
            ],
          ].map(([question, answer]) => (
            <details key={question} className="group rounded-xl border border-slate-200 bg-white px-5 py-4 shadow-card">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-sm font-semibold text-ink-900">
                {question}
                <span className="text-slate-400 transition group-open:rotate-45" aria-hidden>+</span>
              </summary>
              <p className="mt-3 text-xs leading-relaxed text-slate-500">{answer}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="bg-ink-950 py-16 text-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-6 px-5 sm:px-8">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight">Ready to see the workflow end to end?</h2>
            <p className="mt-2 max-w-xl text-sm text-slate-400">
              Every mock result is labelled and is never submitted to the takedown form.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link to="/login"><Button size="lg" className="bg-brand-500 hover:bg-brand-400">Explore the demo</Button></Link>
            <Link to="/register"><Button size="lg" tone="secondary" className="border-white/20 bg-white/5 text-white hover:bg-white/10">Create an account</Button></Link>
          </div>
        </div>
      </section>

      <footer className="bg-ink-950 pb-10 text-slate-500">
        <div className="mx-auto max-w-7xl border-t border-white/10 px-5 pt-8 sm:px-8">
          <div className="flex flex-wrap items-start justify-between gap-8">
            <div className="max-w-sm">
              <Logo inverted />
              <p className="mt-4 text-[11px] leading-relaxed">
                BrandShield is a working product name subject to trademark and domain checks. This MVP is not a production legal service.
              </p>
            </div>
            <div className="flex flex-wrap gap-10 text-[11px]">
              <div className="space-y-2">
                <p className="font-semibold text-slate-300">Product</p>
                <a href="#workflow" className="block hover:text-slate-300">Workflow</a>
                <a href="#platform" className="block hover:text-slate-300">Platform</a>
                <a href="#pricing" className="block hover:text-slate-300">Pricing</a>
              </div>
              <div className="space-y-2">
                <p className="font-semibold text-slate-300">Trust</p>
                <Link to="/legal" className="block hover:text-slate-300">Legal approach</Link>
                <Link to="/legal" className="block hover:text-slate-300">Limitations</Link>
                <Link to="/login" className="block hover:text-slate-300">Sign in</Link>
              </div>
            </div>
          </div>
          <p className="mt-8 text-[10px] leading-relaxed">
            No guarantee of removal. No legal advice. No automated legal attestation. © {new Date().getFullYear()} BrandShield demo project.
          </p>
        </div>
      </footer>
    </div>
  );
}
