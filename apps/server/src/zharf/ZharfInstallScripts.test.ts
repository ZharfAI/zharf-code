import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { INSTALL_EXIT, installExitDetail, secondInstallScript } from "./ZharfInstallScripts.ts";

const cli = `#!/bin/sh\necho '2.1.400 (Claude Code)'\n`;

/**
 * Runs the POSIX script against a stand-in for npm: `curl` here copies the release and the archive
 * from a folder, and answers nothing that is not there.
 */
const run = Effect.fn("ZharfInstallScripts.test.run")(function* (
  change: { readonly release?: (json: string) => string; readonly archive?: false } = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "zharf-install-script-" });
  const sh = (script: string, env: Record<string, string> = {}) =>
    spawner
      .exitCode(ChildProcess.make("/bin/sh", ["-c", script], { env, extendEnv: true, cwd: root }))
      .pipe(Effect.map(Number));
  yield* fs.makeDirectory(`${root}/npm/package`, { recursive: true });
  yield* fs.makeDirectory(`${root}/bin`);
  yield* fs.makeDirectory(`${root}/home`);
  yield* fs.writeFileString(`${root}/npm/package/claude`, cli, { mode: 0o755 });
  yield* sh(
    `cd npm && tar -czf claude.tgz package && { openssl dgst -sha512 -binary claude.tgz | openssl base64 -A > sum; }`,
  );
  const json = JSON.stringify({
    version: "2.1.400",
    dist: {
      integrity: `sha512-${yield* fs.readFileString(`${root}/npm/sum`)}`,
      tarball: "https://registry.npmjs.org/@anthropic-ai/claude-code-any/-/claude.tgz",
    },
  });
  yield* fs.writeFileString(`${root}/npm/latest`, change.release?.(json) ?? json);
  if (change.archive === false) yield* fs.remove(`${root}/npm/claude.tgz`);
  yield* fs.writeFileString(
    `${root}/bin/curl`,
    `#!/bin/sh\nwhile [ $# -gt 0 ]; do case "$1" in -o) out=$2; shift ;; https://*) url=$1 ;; esac; shift; done\ncp "${root}/npm/\${url##*/}" "$out" 2>/dev/null || exit 22\n`,
    { mode: 0o755 },
  );
  const home = `${root}/home`;
  const exitCode = yield* sh(secondInstallScript("claudeAgent", "linux")!, {
    HOME: home,
    TMPDIR: root,
    PATH: `${root}/bin:/usr/bin:/bin:/usr/sbin:/sbin`,
  });
  const installed = `${home}/.local/bin/claude`;
  return {
    exitCode,
    files: (yield* fs.exists(`${home}/.local/bin`))
      ? yield* fs.readDirectory(`${home}/.local/bin`)
      : [],
    text: (yield* fs.exists(installed)) ? yield* fs.readFileString(installed) : null,
    starts: (yield* fs.exists(installed)) ? yield* sh(`"${installed}" --version`) : null,
    left: (yield* fs.readDirectory(root)).filter((name) => name.startsWith("tmp")),
  };
});

describe.skipIf(HostProcess.Platform.defaultValue() === "win32")(
  "the npm route to Claude Code",
  () => {
    it.live("puts the program where Anthropic's own installer does, and nothing else", () =>
      Effect.gen(function* () {
        const result = yield* run();
        assert.deepStrictEqual(result, {
          exitCode: 0,
          files: ["claude"],
          text: cli,
          starts: 0,
          left: [],
        });
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    );

    it.live("installs nothing that npm's checksum does not match", () =>
      Effect.gen(function* () {
        const result = yield* run({
          release: (json) => json.replace(/sha512-..../u, "sha512-AAAA"),
        });
        assert.deepInclude(result, { exitCode: INSTALL_EXIT.checksum, files: [], text: null });
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    );

    it.live("takes the archive from npm only", () =>
      Effect.gen(function* () {
        const result = yield* run({
          release: (json) => json.replace("registry.npmjs.org", "elsewhere.example"),
        });
        assert.deepInclude(result, { exitCode: INSTALL_EXIT.unreachable, files: [] });
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    );

    it.live("says when the download is what failed", () =>
      Effect.gen(function* () {
        const result = yield* run({ archive: false });
        assert.deepInclude(result, { exitCode: INSTALL_EXIT.download, files: [] });
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    );
  },
);

describe("second install routes", () => {
  it("exist for the two Zharf agents, on every system", () => {
    for (const platform of ["win32", "darwin", "linux"] as const) {
      assert.isString(secondInstallScript("claudeAgent", platform));
      assert.include(
        secondInstallScript("codex", platform)!,
        "https://platform.zharf.ai/code/agents/codex/",
      );
      assert.isUndefined(secondInstallScript("antigravity", platform));
    }
  });

  it("holds no double quote on Windows, where the script is one argument", () => {
    assert.notInclude(secondInstallScript("claudeAgent", "win32")!, '"');
  });

  it("explains each of its own exit codes and no other", () => {
    for (const code of Object.values(INSTALL_EXIT)) {
      assert.include(installExitDetail("Claude Code", code)!, "Claude Code");
    }
    assert.isUndefined(installExitDetail("Claude Code", 1));
  });
});
