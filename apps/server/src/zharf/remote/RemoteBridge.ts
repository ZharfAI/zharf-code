// oxlint-disable effecttsgo/global-timers -- plain code driven by the line's callbacks (RemoteLink.ts), tested without the Effect runtime.
/**
 * Remote control's bridge between this computer's threads and platform.zharf.ai
 * (zharf-platform docs/remote-control.md): it keeps the platform's copy of the projects, sessions
 * and waiting requests current, streams a session's transcript to each watch, and runs actions.
 * Plain code over a few ports, so it is tested without a server; ZharfRemote.ts wires the ports.
 */
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import {
  isListedThreadLineage,
  type OrchestrationV2ShellStreamItem,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2ThreadStreamItem,
} from "@t3tools/contracts/orchestrationV2";
import type { ServerProvider } from "@t3tools/contracts/server";

import {
  agentsOf,
  itemOf,
  itemsOf,
  projectOf,
  requestOf,
  sessionOf,
  type RemoteObject,
} from "./RemoteMapping.ts";
import type { RemoteCommand } from "./RemoteLink.ts";

/** A refusal the person sees, in both languages (docs/remote-control.md, Actions). */
// oxlint-disable-next-line effecttsgo/extends-native-error -- thrown by the bridge's plain code and caught by instanceof on its way back to the platform.
export class RemoteRefusal extends Error {
  readonly code: string;
  readonly messageFa: string;
  constructor(code: string, message: string, messageFa: string) {
    super(message);
    this.code = code;
    this.messageFa = messageFa;
  }
}

export interface BridgePorts {
  /** The shell stream: a snapshot first, then changes. Returns its stop. */
  subscribeShell(
    onItem: (item: OrchestrationV2ShellStreamItem) => void,
    onEnd: (error: unknown) => void,
  ): () => void;
  /** One thread's stream from `afterSequence` (a snapshot when absent or too old). Returns its stop. */
  subscribeThread(
    threadId: string,
    afterSequence: number | undefined,
    onItem: (item: OrchestrationV2ThreadStreamItem) => void,
    onEnd: (error: unknown) => void,
  ): () => void;
  subscribeProviders(onChange: (providers: ReadonlyArray<ServerProvider>) => void): () => void;
  projection(threadId: string): Promise<OrchestrationV2ThreadProjection>;
  /** Runs an action (send, start, respond, stop, set_model, set_mode); throws RemoteRefusal. */
  act(command: RemoteCommand, shell: OrchestrationV2ThreadShell | null): Promise<unknown>;
  log(message: string, detail?: Record<string, unknown>): void;
}

/** What the bridge sends; RemoteLink in production. */
export interface BridgeOutput {
  readonly isOnline: boolean;
  send(frame: unknown): void;
  reply(
    commandId: string,
    result:
      | { ok: true; result: unknown }
      | { ok: false; error: { code: string; message: string; message_fa: string } },
  ): void;
}

const SNAPSHOT_ITEMS = 100;
/** The platform hears of this computer's most recent sessions, not every one it ever had. */
const SESSIONS_SHOWN = 500;
/** Streaming answers come again whole many times a second: one frame per watch this often. */
const ITEM_FLUSH_MS = 150;

interface Watch {
  readonly sessionId: string;
  stop: () => void;
  pending: Map<string, RemoteObject>;
  sequence: number | null;
  timer: ReturnType<typeof setTimeout> | null;
}

const refusalOf = (error: unknown) =>
  error instanceof RemoteRefusal
    ? { code: error.code, message: error.message, message_fa: error.messageFa }
    : {
        code: "failed",
        message: error instanceof Error ? error.message : String(error),
        message_fa: "انجام نشد. دوباره امتحان کنید.",
      };

export class RemoteBridge {
  private readonly ports: BridgePorts;
  private output: BridgeOutput | null = null;
  private projects = new Map<string, RemoteObject>();
  private shells = new Map<string, OrchestrationV2ThreadShell>();
  private sessions = new Map<string, RemoteObject>();
  private requests = new Map<string, RemoteObject>();
  private agents: RemoteObject[] = [];
  private watches = new Map<string, Watch>();
  private stops: (() => void)[] = [];
  private loadingRequests = new Set<string>();
  /** Until the first thread list arrives, a watch cannot tell a session from none: it waits. */
  private listed = false;
  private waitingWatches: RemoteCommand[] = [];

