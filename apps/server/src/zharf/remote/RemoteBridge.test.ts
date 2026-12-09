import * as DateTime from "effect/DateTime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { RemoteBridge, RemoteRefusal, type BridgePorts } from "./RemoteBridge.ts";
import {
  bytesOf,
  DIFF_BYTES,
  filesOf,
  hunksOf,
  itemOf,
  itemsOf,
  providerDecision,
  requestOf,
  sessionStatus,
} from "./RemoteMapping.ts";

const at = "2026-12-09T10:00:00.000Z";

const shell = (id: string, extra: Record<string, unknown> = {}) =>
  ({
    id,
    projectId: "p1",
    title: `Session ${id}`,
    providerInstanceId: "zharfClaude",
    modelSelection: { instanceId: "zharfClaude", model: "claude-sonnet-5.5" },
    runtimeMode: "approval-required",
    interactionMode: "default",
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: id },
    status: "idle",
    activeRunId: null,
    pendingRuntimeRequest: null,
    latestVisibleMessage: {
      id: "m1",
      role: "assistant",
      text: "Done.\n\nAll tests pass.",
      updatedAt: at,
    },
    latestUserMessageAt: at,
    ...extra,
  }) as never;

const turnItem = (id: string, type: string, extra: Record<string, unknown> = {}) =>
  ({
    id,
    type,
    threadId: "t1",
    runId: "r1",
    parentItemId: null,
    ordinal: Number(id.replace(/\D/g, "")) || 0,
    status: "completed",
    title: null,
    startedAt: at,
    completedAt: at,
    updatedAt: at,
    ...extra,
  }) as never;

/** A bridge over fake ports and a fake line: everything it sends is kept. */
function harness(overrides: Partial<BridgePorts> = {}) {
  const sent: any[] = [];
  const replies: any[] = [];
  let shellItem: ((item: any) => void) | null = null;
  const threads: {
    threadId: string;
    after: number | undefined;
    onItem: (item: any) => void;
    stopped: boolean;
  }[] = [];
  const acted: any[] = [];
  const ports: BridgePorts = {
    subscribeShell: (onItem) => {
      shellItem = onItem;
      return () => {};
    },
    subscribeThread: (threadId, after, onItem) => {
      const entry = { threadId, after, onItem, stopped: false };
      threads.push(entry);
      return () => {
        entry.stopped = true;
      };
    },
    subscribeProviders: () => () => {},
    projection: async () =>
      ({
        runtimeRequests: [{ id: "req1", kind: "command", createdAt: at }],
        turnItems: [
          turnItem("i5", "approval_request", {
            requestId: "req1",
            requestKind: "command",
            prompt: "npm test",
          }),
        ],
      }) as never,
    act: async (command) => {
      acted.push(command);
      return { message_id: "m9" };
    },
    log: () => {},
    ...overrides,
  };
  const bridge = new RemoteBridge(ports);
  const output = {
    isOnline: true,
    send: (frame: unknown) => sent.push(frame),
    reply: (id: string, result: unknown) => replies.push({ id, ...(result as object) }),
  };
  bridge.start(output);
  return { bridge, sent, replies, threads, acted, shell: (item: any) => shellItem!(item) };
}

const snapshot = (threads: unknown[]) => ({
  kind: "snapshot",
  snapshot: {
    projects: [{ id: "p1", title: "zharf-platform", workspaceRoot: "/x", archivedAt: null }],
    threads,
    archivedThreads: [],
  },
});

