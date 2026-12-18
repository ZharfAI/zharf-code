import type { ProviderInstanceId } from "@t3tools/contracts";

import { isZharfAgent } from "./zharfAgents";

/**
 * The model picker's left column (ModelPickerSidebar): Zharf's agents first, a line, then the
 * person's own logins, each with a short name under its logo. Several Claude logins share one
 * logo and their initials ("Claude (sina@…)" reads CS), so the name is what tells them apart.
 */

interface RailEntry {
  readonly instanceId: ProviderInstanceId;
  readonly displayName: string;
}

export interface RailCaption {
  /** The first line: the agent for a Zharf agent, the email's name for a login, else the name. */
  readonly title: string;
  /** The second, quieter line: the email's domain without ".com". */
  readonly detail?: string;
}

/** The agent each Zharf agent runs, named in the caption since its logo is Zharf's own. */
const ZHARF_AGENT_CAPTIONS: Readonly<Record<string, string>> = {
  zharfClaude: "Claude Code",
  zharfCodex: "Codex",
};

const EMAIL = /([^\s()<>@]+)@([^\s()<>@]+\.[^\s()<>@]+)/u;

export function railCaption(entry: RailEntry): RailCaption {
  const zharf = ZHARF_AGENT_CAPTIONS[entry.instanceId];
  if (zharf !== undefined) return { title: zharf };
  const email = EMAIL.exec(entry.displayName);
  if (email) {
    const name = email[1] ?? entry.displayName;
    const domain = email[2] ?? "";
    return { title: name, detail: domain.replace(/\.com$/iu, "") };
  }
  return { title: entry.displayName };
}

/** Whether a caption already tells this login apart, so the initials badge would repeat it. */
export const railCaptionNamesAccount = (caption: RailCaption): boolean =>
  caption.detail !== undefined;

/** Whether a line follows this entry: the last Zharf agent, with the person's own after it. */
export function railLineAfter(entries: ReadonlyArray<RailEntry>, index: number): boolean {
  const entry = entries[index];
  const next = entries[index + 1];
  return entry !== undefined && next !== undefined && isZharfAgent(entry) && !isZharfAgent(next);
}
