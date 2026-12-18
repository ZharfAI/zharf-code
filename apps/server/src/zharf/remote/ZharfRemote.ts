// oxlint-disable effecttsgo/node-builtin-import -- a sha256 makes a resent "start" name the same thread.
/**
 * Remote control (zharf-platform docs/remote-control.md): the server's services for the plain-code
 * bridge and line. The limits live here: a remote client never gets full access.
 */
import {
  CommandId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  RuntimeRequestId,
  ThreadId,
  type OrchestrationV2ThreadShell,
  type RuntimeMode,
  type ServerSettings,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as NodeCrypto from "node:crypto";
import * as NodeOS from "node:os";

import packageJson from "../../../package.json" with { type: "json" };
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../config.ts";
import * as ThreadLaunchService from "../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ThreadMessageIntake from "../../orchestration-v2/ThreadMessageIntake.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import { forkParked } from "../../serverActivation.ts";
import * as ServerRuntimeStartup from "../../serverRuntimeStartup.ts";
import * as Settings from "../../serverSettings.ts";
import { subscribeOrchestrationV2Shell, subscribeOrchestrationV2Thread } from "../../ws.ts";
import { ZHARF_AGENTS } from "../ZharfAgents.ts";
import { platformUrl } from "../ZharfPlatform.ts";
import { RemoteBridge, RemoteRefusal } from "./RemoteBridge.ts";
import {
  RemoteLink,
  type RemoteCommand,
  type RemoteHostInfo,
  type RemoteLinkStatus,
} from "./RemoteLink.ts";
import { REMOTE_STATUS_FILE, type RemoteStatusFile } from "./RemoteStatus.ts";
import { providerDecision, REMOTE_RUNTIME_MODES } from "./RemoteMapping.ts";

const HOST_ID_SECRET = "zharf-remote-host-id";

type EffectR<T> = T extends Effect.Effect<infer _A, infer _E, infer R> ? R : never;
type StreamR<T> = T extends Stream.Stream<infer _A, infer _E, infer R> ? R : never;

const shellStream = () => Stream.unwrap(subscribeOrchestrationV2Shell({ omitIdleSubagents: true }));
const threadStream = (threadId: string, afterSequence: number | undefined) =>
  Stream.unwrap(
    subscribeOrchestrationV2Thread({
      threadId: ThreadId.make(threadId),
      ...(afterSequence === undefined ? {} : { afterSequence }),
    }),
  );

/** The decisions an approval offers, as RemoteMapping.ts shows them (its default when it names none). */
const offeredDecisions = Effect.fn("ZharfRemote.offeredDecisions")(function* (
  threadId: string,
  requestId: string,
) {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const projection = yield* threads.getThreadProjection(ThreadId.make(threadId));
  const item = projection.turnItems.find(
    (entry) => entry.type === "approval_request" && entry.requestId === requestId,
  );
  const options = item?.type === "approval_request" ? (item.options ?? []) : [];
  return options.length > 0
    ? options.map((option) => String(option.decision))
    : ["accept", "acceptForSession", "decline"];
});

/** A command that starts work waits until the server is ready, as the app's own do (ws.ts). */
const whenReady = Effect.fn("ZharfRemote.whenReady")(function* <A, E, R>(
  effect: Effect.Effect<A, E, R>,
) {
  const startup = yield* ServerRuntimeStartup.ServerRuntimeStartup;
  const context = yield* Effect.context<R>();
  return yield* startup.enqueueCommand(Effect.provide(effect, context));
});

/** Request kinds a remote client may answer (RemoteMapping.ts shows the rest as «روی کامپیوتر جواب دهید»). */
const REMOTE_REQUEST_KINDS = new Set([
  "command",
  "file-read",
  "file-change",
  "permission",
  "user_input",
]);

/** A UUID-shaped id that is always the same for the same client id. */
const idFrom = (clientId: string): string => {
  const hex = NodeCrypto.createHash("sha256").update(`zharf-remote:${clientId}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
};

const refuse = (code: string, message: string, messageFa: string) =>
  Effect.fail(new RemoteRefusal(code, message, messageFa));

const text = (value: unknown): string => (typeof value === "string" ? value : "");

const remoteMode = (value: unknown, fallback: RuntimeMode): RuntimeMode | null => {
  if (value === undefined || value === null) return fallback;
  return (REMOTE_RUNTIME_MODES as ReadonlyArray<string>).includes(String(value))
    ? (value as RuntimeMode)
    : null;
};

/** Plan mode («برنامه‌ی کار») or the default; null for anything else. */
const interactionModeOf = (value: unknown): "default" | "plan" | null =>
  value === "plan" || value === "default" ? value : null;

const modeNotAllowed = () =>
  refuse(
    "mode_not_allowed",
    "Full access can only be chosen on the computer itself.",
    "«دسترسی کامل» را فقط روی خود کامپیوتر می‌شود انتخاب کرد.",
  );

/**
 * One action from a remote client. Its command id comes from the client's id, so a resend is a
 * replay the orchestrator answers without doing the work again.
 */
const act = Effect.fn("ZharfRemote.act")(function* (
  command: RemoteCommand,
  shell: OrchestrationV2ThreadShell | null,
) {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const clientId = text(command.client_id);
  if (!clientId)
    return yield* refuse("bad_action", "An action needs a client_id.", "درخواست ناقص است.");
  const commandId = CommandId.make(`remote:${clientId}`);
  switch (command.action) {
    case "send": {
      if (!shell)
        return yield* refuse(
          "session_not_found",
          "No such session on this computer.",
          "این سشن روی این کامپیوتر پیدا نشد.",
        );
      const message = text(command.text);
      if (!message.trim())
        return yield* refuse("bad_action", "Write a message first.", "اول پیامی بنویسید.");
      const mode = command.mode === "queue" || command.mode === "steer" ? command.mode : "auto";
      const messageId = MessageId.make(`remote-${clientId}`);
      yield* whenReady(
        threads.sendToThread({
          projectId: shell.projectId,
          commandId,
          threadId: shell.id,
          messageId,
          text: message,
          attachments: [],
          mode,
          createdBy: "user",
          creationSource: "mobile",
        }),
      );
      return { message_id: messageId };
    }
    case "start": {
      const message = text(command.text);
      if (!message.trim())
        return yield* refuse(
          "bad_action",
          "Write what the agent should do.",
          "بنویسید ایجنت چه کار کند.",
        );
      const projectId = text(command.project_id);
      if (!projectId)
        return yield* refuse("project_not_found", "Pick a project.", "یک پروژه انتخاب کنید.");
      const runtimeMode = remoteMode(command.runtime_mode, "approval-required");
      if (runtimeMode === null) return yield* modeNotAllowed();
      const registry = yield* ProviderRegistry.ProviderRegistry;
      const providers = yield* registry.getProviders;
      const wanted = text(command.agent_id);
      const ready = providers.filter(
        (provider) => provider.enabled && provider.installed && provider.models.length > 0,
      );
      const agent =
        ready.find((provider) => provider.instanceId === wanted) ??
        (wanted
          ? undefined
          : (ready.find((provider) =>
              ZHARF_AGENTS.some((zharf) => zharf.instanceId === provider.instanceId),
            ) ?? ready[0]));
      if (!agent)
        return yield* refuse(
          "agent_unavailable",
          "That agent is not ready on this computer.",
          "این ایجنت روی این کامپیوتر آماده نیست.",
        );
      const model =
        text(command.model) ||
        agent.models.find((candidate) => candidate.isDefault)?.slug ||
        agent.models[0]!.slug;
      if (!agent.models.some((candidate) => candidate.slug === model)) {
        return yield* refuse(
          "agent_unavailable",
          "That model is not offered by this agent.",
          "این ایجنت این مدل را ندارد.",
        );
      }
      // From the client's id, so a resend that reaches the computer names the same thread.
      const threadId = ThreadId.make(idFrom(clientId));
      const workspaceStrategy = { type: "root" as const };
      const launches = yield* ThreadLaunchService.ThreadLaunchService;
      yield* whenReady(
        launches
          .checkWorktreeBase({ commandId, projectId: ProjectId.make(projectId), workspaceStrategy })
          .pipe(
            Effect.andThen(
              ThreadMessageIntake.launchThread({
                commandId,
                threadId,
                projectId: ProjectId.make(projectId),
                title: text(command.title).trim() || message.trim().split("\n")[0]!.slice(0, 80),
                generateTitle: !text(command.title).trim(),
                modelSelection: {
                  instanceId: ProviderInstanceId.make(agent.instanceId),
                  model,
                } as never,
                runtimeMode,
                interactionMode: interactionModeOf(command.interaction_mode) ?? "default",
                workspaceStrategy,
                initialMessage: {
                  messageId: MessageId.make(`remote-${clientId}`),
                  text: message,
                  attachments: [],
                },
                createdBy: "user",
                creationSource: "mobile",
              }),
            ),
          ),
      );
      return { session_id: threadId };
    }
    case "respond": {
      if (!shell)
        return yield* refuse(
          "session_not_found",
          "No such session on this computer.",
          "این سشن روی این کامپیوتر پیدا نشد.",
        );
      const requestId = text(command.request_id);
      const pending = shell.pendingRuntimeRequest;
      if (!requestId || pending?.id !== requestId) {
        // A resend of an answer already given: done, as the first one was.
        if (yield* threads.hasReceipt(commandId)) return {};
        return yield* refuse(
          "request_not_pending",
          "That request was already answered.",
          "به این درخواست قبلاً جواب داده شده است.",
        );
      }
      if (pending.userOnly === true || !REMOTE_REQUEST_KINDS.has(pending.kind)) {
        return yield* refuse(
          "answer_on_computer",
          "This request can only be answered on the computer.",
          "به این درخواست فقط روی خود کامپیوتر می‌شود جواب داد.",
        );
      }
      // A question takes answers, an approval one of the decisions it offered: never a wider one
      // (an «همیشه» the request did not offer would be a standing rule set from afar).
      const isQuestion = pending.kind === "user_input";
      const answers =
        isQuestion && typeof command.answers === "object" && command.answers !== null
          ? (command.answers as Record<string, unknown>)
          : undefined;
      const decision = isQuestion ? null : providerDecision(text(command.decision));
      const offered = isQuestion ? [] : yield* offeredDecisions(shell.id, requestId);
      if (isQuestion ? !answers : !decision || !offered.includes(decision))
        return yield* refuse(
          "bad_action",
          isQuestion ? "Answer the question." : "Pick one of the request's options.",
          isQuestion ? "به سؤال جواب بدهید." : "یکی از گزینه‌های همین درخواست را انتخاب کنید.",
        );
      yield* whenReady(
        ThreadMessageIntake.dispatchCommand(
          {
            type: "runtime-request.respond",
            commandId,
            threadId: shell.id,
            requestId: RuntimeRequestId.make(requestId),
            ...(decision ? { decision: decision as never } : {}),
            ...(answers ? { answers: answers as never } : {}),
          },
          { managesProviders: false },
        ),
      );
      return {};
    }
    case "stop": {
      if (!shell)
        return yield* refuse(
          "session_not_found",
          "No such session on this computer.",
          "این سشن روی این کامپیوتر پیدا نشد.",
        );
      if (shell.activeRunId === null) return {};
      yield* whenReady(
        threads.interruptThread({ projectId: shell.projectId, commandId, threadId: shell.id }),
      );
      return {};
    }
    case "set_mode": {
      if (!shell)
        return yield* refuse(
          "session_not_found",
          "No such session on this computer.",
          "این سشن روی این کامپیوتر پیدا نشد.",
        );
      // Either or both: how much the agent may do alone, and plan mode («برنامه‌ی کار») on or off.
      const interactionMode = interactionModeOf(command.interaction_mode);
      if (command.interaction_mode !== undefined && interactionMode === null) {
        return yield* refuse(
          "bad_action",
          "interaction_mode is default or plan.",
          "حالت درست نیست.",
        );
      }
      if (command.runtime_mode === undefined && interactionMode === null) {
        return yield* refuse("bad_action", "Name a mode to change.", "حالتی را انتخاب کنید.");
      }
      if (command.runtime_mode !== undefined) {
        const runtimeMode = remoteMode(command.runtime_mode, shell.runtimeMode);
        if (runtimeMode === null || runtimeMode === "full-access") return yield* modeNotAllowed();
        yield* whenReady(
          ThreadMessageIntake.dispatchCommand(
            { type: "thread.runtime-mode.set", commandId, threadId: shell.id, runtimeMode },
            { managesProviders: false },
          ),
        );
      }
      if (interactionMode !== null) {
        yield* whenReady(
          ThreadMessageIntake.dispatchCommand(
            {
              type: "thread.interaction-mode.set",
              // A second command of the same action: its own id, still the same on a resend.
              commandId: CommandId.make(`${commandId}:plan`),
              threadId: shell.id,
              interactionMode,
            },
            { managesProviders: false },
          ),
        );
      }
      return {};
    }
    case "set_model": {
      if (!shell)
        return yield* refuse(
          "session_not_found",
          "No such session on this computer.",
          "این سشن روی این کامپیوتر پیدا نشد.",
        );
      const model = text(command.model);
      const registry = yield* ProviderRegistry.ProviderRegistry;
      const agent = (yield* registry.getProviders).find(
        (provider) => provider.instanceId === shell.providerInstanceId,
      );
      if (!agent?.models.some((candidate) => candidate.slug === model)) {
        return yield* refuse(
          "agent_unavailable",
          "That model is not offered by this session's agent.",
          "ایجنتِ این سشن این مدل را ندارد.",
        );
      }
      yield* whenReady(
        ThreadMessageIntake.dispatchCommand(
          {
            type: "thread.model-selection.set",
            commandId,
            threadId: shell.id,
            modelSelection: { ...shell.modelSelection, model } as never,
          },
          { managesProviders: false },
        ),
      );
      return {};
    }
    default:
      return yield* refuse("bad_action", "Unknown action.", "این کار شناخته نشد.");
  }
});

const projection = Effect.fn("ZharfRemote.projection")(function* (threadId: string) {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  return yield* threads.getThreadProjection(ThreadId.make(threadId));
});

type Needs =
  | StreamR<ReturnType<typeof shellStream>>
  | StreamR<ReturnType<typeof threadStream>>
  | EffectR<ReturnType<typeof act>>
  | EffectR<ReturnType<typeof projection>>
  | ProviderRegistry.ProviderRegistry;

const hostInfo = (platform: NodeJS.Platform): RemoteHostInfo => ({
  name:
    NodeOS.hostname()
      .replace(/\.local$/i, "")
      .slice(0, 100) || "Computer",
  os: platform === "darwin" ? "mac" : platform === "win32" ? "windows" : "linux",
  app: "zharf-code",
  version: packageJson.version,
});

/** The platform key Zharf Code signed in with: the Zharf agents' own variable. */
const signedInKey = (settings: ServerSettings): string | null => {
  for (const agent of ZHARF_AGENTS) {
    const value = settings.providerInstances[agent.instanceId]?.environment?.find(
      (variable) => variable.name === agent.keyVariable,
    )?.value;
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
};

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const environment = yield* HostProcess.Environment;
    const platform = yield* HostProcess.Platform;
    if (environment.ZHARF_CODE_REMOTE === "off") return;
    const settings = yield* Settings.ServerSettingsService;
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    const registry = yield* ProviderRegistry.ProviderRegistry;
    const context = yield* Effect.context<Needs>();
    const runFork = Effect.runForkWith(context);
    const runPromise = Effect.runPromiseWith(context);
    const log = (message: string, detail?: Record<string, unknown>) =>
      runFork(Effect.logInfo(message, detail ?? {}));
    // For `zharf-code remote status`: the line's state, rewritten on every change.
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const fileSystem = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const statusPath = pathService.join(stateDir, REMOTE_STATUS_FILE);
    const writeStatus = (status: RemoteLinkStatus) => {
      const body: RemoteStatusFile = {
        state: status.state,
        ...("detail" in status && status.detail ? { detail: status.detail.slice(0, 300) } : {}),
        ...("code" in status ? { code: status.code } : {}),
        at: DateTime.formatIso(DateTime.nowUnsafe()),
      };
      runFork(
        fileSystem.writeFileString(statusPath, `${JSON.stringify(body)}\n`).pipe(Effect.ignore),
      );
    };

    const hostId = async (): Promise<string> => {
      const stored = await runPromise(
        secrets.get(HOST_ID_SECRET).pipe(Effect.orElseSucceed(() => Option.none<Uint8Array>())),
      );
      if (Option.isSome(stored)) {
        const id = new TextDecoder().decode(stored.value);
        if (/^[0-9a-f-]{36}$/.test(id)) return id;
      }
      const id = NodeCrypto.randomUUID();
      await runPromise(
        secrets.set(HOST_ID_SECRET, new TextEncoder().encode(id)).pipe(Effect.ignore),
      );
      return id;
    };

    const subscribe = <A, E>(
      stream: Stream.Stream<A, E, Needs>,
      onItem: (item: A) => void,
      onEnd: (error: unknown) => void,
    ) => {
      const fiber = runFork(
        stream.pipe(
          Stream.runForEach((item) => Effect.sync(() => onItem(item))),
          Effect.matchCause({
            onFailure: (cause) => onEnd(cause),
            onSuccess: () => onEnd("ended"),
          }),
        ),
      );
      return () => {
        runFork(Fiber.interrupt(fiber));
      };
    };

    let running: { key: string; link: RemoteLink; bridge: RemoteBridge } | null = null;

    const stop = async () => {
      const current = running;
      running = null;
      if (!current) return;
      current.bridge.stop();
      await current.link.stop();
      writeStatus({ state: "stopped" });
      log("remote control: off");
    };

    const start = async (key: string) => {
      const bridge = new RemoteBridge({
        subscribeShell: (onItem, onEnd) => subscribe(shellStream(), onItem, onEnd),
        subscribeThread: (threadId, after, onItem, onEnd) =>
          subscribe(threadStream(threadId, after), onItem, onEnd),
        subscribeProviders: (onChange) => {
          void runPromise(registry.getProviders).then(onChange, () => {});
          return subscribe(registry.streamChanges, onChange, () => {});
        },
        projection: (threadId) => runPromise(projection(threadId)),
        act: (command, shell) => runPromise(act(command, shell)),
        log,
      });
      const link = new RemoteLink({
        baseUrl: platformUrl(environment),
        key,
        hostId: await hostId(),
        info: hostInfo(platform),
        onHello: () => bridge.onHello(),
        onCommand: (command) => bridge.onCommand(command),
        onDisconnect: () => bridge.onDisconnect(),
        // Forgotten on another device: off here, and a new id when it is turned on again.
        onForgotten: () => {
          void stop().then(() =>
            runPromise(
              secrets
                .remove(HOST_ID_SECRET)
                .pipe(
                  Effect.ignore,
                  Effect.andThen(settings.updateSettings({ zharfRemoteControl: false })),
                  Effect.ignore,
                ),
            ),
          );
        },
        onStatus: (status) => {
          writeStatus(status);
          log(
            `remote control: ${status.state}`,
            "detail" in status ? { detail: status.detail } : {},
          );
        },
        log,
      });
      running = { key, link, bridge };
      bridge.start(link);
      link.start();
      log("remote control: on");
    };

    // On while the setting is on and Zharf is signed in; a new key (signing in again) restarts it.
    const apply = async (value: ServerSettings) => {
      const key = value.zharfRemoteControl ? signedInKey(value) : null;
      if (running && running.key === key) return;
      await stop();
      if (key) await start(key);
      // Said for `zharf-code remote status`, so an idle line is never mistaken for no server.
      else if (value.zharfRemoteControl)
        writeStatus({
          state: "refused",
          code: "not_signed_in",
          detail: "Zharf is not signed in here.",
        });
      else writeStatus({ state: "stopped" });
    };

    let applying: Promise<void> = Promise.resolve();
    const enqueueApply = (value: ServerSettings) => {
      applying = applying
        .then(() => apply(value))
        .catch((error: unknown) => {
          log("remote control: could not apply the setting", { error: String(error) });
        });
    };

    yield* Effect.addFinalizer(() => Effect.promise(() => stop()));
    yield* forkParked(
      Effect.gen(function* () {
        const changes = yield* settings.subscribeChanges;
        enqueueApply(yield* settings.getSettings.pipe(Effect.orDie));
        yield* Stream.runForEach(changes, (value) => Effect.sync(() => enqueueApply(value)));
      }).pipe(Effect.catchCause((cause) => Effect.logWarning("remote control stopped", { cause }))),
    );
  }),
);
