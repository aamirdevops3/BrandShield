const BASE = process.env.SMOKE_BASE ?? "http://localhost:4000";

class Client {
  constructor() {
    this.cookie = "";
    this.tenant = null;
  }

  async request(path, options = {}) {
    const headers = { Accept: "application/json", "X-CSRF": "1", ...(options.headers ?? {}) };
    if (this.cookie) headers.Cookie = this.cookie;
    if (this.tenant) headers["X-Tenant-Id"] = this.tenant;
    if (options.body && !options.form) headers["Content-Type"] = "application/json";
    const response = await fetch(`${BASE}${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.form ? options.body : options.body ? JSON.stringify(options.body) : undefined,
      redirect: "manual",
    });
    const setCookie = response.headers.getSetCookie?.() ?? [];
    for (const cookie of setCookie) {
      const match = cookie.match(/^([^=]+)=([^;]*)/);
      if (match) this.cookie = `${match[1]}=${match[2]}`;
    }
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { status: response.status, data, headers: response.headers };
  }

  async login(email, password) {
    const response = await this.request("/api/auth/login", { method: "POST", body: { email, password } });
    if (response.status !== 200) throw new Error(`Login failed for ${email}: ${response.status} ${JSON.stringify(response.data)}`);
    this.tenant = response.data.memberships[0]?.tenant_id ?? null;
    return response.data;
  }
}

const results = [];
function check(name, condition, detail = "") {
  results.push({ name, ok: Boolean(condition), detail });
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

async function main() {
  const health = await fetch(`${BASE}/api/health`).then((response) => response.json());
  check("health endpoint", health.ok === true, `env=${health.env} mock=${health.mockDiscovery}`);

  const owner = new Client();
  await owner.login("owner@asterrow.test", "DemoPass123!");
  const current = await owner.request("/api/tenants/current");
  check("owner session + tenant current", current.status === 200 && current.data.tenant.slug === "aster-and-row");
  check("permissions exposed", current.data.permissions?.includes("requests.approve"));

  const overview = await owner.request("/api/reports/overview");
  check("report overview", overview.status === 200 && overview.data.kpis.assetsProtected >= 5, `assets=${overview.data?.kpis?.assetsProtected}`);
  check("review queue has matches", (await owner.request("/api/matches?status=pending")).data?.matches?.length > 0);

  const requests = await owner.request("/api/requests");
  check("seeded requests visible", requests.status === 200 && requests.data.requests.length >= 2);
  const approved = requests.data.requests.find((request) => request.status === "approved");
  check("approved request present", Boolean(approved));

  if (approved) {
    const detail = await owner.request(`/api/requests/${approved.id}`);
    check("approved request detail", detail.status === 200 && detail.data.request.status === "approved");
    const handoff = await owner.request(`/api/requests/${approved.id}/handoff`, { method: "POST" });
    check("handoff works without changing status", handoff.status === 200 && handoff.data.form?.url?.startsWith("https://"));
    const resealed = await owner.request(`/api/requests/${approved.id}`);
    check("handoff did not mark submitted", resealed.data.request.status === "approved" && !resealed.data.request.submitted_at);
    const pdf = await owner.request(`/api/requests/${approved.id}/package.pdf`);
    check("request package PDF generated", pdf.status === 200 && typeof pdf.data.url === "string");
  }

  const assets = await owner.request("/api/assets");
  const firstAsset = assets.data.assets[0];
  check("assets listed", assets.status === 200 && assets.data.assets.length >= 5);
  const thumb = await fetch(`${BASE}/api/files/view?key=${encodeURIComponent(firstAsset.thumb_key)}`, {
    headers: { Cookie: owner.cookie },
  });
  check("asset thumbnail served privately", thumb.status === 200 && (thumb.headers.get("content-type") ?? "").startsWith("image/"));
  const unauthorizedThumb = await fetch(`${BASE}/api/files/view?key=${encodeURIComponent(firstAsset.thumb_key)}`);
  check("thumbnail denied without session", unauthorizedThumb.status === 403 || unauthorizedThumb.status === 401);

  const legal = new Client();
  await legal.login("legal@asterrow.test", "DemoPass123!");
  const legalHome = await legal.request("/api/tenants/current");
  check("legal approver role", legalHome.data.role === "legal_approver");
  const legalScans = await legal.request("/api/scans");
  check("legal approver can view scans", legalScans.status === 200);

  const viewer = new Client();
  await viewer.login("viewer@asterrow.test", "DemoPass123!");
  const viewerAttempt = await viewer.request("/api/assets", { method: "POST", form: true, body: new FormData() });
  check("viewer cannot upload assets", viewerAttempt.status === 403, `status=${viewerAttempt.status}`);

  const north = new Client();
  await north.login("owner@northloom.test", "DemoPass123!");
  if (approved) {
    const crossTenant = await north.request(`/api/requests/${approved.id}`);
    check("cross-tenant request returns 404", crossTenant.status === 404, `status=${crossTenant.status}`);
    const crossTenantAsset = await north.request(`/api/assets/${firstAsset.id}`);
    check("cross-tenant asset returns 404", crossTenantAsset.status === 404, `status=${crossTenantAsset.status}`);
  }
  const northAssets = await north.request("/api/assets");
  check("second tenant has isolated assets", northAssets.status === 200 && northAssets.data.assets.length === 1);

  const admin = new Client();
  await admin.login("admin@brandshield.test", "AdminPass123!");
  const adminOverview = await admin.request("/api/admin/overview");
  check("platform admin overview", adminOverview.status === 200 && adminOverview.data.counts.tenants >= 2);
  const adminTenantData = await admin.request(`/api/brands${approved ? "" : ""}`);
  check("platform admin has no tenant context", adminTenantData.status === 401 || adminTenantData.status === 403, `status=${adminTenantData.status}`);

  const landing = await fetch(`${BASE}/`);
  const html = await landing.text();
  check("built web app served", landing.status === 200 && html.includes("BrandShield"));
  const spa = await fetch(`${BASE}/detections/anything`);
  check("SPA fallback served", spa.status === 200);

  const failed = results.filter((result) => !result.ok);
  console.log(`\n${results.length - failed.length}/${results.length} smoke checks passed.`);
  if (failed.length) {
    console.log("Failures:", failed);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error("Smoke test crashed:", error);
  process.exitCode = 1;
});
