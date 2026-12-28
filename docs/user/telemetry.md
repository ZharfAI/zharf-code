# Product usage data and diagnostics

Zharf Code sends no product usage data: not what you do in it, how often, or with which models. It
does send Zharf [short problem reports](#problem-reports), which you can turn off.

It has no analytics endpoint, so usage events and [agent feedback](#agent-feedback) go nowhere, and
Settings has no telemetry level to choose, unless the person running the server sets
`T3CODE_TELEMETRY_HOST` to an endpoint of their own that takes the app's `/v2/events` requests. The
level (`off`, `minimal` or `full`) then appears in **Settings → General → Privacy & telemetry**.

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

## Disable telemetry

- **Server / CLI**: Set `T3CODE_TELEMETRY_ENABLED=false`, `T3CODE_TELEMETRY_TIER=off` or `DO_NOT_TRACK=1` before starting (`DO_NOT_TRACK=1` takes precedence). CI environments (`CI`, `GITHUB_ACTIONS`, `GITLAB_CI`, `JENKINS_URL`) disable telemetry by default unless `T3CODE_TELEMETRY_ENABLED=true`.
- **Desktop app**: Export one of them in your shell profile (macOS/Linux) or PowerShell profile (Windows) and restart.
- **Managed policy**: Administrators can set `"telemetry": false` in [managed policy](./managed-policy.md#other-capabilities) for servers and desktop apps.

## Relay connection diagnostics

Zharf Code releases are built without relay tracing, so they send none. A build made with `T3CODE_RELAY_CLIENT_OTLP_TRACES_*` set sends Zharf Connect connection timings, request paths, environment/thread IDs, and error types (no addresses, logs, or stack frames) to that OpenTelemetry endpoint. Disabled by the server telemetry opt-outs above or by `T3CODE_OTEL_SDK_DISABLED` / `OTEL_SDK_DISABLED`.

## Agent feedback

Ask your agent to report a Zharf Code bug or missing capability. Zharf Code has [no endpoint to send reports to](#product-usage-data-and-diagnostics), so they stay on your machine, where `zharf-code feedback list` shows them. Choose how reports are sent in **Settings → Maintenance → Agent feedback**.

- **When I ask** shows you a report when you ask for one. Nothing is sent until you approve it.
- **Off** (default) disables feedback tools and `zharf-code feedback`.
- **Automatic** also lets agents report Zharf Code problems on their own. These reports can include the problem kind, tool or command name, error code, provider, and model. They exclude report and conversation text. This mode enables `zharf-code feedback` CLI reporting (up to 10 reports per hour).

A report you approve contains what the agent expected, what happened, and any workaround (up to 300 characters each), plus an outline of recent turns without their text. If you select **Include the conversation**, it also contains up to 16 KB of conversation text. A report sent without a card contains only the problem kind, the tool or command name, the error code when known, and the provider and model.

Before saving a report, Zharf Code tries to remove your home folder, username, hostname, workspace paths, branch, project title, Git remotes, and secret-like strings. This is best effort, so read the preview. Reports are sent without your install ID or host details.

Zharf Code keeps a copy of each report on your machine. See them with `zharf-code feedback list [--json]`. Reports leave your machine only while telemetry is Minimal or Full. When it is Off, the card says the report was not sent.

## Agent activity for mobile notifications

**Settings → Sharing & access → Publish agent activity** sends project and thread titles, model names, and turn status to the Zharf Connect relay for [mobile notifications and live activities](./mobile-notifications.md). This is not telemetry, and the telemetry level does not change it. Turn it off on the host if you don't want it.

## Export diagnostics to your own OpenTelemetry receiver

This sends traces, metrics, and logs to a receiver that you run. It is separate from Zharf Code telemetry, and Off does not stop it.

Open **Settings → Maintenance → Diagnostics** (per environment), enter OTLP HTTP endpoints (for example `http://localhost:4318/v1/traces`), save, and restart the server. Use **Test** to check the connection.

`T3CODE_OTLP_*_URL` and the standard `OTEL_EXPORTER_OTLP_*` variables override saved settings. For auth and protobuf, use `T3CODE_OTLP_HEADERS` / `T3CODE_OTLP_PROTOCOL=http/protobuf` or the standard `OTEL_EXPORTER_OTLP_*` equivalents.

Saved endpoints are sent without headers. For a receiver that needs auth headers, set its endpoint with `T3CODE_OTLP_*_URL` plus `T3CODE_OTLP_HEADERS`, or with `OTEL_EXPORTER_OTLP_ENDPOINT` / `OTEL_EXPORTER_OTLP_<SIGNAL>_ENDPOINT` plus the matching `OTEL_EXPORTER_OTLP_[<SIGNAL>_]HEADERS`.
