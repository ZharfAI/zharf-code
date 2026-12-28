/**
 * The platform's own tools (its MCP server, POST /mcp): how agents in Zharf Code make pictures,
 * speech, music and video, each paid from the wallet of the signed-in account.
 *
 * One JSON message in, one out. Work that takes longer than about 45 seconds answers with a job
 * id, asked about with `check_job` until it ends.
 */
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { named, ZharfPlatformError } from "./ZharfPlatform.ts";

const PROTOCOL = "2025-06-18";
/** The platform answers within about 45 seconds; the rest is a slow line carrying pictures. */
const CALL_TIMEOUT = "4 minutes";
const CHECK_EVERY = "5 seconds";
const LARGEST_DOWNLOAD = 512 * 1024 * 1024;

const Answer = Schema.Struct({
  result: Schema.optionalKey(
    Schema.Struct({
      content: Schema.optionalKey(
        Schema.Array(
          Schema.Struct({ type: Schema.String, text: Schema.optionalKey(Schema.String) }),
        ),
      ),
      structuredContent: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
      isError: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  error: Schema.optionalKey(Schema.Struct({ message: Schema.String })),
});

export interface ZharfToolAnswer {
  readonly text: string;
  readonly data: Readonly<Record<string, unknown>>;
}

const failed = (detail: string, cause?: unknown) => new ZharfPlatformError({ detail, cause });

/** One call. Never sent twice: most of them are charged, and the first may have arrived. */
export const callZharfTool = Effect.fn("ZharfTools.call")(function* (
  baseUrl: string,
  key: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
) {
  const client = yield* HttpClient.HttpClient;
  const response = yield* client
    .execute(
      HttpClientRequest.post(`${baseUrl}/mcp`).pipe(
        named,
        HttpClientRequest.bearerToken(key),
        HttpClientRequest.setHeaders({
          accept: "application/json",
          "mcp-protocol-version": PROTOCOL,
        }),
        HttpClientRequest.bodyJsonUnsafe({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      ),
    )
    .pipe(
      Effect.timeout(CALL_TIMEOUT),
      Effect.mapError((cause) =>
        failed(
          "The connection to platform.zharf.ai broke before the answer came. A paid request may still have been made and charged: call zharf_media_recent before sending it again.",
          cause,
        ),
      ),
    );
  if (response.status === 401) {
    return yield* failed("The platform no longer accepts this Zharf sign-in. Sign in again.");
  }
  const answer = yield* HttpClientResponse.schemaBodyJson(Answer)(response).pipe(
    Effect.mapError((cause) =>
      failed(`The platform did not answer the request (${response.status}).`, cause),
    ),
  );
  const text = (answer.result?.content ?? [])
    .flatMap((part) => (part.type === "text" && part.text ? [part.text] : []))
    .join("\n");
  if (answer.result === undefined || answer.result.isError === true) {
    return yield* failed(
      (text || answer.error?.message || `The platform refused this (${response.status}).`).slice(
        0,
        2_000,
      ),
    );
  }
  return { text, data: answer.result.structuredContent ?? {} } satisfies ZharfToolAnswer;
});

const word = (value: unknown) => (typeof value === "string" ? value : undefined);

/** Whether the answer is the finished work, or says that a job is still running. */
const isRunning = (data: ZharfToolAnswer["data"]) => {
  const status = word(data.status)?.toLowerCase();
  if (word(data.job_id) === undefined || status === undefined) return false;
  if (data.files_pending === true) return true;
  return !["succeeded", "completed", "done", "failed", "cancelled", "canceled", "expired"].includes(
    status,
  );
};

export type ZharfWork =
  | { readonly state: "done"; readonly data: ZharfToolAnswer["data"] }
  | { readonly state: "running"; readonly jobId: string };

/** Asks about a job until it ends or `wait` is over; the job itself goes on either way. */
export const awaitZharfWork = Effect.fn("ZharfTools.await")(function* (
  baseUrl: string,
  key: string,
  first: ZharfToolAnswer | { readonly jobId: string },
  wait: Duration.Input,
) {
  let data = "jobId" in first ? { job_id: first.jobId, status: "running" } : first.data;
  const until = (yield* Clock.currentTimeMillis) + Duration.toMillis(wait);
  while (isRunning(data)) {
    const jobId = word(data.job_id)!;
    if ((yield* Clock.currentTimeMillis) >= until) {
      return { state: "running", jobId } satisfies ZharfWork as ZharfWork;
    }
    yield* Effect.sleep(CHECK_EVERY);
    // Asking is free, so a broken connection is asked again until the wait is over.
    const next = yield* callZharfTool(baseUrl, key, "check_job", { job_id: jobId }).pipe(
      Effect.catchIf(
        (error) => error.cause !== undefined,
        () => Effect.succeed(null),
      ),
    );
    if (next !== null) data = { job_id: jobId, ...next.data };
  }
  const status = word(data.status)?.toLowerCase();
  if (status !== undefined && ["failed", "cancelled", "canceled", "expired"].includes(status)) {
    const error = data.error as { message?: unknown } | string | undefined;
    const reason = typeof error === "string" ? error : word(error?.message);
    return yield* failed(reason ?? `The work ended without a result (${status}).`);
  }
  return { state: "done", data } satisfies ZharfWork as ZharfWork;
});

/** The links in a finished answer: pictures, one sound, or a job's files. */
export const linksOf = (data: ZharfToolAnswer["data"]): ReadonlyArray<string> => {
  const list = [data.images, data.files].find((value) => Array.isArray(value) && value.length > 0);
  const urls = Array.isArray(list)
    ? list.map((entry: { url?: unknown } | null) => word(entry?.url))
    : [word(data.url)];
  return urls.flatMap((url) => (url === undefined ? [] : [url]));
};

const EXTENSIONS: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/ogg": "ogg",
  "audio/opus": "opus",
  "audio/flac": "flac",
  "audio/aac": "aac",
  "audio/mp4": "m4a",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
};

/** A finished file, from its link: the links last an hour and need no key. */
export const downloadZharfFile = Effect.fn("ZharfTools.download")(function* (url: string) {
  const client = yield* HttpClient.HttpClient;
  const fetched = client.execute(HttpClientRequest.get(url).pipe(named)).pipe(
    Effect.filterOrFail(
      (response) =>
        response.status === 200 &&
        Number(response.headers["content-length"] ?? 0) <= LARGEST_DOWNLOAD,
      (response) => failed(`The file could not be fetched (${response.status}).`),
    ),
    Effect.flatMap((response) =>
      Effect.map(response.arrayBuffer, (buffer) => ({
        bytes: new Uint8Array(buffer),
        type: (response.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase(),
      })),
    ),
    Effect.timeout("5 minutes"),
  );
  const { bytes, type } = yield* fetched.pipe(
    Effect.retry({ times: 2 }),
    Effect.mapError((cause) =>
      failed(
        `It was made and charged, but could not be downloaded. Fetch it within the hour: ${url}`,
        cause,
      ),
    ),
  );
  const inLink = /\.([a-z0-9]{2,5})(?:\?|$)/iu.exec(url)?.[1]?.toLowerCase();
  return { bytes, extension: EXTENSIONS[type] ?? inLink ?? "bin" };
});
