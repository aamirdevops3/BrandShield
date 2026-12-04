import React from "react";
import { MatchScore } from "../components/MatchScore";
import { Link } from "react-router-dom";
import { ArrowRight, ShieldCheck } from "lucide-react";
import { Logo } from "../components/Logo";

export default function Legal() {
  return (
    <div className="min-h-screen bg-sand-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between px-5">
          <Logo />
          <Link to="/" className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline">
            Back to home <ArrowRight className="h-3.5 w-3.5" aria-hidden />
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-5 py-12">
        <div className="flex items-center gap-3">
          <span className="rounded-xl bg-brand-50 p-2.5 text-brand-700 ring-1 ring-brand-200">
            <ShieldCheck className="h-5 w-5" aria-hidden />
          </span>
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-brand-700">Working baseline</p>
            <h1 className="text-2xl font-semibold text-ink-900">Legal approach and product limitations</h1>
          </div>
        </div>

        <div className="mt-8 space-y-6">
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-card">
            <h2 className="text-sm font-semibold text-ink-900">What BrandShield does — and does not do</h2>
            <div className="prose-legal mt-3">
              <p>
                BrandShield is a workflow and evidence-management tool. It identifies candidate matches using perceptual similarity and
                surfaces them for human review. A similarity score is <strong>not</strong> a finding that content infringes, is unlawful, or
                that a person or business has acted dishonestly.
              </p>
              <p>
                BrandShield is not a court, law firm, legal decision-maker, web host or enforcement agent for any platform.
                It does not provide legal advice or determine ownership, validity, fair use or other legal defences.
              </p>
              <p>
                No system can guarantee that a host, platform or search engine removes content or shuts down a website. Each
                recipient makes its own decision and may decline a request.
              </p>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-card">
            <h2 className="text-sm font-semibold text-ink-900">Takedown requests are emailed, not submitted</h2>
            <div className="prose-legal mt-3">
              <p>
                Each takedown request covers one detection, is emailed to the owner's private mailbox and is submitted to the owner's takedown Google Form. BrandShield does not submit
                anything to any other platform, does not affirm legal declarations on anyone's behalf, and does not bypass CAPTCHA,
                authentication, rate limits or provider controls. The owner decides what to do with the email.
              </p>
              <p>
                Only detections scoring <MatchScore /> against a protected asset are kept. Those not on social media become pending requests that are emailed only when you press Send email. Matches on social media are decided by a person in Detection review, and anything below <MatchScore /> is discarded. A sent email is not proof of removal. Request status is
                pending, emailed or email failed.
              </p>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-card">
            <h2 className="text-sm font-semibold text-ink-900">Removal is never guaranteed</h2>
            <div className="prose-legal mt-3">
              <p>
                Even when a request is emailed, the content may stay online. Follow-up with the host, platform or search engine is the
                owner's responsibility and happens outside BrandShield.
              </p>
            </div>
          </section>

          <section className="rounded-2xl border border-amber-200 bg-amber-50/70 p-6">
            <h2 className="text-sm font-semibold text-amber-900">Demo and mock data</h2>
            <div className="prose-legal mt-3 text-amber-900">
              <p>
                This deployment includes a mock discovery provider for demonstration. Mock results are simulated locally and labelled
                <strong> MOCK</strong> everywhere they appear. They are not real internet findings and must never be represented as such.
                This deployment also runs billing and email in sandbox/outbox mode and has no production payment provider or verified
                sending domain.
              </p>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-card">
            <h2 className="text-sm font-semibold text-ink-900">Before a production launch</h2>
            <div className="prose-legal mt-3">
              <p>
                Qualified counsel should review the product's legal workflows for each target market, including copyright and trademark
                claim types, retention and deletion, acceptable use, and the handling of counter-notices and corrections.
                Security, provider licensing and cost assumptions should also be independently reviewed.
              </p>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
