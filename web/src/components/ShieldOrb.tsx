import React from "react";

/** Decorative CSS-3D hero: a floating shield inside orbiting rings. Pure CSS, no WebGL. */
export function ShieldOrb({ className = "" }: { className?: string }) {
  return (
    <div className={`orb-scene ${className}`} aria-hidden>
      <div className="orb-glow" />
      <div className="orb-stage">
        <div className="orb-ring orb-ring-a" />
        <div className="orb-ring orb-ring-b" />
        <div className="orb-ring orb-ring-c" />
        <div className="orb-cube">
          <span className="orb-face orb-f1" />
          <span className="orb-face orb-f2" />
          <span className="orb-face orb-f3" />
          <span className="orb-face orb-f4" />
          <span className="orb-face orb-f5" />
          <span className="orb-face orb-f6" />
        </div>
        <svg viewBox="0 0 32 32" className="orb-shield" fill="none">
          <defs>
            <linearGradient id="orbg" x1="4" y1="4" x2="28" y2="28" gradientUnits="userSpaceOnUse">
              <stop stopColor="#67e8f9" />
              <stop offset="0.55" stopColor="#818cf8" />
              <stop offset="1" stopColor="#c084fc" />
            </linearGradient>
          </defs>
          <path d="M16 3.5 26.5 8.6v7.9c0 5.6-4.5 8.9-10.5 10.2C10 25.4 5.5 22.1 5.5 16.5V8.6L16 3.5Z" fill="rgba(15,23,42,0.55)" stroke="url(#orbg)" strokeWidth="1.5" />
          <path d="M11.3 15.5l3.2 3.2 6.2-6.5" stroke="url(#orbg)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
    </div>
  );
}
