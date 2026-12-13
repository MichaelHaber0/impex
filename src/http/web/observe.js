const $ = (id) => document.getElementById(id);
const id = new URLSearchParams(location.search).get("id");
const login = $("login");
const setup = $("setup");
const status = $("status");
let token = localStorage.getItem("impex.token");
let info;

async function request(path, body) {
  const res = await fetch(path, {
    signal: AbortSignal.timeout(100_000),
    method: body ? "POST" : "GET",
    headers: { ...(body ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error || "Setup failed."), { status: res.status });
  return data;
}

function requireLogin() {
  token = null;
  localStorage.removeItem("impex.token");
  setup.hidden = true;
  login.hidden = false;
  status.textContent = "Sign in to IMPEX to open this setup link.";
}

const field = (name) => setup.elements.namedItem(name);
function showKind() {
  const kind = field("kind").value;
  for (const [box, on] of [["api-box", "api"], ["feed-box", "feed"], ["imap-box", "imap"], ["page-box", "page"]]) $(box).hidden = kind !== on;
  const preset = info.presets.find((p) => p.id === field("preset").value);
  $("host-box").hidden = !preset?.hostLabel;
  $("base-box").hidden = Boolean(preset);
  $("header-box").hidden = Boolean(preset);
  if (preset?.hostLabel) $("host-label").textContent = preset.hostLabel;
  $("preset-help").textContent = preset ? `${preset.about}. ${preset.help}` : "Any service with a read API: give its address and the header its token goes in.";
  $("preset-keys").hidden = !preset;
  if (preset) $("preset-keys").href = preset.keyUrl;
}

// The same short names as src/observer/pairing.ts: a scanned code only fills the form, nothing is sent until Connect.
const SHORT = { k: "kind", p: "preset", h: "host", n: "name", t: "token", u: "url", g: "header", s: "imapServer", a: "imapUser", w: "imapPassword", m: "mailbox" };
function fillFrom(text) {
  let u;
  try { u = new URL(text.trim()); } catch { status.textContent = "That is not an IMPEX pairing code."; return false; }
  if (u.protocol !== "impex-observe:") { status.textContent = "That is not an IMPEX pairing code."; return false; }
  const got = {};
  for (const [k, v] of u.searchParams) if (SHORT[k]) got[SHORT[k]] = v;
  if (got.kind) field("kind").value = got.kind;
  if (got.preset && [...field("preset").options].some((o) => o.value === got.preset)) field("preset").value = got.preset;
  if (got.url) { field(got.kind === "feed" ? "feedUrl" : got.kind === "page" ? "pageUrl" : "url").value = got.url; if (got.kind === "api" || !got.kind) field("preset").value = "generic"; }
  for (const name of ["host", "name", "token", "header", "imapServer", "imapUser", "imapPassword", "mailbox"]) if (got[name]) field(name).value = got[name];
  showKind();
  status.textContent = "Pairing code read. Check the details and press Connect.";
  return true;
}

let stream;
async function scan() {
  if (!("BarcodeDetector" in window) || !navigator.mediaDevices?.getUserMedia) {
    status.textContent = "This browser cannot scan QR codes. Paste the code instead, or use your phone's camera app.";
    return;
  }
  const detector = new BarcodeDetector({ formats: ["qr_code"] });
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } }); }
  catch { status.textContent = "The camera was not allowed. Paste the code instead."; return; }
  const video = $("video");
  video.srcObject = stream;
  video.hidden = false;
  await video.play();
  const tick = async () => {
    if (!stream) return;
    try {
      const [hit] = await detector.detect(video);
      if (hit?.rawValue && fillFrom(hit.rawValue)) { stop(); return; }
    } catch { /* a frame that cannot be read: try the next */ }
    setTimeout(tick, 250);
  };
  tick();
}
function stop() {
  for (const t of stream?.getTracks() ?? []) t.stop();
  stream = undefined;
  $("video").hidden = true;
}

async function load() {
  if (!id) { status.textContent = "Ask IMPEX for a new setup link."; return; }
  if (!token) { requireLogin(); return; }
  try {
    info = await request(`/v1/observe/setup?id=${encodeURIComponent(id)}`);
    login.hidden = true;
    $("qr").src = `data:image/svg+xml;utf8,${encodeURIComponent(info.qr)}`;
    $("phone-note").textContent = info.publicLink ? "" : "This address only works on this computer: set IMPEX_PUBLIC_URL (or open IMPEX over your network address) for a phone to reach it.";
    const preset = field("preset");
    preset.replaceChildren(...info.presets.map((p) => new Option(p.title, p.id)), new Option("Other service (generic API)", "generic"));
    if (info.fields.kind) field("kind").value = info.fields.kind;
    if (info.fields.preset) preset.value = info.fields.preset;
    if (info.fields.host) field("host").value = info.fields.host;
    if (info.fields.name) field("name").value = info.fields.name;
    const vault = $("vault");
    vault.hidden = info.vault === "unlocked";
    field("passphrase").disabled = info.vault === "unlocked";
    vault.querySelector("span").textContent = info.vault === "uninitialized" ? "Create an IMPEX vault passphrase (12 characters or more)" : "Unlock with your IMPEX vault passphrase";
    field("kind").onchange = preset.onchange = showKind;
    $("kind").addEventListener("change", () => { $("vault").hidden = $("kind").value === "webhook" || info.vault === "unlocked"; });
    showKind();
    status.textContent = "";
    setup.hidden = false;
  } catch (error) {
    if (error.status === 401) requireLogin();
    else status.textContent = error.message;
  }
}

login.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = login.querySelector("button");
  button.disabled = true;
  try {
    const data = await request("/v1/login", Object.fromEntries(new FormData(login)));
    token = data.token;
    localStorage.setItem("impex.token", token);
    login.reset();
    await load();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

$("scan-start").addEventListener("click", scan);
$("payload").addEventListener("change", () => { if ($("payload").value.trim() && fillFrom($("payload").value)) $("payload").value = ""; });

setup.addEventListener("submit", async (event) => {
  event.preventDefault();
  stop();
  const button = $("submit");
  button.disabled = true;
  status.textContent = "Connecting…";
  const kind = field("kind").value;
  const body = { id, kind };
  const take = (name, as = name) => { const v = field(name).value.trim(); if (v) body[as] = field(name).type === "password" ? field(name).value : v; };
  take("name");
  take("passphrase");
  if (kind === "api") {
    const preset = field("preset").value;
    body.preset = preset;
    take("host"); take("token");
    if (preset === "generic") { take("url"); take("header"); }
  } else if (kind === "feed") take("feedUrl", "url");
  else if (kind === "imap") { take("imapServer"); take("imapUser"); take("imapPassword"); take("mailbox"); }
  else if (kind === "page") { take("pageUrl", "url"); take("pageToken", "token"); }
  for (const input of setup.querySelectorAll('input[type="password"]')) input.value = "";
  try {
    const result = await request("/v1/observe/setup", body);
    setup.hidden = true;
    history.replaceState(null, "", location.pathname);
    status.textContent = result.message;
    if (result.hookUrl) { $("hook-url").textContent = result.hookUrl; $("hook").hidden = false; }
  } catch (error) {
    if (error.status === 401) requireLogin();
    else status.textContent = error.name === "TimeoutError" ? "The service took too long to answer. Try again." : error.message;
  } finally {
    button.disabled = false;
  }
});

void load();
