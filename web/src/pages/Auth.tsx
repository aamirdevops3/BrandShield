import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  KeyRound,
  Loader2,
  Lock,
  MailCheck,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { ThemeToggle } from "../components/ThemeToggle";
import { ShieldOrb } from "../components/ShieldOrb";
import { Logo } from "../components/Logo";
import { Badge, Button, Field, InfoNote, Input } from "../components/ui";
import { useSession } from "../lib/session";
import { ApiError, api } from "../lib/api";

const DEMO_ACCOUNTS = [
  ["owner@asterrow.test", "Brand Owner"],
  ["reviewer@asterrow.test", "Reviewer"],
  ["legal@asterrow.test", "Legal Approver"],
  ["viewer@asterrow.test", "Read-only"],
  ["owner@northloom.test", "Second tenant"],
];

function AuthLayout({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <div className="grid min-h-screen bg-sand-50 lg:grid-cols-[1.05fr_1fr]">
      <div className="relative hidden overflow-hidden bg-ink-950 p-10 text-white lg:flex lg:flex-col">
        <div className="absolute inset-0 grid-pattern opacity-50" aria-hidden />
        <div className="absolute -right-24 top-20 h-96 w-96 rounded-full bg-indigo-500/20 blur-3xl" aria-hidden />
        <div className="absolute -left-32 bottom-0 h-96 w-96 rounded-full bg-cyan-400/10 blur-3xl" aria-hidden />
        <ShieldOrb className="absolute right-8 top-4 h-56 w-56" />
        <div className="relative">
          <Logo inverted />
        </div>
        <div className="relative my-auto max-w-lg">
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-brand-300">Brand protection, with receipts</p>
          <h2 className="mt-4 font-serif text-4xl leading-tight text-white">
            The evidence is only useful if a human can defend the decision.
          </h2>
          <p className="mt-4 text-sm leading-relaxed text-slate-400">
            BrandShield keeps discovery leads, human review, evidence and takedown emails as separate, auditable states.
          </p>
          <div className="mt-8 space-y-3">
            {[
              ["01", "Review the original and the found content side by side."],
              ["02", "Capture hashed evidence with explicit limitations."],
              ["03", "Email strong matches to the owner and let a person decide the rest."],
            ].map(([step, text]) => (
              <div key={step} className="flex items-start gap-3 rounded-xl border border-white/10 bg-white/[0.04] p-3.5">
                <span className="text-[10px] font-bold text-brand-300">{step}</span>
                <p className="text-xs leading-relaxed text-slate-300">{text}</p>
              </div>
            ))}
          </div>
        </div>
        <div className="relative flex items-center gap-2 text-[10px] text-slate-500">
          <ShieldCheck className="h-3.5 w-3.5 text-brand-400" aria-hidden />
          No automated legal attestation · No CAPTCHA bypass · No guaranteed removal
        </div>
      </div>

      <div className="relative flex flex-col">
        <ThemeToggle className="absolute right-5 top-5 z-10 sm:right-8" />
        <div className="flex items-center justify-between px-5 py-5 sm:px-8 lg:hidden">
          <Logo />
          <Link to="/" className="text-xs font-semibold text-slate-500 hover:text-ink-900">Home</Link>
        </div>
        <div className="flex flex-1 items-center justify-center px-5 py-8 sm:px-8">
          <div className="w-full max-w-md">
            <h1 className="text-2xl font-semibold tracking-tight text-ink-900">{title}</h1>
            {subtitle && <div className="mt-2 text-sm leading-relaxed text-slate-500">{subtitle}</div>}
            <div className="mt-7">{children}</div>
            {footer && <div className="mt-6 text-center text-xs text-slate-500">{footer}</div>}
          </div>
        </div>
        <div className="px-5 py-5 text-center text-[10px] text-slate-400 sm:px-8">
          By continuing you agree this demo does not provide legal advice or guarantee enforcement outcomes.
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------- Login --------------------------------- */

export function Login() {
  const { login, completeMfa, user, memberships, singleCompany, canBootstrap } = useSession();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const next = searchParams.get("next");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  if (user) {
    return (
      <Navigate
        to={next || (user.isPlatformAdmin && memberships.length === 0 ? "/admin" : "/dashboard")}
        replace
      />
    );
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (challenge) {
        const mfaResult = await completeMfa(challenge, code);
        navigate(mfaResult.membershipCount === 0 && mfaResult.isPlatformAdmin ? "/admin" : next || "/dashboard");
      } else {
        const result = await login(email, password);
        if (result.mfaRequired && result.challenge) {
          setChallenge(result.challenge);
          setLoading(false);
          return;
        }
        navigate(
          result.membershipCount === 0 && result.isPlatformAdmin ? "/admin" : next || "/dashboard",
        );
      }
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Could not sign in. Try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout
      title="Welcome back"
      subtitle="Sign in to your brand-protection workspace."
      footer={
        singleCompany && !canBootstrap ? (
          <>Need access? Ask your company administrator for an invitation.</>
        ) : (
          <>
            {singleCompany ? "First time here?" : "New to BrandShield?"}{" "}
            <Link to="/register" className="font-semibold text-brand-700 hover:underline">
              {singleCompany ? "Set up the company account" : "Create an account"}
            </Link>
          </>
        )
      }
    >
      <form onSubmit={submit} className="space-y-4">
        {challenge ? (
          <InfoNote tone="teal" title="Two-factor authentication">
            Enter the current 6-digit code from your authenticator app.
          </InfoNote>
        ) : (
          <>
            <Field label={singleCompany ? "Username or email" : "Work email"} htmlFor="email">
              <Input
                id="email"
                type={singleCompany ? "text" : "email"}
                autoComplete={singleCompany ? "username" : "email"}
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder={singleCompany ? "Admin" : "you@brand.com"}
              />
            </Field>
            <Field label="Password" htmlFor="password">
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="••••••••••••"
              />
            </Field>
            <div className="flex justify-end">
              <Link to="/forgot-password" className="text-[11px] font-semibold text-slate-500 hover:text-ink-900">
                Forgot password?
              </Link>
            </div>
          </>
        )}
        {challenge && (
          <Field label="Verification code" htmlFor="code">
            <Input
              id="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="123 456"
            />
          </Field>
        )}
        {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}
        <Button type="submit" className="w-full" loading={loading}>
          {challenge ? "Verify and sign in" : "Sign in"} <ArrowRight className="h-4 w-4" aria-hidden />
        </Button>
      </form>

      {!singleCompany && (
      <div className="mt-7 rounded-xl border border-slate-200 bg-white p-3.5">
        <div className="flex items-center gap-2">
          <Sparkles className="h-3.5 w-3.5 text-brand-600" aria-hidden />
          <p className="text-[11px] font-semibold text-ink-900">Seeded demo accounts</p>
          <Badge tone="amber" className="ml-auto">password DemoPass123!</Badge>
        </div>
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {DEMO_ACCOUNTS.map(([account, role]) => (
            <button
              key={account}
              type="button"
              onClick={() => {
                setEmail(account);
                setPassword("DemoPass123!");
                setError(null);
              }}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[10px] font-medium text-slate-600 transition hover:border-brand-300 hover:text-brand-800"
            >
              {role}
            </button>
          ))}
        </div>
        <p className="mt-2 text-[10px] leading-relaxed text-slate-400">
          Platform admin: admin@brandshield.test (AdminPass123!).        </p>
      </div>
      )}
    </AuthLayout>
  );
}

/* --------------------------------- Register -------------------------------- */

export function Register() {
  const { refresh, user, singleCompany, canBootstrap } = useSession();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const inviteToken = searchParams.get("invite") ?? undefined;
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  if (user) return <Navigate to="/dashboard" replace />;
  // Single-company mode: registration is by invitation (or creates the company the first time).
  if (singleCompany && !inviteToken && !canBootstrap) return <Navigate to="/login" replace />;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError("The passwords do not match.");
      return;
    }
    setLoading(true);
    try {
      const response = await api<{
        user: unknown;
        acceptedInvite: boolean;
        devVerifyUrl?: string;
      }>("/auth/register", {
        method: "POST",
        body: { displayName, email, password, ...(inviteToken ? { inviteToken } : {}) },
        tenantId: null,
      });
      await refresh();
      if (response.devVerifyUrl) {
        const token = new URL(response.devVerifyUrl, window.location.origin).searchParams.get("token") ?? "";
        navigate(`/verify-email?token=${encodeURIComponent(token)}&welcome=1`);
      } else {
        navigate("/verify-email?sent=1");
      }
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Could not create the account.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout
      title={inviteToken ? "Accept your invitation" : singleCompany ? "Set up the company account" : "Create your account"}
      subtitle={
        inviteToken
          ? "Set up your sign-in. Your invitation will be linked automatically when the email matches."
          : singleCompany
            ? "This first account becomes the company Admin. Everyone else joins by invitation."
            : "Start a 14-day trial. No payment details are collected in this sandbox."
      }
      footer={
        <>
          Already have an account?{" "}
          <Link to={inviteToken ? `/login?next=${encodeURIComponent(`/invite?token=${inviteToken}`)}` : "/login"} className="font-semibold text-brand-700 hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        {inviteToken && (
          <InfoNote tone="teal" title="Invitation detected">
            Use the email address the invitation was sent to.
          </InfoNote>
        )}
        <Field label="Full name" htmlFor="displayName">
          <Input id="displayName" required value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="Alex Morgan" autoComplete="name" />
        </Field>
        <Field label="Work email" htmlFor="email">
          <Input id="email" type="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@brand.com" autoComplete="email" />
        </Field>
        <Field
          label="Password"
          htmlFor="password"
          hint="At least 12 characters with upper case, lower case and a number."
        >
          <Input id="password" type="password" required value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" />
        </Field>
        <Field label="Confirm password" htmlFor="confirm">
          <Input id="confirm" type="password" required value={confirm} onChange={(event) => setConfirm(event.target.value)} autoComplete="new-password" />
        </Field>
        {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}
        <Button type="submit" className="w-full" loading={loading}>
          {singleCompany && !inviteToken ? "Create Admin account" : "Create account"} <ArrowRight className="h-4 w-4" aria-hidden />
        </Button>
        <p className="text-[10px] leading-relaxed text-slate-400">
          You confirm that you are authorised to upload any reference assets you provide and that processing them does not violate
          another party's rights. Demo data is generated locally.
        </p>
      </form>
    </AuthLayout>
  );
}

