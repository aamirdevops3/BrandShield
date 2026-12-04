import { describe, expect, it } from "vitest";
import { extractPageUrls } from "./services/shopifyImport";

describe("csv page urls", () => {
  it("uses a url-like header column", () => {
    const csv = "name,URL\nA,https://x.test/a\nB,https://x.test/b\nC,https://x.test/a\n";
    expect(extractPageUrls(csv)).toEqual(["https://x.test/a", "https://x.test/b"]);
  });
  it("works without a header and finds the url column", () => {
    expect(extractPageUrls("https://x.test/a\nhttps://x.test/b\n")).toEqual(["https://x.test/a", "https://x.test/b"]);
    expect(extractPageUrls("id,page\n1,https://x.test/a\n")).toEqual(["https://x.test/a"]);
  });
  it("returns nothing when there are no urls", () => {
    expect(extractPageUrls("a,b\n1,2\n")).toEqual([]);
  });
});
