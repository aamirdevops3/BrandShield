import React from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ShieldQuestion } from "lucide-react";
import { Logo } from "../components/Logo";
import { Button } from "../components/ui";

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-sand-50 px-5 text-center">
      <Logo />
      <div className="mt-10 rounded-2xl border border-slate-200 bg-white p-10 shadow-card">
        <ShieldQuestion className="mx-auto h-8 w-8 text-brand-600" aria-hidden />
        <p className="mt-4 text-[11px] font-bold uppercase tracking-[0.18em] text-brand-700">404</p>
        <h1 className="mt-1 text-2xl font-semibold">That page does not exist.</h1>
        <p className="mt-2 max-w-sm text-sm text-slate-500">
          The link may be outdated, or you may not have access to that workspace.
        </p>
        <div className="mt-6 flex justify-center gap-2">
          <Link to="/"><Button tone="secondary"><ArrowLeft className="h-4 w-4" aria-hidden /> Home</Button></Link>
          <Link to="/dashboard"><Button>Workspace</Button></Link>
        </div>
      </div>
    </div>
  );
}