  constructor(ports: BridgePorts) {
    this.ports = ports;
  }

  /** Starts following this computer's projects, threads and agents. */
  start(output: BridgeOutput): void {
    this.output = output;
    const followShell = () => {
      const stop = this.ports.subscribeShell(
        (item) => this.onShell(item),
        (error) => {
          this.ports.log("remote control: the thread list stream ended; following it again", {
            error: String(error),
          });
          // Followed again after a pause, unless the bridge stopped meanwhile.
          const timer = setTimeout(() => {
            if (this.output) followShell();
          }, 2000);
          this.stops.push(() => clearTimeout(timer));
        },
      );
      this.stops.push(stop);
    };
    followShell();
    this.stops.push(this.ports.subscribeProviders((providers) => this.onProviders(providers)));
  }

  stop(): void {
    for (const stop of this.stops.splice(0)) stop();
    this.endWatches();
    this.output = null;
  }

  // ── The platform's side ──────────────────────────────────────────────────────────────────

  /** After every hello: everything, replacing what the platform holds. */
  onHello(): void {
    this.endWatches();
    this.sendState();
  }

  private sendState(): void {
    const recent = [...this.sessions.values()]
      .sort((a, b) => String(b.updated_at ?? "").localeCompare(String(a.updated_at ?? "")))
      .slice(0, SESSIONS_SHOWN);
    const shown = new Set(recent.map((session) => session.id));
    this.out()?.send({
      t: "state",
      full: true,
      agents: this.agents,
      projects: [...this.projects.values()],
      sessions: recent,
      requests: [...this.requests.values()].filter((request) => shown.has(request.session_id)),
    });
  }

  /** The command stream ended: every watch it carried is over (the platform sends them again). */
  onDisconnect(): void {
    this.endWatches();
  }

  onCommand(command: RemoteCommand): void {
    switch (command.kind) {
      case "watch":
        this.watch(command);
        return;
      case "unwatch":
        this.waitingWatches = this.waitingWatches.filter(
          (waiting) => waiting.watch_id !== command.watch_id,
        );
        if (typeof command.watch_id === "string") this.endWatch(command.watch_id);
        else
          for (const [id, watch] of this.watches)
            if (watch.sessionId === command.session_id) this.endWatch(id);
        return;
      case "read":
        void this.read(command);
        return;
      case "act":
        void this.act(command);
        return;
      default:
        this.out()?.reply(command.id, {
          ok: false,
          error: {
            code: "bad_command",
            message: `Unknown command ${command.kind}.`,
            message_fa: "این فرمان شناخته نشد.",
          },
        });
    }
  }

  // ── State ────────────────────────────────────────────────────────────────────────────────

  private out(): BridgeOutput | null {
    return this.output?.isOnline ? this.output : null;
  }

  private onShell(item: OrchestrationV2ShellStreamItem): void {
    switch (item.kind) {
      case "snapshot": {
        // A refresh of some projects' details (repository identity), not the whole list: its
        // threads are empty on purpose (ShellStream.ts), so it only updates those projects.
        if (item.resolvedRepositoryIdentityRoots !== undefined) {
          for (const project of item.snapshot.projects) this.putProject(project, true);
          return;
        }
        this.projects.clear();
        for (const project of item.snapshot.projects) this.putProject(project, false);
        this.shells.clear();
        this.sessions.clear();
        for (const shell of item.snapshot.threads) this.putShell(shell, false);
        for (const id of this.requests.keys()) {
          const sessionId = this.requests.get(id)?.session_id as string;
          if (this.shells.get(sessionId)?.pendingRuntimeRequest?.id !== id)
            this.requests.delete(id);
        }
        this.sendState();
        this.listed = true;
        for (const waiting of this.waitingWatches.splice(0)) this.watch(waiting);
        return;
      }
      case "project.updated":
        this.putProject(item.project, true);
        return;
      case "project.removed":
        if (this.projects.delete(item.projectId))
          this.out()?.send({ t: "state", remove: { projects: [item.projectId] } });
        return;
      case "thread.updated":
        if (item.location === "archive") this.dropShell(item.thread.id);
        else this.putShell(item.thread, true);
        return;
      case "thread.removed":
        this.dropShell(item.threadId);
        return;
      default:
        return;
    }
  }

