// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- a one-shot maintenance script for the fork's tree; synchronous Node APIs keep it small.
/**
 * Persian digits for counts: each plain placeholder that drives a plural in its message is printed
 * as a number. Only plural arguments: they are always numbers, while other placeholders may be text
 * that a number format refuses ("The variable must be a number"), so a number format on anything
 * else is taken off again. Idempotent: run after applying any batch.
 *
 *   node zharf/i18n/fa-digits.ts [catalog.json …]   (default: the web app's fa.json)
 *
 * Two forms: ICU strings ({n} → {n, number}), and from T3 Code 0.1.16 message trees, where a
 * placeholder is ["n"], a number ["n", "number"] and a plural ["n", "plural", { one: …, other: … }].
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const DEFAULT = NodePath.resolve(
  import.meta.dirname,
  "../../apps/web/src/i18n/translations/fa.json",
);

type Tree = unknown;

/** Placeholders known to be numbers though no plural uses them (fa-numbers.txt). */
const NUMBERS_PATH = NodePath.join(import.meta.dirname, "fa-numbers.txt");
const KNOWN_NUMBERS: ReadonlyMap<string, ReadonlySet<string>> = (() => {
  const map = new Map<string, Set<string>>();
  if (!NodeFS.existsSync(NUMBERS_PATH)) return map;
  for (const line of NodeFS.readFileSync(NUMBERS_PATH, "utf8").split("\n")) {
    const [key, name] = line.replace(/#.*/, "").trim().split(/\s+/);
    if (key && name) map.set(key, (map.get(key) ?? new Set()).add(name));
  }
  return map;
})();

/**
 * A message tree is a list of nodes: text, a placeholder ["n"] or ["n", "number"], a plural or
 * select ["n", "plural", { one: <list or text>, … }], or a JSX element { t, i, c: <list or text> }.
 */
const isPluralNode = (node: unknown): node is [string, string, Record<string, unknown>] =>
  Array.isArray(node) &&
  node.length >= 3 &&
  typeof node[0] === "string" &&
  typeof node[1] === "string" &&
  node[2] !== null &&
  typeof node[2] === "object" &&
  !Array.isArray(node[2]);

const isPlaceholder = (node: unknown): node is [string] | [string, "number"] =>
  Array.isArray(node) &&
  typeof node[0] === "string" &&
  (node.length === 1 || (node.length === 2 && node[1] === "number"));

/** The names of the plural (and ordinal) arguments anywhere in a list of nodes. */
function treePlurals(list: Tree, out = new Set<string>()): Set<string> {
  const visit = (node: unknown) => {
    if (isPluralNode(node)) {
      if (node[1] === "plural" || node[1] === "selectordinal") out.add(node[0]);
      for (const branch of Object.values(node[2])) treePlurals(branch, out);
    } else if (node !== null && typeof node === "object" && !Array.isArray(node)) {
      treePlurals((node as { c?: unknown }).c, out);
    }
  };
  if (Array.isArray(list)) for (const node of list) visit(node);
  return out;
}

function rewriteList(list: Tree, plurals: ReadonlySet<string>, count: { n: number }): Tree {
  if (!Array.isArray(list)) return list;
  return list.map((node: unknown) => {
    if (isPlaceholder(node)) {
      const wanted = plurals.has(node[0]);
      if (wanted === (node.length === 2)) return node;
      count.n += 1;
      return wanted ? [node[0], "number"] : [node[0]];
    }
    if (isPluralNode(node)) {
      const branches = Object.fromEntries(
        Object.entries(node[2]).map(([key, value]) => [key, rewriteList(value, plurals, count)]),
      );
      return [node[0], node[1], branches, ...node.slice(3)];
    }
    if (node !== null && typeof node === "object" && !Array.isArray(node) && "c" in node) {
      return { ...node, c: rewriteList((node as { c: unknown }).c, plurals, count) };
    }
    return node;
  });
}

function rewriteString(value: string, count: { n: number }): string {
  const plurals = new Set(
    [...value.matchAll(/\{\s*(\w+)\s*,\s*(?:plural|selectordinal)\s*,/g)].map((m) => m[1]!),
  );
  return value
    .replace(/\{\s*(\w+)\s*\}/g, (match, name: string) => {
      if (!plurals.has(name)) return match;
      count.n += 1;
      return `{${name}, number}`;
    })
    .replace(/\{\s*(\w+)\s*,\s*number\s*\}/g, (match, name: string) => {
      if (plurals.has(name)) return match;
      count.n += 1;
      return `{${name}}`;
    });
}

/** One catalog entry, rewritten; `count.n` grows by the placeholders changed. */
export function persianDigits(value: unknown, count = { n: 0 }, key = ""): unknown {
  if (typeof value === "string") return rewriteString(value, count);
  const numbers = treePlurals(value);
  for (const name of KNOWN_NUMBERS.get(key) ?? []) numbers.add(name);
  return rewriteList(value, numbers, count);
}

if (import.meta.main) {
  const files = process.argv.slice(2);
  for (const file of files.length > 0 ? files : [DEFAULT]) {
    const catalog = JSON.parse(NodeFS.readFileSync(file, "utf8")) as Record<string, unknown>;
    let entries = 0;
    let replaced = 0;
    for (const [key, value] of Object.entries(catalog)) {
      const count = { n: 0 };
      const next = persianDigits(value, count, key);
      if (count.n > 0) {
        catalog[key] = next;
        entries += 1;
        replaced += count.n;
      }
    }
    NodeFS.writeFileSync(file, `${JSON.stringify(catalog, null, 2)}\n`);
    console.log(
      `${NodePath.basename(file)}: ${replaced} placeholder(s) changed in ${entries} entries`,
    );
  }
}
