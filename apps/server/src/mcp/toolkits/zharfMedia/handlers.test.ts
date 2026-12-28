import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as McpSchema from "effect/ai/McpSchema";
import * as McpServer from "effect/ai/McpServer";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as ServerConfig from "../../../config.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as Settings from "../../../serverSettings.ts";
import { ZHARF_CLAUDE_INSTANCE_ID } from "../../../zharf/ZharfAgents.ts";
import * as McpHttpServer from "../../McpHttpServer.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";

const PLATFORM = "http://platform.test";
const KEY = "zk-test-key";
const threadId = ThreadId.make("thread-media-test");

const invocation: McpInvocationContext.McpInvocationScope = {
  environmentId: EnvironmentId.make("environment-media-test"),
  requestNamespace: "provider-session-media-test",
  thread: {
    threadId,
    providerSessionId: "provider-session-media-test",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
  capabilities: new Set(["orchestration"] as const),
  issuedAt: 1,
  zharfMedia: true,
};
const client = McpSchema.McpServerClient.of({
  clientId: 1,
  clientCapabilities: {},
  clientInfo: { name: "mcp-test", version: "1.0.0" },
  protocolVersion: "2025-06-18",
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "mcp-test", version: "1.0.0" },
  },
  getClient: Effect.die("unused"),
});

interface Call {
  readonly name: string;
  readonly args: Record<string, unknown>;
}
interface Setup {
  readonly runtimeMode?: RuntimeMode;
  readonly interactionMode?: "default" | "plan";
  readonly signedIn?: boolean;
  readonly toolsOn?: boolean;
  /** What the platform's tool answers, by call. */
  readonly answer?: (call: Call, number: number) => Record<string, unknown>;
}

