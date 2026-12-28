/**
 * Pictures, speech, music and video from the user's Zharf account. Each paid request is checked
 * in full (the caller, the files it reads, where it saves) before it is sent, since what the
 * platform makes is charged whether or not it can be saved here.
 */
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as HttpClient from "effect/http/HttpClient";

import * as ServerConfig from "../../../config.ts";
import { threadWorkspaceRoot } from "../../../project/threadWorkspaceRoot.ts";
import * as Settings from "../../../serverSettings.ts";
import { isWithinRoot } from "../../../workspace/KnownWorkspaces.ts";
import { signedInKey } from "../../../zharf/ZharfAgents.ts";
import * as ZharfPlatform from "../../../zharf/ZharfPlatform.ts";
import * as ZharfTools from "../../../zharf/ZharfTools.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { loadCaller } from "../../threadAccess.ts";
import { ZharfMediaToolkit } from "./tools.ts";

const WAIT = "10 minutes";
const MB = 1024 * 1024;

const refuse = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

const PICTURES: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};
const SOUNDS: Readonly<Record<string, string>> = {
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  ogg: "audio/ogg",
  opus: "audio/ogg",
  flac: "audio/flac",
  aac: "audio/aac",
  webm: "audio/webm",
  mp4: "video/mp4",
  mov: "video/quicktime",
};

