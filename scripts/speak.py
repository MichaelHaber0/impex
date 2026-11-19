import io
# IMPEX's own voice (ADR-0039): an original voice made by blending two of Kokoro's built-in British female voices,
# slightly slowed, with a light "ship's computer" sheen (two short echoes and a touch of brightness).
# It imitates no real person. Called like Piper: text on stdin, "-f out.wav"; other Piper flags are ignored.
import sys, os
try:  # Kokoro (offline voice) is optional: the server has only the cloud voices
    import numpy as np
    import soundfile as sf
    from kokoro_onnx import Kokoro
except ImportError:
    Kokoro = None

HERE = os.path.dirname(os.path.abspath(__file__))
BLEND = [("af_heart", 0.6), ("af_bella", 0.4)]  # American English, female (2026-11-16)
SPEED = 0.92

def render(k, text):
    style = sum(k.get_voice_style(name) * w for name, w in BLEND)
    audio, rate = k.create(text, voice=style, speed=SPEED, lang="en-us")
    audio = np.asarray(audio, dtype=np.float32)
    # Clean, clear voice (2026-11-16): only a faint metallic comb and one soft reflection; no ring modulation.
    d = max(1, int(rate * 0.006))
    audio[d:] += 0.08 * audio[:-d].copy()
    audio = np.concatenate([audio, np.zeros(int(rate * 0.08), dtype=np.float32)])
    d = int(rate * 0.05)
    audio[d:] += 0.04 * audio[:-d].copy()
    fade = min(len(audio) // 4, int(rate * 0.01))
    if fade > 0:
        ramp = np.linspace(0.0, 1.0, fade, dtype=np.float32)
        audio[:fade] *= ramp
        audio[-fade:] *= ramp[::-1]
    peak = float(np.max(np.abs(audio))) or 1.0
    buf = io.BytesIO()
    sf.write(buf, (audio / peak * 0.92).astype(np.float32), rate, format="WAV")
    return buf.getvalue()

def load():
    return Kokoro(os.path.join(HERE, "kokoro.onnx"), os.path.join(HERE, "voices.bin"))

EDGE_VOICE = os.environ.get("IMPEX_EDGE_VOICE", "en-US-AvaMultilingualNeural")

def edge(text):
    import asyncio, edge_tts
    async def go():
        out = bytearray()
        async for c in edge_tts.Communicate(text, EDGE_VOICE, rate="+4%").stream():
            if c["type"] == "audio":
                out.extend(c["data"])
        return bytes(out)
    return asyncio.run(asyncio.wait_for(go(), 12))

def serve(port):
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
    import threading
    # The first request to Microsoft's voice takes seconds to connect: warm it up now, and keep it warm.
    def warm():
        import time
        while True:
            try:
                if EDGE_VOICE != "off":
                    edge("Ready.")
            except Exception:
                pass
            time.sleep(240)
    threading.Thread(target=warm, daemon=True).start()
    k, lock = [None], threading.Lock()  # Kokoro loads on first need
    class H(BaseHTTPRequestHandler):
        def do_POST(self):
            text = self.rfile.read(int(self.headers.get("content-length") or 0)).decode("utf8").strip()
            try:
                wav, mime = b"", "audio/wav"
                # 1. Microsoft's neural voice (Ava Multilingual: the most natural, fast and unlimited, 2026-11-19);
                # 2. NVIDIA Magpie; 3. Kokoro on this computer.
                if EDGE_VOICE != "off":
                    try:
                        wav, mime = edge(text or "Ready."), "audio/mpeg"
                    except Exception:
                        wav = b""
                if not wav and os.environ.get("NVIDIA_API_KEY") and os.environ.get("IMPEX_MAGPIE_VOICE", "") != "off":
                    try:
                        import magpie
                        wav, mime = magpie.speak(text or "Ready."), "audio/wav"
                    except Exception:
                        wav = b""
                if not wav:
                    with lock:
                        if k[0] is None:
                            k[0] = load()
                        wav, mime = render(k[0], text or "Ready."), "audio/wav"
                self.send_response(200); self.send_header("content-type", mime); self.send_header("content-length", str(len(wav))); self.end_headers(); self.wfile.write(wav)
            except Exception as e:
                self.send_response(500); self.end_headers(); self.wfile.write(str(e).encode())
        def log_message(self, *a):
            pass
    ThreadingHTTPServer(("127.0.0.1", port), H).serve_forever()

def main():
    if "--serve" in sys.argv:
        return serve(int(sys.argv[sys.argv.index("--serve") + 1]))
    out = sys.argv[sys.argv.index("-f") + 1] if "-f" in sys.argv else os.path.join(HERE, "out.wav")
    text = sys.stdin.read().strip() or "All systems are online."
    with open(out, "wb") as f:
        f.write(render(load(), text))

if __name__ == "__main__":
    main()
