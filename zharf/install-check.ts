// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-date, t3code/no-global-process-runtime -- a one-shot check for throwaway machines, with no Effect runtime.
/**
 * Runs the second install routes (apps/server/src/zharf/ZharfInstallScripts.ts) for real, the way the
 * server does, and asks each installed CLI its version. It installs into this user's home folder, so
 * it is for throwaway machines: .github/workflows/zharf-install-routes.yml. To try it on your own
 * computer, give it another HOME.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { secondInstallScript, shellCommand } from "../apps/server/src/zharf/ZharfInstallScripts.ts";

const windows = process.platform === "win32";
const home = (windows ? process.env.USERPROFILE : process.env.HOME) ?? NodeOS.homedir();
const localBin = NodePath.join(home, ".local", "bin");
const cli = {
  claudeAgent: NodePath.join(localBin, windows ? "claude.exe" : "claude"),
  codex: windows
    ? NodePath.join(
        process.env.LOCALAPPDATA ?? "",
        "Programs",
        "OpenAI",
        "Codex",
        "bin",
        "codex.exe",
      )
    : NodePath.join(localBin, "codex"),
} as const;

const only = process.argv[2];
let failed = false;
for (const driver of ["claudeAgent", "codex"] as const) {
  if (only !== undefined && only !== driver) continue;
  const script = shellCommand(process.platform, secondInstallScript(driver, process.platform)!);
  const started = Date.now();
  // As the server runs it: no input, and nothing of its output is kept.
  const install = NodeChildProcess.spawnSync(script.command, script.args, { stdio: "ignore" });
  const seconds = Math.round((Date.now() - started) / 1000);
  const version = NodeChildProcess.spawnSync(cli[driver], ["--version"], { encoding: "utf8" });
  const works = install.status === 0 && version.status === 0;
  failed ||= !works;
  console.log(
    `${works ? "ok" : "FAILED"} ${driver} on ${process.platform}-${process.arch}: exit ${install.status} in ${seconds} s, says ${version.stdout?.trim() || version.error?.message || "nothing"}`,
  );
}
process.exit(failed ? 1 : 0);
