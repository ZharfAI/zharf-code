// Zharf Code's own versions (1.0.0 up, zharf/README.md) against the thresholds upstream code
// compares the server's version with, which are in T3 Code's 0.x numbering.
import { describe, expect, it } from "vite-plus/test";

import { compareExactServiceVersions } from "../cloud/serviceProtocol.ts";

describe("Zharf Code versions in service checks", () => {
  it("orders 1.0.0 above the old -zharf.N releases", () => {
    expect(compareExactServiceVersions("1.0.0", "0.1.13-zharf.2")).toBe(1);
    expect(compareExactServiceVersions("0.1.13-zharf.2", "1.0.0")).toBe(-1);
    expect(compareExactServiceVersions("1.0.0", "1.0.0")).toBe(0);
  });

  it("passes the 0.1.0 threshold in serverOwnership.ts as 0.1.13 did", () => {
    expect(compareExactServiceVersions("1.0.0", "0.1.0")).toBeGreaterThanOrEqual(0);
    expect(compareExactServiceVersions("0.1.13-zharf.2", "0.1.0")).toBeGreaterThanOrEqual(0);
  });
});
