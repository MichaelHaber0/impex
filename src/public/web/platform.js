import { initCall } from "/call.js";
// IMPEX web app for platform accounts (ADR-0096). All data stays on the server; this page only renders it.
// Text is always inserted with textContent, never as HTML.
const $ = (id) => document.getElementById(id);
const say = (text) => { $("status").textContent = text || ""; };
let mode = "login"; // login | signup | reset
let current = null;

async function api(path, body = {}) {
  const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin" });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith("/api/login") && !path.startsWith("/api/register") && !path.startsWith("/api/password")) { show("auth"); throw new Error(data.error || "Sign in."); }
  if (!res.ok) throw new Error(data.error || "Something went wrong.");
  return data;
}

function show(view) {
  for (const id of ["auth", "chat", "call", "memory", "settings"]) $(id).hidden = id !== view;
  $("nav").hidden = view === "auth";
  if (view === "chat") loadConversations().catch((e) => say(e.message));
  if (view === "call") call.load().catch((e) => say(e.message));
  if (view !== "call" && call.active()) call.end();
  if (view === "memory") loadMemory().catch((e) => say(e.message));
  if (view === "settings") loadUsage().catch((e) => say(e.message));
}
for (const b of document.querySelectorAll("nav button")) b.addEventListener("click", () => show(b.dataset.view));

function el(tag, text, cls) { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; }
function button(text, onClick, cls = "quiet") { const b = el("button", text, cls); b.type = "button"; b.addEventListener("click", () => onClick().catch((e) => say(e.message))); return b; }

// ---- Call (ADR-0176) ----
const call = initCall({ api, conversation: () => current, onEnd: () => loadMessages().catch(() => {}) });

// ---- Sign in, sign up, reset ----
const email = () => $("email").value.trim();
$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  try { await api("/api/login", { email: email(), password: $("password").value }); say(""); show("chat"); } catch (err) { say(err.message); }
});
$("register").addEventListener("click", async () => {
  if (!$("consent").checked) return say("Please accept the terms and privacy notice first.");
  try { const r = await api("/api/register", { email: email(), password: $("password").value, consent: true }); mode = "signup"; codeStep(false); say(r.next); } catch (err) { say(err.message); }
});
$("forgot").addEventListener("click", async () => {
  try { const r = await api("/api/password/forgot", { email: email() }); mode = "reset"; codeStep(true); say(r.next); } catch (err) { say(err.message); }
});
function codeStep(withPassword) {
  $("login-form").hidden = true; $("code-form").hidden = false;
  $("new-password").hidden = $("new-password-label").hidden = !withPassword;
  $("new-password").required = withPassword;
}
$("back").addEventListener("click", () => { $("login-form").hidden = false; $("code-form").hidden = true; say(""); });
$("code-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    if (mode === "signup") await api("/api/register/verify", { email: email(), code: $("code").value });
    else await api("/api/password/reset", { email: email(), code: $("code").value, password: $("new-password").value });
    $("code-form").hidden = true; $("login-form").hidden = false; say(""); show("chat");
  } catch (err) { say(err.message); }
});

