# CLI reference (`zharf-code`)

The `zharf-code` command runs and manages Zharf Code servers, background services, remote access, threads, workflows, and diagnostics. Run `zharf-code --help` or `zharf-code <command> --help` for full flags.

See [Install Zharf Code](./install.md#command-line) for installation (`curl -fsSL https://platform.zharf.ai/code/install.sh | sh`, `irm https://platform.zharf.ai/code/install.ps1 | iex`, or `npx zharf-code@latest`).

## Running and connecting

| Command                                  | Description                                                                                                                         |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `zharf-code [path]` / `zharf-code start` | Start a foreground server and open the web app (optionally in a project directory).                                                 |
| `zharf-code serve`                       | Start the server without opening a browser (`--lan`, `--tailscale-serve`, `--host`, `--port`, `--base-dir`).                        |
| `zharf-code app [path]`                  | Open a directory as a project/thread in the running desktop app.                                                                    |
| `zharf-code up`                          | Interactive setup for remote access (Zharf Connect and/or LAN) plus background service (`--connect`, `--lan`, `--no-lan`, `--yes`). |
| `zharf-code connect`                     | Manage Zharf Connect (`zharf-code connect`, `--for <email>`, `request`, `status`, `login`, `logout`, `link`, `unlink`).             |
| `zharf-code status`                      | Show how other devices can reach this host (`--json`).                                                                              |
| `zharf-code pair`                        | Generate a one-time pairing URL / QR code (`--tailscale`, `--scope <scope>`).                                                       |

## Background service and updates

| Command                       | Description                                                                                                                                         |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `zharf-code service`          | Manage the background service (`install`, `status`, `restart`, `uninstall`, `protect [--undo]`). See [Background service](./background-service.md). |
| `zharf-code update [version]` | Update `zharf-code` and the service (`--channel nightly`, `--allow-downgrade`, `--yes`).                                                            |
| `zharf-code install`          | Install this version as the `zharf-code` command. To install the background service, run `zharf-code service install`.                              |
| `zharf-code uninstall`        | Remove the launcher, background service, and downloaded versions (keeps `~/.zharf-code/userdata` and `service.env`).                                |

## Threads, projects, and workflows

| Command               | Description                                                                                                                                                                                                                                      |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `zharf-code thread`   | Script threads on the host (`start`, `send`, `show`, `configure`, `settle`, `unsettle`, `list`; supports `--wait`, `--json`, `--worktree`, `--provider`, `--model`, `--option`). See [Host scripts](./outside-agents.md#host-scripts-t3-thread). |
| `zharf-code project`  | Manage projects on the host (e.g. `zharf-code project add <path> --track <folder>`).                                                                                                                                                             |
| `zharf-code workflow` | Start and steer durable workflows (`start`, `list`, `show`, `resume`, `cancel`, `questions`, `signal`, `withdraw`, `hooks`, `store`). See [Workflows](./workflows.md).                                                                           |

## Environments, auth, themes, and policy

| Command                  | Description                                                                                                                                                                                   |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `zharf-code environment` | Name this environment on every device (`zharf-code environment name "Big Box"`, `--reset`), or link peer environments (`link <addr> --pairing-code <code> --access <mode>`, `--from <file>`). |
| `zharf-code auth`        | Manage pairing codes, sessions, and Zharf Connect device approvals (`pairing create`, `session list/revoke/issue`, `connect-device list/approve/revoke`).                                     |
| `zharf-code theme`       | Manage server-published themes (`set <id>`, `clear`, `show`). See [Appearance](./appearance.md#environment-themes).                                                                           |
| `zharf-code policy`      | Validate, inspect, sign, and generate MDM/GPO templates for [managed policies](./managed-policy.md) (`check`, `show`, `settings`, `templates`, `sign`).                                       |

## Diagnostics and maintenance

| Command                    | Description                                                                                                |
| -------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `zharf-code doctor`        | Inspect database size and reclaim disk space (`--dry-run`, `--fix`); names a settings file it cannot read. |
| `zharf-code browser setup` | One-time Linux host setup (AppArmor sandbox profile, libraries, fonts) for the headless preview browser.   |
| `zharf-code browser open`  | Open a URL in the thread's built-in browser or the default browser; Linux terminals use it as `BROWSER`.   |
| `zharf-code trace summary` | Summarize local server trace latency and errors (`--since 30m`, `--limit 50`).                             |
| `zharf-code triage`        | Launch Claude Code, Codex, or Antigravity in your terminal with the Zharf Code triage playbook.            |
| `zharf-code feedback`      | Send or inspect agent feedback reports (`list [--json]`, `--kind`, `--subject`, `--expected`, `--actual`). |
