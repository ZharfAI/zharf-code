// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- a one-shot maintenance script for the fork's tree; synchronous Node APIs keep it small.
/**
 * The Persian catalog: what is left, batches to translate, and a check that every translation keeps
 * the placeholders, plural and select branches and JSX of its English. Run with no arguments for
 * the commands; FA_APP=desktop works on the desktop app's catalog.
 */
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

const ROOT = NodePath.resolve(import.meta.dirname, "../..");
/** FA_APP=desktop works on the desktop app's catalog (native menus and dialogs) instead. */
const APP = process.env.FA_APP === "desktop" ? "desktop" : "web";
const CATALOGS = NodePath.join(ROOT, `apps/${APP}/src/i18n/translations`);
const EN_PATH = NodePath.join(CATALOGS, "en.json");
const FA_PATH = NodePath.join(CATALOGS, "fa.json");
/** Keys whose Persian is rightly the same as the English (names, commands). */
const SAME_PATH = NodePath.join(import.meta.dirname, "fa-same.txt");
/** The English each Persian entry was translated from, so `rekey` can follow an upstream sync. */
const SOURCE_PATH = NodePath.join(import.meta.dirname, `fa-source.${APP}.json`);

type Entry = string | ReadonlyArray<unknown>;
type Catalog = Record<string, Entry>;

const require = NodeModule.createRequire(import.meta.url);
// The ICU parser: the package's root up to T3 Code 0.1.15 (icu 0.1.x), its `parser` entry from
// 0.1.16 (icu 1.x).
const ICU_DIR = NodePath.join(ROOT, "node_modules/.pnpm/node_modules/@generaltranslation/icu");
const icuRoot = require(ICU_DIR) as Partial<IcuParser>;
const icu: IcuParser =
  typeof icuRoot.parse === "function"
    ? (icuRoot as IcuParser)
    : (require(NodePath.join(ICU_DIR, "dist/parser.cjs")) as IcuParser);

interface IcuParser {
  parse: (message: string) => ReadonlyArray<IcuNode>;
  TYPE: Record<string, number>;
}

interface IcuNode {
  type: number;
  value?: string;
  options?: Record<string, { value: ReadonlyArray<IcuNode> }>;
  children?: ReadonlyArray<IcuNode>;
}

const readJson = (path: string): Catalog =>
  NodeFS.existsSync(path) ? (JSON.parse(NodeFS.readFileSync(path, "utf8")) as Catalog) : {};
const same = (): Set<string> =>
  new Set(
    NodeFS.existsSync(SAME_PATH)
      ? NodeFS.readFileSync(SAME_PATH, "utf8").split(/\s+/).filter(Boolean)
      : [],
  );

/** Every argument, with the option keys of each plural or select, as a sorted signature. */
function icuShape(message: string): string {
  const out: string[] = [];
  const walk = (nodes: ReadonlyArray<IcuNode>, path: string) => {
    for (const node of nodes) {
      if (node.type === icu.TYPE.literal || node.type === icu.TYPE.pound) continue;
      // {n} and {n, number} carry the same value; Persian writes numbers as {n, number} so they
      // get Persian digits.
      const type = node.type === icu.TYPE.number ? icu.TYPE.argument : node.type;
      if (node.value !== undefined) out.push(`${path}${node.value}:${type}`);
      if (node.options) {
        for (const [option, branch] of Object.entries(node.options)) {
          out.push(`${path}${node.value}#${option}`);
          walk(branch.value, `${path}${node.value}#${option}/`);
        }
      }
      if (node.children) walk(node.children, `${path}<${node.value}>/`);
    }
  };
  walk(icu.parse(message), "");
  return [...new Set(out)].sort().join("|");
}

/** The JSX objects of a structured entry, each with its id, key and tag, ignoring their text. */
function listShape(value: ReadonlyArray<unknown>): string {
  const out: string[] = [];
  const walk = (piece: unknown) => {
    if (Array.isArray(piece)) return piece.forEach(walk);
    if (piece && typeof piece === "object") {
      const { i, k, t, v, c, d } = piece as Record<string, unknown>;
      // A Branch's data keeps its keys (d.t and the names in d.b); only the text in d.b changes.
      const data =
        d && typeof d === "object"
          ? {
              t: (d as Record<string, unknown>).t,
              b: Object.keys(((d as Record<string, unknown>).b as object | undefined) ?? {}).sort(),
            }
          : undefined;
      out.push(JSON.stringify({ i, k, t, v, data }));
      if (c !== undefined) walk(c);
    }
  };
  walk(value);
  return out.sort().join("|");
}