/* -------------------------------- Verify email ------------------------------ */

export function VerifyEmail() {
  const [searchParams] = useSearchParams();
  const { refresh, user } = useSession();
  const token = searchParams.get("token");
  const welcome = searchParams.get("welcome") === "1";
  const [state, setState] = useState<"idle" | "working" | "done" | "error">(token ? "working" : "idle");
  const [message, setMessage] = useState<string | null>(null);
  const [newDevUrl, setNewDevUrl] = useState<string | null>(null);
  const attempted = useRef(false);

  useEffect(() => {
    if (!token || attempted.current) return;
    attempted.current = true;
    let cancelled = false;
    api("/auth/verify-email", { method: "POST", body: { token }, tenantId: null })
      .then(async () => {
        if (cancelled) return;
        await refresh();
        setState("done");
      })
      .catch((error) => {
        if (cancelled) return;
        setState("error");
        setMessage(error instanceof ApiError ? error.message : "That verification link did not work.");
      });
    return () => {
      cancelled = true;
    };
  }, [token, refresh]);

  const resend = async () => {
    try {
      const response = await api<{ devVerifyUrl?: string }>("/auth/resend-verification", { method: "POST", tenantId: null });
      setNewDevUrl(response.devVerifyUrl ?? null);
      setMessage("A new verification link has been created. Check the outbox in this demo.");
    } catch (error) {
      setMessage(error instanceof ApiError ? error.message : "Could not resend the link.");
    }
  };

  return (
    <AuthLayout
      title={state === "done" ? "Email verified" : "Verify your email"}
      subtitle={
        state === "done"
          ? "Your account is verified. You can create or join an organization."
          : "Verification keeps invitations, notifications and account recovery tied to a real inbox."
      }
      footer={<Link to={user ? "/dashboard" : "/login"} className="font-semibold text-brand-700 hover:underline">{user ? "Go to workspace" : "Go to sign in"}</Link>}
    >
      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-card">
        <span className={`mx-auto flex h-12 w-12 items-center justify-center rounded-2xl ${state === "done" ? "bg-brand-50 text-brand-700" : "bg-sand-100 text-slate-500"}`}>
          {state === "working" ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> : state === "done" ? <MailCheck className="h-5 w-5" aria-hidden /> : <KeyRound className="h-5 w-5" aria-hidden />}
        </span>
        <h2 className="mt-4 text-sm font-semibold text-ink-900">
          {state === "done" ? "That link was accepted." : state === "error" ? "This link could not be used." : welcome ? "Check your inbox." : "Verification pending"}
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
          {state === "done"
            ? "Your email address is now verified. Continue to onboarding or your workspace."
            : state === "error"
              ? message
              : "This demo does not send real email. In development, the verification link is shown immediately after registration and stored in the local email outbox."}
        </p>
        {message && state !== "error" && <p className="mt-2 text-xs text-slate-600">{message}</p>}
        {newDevUrl && (
          <a href={newDevUrl} className="mt-3 block break-all rounded-lg bg-brand-50 px-3 py-2 text-[10px] font-medium text-brand-800 hover:underline">
            {newDevUrl}
          </a>
        )}
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          {user && state !== "done" && (
            <Button tone="secondary" size="sm" onClick={resend}>
              Resend link
            </Button>
          )}
          <Link to={user ? (user.emailVerifiedAt ? "/dashboard" : "/onboarding") : "/login"}>
            <Button size="sm">{user?.emailVerifiedAt || state === "done" ? "Continue" : "Back to sign in"} <ArrowRight className="h-3.5 w-3.5" aria-hidden /></Button>
          </Link>
        </div>
      </div>
    </AuthLayout>
  );
}

