/**
 * What a computer tells platform.zharf.ai about its work, in the shapes the console and the phone
 * apps read (zharf-platform docs/remote-control.md). Plain functions over the orchestration
 * contracts: nothing here reaches the network or the database.
 */
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import type {
  OrchestrationV2RuntimeRequest,
  OrchestrationV2ThreadShell,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as DateTime from "effect/DateTime";

export type RemoteObject = Record<string, unknown>;

/** Text over this is cut; a tool's output over OUTPUT_MAX. Clients read the rest by `items?before=`. */
const TEXT_MAX = 64 * 1024;
const OUTPUT_MAX = 8 * 1024;
const SUMMARY_MAX = 200;
/** A diff's lines, in bytes: an item or a request stays well under the platform's 64 KB an object. */
export const DIFF_BYTES = 16 * 1024;
/** A snapshot of a transcript, in bytes: the newest items that fit, so one post stays under 1 MB. */
const SNAPSHOT_BYTES = 700 * 1024;

export const bytesOf = (value: unknown): number => Buffer.byteLength(JSON.stringify(value), "utf8");
/** The modes a remote client may pick: never full access (docs/remote-control.md, Safety). */
export const REMOTE_RUNTIME_MODES = ["approval-required", "auto-accept-edits", "auto"] as const;

const ANSI = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-_]/g;

const plain = (text: string): string => text.replace(ANSI, "");

const iso = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value;
  if (value instanceof Date) return value.toISOString();
  if (DateTime.isDateTime(value)) return DateTime.formatIso(value);
  return null;
};

const cut = (text: string, max: number): { text: string; truncated: boolean } => {
  const clean = plain(text);
  return clean.length > max
    ? { text: clean.slice(0, max), truncated: true }
    : { text: clean, truncated: false };
};

const oneLine = (text: string): string => {
  const line = plain(text).replace(/\s+/g, " ").trim();
  return line.length > SUMMARY_MAX ? `${line.slice(0, SUMMARY_MAX - 1)}…` : line;
};

// ── Projects, sessions, agents ───────────────────────────────────────────────────────────────

export const projectOf = (project: OrchestrationProjectShell): RemoteObject | null =>
  project.archivedAt ? null : { id: project.id, name: project.title };

/** A thread's run state, as one of four words. */
export const sessionStatus = (
  shell: Pick<OrchestrationV2ThreadShell, "status" | "pendingRuntimeRequest">,
): string => {
  if (shell.pendingRuntimeRequest && shell.pendingRuntimeRequest.blocking !== false)
    return "waiting";
  switch (shell.status) {
    case "preparing":
    case "queued":
    case "starting":
    case "running":
      return "running";
    case "waiting":
      return "waiting";
    case "failed":
      return "error";
    default:
      return "idle";
  }
};

export const sessionOf = (shell: OrchestrationV2ThreadShell): RemoteObject => ({
  id: shell.id,
  project_id: shell.projectId,
  title: shell.title,
  agent_id: shell.providerInstanceId,
  model: shell.modelSelection.model,
  runtime_mode: shell.runtimeMode,
  interaction_mode: shell.interactionMode,
  status: sessionStatus(shell),
  updated_at: iso(shell.latestVisibleMessage?.updatedAt ?? shell.latestUserMessageAt ?? null),
  last_text: shell.latestVisibleMessage ? oneLine(shell.latestVisibleMessage.text) : null,
  pending_request_id: shell.pendingRuntimeRequest?.id ?? null,
});

/** The agents a remote client may start a session with: enabled and installed, with their models. */
export const agentsOf = (providers: ReadonlyArray<ServerProvider>): RemoteObject[] =>
  providers
    .filter((provider) => provider.enabled && provider.installed && provider.models.length > 0)
    .map((provider) => {
      const models = provider.models
        .filter((model) => !model.isLegacy)
        .map((model) => ({ id: model.slug, name: model.name }));
      const preferred =
        provider.models.find((model) => model.isDefault)?.slug ?? models[0]?.id ?? null;
      return {
        id: provider.instanceId,
        name: provider.displayName ?? provider.instanceId,
        driver: provider.driver,
        models,
        default_model: preferred,
      };
    });

