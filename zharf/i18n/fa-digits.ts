// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- a one-shot maintenance script for the fork's tree; synchronous Node APIs keep it small.
/**
 * Persian digits for counts: each plain {n} that drives a plural in its message becomes {n, number}.
 * Only plural arguments: they are always numbers, while other placeholders may be text that
 * {n, number} would print as NaN. Idempotent: run after applying any batch.
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const FA = NodePath.resolve(import.meta.dirname, "../../apps/web/src/i18n/translations/fa.json");
const fa = JSON.parse(NodeFS.readFileSync(FA, "utf8")) as Record<string, unknown>;

let entries = 0;
let replaced = 0;
for (const [key, value] of Object.entries(fa)) {
  if (typeof value !== "string") continue;
  const plurals = new Set(
    [...value.matchAll(/\{\s*(\w+)\s*,\s*(?:plural|selectordinal)\s*,/g)].map((m) => m[1]!),
  );
  if (plurals.size === 0) continue;
  let changed = false;
  const next = value.replace(/\{\s*(\w+)\s*\}/g, (match, name: string) => {
    if (!plurals.has(name)) return match;
    changed = true;
    replaced += 1;
    return `{${name}, number}`;
  });
  if (changed) {
    fa[key] = next;
    entries += 1;
  }
}
NodeFS.writeFileSync(FA, `${JSON.stringify(fa, null, 2)}\n`);
console.log(`${replaced} placeholders in ${entries} entries now print Persian digits`);
