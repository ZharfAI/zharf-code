// oxlint-disable effecttsgo/global-timers, effecttsgo/global-random -- a plain fetch loop with jittered backoff, started and stopped by ZharfRemote.ts.
/**
 * The computer's line to platform.zharf.ai for remote control (zharf-platform docs/remote-control.md):
 * connect, hold the command stream open, post what changed. Only outgoing HTTPS: nothing listens
 * here. The line comes back by itself after a cut, an engine restart or sleep, and after each
 * `hello` the bridge sends its whole state again, so the engine never needs to remember any of it.
 */

export interface RemoteHostInfo {
  readonly name: string;
  readonly os: "mac" | "windows" | "linux";
  readonly app: string;
  readonly version: string;
}

export interface RemoteCommand {
  readonly id: string;
  readonly kind: string;
  readonly [field: string]: unknown;
}

export type RemoteLinkStatus =
  | { readonly state: "connecting" }
  | { readonly state: "online" }
  | { readonly state: "offline"; readonly detail: string }
  /** The platform said no: the key, the account, or the feature. Tried again slowly. */
  | { readonly state: "refused"; readonly code: string; readonly detail: string }
  | { readonly state: "stopped" };

export interface RemoteLinkOptions {
  readonly baseUrl: string;
  readonly key: string;
  readonly hostId: string;
  readonly info: RemoteHostInfo;
  /** After every `hello`: send the whole state. */
  readonly onHello: () => void;
  readonly onCommand: (command: RemoteCommand) => void;
  /** The id was forgotten, or belongs to another account: make a new one before connecting again. */
  readonly onForgotten: () => void;
  /** The command stream ended: every watch it carried is over. */
  readonly onDisconnect?: () => void;
  readonly onStatus?: (status: RemoteLinkStatus) => void;
  readonly log?: (message: string, detail?: Record<string, unknown>) => void;
  readonly fetch?: typeof fetch;
  /** Waits between tries; the default grows from 1 s to 30 s, with jitter. */
  readonly backoffMs?: (attempt: number) => number;
  /** A stream that says nothing (not even a ping) this long is taken for dead. */
  readonly silenceMs?: number;
  /** How long a refusal waits before the next try. */
  readonly refusedMs?: number;
}

/** Frames are batched up to this many bytes a post. */
const POST_BYTES = 900 * 1024;
/** The platform takes a post of up to 4 MB: a frame bigger than this is a bug, dropped with a log. */
const FRAME_MAX_BYTES = 3 * 1024 * 1024;

const defaultBackoff = (attempt: number) =>
  Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5)) * (0.75 + Math.random() * 0.5);

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });

export class RemoteLink {
  private readonly options: RemoteLinkOptions;
  private readonly fetch: typeof fetch;
  private stopper = new AbortController();
  private stream: AbortController | null = null;
  private online = false;
  private queue: unknown[] = [];
  private flushing: Promise<void> | null = null;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<void> | null = null;

  constructor(options: RemoteLinkOptions) {
    this.options = options;
    this.fetch = options.fetch ?? fetch;
  }

  get isOnline(): boolean {
    return this.online;
  }

  start(): void {
    if (this.running) return;
    this.running = this.loop().finally(() => {
      this.running = null;
    });
  }

  /** Ends the line; resolves once its loop has stopped. */
  async stop(): Promise<void> {
    this.stopper.abort();
    this.stream?.abort();
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.queue = [];
    await this.running;
  }