// ── Diffs ────────────────────────────────────────────────────────────────────────────────────

interface Hunk {
  header: string;
  lines: { op: " " | "+" | "-"; text: string }[];
}

/** A unified diff's hunks; lines outside a hunk (headers) are left out. */
export function hunksOf(diff: string): Hunk[] {
  const hunks: Hunk[] = [];
  let current: Hunk | null = null;
  for (const raw of plain(diff).split("\n")) {
    if (raw.startsWith("@@")) {
      current = { header: raw, lines: [] };
      hunks.push(current);
    } else if (current && (raw.startsWith("+") || raw.startsWith("-") || raw.startsWith(" "))) {
      if (raw.startsWith("+++") || raw.startsWith("---")) continue;
      current.lines.push({ op: raw[0] as " " | "+" | "-", text: raw.slice(1) });
    }
  }
  return hunks;
}

const fileChange = (operation: string | undefined): string => {
  const word = (operation ?? "").toLowerCase();
  if (word.includes("add") || word.includes("create")) return "add";
  if (word.includes("delete") || word.includes("remove")) return "delete";
  if (word.includes("rename") || word.includes("move")) return "rename";
  return "edit";
};

type FileChangeItem = Extract<OrchestrationV2TurnItem, { type: "file_change" }>;

export function filesOf(item: FileChangeItem): RemoteObject[] {
  const first = item.changes?.[0];
  const hunks = item.diffStr
    ? hunksOf(item.diffStr)
    : item.oldStr !== undefined || item.newStr !== undefined
      ? [
          {
            header: "",
            lines: [
              ...(item.oldStr ?? "")
                .split("\n")
                .filter((line, index, all) => line !== "" || index < all.length - 1)
                .map((text) => ({ op: "-" as const, text })),
              ...(item.newStr ?? "")
                .split("\n")
                .filter((line, index, all) => line !== "" || index < all.length - 1)
                .map((text) => ({ op: "+" as const, text })),
            ],
          },
        ]
      : [];
  // A diff too long for a phone is cut; the computer keeps all of it.
  let budget = DIFF_BYTES;
  let truncated = false;
  const kept: Hunk[] = [];
  for (const hunk of hunks) {
    const lines: Hunk["lines"] = [];
    for (const line of hunk.lines) {
      const text = line.text.length > 500 ? `${line.text.slice(0, 500)}…` : line.text;
      const size = Buffer.byteLength(text, "utf8") + 16;
      if (size > budget) {
        truncated = true;
        break;
      }
      budget -= size;
      lines.push({ op: line.op, text });
    }
    if (lines.length > 0 || hunk.header) kept.push({ header: hunk.header, lines });
    if (truncated) break;
  }
  return [
    {
      path: first?.path ?? item.fileName,
      change: fileChange(first?.operation),
      ...(first?.oldPath ? { old_path: first.oldPath } : {}),
      hunks: kept,
      truncated,
    },
  ];
}

// ── Transcript items ─────────────────────────────────────────────────────────────────────────

const base = (item: OrchestrationV2TurnItem, kind: string): RemoteObject => ({
  id: item.id,
  kind,
  created_at: iso(item.startedAt ?? item.updatedAt),
  updated_at: iso(item.updatedAt),
  status: item.status,
});

const withText = (object: RemoteObject, text: string, max = TEXT_MAX): RemoteObject => {
  const { text: kept, truncated } = cut(text, max);
  return { ...object, text: kept, ...(truncated ? { text_truncated: true } : {}) };
};

