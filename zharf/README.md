# zharf/: how Zharf Code is kept apart from upstream

Zharf Code follows T3 Code's releases. Everything that makes it Zharf Code lives in this folder
or in a small number of commits on `main`, so a new upstream release merges in with few
conflicts.

## Branches, versions and tags

- **`upstream-rebranded`**: each commit is one upstream tag, rebranded by `rebrand/rebrand.ts`
  and never edited by hand. Its parents are the previous rebranded commit and the upstream tag,
  so the history stays connected to T3 Code's.
- **`main`**: `upstream-rebranded` plus the fork's own commits (the Zharf sign-in and agents,
  update and download addresses, release workflows, analytics off, problem reports). Releases are cut from here.
- **Versions** are Zharf Code's own, from `1.0.0`: a fix bumps the patch (`1.0.1`), and features
  or a new T3 Code base bump the minor (`1.1.0`). Tags are `v1.0.0`. `zharf/upstream-version`
  names the T3 Code release `main` is built on (set it when merging a sync); the release notes
  quote it. Releases up to 2026-11-29 were numbered `<upstream>-zharf.N` (last: `0.1.13-zharf.2`);
  `1.0.0` sorts above them, so installed copies update to it.
- **Version checks.** Upstream code compares the app's and server's versions with thresholds in
  T3 Code's numbering (`compareExactServiceVersions(version, "0.1.0")`, for example). Every such
  threshold today is below our base, so `1.x` passes them as `0.1.13` did. When a sync brings a
  threshold above the base (say `>= 0.1.20`), a Zharf build on an older base would pass it too:
  check new version literals when merging a sync.
- **Never push upstream's tags to origin.** Zharf Code's release workflow runs on `v1.0.0`-and-up
  tags (0.x tags are T3 Code's); `sync-upstream.sh` fetches the one tag it needs without the others.

To take a new upstream release, from `main` with a clean work tree:

```bash
git fetch upstream main
zharf/rebrand/sync-upstream.sh v0.1.13     # installs, rebrands, checks, writes upstream-rebranded
git merge upstream-rebranded               # fix conflicts, then run the tests
```

To try a tag without touching `upstream-rebranded`: `SYNC_BRANCH=try/<tag> zharf/rebrand/sync-upstream.sh <tag>`.

### The daily watch

Nobody has to remember to look for a new release:

1. **The trial** (`.github/workflows/zharf-sync-trial.yml`, `sync/trial.sh`), every morning on GitHub: when T3 Code
   has a stable release newer than `zharf/upstream-version`, it rebrands it, tries the merge into `main` in memory
   and opens one issue, "T3 Code <version>" (label `t3-sync`): files to merge by hand, texts to translate, T3
   names the rules do not know. It changes no branch. The rebranded commit is kept with the run as
   `sync.bundle`, so the sync can skip the install and the rebrand:
   `git fetch sync.bundle try/v0.1.19:upstream-rebranded`, if the issue names nothing the rebrand let through.
2. **The reminder** (`sync/t3-release-watch.sh`), every day at 10:30 on the owner's Mac (launchd
   `ai.zharf.t3-release-watch`): one Telegram message with the issue's numbers, again every 7 days until `main` is on that
   release. It runs there because the Telegram settings are there: the bot's token never goes into this public
   repository. `t3-release-watch.sh --print` shows the message without sending it; after a change here,
   run `zharf/sync/t3-release-watch.sh --install` on that Mac again.

The merge, the translation and the release stay with a person: upstream sometimes removes what the fork builds on
(plan mode, below), and a merge without conflicts can still lose a feature.

## What a clean merge hides

A sync can merge, pass its types and still be wrong. After each one, look at:

- **Analytics.** Zharf Code promises to send no usage data (`docs/user/telemetry.md`). Upstream rewrote it in 0.1.18
  so that it needs no key; `AnalyticsService` stays off here while `T3CODE_TELEMETRY_HOST` is not set, and the
  level is hidden from Settings (`useOffersTelemetry`). Look for a new sender, default or address.
- **Version checks.** Upstream compares launchers, servers and apps with its own numbers, and ours, from 1.0.0, pass
  every such check. A check that protects something needs our number too, as in `servicePreflight.ts`: launchers
  before 1.5.0 roll a database back unsafely.
