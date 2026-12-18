import { describe, expect, it } from "vite-plus/test";

import {
  clerkFrontendApiHostnameFromPublishableKey,
  clerkFrontendApiUrlFromPublishableKey,
} from "./relayAuth.ts";

const clerkPublishableKey = (hostname: string): string => `pk_test_${btoa(`${hostname}$`)}`;

describe("Clerk relay auth", () => {
  it("derives a custom Frontend API hostname from a Clerk publishable key", () => {
    expect(
      clerkFrontendApiHostnameFromPublishableKey(clerkPublishableKey("accounts.zharf.ai")),
    ).toBe("accounts.zharf.ai");
    expect(clerkFrontendApiUrlFromPublishableKey(clerkPublishableKey("accounts.zharf.ai"))).toBe(
      "https://accounts.zharf.ai",
    );
  });
});
