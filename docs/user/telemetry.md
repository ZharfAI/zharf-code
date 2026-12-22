# Product usage data and diagnostics

Zharf Code sends no product usage data: not what you do in it, how often, or with which models. It
does send Zharf [short problem reports](#problem-reports), which you can turn off.

It has no analytics endpoint, so the other events described on this page, including
[agent feedback](#agent-feedback), go nowhere unless the person running the server sets both `T3CODE_TELEMETRY_HOST` and `T3CODE_TELEMETRY_KEY` to a PostHog-compatible
endpoint of their own. With those set, the rest of this page describes what is sent and how to turn
it off. Prompts, responses, file contents, and credentials are never included (unless you approve an
agent feedback card with conversation text attached).

## Problem reports

Since version 1.4.0 the server tells `platform.zharf.ai`, at most once a minute:

- that this version of Zharf Code ran, once a day while it is open;
- that something failed, as one of a fixed list: a sign-in, installing or updating Codex or Claude
  Code, an agent that does not start, or a turn that ended in an error.

A report holds the app's version, the operating system and processor type, the agent and its
version, how many times it happened, and a short code for the cause, such as `disk_space` or
`network`. It never holds your code, prompts, answers, file or project names, paths, or the text of
an error. While you are signed in with Zharf, reports are sent with your sign-in, so support can see
what went wrong when you ask for help; otherwise they are anonymous. They are deleted after 90 days.

Turn them off in **Settings → Maintenance → Send problem reports**. Any of the switches under
[Disable telemetry](#disable-telemetry) turns them off too.

## Product usage events

With an endpoint set, the server sends usage events to it under a hashed random install ID (plus a hashed Zharf Connect account ID when signed in, and random client device IDs). Events contain provider, catalog model name (non-catalog models report as custom), reasoning effort, permission mode, turn/request outcome, duration, release channel, and token counts.

## Disable telemetry

- **Server / CLI**: Set `T3CODE_TELEMETRY_ENABLED=false` or `DO_NOT_TRACK=1` before starting (`DO_NOT_TRACK=1` takes precedence). CI environments (`CI`, `GITHUB_ACTIONS`, `GITLAB_CI`, `JENKINS_URL`) disable telemetry by default unless `T3CODE_TELEMETRY_ENABLED=true`.
- **Desktop app**: Export `T3CODE_TELEMETRY_ENABLED=false` or `DO_NOT_TRACK=1` in your shell profile (macOS/Linux) or user environment variables (Windows) and restart.
- **Managed policy**: Administrators can set `"telemetry": false` in [managed policy](./managed-policy.md#other-capabilities) for servers and desktop apps.
- **Mobile app**: Toggle **Send crash reports** and **Send connection traces** separately in **Settings → About Zharf Code → Diagnostics**.

## Relay connection diagnostics

Zharf Code releases are built without relay tracing, so they send none. A build made with `T3CODE_RELAY_CLIENT_OTLP_TRACES_*` set sends Zharf Connect connection timings, request paths, environment/thread IDs, and error types (no addresses, logs, or stack frames) to that OpenTelemetry endpoint. Disabled by the server telemetry opt-outs above or by `T3CODE_OTEL_SDK_DISABLED` / `OTEL_SDK_DISABLED`.

## Agent feedback

Optional tool for agents to report Zharf Code bugs or missing capabilities. Configure in **Settings → Labs → Agent feedback**:

- **Off** (default): Feedback tools and `zharf-code feedback` are disabled.
- **When I ask**: Agents submit a report only when you ask, shown as an interactive approval card before anything leaves your machine.
- **Automatic**: Also sends minimal automated reports (problem kind + tool/command name only—no text or conversation) when an agent hits a Zharf Code tool failure; enables `zharf-code feedback` CLI reporting (up to 10/hour).

Approval cards show exact payloads (expected/actual/workaround, turn outline with no text, and optional **Include the conversation** up to 16 KB). File paths, usernames, hostnames, git remotes, and secret-like strings are scrubbed before saving, and reports use one-off random IDs. Inspect local reports with `zharf-code feedback list [--json]`.

## Agent activity for mobile notifications

**Settings → Sharing & access → Publish agent activity** sends project/thread titles, model names, and turn status to the Zharf Connect relay for [mobile notifications and live activities](./mobile-notifications.md). This is independent of telemetry—turn it off directly on the host if you don't want it.

## Export diagnostics to your own OpenTelemetry receiver

Open **Settings → Maintenance → Diagnostics** (per environment) and enter OTLP HTTP endpoints (e.g. `http://localhost:4318/v1/traces`), save, and restart the server. Use **Test** to verify connectivity.

`T3CODE_OTLP_*_URL` and standard `OTEL_EXPORTER_OTLP_*` env vars override saved settings (use `T3CODE_OTLP_HEADERS` / `T3CODE_OTLP_PROTOCOL=http/protobuf` or the standard `OTEL_EXPORTER_OTLP_*` equivalents for auth and protobuf). Saved endpoints are sent without headers (neither `T3CODE_OTLP_HEADERS` nor `OTEL_EXPORTER_OTLP_*HEADERS`). For a collector that needs auth headers, set its endpoint with `T3CODE_OTLP_*_URL` plus `T3CODE_OTLP_HEADERS`, or with `OTEL_EXPORTER_OTLP_ENDPOINT` / `OTEL_EXPORTER_OTLP_<SIGNAL>_ENDPOINT` plus the matching `OTEL_EXPORTER_OTLP_[<SIGNAL>_]HEADERS`.
