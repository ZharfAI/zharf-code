// Zharf Code's releases moved from <upstream>-zharf.N (the last was 0.1.13-zharf.2) to its own
// numbers from 1.0.0 (zharf/README.md). An app and a server from either side of that change must
// still order each other the right way round.
import { compareSemverVersions } from "@t3tools/shared/semver";
import { describe, expect, it, vi } from "vite-plus/test";

const branding = vi.hoisted(() => ({ APP_VERSION: "1.0.0" }));
vi.mock("../branding", () => branding);

import { resolveVersionMismatch } from "../versionSkew";

describe("Zharf Code versions", () => {
  it("sorts 1.0.0 above the old -zharf.N releases", () => {
    expect(compareSemverVersions("1.0.0", "0.1.13-zharf.2")).toBeGreaterThan(0);
    expect(compareSemverVersions("0.1.13-zharf.2", "1.0.0")).toBeLessThan(0);
    expect(compareSemverVersions("1.0.1", "1.0.0")).toBeGreaterThan(0);
  });

  it("asks a 0.1.13-zharf.2 server to catch up with a 1.0.0 app", () => {
    expect(resolveVersionMismatch("0.1.13-zharf.2")).toMatchObject({
      clientVersion: "1.0.0",
      serverVersion: "0.1.13-zharf.2",
    });
  });

  it("lets a 1.0.0 server serve an app that has not updated yet", () => {
    expect(resolveVersionMismatch("1.0.0", "0.1.13-zharf.2")).toBeNull();
    expect(resolveVersionMismatch("1.0.0")).toBeNull();
  });
});