- **Updates.** Everything comes from platform.zharf.ai: `cli/update.ts`, `cloud/selfUpdate.ts`, `cloud/npmRelease.ts`,
  `DesktopUpdates.ts`. Every computer downloads what an hourly check finds; upstream leaves laptops out.
- **Plan mode**, the **Zharf sign-in** (welcome page, Add provider, a provider's page), the **wallet** row and the refusal
  card, the **model rail**'s names, **Persian** direction and search: open each one.

The trial's issue lists new version checks and new addresses, so start there.

## Checks

`.github/workflows/zharf-ci.yml` runs on every pull request and on `main`: leftover T3 names, types and
lint, translation catalogs, and the package, web and server tests. Upstream's `ci.yml` stays disabled, since
it needs T3's own runners. The release workflow runs no tests, so merge only a green pull request.
A test that fails only here usually expects a T3 name: fix it in `rebrand/rules.ts`, not in the test, or
the next sync brings it back.

## The rebrand

`node zharf/rebrand/rebrand.ts --root <tree>` turns an upstream tree into Zharf Code in place:

1. **`rules.ts`**: text rules for names, addresses, app ids, the `zharf-code` command, the
   `~/.zharf-code` folder and machine-wide names (services, scheduled tasks, locks) that would
   collide with an official T3 Code installed on the same computer. Identifiers that other
   programs or stored data depend on are kept: storage keys, `T3CODE_*` variables, the `t3.json`
   project file, the `t3-code` MCP server name, `t3-thread://` links, internal package scopes.
2. **`delete.txt`**: upstream files the fork does not ship (T3's deploy and store workflows, its
   AUR packages).
3. **`overrides/`**: files copied over upstream's (icons, the wordmark component, README).
   To change the mark: edit `brand/mark.svg`, run `node zharf/brand/make-overrides.ts`, rebrand
   a tree, run `node scripts/export-brand-icons.ts` in it (needs Icon Composer, from Xcode),
   copy the PNG/ICO files it changed into `overrides/`, then run
   `zharf/brand/make-macos-icons.sh <tree>` for the three macOS icons.
4. **`sections/`**: Markdown sections replaced by heading (for example the download section of
   `docs/user/install.md`), so the rest of the page keeps following upstream.
5. **Formatting**: every changed file is formatted, so a longer name never makes a later
   hand-written commit reflow a whole file.
6. **Translations**: the General Translation catalogs are keyed by a hash of the English text, so
   every changed English string gets a new key; each translation is moved to it.
7. **`gate.ts`**: fails if any T3 name, domain or identity is left, apart from the identifiers in
   `KEEP` and known work in `PENDING`. `--strict` fails on the pending list too (T3's website and CI,
   the phone apps, the relay, the T3 Chat UI). Run it on build output as well:
   `node zharf/rebrand/gate.ts <dir> [--strict]`.

It is idempotent: running it on a rebranded tree changes nothing.

## The Zharf agents

Zharf Code adds no driver of its own. "Sign in with Zharf" saves a platform key, and the app
keeps provider instances of upstream's own drivers pointed at platform.zharf.ai. Checked live on
2026-11-27 (Claude Code 2.1.332, Codex 0.169, through the app server):

- **Claude Code** (`claudeAgent`): `ANTHROPIC_BASE_URL=https://platform.zharf.ai/anthropic`,
  `ANTHROPIC_AUTH_TOKEN=<key>`, `ANTHROPIC_API_KEY=""`, its own `homePath`, and
  `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`: without it each turn also calls
  api.anthropic.com, which is blocked from Iran.
- **Codex** (`codex`, `setupMode: "existing"`, its own `homePath`): `ZHARF_API_KEY=<key>` and
  launch arguments `-c model_provider="zharf" -c model_providers.zharf.{name,base_url,env_key,
  wire_api="responses"}`. A turn then contacts only platform.zharf.ai. Also
  `stream_max_retries=1`: Codex ignores `x-should-retry: false` and would retry a refusal five
  times (checked with codex-cli 0.174 on 2026-12-09: one retry, then the turn fails).
  `request_max_retries` keeps Codex's default, for dropped connections.
- **Models**: neither agent lists the platform's models by itself (Claude Code's gateway
  discovery did not, Codex lists its own catalogue), and the app refuses a model the instance
  does not advertise. So the platform's coding models (text out, tool calls) are written into
  each instance's `customModels`; DeepSeek, GLM and GPT models then run in both agents. Codex also
  gets the platform's two newest GPT generations, which an older Codex does not list (on
  2026-12-22 our mirror still gave out Codex 0.172, which had no GPT-6.3 Astra).