/* ------------------------------ Password reset ----------------------------- */

export function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [devUrl, setDevUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const response = await api<{ devResetUrl?: string }>("/auth/forgot-password", {
        method: "POST",
        body: { email },
        tenantId: null,
      });
      setDevUrl(response.devResetUrl ?? null);
      setSent(true);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Could not create a reset link.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout
      title="Reset your password"
      subtitle="We will create a single-use link. This demo shows the link in the UI instead of sending real email."
      footer={<Link to="/login" className="font-semibold text-brand-700 hover:underline">Back to sign in</Link>}
    >
      {sent ? (
        <div className="rounded-2xl border border-brand-200 bg-brand-50/60 p-6">
          <CheckCircle2 className="h-6 w-6 text-brand-700" aria-hidden />
          <p className="mt-3 text-sm font-semibold text-brand-900">If that account exists, a reset link was created.</p>
          {devUrl && (
            <a href={devUrl} className="mt-3 block break-all rounded-lg bg-white px-3 py-2 text-[10px] font-medium text-brand-800 ring-1 ring-brand-200 hover:underline">
              {devUrl}
            </a>
          )}
          <Link to="/login" className="mt-4 inline-block text-xs font-semibold text-brand-800 hover:underline">Return to sign in</Link>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <Field label="Work email" htmlFor="email">
            <Input id="email" type="email" required value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" />
          </Field>
          {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}
          <Button type="submit" className="w-full" loading={loading}>Create reset link</Button>
        </form>
      )}
    </AuthLayout>
  );
}

