// The page on the owner's iPhone (ADR-0457): connects the phone to a computer once, and later asks that computer to show itself, each time
// with Face ID. The part of the address behind "#" never reaches the server. What is signed here covers the whole request.
"use strict";
const $ = (id) => document.getElementById(id);
const SECTIONS = ["pair", "code", "start", "calling", "live"];
const show = (id) => { for (const s of SECTIONS) $(s).hidden = s !== id; $("main").classList.toggle("watching", id === "live"); };
const says = (text, bad = false) => { $("says").textContent = text; $("says").className = bad ? "bad" : ""; };
const LINK = /^https:\/\/facetime\.apple\.com\/join\/?#v=1&p=[\w-]{8,64}&k=[\w-]{40,64}(?:&l=[^\s&#<>"']{0,200})?$/i;

// ---------- bytes ----------
const to64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const from64 = (s) => Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
const utf8 = (s) => new TextEncoder().encode(s);
const sha = async (b) => new Uint8Array(await crypto.subtle.digest("SHA-256", b));
const random = (n) => crypto.getRandomValues(new Uint8Array(n));

// ---------- to the computer and back ----------
const page = to64(random(16));
let pc = "", secret = "", given = "", challenge = "", known = [], hasLink = false, over = false;
async function knock(data) {
  const a = await fetch("/call/pc/knock", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pc, page, data }) });
  if (!a.ok) throw new Error((await a.json().catch(() => ({}))).error || "IMPEX does not answer.");
}
async function hear() {
  for (let missed = 0; !over;) {
    try {
      const a = await fetch(`/call/pc/hear?page=${page}`, { cache: "no-store" }), b = await a.json();
      if (!a.ok) { if (a.status === 429) { await rest(5000); continue; } return fail(b.error); }
      missed = 0;
      for (const m of b.items) heard(m);
      if (!b.there && !b.items.length) return fail("Your PC does not answer any more.");
    } catch { // the phone was in another app, or has no net for a moment
      if (++missed > 8) return fail("There is no connection to IMPEX.");
      await rest(1000 * missed);
    }
  }
}
const rest = (ms) => new Promise((r) => setTimeout(r, ms));
function fail(why) { over = true; line?.close(); show(""); says(why, true); $("again").hidden = false; }

function heard(m) {
  switch (m.t) {
    case "ask":
      challenge = m.c; known = m.known; hasLink = m.link;
      clearTimeout(fresh);
      fresh = setTimeout(() => { if (!$("start").hidden) void knock({ t: "hello" }).catch(() => {}); }, 150_000); // a question is good for three minutes
      if (secret) { show("pair"); says("Face ID will open this PC's screen on this iPhone from now on."); }
      else if ($("calling").hidden && $("live").hidden) ready();
      break;
    case "paired": secret = ""; show("code"); $("words").textContent = `my pc ${m.code}`; says("Connected. One last thing: send this to IMPEX in your iMessage chat, so it knows which PC is yours."); over = true; break;
    case "no": again(m.why); break;
    case "started":
      if (m.how === "page") { says("Connecting…"); break; }
      hasLink = true;
      show("calling"); says("Your PC is on its way into the call.");
      $("join").href = m.link; $("join").hidden = $("how").hidden = false;
      location.href = m.link; // iOS may want the tap instead
      break;
    case "at":
      if (m.at === "waiting" && !line) says("IMPEX is at the door of your FaceTime call. Tap the check mark to let it in.");
      if (m.at === "joined" && !line) says("Your PC is in the call.");
      break;
    case "answer": void line?.setRemoteDescription({ type: "answer", sdp: m.sdp }).catch(() => fail("The line to your PC failed.")); break;
    case "end": fail(m.why); break;
  }
}
let fresh;
function ready() {
  show("start");
  if (!said) says(given ? "I use the FaceTime link you sent." : "It asks for your Face ID each time.");
  said = ""; // what went wrong stays to be read
  const needs = !given && !hasLink;
  $("new").hidden = !needs;
  $("other").hidden = needs;
}
/** The question is used up: a new one, and the buttons again. */
function again(why) { line?.close(); line = undefined; show(secret ? "pair" : "start"); says(why, true); said = why; void knock({ t: "hello" }).then(() => {}, (e) => fail(e.message)); }
let said = "";

