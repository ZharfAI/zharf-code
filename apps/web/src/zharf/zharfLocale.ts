/** Languages written right to left. Zharf Code ships Persian; the rest are listed for safety. */
const RIGHT_TO_LEFT = new Set(["fa", "ar", "he", "ur"]);

/** The page direction for a catalog locale such as `fa` or `fa-IR`. */
export function textDirection(locale: string): "rtl" | "ltr" {
  return RIGHT_TO_LEFT.has(locale.toLowerCase().split(/[-_]/)[0] ?? "") ? "rtl" : "ltr";
}