// ---- Conversations ----
async function loadConversations() {
  const list = await api("/api/conversations/list");
  if (!current || !list.some((c) => c.id === current)) current = list[0]?.id ?? (await api("/api/conversations/create", { title: "New conversation" })).id;
  const ul = $("conversations"); ul.replaceChildren();
  for (const c of list) {
    const li = el("li"); const b = button(c.title, async () => { current = c.id; await loadConversations(); });
    if (c.id === current) b.setAttribute("aria-current", "true");
    li.append(b); ul.append(li);
  }
  await loadMessages(); await loadTasks();
}
async function loadMessages() {
  const h = $("history"); h.replaceChildren();
  for (const m of await api("/api/messages", { id: current })) { const d = el("div", undefined, `turn ${m.role}`); d.append(el("strong", m.role === "user" ? "You" : "IMPEX"), document.createTextNode(m.text)); h.append(d); }
  h.scrollTop = h.scrollHeight;
}
async function loadTasks() {
  const ul = $("tasks"); ul.replaceChildren();
  for (const t of (await api("/api/tasks/list")).slice(0, 5)) {
    const li = el("li", `Background task: ${t.status}${t.error ? ` (${t.error})` : ""} `);
    if (t.status === "queued" || t.status === "running") li.append(button("Cancel", async () => { await api("/api/tasks/cancel", { id: t.id }); await loadTasks(); }));
    if (t.status === "dead") li.append(button("Retry", async () => { await api("/api/tasks/retry", { id: t.id }); await loadTasks(); }));
    ul.append(li);
  }
}
$("new-conv").addEventListener("click", async () => { try { current = (await api("/api/conversations/create", { title: "New conversation" })).id; await loadConversations(); } catch (e) { say(e.message); } });
$("say-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = $("text").value.trim(); if (!text) return;
  $("text").value = ""; say("IMPEX is thinking…");
  try {
    if ($("background").checked) { await api("/api/tasks/start", { conversation: current, text, private: $("private").checked }); say("Started in the background. The answer will appear in this conversation."); await loadTasks(); return; }
    const r = await api("/api/say", { conversation: current, text, private: $("private").checked });
    say(r.usage?.warn ? "Your storage is almost full. Delete old conversations or memories to make room." : "");
    await loadMessages();
    for (const f of r.files ?? []) { // reports and spreadsheets IMPEX made: offered as downloads
      const bytes = Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0));
      const link = el("a", `Download ${f.name}`);
      link.href = URL.createObjectURL(new Blob([bytes], { type: f.mime }));
      link.download = f.name;
      $("status").append(" ", link);
    }
  } catch (err) { say(err.message); $("text").value = text; }
});

// ---- Memory ----
async function loadMemory() {
  const ul = $("memories"); ul.replaceChildren();
  for (const m of await api("/api/memory/list")) {
    const li = el("li", undefined, `${m.confirmed ? "" : "unconfirmed"} ${m.disabled ? "off" : ""}`);
    li.append(el("span", `${m.layer}: ${m.text}${m.confirmed ? "" : " (suggested by IMPEX)"}`));
    const tools = el("span");
    if (!m.confirmed) tools.append(button("Confirm", async () => { await api("/api/memory/confirm", { id: m.id }); await loadMemory(); }));
    tools.append(button("Edit", async () => { const t = prompt("Edit memory", m.text); if (t) { await api("/api/memory/update", { id: m.id, text: t }); await loadMemory(); } }));
    tools.append(button(m.disabled ? "Turn on" : "Turn off", async () => { await api("/api/memory/disable", { id: m.id, disabled: !m.disabled }); await loadMemory(); }));
    tools.append(button("Delete", async () => { if (confirm("Delete this memory?")) { await api("/api/memory/delete", { id: m.id }); await loadMemory(); } }));
    li.append(tools); ul.append(li);
  }
}
$("mem-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  try { await api("/api/memory/add", { layer: $("mem-layer").value, text: $("mem-text").value }); $("mem-text").value = ""; await loadMemory(); } catch (err) { say(err.message); }
});

// ---- Account ----
async function loadUsage() {
  const u = await api("/api/usage");
  $("usage").textContent = `Storage: ${(u.storage.bytes / 1048576).toFixed(1)} of ${(u.storage.limit / 1048576).toFixed(0)} MB. AI today: ${u.aiToday.requests} of ${u.aiToday.requestLimit} messages (resets 00:00 UTC).`;
}
$("export").addEventListener("click", async () => {
  try {
    const data = await api("/api/export");
    const a = el("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" })); a.download = "impex-export.json"; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  } catch (e) { say(e.message); }
});
$("logout-all").addEventListener("click", async () => { try { await api("/api/logout-everywhere"); show("auth"); } catch (e) { say(e.message); } });
$("delete-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!confirm("Delete your account and everything in it? This cannot be undone.")) return;
  try { await api("/api/account/delete", { password: $("delete-password").value }); show("auth"); say("Your account was deleted."); } catch (err) { say(err.message); }
});

// Signed in already? The usage call answers 401 when not.
api("/api/usage").then(() => show("chat"), () => show("auth"));
