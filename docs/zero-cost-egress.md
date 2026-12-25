# Hosted IMPEX network boundary

The private and public services run in separate network namespaces with loopback only. Their descendants inherit that boundary, including subprocesses started by tools, browsers, MCP, automation or the self-heal wrapper. The services cannot open Unix sockets, create namespaces, or modify root-owned systemd units. The private deployment permits writes to its data and workspace directories.

Root-owned systemd sockets listen on the host at `127.0.0.1:7700` for private IMPEX and at `127.0.0.1:7710` and `127.0.0.1:7701` for public IMPEX. The proxies forward incoming connections to ports 7700 and 7710 inside the isolated namespaces. Caddy forwards the original HTTPS webhook path through port 7701. Keep the legacy listener disabled.

## Service inventory

| Area | Outbound paths present in the source | Hosted access |
| --- | --- | --- |
| LLMs | Groq, Cerebras, OpenRouter, Gemini, Mistral, NVIDIA, OVH, LLM7, Pollinations, custom OpenAI-compatible URLs and a historical Anthropic adapter | Blocked at the network boundary |
| Messaging | Public Meta Cloud API, legacy WhatsApp, Telegram, Twilio SMS, ntfy and arbitrary Web Push endpoints | Blocked at the network boundary |
| Email | Gmail API and OAuth, Brevo transactional email and sales campaigns, arbitrary configured sales callbacks | Blocked at the network boundary |
| Voice and media | Groq speech and transcription, ElevenLabs, OpenAI speech, Pollinations images, arbitrary voice/media URLs | Blocked at the network boundary. Local speech engines can run where their dependencies are installed |
| Research and browsing | Brave, DuckDuckGo, Bing, Google, Chromium and arbitrary URLs, public weather, mapping, news, lookup and registry APIs | Blocked at the network boundary |
| Connected apps | Google Drive and Calendar, GitHub, MCP HTTPS and stdio, user-defined connectors, OAuth discovery and refresh | Blocked at the network boundary |
| Engineering and background work | Installer downloads, SSH bridge and sync, automatic publication, package tools, Docker, local shell jobs, child agents, automations | Child processes inherit the namespace. Host Unix sockets, including the Docker socket, are inaccessible |
| Infrastructure | Oracle VM, storage, network, Caddy and HTTPS certificate renewal, DNS, host agents and subscriptions | Separately managed. IMPEX namespace isolation leaves these charges and resources outside the application ledger |

The network boundary denies entire classes of integration while account-specific pricing and free quota are unknown. The budget default of `$0.00` additionally prevents catalog-priced model fallback in the private router and turns off provider-side model fallback on its requests. Catalog pricing alone cannot establish the service plan or remaining quota of an API key.

## Linux acceptance check

Install `deploy/impex-network-check` as a root-owned file at `/usr/local/libexec/impex-network-check`. Verify the units and the private service drop-in on the target system before switching the listeners. Pre-create the private data and workspace directories with the service user's ownership if they are absent. Stop the original host listeners before starting the two ingress sockets to release their port bindings.

After starting the services and ingress sockets, check both loopback health routes and both HTTPS health routes. Check each app's main PID namespace against the host PID namespace and confirm `/proc/<pid>/net/dev` shows only loopback. Use a transient service with the same restrictions for probes of TCP, UDP, Unix sockets and child processes. Use a local fixture listener and documentation-only IP ranges for those probes. Inspect failed startup and rollback behavior without removing the network isolation setting or starting the legacy WhatsApp service.

This deployment boundary applies to the two Linux services. Desktop, stand-alone CLI invocations, direct host scripts, the reverse proxy and provider accounts require their own enforcement. Keep external provider calls disabled for unsandboxed entry points until an equivalent boundary and a trusted, operation-specific broker are available.

## Egress for fenced processes

IMPEX's own requests leave through `impex-egress` (port 3128 in its namespace: model providers, Telegram, Gmail, ntfy and, by the owner's choice, the public web). Shells, scripts and background processes the agent can steer run inside the fence (ADR-0091) and must not share that way out: anything they can read could be posted to `ntfy.sh` or a stranger's Telegram bot. With `IMPEX_FENCE_PROXY` set, the fence gives those processes only that proxy's port (3128 is taken out of the development ranges) and points their `HTTPS_PROXY`/`HTTP_PROXY`/`ALL_PROXY` at it; `off` leaves them no way out at all. Connector servers and browsers IMPEX configures keep 3128 (`egress: "service"`).