export function ResetPassword() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const token = searchParams.get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError("The passwords do not match.");
      return;
    }
    setLoading(true);
    try {
      await api("/auth/reset-password", { method: "POST", body: { token, password }, tenantId: null });
      navigate("/login");
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Could not reset the password.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout
      title="Choose a new password"
      subtitle="For safety, all existing sessions are signed out when the password changes."
      footer={<Link to="/login" className="font-semibold text-brand-700 hover:underline">Back to sign in</Link>}
    >
      <form onSubmit={submit} className="space-y-4">
        <Field label="New password" htmlFor="password" hint="At least 12 characters with upper case, lower case and a number.">
          <Input id="password" type="password" required value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" />
        </Field>
        <Field label="Confirm password" htmlFor="confirm">
          <Input id="confirm" type="password" required value={confirm} onChange={(event) => setConfirm(event.target.value)} autoComplete="new-password" />
        </Field>
        {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}
        <Button type="submit" className="w-full" loading={loading}>Update password</Button>
      </form>
    </AuthLayout>
  );
}

/* ---------------------------------- Invite -------------------------------- */

export function Invite() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const { user, refresh, selectTenant } = useSession();
  const navigate = useNavigate();
  const [invitation, setInvitation] = useState<{
    email: string;
    maskedEmail: string;
    role: string;
    roleLabel: string;
    tenantName: string;
    expiresAt: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!token) {
      setError("This invitation link is missing its token.");
      return;
    }
    api<{ invitation: typeof invitation }>(`/invitations/${encodeURIComponent(token)}`, { tenantId: null })
      .then((data) => setInvitation(data.invitation))
      .catch((caught) => setError(caught instanceof ApiError ? caught.message : "This invitation is not valid."));
  }, [token]);

  const accept = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await api<{ tenantId: string }>(`/invitations/${encodeURIComponent(token)}/accept`, {
        method: "POST",
        tenantId: null,
      });
      await refresh();
      selectTenant(response.tenantId);
      navigate("/dashboard");
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Could not accept the invitation.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout
      title="Company invitation"
      subtitle="Review the invitation before joining the workspace."
      footer={<Link to="/login" className="font-semibold text-brand-700 hover:underline">Sign in with a different account</Link>}
    >
      {error && <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}
      {invitation ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-card">
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-brand-700">Invitation</p>
          <h2 className="mt-2 text-lg font-semibold text-ink-900">{invitation.tenantName}</h2>
          <dl className="mt-4 space-y-3 text-xs">
            <div className="flex justify-between gap-4 border-b border-slate-100 pb-2">
              <dt className="text-slate-500">Role</dt>
              <dd className="font-semibold text-ink-900">{invitation.roleLabel}</dd>
            </div>
            <div className="flex justify-between gap-4 border-b border-slate-100 pb-2">
              <dt className="text-slate-500">Invited email</dt>
              <dd className="font-medium text-ink-900">{invitation.maskedEmail}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">Expires</dt>
              <dd className="font-medium text-ink-900">{new Date(invitation.expiresAt).toLocaleDateString()}</dd>
            </div>
          </dl>
          {!user ? (
            <div className="mt-6 space-y-2">
              <Link to={`/register?invite=${encodeURIComponent(token)}`}>
                <Button className="w-full">Create an account to accept</Button>
              </Link>
              <Link to={`/login?next=${encodeURIComponent(`/invite?token=${token}`)}`}>
                <Button tone="secondary" className="w-full">I already have an account</Button>
              </Link>
            </div>
          ) : user.email.toLowerCase() !== invitation.email.toLowerCase() ? (
            <InfoNote tone="amber" title="Different account">
              You are signed in as {user.email}, but this invitation was sent to {invitation.maskedEmail}. Sign in with the invited
              account to accept it.
            </InfoNote>
          ) : (
            <Button className="mt-6 w-full" onClick={accept} loading={loading}>
              Accept invitation <ArrowRight className="h-4 w-4" aria-hidden />
            </Button>
          )}
        </div>
      ) : (
        !error && (
          <div className="flex justify-center py-10">
            <Loader2 className="h-6 w-6 animate-spin text-brand-600" aria-hidden />
          </div>
        )
      )}
      <p className="mt-4 text-center text-[10px] text-slate-400">
        Joining grants access to this tenant only. Your role determines what you can review or edit.
      </p>
    </AuthLayout>
  );
}