/** One transcript entry, or null for what a remote screen does not show (checkpoints, markers). */
export function itemOf(item: OrchestrationV2TurnItem): RemoteObject | null {
  switch (item.type) {
    case "user_message":
      return withText(base(item, "user"), item.text);
    case "assistant_message":
      return { ...withText(base(item, "assistant"), item.text), streaming: item.streaming };
    case "reasoning":
      return { ...withText(base(item, "reasoning"), item.text), streaming: item.streaming };
    case "proposed_plan":
      return {
        ...withText(base(item, "notice"), item.markdown),
        title: "Plan",
        title_fa: "برنامه",
        streaming: item.streaming,
      };
    case "todo_list":
      return withText(
        { ...base(item, "notice"), title: "To do", title_fa: "کارها" },
        item.steps
          .map((step) => `${step.status === "completed" ? "✓" : "•"} ${step.text}`)
          .join("\n"),
      );
    case "command_execution": {
      const output = item.output === undefined ? null : cut(item.output, OUTPUT_MAX);
      return {
        ...base(item, "tool"),
        tool: {
          name: "command",
          title: item.title ?? oneLine(item.input),
          command: plain(item.input),
          output: output?.text ?? null,
          output_truncated: Boolean(output?.truncated || item.outputOmitted),
          exit_code: item.exitCode ?? null,
          failed:
            item.outputIndicatesFailure ?? (item.exitCode !== undefined && item.exitCode !== 0),
          status: item.status,
        },
      };
    }
    case "file_change":
      return {
        ...base(item, "file_change"),
        title: item.title ?? item.fileName,
        files: filesOf(item),
      };
    case "file_search":
      return {
        ...base(item, "tool"),
        tool: {
          name: "file_search",
          title: item.title ?? oneLine(item.pattern ?? "Search files"),
          status: item.status,
        },
      };
    case "web_search":
      return {
        ...base(item, "tool"),
        tool: {
          name: "web_search",
          title: item.title ?? oneLine((item.patterns ?? []).join(", ") || "Search the web"),
          status: item.status,
        },
      };
    case "approval_request":
      return withText(
        { ...base(item, "request"), request_id: item.requestId },
        item.prompt ?? item.reason ?? item.title ?? "",
      );
    case "user_input_request":
      return withText(
        { ...base(item, "request"), request_id: item.requestId },
        item.questions.map((question) => question.question).join("\n"),
      );
    case "error":
      return withText(
        base(item, "error"),
        (item.failure as { message?: string }).message ?? item.title ?? "Error",
      );
    case "system_notice":
      return withText(base(item, "notice"), item.message);
    case "run_interrupt_request":
    case "run_interrupt_result":
      return withText(base(item, "notice"), item.message);
    case "checkpoint":
      return null;
    default: {
      // Kinds added upstream later, and the rarer ones: a line with their title, when they have one.
      const title = (item as { title?: string | null }).title;
      return title ? withText(base(item, "notice"), title) : null;
    }
  }
}

/** A thread's transcript as a remote screen shows it: in order, the last `limit` entries. */
export function itemsOf(
  turnItems: ReadonlyArray<OrchestrationV2TurnItem>,
  limit: number,
  budgetBytes = SNAPSHOT_BYTES,
): { items: RemoteObject[]; more_before: boolean } {
  const shown = [...turnItems]
    .filter((item) => item.parentItemId === null)
    .sort((a, b) => a.ordinal - b.ordinal)
    .map(itemOf)
    .filter((item): item is RemoteObject => item !== null);
  // The newest first, until the count or the bytes run out; then back in order.
  const items: RemoteObject[] = [];
  let budget = budgetBytes;
  for (let index = shown.length - 1; index >= 0 && items.length < limit; index -= 1) {
    const size = bytesOf(shown[index]);
    if (size > budget && items.length > 0) break;
    budget -= size;
    items.push(shown[index]!);
  }
  items.reverse();
  return { items, more_before: items.length < shown.length };
}

// ── Requests ─────────────────────────────────────────────────────────────────────────────────

type ApprovalItem = Extract<OrchestrationV2TurnItem, { type: "approval_request" }>;
type QuestionItem = Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>;

const DECISIONS: Record<string, { decision: string; label: string; label_fa: string }> = {
  accept: { decision: "accept", label: "Allow once", label_fa: "فقط این بار" },
  acceptForSession: {
    decision: "accept_session",
    label: "Allow for this session",
    label_fa: "برای همین سشن",
  },
  acceptAlways: { decision: "accept_always", label: "Always allow", label_fa: "همیشه" },
  decline: { decision: "decline", label: "Deny", label_fa: "اجازه نمی‌دهم" },
  cancel: { decision: "cancel", label: "Cancel", label_fa: "لغو" },
};

