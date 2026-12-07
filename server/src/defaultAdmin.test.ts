import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

let app: import("express").Express;
let closeDb: () => void;

beforeAll(async () => {
  vi.stubEnv("SINGLE_COMPANY", "true");
  vi.resetModules();
  const company = await import("./services/company");
  app = (await import("./app")).createApp();
  closeDb = (await import("./db")).closeDb;
  expect(await company.bootstrapDefaultCompany()).toBe(true);
  expect(await company.bootstrapDefaultCompany()).toBe(false);
});
afterAll(() => closeDb?.());

describe("default company and admin", () => {
  it("signs in as Admin/Admin with the BABYBOO FASHION brand and can change the password", async () => {
    const agent = request.agent(app);
    const login = await agent.post("/api/auth/login").set({ "X-CSRF": "1" }).send({ email: "Admin", password: "Admin" });
    expect(login.status, JSON.stringify(login.body)).toBe(200);
    expect(login.body.memberships[0].name).toBe("BABYBOO FASHION");
    expect(login.body.memberships[0].role).toBe("owner");
    const brands = await agent.get("/api/brands");
    expect(brands.body.brands.map((b: any) => b.brand_name)).toEqual(["BABYBOO FASHION"]);
    const change = await agent
      .post("/api/auth/change-password")
      .set({ "X-CSRF": "1" })
      .send({ currentPassword: "Admin", newPassword: "A-Much-Better-Pass-42" });
    expect(change.status, JSON.stringify(change.body)).toBe(200);
    const again = await request(app).post("/api/auth/login").set({ "X-CSRF": "1" }).send({ email: "admin", password: "A-Much-Better-Pass-42" });
    expect(again.status).toBe(200);
  });
});
