# Hermes Agent in IMPEX

On the Windows desktop, run this from the IMPEX checkout with Ollama running.

```powershell
npm run hermes -- ask "Summarize the difference between a process and a thread."
```

This command explicitly opts into a single Hermes Agent response. IMPEX starts the upstream Python agent with an empty tool set and a temporary profile. It checks for local `qwen3.5:4b` weights, uses Ollama at `127.0.0.1:11434`, and discards the profile after execution. The child receives OS environment variables and its profile path. The Python process rejects non-loopback connections and resolves only loopback names through the audited Python socket API. The command times out after three minutes. A first model load may take substantially longer than a warm request.

IMPEX uses its native router and tools in chat, web, messaging, and engineering jobs. Hermes model and tool setup, persistent Hermes sessions, and the upstream gateway are outside this command. The profile and network restrictions apply to the IMPEX wrapper. The standalone upstream CLI has its own configuration.

## Reinstall the reviewed runtime

The upstream snapshot is `0db846d3fe18bd3847b1f2355430f822e12b6495`. The source and virtual environment are local workspace files. If the clone already exists, check its revision and preserve any local work.

```powershell
git clone https://github.com/NousResearch/hermes-agent.git workspace/repos/hermes-agent
git -C workspace/repos/hermes-agent checkout --detach 0db846d3fe18bd3847b1f2355430f822e12b6495
uv sync --locked --no-dev --extra all --python 3.14 --project workspace/repos/hermes-agent
ollama list
```

The lockfile at this revision requires Python 3.14. The `all` extra installs upstream's standard runtime set. Upstream offers separate dependencies for integrations that it loads on demand. If `ollama list` lacks `qwen3.5:4b`, install its local weights with `ollama pull qwen3.5:4b`.

The upstream lock deliberately overrides `browser-harness`'s Pillow 12.3.0 requirement with Pillow 13.0.0. `uv pip check` reports that one mismatch across the 114 installed packages. The local IMPEX command passed its smoke test with the upstream lock. Browser harness compatibility remains unverified.

[Nous Research Hermes Agent source](https://github.com/NousResearch/hermes-agent/tree/0db846d3fe18bd3847b1f2355430f822e12b6495)

## Historical desktop notes

Local comparison notes identified warm-up and Python process startup as separate costs from the native IMPEX path. They also described a controlled malformed tool response and recovery through the native verifier. The notes did not retain a reproducible task corpus, timing traces, or an equivalent upstream tool setup. Treat their numerical scores and comparisons as informal observations. The checked-in engineering and reliability evaluations are the repeatable checks for those paths.

The original [integration benchmark](evals/hermes-integration-benchmark-report.md) and [architecture comparison](evals/hermes-deep-comparison-report.md) are retained as historical observations.
