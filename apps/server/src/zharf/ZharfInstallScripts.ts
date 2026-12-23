/**
 * The second way to install an agent's CLI, for a computer the vendor's own script does not work on.
 * claude.ai and chatgpt.com refuse or drop many connections from Iran, so the vendor script ends in
 * seconds and the agent could never be set up (zharf/README.md, "Installing the agents").
 *
 * - Codex: OpenAI's installer from the platform's mirror of Codex releases (Apache-2.0).
 * - Claude Code may not be redistributed, so it comes from Anthropic's own package on npm: the same
 *   program, checked against the SHA-512 npm publishes for it. It needs neither Node nor npm.
 *
 * Both leave the CLI where the vendor's script would (packages/shared/src/vendorCliInstall.ts), so
 * nothing else has to know which way it came.
 */
import type { VendorCliInstallDriver } from "@t3tools/shared/vendorCliInstall";

/** What the Claude Code scripts below exit with. None is a code curl, tar or a stopped shell gives. */
export const INSTALL_EXIT = {
  unreachable: 201,
  download: 202,
  checksum: 203,
  unsupported: 204,
  write: 205,
} as const;

const CLAUDE_POSIX = `set -u
registry=https://registry.npmjs.org
case "$(uname -s)" in
  Darwin) os=darwin ;;
  Linux) os=linux ;;
  *) exit ${INSTALL_EXIT.unsupported} ;;
esac
case "$(uname -m)" in
  arm64 | aarch64) cpu=arm64 ;;
  x86_64 | amd64) cpu=x64 ;;
  *) exit ${INSTALL_EXIT.unsupported} ;;
esac
if [ "$os" = darwin ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null)" = 1 ]; then cpu=arm64; fi
libc=
if [ "$os" = linux ]; then
  for loader in /lib/ld-musl-*; do [ -e "$loader" ] && libc=-musl; done
fi
work=$(mktemp -d) || exit ${INSTALL_EXIT.write}
trap 'rm -rf "$work"' EXIT
trap 'exit 130' INT TERM
curl -fsSL --connect-timeout 20 --max-time 60 --retry 3 -o "$work/release.json" "$registry/@anthropic-ai/claude-code-$os-$cpu$libc/latest" || exit ${INSTALL_EXIT.unreachable}
tarball=$(sed -n 's/.*"tarball":"\\([^"]*\\)".*/\\1/p' "$work/release.json")
wanted=$(sed -n 's/.*"integrity":"sha512-\\([^"]*\\)".*/\\1/p' "$work/release.json")
case "$tarball" in "$registry"/*) ;; *) exit ${INSTALL_EXIT.unreachable} ;; esac
[ -n "$wanted" ] || exit ${INSTALL_EXIT.checksum}
curl -fsSL --connect-timeout 20 --retry 3 -o "$work/claude.tgz" "$tarball" || exit ${INSTALL_EXIT.download}
if command -v sha512sum >/dev/null 2>&1; then sum=$(sha512sum "$work/claude.tgz"); else sum=$(shasum -a 512 "$work/claude.tgz"); fi
decoded=$(printf '%s' "$wanted" | { base64 -d 2>/dev/null || printf '%s' "$wanted" | base64 -D; } | od -An -v -tx1 | tr -d ' \\n')
[ "\${sum%% *}" = "$decoded" ] || exit ${INSTALL_EXIT.checksum}
tar -xzf "$work/claude.tgz" -C "$work" package/claude || exit ${INSTALL_EXIT.write}
mkdir -p "$HOME/.local/bin" || exit ${INSTALL_EXIT.write}
# Copied beside its place and then renamed, so a half-written program is never the one that runs.
new="$HOME/.local/bin/.claude-new-$$"
cp "$work/package/claude" "$new" && chmod 755 "$new" && mv -f "$new" "$HOME/.local/bin/claude" || { rm -f "$new"; exit ${INSTALL_EXIT.write}; }
`;

