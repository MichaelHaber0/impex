"""Run a single local response through the upstream Hermes Agent."""

import contextlib
import json
import logging
import os
from pathlib import Path
import sys
import urllib.request


OLLAMA = "http://127.0.0.1:11434"
MODEL = "qwen3.5:4b"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def require_local_model():
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    payload = json.dumps({"model": MODEL}).encode()
    request = urllib.request.Request(
        f"{OLLAMA}/api/show", data=payload, headers={"Content-Type": "application/json"}
    )
    try:
        with opener.open(request, timeout=5) as response:
            metadata = json.load(response)
    except (OSError, ValueError):
        raise RuntimeError(f"Start Ollama and install the local model {MODEL}.") from None
    if not metadata.get("details", {}).get("parameter_size") or metadata.get("remote_host") or metadata.get("remote_model"):
        raise RuntimeError(f"Ollama must serve local weights for {MODEL}.")


def keep_network_local(event, args):
    if event == "socket.connect":
        address = args[1]
        if not isinstance(address, tuple) or address[0] not in ("127.0.0.1", "::1"):
            raise PermissionError("Hermes can only connect to loopback.")
    if event in ("socket.getaddrinfo", "socket.gethostbyname", "socket.gethostbyname_ex", "socket.gethostbyaddr"):
        if args[0] not in (None, "localhost", "127.0.0.1", "::1"):
            raise PermissionError("Hermes cannot resolve external hosts.")


def main():
    prompt = sys.stdin.read(4001).strip()
    if not prompt or len(prompt) > 4000:
        raise RuntimeError("A 1–4000 character question is required.")
    require_local_model()
    # Hermes requires a 64K model window. Cap the configured window so Ollama
    # does not allocate this model's entire advertised 256K context.
    Path(os.environ["HERMES_HOME"], "config.yaml").write_text(
        "model:\n  ollama_num_ctx: 65536\n  context_length: 65536\n"
        "fallback_providers: []\nagent:\n  auto_recovery_cycles: 0\n",
        encoding="utf-8",
    )
    sys.addaudithook(keep_network_local)
    logging.disable(logging.CRITICAL)
    with contextlib.redirect_stdout(sys.stderr):
        from run_agent import AIAgent

        agent = AIAgent(
            base_url=f"{OLLAMA}/v1",
            api_key="ollama",
            provider="custom",
            api_mode="chat_completions",
            model=MODEL,
            enabled_toolsets=[],
            skip_context_files=True,
            skip_memory=True,
            skip_background_review=True,
            quiet_mode=True,
            max_iterations=2,
            max_tokens=768,
            reasoning_config={"enabled": False},
        )
        try:
            if agent.tools:
                raise RuntimeError("Hermes unexpectedly enabled tools.")
            # The pinned runtime accepts a preseeded prompt for short-lived agents.
            # This path needs no workspace, skills, or tool instructions.
            agent._cached_system_prompt = "Answer directly and concisely. Say when you are unsure."
            result = agent.run_conversation(prompt)
        finally:
            agent.close()
    answer = result.get("final_response")
    if result.get("completed") is not True or result.get("failed") or not isinstance(answer, str) or not answer.strip():
        raise RuntimeError("Hermes ended without a completed answer.")
    print(answer)


if __name__ == "__main__":
    try:
        main()
    except ImportError:
        sys.exit("Hermes dependencies are missing. See docs/hermes-agent.md.")
    except RuntimeError as error:
        sys.exit(str(error))
