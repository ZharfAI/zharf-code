# Zharf Connect troubleshooting

A Zharf Connect connection passes through four stages:

1. **This device** reaches Zharf Connect over the internet.
2. **Zharf Connect** verifies your sign-in and host link.
3. **The host's tunnel** (`cloudflared`) forwards the request to the host.
4. **Zharf Code on the host** answers.

When a connection fails, open **Settings → Environments**, select the environment, and choose **Details**—the first failed stage identifies the cause below. On the host itself, run `zharf-code connect status` or check **Settings → Sharing & access**.

## The host's tunnel is offline

Zharf Connect could not reach the host's tunnel (host is asleep/offline, Zharf Code isn't running, or outbound port 7844 is blocked).

1. Confirm the host is awake and running Zharf Code.
2. Run `zharf-code connect status` on the host.
3. If the host was offline for 7+ days on an older version, start and update Zharf Code on the host to recreate its tunnel.

## Port 7844 is blocked on the host

`cloudflared` connects outbound to Cloudflare on **TCP and UDP port 7844** (normal web traffic still works when 7844 is blocked).

- **Tailscale exit node**: Run `tailscale set --exit-node=` on the host or allow outbound 7844 on the exit node.
- **Work VPN / firewall**: Allow outbound TCP/UDP 7844, or bypass Zharf Connect by adding a direct Tailscale route ([Reach one machine several ways](./remote-access.md#reach-one-machine-several-ways)).

## The tunnel works, but Zharf Code does not answer

The tunnel is up, but Zharf Code didn't respond on `127.0.0.1` (crashed, starting up, port changed, or `T3CODE_HOST` bound only a non-loopback IP).

Restart Zharf Code on the host (`zharf-code service restart` for a background service) and run `zharf-code connect status`.

## Zharf Code on the host returned an error

The host answered but couldn't complete the request. A full disk on the host is one cause.

1. Check that the host has free disk space.
2. Restart Zharf Code on the host (`zharf-code service restart` for a background service).
3. If it keeps failing, copy the diagnostics from **Details** and look for the trace ID in Zharf Code's log on the host.

## The Zharf Connect address does not resolve or answer

The host's Zharf Connect address failed DNS, TLS, connection, or timed out.

1. Confirm the host is online and run `zharf-code connect status`.
2. If only the host fails, check DNS/VPN/proxy (stale DNS caches clear in ~30 minutes).
3. If the address is missing from public DNS, wait: the host asks Zharf Connect to publish it again after 5 minutes, and it can take 30 more to appear everywhere.
4. If the address no longer points to this host, re-link it: toggle **Zharf Connect** off and on in **Settings → Sharing & access**, or run `zharf-code connect link` and restart the server.

## This device can't reach Zharf Connect

The issue is on the client device's network:

1. Check for captive portals or dead Wi-Fi.
2. Temporarily disable VPNs, firewalls, ad blockers, or DNS filters (on iPhone, test turning off Wi-Fi **Connectivity Assist**).
3. Try another network or add a direct Tailscale route ([Reach one machine several ways](./remote-access.md#reach-one-machine-several-ways)).

## Sign-in, account, or link problems

- **Different account**: Sign in to the same Zharf Connect account on both sides (on host: `zharf-code connect logout && zharf-code connect`).
- **Zharf Connect disabled on host**: Turn on **Settings → Sharing & access → Zharf Connect** or run `zharf-code connect`.
- **Link not yet applied**: Restart Zharf Code on the host (`zharf-code service restart` or restart desktop app).
- **Expired session**: Sign out of Zharf Connect and sign back in.
- **Waiting for device approval**: Approve the displayed code from an existing device or run `zharf-code auth connect-device approve <code>` on the host ([Approve new devices](./remote-access.md#approve-new-devices)).
- **Machine limit reached**: Deregister an unused host or [link a paid T3 Chat account](./remote-access.md#more-machines-with-t3-chat), then restart the host.

## The clock is off

Zharf Connect uses short-lived signed proofs. Enable automatic date and time on both the host and client device, then retry.

## The host runs an older Zharf Code

Update Zharf Code on the host machine ([Updating Zharf Code](./updating.md)).

## Zharf Connect returned an error

| Error                                            | Fix                                                                                                                           |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `environment_link_limit_exceeded` / tunnel limit | Deregister an unused host or link a paid T3 Chat account, then restart the host.                                              |
| `auth_invalid` / `invalid_bearer`                | Run `zharf-code connect login` (or `zharf-code connect logout && zharf-code connect`), then restart the server.               |
| Expired or invalid link proof                    | Sync system clock, update Zharf Code, and restart.                                                                            |
| HTTP 403 (unrecognized)                          | If device approval is on, update the client and approve it; otherwise check proxies/firewalls and save any Cloudflare Ray ID. |
| HTTP 408, 429, or 5xx                            | Temporary—wait a few minutes for automatic retry.                                                                             |

After fixing a permanent error, restart the host (`zharf-code service restart` or restart `zharf-code serve`). If Zharf Code stops when SSH disconnects, see [background-service troubleshooting](./background-service.md#troubleshooting).

## Report a problem

Open an issue on [GitHub](https://github.com/zharfai/zharf-code/issues) with:

- **Copy diagnostics** from the environment's **Details**
- Output of `zharf-code connect status` on the host
- Trace ID (if shown)
- `~/.zharf-code/userdata/logs/relay-client.ndjson` (tunnel tokens are already stripped)
