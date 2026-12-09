// @effect-diagnostics nodeBuiltinImport:off -- the hostname names the computer on the platform, as the app's own sign-in does.
/**
 * `zharf-code remote`: remote control from the terminal, for a computer with no screen as much as
 * one with: sign in with Zharf, turn it on or off, and see whether this computer is online
 * (zharf-platform docs/remote-control.md). The running server follows the settings file.
 */
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import * as CliError from "effect/cli/CliError";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as GlobalFlag from "effect/cli/GlobalFlag";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeOS from "node:os";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import { ZHARF_AGENTS } from "../zharf/ZharfAgents.ts";
import * as ZharfPlatform from "../zharf/ZharfPlatform.ts";
import * as ZharfSignIn from "../zharf/ZharfSignIn.ts";
import { REMOTE_STATUS_FILE, RemoteStatusFile } from "../zharf/remote/RemoteStatus.ts";
import { authLocationFlags, type CliAuthLocationFlags, resolveCliAuthConfig } from "./config.ts";

const jsonFlag = Flag.Boolean("json").pipe(
  Flag.withDescription("Print JSON instead of text."),
  Flag.withDefault(false),
);

/** The settings, the secret store and the platform, as the server has them, from this process. */
const withServer = Effect.fn("zharfRemote.withServer")(function* <A, E, R>(
  flags: CliAuthLocationFlags,
  run: Effect.Effect<A, E, R>,
) {
  const logLevel = yield* GlobalFlag.LogLevel;
  const config = yield* resolveCliAuthConfig(flags, logLevel, { quietLogs: true });
  return yield* run.pipe(
    Effect.provide(
      Layer.mergeAll(ServerSecretStore.layer, FetchHttpClient.layer).pipe(
        Layer.provideMerge(
          ServerSettings.layer.pipe(
            Layer.provide(
              Layer.mergeAll(
                ServerSecretStore.layer,
                SqlitePersistence.layerCliConfig,
                ManagedPolicy.layer,
              ),
            ),
          ),
        ),
        Layer.provideMerge(ServerConfig.layer(config)),
        Layer.provide(Layer.succeed(References.MinimumLogLevel, "Error")),
      ),
    ),
  );
});

