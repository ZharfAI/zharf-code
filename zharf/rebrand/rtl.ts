// Right to left for Persian: physical Tailwind utilities become their logical twins, which render
// the same in English and mirror in Persian. Rules, not hand edits, so every upstream release gets
// them and keeps merging. Only real Tailwind values are touched («left-aligned» in a sentence is
// not a class), and the centering idiom left-1/2 with -translate-x-1/2 stays as it is.
import type { Rule } from "./rules.ts";

const WEB_SOURCE = /^apps\/web\/src\/.*\.tsx?$/;
const TEST_FILE =
  /\.(test|browser\.test|spec)\.[cm]?[jt]sx?$|(^|\/)(test|tests|__tests__|fixtures)\//;

/** A class token starts after whitespace, a quote, a brace or bracket, or a variant's colon. */
const START = String.raw`(?<=^|[\s"'\x60{(\[:])`;
/** …and ends at whitespace, a quote, a closing brace or bracket, or a comma. */
const END = String.raw`(?=$|[\s"'\x60}),\]])`;
/** Tailwind spacing and inset values: numbers, fractions, px, auto, full, [arbitrary], (var). */
const VALUE = String.raw`(?:\d+(?:\.\d+)?|px|auto|full|\d+\/\d+|\[[^\]\s"'\x60]+\]|\([^)\s"'\x60]+\))`;

const SPACING: Record<string, string> = {
  ml: "ms",
  mr: "me",
  pl: "ps",
  pr: "pe",
  left: "inset-s",
  right: "inset-e",
  "scroll-ml": "scroll-ms",
  "scroll-mr": "scroll-me",
  "scroll-pl": "scroll-ps",
  "scroll-pr": "scroll-pe",
};

const CORNERS: Record<string, string> = { l: "s", r: "e", tl: "ss", tr: "se", bl: "es", br: "ee" };

export const RTL_RULES: readonly Rule[] = [
  {
    id: "rtl-spacing",
    find: new RegExp(
      `${START}(-?)(scroll-ml|scroll-mr|scroll-pl|scroll-pr|ml|mr|pl|pr|left|right)-(${VALUE})${END}`,
      "g",
    ),
    replace: (match) => {
      const [, sign, name, value] = /^(-?)([a-z-]+?)-(.+)$/.exec(match)!;
      // left-1/2 with -translate-x-1/2 centers; mirrored, it would sit a width off.
      if ((name === "left" || name === "right") && value === "1/2") return match;
      // The macOS window buttons stay top left in every language, and so does the room kept
      // for them.
      if (/controls|titlebar|traffic/i.test(value!)) return match;
      return `${sign}${SPACING[name!]}-${value}`;
    },
    only: WEB_SOURCE,
    not: TEST_FILE,
  },
  {
    id: "rtl-text-align",
    find: new RegExp(`${START}text-(left|right)${END}`, "g"),
    replace: (match) => (match.endsWith("left") ? "text-start" : "text-end"),
    only: WEB_SOURCE,
    not: TEST_FILE,
  },
  {
    id: "rtl-border-side",
    find: new RegExp(`${START}border-(l|r)(?=$|-|[\\s"'\\x60}),\\]])`, "g"),
    replace: (match) => (match.endsWith("l") ? "border-s" : "border-e"),
    only: WEB_SOURCE,
    not: TEST_FILE,
  },
  {
    id: "rtl-rounded-corner",
    find: new RegExp(`${START}rounded-(tl|tr|bl|br|l|r)(?=$|-|[\\s"'\\x60}),\\]])`, "g"),
    replace: (match) => `rounded-${CORNERS[match.slice("rounded-".length)]}`,
    only: WEB_SOURCE,
    not: TEST_FILE,
  },
];