  private putProject(project: OrchestrationProjectShell, tell: boolean): void {
    const mapped = projectOf(project);
    if (!mapped) {
      if (this.projects.delete(project.id) && tell)
        this.out()?.send({ t: "state", remove: { projects: [project.id] } });
      return;
    }
    this.projects.set(project.id, mapped);
    if (tell) this.out()?.send({ t: "state", upsert: { projects: [mapped] } });
  }

  private putShell(shell: OrchestrationV2ThreadShell, tell: boolean): void {
    // Subagents, side chats and workflow steps live inside their parent's view, never in lists.
    if (!isListedThreadLineage(shell.lineage)) {
      if (this.sessions.has(shell.id)) this.dropShell(shell.id);
      return;
    }
    const mapped = sessionOf(shell);
    const before = this.sessions.get(shell.id);
    this.shells.set(shell.id, shell);
    this.sessions.set(shell.id, mapped);
    if (tell && JSON.stringify(before) !== JSON.stringify(mapped))
      this.out()?.send({ t: "state", upsert: { sessions: [mapped] } });
    // The waiting request: its details are read once, and dropped when it is answered.
    const pending = shell.pendingRuntimeRequest;
    for (const [id, request] of this.requests) {
      if (request.session_id === shell.id && id !== pending?.id) {
        this.requests.delete(id);
        if (tell) this.out()?.send({ t: "state", remove: { requests: [id] } });
      }
    }
    if (pending && !this.requests.has(pending.id)) void this.loadRequest(shell.id, pending.id);
  }

  private dropShell(threadId: string): void {
    this.shells.delete(threadId);
    const removedRequests = [...this.requests]
      .filter(([, request]) => request.session_id === threadId)
      .map(([id]) => id);
    for (const id of removedRequests) this.requests.delete(id);
    if (this.sessions.delete(threadId) || removedRequests.length) {
      this.out()?.send({ t: "state", remove: { sessions: [threadId], requests: removedRequests } });
    }
  }

  private async loadRequest(threadId: string, requestId: string): Promise<void> {
    if (this.loadingRequests.has(requestId)) return;
    this.loadingRequests.add(requestId);
    try {
      const projection = await this.ports.projection(threadId);
      // Answered while it was read: nothing to show.
      if (this.shells.get(threadId)?.pendingRuntimeRequest?.id !== requestId) return;
      const runtime = projection.runtimeRequests.find((request) => request.id === requestId);
      const summary = this.shells.get(threadId)?.pendingRuntimeRequest;
      const source = runtime ?? summary;
      if (!source) return;
      const request = requestOf({
        sessionId: threadId,
        request: source,
        items: projection.turnItems,
        userOnly: summary?.userOnly === true,
      });
      if (!request) return;
      this.requests.set(requestId, request);
      this.out()?.send({ t: "state", upsert: { requests: [request] } });
    } catch (error) {
      this.ports.log("remote control: could not read a waiting request", {
        threadId,
        error: String(error),
      });
    } finally {
      this.loadingRequests.delete(requestId);
    }
  }

  private onProviders(providers: ReadonlyArray<ServerProvider>): void {
    const agents = agentsOf(providers);
    if (JSON.stringify(agents) === JSON.stringify(this.agents)) return;
    this.agents = agents;
    this.out()?.send({ t: "state", upsert: { agents } });
  }

  // ── Watches ──────────────────────────────────────────────────────────────────────────────

  private watch(command: RemoteCommand): void {
    const watchId = command.watch_id;
    const sessionId = command.session_id;
    if (typeof watchId !== "string" || typeof sessionId !== "string") {
      this.out()?.reply(command.id, {
        ok: false,
        error: {
          code: "bad_command",
          message: "watch needs watch_id and session_id.",
          message_fa: "فرمان ناقص است.",
        },
      });
      return;
    }
    if (!this.listed) {
      this.waitingWatches.push(command);
      return;
    }
    if (!this.sessions.has(sessionId)) {
      this.out()?.reply(command.id, {
        ok: false,
        error: {
          code: "session_not_found",
          message: "No such session on this computer.",
          message_fa: "این سشن روی این کامپیوتر پیدا نشد.",
        },
      });
      return;
    }
    this.endWatch(watchId);
    const after =
      typeof command.after === "number" && Number.isFinite(command.after)
        ? command.after
        : undefined;
    const watch: Watch = {
      sessionId,
      stop: () => {},
      pending: new Map(),
      sequence: null,
      timer: null,
    };
    this.watches.set(watchId, watch);
    watch.stop = this.ports.subscribeThread(
      sessionId,
      after,
      (item) => this.onThreadItem(watchId, watch, item),
      (error) => {
        if (this.watches.get(watchId) !== watch) return;
        this.ports.log("remote control: a watched session's stream ended", {
          sessionId,
          error: String(error),
        });
        this.endWatch(watchId);
      },
    );
    this.out()?.reply(command.id, { ok: true, result: {} });
  }

