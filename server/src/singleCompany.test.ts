import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const CSRF = { "X-CSRF": "1" };
const PASSWORD = "TestPassword123!";

let app: import("express").Express;
let closeDb: () => void;

async function register(agent: ReturnType<typeof request.agent>, email: string, name: string, inviteToken?: string) {
  const res = await agent
    .post("/api/auth/register")
    .set(CSRF)
    .send({ email, password: PASSWORD, displayName: name, ...(inviteToken ? { inviteToken } : {}) });
  if (res.status === 201) {
    const token = new URL(res.body.devVerifyUrl as string).searchParams.get("token");
    await agent.post("/api/auth/verify-email").set(CSRF).send({ token });
  }
  return res;
}

beforeAll(async () => {
  vi.stubEnv("SINGLE_COMPANY", "true");
  vi.stubEnv("COMPANY_NAME", "Acme Apparel");
  vi.resetModules();
  app = (await import("./app")).createApp();
  closeDb = (await import("./db")).closeDb;
});

afterAll(() => closeDb?.());

describe("single-company mode", () => {
  it("reports the mode and allows bootstrap only before a company exists", async () => {
    const cfg = await request(app).get("/api/config");
    expect(cfg.body).toEqual({ singleCompany: true, canBootstrap: true });
  });

  it("first account becomes the company Admin; later sign-ups need an invitation", async () => {
    const adminAgent = request.agent(app);
    const first = await register(adminAgent, "admin@acme.test", "Ada Admin");
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.body.memberships).toHaveLength(1);
    expect(first.body.memberships[0].name).toBe("Acme Apparel");
    expect(first.body.memberships[0].role).toBe("owner");

    const cfg = await request(app).get("/api/config");
    expect(cfg.body.canBootstrap).toBe(false);

    const stranger = await register(request.agent(app), "stranger@acme.test", "Sam Stranger");
    expect(stranger.status).toBe(403);

    const create = await adminAgent.post("/api/tenants").set(CSRF).send({ name: "Second Co" });
    expect(create.status).toBe(403);

    const current = await adminAgent.get("/api/tenants/current");
    expect(current.status).toBe(200);
    expect(current.body.roleLabel).toBe("Admin");
    expect(current.body.singleCompany).toBe(true);

    // SaaS-only surfaces are hidden.
    expect((await adminAgent.get("/api/billing/subscription")).status).toBe(404);
    expect((await adminAgent.get("/api/plans")).status).toBe(404);
    expect((await adminAgent.get("/api/admin/overview")).status).toBe(404);

    // Invite a User; only admin/user are valid roles.
    const bad = await adminAgent.post("/api/tenants/invitations").set(CSRF).send({ email: "x@acme.test", role: "manager" });
    expect(bad.status).toBe(422);
    const invite = await adminAgent.post("/api/tenants/invitations").set(CSRF).send({ email: "user@acme.test", role: "user" });
    expect(invite.status, JSON.stringify(invite.body)).toBe(201);
    const inviteToken = new URL(invite.body.devInviteUrl as string).searchParams.get("token")!;

    const userAgent = request.agent(app);
    const joined = await register(userAgent, "user@acme.test", "Uma User", inviteToken);
    expect(joined.status, JSON.stringify(joined.body)).toBe(201);
    expect(joined.body.memberships[0].role).toBe("reviewer");

    const userCurrent = await userAgent.get("/api/tenants/current");
    expect(userCurrent.body.roleLabel).toBe("User");
    expect(userCurrent.body.permissions).not.toContain("cases.manage");
    expect(userCurrent.body.permissions).toContain("requests.prepare");
    expect(userCurrent.body.permissions).not.toContain("members.manage");
    expect(userCurrent.body.permissions).not.toContain("requests.approve");
    expect((await userAgent.post("/api/tenants/invitations").set(CSRF).send({ email: "y@acme.test", role: "admin" })).status).toBe(403);

    // Admin can promote the user, but cannot demote themselves / the last admin.
    const members = await adminAgent.get("/api/tenants/members");
    const adminMember = members.body.members.find((m: any) => m.email === "admin@acme.test");
    const userMember = members.body.members.find((m: any) => m.email === "user@acme.test");
    expect((await adminAgent.patch(`/api/tenants/members/${adminMember.id}`).set(CSRF).send({ role: "user" })).status).toBe(400);
    expect((await adminAgent.patch(`/api/tenants/members/${userMember.id}`).set(CSRF).send({ role: "admin" })).status).toBe(200);
    expect((await userAgent.get("/api/tenants/current")).body.roleLabel).toBe("Admin");
  });
});