/** Our decision word back to the orchestrator's. */
export const providerDecision = (decision: string): string | null =>
  Object.entries(DECISIONS).find(([, value]) => value.decision === decision)?.[0] ?? null;

const TITLES: Record<string, { title: string; title_fa: string }> = {
  command: { title: "Run a command", title_fa: "اجازهٔ اجرای فرمان" },
  "file-change": { title: "Change files", title_fa: "اجازهٔ تغییر فایل" },
  "file-read": { title: "Read files", title_fa: "اجازهٔ خواندن فایل" },
  permission: { title: "Permission", title_fa: "درخواست اجازه" },
  "mcp-elicitation": { title: "A tool asks", title_fa: "پرسش یک ابزار" },
  question: { title: "A question", title_fa: "ایجنت سؤال دارد" },
};

/** Request kinds a remote client may answer; the rest (sign-ins, tool calls) wait for the computer. */
const answerableKinds = new Set([
  "command",
  "file-read",
  "file-change",
  "permission",
  "user_input",
]);

const requestKind = (kind: string): string =>
  kind === "user_input"
    ? "question"
    : ["command", "file-change", "file-read", "permission"].includes(kind)
      ? kind
      : "other";

/**
 * The waiting request of a thread, with what a notification needs to answer it: its title, a
 * one-line summary, the command or the diff, and the options. Null when the item is not found.
 */
export function requestOf(input: {
  readonly sessionId: string;
  readonly request: Pick<OrchestrationV2RuntimeRequest, "id" | "kind" | "createdAt">;
  readonly items: ReadonlyArray<OrchestrationV2TurnItem>;
  /** Secrets and links: only the person at the computer answers them. */
  readonly userOnly?: boolean;
}): RemoteObject | null {
  const { request } = input;
  if (input.userOnly || !answerableKinds.has(request.kind)) {
    return {
      id: request.id,
      session_id: input.sessionId,
      kind: "other",
      title: "Answer on the computer",
      title_fa: "روی کامپیوتر جواب دهید",
      summary: "",
      options: [],
      questions: null,
      created_at: iso(request.createdAt),
    };
  }
  const item = input.items.find(
    (candidate): candidate is ApprovalItem | QuestionItem =>
      (candidate.type === "approval_request" || candidate.type === "user_input_request") &&
      candidate.requestId === request.id,
  );
  const kind = requestKind(request.kind);
  const titles = TITLES[kind] ?? TITLES.permission!;
  const common = {
    id: request.id,
    session_id: input.sessionId,
    kind,
    ...titles,
    created_at: iso(request.createdAt),
  };
  if (item?.type === "user_input_request") {
    return {
      ...common,
      summary: oneLine(item.questions[0]?.question ?? ""),
      options: null,
      questions: item.questions.map((question) => ({
        id: question.id,
        header: question.header,
        question: plain(question.question),
        options: (question.options ?? []).map((option) => ({
          label: option.label,
          description: option.description ?? null,
        })),
        multi_select: question.multiSelect ?? false,
        allow_custom: (question as { allowCustomAnswer?: boolean }).allowCustomAnswer ?? true,
      })),
    };
  }
  if (!item)
    return {
      ...common,
      summary: "",
      options: [DECISIONS.accept, DECISIONS.decline],
      questions: null,
    };
  const prompt = item.prompt ?? item.reason ?? item.title ?? "";
  // The command an approval names is in its prompt; a file change's diff is its sibling item's.
  const diffItem = input.items.find(
    (candidate): candidate is FileChangeItem =>
      candidate.type === "file_change" &&
      candidate.runId === item.runId &&
      candidate.status !== "completed",
  );
  const options = (
    item.options && item.options.length > 0
      ? item.options.map((option) => option.decision)
      : ["accept", "acceptForSession", "decline"]
  )
    .map((decision) => DECISIONS[decision])
    .filter((option): option is (typeof DECISIONS)[string] => option !== undefined);
  return {
    ...common,
    summary: oneLine(prompt),
    detail:
      kind === "command"
        ? { command: plain(prompt) }
        : diffItem
          ? { files: filesOf(diffItem) }
          : { text: cut(prompt, OUTPUT_MAX).text },
    options,
    questions: null,
  };
}
