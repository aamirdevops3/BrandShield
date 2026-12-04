export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;
  requestId?: string;

  constructor(status: number, code: string, message: string, details?: unknown, requestId?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

const TENANT_STORAGE_KEY = "brandshield.activeTenant";

export function getStoredTenant(): string | null {
  try {
    return localStorage.getItem(TENANT_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function storeTenant(id: string | null): void {
  try {
    if (id) localStorage.setItem(TENANT_STORAGE_KEY, id);
    else localStorage.removeItem(TENANT_STORAGE_KEY);
  } catch {
    /* storage may be unavailable */
  }
}

let activeTenantId: string | null = getStoredTenant();

export function setActiveTenantHeader(id: string | null): void {
  activeTenantId = id;
  storeTenant(id);
}

interface ApiOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  formData?: FormData;
  signal?: AbortSignal;
  tenantId?: string | null;
}

export async function api<T = any>(path: string, options: ApiOptions = {}): Promise<T> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "X-CSRF": "1",
  };
  const tenant = options.tenantId !== undefined ? options.tenantId : activeTenantId;
  if (tenant) headers["X-Tenant-Id"] = tenant;
  let body: BodyInit | undefined;
  if (options.formData) {
    body = options.formData;
  } else if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  const response = await fetch(`/api${path}`, {
    method: options.method ?? "GET",
    headers,
    body,
    credentials: "same-origin",
    signal: options.signal,
  });
  const text = await response.text();
  const data = text ? (JSON.parse(text) as unknown) : null;
  if (!response.ok) {
    const error = (data as { error?: { code?: string; message?: string; details?: unknown; requestId?: string } } | null)
      ?.error;
    throw new ApiError(
      response.status,
      error?.code ?? "error",
      error?.message ?? `Request failed (${response.status}).`,
      error?.details,
      error?.requestId,
    );
  }
  return data as T;
}

export function upload<T = any>(
  path: string,
  formData: FormData,
  signal?: AbortSignal,
): Promise<T> {
  return api<T>(path, { method: "POST", formData, signal });
}

export function fileUrl(key: string | null | undefined): string | null {
  if (!key) return null;
  return `/api/files/view?key=${encodeURIComponent(key)}`;
}

export function downloadUrl(url: string): void {
  window.location.assign(url);
}
