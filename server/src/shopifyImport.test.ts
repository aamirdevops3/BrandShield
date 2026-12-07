import request from "supertest";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { extractShopifyImages, parseCsv } from "./services/shopifyImport";

const CSV = [
  "Handle,Title,Body (HTML),Vendor,Type,Variant SKU,Image Src,Image Position,Image Alt Text,Status",
  'cotton-romper,"Cotton Romper","<p>Soft, \n""organic"" cotton</p>",Babyboo,Rompers,\'BB-1,https://cdn.shopify.com/s/a.jpg?v=1,1,Front,active',
  "cotton-romper,,,,,BB-2,https://cdn.shopify.com/s/b.jpg,2,Back,",
  "cotton-romper,,,,,BB-3,https://cdn.shopify.com/s/b.jpg?v=9,2,Back dup,",
  "old-hat,Old Hat,,Babyboo,Hats,BB-9,https://cdn.shopify.com/s/c.jpg,1,,archived",
  "no-image,No Image,,Babyboo,Hats,BB-10,,,,active",
].join("\r\n");

describe("shopify csv", () => {
  it("parses quoted multi-line fields", () => {
    const rows = parseCsv(CSV);
    expect(rows[1][2]).toContain('"organic"');
    expect(rows).toHaveLength(6);
  });

  it("extracts one entry per unique image and skips archived/no-image rows", () => {
    const images = extractShopifyImages(CSV, "https://babyboofashion.com/");
    expect(images.map((i) => i.title)).toEqual(["Cotton Romper", "Cotton Romper (image 2)"]);
    expect(images[0].sku).toBe("BB-1");
    expect(images[0].collection).toBe("Rompers");
    expect(images[0].pageUrl).toBe("https://babyboofashion.com/products/cotton-romper");
    expect(images[0].description).toContain("organic");
  });

  it("rejects files that are not Shopify exports", () => {
    expect(() => extractShopifyImages("a,b\n1,2", "https://x.test")).toThrow(/Shopify product export/);
  });
});

describe("shopify import endpoint", () => {
  let app: import("express").Express;
  let closeDb: () => void;
  const agent = () => request.agent(app);

  beforeAll(async () => {
    vi.stubEnv("SINGLE_COMPANY", "true");
    vi.resetModules();
    const png = await sharp({ create: { width: 200, height: 200, channels: 3, background: { r: 200, g: 80, b: 90 } } })
      .composite([{ input: Buffer.from('<svg width="100" height="100"><rect width="100" height="100" fill="#123"/></svg>'), top: 20, left: 30 }])
      .png()
      .toBuffer();
    const other = await sharp({ create: { width: 200, height: 200, channels: 3, background: { r: 10, g: 200, b: 90 } } }).png().toBuffer();
    vi.doMock("./services/safeFetch", () => ({
      fetchPublic: async (url: string) => ({
        status: 200,
        finalUrl: url,
        contentType: "image/png",
        buffer: url.includes("a.jpg") ? png : other,
        truncated: false,
      }),
    }));
    await (await import("./services/company")).bootstrapDefaultCompany();
    app = (await import("./app")).createApp();
    closeDb = (await import("./db")).closeDb;
  });
  afterAll(() => closeDb?.());

  it("imports images in the background, then skips them on re-import", async () => {
    const a = agent();
    const login = await a.post("/api/auth/login").set({ "X-CSRF": "1" }).send({ email: "Admin", password: "Admin" });
    expect(login.status).toBe(200);
    const brands = await a.get("/api/brands");
    const brandId = brands.body.brands[0].id;

    const run = async () => {
      const start = await a
        .post("/api/assets/import/shopify")
        .set({ "X-CSRF": "1" })
        .field("brandId", brandId)
        .field("storeUrl", "https://babyboofashion.com")
        .attach("file", Buffer.from(CSV), "products_export.csv");
      expect(start.status, JSON.stringify(start.body)).toBe(202);
      for (let i = 0; i < 50; i += 1) {
        const poll = await a.get(`/api/assets/import/${start.body.job.id}`);
        if (poll.body.job.status !== "running") return poll.body.job;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error("import did not finish");
    };

    const first = await run();
    expect(first).toMatchObject({ status: "completed", total: 2, imported: 2, failed: 0 });
    const assets = await a.get("/api/assets");
    expect(assets.body.assets.map((x: any) => x.title).sort()).toEqual(["Cotton Romper", "Cotton Romper (image 2)"]);

    const second = await run();
    expect(second).toMatchObject({ status: "completed", imported: 0, skippedExisting: 2 });
  });
});