const textOf = (value: Entry): string =>
  typeof value === "string" ? value : JSON.stringify(value).replace(/\{"[^}]*\}/g, " ");

/** The words of a message without its placeholders and plural or select syntax. */
function bareText(value: Entry): string {
  if (typeof value !== "string") return textOf(value);
  const out: string[] = [];
  const walk = (nodes: ReadonlyArray<IcuNode>) => {
    for (const node of nodes) {
      if (node.type === icu.TYPE.literal && node.value !== undefined) out.push(node.value);
      if (node.options) for (const branch of Object.values(node.options)) walk(branch.value);
      if (node.children) walk(node.children);
    }
  };
  try {
    walk(icu.parse(value));
  } catch {
    return value;
  }
  return out.join(" ");
}

/** Words the glossary rules out, with the word to use. */
const GLOSSARY_SLIPS: ReadonlyArray<[RegExp, string]> = [
  [/رایانه/, "کامپیوتر"],
  [/زیرایجنت|زیر‌ایجنت/, "ساب‌ایجنت"],
  // «عامل» for agent; «سیستم‌عامل» (operating system) and «مدیرعامل» are other words.
  [/(?<!سیستم‌|سیستم|مدیر|ت)عامل(?:‌ها)?(?![ی])/, "ایجنت"],
  [/\bنشست/, "سشن"],
  [/مخزن/, "ریپو"],
  [/شاخه/, "برنچ"],
  [/ادغام/, "مرج"],
  [/مهارت/, "اسکیل"],
  [/وظیفه/, "تسک"],
  // «ترد» as a whole word only («گسترده»، «تردید» are other words).
  [/رشته‌ی گفت|(?<![؀-ۿ‌])ترد(?:‌ها)?(?![؀-ۿ])/, "گفت‌وگو"],
  [/گفتگو/, "گفت‌وگو"],
  [/نگهدارنده/, "مسئول ریپو"],
  [/پشته/, "استک"],
  [/متصل/, "وصل"],
  [/اعتبارنامه/, "کلید"],
  [/اتمام/, "تمام کردن"],
  [/رسانه/, "فایل یا عکس"],
];

function problems(
  key: string,
  en: Entry,
  fa: unknown,
  sameKeys: Set<string>,
): {
  errors: string[];
  warnings: string[];
} {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (typeof en === "string") {
    if (typeof fa !== "string") return { errors: ["must be a string, as in English"], warnings };
    try {
      if (icuShape(en) !== icuShape(fa)) {
        errors.push(`placeholders or branches differ: en ${icuShape(en)} / fa ${icuShape(fa)}`);
      }
    } catch (error) {
      errors.push(`ICU does not parse: ${(error as Error).message}`);
    }
  } else {
    if (!Array.isArray(fa))
      return { errors: ["must be a structured (array) entry, as in English"], warnings };
    if (listShape(en) !== listShape(fa))
      errors.push("JSX elements or variables differ from English");
  }
  const text = bareText(fa as Entry);
  const english = bareText(en);
  if (
    JSON.stringify(fa) === JSON.stringify(en) &&
    !sameKeys.has(key) &&
    /[a-z]{3,} [a-z]{3,}/.test(english)
  ) {
    warnings.push("same as the English (add the key to fa-same.txt if that is right)");
  }
  if (/[a-zA-Z]{3,}/.test(english) && !/[؀-ۿ]/.test(text) && !sameKeys.has(key)) {
    warnings.push("no Persian in the translation");
  }
  for (const [slip, word] of GLOSSARY_SLIPS) {
    if (slip.test(text)) warnings.push(`glossary: use «${word}» (found ${slip.source})`);
  }
  if (/[0-9]/.test(text) && !/[0-9]/.test(english)) {
    warnings.push("Latin digits that are not in the English");
  }
  return { errors, warnings };
}

/** Records, for every translated key, the English it was translated from. */
function writeSource(translated: Catalog): void {
  const source = Object.fromEntries(
    Object.keys(translated)
      .filter((key) => Object.hasOwn(en, key))
      .map((key) => [key, en[key]]),
  );
  NodeFS.writeFileSync(SOURCE_PATH, `${JSON.stringify(source, null, 2)}\n`);
}

const [command, ...args] = process.argv.slice(2);
const en = readJson(EN_PATH);
const fa = readJson(FA_PATH);
const sameKeys = same();
const pending = Object.keys(en).filter((key) => !Object.hasOwn(fa, key));

if (command === "status") {
  const total = Object.keys(en).length;
  const stale = Object.keys(fa).filter((key) => !Object.hasOwn(en, key));
  console.log(
    `${total - pending.length} of ${total} translated, ${pending.length} left, ${stale.length} stale`,
  );
} else if (command === "todo") {
  const from = Number(args[0] ?? 0);
  const count = Number(args[1] ?? 200);
  const batch = Object.fromEntries(pending.slice(from, from + count).map((key) => [key, en[key]]));
  const text = `${JSON.stringify(batch, null, 2)}\n`;
  if (args[2]) NodeFS.writeFileSync(args[2], text);
  else process.stdout.write(text);
} else if (command === "apply" || command === "validate" || command === "check") {
  // validate: apply's checks without writing, so several translators can check their own batches.
  const incoming: Catalog = command === "check" ? fa : readJson(args[0] ?? "");
  let accepted = 0;
  let refused = 0;
  let warned = 0;
  for (const [key, value] of Object.entries(incoming)) {
    if (!Object.hasOwn(en, key)) {
      console.log(`${key}: not in en.json`);
      refused += 1;
      continue;
    }
    const { errors, warnings } = problems(key, en[key]!, value, sameKeys);
    for (const message of [
      ...errors.map((e) => `ERROR ${e}`),
      ...warnings.map((w) => `warn  ${w}`),
    ]) {
      console.log(`${key}: ${message}  «${textOf(value as Entry).slice(0, 80)}»`);
    }
    if (warnings.length > 0) warned += 1;
    if (errors.length > 0) {
      refused += 1;
      continue;
    }
    accepted += 1;
    if (command === "apply") fa[key] = value as Entry;
  }
  if (command === "apply") {
    const ordered = Object.fromEntries(
      Object.keys(en)
        .filter((key) => Object.hasOwn(fa, key))
        .map((key) => [key, fa[key]]),
    );
    NodeFS.writeFileSync(FA_PATH, `${JSON.stringify(ordered, null, 2)}\n`);
    writeSource(ordered);
  }
  console.log(`${accepted} accepted, ${refused} refused, ${warned} with warnings`);
  if (refused > 0) process.exitCode = 1;
} else if (command === "rekey") {
  // After merging an upstream sync: en.json has new keys for changed English. A Persian entry
  // whose key is gone moves to the new key with the same English text; the rest are dropped,
  // and their English shows up in `todo`.
  const source = readJson(SOURCE_PATH);
  const byText = new Map<string, string[]>();
  for (const [key, value] of Object.entries(en)) {
    const text = JSON.stringify(value);
    byText.set(text, [...(byText.get(text) ?? []), key]);
  }
  const next: Catalog = {};
  let kept = 0;
  let moved = 0;
  let dropped = 0;
  for (const [key, value] of Object.entries(fa)) {
    if (Object.hasOwn(en, key)) {
      next[key] = value;
      kept += 1;
      continue;
    }
    const english = source[key];
    const targets = english === undefined ? [] : (byText.get(JSON.stringify(english)) ?? []);
    const free = targets.filter(
      (target) => !Object.hasOwn(fa, target) && !Object.hasOwn(next, target),
    );
    if (free.length > 0) {
      for (const target of free) next[target] = value;
      moved += 1;
    } else {
      dropped += 1;
    }
  }
  const ordered = Object.fromEntries(
    Object.keys(en)
      .filter((key) => Object.hasOwn(next, key))
      .map((key) => [key, next[key]]),
  );
  NodeFS.writeFileSync(FA_PATH, `${JSON.stringify(ordered, null, 2)}\n`);
  writeSource(ordered);
  const left = Object.keys(en).filter((key) => !Object.hasOwn(ordered, key)).length;
  console.log(`${kept} kept, ${moved} moved to new keys, ${dropped} dropped, ${left} to translate`);
} else {
  console.error(
    "usage: node zharf/i18n/fa.ts status | todo <from> <count> [out] | apply|validate <batch.json> | check | rekey",
  );
  process.exitCode = 2;
}
