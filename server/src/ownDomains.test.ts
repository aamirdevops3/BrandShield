import { describe, expect, it } from "vitest";
import { isOwnedUrl, normalizeDomain } from "./lib/ownDomains";

describe("own-domain matching", () => {
  const owned = ["babyboofashion.com"];

  it("normalises URLs, hosts and wildcards to a bare domain", () => {
    expect(normalizeDomain("https://www.BabyBooFashion.com/products/x?y=1")).toBe("babyboofashion.com");
    expect(normalizeDomain("babyboofashion.com")).toBe("babyboofashion.com");
    expect(normalizeDomain("*.babyboofashion.com")).toBe("babyboofashion.com");
    expect(normalizeDomain("")).toBe("");
    expect(normalizeDomain(null)).toBe("");
  });

  it("matches the owned domain and its subdomains", () => {
    expect(isOwnedUrl("https://babyboofashion.com/a", owned)).toBe(true);
    expect(isOwnedUrl("https://www.babyboofashion.com/a", owned)).toBe(true);
    expect(isOwnedUrl("https://eu.shop.babyboofashion.com/a", owned)).toBe(true);
  });

  it("does not match look-alike or unrelated domains", () => {
    expect(isOwnedUrl("https://babyboofashion.com.evil.example/a", owned)).toBe(false);
    expect(isOwnedUrl("https://notbabyboofashion.com/a", owned)).toBe(false);
    expect(isOwnedUrl("https://example.com/babyboofashion.com", owned)).toBe(false);
  });

  it("matches nothing when no domains are owned", () => {
    expect(isOwnedUrl("https://babyboofashion.com/a", [])).toBe(false);
    expect(isOwnedUrl(undefined, owned)).toBe(false);
  });
});
