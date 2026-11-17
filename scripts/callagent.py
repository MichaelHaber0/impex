# IMPEX on a phone call (ADR-0053): WhatsApp voice calls answered live. WhatsApp hands IMPEX a WebRTC offer; this
# agent answers it, listens to Michael, has each sentence written down and handled by IMPEX (spoken mode), and plays
# the reply back in IMPEX's own voice. Half duplex: it never listens while it speaks, so it never hears itself.
# Runs on 127.0.0.1:7792. POST /offer {call_id, sdp} -> {sdp}; POST /hangup {call_id}.
import asyncio, fractions, io, json, os, re, time, wave, urllib.request
import numpy as np
import av
from aiohttp import web
from aiortc import RTCPeerConnection, RTCSessionDescription, RTCConfiguration, RTCIceServer, MediaStreamTrack

API = os.environ.get("IMPEX_CALL_API", "http://127.0.0.1:7700")
TOKEN = os.environ.get("IMPEX_API_TOKEN", "")
VOICE = os.environ.get("IMPEX_CALL_VOICE_URL", "http://127.0.0.1:7790/")
WA_TOKEN = os.environ.get("WHATSAPP_TOKEN", "")
WA_PHONE = os.environ.get("WHATSAPP_PHONE_NUMBER_ID", "")
WA_VER = os.environ.get("WHATSAPP_API_VERSION", "v25.0")
BYE = re.compile(r"^\W*(bye|goodbye|good bye|that's all|that is all|hang up|talk (to you )?later|see you)\W*$", re.I)
calls = {}

def http(url, data=None, headers=None, timeout=120):
    req = urllib.request.Request(url, data=data, headers=headers or {}, method="POST" if data is not None else "GET")
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read(), r.headers.get("content-type", "")

def to_pcm48(audio_bytes):
    """Any audio (wav, mp3) -> 48 kHz mono 16-bit samples."""
    out = []
    with av.open(io.BytesIO(audio_bytes)) as f:
        rs = av.AudioResampler(format="s16", layout="mono", rate=48000)
        for frame in f.decode(audio=0):
            for r in rs.resample(frame):
                out.append(r.to_ndarray().reshape(-1))
        for r in rs.resample(None):
            out.append(r.to_ndarray().reshape(-1))
    return np.concatenate(out).astype(np.int16) if out else np.zeros(0, np.int16)

class Speaker(MediaStreamTrack):
    """IMPEX's voice on the call: 20 ms frames from a queue, silence when there is nothing to say."""
    kind = "audio"
    def __init__(self):
        super().__init__()
        self.buf = np.zeros(0, np.int16)
        self.pts = 0
        self.start = None
    def say(self, pcm):
        self.buf = np.concatenate([self.buf, pcm])
    @property
    def speaking(self):
        return len(self.buf) > 0
    async def recv(self):
        n = 960
        if self.start is None:
            self.start = time.time()
        wait = self.start + self.pts / 48000 - time.time()
        if wait > 0:
            await asyncio.sleep(wait)
        chunk, self.buf = self.buf[:n], self.buf[n:]
        if len(chunk) < n:
            chunk = np.concatenate([chunk, np.zeros(n - len(chunk), np.int16)])
        frame = av.AudioFrame.from_ndarray(chunk.reshape(1, -1), format="s16", layout="mono")
        frame.sample_rate = 48000
        frame.pts = self.pts
        frame.time_base = fractions.Fraction(1, 48000)
        self.pts += n
        return frame

def speak(text):
    audio, _ = http(VOICE, text.encode("utf8"), timeout=60)
    return to_pcm48(audio)

def ask_impex(call, wav16k):
    h = {"authorization": "Bearer " + TOKEN}
    t, _ = http(API + "/v1/voice/transcribe", wav16k, {**h, "content-type": "audio/wav"}, 60)
    text = (json.loads(t).get("text") or "").strip()
    if not text:
        return None, ""
    body = {"text": text, "spoken": True}
    if call.get("session"):
        body["session"] = call["session"]
    r, _ = http(API + "/v1/messages", json.dumps(body).encode(), {**h, "content-type": "application/json"}, 180)
    data = json.loads(r)
    call["session"] = data.get("session")
    reply = re.sub(r"^\s*\[react:[^\]]{1,8}\]\s*", "", (data.get("reply") or {}).get("text") or "")
    return text, reply