// ---------- Face ID ----------
async function connect() {
  const made = await navigator.credentials.create({ publicKey: {
    challenge: random(32), rp: { name: "IMPEX", id: location.hostname },
    user: { id: from64(pc), name: "My PC", displayName: "My PC" }, pubKeyCredParams: [{ type: "public-key", alg: -7 }],
    authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" }, attestation: "none", timeout: 120_000,
  } });
  const id = to64(made.rawId), key = to64(made.response.getPublicKey());
  const lock = await crypto.subtle.importKey("raw", from64(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  await knock({ t: "pair", id, key, mac: to64(await crypto.subtle.sign("HMAC", lock, utf8(`${id}\n${key}`))) });
}
async function wish(what) {
  const body = JSON.stringify(what), c = challenge;
  challenge = "";
  const mine = new Uint8Array([...utf8("impex-pc-1\n"), ...from64(c), ...await sha(utf8(body))]);
  const got = await navigator.credentials.get({ publicKey: { challenge: await sha(mine), rpId: location.hostname, userVerification: "required", timeout: 120_000, allowCredentials: known.map((id) => ({ type: "public-key", id: from64(id) })) } });
  await knock({ t: "wish", body, id: to64(got.rawId), client: to64(got.response.clientDataJSON), auth: to64(got.response.authenticatorData), sig: to64(got.response.signature) });
}
/** One button at work at a time; a Face ID that was put off leaves everything as it was. */
let working = false;
const press = (id, what) => { $(id).onclick = async () => {
  if (working) return;
  working = true;
  try { await what(); } catch (e) { again(e.name === "NotAllowedError" ? "Face ID did not say yes. Try again." : e.message || "That did not work."); } finally { working = false; }
}; };

press("connect", connect);
press("facetime", async () => {
  const typed = $("link").value.trim(), link = given || typed;
  if (!$("new").hidden && !LINK.test(link)) return says("That is not a FaceTime link. It starts with https://facetime.apple.com/join", true);
  if (!challenge) return says("One moment, then tap again.");
  await wish({ how: "facetime", ...(link ? { link } : {}) });
  says("Asking your PC…");
});
$("other").onclick = () => { given = ""; $("new").hidden = false; $("other").hidden = true; };
$("copy").onclick = async () => { try { await navigator.clipboard.writeText($("words").textContent); $("copy").textContent = "Copied. Now paste it to IMPEX"; } catch { says("Hold the words to copy them."); } };
$("again").onclick = () => location.reload();

// ---------- here instead ----------
let line, words, voice;
press("here", async () => {
  if (!challenge) return says("One moment, then tap again.");
  says("Connecting…");
  const own = line = new RTCPeerConnection({ iceServers: [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }] });
  own.addTransceiver("video", { direction: "recvonly" });
  voice = own.addTransceiver("audio", { direction: "sendrecv" });
  words = own.createDataChannel("words");
  const film = new MediaStream();
  own.ontrack = ({ track }) => { film.addTrack(track); $("screen").srcObject = film; void $("screen").play().catch(() => {}); };
  own.onconnectionstatechange = () => {
    if (own !== line) return;
    if (own.connectionState === "connected") { show("live"); says("Say or write what your PC should do."); }
    if (own.connectionState === "failed") { void knock({ t: "bye" }).catch(() => {}); fail("Your PC can't be reached directly from this network. Use FaceTime, it works everywhere."); }
  };
  await own.setLocalDescription(await own.createOffer());
  await new Promise((done) => { const t = setTimeout(done, 3000); own.onicegatheringstatechange = () => { if (own.iceGatheringState === "complete") { clearTimeout(t); done(); } }; });
  await wish({ how: "page", offer: own.localDescription.sdp });
});
$("tell").onsubmit = (e) => { e.preventDefault(); const t = $("text").value.trim(); if (t && words?.readyState === "open") { words.send(t); $("text").value = ""; } };
$("mic").onclick = async () => {
  let track = voice?.sender.track;
  try {
    if (!track) { track = (await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })).getAudioTracks()[0]; await voice.sender.replaceTrack(track); }
    else track.enabled = !track.enabled;
  } catch { return says("The microphone is not allowed here. Write instead.", true); }
  $("mic").setAttribute("aria-pressed", String(track.enabled));
  $("mic").textContent = track.enabled ? "Microphone is on" : "Microphone is off";
};
$("screen").onclick = () => void $("screen").play().catch(() => {}); // iOS may want a tap for the sound
$("end").onclick = () => { void knock({ t: "bye" }).catch(() => {}); fail("You hung up."); };

// ---------- the address says what this is ----------
(async () => {
  const hash = location.hash.slice(1), pair = /^pair=([\w-]{22})\.([\w-]{22})$/.exec(hash), known_ = /^([\w-]{22})(?:&(.+))?$/.exec(hash);
  if (!window.PublicKeyCredential || !(pair || known_)) return says(pair || known_ ? "This browser has no Face ID. Open the link in Safari." : "Text \"FaceTime me\" to IMPEX and open the link you get.", true);
  if (pair) {
    [, pc, secret] = pair;
    history.replaceState(null, "", location.pathname); // the code is used once, and stays in no history
  } else {
    pc = known_[1];
    let link = "";
    try { link = decodeURIComponent(known_[2] ?? ""); } catch { /* not ours */ }
    if (LINK.test(link)) given = link;
  }
  try { await knock({ t: "hello" }); } catch (e) { return fail(e.message); }
  void hear();
})();