export const layer = McpToolAccess.toLayer(
  ZharfMediaToolkit,
  Effect.gen(function* () {
    const http = yield* HttpClient.HttpClient;
    const settings = yield* Settings.ServerSettingsService;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { stateDir, attachmentsDir } = yield* ServerConfig.ServerConfig;
    const platform = ZharfPlatform.platformUrl(yield* HostProcess.Environment);
    const madeHere = path.join(stateDir, "zharf-media");

    const onPlatform = <A>(
      call: Effect.Effect<A, ZharfPlatform.ZharfPlatformError, HttpClient.HttpClient>,
    ) =>
      call.pipe(
        Effect.provideService(HttpClient.HttpClient, http),
        Effect.mapError(
          (error) =>
            new OrchestratorMcpFailure({ code: "orchestration_error", message: error.detail }),
        ),
      );

    const signedIn = Effect.gen(function* () {
      const current = yield* settings.getSettings.pipe(
        Effect.mapError(() => refuse("Could not read the settings.")),
      );
      if (!current.zharfMediaTools) {
        return yield* refuse("The user turned off picture, voice and video tools in Settings.");
      }
      const key = signedInKey(current);
      if (key === null) {
        return yield* refuse(
          "Zharf is not signed in here. The user can sign in under Settings → Providers.",
        );
      }
      return key;
    });

    /** Who asks, and where they may read and write. A thread that asks first for each step may not spend. */
    const paidCaller = Effect.gen(function* () {
      const key = yield* signedIn;
      const { caller, limits } = yield* loadCaller();
      if (caller === undefined) return yield* refuse("Only an agent in a thread can use this.");
      if (limits.runtimeMode === "approval-required" || limits.interactionMode === "plan") {
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message:
            "This spends the user's Zharf wallet, and their thread is in Supervised or Plan mode. Tell them what you would make; they can switch the thread's mode.",
        });
      }
      const root = yield* threadWorkspaceRoot(caller.id);
      if (root === undefined) return yield* refuse("This thread's folder was not found.");
      return { key, root, anywhere: limits.runtimeMode === "full-access", threadId: caller.id };
    });
    type PaidCaller = Effect.Success<typeof paidCaller>;

    /** The path with symlinks resolved, for as much of it as exists. */
    const realPath = (target: string): Effect.Effect<string> =>
      fileSystem.realPath(target).pipe(
        Effect.catch(() => {
          const parent = path.dirname(target);
          return parent === target
            ? Effect.succeed(target)
            : Effect.map(realPath(parent), (real) => path.join(real, path.basename(target)));
        }),
      );
    const isUnder = Effect.fn("ZharfMedia.isUnder")(function* (
      candidate: string,
      roots: ReadonlyArray<string>,
    ) {
      const real = yield* realPath(candidate);
      for (const root of roots) {
        if (isWithinRoot(path, real, yield* realPath(root))) return true;
      }
      return false;
    });

    /** A file of the thread's as the platform's tools take one: inside the message itself. */
    const readInput = Effect.fn("ZharfMedia.readInput")(function* (
      caller: PaidCaller,
      given: string,
      types: Readonly<Record<string, string>>,
      largest: number,
    ) {
      const target = path.resolve(caller.root, given);
      if (!caller.anywhere && !(yield* isUnder(target, [caller.root, attachmentsDir, madeHere]))) {
        return yield* refuse(`${given} is outside this thread's folder.`);
      }
      const type = types[path.extname(target).slice(1).toLowerCase()];
      if (type === undefined) {
        return yield* refuse(`${given} must be one of: ${Object.keys(types).join(", ")}.`);
      }
      const info = yield* fileSystem.stat(target).pipe(Effect.option);
      if (Option.isNone(info) || info.value.type !== "File") {
        return yield* refuse(`${given} was not found.`);
      }
      if (Number(info.value.size) > largest) {
        return yield* refuse(`${given} is larger than ${largest / MB} MB.`);
      }
      const bytes = yield* fileSystem
        .readFile(target)
        .pipe(Effect.mapError(() => refuse(`${given} could not be read.`)));
      return {
        size: bytes.length,
        ref: {
          download_url: `data:${type};base64,${Buffer.from(bytes).toString("base64")}`,
          file_id: path.basename(target),
          mime_type: type,
        },
      };
    });
    const readPicture = (caller: PaidCaller, given: string) =>
      readInput(caller, given, PICTURES, 10 * MB);

    /** Where the results go: a folder and the name they start with. Nothing is written yet. */
    const destination = Effect.fn("ZharfMedia.destination")(function* (
      caller: PaidCaller,
      saveTo: string | undefined,
      name: string,
    ) {
      if (saveTo === undefined) {
        const folder = path.join(madeHere, encodeURIComponent(caller.threadId).slice(0, 80));
        return { folder, name };
      }
      const target = path.resolve(caller.root, saveTo);
      const isFolder =
        /[\\/]$/u.test(saveTo) ||
        (yield* fileSystem.stat(target).pipe(
          Effect.map((info) => info.type === "Directory"),
          Effect.orElseSucceed(() => false),
        ));
      if (!caller.anywhere && !(yield* isUnder(target, [caller.root]))) {
        return yield* refuse("saveTo must be inside this thread's folder.");
      }
      return isFolder
        ? { folder: target, name }
        : { folder: path.dirname(target), name: path.basename(target, path.extname(target)) };
    });

    /** Writes a file under the first free name, so nothing already there is replaced. */
    const writeNew = Effect.fn("ZharfMedia.writeNew")(function* (
      to: { readonly folder: string; readonly name: string },
      extension: string,
      bytes: Uint8Array,
    ) {
      yield* fileSystem.makeDirectory(to.folder, { recursive: true });
      for (let number = 1; number < 1_000; number += 1) {
        const target = path.join(
          to.folder,
          `${to.name}${number === 1 ? "" : `-${number}`}.${extension}`,
        );
        const written = yield* fileSystem.writeFile(target, bytes, { flag: "wx" }).pipe(
          Effect.as(true),
          Effect.catchReason("PlatformError", "AlreadyExists", () => Effect.succeed(false)),
        );
        if (written) return target;
      }
      return yield* refuse("No free file name was left.");
    });

    /** Saves a finished request's files; what cannot be saved is given as its link, since it is paid. */
    const save = Effect.fn("ZharfMedia.save")(function* (
      work: ZharfTools.ZharfWork,
      to: { readonly folder: string; readonly name: string },
    ) {
      if (work.state === "running") {
        return {
          files: [],
          jobId: work.jobId,
          note: "Still being made, and charged. Call this tool again with only this jobId (and saveTo) to wait for it. Do not start it again.",
        };
      }
      const files: Array<string> = [];
      const lost: Array<string> = [];
      for (const url of ZharfTools.linksOf(work.data)) {
        yield* ZharfTools.downloadZharfFile(url).pipe(
          Effect.provideService(HttpClient.HttpClient, http),
          Effect.flatMap(({ bytes, extension }) => writeNew(to, extension, bytes)),
          Effect.match({
            onSuccess: (saved) => files.push(saved),
            onFailure: () => lost.push(url),
          }),
        );
      }
      const cost = work.data.cost_zharf;
      return {
        files,
        ...(typeof work.data.model === "string" ? { model: work.data.model } : {}),
        ...(typeof cost === "number" ? { costZharf: cost } : {}),
        ...(lost.length > 0
          ? {
              note: `Made and charged, but not saved here. Fetch within the hour: ${lost.join(" ")}`,
            }
          : files.length === 0
            ? { note: "The platform answered without a file." }
            : {}),
      };
    });

    const make = Effect.fn("ZharfMedia.make")(function* (
      caller: PaidCaller,
      to: { readonly folder: string; readonly name: string },
      tool: string,
      args: Readonly<Record<string, unknown>>,
    ) {
      const work = yield* onPlatform(
        ZharfTools.callZharfTool(platform, caller.key, tool, args).pipe(
          Effect.flatMap((first) => ZharfTools.awaitZharfWork(platform, caller.key, first, WAIT)),
        ),
      );
      return yield* save(work, to);
    });

    /** Video and music: a new request, or more waiting for one that was still running. */
    const makeClip = Effect.fn("ZharfMedia.makeClip")(function* (
      tool: "generate_video" | "generate_music",
      input: {
        readonly jobId?: string;
        readonly model?: string;
        readonly prompt?: string;
        readonly seconds?: number;
        readonly saveTo?: string;
      },
      rest: (caller: PaidCaller) => Effect.Effect<Record<string, unknown>, OrchestratorMcpFailure>,
    ) {
      const caller = yield* paidCaller;
      const to = yield* destination(
        caller,
        input.saveTo,
        tool === "generate_video" ? "video" : "music",
      );
      if (input.jobId !== undefined) {
        const work = yield* onPlatform(
          ZharfTools.awaitZharfWork(platform, caller.key, { jobId: input.jobId }, WAIT),
        );
        return yield* save(work, to);
      }
      if (input.model === undefined || input.prompt === undefined) {
        return yield* refuse("Send model (from zharf_media_models) and prompt, or a jobId.");
      }
      return yield* make(caller, to, tool, {
        model: input.model,
        prompt: input.prompt,
        ...(input.seconds === undefined ? {} : { duration_seconds: input.seconds }),
        ...(yield* rest(caller)),
      });
    });

    return {
      zharf_media_models: McpToolAccess.readsAsCaller((input) =>
        Effect.gen(function* () {
          const key = yield* signedIn;
          const { data } = yield* onPlatform(
            ZharfTools.callZharfTool(platform, key, "list_models", {
              kind: input.kind,
              limit: 25,
              ...(input.query === undefined ? {} : { query: input.query }),
            }),
          );
          return { models: data.models ?? data };
        }),
      ),
      zharf_media_recent: McpToolAccess.readsAsCaller(() =>
        Effect.gen(function* () {
          const key = yield* signedIn;
          const { data } = yield* onPlatform(
            ZharfTools.callZharfTool(platform, key, "recent_creations", { limit: 10 }),
          );
          return { recent: data };
        }),
      ),
      zharf_make_image: McpToolAccess.actsAsCaller((input) =>
        Effect.gen(function* () {
          const caller = yield* paidCaller;
          const to = yield* destination(caller, input.saveTo, "image");
          const pictures = yield* Effect.forEach(input.images ?? [], (given) =>
            readPicture(caller, given),
          );
          if (pictures.reduce((total, { size }) => total + size, 0) > 20 * MB) {
            return yield* refuse("The pictures together are larger than 20 MB.");
          }
          return yield* make(caller, to, pictures.length > 0 ? "edit_image" : "generate_image", {
            prompt: input.prompt,
            ...(pictures.length > 0 ? { images: pictures.map(({ ref }) => ref) } : {}),
            ...(input.model === undefined ? {} : { model: input.model }),
            ...(input.aspectRatio === undefined ? {} : { aspect_ratio: input.aspectRatio }),
            ...(input.resolution === undefined ? {} : { resolution: input.resolution }),
            ...(input.count === undefined ? {} : { n: input.count }),
          });
        }),
      ),
      zharf_make_speech: McpToolAccess.actsAsCaller((input) =>
        Effect.gen(function* () {
          const caller = yield* paidCaller;
          const to = yield* destination(caller, input.saveTo, "speech");
          return yield* make(caller, to, "text_to_speech", {
            input: input.text,
            ...(input.voice === undefined ? {} : { voice: input.voice }),
            ...(input.model === undefined ? {} : { model: input.model }),
          });
        }),
      ),
      zharf_transcribe: McpToolAccess.actsAsCaller((input) =>
        Effect.gen(function* () {
          const caller = yield* paidCaller;
          const { ref } = yield* readInput(caller, input.file, SOUNDS, 20 * MB);
          const work = yield* onPlatform(
            ZharfTools.callZharfTool(platform, caller.key, "transcribe_audio", {
              audio: ref,
              ...(input.language === undefined ? {} : { language: input.language }),
            }).pipe(
              Effect.flatMap((first) =>
                ZharfTools.awaitZharfWork(platform, caller.key, first, "30 minutes"),
              ),
            ),
          );
          if (work.state === "running") return yield* refuse("The transcript is taking too long.");
          const { text, cost_zharf: cost } = work.data;
          return {
            text: typeof text === "string" ? text : "",
            ...(typeof cost === "number" ? { costZharf: cost } : {}),
          };
        }),
      ),
      zharf_make_video: McpToolAccess.actsAsCaller((input) =>
        makeClip("generate_video", input, (caller) =>
          Effect.gen(function* () {
            return {
              ...(input.image === undefined
                ? {}
                : { image: (yield* readPicture(caller, input.image)).ref }),
              ...(input.aspectRatio === undefined ? {} : { aspect_ratio: input.aspectRatio }),
              ...(input.resolution === undefined ? {} : { resolution: input.resolution }),
            };
          }),
        ),
      ),
      zharf_make_music: McpToolAccess.actsAsCaller((input) =>
        makeClip("generate_music", input, () =>
          Effect.succeed({
            ...(input.lyrics === undefined ? {} : { lyrics_prompt: input.lyrics }),
            ...(input.instrumental === undefined ? {} : { force_instrumental: input.instrumental }),
          }),
        ),
      ),
    };
  }),
);
