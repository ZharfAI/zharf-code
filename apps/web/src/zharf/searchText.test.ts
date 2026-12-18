import { describe, expect, it } from "vite-plus/test";

import { normalizeSearchText } from "../lib/utils";

// Upstream dropped lib/utils.test.ts in T3 Code 0.1.16; the Persian half of the search lives here.
describe("normalizeSearchText", () => {
  it("matches Persian typed with a half-space, a space, or Arabic yeh and kaf", () => {
    const target = normalizeSearchText("پیش‌نمایش کلیدها");
    expect(normalizeSearchText("پیش نمایش")).toBe("پیش نمایش");
    expect(target.includes(normalizeSearchText("پیش نمایش"))).toBe(true);
    expect(target.includes(normalizeSearchText("پيش‌نمايش كليدها"))).toBe(true);
  });

  it("still folds English case, accents and spacing", () => {
    expect(normalizeSearchText("  Café   SETTINGS ")).toBe("cafe settings");
  });
});
