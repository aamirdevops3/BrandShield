import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { compareStructure } from "./lib/structural";

async function image(draw: (x: number, y: number) => [number, number, number]): Promise<Buffer> {
  const size = 64;
  const data = Buffer.alloc(size * size * 3);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) data.set(draw(x, y), (y * size + x) * 3);
  }
  return sharp(data, { raw: { width: size, height: size, channels: 3 } }).png().toBuffer();
}

describe("compareStructure", () => {
  it("accepts the same picture, even resized", async () => {
    const original = await image((x, y) => (x > 20 && x < 44 && y > 8 ? [40, 30, 30] : [220, 220, 225]));
    const resized = await sharp(original).resize(32, 32).jpeg().toBuffer();
    expect((await compareStructure(original, resized)).ok).toBe(true);
  });

  it("rejects a different picture that has a similar average look", async () => {
    const dressOnPale = await image((x, y) => (x > 20 && x < 44 && y > 8 ? [40, 30, 30] : [220, 220, 225]));
    const patternedOnPale = await image((x, y) => ((x + y) % 8 < 4 && x > 10 && x < 54 ? [150, 100, 60] : [235, 225, 220]));
    expect((await compareStructure(dressOnPale, patternedOnPale)).ok).toBe(false);
  });
});
