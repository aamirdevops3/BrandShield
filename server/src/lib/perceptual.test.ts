import { describe, expect, it } from "vitest";
import {
  comparePerceptual,
  hammingDistanceHex,
  popcount64,
  type ImageFeatures,
} from "../lib/perceptual";

function features(overrides: Partial<ImageFeatures> = {}): ImageFeatures {
  return {
    dhash: "0f0f0f0f0f0f0f0f",
    ahash: "f0f0f0f0f0f0f0f0",
    avgColor: { r: 120, g: 140, b: 110 },
    width: 900,
    height: 1100,
    ...overrides,
  };
}

describe("perceptual hashing", () => {
  it("counts the bits in a 64-bit value", () => {
    expect(popcount64(0n)).toBe(0);
    expect(popcount64(1n)).toBe(1);
    expect(popcount64(0xffffffffffffffffn)).toBe(64);
    expect(popcount64(0b1011n)).toBe(3);
  });

  it("returns zero distance for identical hashes and 64 for opposite hashes", () => {
    expect(hammingDistanceHex("abcdef0123456789", "abcdef0123456789")).toBe(0);
    expect(hammingDistanceHex("0000000000000000", "ffffffffffffffff")).toBe(64);
  });

  it("scores identical images at 100 and high priority", () => {
    const result = comparePerceptual(features(), features());
    expect(result.score).toBe(100);
    expect(result.priority).toBe("high");
    expect(result.signals).toHaveLength(4);
    expect(result.modelVersion).toContain("brandshield-perceptual");
  });

  it("scores transformed images below identical images but above unrelated ones", () => {
    const source = features();
    const transformed = features({ dhash: "0f0f0f0f0f0f0f0e", ahash: "f0f0f0f0f0f0f0e0" });
    const unrelated = features({
      dhash: "aaaaaaaaaaaaaaaa",
      ahash: "5555555555555555",
      avgColor: { r: 20, g: 30, b: 200 },
      width: 900,
      height: 500,
    });
    const near = comparePerceptual(source, transformed);
    const far = comparePerceptual(source, unrelated);
    expect(near.score).toBeGreaterThan(far.score);
    expect(near.score).toBeGreaterThan(90);
    expect(far.priority).not.toBe("high");
  });

  it("applies tenant thresholds", () => {
    const comparison = comparePerceptual(features(), features({ dhash: "1f0f0f0f0f0f0f0f" }), {
      high: 99,
      medium: 60,
    });
    expect(["high", "medium", "low"]).toContain(comparison.priority);
    expect(comparison.thresholds.high).toBeGreaterThanOrEqual(99);
  });

  it("explains every signal with a human-readable value", () => {
    const result = comparePerceptual(features(), features());
    for (const signal of result.signals) {
      expect(signal.label.length).toBeGreaterThan(2);
      expect(signal.explanation.length).toBeGreaterThan(10);
      expect(signal.value.length).toBeGreaterThan(0);
      expect(signal.weight).toBeGreaterThan(0);
    }
  });
});
