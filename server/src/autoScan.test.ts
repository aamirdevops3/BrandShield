import { describe, expect, it } from "vitest";
import { nextAssetBatch } from "./services/scheduler";

const ids = ["a", "b", "c", "d", "e", "f", "g"];
const queryOf = (assetIds: string[]) => JSON.stringify({ assetIds });

describe("automatic scan batches", () => {
  it("starts at the beginning when there was no previous automatic run", () => {
    expect(nextAssetBatch(ids, undefined, 3)).toEqual(["a", "b", "c"]);
    expect(nextAssetBatch(ids, "not json", 3)).toEqual(["a", "b", "c"]);
  });

  it("continues after the last asset of the previous run", () => {
    expect(nextAssetBatch(ids, queryOf(["a", "b", "c"]), 3)).toEqual(["d", "e", "f"]);
  });

  it("wraps around so every asset is eventually covered", () => {
    const first = nextAssetBatch(ids, undefined, 3);
    const second = nextAssetBatch(ids, queryOf(first), 3);
    const third = nextAssetBatch(ids, queryOf(second), 3);
    expect(third).toEqual(["g", "a", "b"]);
    const covered = new Set([...first, ...second, ...third]);
    expect(covered.size).toBe(ids.length);
  });

  it("restarts from the beginning when the previous asset no longer exists", () => {
    expect(nextAssetBatch(ids, queryOf(["x", "deleted"]), 2)).toEqual(["a", "b"]);
  });

  it("never returns more assets than exist, or anything for an empty catalogue", () => {
    expect(nextAssetBatch(["a", "b"], undefined, 10)).toEqual(["a", "b"]);
    expect(nextAssetBatch([], undefined, 10)).toEqual([]);
  });
});