/** Lets the bridge's awaits and timers run: fake timers moved on, then pending promises settled. */
const tick = async (ms = 0) => {
  await vi.advanceTimersByTimeAsync(ms);
};

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("RemoteMapping", () => {
  it("says a thread's state in four words, waiting while a request blocks it", () => {
    expect(sessionStatus({ status: "running", pendingRuntimeRequest: null } as never)).toBe(
      "running",
    );
    expect(
      sessionStatus({
        status: "idle",
        pendingRuntimeRequest: { id: "r", kind: "command", createdAt: at },
      } as never),
    ).toBe("waiting");
    expect(sessionStatus({ status: "failed", pendingRuntimeRequest: null } as never)).toBe("error");
    expect(sessionStatus({ status: "completed", pendingRuntimeRequest: null } as never)).toBe(
      "idle",
    );
  });

  it("shows a command without terminal colours and cuts long output", () => {
    const item = itemOf(
      turnItem("i1", "command_execution", {
        input: "npm test",
        output: `\u001b[32mok\u001b[0m${"x".repeat(9000)}`,
        exitCode: 1,
      }),
    ) as any;
    expect(item.kind).toBe("tool");
    expect(item.tool.output.startsWith("okx")).toBe(true);
    expect(item.tool.output.length).toBe(8 * 1024);
    expect(item.tool.output_truncated).toBe(true);
    expect(item.tool.failed).toBe(true);
  });

  it("reads a unified diff into hunks", () => {
    const hunks = hunksOf(
      "--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n const a = 1;\n-const b = 2;\n+const b = 3;\n",
    );
    expect(hunks).toEqual([
      {
        header: "@@ -1,2 +1,2 @@",
        lines: [
          { op: " ", text: "const a = 1;" },
          { op: "-", text: "const b = 2;" },
          { op: "+", text: "const b = 3;" },
        ],
      },
    ]);
  });

  it("gives a waiting command what a notification needs, in Persian too", () => {
    const request = requestOf({
      sessionId: "t1",
      request: { id: "req1", kind: "command", createdAt: at } as never,
      items: [
        turnItem("i5", "approval_request", {
          requestId: "req1",
          requestKind: "command",
          prompt: "rm -rf build",
        }),
      ],
    }) as any;
    expect(request.title_fa).toBe("اجازهٔ اجرای فرمان");
    expect(request.summary).toBe("rm -rf build");
    expect(request.detail).toEqual({ command: "rm -rf build" });
    expect(request.options.map((option: any) => option.decision)).toEqual([
      "accept",
      "accept_session",
      "decline",
    ]);
    expect(providerDecision("accept_session")).toBe("acceptForSession");
    expect(providerDecision("delete everything")).toBeNull();
  });
});

describe("RemoteMapping sizes", () => {
  it("keeps a snapshot under its byte budget, newest first, and says more came before", () => {
    const items = Array.from({ length: 50 }, (_, index) =>
      turnItem(`i${index + 1}`, "assistant_message", {
        text: "ش".repeat(10_000),
        streaming: false,
      }),
    );
    const { items: shown, more_before } = itemsOf(items, 100, 100 * 1024);
    expect(more_before).toBe(true);
    expect(bytesOf(shown)).toBeLessThan(100 * 1024);
    expect(shown.at(-1)!.id).toBe("i50");
  });

  it("cuts a huge diff by bytes and marks it", () => {
    const diff = `@@ -1,1 +1,4000 @@\n${Array.from({ length: 4000 }, (_, index) => `+line ${index} ${"x".repeat(80)}`).join("\n")}`;
    const [file] = filesOf(
      turnItem("i1", "file_change", { fileName: "big.ts", diffStr: diff }) as never,
    ) as any[];
    expect(file.truncated).toBe(true);
    expect(bytesOf(file)).toBeLessThan(DIFF_BYTES + 8 * 1024);
  });

  it("leaves secrets, links and sign-ins to the person at the computer", () => {
    for (const request of [
      { userOnly: true, kind: "permission" },
      { userOnly: false, kind: "auth_refresh" },
      { userOnly: false, kind: "mcp-elicitation" },
    ]) {
      const shown = requestOf({
        sessionId: "t1",
        request: { id: "r", kind: request.kind, createdAt: at } as never,
        items: [],
        userOnly: request.userOnly,
      }) as any;
      expect(shown).toMatchObject({
        kind: "other",
        title_fa: "روی کامپیوتر جواب دهید",
        options: [],
      });
    }
  });
});

