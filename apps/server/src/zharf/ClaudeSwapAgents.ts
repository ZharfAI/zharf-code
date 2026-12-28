/**
 * One Claude Code agent per claude-swap (`cswap`) account. Each agent launches through
 * `cswap run <account> --`, so cswap keeps choosing the profile and looking after the tokens
 * (zharf/README.md, "claude-swap accounts").
 */
import {
  ProviderDriverKind,
  type ProviderInstanceConfig,
  ProviderInstanceId,
} from "@t3tools/contracts/providerInstance";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { SpawnExecutableResolution } from "@t3tools/shared/shell";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as NodeUtil from "node:util";

import * as ServerConfig from "../config.ts";
import * as Settings from "../serverSettings.ts";

const CLAUDE_DRIVER = ProviderDriverKind.make("claudeAgent");

const SwapRegistry = Schema.fromJsonString(
  Schema.Struct({
    accounts: Schema.Record(
      Schema.String,
      Schema.Struct({ email: Schema.String, disabled: Schema.optional(Schema.Boolean) }),
    ),
    sequence: Schema.optional(Schema.Array(Schema.Union([Schema.Number, Schema.String]))),
  }),
);
const decodeSwapRegistry = Schema.decodeEffect(SwapRegistry);

export interface ClaudeSwapAccount {
  readonly number: string;
  readonly email: string;
  /** Held out of cswap's rotation; its agent starts turned off. */
  readonly disabled: boolean;
}

/** The accounts in cswap's `sequence.json`, in its own order. */
export const readClaudeSwapAccounts = Effect.fn("ClaudeSwapAgents.readAccounts")(function* (
  text: string,
) {
  const registry = yield* decodeSwapRegistry(text);
  const order = (registry.sequence ?? []).map(String);
  const rank = (number: string) => {
    const index = order.indexOf(number);
    return index < 0 ? order.length + Number(number) : index;
  };
  return Object.entries(registry.accounts)
    .filter(([number]) => /^\d+$/.test(number))
    .map(([number, account]): ClaudeSwapAccount => ({
      number,
      email: account.email,
      disabled: account.disabled === true,
    }))
    .toSorted((a, b) => rank(a.number) - rank(b.number));
});

export const claudeSwapInstanceId = (account: string) =>
  ProviderInstanceId.make(`claudeSwap${account}`);

const shellQuote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

export const claudeSwapScript = (cswap: string, account: string) =>
  `#!/bin/sh\n# Zharf Code: Claude Code as claude-swap account ${account}.\nexec ${shellQuote(cswap)} run ${account} -- "$@"\n`;

/** The agent as Zharf Code wants it; the user's name for it and whether it is on are kept. */
const claudeSwapInstance = (input: {
  readonly account: ClaudeSwapAccount;
  readonly binaryPath: string;
  readonly existing: ProviderInstanceConfig | undefined;
}): ProviderInstanceConfig => ({
  displayName: `Claude (${input.account.email})`,
  enabled: !input.account.disabled,
  ...input.existing,
  driver: CLAUDE_DRIVER,
  config: {
    ...(input.existing?.config as Record<string, unknown> | undefined),
    binaryPath: input.binaryPath,
  },
});

/** cswap keeps its data under XDG on Linux and in its legacy folder elsewhere (its paths.py). */
const claudeSwapRoot = Effect.fn("ClaudeSwapAgents.root")(function* () {
  const environment = yield* HostProcess.Environment;
  const home = yield* HostProcess.HomeDirectory;
  const path = yield* Path.Path;
  const override = environment.ZHARF_CODE_CLAUDE_SWAP_DIR?.trim();
  if (override) return override;
  if ((yield* HostProcess.Platform) === "linux") {
    const data = environment.XDG_DATA_HOME?.trim();
    return path.join(
      data && path.isAbsolute(data) ? data : path.join(home, ".local", "share"),
      "claude-swap",
    );
  }
  return path.join(home, ".claude-swap-backup");
});

const SeededAgents = Schema.fromJsonString(Schema.Struct({ seeded: Schema.Array(Schema.String) }));
const readSeeded = Schema.decodeUnknownEffect(SeededAgents);
const writeSeeded = Schema.encodeEffect(SeededAgents);

/**
 * Adds an agent for each cswap account not added before, and keeps the added ones launching
 * through cswap. One the user removed stays removed. Windows is left out: the Claude SDK cannot
 * launch a script there.
 */
export const seedClaudeSwapAgents = Effect.fn("ClaudeSwapAgents.seed")(function* () {
  const platform = yield* HostProcess.Platform;
  if (platform === "win32") return;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const registry = yield* fileSystem
    .readFileString(path.join(yield* claudeSwapRoot(), "sequence.json"))
    .pipe(Effect.option);
  if (Option.isNone(registry)) return;
  const accounts = yield* readClaudeSwapAccounts(registry.value);
  const resolve = yield* SpawnExecutableResolution;
  const environment = yield* HostProcess.Environment;
  const cswap = yield* Effect.promise(async () => resolve("cswap", platform, environment));
  if (accounts.length === 0 || cswap === undefined) return;

  const settings = yield* Settings.ServerSettingsService;
  const { baseDir, stateDir } = yield* ServerConfig.ServerConfig;
  const scriptDir = path.join(baseDir, "agents", "claude-swap");
  const markerPath = path.join(stateDir, "claude-swap-agents.json");
  const seeded = yield* fileSystem.readFileString(markerPath).pipe(
    Effect.flatMap(readSeeded),
    Effect.map((marker) => new Set<string>(marker.seeded)),
    Effect.orElseSucceed(() => new Set<string>()),
  );
  const seededBefore = seeded.size;
  const current = (yield* settings.getSettings).providerInstances;
  yield* fileSystem.makeDirectory(scriptDir, { recursive: true });
  for (const account of accounts) {
    const instanceId = claudeSwapInstanceId(account.number);
    const existing = current[instanceId];
    if (existing === undefined && seeded.has(instanceId)) continue;
    seeded.add(instanceId);
    const binaryPath = path.join(scriptDir, `claude-${account.number}`);
    const script = claudeSwapScript(cswap, account.number);
    const written = yield* fileSystem.readFileString(binaryPath).pipe(Effect.option);
    if (Option.getOrUndefined(written) !== script) {
      yield* fileSystem.writeFileString(binaryPath, script);
      yield* fileSystem.chmod(binaryPath, 0o755);
    }
    const next = claudeSwapInstance({ account, binaryPath, existing });
    if (existing !== undefined && NodeUtil.isDeepStrictEqual(existing, next)) continue;
    yield* settings.updateProviderInstance({ operation: "upsert", instanceId, instance: next });
  }
  if (seeded.size !== seededBefore) {
    const text = yield* writeSeeded({ seeded: [...seeded] });
    yield* fileSystem.writeFileString(markerPath, `${text}\n`);
  }
});

/** At server start, beside the Zharf agents; ZHARF_CODE_AGENTS=off leaves both out. */
export const startClaudeSwapAgents = Effect.fn("ClaudeSwapAgents.start")(function* () {
  if ((yield* Config.String("ZHARF_CODE_AGENTS").pipe(Config.withDefault(""))) === "off") return;
  yield* seedClaudeSwapAgents();
});
