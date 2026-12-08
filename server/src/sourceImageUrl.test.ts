import { describe, expect, it } from "vitest";
import { sourceImageUrl } from "./services/webDiscovery";

describe("sourceImageUrl", () => {
  it("returns the original public image address for URL imports", () => {
    expect(sourceImageUrl("csvurl:https://www.example.com/cdn/a.jpg?v=1")).toBe("https://www.example.com/cdn/a.jpg?v=1");
    expect(sourceImageUrl("csvurl:http://www.example.com/a.jpg")).toBe("http://www.example.com/a.jpg");
  });
  it("returns null for uploaded files and other names", () => {
    expect(sourceImageUrl("photo.jpg")).toBeNull();
    expect(sourceImageUrl("csvurl:ftp://x/y.jpg")).toBeNull();
    expect(sourceImageUrl(null)).toBeNull();
  });
});
