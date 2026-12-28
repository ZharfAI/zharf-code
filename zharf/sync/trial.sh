#!/usr/bin/env bash
# Tries a T3 Code release on Zharf Code without changing any branch people use:
#
#   zharf/sync/trial.sh v0.1.19 <empty output folder>
#
# Rebrands the tag onto try/<tag> (rebrand/sync-upstream.sh), merges it with the current commit in memory,
# and writes to the folder:
#   report.md     what a person has to settle; its first line is <!-- conflicts=N strings=N -->, which
#                 t3-release-watch.sh reads
#   sync.bundle   the rebranded commit, so the sync need not install and rebrand again:
#                 git fetch <folder>/sync.bundle try/v0.1.19:upstream-rebranded
# What the rebrand itself stumbles on (a T3 name the rules do not know, a restructured page) is in the report too.
set -euo pipefail

tag="${1:?usage: trial.sh <upstream tag> <output folder>}"
out="${2:?usage: trial.sh <upstream tag> <output folder>}"
cd "$(git rev-parse --show-toplevel)"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
ours="$(git rev-parse HEAD)"

git remote get-url upstream >/dev/null 2>&1 || git remote add upstream https://github.com/pingdotgg/t3code.git
git show-ref --quiet refs/heads/upstream-rebranded || git branch --quiet upstream-rebranded origin/upstream-rebranded
# The sync tool goes back to the branch it started from.
[[ -n "$(git branch --show-current)" ]] || git switch --quiet --create "trial-start"

rebrand=ok
SYNC_TRIAL=1 SYNC_BRANCH="try/$tag" GATE_LIMIT=200 zharf/rebrand/sync-upstream.sh "$tag" --skip-checks > "$out/rebrand.log" 2>&1 || rebrand=failed
cat "$out/rebrand.log"

names="$(sed -nE 's/^([0-9]+) brand finding\(s\)$/\1/p' "$out/rebrand.log" | tail -1)"
if [[ "$rebrand" == failed ]]; then
  {
    echo "<!-- rebrand failed -->"
    echo "The rebrand of ${tag} stopped, so the merge was not tried. The rules in \`zharf/rebrand\` need a look first."
    echo
    echo '```'
    tail -c 6000 "$out/rebrand.log"
    echo '```'
  } > "$out/report.md"
  exit 0
fi

git bundle create "$out/sync.bundle" "try/$tag" "^$ours" "^$tag" "^upstream-rebranded" 2>/dev/null

# In memory: exit 1 means conflicts, and the names follow the tree's id up to the first empty line.
merged="$(git merge-tree --write-tree --name-only --no-messages "$ours" "try/$tag")" || [[ $? == 1 ]]
conflicts="$(tail -n +2 <<< "$merged" | grep -v -E '/i18n/translations/|^pnpm-lock\.yaml$' | sort -u || true)"
count="$(grep -c . <<< "$conflicts" || true)"

new_strings() { # APP: English texts of the new release that main does not have
  node -e '
    const { execFileSync } = require("node:child_process");
    const read = (ref) => Object.keys(JSON.parse(execFileSync("git", ["show", `${ref}:apps/${process.argv[1]}/src/i18n/translations/en.json`], { maxBuffer: 1 << 28 })));
    const have = new Set(read(process.argv[2]));
    console.log(read(process.argv[3]).filter((key) => !have.has(key)).length);
  ' "$1" "$ours" "try/$tag"
}
web="$(new_strings web)" desktop="$(new_strings desktop)"
strings=$(( web + desktop ))

{
  echo "<!-- conflicts=${count} strings=${strings} -->"
  echo "T3 Code [${tag#v}](https://github.com/pingdotgg/t3code/releases/tag/${tag}), tried on ${ours:0:10}:"
  echo
  echo "- **${count}** file(s) to merge by hand"
  echo "- **${strings}** text(s) to translate (${web} web, ${desktop} desktop)"
  echo "- **${names:-0}** T3 name(s) the rebrand rules let through"
  echo
  echo "The steps are in [zharf/README.md](https://github.com/ZharfAI/zharf-code/blob/main/zharf/README.md)."
  if grep -q '^The rebrand needs a look\.$' "$out/rebrand.log"; then
    printf '\n<details>\n<summary>What the rebrand says</summary>\n\n```\n'
    # The backticks of a source line must not close the block.
    sed -n '/^rules: /,/^The rebrand needs a look/p' "$out/rebrand.log" | tr '`' "'" | head -c 20000
    printf '```\n\n</details>\n'
  fi
  if [[ "$count" != 0 ]]; then
    printf '\n<details>\n<summary>Files to merge by hand</summary>\n\n'
    sed 's/.*/- `&`/' <<< "$conflicts"
    printf '\n</details>\n'
  fi
} > "$out/report.md"