**Installing the agents** (`apps/server/src/zharf/ZharfInstallScripts.ts`, run by
`provider/VendorCliInstallation.ts`): the vendor's own script goes first. claude.ai and chatgpt.com
turn down many connections from Iran, so when it leaves no usable CLI a second route runs: Codex from
the platform's mirror, and Claude Code from Anthropic's own npm package, checked against npm's SHA-512
(it may not be redistributed). Neither needs Node. `.github/workflows/zharf-install-routes.yml` runs
both routes on a real Windows, Mac and Linux whenever they change.

**Sign in with Zharf** (`apps/server/src/zharf/`, hooked in from `builtInDrivers.ts`,
`ProviderInstanceRegistryHydration.ts` and the welcome page):

- On first start the server adds the two agents, `zharfClaude` and `zharfCodex`, with the
  variables above and a blank key, so a key or login in the user's shell never reaches the
  platform. One the user removes is not added again (`userdata/zharf-agents.json`), until they
  add it back from the Zharf card in Add provider, which saves only its id, driver and name: the
  server seeds again on every settings change, so the agent is pointed at the platform as it is
  saved.
- Two ways to sign in, as in Claude Code: a **Zharf account** (the platform's device flow,
  `client: "zharf-code"`), whose key spends the account's plan first, or an **API key** made by
  hand at `/keys` and pasted in, which the wallet always pays for. A pasted key is saved only once
  `GET /v1/balance` accepts it. Either key is saved as a secret variable in both agents (secret
  store, not `settings.json`), with the platform's coding models; the model list is refreshed in
  the background at each start.
- Saving the key rebuilds the agents, so the sign-in lives for the server's lifetime and each
  rebuilt agent gets the same one.
- The Zharf agents lead every agent list, but they cost a plan's allowance or the wallet: a new
  thread starts on the first ready agent on the user's own login (`defaultProviderDriverKind` in
  `apps/web/src/providerInstances.ts`) and on a Zharf agent only when none is ready. They share
  their logo with the user's own Claude Code and Codex, so their badge always says Z, keyed on the
  instance id since users rename agents.
- `ZHARF_CODE_PLATFORM_URL` points a development build at another platform;
  `ZHARF_CODE_AGENTS=off` leaves the agents out (the server's tests set it, since upstream's
  tests expect only upstream's agents).
- The welcome page and Add provider lead with this sign-in, and the Zharf agents' rows have no
  sign-in of their own. The server sends the Zharf agents first in its provider list
  (`orderProviderSnapshots`), so every client lists them first.

**Plans** (`ZharfPlan.ts`; the platform's side: `docs/zharf-code.md` in zharf-platform):

- A ژرف‌یار plan pays for a sign-in's key. Its usage is read from `GET /v1/balance` only (every
  5 minutes, after a turn, after a refusal): a bar for the plan's allowance, one for a trial's
  day, and the wallet beside them (`usageLimits.wallet`), with «ادامه با کیف پول». Codex also
  reports the platform's `x-codex-*` headers as rate limits for any provider (checked with
  codex-cli 0.174: `account/rateLimits/updated` arrives, `account/rateLimits/read` refuses
  without a ChatGPT login); `withZharfAuth` drops the agent's own usage, so one plan never shows
  as two accounts. An older platform without `plan` shows the balance as before.
- When the plan or the wallet will not pay (402/403 from the platform), the agent's raw error is
  replaced on the turn's terminal failure with a usage limit and a `zharf_*` code
  (`@t3tools/shared/zharfPlan`): the thread stops and asks, holds its queue, and the composer's
  card names what happened and offers «ادامه با کیف پول», top-up and plans; Resume tries again.
  Codex passes on only the platform's words, so the code comes from them, or from the balance
  read just after and the model's tier (`GET /api/plans`).
