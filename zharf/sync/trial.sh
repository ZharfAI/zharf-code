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
# The rebrand is a commit, and a GitHub runner has no name to sign one with. This one is never pushed.
if ! git config user.email >/dev/null; then
  export GIT_AUTHOR_NAME="Zharf sync trial" GIT_AUTHOR_EMAIL="noreply@zharf.ai"
  export GIT_COMMITTER_NAME="$GIT_AUTHOR_NAME" GIT_COMMITTER_EMAIL="$GIT_AUTHOR_EMAIL"
fi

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

# What a merge without conflicts can still get wrong (zharf/README.md, "What a clean merge hides").
code=(apps/server/src apps/desktop/src apps/web/src 'packages/*/src' ':!*.test.*' ':!*/translations/*')
base="v$(git show "$ours:zharf/upstream-version" | tr -d '[:space:]')"
git fetch --quiet --no-tags upstream "refs/tags/${base}:refs/tags/${base}" 2>/dev/null || true
versions="$(git diff "$base" "$tag" -- "${code[@]}" 2>/dev/null \
  | sed -nE 's/^\+(export )?const ([A-Z][A-Z0-9_]*) = ("0\.[0-9]+\.[0-9]+[^"]*").*/\2 = \3/p' | sort -u || true)"
hosts() { git grep -hoE 'https?://[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+' "$1" -- "${code[@]}" | sort -u; }
addresses="$(comm -13 <(hosts "$ours") <(hosts "try/$tag") | grep -v -E '\.(test|example|invalid)$|example\.(com|org)$' || true)"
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
  if [[ -n "$versions" ]]; then
    printf '\nNew version checks. Our numbers start at 1.0.0 and pass every one of them, whatever T3 Code they are built on:\n\n'
    sed 's/.*/- `&`/' <<< "$versions"
  fi
  if [[ -n "$addresses" ]]; then
    printf '\nNew web addresses in the code:\n\n'
    sed 's/.*/- `&`/' <<< "$addresses"
  fi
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
