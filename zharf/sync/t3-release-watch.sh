#!/bin/bash
# Once a day on the owner's Mac (launchd ai.zharf.t3-release-watch): has T3 Code published a stable release
# newer than the one Zharf Code is built on (zharf/upstream-version on main)? Then one Telegram message
# says so, again every 7 days until main has it. Nightlies do not count. It changes nothing but its own
# notes: the sync itself is zharf/README.md, "To take a new upstream release".
#
#   t3-release-watch.sh             one look
#   t3-release-watch.sh --print     one look: prints the message it would send, sends and records nothing
#   t3-release-watch.sh --test      sends one message that says the reminder works
#   t3-release-watch.sh --install   copies itself beside the Telegram settings and starts the daily job
#
# When the trial (.github/workflows/zharf-sync-trial.yml) has opened its issue for the release, the message
# carries its numbers. Everything it reads is public, so it needs no GitHub login.
set -uo pipefail
D="${ZHARF_WATCH_DIR:-$HOME/Library/Application Support/ZharfPlatform}"
S="${D}/t3-release-watch"
API="${ZHARF_WATCH_API:-https://api.github.com}" RAW="${ZHARF_WATCH_RAW:-https://raw.githubusercontent.com}"
UPSTREAM=pingdotgg/t3code FORK=ZharfAI/zharf-code REPEAT_S=604800
NOW="${ZHARF_WATCH_NOW:-$(date +%s)}"
LABEL=ai.zharf.t3-release-watch
print=0

say() { echo "$(date -u +%FT%TZ) t3-release-watch: $*"; }
get() { curl -fsSL -m 30 --retry 3 --retry-delay 5 -A t3-release-watch "$1"; }
num() { local v; v="$(cat "$1" 2>/dev/null)"; [[ "${v}" =~ ^[0-9]+$ ]] && echo "${v}" || echo 0; }

send() { # TEXT
  if (( print )); then printf '%s\n' "$1"; return 0; fi
  local token chat
  token="$(cat "${D}/telegram-bot-token" 2>/dev/null)" chat="$(cat "${D}/telegram-chat-id" 2>/dev/null)"
  [[ -n "${token}" && -n "${chat}" ]] || { say "telegram is not set up"; return 1; }
  # The address holds the token: through stdin, never in the process list.
  printf 'url = "https://api.telegram.org/bot%s/sendMessage"\n' "${token}" \
    | curl -fsS -m 20 --retry 3 --retry-delay 5 -o /dev/null -K - \
      --data-urlencode "chat_id=${chat}" --data-urlencode "text=$1" 2>/dev/null && return 0
  say "telegram: not sent; tomorrow's look tries again"; return 1
}

install_job() {
  mkdir -p "${S}" "$HOME/Library/LaunchAgents"
  install -m 755 "$0" "${D}/t3-release-watch.sh"
  local plist="$HOME/Library/LaunchAgents/${LABEL}.plist"
  cat > "${plist}" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>${D}/t3-release-watch.sh</string></array>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>10</integer><key>Minute</key><integer>30</integer></dict>
  <key>StandardOutPath</key><string>${S}/watch.log</string>
  <key>StandardErrorPath</key><string>${S}/watch.log</string>
</dict></plist>
EOF
  plutil -lint -s "${plist}" || exit 1
  launchctl bootout "gui/$(id -u)/${LABEL}" 2>/dev/null
  launchctl bootstrap "gui/$(id -u)" "${plist}" && say "installed: every day at 10:30"
}

case "${1:-}" in
  --install) install_job; exit ;;
  --print) print=1 ;;
  --test) send "یادآور نسخه‌های تازه‌ی T3 Code روشن است. هر روز بررسی می‌کند و فقط وقتی نسخه‌ی تازه‌ای آمده باشد پیام می‌دهد. (این پیام فقط آزمایشی است.)" && say "test message sent"; exit ;;
  "") ;;
  *) echo "usage: t3-release-watch.sh [--print | --test | --install]" >&2; exit 2 ;;
esac
(( print )) || mkdir -p "${S}"

failed() { # WHAT: three days in a row without an answer is worth a message, or silence would look like "no news"
  say "$1"
  (( print )) && exit 1
  local n=$(( $(num "${S}/failed") + 1 )); echo "${n}" > "${S}/failed"
  (( n % 3 == 0 )) && send "بررسی روزانه‌ی نسخه‌های T3 Code، ${n} روز است جواب نمی‌گیرد. تا درست شود، خبر نسخه‌ی تازه نمی‌رسد."
  exit 1
}

latest="$(get "${API}/repos/${UPSTREAM}/releases/latest" | jq -r '.tag_name // empty' 2>/dev/null)"
[[ "${latest}" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || failed "no stable release read from GitHub: '${latest}'"
base="$(get "${RAW}/${FORK}/main/zharf/upstream-version" | tr -d '[:space:]')"
[[ "${base}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || failed "no base version read from ${FORK}: '${base}'"
(( print )) || echo 0 > "${S}/failed"
latest="${latest#v}"

if [[ "$(printf '%s\n%s\n' "${base}" "${latest}" | sort -V | tail -1)" == "${base}" ]]; then
  say "up to date: T3 Code ${latest}, Zharf Code is on ${base}"; exit 0
fi

read -r told_version told_at < <(cat "${S}/told" 2>/dev/null; echo)
if (( ! print )) && [[ "${told_version:-}" == "${latest}" ]] && (( NOW - ${told_at:-0} < REPEAT_S )); then
  say "T3 Code ${latest} is out, already told"; exit 0
fi

# The trial's issue is titled "T3 Code <version>" and labelled t3-sync; its first line is <!-- conflicts=N strings=N -->.
# Only an issue the workflow itself opened counts: anyone can open one here.
numbers="" stopped=0
if issues="$(get "${API}/repos/${FORK}/issues?labels=t3-sync&state=all&per_page=30&creator=github-actions%5Bbot%5D")"; then
  first="$(jq -r --arg t "T3 Code ${latest}" 'map(select(.title == $t)) | .[0].body // empty' <<< "${issues}" | head -1 | tr -d '\r')"
  numbers="$(sed -nE 's/^<!-- conflicts=([0-9]+) strings=([0-9]+) -->$/\1 \2/p' <<< "${first}")"
  [[ "${first}" == "<!-- rebrand failed -->" ]] && stopped=1
fi

text="نسخه‌ی تازه‌ی T3 Code آمده است: ${latest}
Zharf Code هنوز روی ${base} است."
if [[ -n "${numbers}" ]]; then
  text+="

نتیجه‌ی آزمایش: ${numbers% *} فایل را باید دستی یکی کرد و ${numbers#* } متن ترجمه می‌خواهد."
elif (( stopped )); then
  text+="

آزمایش خودکار این نسخه نیمه‌کاره ماند و باید بررسی شود."
fi
text+="

برای شروع، به Claude بگویید: «Zharf Code را به ${latest} برسان»
تغییرات: https://github.com/${UPSTREAM}/releases/tag/v${latest}"

send "${text}" || exit 1
(( print )) || { echo "${latest} ${NOW}" > "${S}/told"; say "told: T3 Code ${latest}, Zharf Code is on ${base}"; }