- The switch rides the reset-credit request (`provider.consumeResetCredit`) with the ids in
  `@t3tools/shared/zharfPlan`, so it needs no request of its own.

**Top-up** (`ZharfTopUp.tsx`, `ZharfSignIn.ts`; the platform's `/v1/topup`): both «افزایش اعتبار»
buttons open a dialog with the platform's amounts, start the payment and open the bank's page in the
browser. The server asks how it ended every 15 seconds and reads the balance once it is paid, so the
wallet is right even when the app was closed meanwhile. Starting is never sent twice: every start is
a payment. A pasted key cannot start one and opens the wallet page.

**Media tools** (`apps/server/src/mcp/toolkits/zharfMedia/`, `ZharfTools.ts`): every agent in a
thread, the user's own Claude Code and Codex included, gets `zharf_make_image` and its siblings from
Zharf Code's own MCP server while Zharf is signed in and `zharfMediaTools` is on. They call the
platform's MCP server (`POST /mcp`) with the sign-in's key and save what comes back as files.

- Always paid from the wallet: a plan covers text only. So they refuse threads in Supervised and
  Plan mode, where nothing on the agent's side would ask first.
- Everything is checked before the paid call: the files read and the folder written must be inside
  the thread's folder (anywhere in Full access), symlinks followed. Nothing is ever overwritten.
- A paid call is never sent twice. Work over 45 seconds comes back as a job, which `check_job` follows
  for 10 minutes; then the agent gets a `jobId` to go on with.

**Problem reports** (`ZharfReports.ts`): to the platform's `POST /api/app-reports`. What is sent, and
the switches, are in `docs/user/telemetry.md`; keep that page true when adding one. The platform keeps
the same closed lists (`src/toolSupport.ts`), so a new event or agent is added there first.

**Plan mode** (`apps/web/src/zharf/zharfPlanMode.ts`, `ZharfPlanSwitch.tsx`): upstream removed the
switch from its apps on 2026-11-08 (#33131) and sends every message with `interactionMode: "default"`,
which also undid plan mode set on the platform's remote page. The engine and the agents kept it. Here
the thread's own mode is sent (`ChatView`, `useComposerSend`, `useComposerResume`,
`useMultipleModelSend`, `useThreadLifecycle`), a button in `ComposerControlsBar` changes it, and a
notice above the composer carries out a finished plan. After a sync, look for new
`DEFAULT_INTERACTION_MODE` in the web app's send paths.

## Updates

The desktop app checks platform.zharf.ai hourly, downloads what it finds, and on macOS and Windows
installs it when the app quits; on Linux, where a `.deb` asks for a password, it waits for Restart
to update (`apps/desktop/src/updates/DesktopUpdates.ts`). Upstream checks every four hours and
downloads only when asked.

## claude-swap accounts

When [claude-swap](https://github.com/realiti4/claude-swap) (`cswap`) is on PATH, the server
adds a Claude Code agent for each account in its `sequence.json`, at the same start step and with
the same "removed stays removed" record (`userdata/claude-swap-agents.json`). macOS and Linux only:
the Claude SDK cannot launch a script on Windows.

Each agent's `binaryPath` is a script running `cswap run <account> -- "$@"`, not a session folder
as `homePath`. cswap never keeps a second copy of the active account's login, because the copies
drift once the refresh token rotates, and `cswap auto` changes which account is active. So for the
active account cswap runs plain `claude` on the default login, and for the others it refreshes the
session profile first. As with `cswap run` in a terminal, a thread on the active account runs on
the default login, so a cswap switch during the thread moves it to the new account.
`ZHARF_CODE_CLAUDE_SWAP_DIR` points at another cswap folder.

## Brand

- Name: Zharf Code. Command: `zharf-code`. App id: `ai.zharf.code`. URL scheme: `zharfcode://`.
- Home folder: `~/.zharf-code`. Worktree branches: `zharf/<hex>`.
- Site, downloads and updates: <https://platform.zharf.ai/code>.
- Legal pages: <https://zharf.ai/privacy>, <https://zharf.ai/terms>. Contact: security@zharf.ai.
- The mark is the ZharfAI mark from the ZharfAI stationery kit (`brand/mark.svg`).