Install together, then restart `impex`: `impex-egress-fence.socket` and `impex-egress-fence.service` (the same proxy script, package registries only: `registry.npmjs.org`, `pypi.org`, `files.pythonhosted.org`), `impex-egress-fence-relay.service` (the relay on 3129 inside IMPEX's namespace; `impex-egress-relay.js` takes `IMPEX_RELAY_PORT`/`IMPEX_RELAY_SOCKET`), and the drop-in `impex.service.d/97-fence-egress.conf`. Check: `journalctl -u impex-egress-fence` shows "egress proxy ready 3 hosts", and a fenced `curl https://ntfy.sh` is refused while `npm view zod version` works. npm works inside the fence with no extra flags: its home folder is shut, so `fence.py` points its cache and logs at `/tmp/impex-npm-cache-<uid>`, used only when that folder is the user's own and nobody else can write it. Residual: a registry where anyone can publish is still a way out for someone with an account there, and loopback development ports stay reachable.

## Way to the owner's PC

The tunnel to his PC ends on the host's `127.0.0.1:17700`, which does not exist inside IMPEX's namespace, so `pc_do` never reached it from there (E-2045). `impex-pc-bridge.socket` listens on that port inside the namespace and `impex-pc-bridge.service` hands on to that one host port. Install both under `/etc/systemd/system`, `systemctl daemon-reload`, `systemctl enable --now impex-pc-bridge.socket`; IMPEX is not restarted. Way back: `systemctl disable --now impex-pc-bridge.socket impex-pc-bridge.service`, delete both files.
Prove each time: the log's last fence line is `fence_on` (look again after every later restart); a fenced command to `127.0.0.1:17700` is refused, directly and as a `CONNECT` through the egress proxy; `workspace_run` still works; through that port, switching paid help on with the sign-in code alone gets 403; a harmless `pc_do` job answers. If one of them fails, take the units out: with this port open, only the fence keeps the commands IMPEX runs away from the PC.

## Free provider broker

The public app can use a fixed loopback relay on port 7711 inside its network namespace. The relay's own identity has access to a single Unix socket via the system group `impex-broker-ipc`. The app still has no Unix-socket access. Install `impex-free-broker.socket`, `impex-free-broker.service` and `impex-public-broker-relay.service` together. Keep the broker code and configuration root-owned, and keep port 7711 out of Caddy and all host listeners.

Stage the broker without provider credentials and with `PrivateNetwork=yes` and `IPAddressDeny=any` in a drop-in until approval evidence and a provider-side spending lock are in place. Configure `/etc/impex-broker/broker.env` as root-only. It takes a random 64-hex `IMPEX_BROKER_SUBJECT_KEY` for hashing quota subjects and an optional 64-hex `IMPEX_BROKER_ADMIN_TOKEN` for billing usage and stop controls. The broker stores usage in its own systemd state directory.

Model completions for public AI (ADR-0100) use the same broker: `POST /v1/model/complete`, only with `IMPEX_BROKER_MODELS=1` and at least one `IMPEX_BROKER_<KEY NAME>` key (for example `IMPEX_BROKER_GROQ_API_KEY`). Each call is checked against the root-owned `/etc/impex-broker/model-providers.json` (the owner's reviewed provider file: $0 price, terms allow end users) and a daily pool per provider account kept at 90% of its allowance; a billing complaint stops that provider for the day. The broker needs a network path to that provider's host only. The public service uses it with `IMPEX_PUBLIC_MODEL_BROKER=1`.

The broker rechecks the root-owned `/etc/impex-broker/free-quota-policies.json` on each reservation. Start with an empty array. Any eventual evidence must describe the current provider account and reset period, confirmed remaining quota after other consumers, a safety buffer, and a provider-side spending lock. Future provider connection is limited to these operations.

- Brevo permits one verification email to one address. `IMPEX_BROKER_BREVO_KEY`, `IMPEX_BROKER_BREVO_KEY_SHA256`, `IMPEX_BROKER_BREVO_ACCOUNT_ID`, and `IMPEX_BROKER_BREVO_SENDER` bind a verified account and sender to the broker. The account API must confirm a matching Free plan and positive headroom, and a current free allowance must authorize the dispatch. [Brevo Free plan](https://help.brevo.com/hc/en-us/articles/208580669-FAQs-What-are-the-limits-of-the-Free-plan)
- WhatsApp permits one fixed plain-text reply to a fresh signed HELP message from an exact operator-approved recipient. The broker matches `IMPEX_BROKER_META_AUTHORIZED_RECIPIENT` and `IMPEX_BROKER_META_RECIPIENT_PREFIX` and uses the WABA, number, Graph version, app secret and credential set by `IMPEX_BROKER_META_WABA_ID`, `IMPEX_BROKER_META_PHONE_NUMBER_ID`, `IMPEX_BROKER_META_VERSION`, `IMPEX_BROKER_META_APP_SECRET`, and `IMPEX_BROKER_META_TOKEN`. The funding endpoint must affirmatively return an empty payment configuration collection. Setup and credential access alone do not grant a reply. [Meta payment configurations](https://developers.facebook.com/docs/graph-api/reference/whats-app-business-account/payment_configurations/) · [WhatsApp pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing)