// Single quotes only: it is one argument to powershell.exe, which reads double quotes its own way.
const CLAUDE_WINDOWS = `$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$registry = 'https://registry.npmjs.org'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
if (-not [Environment]::Is64BitOperatingSystem) { exit ${INSTALL_EXIT.unsupported} }
$cpu = 'x64'
if (($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') -or ($env:PROCESSOR_ARCHITEW6432 -eq 'ARM64')) { $cpu = 'arm64' }
$work = Join-Path ([IO.Path]::GetTempPath()) ('zharf-claude-' + [Guid]::NewGuid().ToString('N'))
$code = ${INSTALL_EXIT.write}
try {
  New-Item -ItemType Directory -Force -Path $work | Out-Null
  $code = ${INSTALL_EXIT.unreachable}
  $release = Invoke-RestMethod -Uri ($registry + '/@anthropic-ai/claude-code-win32-' + $cpu + '/latest') -TimeoutSec 60
  $tarball = [string]$release.dist.tarball
  $wanted = [string]$release.dist.integrity
  if (-not $tarball.StartsWith($registry + '/')) { throw 'address' }
  $code = ${INSTALL_EXIT.download}
  $archive = Join-Path $work 'claude.tgz'
  Invoke-WebRequest -UseBasicParsing -Uri $tarball -OutFile $archive
  $code = ${INSTALL_EXIT.checksum}
  $sha = [Security.Cryptography.SHA512]::Create()
  $file = [IO.File]::OpenRead($archive)
  try { $sum = 'sha512-' + [Convert]::ToBase64String($sha.ComputeHash($file)) } finally { $file.Dispose() }
  if ($sum -cne $wanted) { throw 'checksum' }
  $code = ${INSTALL_EXIT.write}
  & (Join-Path $env:SystemRoot 'System32\\tar.exe') -xzf $archive -C $work package/claude.exe
  if ($LASTEXITCODE -ne 0) { throw 'tar' }
  $bin = Join-Path $env:USERPROFILE '.local\\bin'
  New-Item -ItemType Directory -Force -Path $bin | Out-Null
  Move-Item -Force -Path (Join-Path $work 'package\\claude.exe') -Destination (Join-Path $bin 'claude.exe')
  $code = 0
} catch {
} finally {
  Remove-Item -Recurse -Force -Path $work -ErrorAction SilentlyContinue
}
exit $code
`;

const SECOND_SCRIPTS: Partial<
  Record<VendorCliInstallDriver, { readonly posix: string; readonly windows: string }>
> = {
  claudeAgent: { posix: CLAUDE_POSIX, windows: CLAUDE_WINDOWS },
  codex: {
    posix:
      "curl -fsSL https://platform.zharf.ai/code/agents/codex/install.sh | CODEX_NON_INTERACTIVE=1 sh",
    windows:
      "$env:CODEX_NON_INTERACTIVE='1'; irm https://platform.zharf.ai/code/agents/codex/install.ps1 | iex",
  },
};

/** The script to run when the vendor's own left no usable CLI, or undefined when there is none. */
export const secondInstallScript = (
  driver: VendorCliInstallDriver,
  platform: NodeJS.Platform,
): string | undefined => SECOND_SCRIPTS[driver]?.[platform === "win32" ? "windows" : "posix"];

/** How the server runs an install script, a vendor's or one of these. */
export interface ScriptCommand {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
}

export function shellCommand(platform: NodeJS.Platform, script: string): ScriptCommand {
  if (platform === "win32") {
    return {
      command: "powershell.exe",
      args: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
    };
  }
  return { command: "/bin/sh", args: ["-c", script] };
}

/** What went wrong, for a code of the scripts above; undefined for any other. */
export const installExitDetail = (name: string, exitCode: number): string | undefined => {
  switch (exitCode) {
    case INSTALL_EXIT.unreachable:
      return `Could not reach the ${name} download servers. Check this computer's internet connection, then try again.`;
    case INSTALL_EXIT.download:
      return `The ${name} download stopped before it finished. Check this computer's internet connection, then try again.`;
    case INSTALL_EXIT.checksum:
      return `The ${name} download failed its checksum. Nothing was installed. Try again.`;
    case INSTALL_EXIT.unsupported:
      return `${name} is not supported on this computer.`;
    case INSTALL_EXIT.write:
      return `Could not save ${name} in your home folder. Check disk space and directory access.`;
    default:
      return undefined;
  }
};
