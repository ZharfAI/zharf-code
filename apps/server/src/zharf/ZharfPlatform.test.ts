import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { describe, expect } from "vite-plus/test";

import * as ZharfPlatform from "./ZharfPlatform.ts";

const BASE = "http://platform.test";

const DEVICE = {
  device_code: "device",
  user_code: "ABCD-EFGH",
  verification_uri: `${BASE}/device`,
  interval: 5,
  expires_in: 600,
};

/** A platform whose first `drops` connections never answer, as on a computer too busy to connect. */
const flaky = (drops: number, status = 200) => {
  const calls = { count: 0 };
  const client = HttpClient.make((request) =>
    Effect.suspend(() => {
      calls.count += 1;
      if (calls.count <= drops) {
        return Effect.fail(
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({
              request,
              description: "Connect Timeout Error",
            }),
          }),
        );
      }
      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          new Response(JSON.stringify(status === 200 ? DEVICE : { message: "nope" }), { status }),
        ),
      );
    }),
  );
  return { calls, client };
};

describe("ZharfPlatform", () => {
  it.live("starts the sign-in when the first connection never opened", () =>
    Effect.gen(function* () {
      const { calls, client } = flaky(1);
      const device = yield* ZharfPlatform.startDevice(BASE, "Test Mac").pipe(
        Effect.provideService(HttpClient.HttpClient, client),
      );
      expect(device.user_code).toBe("ABCD-EFGH");
      expect(calls.count).toBe(2);
    }),
  );

  it.live("says the platform is unreachable after three tries without a reply", () =>
    Effect.gen(function* () {
      const { calls, client } = flaky(3);
      const error = yield* ZharfPlatform.startDevice(BASE, "Test Mac").pipe(
        Effect.provideService(HttpClient.HttpClient, client),
        Effect.flip,
      );
      expect(error.detail).toBe(
        "Could not reach platform.zharf.ai. Check the connection and try again.",
      );
      expect(calls.count).toBe(3);
    }),
  );

  it.live("takes a reply as final, whatever its status", () =>
    Effect.gen(function* () {
      const { calls, client } = flaky(0, 500);
      const error = yield* ZharfPlatform.startDevice(BASE, "Test Mac").pipe(
        Effect.provideService(HttpClient.HttpClient, client),
        Effect.flip,
      );
      expect(error.detail).toBe("nope");
      expect(calls.count).toBe(1);
    }),
  );
});
