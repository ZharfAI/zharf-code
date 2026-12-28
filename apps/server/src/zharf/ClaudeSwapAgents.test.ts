import * as NodeServices from "@effect/platform-node/NodeServices";
import { it as effectIt } from "@effect/vitest";
import type { ProviderInstanceConfig } from "@t3tools/contracts/providerInstance";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { SpawnExecutableResolution } from "@t3tools/shared/shell";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { describe, expect } from "vite-plus/test";

import * as ServerConfig from "../config.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import * as ClaudeSwapAgents from "./ClaudeSwapAgents.ts";

const CSWAP = "/opt/my tools/cswap";

const registry = JSON.stringify({
  activeAccountNumber: 5,
  sequence: [8, 5],
  accounts: {
    "5": { email: "work@example.com", uuid: "a", organizationName: null },
    "8": { email: "home@example.com", uuid: "b" },
    "9": { email: "spare@example.com", disabled: true },
  },
});

const layer = (input: { readonly cswap?: string | undefined } = {}) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fileSystem.makeTempDirectoryScoped({ prefix: "claude-swap-" });
      yield* fileSystem.writeFileString(path.join(root, "sequence.json"), registry);
      return Layer.mergeAll(
        ServerConfig.layerTest(process.cwd(), { prefix: "claude-swap-agents-" }),
        ServerSettingsService.layerTest(),
        Layer.succeed(HostProcess.Environment, { ZHARF_CODE_CLAUDE_SWAP_DIR: root }),
        Layer.succeed(HostProcess.Platform, "darwin"),
        Layer.succeed(SpawnExecutableResolution, (command: string) =>
          command === "cswap" ? input.cswap : undefined,
        ),
      );
    }),
  ).pipe(Layer.provideMerge(NodeServices.layer));

const instances = Effect.gen(function* () {
  const settings = yield* ServerSettingsService;
  return (yield* settings.getSettings).providerInstances;
});

const binaryPath = (instance: ProviderInstanceConfig | undefined) =>
  (instance?.config as { binaryPath?: string } | undefined)?.binaryPath;

describe("readClaudeSwapAccounts", () => {
  effectIt.effect("lists the accounts in cswap's order, unlisted ones last", () =>
    Effect.gen(function* () {
      const accounts = yield* ClaudeSwapAgents.readClaudeSwapAccounts(registry);
      expect(accounts).toEqual([
        { number: "8", email: "home@example.com", disabled: false },
        { number: "5", email: "work@example.com", disabled: false },
        { number: "9", email: "spare@example.com", disabled: true },
      ]);
    }),
  );
});

describe("claudeSwapScript", () => {
  effectIt("hands every argument to `cswap run`, quoting the cswap path", () => {
    expect(ClaudeSwapAgents.claudeSwapScript("/it's/cswap", "8")).toBe(
      `#!/bin/sh\n# Zharf Code: Claude Code as claude-swap account 8.\nexec '/it'\\''s/cswap' run 8 -- "$@"\n`,
    );
  });
});

describe("seedClaudeSwapAgents", () => {
  effectIt.effect("adds one Claude agent per account, launching through cswap", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      yield* ClaudeSwapAgents.seedClaudeSwapAgents();
      const seeded = yield* instances;

      const home = seeded[ClaudeSwapAgents.claudeSwapInstanceId("8")];
      expect(home?.driver).toBe("claudeAgent");
      expect(home?.displayName).toBe("Claude (home@example.com)");
      expect(home?.enabled).toBe(true);
      expect(yield* fileSystem.readFileString(binaryPath(home)!)).toBe(
        ClaudeSwapAgents.claudeSwapScript(CSWAP, "8"),
      );
      expect(((yield* fileSystem.stat(binaryPath(home)!)).mode & 0o111) !== 0).toBe(true);
      expect(seeded[ClaudeSwapAgents.claudeSwapInstanceId("5")]?.enabled).toBe(true);
      // An account held out of cswap's rotation is added turned off.
      expect(seeded[ClaudeSwapAgents.claudeSwapInstanceId("9")]?.enabled).toBe(false);
    }).pipe(Effect.provide(layer({ cswap: CSWAP })), Effect.scoped),
  );

  effectIt.effect("keeps the user's name and switch, and a removed agent stays removed", () =>
    Effect.gen(function* () {
      const settings = yield* ServerSettingsService;
      yield* ClaudeSwapAgents.seedClaudeSwapAgents();
      const home = ClaudeSwapAgents.claudeSwapInstanceId("8");
      const work = ClaudeSwapAgents.claudeSwapInstanceId("5");
      yield* settings.updateProviderInstance({
        operation: "upsert",
        instanceId: home,
        instance: { ...(yield* instances)[home]!, displayName: "Home", enabled: false },
      });
      yield* settings.updateProviderInstance({ operation: "remove", instanceId: work });

      yield* ClaudeSwapAgents.seedClaudeSwapAgents();

      const after = yield* instances;
      expect(after[work]).toBeUndefined();
      expect(after[home]?.displayName).toBe("Home");
      expect(after[home]?.enabled).toBe(false);
    }).pipe(Effect.provide(layer({ cswap: CSWAP })), Effect.scoped),
  );

  effectIt.effect("adds nothing when cswap is not on PATH", () =>
    Effect.gen(function* () {
      yield* ClaudeSwapAgents.seedClaudeSwapAgents();
      expect(yield* instances).toEqual({});
    }).pipe(Effect.provide(layer()), Effect.scoped),
  );
});