  /** Queues a frame (state, items, reply). Frames made while offline are dropped: `hello` resends the state. */
  send(frame: unknown): void {
    if (!this.online || this.stopper.signal.aborted) return;
    this.queue.push(frame);
    if (!this.flushTimer)
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        void this.flush();
      }, 30);
  }

  reply(
    commandId: string,
    result:
      | { ok: true; result: unknown }
      | { ok: false; error: { code: string; message: string; message_fa: string } },
  ): void {
    this.send({ t: "reply", command_id: commandId, ...result });
  }

  private headers(json: boolean): Record<string, string> {
    return {
      authorization: `Bearer ${this.options.key}`,
      ...(json ? { "content-type": "application/json" } : {}),
      accept: json ? "application/json" : "text/event-stream",
    };
  }

  private status(status: RemoteLinkStatus): void {
    this.options.onStatus?.(status);
  }

  private async loop(): Promise<void> {
    const { baseUrl, hostId, info } = this.options;
    const signal = this.stopper.signal;
    let attempt = 0;
    while (!signal.aborted) {
      let waitMs = (this.options.backoffMs ?? defaultBackoff)(attempt);
      try {
        this.status({ state: "connecting" });
        const connected = await this.fetch(`${baseUrl}/api/remote/host/connect`, {
          method: "POST",
          headers: this.headers(true),
          body: JSON.stringify({ host_id: hostId, ...info }),
          signal,
        });
        if (!connected.ok) {
          const error = await errorOf(connected);
          if (error.code === "host_forgotten" || error.code === "host_taken") {
            this.status({ state: "refused", code: error.code, detail: error.message });
            this.options.onForgotten();
            return;
          }
          if (connected.status === 401 || connected.status === 403 || connected.status === 429) {
            this.status({ state: "refused", code: error.code, detail: error.message });
            waitMs = this.options.refusedMs ?? 5 * 60_000;
            attempt += 1;
            await sleep(waitMs, signal);
            continue;
          }
          throw new Error(`connect answered ${connected.status} ${error.code}`);
        }
        const ended = await this.listen();
        if (ended === "revoked") {
          this.status({
            state: "refused",
            code: "host_forgotten",
            detail: "This computer was forgotten.",
          });
          this.options.onForgotten();
          return;
        }
        // Another copy of the app took this computer's line: let it, and look again later.
        if (ended === "replaced") waitMs = 60_000;
        else attempt = 0;
      } catch (error) {
        if (signal.aborted) break;
        this.options.log?.("remote control: the line to the platform dropped", {
          error: String(error),
        });
        this.status({ state: "offline", detail: String(error) });
      }
      this.goOffline();
      attempt += 1;
      await sleep(waitMs, signal);
    }
    this.goOffline();
    this.status({ state: "stopped" });
  }

  private goOffline(): void {
    if (!this.online) return;
    this.online = false;
    this.queue = [];
    this.options.onDisconnect?.();
  }

  /** Reads the command stream until it ends; says how. */
  private async listen(): Promise<"ended" | "replaced" | "revoked"> {
    const { baseUrl, hostId } = this.options;
    const stream = new AbortController();
    this.stream = stream;
    const stop = () => stream.abort();
    this.stopper.signal.addEventListener("abort", stop, { once: true });
    const silenceMs = this.options.silenceMs ?? 70_000;
    let silence: ReturnType<typeof setTimeout> | null = null;
    const heard = () => {
      if (silence) clearTimeout(silence);
      silence = setTimeout(() => stream.abort(), silenceMs);
    };
    try {
      heard();
      const response = await this.fetch(
        `${baseUrl}/api/remote/host/commands?host_id=${encodeURIComponent(hostId)}`,
        {
          headers: this.headers(false),
          signal: stream.signal,
        },
      );
      if (!response.ok || !response.body)
        throw new Error(`commands answered ${response.status} ${(await errorOf(response)).code}`);
      const decoder = new TextDecoder();
      let buffer = "";
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        heard();
        buffer += decoder.decode(chunk, { stream: true });
        let at: number;
        while ((at = buffer.indexOf("\n\n")) >= 0) {
          const frame = buffer.slice(0, at);
          buffer = buffer.slice(at + 2);
          const name = /^event: (.*)$/m.exec(frame)?.[1];
          const data = /^data: (.*)$/m.exec(frame)?.[1];
          if (!name) continue;
          if (name === "hello") {
            this.online = true;
            this.status({ state: "online" });
            this.options.onHello();
          } else if (name === "command" && data) {
            let command: RemoteCommand | null = null;
            try {
              command = JSON.parse(data) as RemoteCommand;
            } catch {
              // a broken frame is skipped
            }
            if (command && typeof command.id === "string" && typeof command.kind === "string")
              this.options.onCommand(command);
          } else if (name === "replaced" || name === "revoked") {
            return name;
          }
        }
      }
      return "ended";
    } finally {
      if (silence) clearTimeout(silence);
      this.stopper.signal.removeEventListener("abort", stop);
      this.stream = null;
    }
  }

  private async flush(): Promise<void> {
    if (this.flushing) {
      await this.flushing;
      if (this.queue.length > 0) return this.flush();
      return;
    }
    this.flushing = (async () => {
      while (this.queue.length > 0 && this.online) {
        // As many frames as fit one post.
        const batch: unknown[] = [];
        let bytes = 0;
        while (this.queue.length > 0) {
          const size = Buffer.byteLength(JSON.stringify(this.queue[0]), "utf8");
          if (size > FRAME_MAX_BYTES) {
            this.options.log?.("remote control: a frame too big to send was dropped", {
              bytes: size,
            });
            this.queue.shift();
            continue;
          }
          if (batch.length > 0 && (bytes + size > POST_BYTES || batch.length >= 200)) break;
          batch.push(this.queue.shift());
          bytes += size;
        }
        if (batch.length === 0) continue;
        try {
          const response = await this.fetch(`${this.options.baseUrl}/api/remote/host/send`, {
            method: "POST",
            headers: this.headers(true),
            body: JSON.stringify({ host_id: this.options.hostId, frames: batch }),
            signal: this.stopper.signal,
          });
          // Not connected any more: the stream's end brings a new hello, which resends the state.
          if (!response.ok) {
            this.options.log?.("remote control: the platform refused a post", {
              status: response.status,
            });
            if (response.status === 409) this.stream?.abort();
          } else {
            // What the platform could not take (too big, a bad id) is said, so it is never lost quietly.
            const answer = (await response.json().catch(() => null)) as {
              rejected?: number;
            } | null;
            if (answer?.rejected)
              this.options.log?.("remote control: the platform left out some of what was sent", {
                rejected: answer.rejected,
              });
          }
        } catch (error) {
          if (this.stopper.signal.aborted) return;
          this.options.log?.("remote control: a post failed", { error: String(error) });
          // The line is likely down; the stream notices and reconnects, and hello resends the state.
          this.stream?.abort();
          return;
        }
      }
    })().finally(() => {
      this.flushing = null;
    });
    await this.flushing;
  }
}

async function errorOf(response: Response): Promise<{ code: string; message: string }> {
  try {
    const body = (await response.json()) as { error?: { code?: string; message?: string } };
    return {
      code: body.error?.code ?? `http_${response.status}`,
      message: body.error?.message ?? "",
    };
  } catch {
    return { code: `http_${response.status}`, message: "" };
  }
}
