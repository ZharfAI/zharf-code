import { describe, expect, it } from "vite-plus/test";

import { cn, normalizeSearchText } from "./utils";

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

describe("cn", () => {
  it("keeps a background color next to a composer seam background image", () => {
    expect(cn("dark:before:bg-transparent dark:before:bg-composer-seam-below")).toBe(
      "dark:before:bg-transparent dark:before:bg-composer-seam-below",
    );
  });
});
