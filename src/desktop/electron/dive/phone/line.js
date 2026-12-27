// The computer's end of "Show it here" (ADR-0457): one direct, encrypted line to the phone's page. The phone's request, with the
// fingerprint of its key, was signed with Face ID (proof.cjs), so nobody else can take its place on this line.
"use strict";
(() => {
  const send = (m) => window.impexCall.send(m);
  /** All ways to reach this computer in one answer; a server that does not answer is not waited for. */
  const gathered = (pc) => new Promise((resolve) => {
    if (pc.iceGatheringState === "complete") return resolve();
    const timer = setTimeout(resolve, 3000);
    pc.addEventListener("icegatheringstatechange", () => { if (pc.iceGatheringState === "complete") { clearTimeout(timer); resolve(); } });
  });
  async function answer(m) {
    const pc = new RTCPeerConnection({ iceServers: m.ice });
    pc.addEventListener("datachannel", ({ channel }) => {
      channel.onmessage = ({ data }) => { if (typeof data === "string" && data.length <= 8000 && data.trim()) send({ t: "text", text: data.trim() }); };
    });
    await pc.setRemoteDescription({ type: "offer", sdp: m.sdp });
    const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    for (const t of stream.getTracks()) {
      if (t.kind === "video") t.contentHint = "detail"; // words on a screen: sharp before smooth
      const sender = pc.addTrack(t, stream);
      if (t.kind === "video") { const p = sender.getParameters(); p.degradationPreference = "maintain-resolution"; for (const e of p.encodings ?? []) e.maxBitrate = 2_500_000; await sender.setParameters(p).catch(() => {}); }
    }
    await pc.setLocalDescription(await pc.createAnswer());
    await gathered(pc);
    send({ t: "answer", sdp: pc.localDescription.sdp });
  }
  window.impexCall.on((m) => { if (m.t === "offer") answer(m).catch((e) => send({ t: "failed", why: String(e.message).slice(0, 200) })); });
  send({ t: "ready" });
})();
