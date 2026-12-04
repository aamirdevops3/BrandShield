import React from "react";
import { Link } from "react-router-dom";

export function Logo({ compact = false, inverted = false }: { compact?: boolean; inverted?: boolean }) {
  return (
    <Link to="/" className="inline-flex items-center gap-2.5" aria-label="BrandShield home">
      <span className="relative inline-flex h-9 w-9 items-center justify-center rounded-xl bg-ink-900 ring-1 ring-white/10">
        <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none" aria-hidden>
          <path
            d="M16 4.5 26 9.2v7.4c0 5.3-4.3 8.4-10 9.6-5.7-1.2-10-4.3-10-9.6V9.2L16 4.5Z"
            stroke="#3ac7c6"
            strokeWidth="1.7"
            fill="#0e242b"
          />
          <path d="M11.7 15.4l2.9 2.9 5.9-6.1" stroke="#72dedb" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      {!compact && (
        <span className="flex flex-col leading-none">
          <span className={`text-[15px] font-bold tracking-tight ${inverted ? "text-white" : "text-ink-900"}`}>
            BrandShield
          </span>
          <span className={`mt-1 text-[9px] font-semibold uppercase tracking-[0.18em] ${inverted ? "text-brand-300" : "text-brand-700"}`}>
            Brand protection
          </span>
        </span>
      )}
    </Link>
  );
}