/** Runs against a thread folder of its own and a platform that answers as the real one does. */
const withPlatform = <A, E>(
  setup: Setup,
  test: (input: {
    readonly root: string;
    readonly calls: ReadonlyArray<Call>;
    readonly call: (
      name: string,
      args: Record<string, unknown>,
    ) => Effect.Effect<
      { readonly isError: boolean; readonly text: string; readonly data: Record<string, any> },
      Effect.Error<ReturnType<McpServer.McpServer["Service"]["callTool"]>>,
      McpServer.McpServer
    >;
  }) => Effect.Effect<A, E, McpServer.McpServer | FileSystem.FileSystem | Path.Path>,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const root = yield* fileSystem.realPath(
      yield* fileSystem.makeTempDirectoryScoped({ prefix: "zharf-media-" }),
    );
    const calls: Array<Call> = [];
    const http = HttpClient.make((request) =>
      Effect.sync(() => {
        const reply = (body: string, type: string) =>
          HttpClientResponse.fromWeb(
            request,
            new Response(body, { headers: { "content-type": type } }),
          );
        const url = new URL(request.url);
        if (url.pathname.startsWith("/mcp/files/")) {
          expect(request.headers["authorization"]).toBeUndefined();
          return reply(`bytes of ${url.pathname}`, "image/webp");
        }
        expect(request.headers["authorization"]).toBe(`Bearer ${KEY}`);
        const body = request.body as { readonly body: Uint8Array };
        const message = JSON.parse(new TextDecoder().decode(body.body)) as {
          params: { name: string; arguments: Record<string, unknown> };
        };
        const call = { name: message.params.name, args: message.params.arguments };
        calls.push(call);
        const result = setup.answer?.(call, calls.length) ?? {
          structuredContent: {
            images: [{ url: `${PLATFORM}/mcp/files/a/image.webp` }],
            model: "seedream",
            cost_zharf: 4.5,
          },
        };
        return reply(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), "application/json");
      }),
    );
    const shell: OrchestrationV2ThreadShell = {
      ...liveThreadShell(threadId, {
        runtimeMode: setup.runtimeMode ?? "auto",
        interactionMode: setup.interactionMode ?? "default",
      }),
      worktreePath: root,
    };
    const layer = McpHttpServer.layerZharfMediaToolkit.pipe(
      Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
      Layer.provide(
        Layer.succeed(ThreadManagementService.ThreadManagementService, {
          getThreadShell: () => Effect.succeed(shell),
        } as never),
      ),
      Layer.provide(Layer.succeed(ProjectService.ProjectService, {} as never)),
      Layer.provide(
        Settings.layerTest({
          zharfMediaTools: setup.toolsOn ?? true,
          providerInstances: {
            [ZHARF_CLAUDE_INSTANCE_ID]: {
              driver: "claudeAgent",
              environment: [
                {
                  name: "ANTHROPIC_AUTH_TOKEN",
                  value: setup.signedIn === false ? "" : KEY,
                  sensitive: true,
                },
              ],
            },
          },
        } as never),
      ),
      Layer.provide(ServerConfig.layerTest(root, { prefix: "zharf-media-state-" })),
      Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
      Layer.provide(Layer.succeed(HostProcess.Environment, { ZHARF_CODE_PLATFORM_URL: PLATFORM })),
    );
    return yield* test({
      root,
      calls,
      call: (name, args) =>
        McpServer.McpServer.pipe(
          Effect.flatMap((server) => server.callTool({ name, arguments: args })),
          Effect.provideService(McpInvocationContext.McpInvocationContext, invocation),
          Effect.provideService(McpSchema.McpServerClient, client),
          Effect.map((result) => ({
            isError: result.isError === true,
            text: result.content.map((part) => (part.type === "text" ? part.text : "")).join("\n"),
            data: (result.structuredContent ?? {}) as Record<string, any>,
          })),
        ),
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

describe("zharf media tools", () => {
  it.effect("saves a picture where the agent asked, and never over a file that is there", () =>
    withPlatform({}, ({ root, call, calls }) =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        yield* fileSystem.makeDirectory(path.join(root, "art"));
        yield* fileSystem.writeFileString(path.join(root, "art/logo.webp"), "the user's own");
        const made = yield* call("zharf_make_image", {
          prompt: "a turquoise bird",
          aspectRatio: "16:9",
          saveTo: "art/logo.png",
        });
        expect(made.isError, made.text).toBe(false);
        // The platform sent WebP, so that is the file's ending, whatever was asked.
        expect(made.data).toEqual({
          files: [path.join(root, "art/logo-2.webp")],
          model: "seedream",
          costZharf: 4.5,
        });
        expect(yield* fileSystem.readFileString(path.join(root, "art/logo.webp"))).toBe(
          "the user's own",
        );
        expect(yield* fileSystem.readFileString(made.data.files[0])).toContain("image.webp");
        expect(calls).toEqual([
          {
            name: "generate_image",
            args: { prompt: "a turquoise bird", aspect_ratio: "16:9" },
          },
        ]);
      }),
    ),
  );

  it.effect(
    "sends the thread's own picture to be edited, and keeps the result outside the project",
    () =>
      withPlatform({}, ({ root, call, calls }) =>
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          yield* fileSystem.writeFileString(path.join(root, "photo.jpg"), "photo");
          const made = yield* call("zharf_make_image", {
            prompt: "remove the background",
            images: ["photo.jpg"],
          });
          expect(made.isError, made.text).toBe(false);
          expect(made.data.files).toHaveLength(1);
          expect(made.data.files[0].startsWith(root)).toBe(false);
          expect(calls[0]?.name).toBe("edit_image");
          expect(calls[0]?.args.images).toEqual([
            {
              download_url: `data:image/jpeg;base64,${Buffer.from("photo").toString("base64")}`,
              file_id: "photo.jpg",
              mime_type: "image/jpeg",
            },
          ]);
        }),
      ),
  );

  it.effect("asks nothing of the platform when a file or folder is out of bounds", () =>
    withPlatform({}, ({ root, call, calls }) =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const outside = yield* fileSystem.makeTempDirectoryScoped({ prefix: "zharf-outside-" });
        yield* fileSystem.writeFileString(path.join(outside, "secret.png"), "secret");
        yield* fileSystem.symlink(outside, path.join(root, "link"));
        for (const args of [
          { prompt: "x", images: [path.join(outside, "secret.png")] },
          { prompt: "x", images: ["link/secret.png"] },
          { prompt: "x", images: ["missing.png"] },
          { prompt: "x", saveTo: "../elsewhere.png" },
          { prompt: "x", saveTo: "link/new.png" },
        ]) {
          const refused = yield* call("zharf_make_image", args);
          expect(refused.isError, JSON.stringify(args)).toBe(true);
        }
        expect(calls).toEqual([]);
      }).pipe(Effect.scoped),
    ),
  );

  it.effect("spends nothing in a thread that asks first, plans, or is signed out", () =>
    Effect.gen(function* () {
      for (const setup of [
        { runtimeMode: "approval-required" },
        { interactionMode: "plan" },
        { signedIn: false },
        { toolsOn: false },
      ] satisfies ReadonlyArray<Setup>) {
        yield* withPlatform(setup, ({ call, calls }) =>
          Effect.gen(function* () {
            const refused = yield* call("zharf_make_speech", { text: "سلام" });
            expect(refused.isError, JSON.stringify(setup)).toBe(true);
            expect(calls).toEqual([]);
          }),
        );
      }
    }),
  );

  it.effect("goes on with a video that was still being made, without starting another", () =>
    withPlatform(
      {
        answer: () => ({
          structuredContent: {
            job_id: "vid_1",
            status: "succeeded",
            files: [{ url: `${PLATFORM}/mcp/files/v/video.mp4` }],
            cost_zharf: 90,
          },
        }),
      },
      ({ call, calls }) =>
        Effect.gen(function* () {
          const needsModel = yield* call("zharf_make_video", { prompt: "waves" });
          expect(needsModel.isError).toBe(true);
          expect(calls).toEqual([]);
          const done = yield* call("zharf_make_video", {
            model: "veo",
            prompt: "waves",
            seconds: 5,
          });
          expect(done.data).toMatchObject({ costZharf: 90 });
          expect(done.data.files).toHaveLength(1);
          expect(calls).toEqual([
            {
              name: "generate_video",
              args: { model: "veo", prompt: "waves", duration_seconds: 5 },
            },
          ]);
        }),
    ),
  );

  it.effect("passes on the platform's own refusal", () =>
    withPlatform(
      {
        answer: () => ({
          isError: true,
          content: [{ type: "text", text: "The wallet is empty." }],
        }),
      },
      ({ call }) =>
        Effect.gen(function* () {
          const refused = yield* call("zharf_make_image", { prompt: "x" });
          expect(refused).toMatchObject({ isError: true });
          expect(refused.text).toContain("The wallet is empty.");
        }),
    ),
  );

  it.effect("is offered to threads here only, and only while signed in", () =>
    withPlatform({}, () =>
      Effect.gen(function* () {
        const server = yield* McpServer.McpServer;
        expect(server.tools.map(({ tool }) => tool.name).toSorted()).toEqual([
          "zharf_make_image",
          "zharf_make_music",
          "zharf_make_speech",
          "zharf_make_video",
          "zharf_media_models",
          "zharf_media_recent",
          "zharf_transcribe",
        ]);
        const listed = (scope: McpInvocationContext.McpInvocationScope) =>
          Effect.sync(() =>
            server.tools.every(({ annotations }) =>
              Context.getOrUndefined(
                annotations,
                McpSchema.EnabledWhen,
              )?.(client.initializePayload),
            ),
          ).pipe(Effect.provideService(McpInvocationContext.McpInvocationContext, scope));
        expect(yield* listed(invocation)).toBe(true);
        expect(yield* listed({ ...invocation, zharfMedia: false })).toBe(false);
        expect(yield* listed({ ...invocation, thread: undefined })).toBe(false);
      }),
    ),
  );
});