def wa_terminate(call_id):
    if WA_TOKEN and WA_PHONE:
        try:
            http(f"https://graph.facebook.com/{WA_VER}/{WA_PHONE}/calls", json.dumps({"messaging_product": "whatsapp", "call_id": call_id, "action": "terminate"}).encode(),
                 {"authorization": "Bearer " + WA_TOKEN, "content-type": "application/json"}, 20)
        except Exception:
            pass

async def listen(call_id, track, speaker):
    call = calls[call_id]
    rs = av.AudioResampler(format="s16", layout="mono", rate=16000)
    floor, voiced, quiet, chunks = 0.004, 0, 0, []
    loop = asyncio.get_event_loop()
    while call_id in calls:
        try:
            frame = await track.recv()
        except Exception:
            break
        if speaker.speaking or call.get("busy"):
            chunks, voiced, quiet = [], 0, 0  # never hear itself or talk over its own work
            continue
        for f in rs.resample(frame):
            s = f.to_ndarray().reshape(-1)
            ms = len(s) / 16
            rms = float(np.sqrt(np.mean((s.astype(np.float32) / 32768) ** 2))) if len(s) else 0
            loud = rms > max(0.01, floor * 3)
            if loud:
                voiced += ms; quiet = 0; chunks.append(s)
            else:
                floor = floor * 0.97 + rms * 0.03
                if voiced:
                    quiet += ms; chunks.append(s)
            if voiced > 300 and quiet > 800:
                pcm = np.concatenate(chunks); chunks, voiced, quiet = [], 0, 0
                b = io.BytesIO()
                with wave.open(b, "wb") as w:
                    w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000); w.writeframes(pcm.tobytes())
                call["busy"] = True
                try:
                    heard, reply = await loop.run_in_executor(None, ask_impex, call, b.getvalue())
                    if heard and BYE.match(heard):
                        speaker.say(await loop.run_in_executor(None, speak, "Okay Michael. Talk soon."))
                        await asyncio.sleep(len(speaker.buf) / 48000 + 0.5)
                        await hangup_call(call_id, tell_whatsapp=True)
                        return
                    if reply:
                        speaker.say(await loop.run_in_executor(None, speak, reply))
                except Exception as e:
                    try:
                        speaker.say(await loop.run_in_executor(None, speak, "Sorry, I lost that. Say it again?"))
                    except Exception:
                        pass
                finally:
                    call["busy"] = False
            elif voiced and voiced < 300 and quiet > 800:
                chunks, voiced, quiet = [], 0, 0  # a click or a cough

async def hangup_call(call_id, tell_whatsapp=False):
    call = calls.pop(call_id, None)
    if not call:
        return
    if tell_whatsapp:
        await asyncio.get_event_loop().run_in_executor(None, wa_terminate, call_id)
    await call["pc"].close()

async def offer(request):
    body = await request.json()
    call_id, sdp = body["call_id"], body["sdp"]
    pc = RTCPeerConnection(RTCConfiguration(iceServers=[RTCIceServer("stun:stun.l.google.com:19302")]))
    speaker = Speaker()
    calls[call_id] = {"pc": pc, "speaker": speaker, "session": None, "busy": False}
    pc.addTrack(speaker)

    @pc.on("track")
    def on_track(track):
        if track.kind == "audio":
            asyncio.ensure_future(listen(call_id, track, speaker))

    @pc.on("connectionstatechange")
    async def on_state():
        if pc.connectionState in ("failed", "closed"):
            await hangup_call(call_id)

    await pc.setRemoteDescription(RTCSessionDescription(sdp=sdp, type="offer"))
    answer = await pc.createAnswer()
    await pc.setLocalDescription(answer)
    loop = asyncio.get_event_loop()

    async def greet():
        await asyncio.sleep(1.2)
        try:
            speaker.say(await loop.run_in_executor(None, speak, "Hey Michael, IMPEX here. What can I do?"))
        except Exception:
            pass
    asyncio.ensure_future(greet())
    return web.json_response({"sdp": pc.localDescription.sdp})

async def hangup(request):
    body = await request.json()
    await hangup_call(body.get("call_id", ""))
    return web.json_response({"ok": True})

if __name__ == "__main__":
    app = web.Application()
    app.add_routes([web.post("/offer", offer), web.post("/hangup", hangup)])
    web.run_app(app, host="127.0.0.1", port=int(os.environ.get("IMPEX_CALL_PORT", "7792")), print=None)
