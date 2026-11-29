/**
 * Persian digits for counts: in fa.json, every plain {n} whose n drives a plural in the same
 * message becomes {n, number}, which the ICU formatter prints with Persian digits («۱۲۳»). Only
 * plural arguments are changed: they are always numbers, while other placeholders can be text that
 * {n, number} would print as NaN. Idempotent; run after any batch is applied.
 *
 *   node zharf/i18n/fa-digits.ts
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const FA = NodePath.resolve(import.meta.dirname, "../../apps/web/src/i18n/translations/fa.json");
const fa = JSON.parse(NodeFS.readFileSync(FA, "utf8")) as Record<string, unknown>;

let entries = 0;
let replaced = 0;
for (const [key, value] of Object.entries(fa)) {
  if (typeof value !== "string") continue;
  const plurals = new Set([...value.matchAll(/\{\s*(\w+)\s*,\s*(?:plural|selectordinal)\s*,/g)].map((m) => m[1]!));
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