/** The platform key the Zharf agents use, or null when signed out. */
const signedInKey = Effect.fn("zharfRemote.signedInKey")(function* () {
  const settings = yield* (yield* ServerSettings.ServerSettingsService).getSettings;
  for (const agent of ZHARF_AGENTS) {
    const value = settings.providerInstances[agent.instanceId]?.environment?.find(
      (variable) => variable.name === agent.keyVariable,
    )?.value;
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
});

const decodeStatusFile = Schema.decodeEffect(Schema.fromJsonString(RemoteStatusFile));

/** What the running server last wrote about its line to the platform, if it wrote anything. */
const readLine = Effect.fn("zharfRemote.readLine")(function* () {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const text = yield* fs
    .readFileString(path.join(stateDir, REMOTE_STATUS_FILE))
    .pipe(Effect.orElseSucceed(() => ""));
  if (!text) return Option.none<RemoteStatusFile>();
  return yield* decodeStatusFile(text).pipe(Effect.option);
});

const StatusReport = Schema.Struct({
  enabled: Schema.Boolean,
  signedIn: Schema.Boolean,
  platform: Schema.String,
  line: Schema.NullOr(RemoteStatusFile),
});
const encodeReport = Schema.encodeEffect(Schema.fromJsonString(StatusReport));

const statusCommand = Command.make("status", { ...authLocationFlags, json: jsonFlag }).pipe(
  Command.withDescription(
    "Show whether remote control is on, whether Zharf is signed in, and whether this computer is online.",
  ),
  Command.withHandler((flags) =>
    withServer(
      flags,
      Effect.gen(function* () {
        const settings = yield* (yield* ServerSettings.ServerSettingsService).getSettings;
        const key = yield* signedInKey();
        const line = yield* readLine();
        const platform = ZharfPlatform.platformUrl(yield* HostProcess.Environment);
        const report = {
          enabled: settings.zharfRemoteControl,
          signedIn: key !== null,
          platform,
          line: Option.getOrNull(line),
        };
        if (flags.json) {
          yield* Console.log(yield* encodeReport(report));
          return;
        }
        yield* Console.log(`Remote control  ${report.enabled ? "on" : "off"}`);
        yield* Console.log(`Zharf sign-in   ${report.signedIn ? "signed in" : "not signed in"}`);
        const state = Option.match(line, {
          onNone: () => "no running Zharf Code has reported yet",
          onSome: (value) =>
            `${value.state}${value.detail ? ` (${value.detail})` : ""}, as of ${value.at}`,
        });
        yield* Console.log(`This computer   ${state}`);
        if (!report.signedIn) {
          yield* Console.log("\nSign in first: `zharf-code remote login`.");
        } else if (!report.enabled) {
          yield* Console.log("\nTurn it on: `zharf-code remote on`.");
        } else {
          yield* Console.log(`\nDrive it from ${platform}/code/remote or the Zharf phone app.`);
        }
      }),
    ),
  ),
);

const setEnabled = (enabled: boolean) =>
  Command.make(enabled ? "on" : "off", authLocationFlags).pipe(
    Command.withDescription(
      enabled
        ? "Turn remote control on: this computer connects out to platform.zharf.ai while Zharf Code runs."
        : "Turn remote control off: this computer leaves platform.zharf.ai, and nothing can drive it from afar.",
    ),
    Command.withHandler((flags) =>
      withServer(
        flags,
        Effect.gen(function* () {
          const settings = yield* ServerSettings.ServerSettingsService;
          yield* settings.updateSettings({ zharfRemoteControl: enabled });
          if (!enabled) {
            yield* Console.log("Remote control is off.");
            return;
          }
          const key = yield* signedInKey();
          yield* Console.log(
            key === null
              ? "Remote control is on, but Zharf is not signed in here, so nothing connects yet. Run `zharf-code remote login`."
              : "Remote control is on. While Zharf Code runs, this computer shows at platform.zharf.ai/code/remote and in the Zharf phone apps.",
          );
        }),
      ),
    ),
  );

class RemoteLoginError extends Schema.TaggedError<RemoteLoginError>()("RemoteLoginError", {
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

const loginCommand = Command.make("login", {
  ...authLocationFlags,
  apiKey: Flag.Boolean("with-api-key").pipe(
    Flag.withDescription(
      "Read a key made at platform.zharf.ai/keys from standard input instead of signing in with the account. A key is always paid from the wallet.",
    ),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription(
    "Sign in with Zharf: approve this computer at platform.zharf.ai (your plan pays), or pass a key with --with-api-key.",
  ),
  Command.withHandler((flags) =>
    withServer(
      flags,
      Effect.gen(function* () {
        const platform = ZharfPlatform.platformUrl(yield* HostProcess.Environment);
        let key: string;
        if (flags.apiKey) {
          const stdio = yield* Stdio.Stdio;
          const text = yield* stdio.stdin.pipe(Stream.decodeText(), Stream.mkString);
          key = text.trim();
          if (!/^zk-[A-Za-z0-9_-]{10,}$/.test(key)) {
            const detail =
              "That is not a Zharf key. Make one at platform.zharf.ai/keys and pipe it in.";
            return yield* new CliError.UserError({
              cause: new RemoteLoginError({ detail }),
              userMessage: detail,
            });
          }
        } else {
          const name =
            NodeOS.hostname()
              .replace(/\.local$/, "")
              .slice(0, 60) || "computer";
          const device = yield* ZharfPlatform.startDevice(platform, name);
          yield* Console.log(
            `Open ${device.verification_uri_complete ?? device.verification_uri} and approve the code ${device.user_code}.\nWaiting…`,
          );
          key = yield* ZharfPlatform.awaitDeviceKey(platform, device);
        }
        const before = yield* signedInKey();
        yield* ZharfSignIn.save(key);
        yield* Console.log(
          flags.apiKey
            ? "Signed in with the API key. Its calls are paid from your wallet."
            : "Signed in with your Zharf account. Your plan pays first.",
        );
        // The settings file does not change when one stored key replaces another.
        if (before !== null && before !== key) {
          yield* Console.log("If Zharf Code is running, restart it to use the new sign-in.");
        }
        const settings = yield* (yield* ServerSettings.ServerSettingsService).getSettings;
        if (!settings.zharfRemoteControl) {
          yield* Console.log("Remote control is off: `zharf-code remote on` turns it on.");
        }
      }).pipe(
        Effect.catchTags({
          ZharfPlatformError: (error) =>
            Effect.fail(new CliError.UserError({ cause: error, userMessage: error.detail })),
        }),
      ),
    ),
  ),
);

export const remoteCommand = Command.make("remote").pipe(
  Command.withDescription(
    "Remote control: drive this computer's threads from platform.zharf.ai and the Zharf phone apps.",
  ),
  Command.withSubcommands([statusCommand, setEnabled(true), setEnabled(false), loginCommand]),
);
