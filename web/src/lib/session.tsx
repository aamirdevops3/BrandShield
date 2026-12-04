import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api, getStoredTenant, setActiveTenantHeader } from "../lib/api";

export interface Membership {
  id?: string;
  tenant_id: string;
  name: string;
  slug: string;
  plan_id: string;
  status: string;
  role: string;
  trial_ends_at?: string | null;
  created_at?: string;
}

export interface SessionUser {
  id: string;
  email: string;
  displayName: string;
  isPlatformAdmin: boolean;
  emailVerifiedAt: string | null;
  mfaEnabled: boolean;
  status: string;
}

export interface TenantCurrent {
  tenant: {
    id: string;
    name: string;
    slug: string;
    plan_id: string;
    plan_name: string;
    status: string;
    role: string;
    trial_ends_at: string | null;
    settings: Record<string, unknown>;
  };
  plan: {
    id: string;
    name: string;
    price_monthly_cents: number;
    currency: string;
    limits: Record<string, unknown>;
    features: string[];
  };
  subscription: Record<string, unknown>;
  usage: {
    brands: number;
    brandsLimit: number;
    assets: number;
    assetsLimit: number;
    seats: number;
    seatsLimit: number;
    seatsIncludingPending: number;
    pendingInvites: number;
    scanCreditsUsed: number;
    scanCreditsLimit: number;
    storageBytes: number;
    storageMb: number;
    takedowns: number;
    evidenceBytes: number;
  };
  role: string;
  roleLabel: string;
  permissions: string[];
  platformAdmin: boolean;
  demoMode: boolean;
  singleCompany?: boolean;
}

interface SessionContextValue {
  user: SessionUser | null;
  memberships: Membership[];
  tenantId: string | null;
  current: TenantCurrent | null;
  loading: boolean;
  tenantLoading: boolean;
  error: string | null;
  /** Single-company mode: SaaS features (plans, billing, platform console, org switching) are hidden. */
  singleCompany: boolean;
  /** True when no company exists yet, so the first registration creates it. */
  canBootstrap: boolean;
  login: (email: string, password: string) => Promise<{
    mfaRequired: boolean;
    challenge?: string;
    isPlatformAdmin?: boolean;
    membershipCount?: number;
  }>;
  completeMfa: (challenge: string, code: string) => Promise<{ isPlatformAdmin: boolean; membershipCount: number }>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  refreshCurrent: () => Promise<void>;
  selectTenant: (id: string) => void;
  can: (action: string) => boolean;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [tenantId, setTenantId] = useState<string | null>(getStoredTenant());
  const [current, setCurrent] = useState<TenantCurrent | null>(null);
  const [loading, setLoading] = useState(true);
  const [tenantLoading, setTenantLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [appConfig, setAppConfig] = useState({ singleCompany: false, canBootstrap: false });

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const cfg = await api<{ singleCompany: boolean; canBootstrap: boolean }>("/config", { tenantId: null }).catch(() => null);
      if (cfg) setAppConfig({ singleCompany: Boolean(cfg.singleCompany), canBootstrap: Boolean(cfg.canBootstrap) });
      const data = await api<{ user: SessionUser; memberships: Membership[] }>("/auth/me");
      setUser(data.user);
      setMemberships(data.memberships);
      setTenantId((existing) => {
        const valid = data.memberships.find((membership) => membership.tenant_id === existing);
        const next = valid?.tenant_id ?? data.memberships[0]?.tenant_id ?? null;
        setActiveTenantHeader(next);
        return next;
      });
    } catch {
      setUser(null);
      setMemberships([]);
      setCurrent(null);
      setTenantId(null);
      setActiveTenantHeader(null);
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshCurrent = useCallback(async () => {
    const id = tenantId;
    if (!id) {
      setCurrent(null);
      return;
    }
    setTenantLoading(true);
    setError(null);
    try {
      const data = await api<TenantCurrent>("/tenants/current", { tenantId: id });
      setCurrent(data);
    } catch (caught) {
      setCurrent(null);
      setError(caught instanceof Error ? caught.message : "Could not load this workspace.");
    } finally {
      setTenantLoading(false);
    }
  }, [tenantId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (user) void refreshCurrent();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, tenantId]);

  const login = useCallback(async (email: string, password: string) => {
    const response = await api<{
      user?: SessionUser;
      memberships?: Membership[];
      mfaRequired?: boolean;
      challenge?: string;
    }>("/auth/login", { method: "POST", body: { email, password }, tenantId: null });
    if (response.mfaRequired) {
      return { mfaRequired: true, challenge: response.challenge };
    }
    if (response.user && response.memberships) {
      setUser(response.user);
      setMemberships(response.memberships);
      const next = response.memberships[0]?.tenant_id ?? null;
      setTenantId(next);
      setActiveTenantHeader(next);
    }
    return {
      mfaRequired: false,
      isPlatformAdmin: response.user?.isPlatformAdmin,
      membershipCount: response.memberships?.length ?? 0,
    };
  }, []);

  const completeMfa = useCallback(async (challenge: string, code: string) => {
    const response = await api<{ user: SessionUser; memberships: Membership[] }>("/auth/mfa", {
      method: "POST",
      body: { challenge, code },
      tenantId: null,
    });
    setUser(response.user);
    setMemberships(response.memberships);
    const next = response.memberships[0]?.tenant_id ?? null;
    setTenantId(next);
    setActiveTenantHeader(next);
    return {
      isPlatformAdmin: response.user.isPlatformAdmin,
      membershipCount: response.memberships.length,
    };
  }, []);

  const logout = useCallback(async () => {
    await api("/auth/logout", { method: "POST", tenantId: null });
    setUser(null);
    setMemberships([]);
    setCurrent(null);
    setTenantId(null);
    setActiveTenantHeader(null);
  }, []);

  const selectTenant = useCallback((id: string) => {
    setCurrent(null);
    setTenantId(id);
    setActiveTenantHeader(id);
  }, []);

  const can = useCallback(
    (action: string) => (current ? current.permissions.includes(action) : false),
    [current],
  );

  const value = useMemo(
    () => ({
      user,
      memberships,
      tenantId,
      current,
      loading,
      tenantLoading,
      error,
      singleCompany: appConfig.singleCompany,
      canBootstrap: appConfig.canBootstrap,
      login,
      completeMfa,
      logout,
      refresh,
      refreshCurrent,
      selectTenant,
      can,
    }),
    [
      user,
      memberships,
      tenantId,
      current,
      loading,
      tenantLoading,
      error,
      appConfig,
      login,
      completeMfa,
      logout,
      refresh,
      refreshCurrent,
      selectTenant,
      can,
    ],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const context = useContext(SessionContext);
  if (!context) throw new Error("useSession must be used inside SessionProvider");
  return context;
}