describe("RemoteBridge", () => {
  it("holds a watch that comes before the thread list, then starts it", () => {
    const sent: any[] = [];
    const replies: any[] = [];
    const threads: string[] = [];
    let emit: ((item: any) => void) | null = null;
    const bridge = new RemoteBridge({
      subscribeShell: (onItem) => {
        emit = onItem;
        return () => {};
      },
      subscribeThread: (threadId) => {
        threads.push(threadId);
        return () => {};
      },
      subscribeProviders: () => () => {},
      projection: async () => ({ runtimeRequests: [], turnItems: [] }) as never,
      act: async () => ({}),
      log: () => {},
    });
    bridge.start({
      isOnline: true,
      send: (frame) => sent.push(frame),
      reply: (id, result) => replies.push({ id, ...result }),
    });
    bridge.onCommand({ id: "c1", kind: "watch", watch_id: "w1", session_id: "t1" });
    expect(replies).toEqual([]);
    emit!(snapshot([shell("t1")]));
    expect(threads).toEqual(["t1"]);
    expect(replies.at(-1)).toMatchObject({ id: "c1", ok: true });
  });

  it("sends the whole state at hello, and each change after", async () => {
    const { bridge, sent, shell: emit } = harness();
    emit(snapshot([shell("t1")]));
    sent.length = 0;
    bridge.onHello();
    expect(sent[0]).toMatchObject({
      t: "state",
      full: true,
      projects: [{ id: "p1", name: "zharf-platform" }],
      sessions: [{ id: "t1", status: "idle", last_text: "Done. All tests pass." }],
    });
    // Times as plain ISO strings, whatever the orchestration hands over.
    emit({
      kind: "thread.updated",
      location: "active",
      sequence: 1,
      thread: shell("t1", {
        latestVisibleMessage: {
          id: "m1",
          role: "assistant",
          text: "Done.",
          updatedAt: DateTime.makeUnsafe(at),
        },
      }),
    });
    expect(sent.at(-1).upsert.sessions[0].updated_at).toBe(at);
    emit({
      kind: "thread.updated",
      location: "active",
      sequence: 2,
      thread: shell("t1", { status: "running" }),
    });
    expect(sent.at(-1)).toMatchObject({
      t: "state",
      upsert: { sessions: [{ id: "t1", status: "running" }] },
    });
    emit({ kind: "thread.removed", location: "active", sequence: 3, threadId: "t1" });
    expect(sent.at(-1)).toMatchObject({ t: "state", remove: { sessions: ["t1"] } });
  });

  it("keeps the sessions when a snapshot only refreshes some projects' details", () => {
    const { bridge, sent, shell: emit } = harness();
    emit(snapshot([shell("t1")]));
    emit({ ...snapshot([]), resolvedRepositoryIdentityRoots: ["/x"] });
    sent.length = 0;
    bridge.onHello();
    expect(sent[0].sessions.map((session: any) => session.id)).toEqual(["t1"]);
  });

  it("leaves subagents out, and reads a waiting request's details once", async () => {
    const { sent, shell: emit } = harness();
    emit(
      snapshot([
        shell("sub", {
          lineage: { parentThreadId: "t1", relationshipToParent: "subagent", rootThreadId: "t1" },
        }),
      ]),
    );
    expect(sent.at(-1).sessions).toEqual([]);
    emit({
      kind: "thread.updated",
      location: "active",
      sequence: 2,
      thread: shell("t1", {
        status: "waiting",
        pendingRuntimeRequest: { id: "req1", kind: "command", createdAt: at },
      }),
    });
    await tick(10);
    expect(sent.at(-1)).toMatchObject({
      t: "state",
      upsert: { requests: [{ id: "req1", session_id: "t1", summary: "npm test" }] },
    });
    emit({
      kind: "thread.updated",
      location: "active",
      sequence: 3,
      thread: shell("t1", { status: "running" }),
    });
    expect(sent.at(-1)).toMatchObject({ t: "state", remove: { requests: ["req1"] } });
  });

  it("streams a watched session to its own watch, coalesced, and stops at unwatch", async () => {
    const { bridge, sent, replies, threads, shell: emit } = harness();
    emit(snapshot([shell("t1")]));
    bridge.onCommand({ id: "c1", kind: "watch", watch_id: "w1", session_id: "t1", after: 40 });
    expect(replies.at(-1)).toMatchObject({ id: "c1", ok: true });
    expect(threads[0]).toMatchObject({ threadId: "t1", after: 40 });
    threads[0]!.onItem({
      kind: "snapshot",
      snapshotSequence: 41,
      projection: {
        turnItems: [
          turnItem("i1", "user_message", { text: "fix it" }),
          turnItem("i2", "checkpoint"),
        ],
      },
    });
    expect(sent.at(-1)).toMatchObject({
      t: "items",
      to: "w1",
      session_id: "t1",
      sequence: 41,
      snapshot: true,
      items: [{ id: "i1", kind: "user", text: "fix it" }],
    });
    for (const [n, text] of [
      [42, "Wor"],
      [43, "Working"],
      [44, "Working on it"],
    ] as const) {
      threads[0]!.onItem({
        kind: "event",
        sequence: n,
        event: {
          type: "turn-item.updated",
          payload: turnItem("i3", "assistant_message", { text, streaming: true }),
        },
      });
    }
    await tick(200);
    const frame = sent.at(-1);
    expect(frame).toMatchObject({ t: "items", to: "w1", sequence: 44, snapshot: false });
    expect(frame.items).toEqual([
      expect.objectContaining({ id: "i3", text: "Working on it", streaming: true }),
    ]);
    bridge.onCommand({ id: "c2", kind: "unwatch", watch_id: "w1", session_id: "t1", last: true });
    expect(threads[0]!.stopped).toBe(true);
  });

  it("refuses to watch a session it does not have, and ends every watch when the line drops", () => {
    const { bridge, replies, threads, shell: emit } = harness();
    emit(snapshot([shell("t1")]));
    bridge.onCommand({ id: "c1", kind: "watch", watch_id: "w1", session_id: "nope" });
    expect(replies.at(-1)).toMatchObject({ ok: false, error: { code: "session_not_found" } });
    bridge.onCommand({ id: "c2", kind: "watch", watch_id: "w2", session_id: "t1" });
    bridge.onDisconnect();
    expect(threads[0]!.stopped).toBe(true);
  });

  it("answers an action with its result, or the computer's refusal in both languages", async () => {
    const {
      bridge,
      replies,
      shell: emit,
    } = harness({
      act: async (command) => {
        if (command.action === "set_mode")
          throw new RemoteRefusal(
            "mode_not_allowed",
            "Full access only on the computer.",
            "«دسترسی کامل» فقط روی خود کامپیوتر.",
          );
        return { message_id: "m9" };
      },
    });
    emit(snapshot([shell("t1")]));
    bridge.onCommand({
      id: "c1",
      kind: "act",
      action: "send",
      client_id: "x",
      session_id: "t1",
      text: "hi",
    });
    bridge.onCommand({
      id: "c2",
      kind: "act",
      action: "set_mode",
      client_id: "y",
      session_id: "t1",
      runtime_mode: "full-access",
    });
    bridge.onCommand({ id: "c3", kind: "act", action: "stop", client_id: "z", session_id: "gone" });
    await tick(10);
    expect(replies.find((reply) => reply.id === "c1")).toMatchObject({
      ok: true,
      result: { message_id: "m9" },
    });
    expect(replies.find((reply) => reply.id === "c2")).toMatchObject({
      ok: false,
      error: { code: "mode_not_allowed", message_fa: "«دسترسی کامل» فقط روی خود کامپیوتر." },
    });
    expect(replies.find((reply) => reply.id === "c3")).toMatchObject({
      ok: false,
      error: { code: "session_not_found" },
    });
  });
});