  private onThreadItem(watchId: string, watch: Watch, item: OrchestrationV2ThreadStreamItem): void {
    if (this.watches.get(watchId) !== watch) return;
    if (item.kind === "snapshot") {
      watch.pending.clear();
      const { items, more_before } = itemsOf(item.projection.turnItems, SNAPSHOT_ITEMS);
      watch.sequence = item.snapshotSequence;
      this.out()?.send({
        t: "items",
        to: watchId,
        session_id: watch.sessionId,
        sequence: item.snapshotSequence,
        snapshot: true,
        items,
        more_before,
      });
      return;
    }
    if (item.kind !== "event") return;
    watch.sequence = item.sequence;
    const event = item.event as { type: string; payload?: unknown };
    if (event.type !== "turn-item.updated") return;
    const turnItem = event.payload as Parameters<typeof itemOf>[0];
    if (turnItem.parentItemId !== null) return;
    const mapped = itemOf(turnItem);
    if (!mapped) return;
    watch.pending.set(mapped.id as string, mapped);
    if (!watch.timer)
      watch.timer = setTimeout(() => this.flushWatch(watchId, watch), ITEM_FLUSH_MS);
  }

  private flushWatch(watchId: string, watch: Watch): void {
    watch.timer = null;
    if (this.watches.get(watchId) !== watch || watch.pending.size === 0) return;
    const items = [...watch.pending.values()];
    watch.pending.clear();
    this.out()?.send({
      t: "items",
      to: watchId,
      session_id: watch.sessionId,
      sequence: watch.sequence,
      snapshot: false,
      items,
    });
  }

  private endWatch(watchId: string): void {
    const watch = this.watches.get(watchId);
    if (!watch) return;
    this.watches.delete(watchId);
    if (watch.timer) clearTimeout(watch.timer);
    watch.stop();
  }

  private endWatches(): void {
    this.waitingWatches = [];
    for (const id of this.watches.keys()) this.endWatch(id);
  }

  // ── Reads and actions ────────────────────────────────────────────────────────────────────

  private async read(command: RemoteCommand): Promise<void> {
    const sessionId = command.session_id;
    try {
      if (typeof sessionId !== "string" || !this.sessions.has(sessionId)) {
        throw new RemoteRefusal(
          "session_not_found",
          "No such session on this computer.",
          "این سشن روی این کامپیوتر پیدا نشد.",
        );
      }
      const projection = await this.ports.projection(sessionId);
      const limit =
        typeof command.limit === "number"
          ? Math.max(1, Math.min(200, Math.floor(command.limit)))
          : 100;
      let turnItems = projection.turnItems;
      if (typeof command.before === "string") {
        const before = turnItems.find((item) => item.id === command.before);
        if (before) turnItems = turnItems.filter((item) => item.ordinal < before.ordinal);
      }
      const { items, more_before } = itemsOf(turnItems, limit);
      this.out()?.reply(command.id, {
        ok: true,
        result: { sequence: null, snapshot: true, items, more_before },
      });
    } catch (error) {
      this.out()?.reply(command.id, { ok: false, error: refusalOf(error) });
    }
  }

  private async act(command: RemoteCommand): Promise<void> {
    try {
      const sessionId = typeof command.session_id === "string" ? command.session_id : null;
      const shell = sessionId ? (this.shells.get(sessionId) ?? null) : null;
      if (sessionId && command.action !== "start" && !shell) {
        throw new RemoteRefusal(
          "session_not_found",
          "No such session on this computer.",
          "این سشن روی این کامپیوتر پیدا نشد.",
        );
      }
      const result = await this.ports.act(command, shell);
      this.out()?.reply(command.id, { ok: true, result: result ?? {} });
    } catch (error) {
      this.out()?.reply(command.id, { ok: false, error: refusalOf(error) });
    }
  }
}
