import { afterAll, beforeAll, describe, expect, it } from "vitest";

describe("postgres file store", () => {
  let storage: typeof import("./services/storage");
  let closeDb: () => Promise<void>;

  beforeAll(async () => {
    process.env.STORAGE_BACKEND = "postgres";
    storage = await import("./services/storage");
    closeDb = (await import("./db")).closeDb;
  });
  afterAll(async () => {
    delete process.env.STORAGE_BACKEND;
    await closeDb?.();
  });

  it("saves, reads, sizes, streams and removes a file", async () => {
    const key = "tenants/ten_x/evidence/a.txt";
    await storage.saveBuffer(key, Buffer.from("hello"));
    expect(await storage.fileExists(key)).toBe(true);
    expect(await storage.fileSize(key)).toBe(5);
    expect((await storage.readFile(key)).toString()).toBe("hello");
    const stream = await storage.openFileStream(key);
    const chunks: Buffer[] = [];
    for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
    expect(Buffer.concat(chunks).toString()).toBe("hello");
    await storage.saveBuffer(key, Buffer.from("changed"));
    expect((await storage.readFile(key)).toString()).toBe("changed");
    await storage.removeFile(key);
    expect(await storage.fileExists(key)).toBe(false);
  });

  it("falls back to the thumbnail when an original asset image is not stored", async () => {
    await storage.saveBuffer("tenants/ten_x/assets/ast_1/thumb-v1.webp", Buffer.from("thumb"));
    expect((await storage.readFile("tenants/ten_x/assets/ast_1/v1.webp")).toString()).toBe("thumb");
    expect(await storage.openFileStream("tenants/ten_x/assets/ast_2/v1.webp")).toBeNull();
  });
});
