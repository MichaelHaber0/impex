// IMPEX chat website (ADR-0026). Plain JavaScript, no framework and nothing loaded from anywhere else.
// It talks to the local API with the token the launcher passed after "#", which a browser never sends on.
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { if (v === null || v === undefined) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private mode */ } },
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

// ---------------------------------------------------------------- sign-in
const fromHash = new URLSearchParams(location.hash.slice(1)).get("token");
if (fromHash) {
  store.set("impex.token", fromHash);
  history.replaceState(null, "", location.pathname);
}
const token = store.get("impex.token");
// No key on this browser (the phone, a new PC browser): sign in once with email and password.
function signInPage(note) {
  store.set("impex.token", null);
  const wrap = document.createElement("div");
  wrap.className = "login";
  wrap.innerHTML = `<form class="login-card" autocomplete="on">
    <img src="/icon-512.png" alt="" width="72" height="72">
    <h1>Sign in to IMPEX</h1>
    <p class="login-note"></p>
    <input id="login-email" name="email" type="email" autocomplete="username" placeholder="Email" required>
    <input id="login-pass" name="password" type="password" autocomplete="current-password" placeholder="Password" required>
    <button type="submit">Sign in</button>
  </form>`;
  wrap.querySelector(".login-note").textContent = note || "This device will stay signed in.";
  wrap.querySelector("form").onsubmit = async (e) => {
    e.preventDefault();
    const btn = wrap.querySelector("button");
    btn.disabled = true;
    try {
      const res = await fetch("/v1/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: $("login-email").value, password: $("login-pass").value }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.token) throw new Error(data.error || "Could not sign in.");
      store.set("impex.token", data.token);
      location.reload();
    } catch (err) {
      wrap.querySelector(".login-note").textContent = err.message;
      btn.disabled = false;
    }
  };
  document.body.appendChild(wrap);
  setTimeout(() => $("login-email").focus(), 50);
}
if (!token) { if (document.readyState === "loading") addEventListener("DOMContentLoaded", () => signInPage(), { once: true }); else signInPage(); }

const S = {
  session: store.get("impex.session"),
  busy: false,
  abort: null,
  view: "chat",
  info: null, // /v1/state
  over: null, // /v1/overview
  inboxSeen: Number(store.get("impex.inbox") || 0),
  cards: new Map(), // approval id -> element
  proposals: new Set(),
  images: [],
  tab: "memory",
  msgQueue: [], // queued messages waiting for current run to finish
  queueNext: false, // flag: next submit should queue instead of send/abort
  ultracode: store.get("impex.ultracode") === "1",
  deepcode: store.get("impex.deepcode") === "1",
};

// ---------------------------------------------------------------- notifications (ADR-0045)
// The service worker shows what IMPEX pushes, even with the window closed (PC browser, iPhone Home Screen app).
const pushOk = () => "serviceWorker" in navigator && "PushManager" in window && window.isSecureContext && typeof Notification !== "undefined";
let swReg;
async function swReady() {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return undefined;
  if (!swReg) swReg = await navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  return swReg;
}
function notifyLocal(title, text) {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const body = String(text || "").replace(/[*_#`>]/g, "").slice(0, 300);
  swReady().then((r) => (r ? r.showNotification(title, { body, icon: "/icon-512.png", badge: "/icon-180.png", tag: "impex-reply" }) : new Notification(title, { body, icon: "/icon-512.png" }))).catch(() => {});
}
async function enablePush(test) {
  if (!pushOk()) throw new Error(/iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone ? "On iPhone, first add IMPEX to your Home Screen (Share, then Add to Home Screen), open it from there, and turn notifications on." : "This browser can't show notifications from IMPEX.");
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error("Notifications are blocked for IMPEX in this browser's settings.");
  const reg = await swReady();
  if (!reg) throw new Error("Could not start notifications in this browser.");
  const { key } = await api("/v1/push/key");
  const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)) }));
  await api("/v1/push/subscribe", sub.toJSON());
  if (test) await api("/v1/push/test", {});
}
// Never asked yet: the first tap asks once (an iPhone allows the question only from a tap, in the Home Screen app).
addEventListener("pointerup", () => {
  if (!pushOk() || Notification.permission !== "default" || !token || store.get("impex.pushAsked")) return;
  store.set("impex.pushAsked", "1");
  enablePush(false).then(() => toast("Notifications are on: IMPEX will show banners on this device.", 5000)).catch(() => {});
}, { passive: true });
// Already allowed: keep this device's subscription fresh with IMPEX quietly.
setTimeout(() => { if (pushOk() && Notification.permission === "granted" && token) enablePush(false).catch(() => {}); }, 3000);

// ---------------------------------------------------------------- pop-ups (ADR-0051)
// IMPEX asks Michael something mid-task: a text answer, or "Done" after he did it himself (signing in on IMPEX's
// browser). Shown on every open window; answered once.
const shownPrompts = new Set();
async function pollPrompts() {
  for (;;) {
    if (token && !document.querySelector(".login")) {
      try {
        const { prompts } = await api("/v1/prompts");
        for (const p of prompts) if (!shownPrompts.has(p.id)) { shownPrompts.add(p.id); showPrompt(p); }
        for (const box of document.querySelectorAll(".pop[data-id]")) if (!prompts.some((p) => p.id === box.dataset.id)) box.remove();
      } catch { /* restarting */ }
    }
    await new Promise((r) => setTimeout(r, document.hidden ? 6000 : 2000));
  }
}
function showPrompt(p) {
  beep();
  const wrap = document.createElement("div");
  wrap.className = "pop";
  wrap.dataset.id = p.id;
  wrap.innerHTML = `<form class="pop-card"><div class="pop-title">IMPEX needs you</div><p class="pop-q"></p>${p.kind === "text" ? '<input class="pop-in" autocomplete="off">' : ""}<div class="pop-row"><button type="button" class="pop-skip">Not now</button><button type="submit" class="pop-ok">${p.kind === "text" ? "Send" : "Done"}</button></div></form>`;
  wrap.querySelector(".pop-q").textContent = p.question;
  const input = wrap.querySelector(".pop-in");
  if (input && p.placeholder) input.placeholder = p.placeholder;
  const reply = async (answer) => { wrap.remove(); try { await api("/v1/prompts", { id: p.id, answer }); } catch { /* gone */ } };
  wrap.querySelector("form").onsubmit = (e) => { e.preventDefault(); reply(input ? input.value.trim() : "done"); };
  wrap.querySelector(".pop-skip").onclick = () => reply(input ? "(Michael chose not to answer now)" : "(Michael could not do it now)");
  document.body.appendChild(wrap);
  if (input) setTimeout(() => input.focus(), 50);
  if (document.hidden) notifyLocal("IMPEX needs you", p.question);
}
setTimeout(pollPrompts, 1500);

// ---------------------------------------------------------------- tap to hear (ADR-0058)
// A notification was tapped: show the whole message and say it. If the phone blocks sound until a tap, one big
// Listen button plays it.
async function readNotification(id) {
  if (!id || !token) return;
  let m;
  try { m = await api("/v1/push/message/" + encodeURIComponent(id)); } catch { return; }
  history.replaceState(null, "", location.pathname);
  const view = addAssistant({ working: false, tag: m.title });
  await view.finish({ text: m.text }, { instant: true });
  const started = Date.now();
  await say(m.text);
  if (Date.now() - started < 400) {
    const b = el("button", "btn listen-btn", "▶ Listen");
    b.type = "button";
    b.onclick = () => { b.remove(); unlockAudio(); say(m.text); };
    msgs.appendChild(b);
    toBottom(true);
  }
}
if (navigator.serviceWorker) navigator.serviceWorker.addEventListener("message", (e) => { if (e.data && e.data.read) readNotification(e.data.read); });
setTimeout(() => { const m = /[#&]read=([\w]+)/.exec(location.hash); if (m) readNotification(m[1]); }, 1200);

async function api(path, body, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || (body !== undefined ? "POST" : "GET"),
    headers: { authorization: "Bearer " + token, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || "HTTP " + res.status), { status: res.status, data });
  return data;
}

function toast(text, ms = 3200) {
  const t = el("div", "toast", text);
  $("toasts").appendChild(t);
  setTimeout(() => {
    t.classList.add("is-leaving");
    setTimeout(() => t.remove(), 320);
  }, ms);
}

// ---------------------------------------------------------------- markdown (everything is escaped before any tag is added)
const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function inline(raw) {
  const codes = [];
  let s = escapeHtml(raw).replace(/`([^`\n]+)`/g, (_, c) => {
    codes.push(c);
    return "\u0001" + (codes.length - 1) + "\u0001";
  });
  s = s
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[\s(])\*([^*\s][^*\n]*)\*(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>")
    .replace(/(^|[\s(])_([^_\s][^_\n]*)_(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>")
    .replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
  const links = [];
  const keep = (html) => {
    links.push(html);
    return "\u0002" + (links.length - 1) + "\u0002";
  };
  const anchor = (url, label) => keep('<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + label + "</a>");
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => anchor(url, label));
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]*[^\s<).,!?:;])/g, (_, pre, url) => pre + anchor(url, url));
  return s.replace(/\u0002(\d+)\u0002/g, (_, i) => links[i]).replace(/\u0001(\d+)\u0001/g, (_, i) => "<code>" + codes[i] + "</code>");
}

const LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const starts = (line) => /^\s*```/.test(line) || /^#{1,3}\s/.test(line) || /^\s*>/.test(line) || LIST.test(line);

function md(src) {
  const lines = String(src).replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      const buf = [];
      i++;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) buf.push(lines[i++]);
      i++;
      out.push('<pre><button type="button" class="copy">Copy</button><code>' + escapeHtml(buf.join("\n")) + "</code></pre>");
      continue;
    }
    if (!line.trim()) { i++; continue; }
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) { out.push("<h" + h[1].length + ">" + inline(h[2]) + "</h" + h[1].length + ">"); i++; continue; }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { out.push("<hr>"); i++; continue; }
    if (/^\s*>/.test(line)) {
      const buf = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ""));
      out.push("<blockquote>" + md(buf.join("\n")) + "</blockquote>");
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}[\s:|-]*$/.test(lines[i + 1])) {
      const cells = (row) => row.trim().replace(/^\||\|$/g, "").split("|").map((c) => inline(c.trim()));
      const head = cells(line);
      i += 2;
      const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(cells(lines[i++]));
      out.push("<table><thead><tr>" + head.map((c) => "<th>" + c + "</th>").join("") + "</tr></thead><tbody>" +
        rows.map((r) => "<tr>" + r.map((c) => "<td>" + c + "</td>").join("") + "</tr>").join("") + "</tbody></table>");
      continue;
    }
    const li = LIST.exec(line);
    if (li) {
      const ordered = /\d/.test(li[2]);
      const items = [];
      while (i < lines.length) {
        const m = LIST.exec(lines[i]);
        if (m && /\d/.test(m[2]) === ordered) { items.push(m[3]); i++; }
        else if (items.length && lines[i].trim() && /^\s{2,}/.test(lines[i]) && !LIST.test(lines[i])) { items[items.length - 1] += "\n" + lines[i].trim(); i++; }
        else break;
      }
      const tag = ordered ? "ol" : "ul";
      out.push("<" + tag + ">" + items.map((t) => "<li>" + inline(t).replace(/\n/g, "<br>") + "</li>").join("") + "</" + tag + ">");
      continue;
    }
    const buf = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !starts(lines[i])) buf.push(lines[i++]);
    out.push("<p>" + inline(buf.join("\n")).replace(/\n/g, "<br>") + "</p>");
  }
  return out.join("");
}

/** What is worth reading aloud: the words, without markup, code or web addresses. */
function speakable(text) {
  return String(text)
    .replace(/```[\s\S]*?```/g, " (code omitted) ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " (link) ")
    .replace(/^[#>\-*\s]+/gm, "")
    .replace(/[*_~|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// ---------------------------------------------------------------- thread
const thread = $("thread");
const msgs = $("msgs");
const nearBottom = () => thread.scrollHeight - thread.scrollTop - thread.clientHeight < 140;
function toBottom(force) {
  if (force || nearBottom()) thread.scrollTop = thread.scrollHeight;
}
thread.addEventListener("scroll", () => { $("jump").hidden = nearBottom(); });
$("jump").addEventListener("click", () => thread.scrollTo({ top: thread.scrollHeight, behavior: "smooth" }));

function showHello(show) {
  $("hello").classList.toggle("is-gone", !show);
}

/** A message's time, small: "6:42 PM". `null`: unknown (an old message), so none is shown. */
function clockOf(at) {
  if (at === null) return "";
  const d = at ? new Date(at) : new Date();
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}
function addUser(text, images, at) {
  showHello(false);
  const m = el("div", "msg me");
  const b = el("div", "bubble");
  for (const img of images || []) {
    const i = el("img");
    i.src = "data:" + img.mediaType + ";base64," + img.data;
    i.alt = "Attached picture";
    b.appendChild(i);
  }
  b.appendChild(document.createTextNode(text));
  const ts = clockOf(at);
  if (ts) b.appendChild(el("span", "ts", ts)); // bottom right of the message
  m.appendChild(b);
  msgs.appendChild(m);
  toBottom(true);
}

// ---------------------------------------------------------------- reactions (ADR-0052)
// Hold a message (or right-click it) to react with an emoji, like in Messages. IMPEX is told with your next message.
const REACTIONS = ["❤️", "👍", "👎", "😂", "‼️", "❓"];
function setReaction(m, emoji, who) {
  let r = m.querySelector(".react-badge." + who);
  if (!emoji) { if (r) r.remove(); return; }
  if (!r) { r = el("span", "react-badge " + who); m.appendChild(r); }
  r.textContent = emoji;
}
function reactPicker(m) {
  document.querySelector(".react-pick")?.remove();
  const bar = el("div", "react-pick");
  const current = m.querySelector(".react-badge.me")?.textContent;
  for (const e of REACTIONS) {
    const b = el("button", e === current ? "on" : "", e);
    b.type = "button";
    b.onclick = (ev) => {
      ev.stopPropagation();
      bar.remove();
      const off = e === current;
      setReaction(m, off ? "" : e, "me");
      if (!off && S.session) api("/v1/react", { session: S.session, emoji: e, snippet: (m.querySelector(".text, .bubble") || m).innerText.slice(0, 160) }).catch(() => {});
      if (navigator.vibrate) navigator.vibrate(10);
    };
    bar.appendChild(b);
  }
  m.appendChild(bar);
  setTimeout(() => addEventListener("pointerdown", function away(ev) { if (!bar.contains(ev.target)) { bar.remove(); removeEventListener("pointerdown", away); } }), 0);
}
(() => {
  let timer, start;
  msgs.addEventListener("pointerdown", (e) => {
    const m = e.target.closest(".msg");
    if (!m || e.target.closest(".react-pick, button, a")) return;
    start = [e.clientX, e.clientY];
    timer = setTimeout(() => { if (navigator.vibrate) navigator.vibrate(15); reactPicker(m); }, 450);
  });
  const cancel = (e) => { if (timer && (!start || e.type !== "pointermove" || Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 10)) { clearTimeout(timer); timer = null; } };
  for (const ev of ["pointerup", "pointercancel", "pointermove"]) msgs.addEventListener(ev, cancel);
  msgs.addEventListener("contextmenu", (e) => { const m = e.target.closest(".msg"); if (m && !e.target.closest("a")) { e.preventDefault(); reactPicker(m); } });
})();

/** An IMPEX message: first a live view of the work (plan, steps), then the answer typed out. */
function addAssistant(opts = {}) {
  showHello(false);
  const m = el("div", "msg it");
  const orb = el("span", "orb orb-sm");
  const body = el("div", "body");
  m.append(orb, body);
  if (opts.tag) body.appendChild(el("div", "tag", opts.tag));
  const work = el("div", "work");
  const label = el("span", "shimmer", "Thinking");
  const wait = el("span", "", "");
  work.append(label, wait);
  const plan = el("div", "plan");
  plan.hidden = true;
  const trace = el("details", "trace");
  trace.open = true;
  trace.hidden = true;
  const summary = el("summary", "", "");
  const steps = el("div", "steps");
  trace.append(summary, steps);
  const text = el("div", "md");
  body.append(work, plan, trace, text);
  msgs.appendChild(m);
  if (opts.working !== false) orb.classList.add("is-busy");
  else work.hidden = true;
  toBottom(true);
  let count = 0;

  const api_ = {
    el: m,
    step(s) {
      count++;
      trace.hidden = false;
      const row = el("div", "step " + (s.ok ? "ok" : "bad"));
      const arg = typeof s.input === "object" && s.input ? JSON.stringify(s.input) : String(s.input ?? "");
      row.append(el("span", "mark", s.denied ? "–" : s.ok ? "✓" : "✗"), el("span", "what", s.tool), el("span", "arg", clip(arg === "{}" ? "" : arg, 140)));
      if (!s.ok && s.output) row.title = s.output;
      steps.appendChild(row);
      label.textContent = "Working";
      summary.textContent = count + (count === 1 ? " step" : " steps");
      toBottom();
    },
    plan(p) {
      plan.hidden = false;
      plan.textContent = "";
      if (p.goal) plan.appendChild(el("div", "goal", p.goal));
      if (p.approach) plan.appendChild(el("div", "how", p.approach));
      for (const st of p.steps) {
        const row = el("div", "plan-step " + st.status);
        const mark = st.status === "done" ? "✓" : st.status === "failed" ? "!" : st.status === "skipped" ? "–" : "";
        const t = el("div");
        t.appendChild(el("div", "", st.title));
        if (st.note) t.appendChild(el("div", "note", st.note));
        row.append(el("span", "box", mark), t);
        plan.appendChild(row);
      }
      label.textContent = "Working";
      toBottom();
    },
    wait(provider, ms) {
      wait.textContent = " · " + provider + " is busy, waiting " + Math.ceil(ms / 1000) + "s";
      setTimeout(() => { wait.textContent = ""; }, ms);
    },
    async finish(reply, o = {}) {
      orb.classList.remove("is-busy");
      work.remove();
      trace.open = false;
      const full = reply.text || "(no reply)";
      if (o.instant) text.innerHTML = md(full);
      else await typeOut(text, full);
      for (const n of reply.notices || []) body.appendChild(el("div", "notice", n));
      const meta = el("div", "meta");
      const bits = [];
      if (reply.model) bits.push(reply.model);
      if (reply.steps && reply.steps.length) bits.push(reply.steps.length + (reply.steps.length === 1 ? " step" : " steps"));
      if (typeof reply.costUsd === "number") bits.push(reply.costUsd ? "$" + reply.costUsd.toFixed(4) : "free");
      if (typeof reply.latencyMs === "number") bits.push((reply.latencyMs / 1000).toFixed(1) + "s");
      bits.push(clockOf());
      meta.appendChild(el("span", "", bits.join(" · ")));
      meta.appendChild(el("span", "sep"));
      meta.appendChild(iconButton("Copy", "M8 8h11v11H8zM5 16V5h11", async () => {
        try { await navigator.clipboard.writeText(full); toast("Copied"); } catch { toast("Could not copy"); }
      }));
      meta.appendChild(iconButton("Read aloud", "M5 10v4h3l4 4V6L8 10zM16 9a4 4 0 0 1 0 6", () => say(full)));
      body.appendChild(meta);
      // No "Continue" button (Michael, 2026-11-21): IMPEX keeps going by itself; only the per-task money limit on a
      // paid model can stop it, and its reply says so.
      toBottom();
    },
    fail(message) {
      orb.classList.remove("is-busy");
      work.remove();
      trace.open = false;
      body.appendChild(el("div", "err", message));
      toBottom();
    },
  };
  return api_;
}

function iconButton(title, path, onClick) {
  const b = el("button", "icon-btn");
  b.type = "button";
  b.title = title;
  b.setAttribute("aria-label", title);
  b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + path + '"/></svg>';
  b.onclick = onClick;
  return b;
}

/** Type the answer out quickly: long answers take about a second and a half, short ones a blink. */
async function typeOut(node, full) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || full.length < 12) {
    node.innerHTML = md(full);
    return;
  }
  const per = Math.max(3, Math.ceil(full.length / 85));
  node.classList.add("caret");
  for (let n = per; n < full.length; n += per) {
    node.innerHTML = md(full.slice(0, n));
    toBottom();
    await new Promise((r) => requestAnimationFrame(r));
  }
  node.classList.remove("caret");
  node.innerHTML = md(full);
}

msgs.addEventListener("click", async (e) => {
  const b = e.target.closest(".copy");
  if (!b) return;
  try {
    await navigator.clipboard.writeText(b.parentElement.querySelector("code").textContent);
    b.textContent = "Copied";
    setTimeout(() => { b.textContent = "Copy"; }, 1400);
  } catch { /* clipboard blocked */ }
});

// ---------------------------------------------------------------- sending
function updateQueueBadge() {
  const badge = $("queue-badge");
  if (!badge) return;
  if (S.msgQueue.length > 0) {
    badge.innerHTML = "";
    badge.hidden = false;
    S.msgQueue.forEach((item, idx) => {
      const pill = document.createElement("div");
      pill.className = "queue-pill";
      pill.textContent = `${idx + 1}. ${item.text}`;
      badge.appendChild(pill);
    });
    const clearBtn = document.createElement("div");
    clearBtn.className = "queue-clear";
    clearBtn.textContent = "Clear queue";
    clearBtn.onclick = () => {
      S.msgQueue = [];
      updateQueueBadge();
    };
    badge.appendChild(clearBtn);
  } else {
    badge.innerHTML = "";
    badge.hidden = true;
  }
}

function setBusy(on) {
  const wasBusy = S.busy;
  S.busy = on;
  document.body.classList.toggle("is-busy", on);
  $("send").title = on ? "Stop" : "Send";
  $("send").setAttribute("aria-label", on ? "Stop" : "Send");
  topSub();
  // The current one is done: the next queued message goes, once the finished one has fully wrapped up (a spoken
  // request removes its own bubbles from the chat, and must not take a typed one with them).
  if (wasBusy && !on && S.msgQueue.length > 0) {
    setTimeout(() => {
      if (S.busy || !S.msgQueue.length) return; // something else started first; this goes when it ends
      const next = S.msgQueue.shift();
      updateQueueBadge();
      sendMessage(next.text, next.opts);
    }, 0);
  }
}

/** After a dropped connection: wait until IMPEX is done with this conversation, then take its last answer. */
// Back from another app or a locked screen: a reply stream that went silent is checked at once.
document.addEventListener("visibilitychange", () => { if (!document.hidden && S.busy && S.kick) S.kick(); });

async function recoverReply(session, text, signal) {
  for (let i = 0; i < 1200 && !signal.aborted; i++) {
    try {
      const s = await api("/v1/sessions/" + session);
      if (!s.busy) {
        const msgs = s.messages || [];
        const mine = msgs.map((m) => m.role === "user" && m.text.trim() === text.trim()).lastIndexOf(true);
        const answer = mine >= 0 ? msgs.slice(mine + 1).filter((m) => m.role === "assistant").pop() : undefined;
        if (answer) return { text: answer.text, notices: [] };
        if (i > 3) throw new Error("IMPEX stopped before it answered. Send it again.");
      }
    } catch (e) {
      if (e.message && e.message.startsWith("IMPEX stopped")) throw e;
    }
    await new Promise((r) => setTimeout(r, document.hidden ? 5000 : 2000));
  }
  throw new Error("Stopped.");
}

async function sendMessage(text, opts = {}) {
  if (S.busy || !token) return;
  const images = opts.images || S.images.splice(0); // a queued message keeps its own pictures
  renderShots();
  setBusy(true);
  if (!opts.hidden) addUser(text, images);
  const view = addAssistant();
  const ac = new AbortController();
  S.abort = ac;
  let reply;
  try {
    const run = async (session) => {
      const res = await fetch("/v1/messages", {
        method: "POST",
        headers: { authorization: "Bearer " + token, "content-type": "application/json" },
        body: JSON.stringify({ text, interactive: true, stream: true, ...(session ? { session } : {}), ...(images.length ? { images } : {}), ...(opts.spoken ? { spoken: true } : {}), ultracode: S.ultracode, deepcode: S.deepcode }),
        signal: ac.signal,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw Object.assign(new Error(data.error || "HTTP " + res.status), { status: res.status });
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      for (;;) {
        let dog;
        const quiet = new Promise((_, reject) => { const lost = () => reject(Object.assign(new Error("quiet"), { lost: true })); S.kick = () => { if (Date.now() - S.lastByte > 20000) lost(); }; dog = setTimeout(lost, 40000); });
        let got;
        try { got = await Promise.race([reader.read(), quiet]); } catch (err) { reader.cancel().catch(() => {}); throw Object.assign(err, { lost: true }); } finally { clearTimeout(dog); }
        S.lastByte = Date.now();
        const { done, value } = got;
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          if (!line.trim()) continue;
          const ev = JSON.parse(line);
          if (ev.type === "session") { S.session = ev.session; store.set("impex.session", S.session); }
          else if (ev.type === "step") view.step(ev.step);
          else if (ev.type === "plan") view.plan(ev.plan);
          else if (ev.type === "wait") view.wait(ev.provider, ev.ms);
          else if (ev.type === "reply") reply = ev.reply;
          else if (ev.type === "error") throw Object.assign(new Error(ev.error), { kind: ev.kind, attempts: ev.attempts });
        }
      }
    };
    try {
      await run(S.session);
    } catch (e) {
      if (e.status === 404 && S.session) {
        S.session = null; // the saved conversation is gone: start a new one
        await run(null);
      } else if (!ac.signal.aborted && S.session && !e.status && (e.lost || e instanceof TypeError)) {
        // The connection broke (the phone slept, the network changed): IMPEX kept working. Fetch the answer.
        reply = await recoverReply(S.session, text, ac.signal);
      } else throw e;
    }
    if (!reply) throw new Error("The connection to IMPEX ended before it answered.");
    // IMPEX reacted to Michael's message: show it on his bubble, not as text.
    const rt = /^\s*\[react:([^\]]{1,8})\]\s*/.exec(reply.text || "");
    if (rt) { reply = { ...reply, text: reply.text.slice(rt[0].length) }; const mine = [...msgs.querySelectorAll(".msg.me")].pop(); if (mine) setReaction(mine, rt[1], "it"); }
    await view.finish(reply);
    if (document.hidden && !opts.hidden) notifyLocal("IMPEX replied", reply.text);
    if (opts.spoken && reply.steps && reply.steps.length) V.didWork = true;
    if (!opts.silent && opts.spoken) say(reply.text);
  } catch (e) {
    if (ac.signal.aborted) view.fail("Stopped.");
    else if (e.status === 401) view.fail("Not signed in. Close this window and open IMPEX from its desktop icon.");
    else {
      const tried = (e.attempts || []).filter((a) => a.outcome !== "ok").map((a) => "  " + a.provider + " (" + a.model + "): " + (a.detail || a.errorKind || a.outcome)).join("\n");
      view.fail(e.message + (tried ? "\n" + tried : ""));
    }
  } finally {
    S.abort = null;
    setBusy(false);
    $("box").focus();
    loadChats();
    refreshState();
    // Reflection runs after the reply: look for what it learned now and a little later.
    showProposals();
    setTimeout(showProposals, 20000);
    setTimeout(showProposals, 90000);
  }
}

const box = $("box");
function grow() {
  $("form").classList.toggle("has-text", box.value.trim().length > 0 || S.images.length > 0);
  box.style.height = "auto";
  box.style.height = Math.min(box.scrollHeight, 220) + "px";
}
box.addEventListener("input", grow);

// Dictation: text that arrives all at once (Wispr Flow pastes what you said; Windows voice typing inserts whole
// phrases) lands in the message box wherever the focus is and, when Michael switched that on, is sent after a short pause.
let dictation = 0;
function dictated() {
  clearTimeout(dictation);
  if (!S.info || !S.info.settings.dictationSend) return;
  dictation = setTimeout(() => { if (!S.busy && box.value.trim() && S.view === "chat") $("form").requestSubmit(); }, 1600);
}
box.addEventListener("input", (e) => {
  const burst = e.inputType === "insertFromPaste" || e.inputType === "insertFromDrop" || (typeof e.data === "string" && e.data.length > 6);
  if (burst) dictated();
  else clearTimeout(dictation); // typing by hand: Michael sends it himself
});
document.addEventListener("paste", (e) => {
  const t = e.target;
  if (S.view !== "chat" || (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable))) return;
  const text = e.clipboardData ? e.clipboardData.getData("text") : "";
  if (!text) return;
  e.preventDefault();
  box.focus();
  box.setRangeText(text, box.selectionStart, box.selectionEnd, "end");
  grow();
  dictated();
});
window.addEventListener("focus", () => { if (S.view === "chat" && document.activeElement === document.body) box.focus(); });
box.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.isComposing) return;
  // Shift+Enter = newline (do nothing, let default behavior)
  if (e.shiftKey) return;
  // Ctrl/Cmd+Enter = queue message
  if (e.ctrlKey || e.metaKey) {
    e.preventDefault();
    S.queueNext = true;
    $("form").requestSubmit();
    return;
  }
  // Enter alone = send immediately
  e.preventDefault();
  $("form").requestSubmit();
});
$("form").addEventListener("submit", (e) => {
  e.preventDefault();
  const queue = S.queueNext; // Ctrl/Cmd+Enter: line it up behind what IMPEX is doing now
  S.queueNext = false;
  // While IMPEX works the send button is Stop, even with an empty box (the box keeps what he typed).
  if (S.busy && !queue) { if (S.abort) (S.abort.abort(), S.session && api("/v1/stop", { session: S.session }).catch(() => {})); return; }
  const text = box.value.trim();
  if (!text && !S.images.length) return;
  box.value = "";
  grow();
  if (queue && S.busy) {
    S.msgQueue.push({ text: text || "What is in this picture?", opts: { images: S.images.splice(0) } });
    renderShots();
    updateQueueBadge(); // it goes by itself when the current one is done
    return;
  }
  sendMessage(text || "What is in this picture?");
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (!$("voice").hidden) hideVoice();
  else if (S.busy && S.abort) (S.abort.abort(), S.session && api("/v1/stop", { session: S.session }).catch(() => {}));
  stopSpeaking();
});

// ---------------------------------------------------------------- pictures
function renderShots() {
  const shots = $("shots");
  shots.textContent = "";
  shots.hidden = S.images.length === 0;
  $("form").classList.toggle("has-text", box.value.trim().length > 0 || S.images.length > 0);
  S.images.forEach((img, i) => {
    const s = el("div", "shot");
    const im = el("img");
    im.src = "data:" + img.mediaType + ";base64," + img.data;
    im.alt = "Picture to send";
    const x = el("button", "", "×");
    x.type = "button";
    x.setAttribute("aria-label", "Remove picture");
    x.onclick = () => { S.images.splice(i, 1); renderShots(); };
    s.append(im, x);
    shots.appendChild(s);
  });
  $("hint").textContent = S.images.length && S.info && !S.info.vision ? "The model answering right now cannot see pictures" : "";
}

/** Shrink a picture to what a model can use (long edge 1568 px) and keep it as JPEG. */
function addPicture(file) {
  if (!file || !file.type.startsWith("image/") || S.images.length >= 4) return;
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    const k = Math.min(1, 1568 / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * k);
    c.height = Math.round(img.height * k);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    S.images.push({ mediaType: "image/jpeg", data: c.toDataURL("image/jpeg", 0.85).split(",")[1] });
    URL.revokeObjectURL(url);
    renderShots();
  };
  img.onerror = () => URL.revokeObjectURL(url);
  img.src = url;
}
$("file").addEventListener("change", (e) => { for (const f of e.target.files) addPicture(f); e.target.value = ""; });
box.addEventListener("paste", (e) => { for (const item of e.clipboardData?.items || []) if (item.type.startsWith("image/")) addPicture(item.getAsFile()); });
const form = $("form");
form.addEventListener("dragover", (e) => { e.preventDefault(); form.classList.add("is-drop"); });
form.addEventListener("dragleave", () => form.classList.remove("is-drop"));
form.addEventListener("drop", (e) => { e.preventDefault(); form.classList.remove("is-drop"); for (const f of e.dataTransfer.files) addPicture(f); });

// ---------------------------------------------------------------- approvals, proposals, inbox
function approvalCard(p) {
  const card = el("div", "card ask");
  card.appendChild(el("h4", "", "IMPEX wants to run " + p.tool));
  card.appendChild(el("p", "why", (p.context ? "For " + p.context + ". " : "") + p.reason));
  card.appendChild(el("pre", "", JSON.stringify(p.input, null, 2)));
  const row = el("div", "row");
  const answer = async (approve, extra, said) => {
    row.querySelectorAll("button").forEach((b) => { b.disabled = true; });
    try { await api("/v1/approvals", { id: p.id, approve, ...extra }); } catch { /* already answered or timed out */ }
    S.cards.delete(p.id);
    card.replaceChildren(el("div", "why", said + " " + p.tool));
    setTimeout(() => card.remove(), 2600);
  };
  const add = (label, cls, fn) => {
    const b = el("button", "btn " + cls, label);
    b.type = "button";
    b.onclick = fn;
    row.appendChild(b);
  };
  add("Allow", "go", () => answer(true, {}, "Allowed"));
  add("Always allow " + p.tool + " in this task", "", () => answer(true, { remember: true }, "Allowed for this task:"));
  add("Allow everything in this task", "", () => answer(true, { all: true }, "Allowed everything in this task, starting with"));
  add("Deny", "no", () => answer(false, {}, "Denied"));
  card.appendChild(row);
  showHello(false);
  msgs.appendChild(card);
  toBottom(true);
  if (document.hidden) toast("IMPEX is waiting for your approval");
  return card;
}

async function pollApprovals() {
  for (;;) {
    if (token) {
      try {
        const { pending } = await api("/v1/approvals");
        const ids = new Set(pending.map((p) => p.id));
        for (const p of pending) if (!S.cards.has(p.id)) S.cards.set(p.id, approvalCard(p));
        for (const [id, card] of S.cards) if (!ids.has(id)) { card.remove(); S.cards.delete(id); }
      } catch { /* IMPEX is restarting */ }
    }
    await sleep(S.busy ? 900 : 3000);
  }
}

async function showProposals() {
  let list = [];
  try { list = (await api("/v1/proposals")).proposals; } catch { return; }
  for (const p of list) {
    if (S.proposals.has(p.id)) continue;
    S.proposals.add(p.id);
    const lesson = p.kind === "lesson";
    const card = el("div", "card");
    card.appendChild(el("h4", "", lesson ? "IMPEX learned a lesson" : "IMPEX learned a procedure it could reuse: " + p.name));
    card.appendChild(el("p", "why", lesson ? "When " + p.description : p.description));
    card.appendChild(el("pre", "", p.steps));
    const row = el("div", "row");
    const decide = async (accept) => {
      try { await api("/v1/proposals", { id: p.id, accept }); } catch { /* gone */ }
      card.replaceChildren(el("div", "why", (accept ? "Saved: " : "Discarded: ") + (lesson ? "the lesson" : p.name)));
      setTimeout(() => card.remove(), 2600);
    };
    const keep = el("button", "btn go", lesson ? "Keep the lesson" : "Save as a skill");
    keep.type = "button";
    keep.onclick = () => decide(true);
    const drop = el("button", "btn", "Discard");
    drop.type = "button";
    drop.onclick = () => decide(false);
    row.append(keep, drop);
    card.appendChild(row);
    msgs.appendChild(card);
    toBottom();
  }
}

async function pollInbox() {
  for (;;) {
    if (token) {
      try {
        const first = store.get("impex.inbox") === null;
        const { items, latest } = await api("/v1/inbox?after=" + S.inboxSeen);
        if (latest < S.inboxSeen) S.inboxSeen = 0; // a fresh data folder
        if (first) {
          S.inboxSeen = Math.max(S.inboxSeen, latest || 0, ...items.map((i) => i.id));
          store.set("impex.inbox", String(S.inboxSeen));
          await sleep(4000);
          continue;
        }
        const opening = !S.inboxPolled;
        S.inboxPolled = true;
        for (const item of items.slice(-3)) {
          S.inboxSeen = Math.max(S.inboxSeen, item.id);
          const view = addAssistant({ working: false, tag: item.title || (item.kind === "alert" ? "Alert from IMPEX" : "IMPEX, on its own") });
          await view.finish({ text: item.text }, { instant: false });
          if (S.view !== "chat" || document.hidden) toast(clip((item.title ? item.title + ": " : "") + item.text.replace(/\s+/g, " "), 120), 6000);
          if (!opening && V.wake) say(item.text); // only mid-conversation
        }
        for (const item of items) S.inboxSeen = Math.max(S.inboxSeen, item.id);
        store.set("impex.inbox", String(S.inboxSeen));
      } catch { /* IMPEX is restarting */ }
    }
    await sleep(4000);
  }
}

// ---------------------------------------------------------------- chats, state
async function loadChats() {
  let list = [];
  try { list = (await api("/v1/sessions")).sessions; } catch { return; }
  const box_ = $("chats");
  box_.textContent = "";
  for (const s of list) {
    const b = el("button", "chat-link" + (s.id === S.session ? " is-on" : ""), s.title || "Untitled");
    b.type = "button";
    b.title = s.title;
    b.onclick = (e) => { if (e.target.closest(".chat-side")) { e.stopPropagation(); if (SC.openSession) SC.openSession(s.id, s.title); return; } openChat(s.id, s.title); };
    const side = el("span", "chat-side", "side");
    side.title = "Open beside this chat (it runs at the same time)";
    b.appendChild(side);
    box_.appendChild(b);
  }
  const mine = list.find((s) => s.id === S.session);
  $("title").textContent = mine ? mine.title : "";
}

async function openChat(id, title) {
  if (S.busy) return;
  show("chat");
  try {
    const data = await api("/v1/sessions/" + encodeURIComponent(id));
    S.session = id;
    store.set("impex.session", id);
    msgs.textContent = "";
    S.cards.clear();
    showHello(data.messages.length === 0);
    for (const m of data.messages) {
      if (m.role === "user") addUser(m.text, undefined, m.at || null);
      else await addAssistant({ working: false }).finish({ text: m.text }, { instant: true });
    }
    $("title").textContent = title || "";
    toBottom(true);
    loadChats();
  } catch {
    toast("That conversation could not be opened");
  }
}

function newChat() {
  if (S.busy) return;
  S.session = null;
  store.set("impex.session", null);
  msgs.textContent = "";
  S.cards.clear();
  showHello(true);
  $("title").textContent = "";
  show("chat");
  loadChats();
  box.focus();
}

const AUTONOMY = {
  ask: ["Asks first", "IMPEX asks before anything that changes your PC, sends something or cannot be undone."],
  auto: ["Acts, asks after reading the web", "IMPEX acts without asking, until a task has read web pages, email or other outside text; from then on it asks."],
  full: ["Acts without asking", "Nothing asks first. A web page or email with hidden instructions could then make IMPEX act: only its own judgment stands in the way."],
};

async function refreshState() {
  if (!token) return;
  try {
    S.info = await api("/v1/state");
  } catch (e) {
    $("status-dot").className = "dot bad";
    $("status-text").textContent = e.status === 401 ? "Not signed in" : "IMPEX is not running";
    if (e.status === 401 && !document.querySelector(".login")) signInPage("Please sign in again.");
    return;
  }
  const i = S.info;
  const up = i.providers.filter((p) => p.health === "ok");
  $("status-dot").className = "dot " + (up.length ? "ok" : "bad");
  const names = (up.length ? up : i.providers).map((p) => p.name).join(", ");
  // The model that answers next; it changes by itself as each one's allowance is used.
  $("status-text").textContent = i.current && up.length ? "On " + i.current.name + " · " + i.current.model.split("/").pop() : (up.length ? "Running on " : "Waiting for ") + names;
  $("status").title = "Ready: " + names + ". Click for every model and its usage.";
  const pill = $("autonomy");
  pill.textContent = AUTONOMY[i.autonomy][0];
  pill.classList.toggle("is-full", i.autonomy === "full");
  syncModes();
  const notes = [];
  const phone = i.channels.filter((c) => c !== "desktop");
  if (phone.length) notes.push("reaches you on " + phone.join(", "));
  $("fine").textContent = notes.filter(Boolean).join(" · ");
  const badge = (id, n) => { $(id).hidden = !n; $(id).textContent = n; };
  badge("n-goals", i.counts.goals);
  badge("n-schedules", i.counts.schedules);
  badge("n-workflows", i.counts.workflows);
  badge("n-connections", i.counts.connections);
  badge("n-connectors", i.counts.connections);
  $("mic").hidden = !(i.voice.transcribe || "webkitSpeechRecognition" in window || "SpeechRecognition" in window);
  $("handsfree").hidden = $("mic").hidden;
  if (!$("chips").childElementCount) renderChips();
  applyTheme();
}

function renderChips() {
  const i = S.info || {};
  const ideas = [
    ["Brief me on my day", "Brief me on my day."],
    ["What can you do?", "What can you do for me? Group it by kind and keep it short."],
    ["Research something", "Research this for me and compare the options: "],
    ["Remind me…", "Remind me to "],
  ];
  if (i.pcControl) ideas.push(["Find a file on my PC", "Find the file on my PC about "]);
  ideas.push(["Connect a service", "Which services can you connect to? Connect to "]);
  if (i.selfImprove) ideas.push(["Improve yourself", "Improve yourself: follow your improve-yourself skill."]);
  const chips = $("chips");
  for (const [label, text] of ideas) {
    const c = el("button", "chip", label);
    c.type = "button";
    c.onclick = () => {
      if (/[.?]$/.test(text)) sendMessage(text);
      else { box.value = text; grow(); box.focus(); }
    };
    chips.appendChild(c);
  }
}

function greet() {
  const h = new Date().getHours();
  $("greeting").textContent = (h < 5 ? "Still up, Michael?" : h < 12 ? "Good morning, Michael" : h < 18 ? "Good afternoon, Michael" : "Good evening, Michael");
}

// ---------------------------------------------------------------- views
function show(view) {
  S.view = view;
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("is-on", v.id === "view-" + view));
  document.querySelectorAll(".nav-item").forEach((n) => n.classList.toggle("is-on", n.dataset.view === view));
  if (matchMedia("(max-width: 760px)").matches) $("app").classList.add("is-collapsed");
  if (view !== "chat") renderView(view);
}
document.querySelectorAll(".nav-item").forEach((n) => n.addEventListener("click", () => show(n.dataset.view)));
$("new").addEventListener("click", newChat);
$("brand").addEventListener("click", (e) => { e.preventDefault(); newChat(); });
$("collapse").addEventListener("click", () => { $("app").classList.add("is-collapsed"); store.set("impex.side", "0"); });
$("expand").addEventListener("click", () => {
  const open = $("app").classList.contains("is-collapsed");
  $("app").classList.toggle("is-collapsed", !open);
  store.set("impex.side", open ? "1" : "0");
});
$("autonomy").addEventListener("click", () => show("settings"));
$("status").addEventListener("click", () => show("models"));
// Ultra code and Deep code: per device, sent with every message (the server also takes "ultracode:" / "deepcode:"
// at the start of a message, which is how Telegram turns them on).
function syncModes() {
  for (const [k, btn, item] of [["ultracode", "ultracode-btn", "ms-ultra"], ["deepcode", "deepcode-btn", "ms-deep"]]) {
    $(btn).classList.toggle("is-full", S[k]);
    $(btn).setAttribute("aria-pressed", String(S[k]));
    $(item).setAttribute("aria-checked", String(S[k]));
  }
  $("mode-dot").hidden = !(S.ultracode || S.deepcode);
  topSub();
}
function setMode(k, on) {
  S[k] = on;
  store.set("impex." + k, on ? "1" : "");
  syncModes();
  toast((k === "ultracode" ? "Ultra code " : "Deep code ") + (on ? "on" : "off"));
}
$("ultracode-btn").addEventListener("click", () => setMode("ultracode", !S.ultracode));
$("deepcode-btn").addEventListener("click", () => setMode("deepcode", !S.deepcode));

// The header pill's second line, like a chat app: what IMPEX is doing, or which modes are on.
function topSub() {
  const sub = $("top-sub");
  if (!sub) return;
  const modes = [S.ultracode && "Ultra", S.deepcode && "Deep"].filter(Boolean);
  const title = $("title").textContent.trim();
  sub.classList.toggle("is-typing", S.busy);
  sub.textContent = S.busy ? (modes.length ? modes.join(" + ") + " code working…" : "typing…")
    : modes.length ? modes.join(" + ") + " code on" : title || (S.info ? "online" : "connecting…");
}
new MutationObserver(topSub).observe($("title"), { childList: true, characterData: true, subtree: true });

// The Menu pill (bottom left) opens a glass sheet: the coding modes and everything the header holds on a big screen.
(() => {
  const sheet = $("menu-sheet");
  const btn = $("menu-btn");
  const open = (on) => {
    if (on) { sheet.hidden = false; requestAnimationFrame(() => sheet.classList.add("is-open")); }
    else { sheet.classList.remove("is-open"); setTimeout(() => { if (!sheet.classList.contains("is-open")) sheet.hidden = true; }, 220); }
    btn.setAttribute("aria-expanded", String(on));
  };
  btn.addEventListener("click", () => open(sheet.hidden));
  addEventListener("keydown", (e) => { if (e.key === "Escape" && !sheet.hidden) open(false); });
  sheet.addEventListener("click", (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (!act) return;
    if (act === "ultra") return setMode("ultracode", !S.ultracode); // the sheet stays open: both can be set
    if (act === "deep") return setMode("deepcode", !S.deepcode);
    open(false);
    if (act === "new") $("new").click();
    else if (act === "scheduled") show("scheduled");
    else if (act === "chats") { $("app").classList.remove("is-collapsed"); store.set("impex.side", "1"); }
    else if (act === "side") $("side-btn").click();
    else if (act === "browser") $("browser-btn").click();
    else if (act === "voice") $("handsfree").click();
    else if (act === "settings") show("settings");
  });
})();
$("pet-avatar").addEventListener("click", () => $("handsfree").click());
syncModes();

const when = (iso) => {
  const d = new Date(iso);
  return isNaN(d) ? "" : d.toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
};

function pageHead(root, title, lead) {
  root.textContent = "";
  const page = el("div", "page");
  page.appendChild(el("h2", "", title));
  page.appendChild(el("p", "lead", lead));
  root.appendChild(page);
  return page;
}

function item(name, desc, small, badge, actions) {
  const it = el("div", "item");
  const grow_ = el("div", "grow");
  const n = el("div", "name", name);
  if (badge) n.appendChild(el("span", "badge " + (badge[1] || ""), badge[0]));
  grow_.appendChild(n);
  if (desc) grow_.appendChild(el("div", "desc", desc));
  if (small) grow_.appendChild(el("div", "small", small));
  it.appendChild(grow_);
  const row = el("div", "row");
  for (const [label, cls, fn] of actions || []) {
    const b = el("button", "btn sm " + cls, label);
    b.type = "button";
    b.onclick = () => fn(it, b);
    row.appendChild(b);
  }
  if (row.childElementCount) it.appendChild(row);
  return it;
}

/** Run one of Michael's own changes, then show the page again. */
async function manage(body, done) {
  try {
    const r = await api("/v1/manage", body);
    if (done) toast(done);
    await renderView(S.view);
    refreshState();
    return r;
  } catch (e) {
    toast(e.message, 5000);
    return undefined;
  }
}
const leave = (node, fn) => { node.classList.add("is-leaving"); setTimeout(fn, 240); };

async function renderView(view) {
  const root = $("view-" + view);
  try { S.over = await api("/v1/overview"); } catch { root.textContent = ""; root.appendChild(el("div", "page empty", "IMPEX is not answering.")); return; }
  const o = S.over;
  if (S.view !== view) return;

  if (view === "goals") {
    const page = pageHead(root, "Goals", "Long work IMPEX keeps at by itself, one work session after another, until it is done or needs you.");
    const list = el("div", "list");
    for (const g of o.goals) {
      const tone = { active: ["working", "acc"], blocked: ["needs you", "warn"], done: ["done", "ok"], failed: ["stopped", "bad"], cancelled: ["cancelled", ""] }[g.status] || [g.status, ""];
      const acts = [];
      if (g.sessionId) acts.push(["Open", "", () => openChat(g.sessionId, g.title)]);
      if (g.status === "active") acts.push(["Cancel", "no", () => manage({ kind: "goal", action: "cancel", id: g.id }, "Goal cancelled")]);
      else {
        if (g.status !== "done") acts.push(["Resume", "", () => manage({ kind: "goal", action: "resume", id: g.id }, "Goal resumed")]);
        acts.push(["Remove", "", (node) => leave(node, () => manage({ kind: "goal", action: "delete", id: g.id }))]);
      }
      list.appendChild(item(g.title, g.status === "blocked" && g.needs ? g.needs : clip(g.notes || g.objective, 320), "Session " + g.rounds + " of " + g.maxRounds + " · $" + g.costUsd.toFixed(2) + " · updated " + when(g.updatedAt), tone, acts));
    }
    page.appendChild(o.goals.length ? list : el("div", "empty", "No goals yet. Give IMPEX something big and tell it to keep working in the background."));
    const start = el("button", "btn go", "Start a goal");
    start.type = "button";
    start.onclick = () => { show("chat"); box.value = "Work on this in the background until it is done: "; grow(); box.focus(); };
    page.appendChild(el("h3", "", "New"));
    page.appendChild(start);
  }

  if (view === "workflows") {
    const page = pageHead(root, "Workflows", "Daily prompted routines IMPEX runs by itself. Edit prompts, change schedules, turn them off or on.");
    const list = el("div", "list");
    for (const w of o.workflows || []) {
      const acts = [];
      acts.push(["Edit", "", (node) => {
        const t = prompt("Prompt for \"" + w.title + "\":", w.prompt);
        if (t !== null) {
          const cron = prompt("Cron schedule (minute hour day month weekday):", w.cron);
          if (cron !== null) manage({ kind: "workflow", action: "update", id: w.id, title: w.title, prompt: t, cron, enabled: w.enabled }, "Workflow updated");
        }
      }]);
      acts.push([w.enabled ? "Pause" : "Resume", "", (node) => manage({ kind: "workflow", action: "update", id: w.id, title: w.title, prompt: w.prompt, cron: w.cron, enabled: !w.enabled }, w.enabled ? "Workflow paused" : "Workflow resumed")]);
      acts.push(["Remove", "", (node) => leave(node, () => manage({ kind: "workflow", action: "remove", id: w.id }, "Workflow removed"))]);
      list.appendChild(item(w.title, clip(w.prompt, 300), w.cron + " · " + (w.enabled ? "enabled" : "paused"), w.enabled ? ["ok", ""] : ["warn", ""], acts));
    }
    page.appendChild(o.workflows && o.workflows.length ? list : el("div", "empty", "No workflows yet. Add one below."));
    page.appendChild(el("h3", "", "New workflow"));
    const nameIn = el("input", "input"); nameIn.placeholder = "Name";
    const promptIn = el("textarea", "textarea"); promptIn.placeholder = "What IMPEX should do (e.g. “Check the news and email me a summary”)";
    const cronIn = el("input", "input"); cronIn.placeholder = "Cron (e.g. 0 8 * * *)";
    const addBtn = el("button", "btn go", "Add");
    addBtn.type = "button";
    addBtn.onclick = async () => {
      if (!nameIn.value || !promptIn.value) return;
      const cron = cronIn.value || "0 8 * * *";
      await manage({ kind: "workflow", action: "add", title: nameIn.value, prompt: promptIn.value, cron }, "Workflow added");
      nameIn.value = ""; promptIn.value = ""; cronIn.value = "";
      renderView("workflows");
    };
    page.appendChild(nameIn); page.appendChild(promptIn); page.appendChild(cronIn); page.appendChild(addBtn);
  }

  if (view === "automations") {
    const page = pageHead(root, "Automations", "Things IMPEX does on a schedule and messages you about. Ask in chat for anything else: “every Friday at 4…”, “tell me when…”.");
    const presets = [
      ["morning-briefing", "Morning briefing", "Every day at 8:00: weather, your schedule, mail that needs you, three headlines.", "Give Michael his morning briefing"],
      ["evening-recap", "Evening recap", "Every day at 21:00: what is waiting on you and what runs tomorrow. Silent when there is nothing.", "Evening recap for Michael"],
      ["weekly-improve", "Weekly self-improvement", "Once a week at 3:00: IMPEX studies its mistakes and other agents, then upgrades its skills and lessons.", "Improve yourself"],
      ["news-watch", "News watch", "Every day at 12:00: only stories that are new on the topics you follow. Silent when there is nothing new.", "News watch for Michael"],
      ["model-health", "Model health", "Every day at 9:00: tells you when too few free models are working and what to do.", "Model health check"],
    ];
    const grid = el("div", "grid");
    for (const [id, name, desc, marker] of presets) {
      const on = o.schedules.find((j) => j.objective.startsWith(marker));
      const tile = el("div", "tile");
      const head = el("div", "name", name);
      if (on) head.appendChild(el("span", "badge ok", "on"));
      tile.append(head, el("div", "desc", desc + (on ? " Next: " + when(on.next) + "." : "")));
      const b = el("button", "btn sm" + (on ? "" : " go"), on ? "Turn off" : "Turn on");
      b.type = "button";
      b.onclick = () => (on ? manage({ kind: "schedule", action: "cancel", id: on.id }, name + " is off") : manage({ kind: "schedule", action: "add", preset: id }, name + " is on"));
      tile.appendChild(b);
      grid.appendChild(tile);
    }
    page.appendChild(grid);
    page.appendChild(el("h3", "", "Everything scheduled"));
    const list = el("div", "list");
    for (const j of o.schedules) {
      list.appendChild(item(clip(j.objective, 160), "", "Next " + when(j.next) + " · " + j.repeat, j.quiet ? ["watch", "acc"] : null,
        [["Cancel", "no", (node) => leave(node, () => manage({ kind: "schedule", action: "cancel", id: j.id }))]]));
    }
    page.appendChild(o.schedules.length ? list : el("div", "empty", "Nothing is scheduled."));
  }

  if (view === "connections") {
    const page = pageHead(root, "Connectors", "Outside services IMPEX can use: connect one, sign in, try again or remove it here. IMPEX can also connect by itself when a task needs one: you only sign in.");
    const list = el("div", "list");
    for (const c of o.connections) {
      const tone = c.status === "connected" ? [c.tools + " tools", "ok"] : c.status === "sign_in" ? ["sign in needed", "warn"] : ["not working", "bad"];
      const acts = [];
      if (c.status === "sign_in" && c.signInUrl) acts.push(["Sign in", "go", () => window.open(c.signInUrl, "_blank", "noopener")]);
      if (c.status !== "connected") acts.push(["Try again", "", (_n, b) => { b.disabled = true; manage({ kind: "connection", action: "reconnect", id: c.name }); }]);
      acts.push(["Remove", "", (node) => leave(node, () => manage({ kind: "connection", action: "remove", id: c.name }))]);
      list.appendChild(item(c.title, c.about, c.status === "error" ? c.error : c.hidden ? c.hidden + " more tools were left out to keep it small" : "", tone, acts));
    }
    page.appendChild(o.connections.length ? list : el("div", "empty", "Nothing connected yet."));
    page.appendChild(el("h3", "", "Add a connection"));
    const grid = el("div", "grid");
    const have = new Set(o.connections.map((c) => c.name));
    for (const c of o.catalog.filter((x) => !have.has(x.id))) {
      const tile = el("div", "tile");
      tile.append(el("div", "name", c.title), el("div", "desc", c.about));
      const b = el("button", "btn sm go", "Connect");
      b.type = "button";
      b.onclick = async () => {
        b.disabled = true;
        b.textContent = "Connecting…";
        const r = await manage({ kind: "connection", action: "add", name: c.id });
        if (r && r.connection && r.connection.status === "sign_in") toast("Sign in to " + c.title + " in the browser tab that just opened", 7000);
      };
      tile.appendChild(b);
      grid.appendChild(tile);
    }
    page.appendChild(grid);
    page.appendChild(el("h3", "", "Any other connector"));
    page.appendChild(el("p", "lead", "Paste the https address of a hosted MCP server, or just ask IMPEX in chat: “connect to …”."));
    const f = el("div", "field");
    const nameIn = el("input");
    nameIn.placeholder = "Name";
    nameIn.style.maxWidth = "180px";
    const urlIn = el("input");
    urlIn.placeholder = "https://…/mcp";
    const add = el("button", "btn go", "Connect");
    add.type = "button";
    add.onclick = () => {
      if (!nameIn.value.trim() || !/^https:\/\//.test(urlIn.value.trim())) return toast("Give a name and an https address");
      manage({ kind: "connection", action: "add", name: nameIn.value.trim(), url: urlIn.value.trim() });
    };
    f.append(nameIn, urlIn, add);
    page.appendChild(f);
    if (o.connections.some((c) => c.status === "sign_in")) setTimeout(() => { if (S.view === "connections") renderView("connections"); }, 4000);
  }

  if (view === "knowledge") {
    const page = pageHead(root, "Memory & skills", "What IMPEX knows about you, the procedures it follows, and the lessons it took from its mistakes.");
    const tabs = el("div", "tabs");
    for (const [id, label] of [["memory", "Memory (" + o.memory.length + ")"], ["skills", "Skills (" + o.skills.length + ")"], ["lessons", "Lessons (" + o.lessons.length + ")"], ["tasks", "History"]]) {
      const t = el("button", "tab" + (S.tab === id ? " is-on" : ""), label);
      t.type = "button";
      t.onclick = () => { S.tab = id; renderView("knowledge"); };
      tabs.appendChild(t);
    }
    page.appendChild(tabs);
    const list = el("div", "list");
    list.style.marginTop = "16px";
    const del = (kind, id) => [["Delete", "no", (node) => leave(node, () => manage({ kind, action: "delete", id }))]];
    if (S.tab === "memory") for (const m of o.memory) list.appendChild(item(m.text, "", m.kind + " · " + when(m.updatedAt), null, del("memory", m.id)));
    if (S.tab === "skills") {
      for (const s of o.skills) {
        const it = item(s.name, s.description, "used " + s.uses + " times" + (s.wins || s.fails ? " · " + s.wins + " worked, " + s.fails + " did not" : ""), null, del("skill", s.name));
        const d = el("details", "trace");
        d.append(el("summary", "", "Steps"), el("div", "desc", s.steps));
        it.querySelector(".grow").appendChild(d);
        list.appendChild(it);
      }
    }
    if (S.tab === "lessons") {
      for (const l of o.lessons) list.appendChild(item("When " + l.when, l.advice, { michael: "from your correction", self: "from its own mistake", research: "from research", seed: "built in" }[l.source] || l.source, null, del("lesson", l.id)));
      for (const f of o.failures) list.appendChild(item(f, "", "repeated tool failure (clears itself when it works again)"));
    }
    if (S.tab === "tasks") {
      for (const t of o.tasks) {
        const tone = t.status === "done" && !t.unfinished ? ["done", "ok"] : t.status === "failed" ? ["failed", "bad"] : [t.unfinished ? "unfinished" : t.status, "warn"];
        list.appendChild(item(t.objective, "", when(t.at) + " · " + t.steps + " steps" + (t.costUsd ? " · $" + t.costUsd.toFixed(4) : ""), tone,
          t.session.startsWith("sub-") ? [] : [["Open", "", () => openChat(t.session, t.objective)]]));
      }
    }
    page.appendChild(list.childElementCount ? list : el("div", "empty", { memory: "Nothing remembered yet. Tell IMPEX “remember that…”.", skills: "No skills yet.", lessons: "No lessons yet.", tasks: "No tasks yet." }[S.tab]));
  }

  if (view === "models") {
    let m;
    try { m = await api("/v1/models"); } catch (e) { root.textContent = ""; root.appendChild(el("div", "page empty", e.message)); return; }
    if (S.view !== view) return;
    const page = pageHead(root, "Models", "The brains IMPEX thinks with. It uses the first one that has room, moves to the next when one reaches its limit, and waits only when every one is resting, so a limit never ends a task.");
    const short = (n) => (n >= 10000 ? Math.round(n / 1000) + "K" : String(n));
    const span = (ms) => (ms < 90000 ? Math.ceil(ms / 1000) + " s" : ms < 5400000 ? Math.ceil(ms / 60000) + " min" : (ms / 3600000).toFixed(1) + " h");
    const ready = m.models.filter((x) => x.state === "ready").length;
    const dayUsed = m.models.reduce((n, x) => n + (x.day ? x.day.tokens : 0), 0);
    const dayCap = m.models.reduce((n, x) => n + ((x.limits && x.limits.tpd) || 0), 0);
    const hoursIn = Math.max(1, new Date().getHours() + new Date().getMinutes() / 60);
    const perHour = dayUsed / hoursIn;
    const left = dayCap - dayUsed;
    page.appendChild(el("p", "lead", "Today: " + short(dayUsed) + " tokens used" + (dayCap ? " of about " + short(dayCap) + " known daily allowance" : "") + (dayCap && perHour > 0 ? (left / perHour < 24 - hoursIn ? ". At this pace the known allowances run out in about " + Math.max(1, Math.round(left / perHour)) + " h." : ". At this pace they last the day.") : ".")));
    page.appendChild(el("h3", "", "In the rotation: " + ready + " of " + m.models.length + " ready"));
    const list = el("div", "list");
    m.models.forEach((x, n) => {
      const badge = x.state === "off" ? ["off", "bad"] : x.state !== "ready" ? ["resting " + span(x.readyInMs), "warn"] : x.next ? ["answers next", "acc"] : x.saving ? ["being saved", "warn"] : ["ready", "ok"];
      const L = x.limits || {};
      const lim = [L.tpm && short(L.tpm) + " tokens a minute", L.rpm && short(L.rpm) + " requests a minute", L.tpd && short(L.tpd) + " tokens a day", L.rpd && short(L.rpd) + " requests a day"].filter(Boolean).join(" · ");
      const desc = x.state === "off" ? "Off: " + (x.reason || "disabled") + "." : (lim ? "Allows " + lim + "." : "Its limits are learned from its first replies.") + (x.why ? " Now: " + x.why + "." : "");
      const used = (x.free ? "Free" : "Paid") + (x.vision ? " · sees pictures" : "") + (x.day.requests ? " · today " + x.day.requests + " requests, " + short(x.day.tokens) + " tokens" : " · not used today");
      const row = item((n + 1) + ". " + x.providerName + " · " + x.model, desc, used, badge);
      // How much of its minute and its day is used: the bar turns amber past the switching point.
      const u = x.usage || {};
      for (const [label, value] of [["minute", u.minute], ["day", u.day]]) {
        if (value === undefined) continue;
        const meter = el("div", "meter" + (value * 100 >= m.switchAt ? " hot" : ""));
        meter.title = Math.round(value * 100) + "% of its " + label + " used";
        const fill = el("i");
        fill.style.width = Math.max(2, Math.round(value * 100)) + "%";
        meter.append(fill, el("span", "", label + " " + Math.round(value * 100) + "%"));
        row.querySelector(".grow").appendChild(meter);
      }
      list.appendChild(row);
    });
    page.appendChild(m.models.length ? list : el("div", "empty", "No model is switched on."));
    const again = el("button", "btn sm", "Look for new models");
    again.type = "button";
    again.onclick = async () => {
      again.disabled = true;
      again.textContent = "Looking…";
      try { await api("/v1/models/refresh", {}); toast("Model lists refreshed"); } catch (e) { toast(e.message, 5000); }
      renderView("models");
    };
    page.appendChild(again);

    const more = m.providers.filter((p) => !p.on && p.takesKey);
    if (more.length) {
      page.appendChild(el("h3", "", "Add a free brain"));
      page.appendChild(el("p", "lead", "Each of these is free. Open its page, create a key and paste it here: IMPEX checks it, picks the best models itself and starts using them at once."));
      const grid = el("div", "grid");
      for (const p of more) {
        const tile = el("div", "tile");
        tile.append(el("div", "name", p.name), el("div", "desc", p.free.charAt(0).toUpperCase() + p.free.slice(1) + "."));
        const site = p.keyUrl.split(" ")[0];
        if (/^[\w.-]+\.[a-z]{2,}(\/\S*)?$/i.test(site)) {
          const a = el("a", "small", "Get a key: " + site);
          a.href = "https://" + site;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          tile.appendChild(a);
        }
        const field = el("div", "field");
        const input = el("input");
        input.type = "password";
        input.placeholder = "Paste the key";
        input.autocomplete = "off";
        input.setAttribute("aria-label", p.name + " key");
        const add = el("button", "btn sm go", "Add");
        add.type = "button";
        add.onclick = async () => {
          const key = input.value.trim();
          if (!key) return;
          input.value = "";
          add.disabled = true;
          add.textContent = "Checking…";
          try { const r = await api("/v1/models/key", { provider: p.id, key }); toast(p.name + " is on: " + r.models.join(", "), 6000); } catch (e) { toast(e.message, 6000); }
          renderView("models");
          refreshState();
        };
        field.append(input, add);
        tile.appendChild(field);
        grid.appendChild(tile);
      }
      page.appendChild(grid);
    }
    page.appendChild(el("h3", "", "How it keeps going"));
    page.appendChild(el("div", "report", [
      "IMPEX learns each model's real limits from the provider's own replies and remembers them, so a model that is out of allowance is skipped instead of asked.",
      "It switches by itself: when a model has used " + m.switchAt + "% of its minute or its day, the next one with more room answers, before the provider refuses. The saved rest is used when the others run out.",
      "When every model is resting, a call waits up to " + m.maxWaitMin + " minutes for the first one to free up; background goals simply go on later.",
      "New free models are picked up by themselves every few hours, and retired ones are dropped.",
      m.keyless
        ? "The no-key endpoints (OVHcloud, LLM7, Pollinations) are the last resort. They are open public services: what is sent to them leaves this PC like with any hosted model. IMPEX_KEYLESS=off in .env switches them off."
        : "The no-key endpoints are switched off (IMPEX_KEYLESS=off).",
    ].join("\n")));
  }

  if (view === "settings") {
    await refreshState();
    const i = S.info;
    const page = pageHead(root, "Settings", "How much IMPEX does on its own, and how it talks to you.");
    page.appendChild(el("h3", "", "Autonomy"));
    const grid = el("div", "grid");
    for (const level of ["ask", "auto", "full"]) {
      const tile = el("div", "tile");
      const head = el("div", "name", AUTONOMY[level][0]);
      if (i.autonomy === level) head.appendChild(el("span", "badge ok", "current"));
      tile.append(head, el("div", "desc", AUTONOMY[level][1]));
      if (i.autonomy !== level) {
        const b = el("button", "btn sm" + (level === "full" ? "" : " go"), "Use this");
        b.type = "button";
        b.onclick = async () => {
          if (level === "full" && !confirm("With full autonomy nothing asks first, including commands on this PC. Switch it on?")) return;
          try { await api("/v1/settings", { autonomy: level }); toast("Autonomy: " + AUTONOMY[level][0]); } catch (e) { toast(e.message); }
          renderView("settings");
        };
        tile.appendChild(b);
      }
      grid.appendChild(tile);
    }
    page.appendChild(grid);

    page.appendChild(el("h3", "", "Voice"));
    const setting = (name, desc, control) => {
      const s = el("div", "set");
      const g = el("div", "grow");
      g.append(el("div", "name", name), el("div", "desc", desc));
      s.append(g, control);
      return s;
    };
    const toggle = (key, value) => {
      const sw = el("button", "switch");
      sw.type = "button";
      sw.setAttribute("role", "switch");
      sw.setAttribute("aria-checked", String(Boolean(value)));
      sw.onclick = async () => {
        const next = sw.getAttribute("aria-checked") !== "true";
        sw.setAttribute("aria-checked", String(next));
        try { await api("/v1/settings", { [key]: next }); await refreshState(); } catch (e) { toast(e.message); }
      };
      return sw;
    };
    page.appendChild(setting("Read replies aloud", "IMPEX speaks every answer, not only the ones to something you said by voice.", toggle("speakReplies", i.settings.speakReplies)));
    page.appendChild(setting("Speak notifications when this window is closed", "Messages IMPEX sends on its own are read out by the PC as well as shown as a Windows notification.", toggle("speakNotifications", i.settings.speakNotifications)));
    const pick = el("select");
    const voices = (window.speechSynthesis ? speechSynthesis.getVoices() : []).filter((v) => /^en/i.test(v.lang));
    pick.appendChild(new Option("Automatic", ""));
    for (const v of voices) pick.appendChild(new Option(v.name, v.name, false, v.name === i.settings.voiceName));
    pick.onchange = async () => {
      try { await api("/v1/settings", { voiceName: pick.value || null }); await refreshState(); say("This is how I sound now."); } catch (e) { toast(e.message); }
    };
    const wake = el("input");
    wake.type = "text";
    wake.value = (i.settings.wakeWords || ["impex"]).join(", ");
    wake.style.maxWidth = "220px";
    wake.onchange = async () => {
      const words = wake.value.split(",").map((w) => w.trim().toLowerCase()).filter(Boolean);
      try { await api("/v1/settings", { wakeWords: words.length ? words : null }); await refreshState(); toast("Wake words saved"); } catch (e) { toast(e.message, 5000); }
    };
    page.appendChild(setting("Listen for my name", "Start listening when this window opens, so you only have to say a wake word (\"IMPEX, what's the weather\"). Short recordings go to the speech service while it listens.", toggle("alwaysListen", i.settings.alwaysListen === true)));
    const style = el("select");
    for (const [v, label] of [["ship", "Ship's computer (calm, female)"], ["classic", "Classic (male)"]]) style.appendChild(new Option(label, v, false, (i.settings.voiceStyle || "ship") === v));
    style.onchange = async () => {
      try { await api("/v1/settings", { voiceStyle: style.value, voiceName: null }); await refreshState(); say("Good day. All systems are running."); } catch (e) { toast(e.message); }
    };
    const pv = el("select");
    for (const [v, label] of [["alan", "Alan (British, calm)"], ["ryan", "Ryan (American, highest quality)"], ["northern", "Northern English (male)"]]) pv.appendChild(new Option(label, v, false, (i.settings.piperVoice || "alan") === v));
    pv.onchange = async () => { try { await api("/v1/settings", { piperVoice: pv.value }); await refreshState(); say("Good evening. All systems are online."); } catch (e) { toast(e.message); } };
    page.appendChild(setting("Wake words", "In hands-free mode IMPEX answers when what you say starts with one of these.", wake));
    page.appendChild(setting("Send dictation by itself", "For Wispr Flow and Windows voice typing (Win+H): what you dictate into this window goes into the message box and is sent after a short pause, so you never touch the keyboard. Typing by hand is not affected.", toggle("dictationSend", i.settings.dictationSend)));

    const theme = el("select");
    for (const [v, label] of [["", "Match Windows"], ["light", "Light"], ["dark", "Dark"]]) theme.appendChild(new Option(label, v, false, (store.get("impex.theme") || "") === v));
    theme.onchange = () => { store.set("impex.theme", theme.value || null); applyTheme(); };
    const skin = el("select");
    for (const [v, label] of [["glass", "Aurora glass (the pet's colours)"], ["hud", "Console (dark, cyan)"], ["classic", "Classic (paper)"]]) skin.appendChild(new Option(label, v, false, (store.get("impex.skin4") || "glass") === v));
    skin.onchange = () => { store.set("impex.skin4", skin.value); applyTheme(); };
    const glassSwitch = el("button", "switch");
    glassSwitch.type = "button";
    glassSwitch.setAttribute("role", "switch");
    glassSwitch.setAttribute("aria-checked", String(store.get("impex.glass") !== "0"));
    glassSwitch.onclick = () => {
      const next = glassSwitch.getAttribute("aria-checked") !== "true";
      glassSwitch.setAttribute("aria-checked", String(next));
      store.set("impex.glass", next ? null : "0");
      glass();
    };

    page.appendChild(el("h3", "", "Status"));
    page.appendChild(el("div", "report", i.report));
    const restart = el("button", "btn sm", "Restart IMPEX");
    restart.type = "button";
    restart.onclick = async () => {
      if (!confirm("Restart IMPEX now? Work in progress is interrupted for a few seconds; this window reconnects by itself.")) return;
      try { const r = await api("/v1/restart", {}); toast(r.message, 8000); } catch (e) { toast(e.message, 6000); }
    };
    page.appendChild(setting("Restart", "Start IMPEX again, for example after changing .env. It is also how IMPEX starts running a change it made to its own code.", restart));
    const pushBtn = el("button", "btn sm", typeof Notification !== "undefined" && Notification.permission === "granted" ? "Send a test" : "Turn on");
    pushBtn.type = "button";
    pushBtn.onclick = async () => {
      try { await enablePush(true); pushBtn.textContent = "Send a test"; toast("Notifications are on for this device.", 5000); } catch (e) { toast(e.message, 9000); }
    };
    page.appendChild(setting("Notifications", "IMPEX tells you on this device when it finishes something, needs your OK, or has news, even with the window closed. On iPhone, add IMPEX to your Home Screen first.", pushBtn));
    // "Hey Siri, IMPEX" (ADR-0065): the Shortcut needs this device's key; it is copied, never put in a link.
    const siriBtn = el("button", "btn sm", "Copy Siri key");
    siriBtn.type = "button";
    siriBtn.onclick = async () => {
      try { await navigator.clipboard.writeText("Bearer " + token); toast("Copied. Paste it as the Authorization header in the IMPEX shortcut.", 7000); } catch { prompt("Copy this into the shortcut's Authorization header:", "Bearer " + token); }
    };
    const siriHelp = el("button", "btn sm", "How to set up");
    siriHelp.type = "button";
    siriHelp.onclick = () => window.open("/siri", "_blank");
    const siriBox = el("div");
    siriBox.append(siriBtn, " ", siriHelp);
    page.appendChild(setting("Hey Siri, IMPEX", "Talk to IMPEX with the app closed or the phone locked: a Siri Shortcut sends what you say and speaks the answer. Long jobs arrive as a notification.", siriBox));
    const consoleBtn = el("button", "btn sm", "Open console");
    consoleBtn.type = "button";
    consoleBtn.onclick = () => window.open("/console", "impex-console", "width=1000,height=700");
    page.appendChild(setting("Console", "IMPEX's live log: every model it tries, every tool it runs, and every error, as it happens.", consoleBtn));
  }
}

function applyTheme() {
  const t = store.get("impex.theme");
  if (t) document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
  // The look: "hud" (the dark console, default) or "classic" (paper).
  // Aurora glass (2026-11-26) is the look; a new key so every device starts on it.
  const skin = store.get("impex.skin4") || "glass";
  if (skin === "classic") delete document.documentElement.dataset.skin;
  else document.documentElement.dataset.skin = skin;
  if (skin === "glass") document.documentElement.dataset.look = "aurora";
  else delete document.documentElement.dataset.look;
  glass();
}

// Glass: the window's surfaces are translucent over the desktop wallpaper, which is drawn where the real
// one is behind the window (a browser window cannot be truly see-through, so the wallpaper is fetched).
let wall; // undefined = not asked yet, null = none, else an object URL
function place() {
  const css = document.documentElement.style;
  const frame = Math.max(0, (window.outerWidth - window.innerWidth) / 2);
  // Where the browser does not say how big the screen is, the picture simply fills the window.
  const known = screen.width > 0 && screen.height > 0;
  css.setProperty("--sx", String(known ? Math.round((window.screenX || 0) - (screen.availLeft || 0) + frame) : 0));
  css.setProperty("--sy", String(known ? Math.round((window.screenY || 0) - (screen.availTop || 0) + Math.max(0, window.outerHeight - window.innerHeight - frame)) : 0));
  css.setProperty("--sw", String(known ? screen.width : window.innerWidth));
  css.setProperty("--sh", String(known ? screen.height : window.innerHeight));
}
async function glass() {
  const on = store.get("impex.glass") !== "0";
  document.documentElement.classList.toggle("no-glass", !on);
  if (!on || !token) return;
  place();
  if (wall !== undefined) return;
  wall = null;
  setInterval(place, 500); // follow the window as it is moved
  try {
    const res = await fetch("/v1/wallpaper", { headers: { authorization: "Bearer " + token } });
    if (!res.ok) return;
    wall = URL.createObjectURL(await res.blob());
    document.documentElement.style.setProperty("--wall", 'url("' + wall + '")');
    // Readable on any wallpaper: measure how bright it is and switch the text to light on a dark one.
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement("canvas");
        c.width = c.height = 24;
        const g = c.getContext("2d");
        g.drawImage(img, 0, 0, 24, 24);
        const d = g.getImageData(0, 0, 24, 24).data;
        let sum = 0;
        for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        document.documentElement.dataset.wall = sum / (d.length / 4) / 255 < 0.5 ? "dark" : "light";
      } catch { /* keep the default */ }
    };
    img.src = wall;
  } catch { /* no wallpaper: the soft gradient stays */ }
}

// ---------------------------------------------------------------- voice: speaking
const V = { stream: null, ctx: null, analyser: null, rec: null, hands: false, speaking: false, cancel: 0, audio: null, awakeUntil: 0 };

function sentences(text, max) {
  const out = [];
  let cur = "";
  for (const part of text.split(/(?<=[.!?…])\s+/)) {
    if ((cur + " " + part).trim().length <= max) cur = (cur + " " + part).trim();
    else {
      if (cur) out.push(cur);
      cur = part;
      while (cur.length > max) {
        const cut = cur.lastIndexOf(" ", max);
        out.push(cur.slice(0, cut > 40 ? cut : max));
        cur = cur.slice(cut > 40 ? cut + 1 : max);
      }
    }
  }
  if (cur) out.push(cur);
  return out;
}

function pickVoice() {
  const all = window.speechSynthesis ? speechSynthesis.getVoices() : [];
  const wanted = S.info && S.info.settings.voiceName;
  // The ship's-computer voice: the best calm female voice this browser has. Edge's "Natural" voices are the
  // high-quality free ones; Chrome has Google UK English Female.
  if (!wanted && (!S.info || S.info.settings.voiceStyle !== "classic")) {
    const ship = all.find((v) => /(Sonia|Libby|Maisie).*(Natural|Online)/i.test(v.name))
      || all.find((v) => /(Ava|Emma|Aria|Jenny|Michelle).*(Natural|Online)/i.test(v.name))
      || all.find((v) => /Google UK English Female/i.test(v.name))
      || all.find((v) => /en-GB/i.test(v.lang) && /female|hazel|susan|libby|sonia/i.test(v.name))
      || all.find((v) => /^en/i.test(v.lang) && /female|zira|samantha|hazel|susan/i.test(v.name));
    if (ship) return ship;
  }
  return all.find((v) => v.name === wanted)
    || all.find((v) => /Google UK English Male/i.test(v.name))
    || all.find((v) => /(Ryan|George|Thomas).*(Natural|Online)/i.test(v.name))
    || all.find((v) => /en-GB/i.test(v.lang) && /male|ryan|george|daniel/i.test(v.name))
    || all.find((v) => /(Guy|Andrew|Davis|Brian).*(Natural|Online)/i.test(v.name))
    || all.find((v) => /en-GB/i.test(v.lang))
    || all.find((v) => /^en/i.test(v.lang));
}

function stopSpeaking() {
  V.cancel++;
  if (window.speechSynthesis) speechSynthesis.cancel();
  if (V.audio) { V.audio.pause(); V.audio = null; }
  V.speaking = false;
  orbState();
}

function sayBrowser(plain, ticket, resume) {
  return new Promise((resolve) => {
    if (!window.speechSynthesis) return resolve();
    const job = resume && !resume.audio ? resume : { plain, parts: sentences(plain, 220), at: 0 };
    V.saying = job;
    const parts = job.parts;
    let n = job.at;
    const next = () => {
      if (ticket !== V.cancel || n >= parts.length) return resolve();
      job.at = n;
      const u = new SpeechSynthesisUtterance(parts[n++]);
      const v = pickVoice();
      if (v) u.voice = v;
      const ship = !S.info || S.info.settings.voiceStyle !== "classic";
      u.rate = ship ? 0.96 : 1.04; // measured and unhurried
      u.pitch = ship ? 0.92 : 1;
      u.onend = next;
      u.onerror = next;
      speechSynthesis.speak(u);
    };
    next();
  });
}

function audioOut() {
  if (!V.out) { const C = window.AudioContext || window.webkitAudioContext; V.out = new C(); }
  return V.out;
}
/** A meter on IMPEX's own voice: barge-in compares what the microphone hears with what IMPEX is saying. */
function outMeter() {
  if (!V.outMeter) { V.outMeter = audioOut().createAnalyser(); V.outMeter.fftSize = 1024; }
  return V.outMeter;
}
function outLevel() {
  if (!V.outMeter || !V.audio) return 0;
  const buf = new Float32Array(V.outMeter.fftSize);
  V.outMeter.getFloatTimeDomainData(buf);
  let sum = 0;
  for (const x of buf) sum += x * x;
  return Math.sqrt(sum / buf.length);
}
/** On the first tap: wake the audio engine and the browser's voice, so later replies may play without a tap. */
function unlockAudio() {
  try {
    const ctx = audioOut();
    if (ctx.state === "suspended") ctx.resume();
    const b = ctx.createBuffer(1, 1, 22050);
    const s = ctx.createBufferSource();
    s.buffer = b; s.connect(ctx.destination); s.start(0);
    if (window.speechSynthesis && !V.ttsUnlocked) { const u = new SpeechSynthesisUtterance(" "); u.volume = 0; speechSynthesis.speak(u); V.ttsUnlocked = true; }
  } catch { /* no audio */ }
}
for (const ev of ["pointerdown", "touchend", "keydown"]) addEventListener(ev, unlockAudio, { passive: true });
async function playAudio(blob, ticket) {
  const ctx = audioOut();
  if (ctx.state === "suspended") await ctx.resume().catch(() => {});
  const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
  if (ticket !== V.cancel) return;
  await new Promise((resolve) => {
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.connect(outMeter());
    src.onended = resolve;
    V.audio = { pause: () => { try { src.stop(); } catch { /* ended */ } resolve(); } };
    src.start(0);
  });
}

async function sayServer(plain, ticket, resume) {
  // Every sentence is asked for at once, so the next one is ready the moment the current one ends (no gaps).
  let job = resume;
  if (!job) {
    const parts = sentences(plain, (S.info && S.info.voice.chunk) || 200);
    const audio = parts.map((part) => fetch("/v1/voice/speak", { method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: JSON.stringify({ text: part }) })
      .then((res) => { if (!res.ok) throw new Error("speech unavailable"); return res.blob(); }));
    audio.forEach((p) => p.catch(() => {})); // a later failure is handled when its turn comes
    job = { plain, parts, audio, at: 0 };
  }
  V.saying = job; // where IMPEX is, so a false-alarm interruption can carry on from the same sentence
  for (let i = job.at; i < job.audio.length; i++) {
    if (ticket !== V.cancel) return;
    job.at = i;
    const blob = await job.audio[i];
    V.spoke = true;
    await playAudio(blob, ticket);
  }
}

/** Read text aloud: the studio voice when the server has one, else the browser's. `resume` carries on an interrupted reply. */
async function say(text, resume) {
  const plain = resume ? resume.plain : clip(speakable(text), 1200);
  if (!plain) return;
  stopSpeaking();
  const ticket = V.cancel;
  V.speaking = true;
  orbState("Speaking", plain);
  V.spoke = false;
  try {
    if (resume ? resume.audio : S.info && S.info.voice.speech) await sayServer(plain, ticket, resume);
    else await sayBrowser(plain, ticket, resume);
  } catch {
    // Only when IMPEX's voice never got going does the browser's voice stand in; never both.
    if (!V.spoke) await sayBrowser(plain, ticket);
  }
  if (ticket === V.cancel) {
    V.speaking = false;
    V.awakeUntil = Date.now() + 30000; // a reply invites an answer: no wake word needed for a moment
    orbState();
  }
}

// ---------------------------------------------------------------- voice: listening
async function microphone() {
  if (V.stream && V.stream.getAudioTracks().every((t) => t.readyState === "ended")) { dropTap(); V.stream = null; if (V.src) V.src.disconnect(); V.src = V.analyser = null; }
  if (!V.stream) {
    const ask = navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    V.ctx = audioOut(); // created and resumed inside the tap that started this, before any await
    if (V.ctx.state === "suspended") V.ctx.resume().catch(() => {});
    V.stream = await ask;
    V.analyser = V.ctx.createAnalyser();
    V.analyser.fftSize = 1024;
    V.src = V.ctx.createMediaStreamSource(V.stream);
    V.src.connect(V.analyser);
  }
  if (V.ctx.state === "suspended") await V.ctx.resume().catch(() => {});
  return V.stream;
}
function releaseMicrophone() {
  if (V.stream) V.stream.getTracks().forEach((t) => t.stop());
  dropTap();
  if (V.src) V.src.disconnect(); // the audio engine itself stays: it is IMPEX's voice too
  V.stream = V.src = V.analyser = null;
}
function level() {
  if (!V.analyser) return 0;
  const buf = new Float32Array(V.analyser.fftSize);
  V.analyser.getFloatTimeDomainData(buf);
  let sum = 0;
  for (const x of buf) sum += x * x;
  return Math.sqrt(sum / buf.length);
}
function startRecording() {
  const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"].find((m) => MediaRecorder.isTypeSupported(m));
  const rec = new MediaRecorder(V.stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 96000 });
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  rec.start();
  V.rec = rec;
  return () => new Promise((resolve) => {
    rec.onstop = () => resolve(new Blob(chunks, { type: rec.mimeType || "audio/webm" }));
    try { rec.stop(); } catch { resolve(new Blob()); }
    V.rec = null;
  });
}
async function transcribe(blob) {
  if (blob.size < 1200) return "";
  const res = await fetch("/v1/voice/transcribe", { method: "POST", headers: { authorization: "Bearer " + token, "content-type": blob.type || "audio/webm" }, body: blob });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Could not transcribe");
  return (data.text || "").trim();
}
const serverEars = () => Boolean(S.info && S.info.voice.transcribe);

/** One utterance through the browser's own recognizer (when the server has no speech-to-text). */
function browserListen() {
  return new Promise((resolve, reject) => {
    const R = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!R) return reject(new Error("This browser cannot listen. Add GROQ_API_KEY for speech-to-text."));
    const r = new R();
    r.lang = navigator.language || "en-US";
    r.interimResults = false;
    let text = "";
    r.onresult = (e) => { text = e.results[0][0].transcript; };
    r.onerror = (e) => (e.error === "no-speech" || e.error === "aborted" ? resolve("") : reject(new Error("Microphone: " + e.error)));
    r.onend = () => resolve(text.trim());
    V.rec = { stop: () => r.stop() };
    r.start();
  });
}

// ---------------------------------------------------------------- barge-in (2026-11-18)
// While IMPEX talks, the microphone keeps listening. When Michael's voice rises clearly above what is left of
// IMPEX's own voice after echo cancellation, for a quarter of a second, IMPEX stops mid-sentence and hears him
// out, keeping the moment he started. Nothing caught, or only IMPEX's own words: it carries on from that sentence.
// "Stop", "wait a sec", "IMPEX, stop", "stop stop", "never mind": never a request like "stop the music".
const HUSH = /^\W*(?:(?:hey |ok(?:ay)? )?impex\W*)?(?:(?:stop|stop talking|wait|wait a (?:sec(?:ond)?|minute|moment)|hold on|hang on|hold on a (?:sec(?:ond)?|minute|moment)|hang on a (?:sec(?:ond)?|minute|moment)|one (?:sec(?:ond)?|moment|minute)|pause|shh+|shush|quiet|be quiet|shut up|enough|ok(?:ay)?\W*stop|cancel|never ?mind|forget it|scratch that)\W*){1,3}(?:please|impex|now)?\W*$/i;
const CANCEL = /\b(cancel|never ?mind|forget it|scratch that)\b/i;
/** "Never mind": drop what IMPEX was about to do for the conversation, as well as what it was saying. */
function dropVoiceWork() {
  V.queue.length = 0;
  if (S.busy && S.abort) { S.abort.abort(); if (S.session) api("/v1/stop", { session: S.session }).catch(() => {}); }
}
/** The microphone's raw sound, kept for the last second, so an interruption includes its own first syllable. */
function pcmTap() {
  if (V.tap) return V.tap;
  if (!V.ctx || !V.src || !V.ctx.createScriptProcessor) return undefined;
  const proc = V.ctx.createScriptProcessor(2048, 1, 1);
  const tap = { rate: V.ctx.sampleRate, ring: [], ringLen: 0, capture: null, proc };
  proc.onaudioprocess = (e) => {
    e.outputBuffer.getChannelData(0).fill(0); // silent: it only listens
    const d = new Float32Array(e.inputBuffer.getChannelData(0)); // a copy: the browser reuses its buffer
    if (tap.capture) { if (tap.capture.length < 800) tap.capture.push(d); return; }
    tap.ring.push(d);
    tap.ringLen += d.length;
    while (tap.ringLen > tap.rate && tap.ring.length > 1) tap.ringLen -= tap.ring.shift().length;
  };
  V.src.connect(proc);
  proc.connect(V.ctx.destination); // it only runs when connected; it writes silence
  V.tap = tap;
  return tap;
}
function dropTap() {
  if (!V.tap) return;
  try { V.tap.proc.disconnect(); } catch { /* already gone */ }
  V.tap = null;
}
/** Raw sound -> 16 kHz mono 16-bit WAV: small, and every speech-to-text service reads it. */
function wavFrom(chunks, rate) {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const all = new Float32Array(total);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.length; }
  const step = rate / 16000;
  const n = Math.floor(total / step);
  const v = new DataView(new ArrayBuffer(44 + n * 2));
  const text = (p, t) => { for (let i = 0; i < t.length; i++) v.setUint8(p + i, t.charCodeAt(i)); };
  text(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); text(8, "WAVE"); text(12, "fmt "); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 16000, true); v.setUint32(28, 32000, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); text(36, "data"); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    // the average of the samples each output sample stands for (a simple guard against aliasing)
    const a = Math.floor(i * step);
    const b = Math.max(a + 1, Math.floor((i + 1) * step));
    let s = 0;
    for (let j = a; j < b; j++) s += all[j];
    const x = Math.max(-1, Math.min(1, s / (b - a)));
    v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true);
  }
  return new Blob([v.buffer], { type: "audio/wav" });
}
/** True when what was "heard" is IMPEX's own reply coming back through the speaker. */
function echoOf(heard, job) {
  if (!job || !job.plain) return false;
  const words = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, " ").split(/\s+/).filter((w) => w.length > 2);
  const said = new Set(words(job.plain));
  const got = words(heard);
  return got.length >= 3 && got.filter((w) => said.has(w)).length / got.length >= 0.8;
}
/** While IMPEX talks: Michael's words when he talks over it (IMPEX has stopped by then), otherwise null. */
async function bargeIn() {
  const tap = V.stream && V.analyser ? pcmTap() : undefined;
  if (!tap) { await sleep(200); return null; }
  const awake = () => V.wake || V.hands;
  let job;
  let outs = [];
  let leaks = [];
  let score = 0;
  while (V.speaking && awake()) {
    await sleep(40);
    if (V.saying !== job) { job = V.saying; outs = []; leaks = []; score = 0; } // another reply began: learn it afresh
    const alarms = (job && job.falseAlarms) || 0;
    if (alarms >= 2) continue; // its own voice set this off twice: this reply plays to the end
    const l = level();
    outs.push(outLevel());
    if (outs.length > 8) outs.shift();
    const out = Math.max(...outs); // the echo comes back a little after the sound goes out
    // How much of IMPEX's voice still reaches the microphone after echo cancellation: the median of the last three
    // seconds, so a moment of Michael talking does not move it. Until it is known, assume a lot.
    if (out > 0.02) { leaks.push(l / out); if (leaks.length > 75) leaks.shift(); }
    const leak = leaks.length >= 10 ? [...leaks].sort((x, y) => x - y)[leaks.length >> 1] : 0.5;
    const metered = Boolean(job && job.audio); // the studio voice runs through IMPEX's meter; the browser's cannot
    const bar = Math.max(metered ? 0.03 : 0.08, (V.floor || 0.008) * 4, out > 0.02 ? leak * out * 2.5 : 0) * (1 + alarms);
    score = l > bar ? score + 1 : Math.max(0, score - 1);
    if (score >= 6) break; // a quarter to half a second of him talking
  }
  if (score < 6 || !V.speaking || !awake()) return null;
  tap.capture = tap.ring.slice(-Math.ceil((0.5 * tap.rate) / 2048)); // from just before he started
  stopSpeaking();
  orbState("Listening", "");
  let quiet = 0;
  let floor = V.floor || 0.008;
  const started = Date.now();
  while (Date.now() - started < 30000 && awake()) {
    await sleep(50);
    const l = level();
    if (l > Math.max(0.011, floor * 2.4)) quiet = 0;
    else { quiet += 50; floor = floor * 0.96 + l * 0.04; }
    if (quiet > 950) break; // he finished
  }
  const chunks = tap.capture || [];
  tap.capture = null;
  tap.ring = [];
  tap.ringLen = 0;
  let heard = "";
  try { heard = await transcribe(wavFrom(chunks, tap.rate)); } catch { /* counts as nothing heard */ }
  if (heard && HUSH.test(heard)) return heard;
  // Nothing he said, or only IMPEX's own words coming back: a false alarm, so IMPEX carries on from that sentence.
  if (!heard || echoOf(heard, job)) {
    if (job) job.falseAlarms = (job.falseAlarms || 0) + 1; // each one makes the next harder to set off
    if (job && awake() && !V.speaking) say(null, job);
    return null;
  }
  return heard;
}

/** Record until Michael stops talking (or `stop` is called); returns the words. */
async function listenOnce(o = {}) {
  if (!serverEars()) return browserListen();
  await microphone();
  const finish = startRecording();
  const started = Date.now();
  let spoke = 0;
  let quiet = 0;
  // The room's own noise is measured as it goes; speech is what rises clearly above it. Quiet voices count too.
  let floor = V.floor || 0.008;
  while (V.rec) {
    await sleep(50);
    const l = level();
    const loud = l > Math.max(0.011, floor * 2.4);
    if (loud) { spoke += 50; quiet = 0; } else { quiet += 50; floor = floor * 0.96 + l * 0.04; }
    V.floor = floor;
    if (o.onLevel) o.onLevel(l);
    if (spoke > 200 && quiet > (o.pause || 1300)) break; // he finished a sentence
    if (!spoke && Date.now() - started > (o.patience || 8000)) break; // nobody spoke
    if (Date.now() - started > 45000) break;
  }
  const blob = await finish();
  return spoke > 200 ? transcribe(blob) : "";
}

const mic = $("mic");
mic.addEventListener("click", async () => {
  if (V.rec) { V.rec.stop(); V.rec = null; return; } // second click: done talking
  if (S.busy) return;
  stopSpeaking();
  try {
    mic.classList.add("is-rec");
    $("hint").textContent = "Listening… click the microphone when you are done";
    const text = await listenOnce();
    $("hint").textContent = "";
    mic.classList.remove("is-rec");
    // the microphone stays open for the next time (asked once)
    if (text) sendMessage(text, { spoken: true });
    else toast("I did not catch anything");
  } catch (e) {
    mic.classList.remove("is-rec");
    $("hint").textContent = "";
    releaseMicrophone();
    toast(e.name === "NotAllowedError" ? "Allow the microphone for this window to talk to IMPEX" : e.message, 5000);
  }
});

function orbState(label, text) {
  const listening = (V.hands || V.wake) && !S.busy && !V.speaking;
  for (const orb of document.querySelectorAll(".orb")) {
    orb.classList.toggle("is-speaking", V.speaking);
    orb.classList.toggle("is-busy", S.busy && !V.speaking);
    orb.classList.toggle("is-listening", listening);
  }
  if (!$("voice-orb")) return;
  if (label) $("voice-state").textContent = label;
  if (text !== undefined) $("voice-text").textContent = clip(text, 260);
}

function wakeWords() {
  const custom = S.info && S.info.settings.wakeWords;
  // Whisper spells the name its own way now and then.
  // How Whisper writes IMPEX; never real words like "impacts".
  const heardAs = ["impex", "ampex", "empex", "impax", "impecs", "impeks", "impexx", "imex", "im pex", "imp ex", "in pex", "em pex"];
  return [...new Set([...(custom && custom.length ? custom : []), ...heardAs])];
}
/** The request after the wake word, or undefined when he was not talking to IMPEX. */
function afterWake(text) {
  const t = text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  for (const w of wakeWords()) {
    const at = t.indexOf(w);
    // The name opens what he said ("IMPEX, ..." or "hey IMPEX ..."), not somewhere in the middle of a sentence.
    if (at >= 0 && at <= 10 && (at === 0 || /^((hey|hi|ok|okay|yo|so|um|uh|hello|alright)( |$))+$/.test(t.slice(0, at)))) {
      const rest = t.slice(at + w.length).trim();
      if (!rest) return "";
      // The request in his own words (case, punctuation) after the name; the plain form when it cannot be found.
      const letters = w.replace(/\s+/g, "").split("").join("[^\\p{L}]*");
      const m = new RegExp(letters, "iu").exec(text);
      return m ? text.slice(m.index + m[0].length).replace(/^[\s,.!?:;-]+/, "") || rest : rest;
    }
  }
  return undefined;
}

async function handsFree() {
  if (V.hands) return stopHandsFree();
  try {
    if (serverEars()) await microphone();
  } catch (e) {
    return toast(e.name === "NotAllowedError" ? "Allow the microphone for this window to talk to IMPEX" : e.message, 5000);
  }
  V.hands = true;
  $("voice").hidden = false;
  $("handsfree").classList.add("is-on");
  $("voice-tip").textContent = "Say “" + (wakeWords()[0][0].toUpperCase() + wakeWords()[0].slice(1)) + "” and what you need. “Stop listening” ends it. Esc closes.";
  V.awakeUntil = Date.now() + 12000;
  orbState("Listening", "");
  while (V.hands) {
    let heard = "";
    if (V.speaking) {
      orbState("Speaking");
      heard = (await bargeIn()) || ""; // talking over IMPEX stops it; no name needed
      if (!heard) continue;
      V.awakeUntil = Date.now() + 30000;
    } else if (S.busy) { orbState("Working"); await sleep(250); continue; }
    else {
      orbState(Date.now() < V.awakeUntil ? "Listening" : "Waiting for “" + wakeWords()[0] + "”");
      try {
        heard = await listenOnce({ pause: 1000, patience: 6000 });
      } catch (e) {
        toast(e.message, 5000);
        break;
      }
    }
    if (!V.hands) break;
    if (!heard) continue;
    if (/^\W*(stop listening|goodbye|that is all|that's all|go to sleep)\W*$/i.test(heard)) break;
    if (HUSH.test(heard)) { if (CANCEL.test(heard)) dropVoiceWork(); beep(); V.awakeUntil = Date.now() + 30000; continue; }
    const awake = Date.now() < V.awakeUntil;
    const rest = afterWake(heard);
    if (rest === undefined && !awake) continue; // he was talking to someone else
    const request = rest === undefined ? heard : rest;
    if (!request) { V.awakeUntil = Date.now() + 12000; await say("Yes?"); continue; }
    orbState("Working", request);
    await sendMessage(request, { spoken: true });
    V.awakeUntil = Date.now() + 30000;
  }
  stopHandsFree();
}
function stopHandsFree() {
  V.hands = false;
  if (V.rec) { try { V.rec.stop(); } catch { /* already stopped */ } V.rec = null; }
  stopSpeaking();
  $("voice").hidden = true;
  $("handsfree").classList.remove("is-on");
}
$("handsfree").addEventListener("click", handsFree);
function hideVoice() { $("voice").hidden = true; V.mini = true; }
$("voice-close").addEventListener("click", (e) => { e.stopPropagation(); hideVoice(); });
$("voice").addEventListener("click", (e) => {
  if (e.target.closest("#voice-orb") && V.speaking) { stopSpeaking(); orbState("Listening", ""); return; } // tap the orb: quiet, and listening
  if (!e.target.closest("button, a, input")) hideVoice();
});

// ---------------------------------------------------------------- start
applyTheme();
greet();
if (store.get("impex.side") === "0" || matchMedia("(max-width: 760px)").matches) $("app").classList.add("is-collapsed");
if (window.speechSynthesis) speechSynthesis.onvoiceschanged = () => { if (S.view === "settings") renderView("settings"); };

if (!token) {
  showHello(false);
  addAssistant({ working: false }).fail("Not signed in. Open IMPEX from its desktop icon (or run: npm run app).");
  $("status-text").textContent = "Not signed in";
  $("status-dot").className = "dot bad";
} else {
  refreshState();
  setInterval(refreshState, 20000);
  // "Just say IMPEX": start listening for the wake word by itself. A browser needs one click or key press in the
  // window before it may use the microphone, so it starts at once when allowed and otherwise on the first one.
  // Offline wake word: the server listens; the window only asks whether it heard the name.
  let wakeSeen = -1;
  // "IMPEX" once opens a conversation: after that Michael just talks. Every time his words are caught, the chime
  // plays. It ends when he says goodbye (or "that's all", "stop listening") or after a minute with nothing said.
  const BYE = /^\W*(stop listening|goodbye|good bye|bye( impex)?|that is all|that's all|that will be all|thanks,? that's all|go to sleep|we're done|i'm done)\W*$/i;
  // One window per device answers its name: two open IMPEX windows used to both answer, in two voices.
  const onWake = (first) => (navigator.locks ? navigator.locks.request("impex-voice", { ifAvailable: true }, (lock) => (lock ? onWakeHere(first) : undefined)) : onWakeHere(first));
  const onWakeHere = async (first) => {
    if (V.hands || V.wake) return;
    beep();
    $("voice").hidden = false;
    V.mini = false;
    $("voice-tip").textContent = "Talk over me any time and I stop and listen (or tap the orb). Tap elsewhere to hide this. Say goodbye to end.";
    V.wake = true;
    let lastHeard = Date.now();
    // "IMPEX, remind me ..." in one breath: the request after the name is the first thing to do.
    if (first && first.trim()) { V.talked = (V.talked || 0) + 1; V.lastTalk = Date.now(); queueVoice(first); }
    try {
      // Open while IMPEX works or talks, then a minute after his last words or half a minute after IMPEX's.
      while (V.wake && (S.busy || V.speaking || Date.now() - lastHeard < 60000 || Date.now() < (V.awakeUntil || 0))) {
        let heard;
        if (V.speaking) {
          orbState("Speaking");
          heard = await bargeIn(); // he talks over IMPEX: it stops mid-sentence and listens
          if (!heard) continue;
        } else {
          orbState("Listening", "");
          heard = await listenOnce({ pause: 950, patience: 12000 });
          if (V.speaking) continue; // caught the tail of IMPEX's own reply
        }
        if (!V.wake) break;
        if (!heard || !heard.trim()) continue;
        lastHeard = Date.now();
        if (HUSH.test(heard)) { if (CANCEL.test(heard)) dropVoiceWork(); beep(); continue; } // quiet now, still listening
        if (BYE.test(heard)) { await say("Okay. Talk soon."); break; }
        const request = afterWake(heard) ?? heard;
        if (!request.trim()) { beep(); continue; } // just the name again: still here
        beep(); // got it
        orbState("Working", request);
        V.talked = (V.talked || 0) + 1;
        V.lastTalk = Date.now();
        queueVoice(request);
      }
    } catch (e) { toast(e.message, 4000); }
    V.wake = false;
    $("voice").hidden = true;
    orbState();
    if (V.talked) setTimeout(() => { if (!V.wake) voiceSummary(); }, 4000);
  };
  // The close button ends the conversation too.
  // (the X only hides the voice screen now: the conversation and IMPEX's voice go on)
  setInterval(async () => {
    if (!S.info || S.info.settings.alwaysListen !== true) return;
    try {
      const w = await api("/v1/wake");
      if (wakeSeen >= 0 && w.count > wakeSeen) onWake();
      wakeSeen = w.count;
      S.wakeOffline = w.offline;
    } catch { /* not running */ }
  }, 900);
  if (/[#&]wake=1/.test(location.hash)) setTimeout(onWake, 1200);
  // The phone (and any device where the PC's offline listener is not running): while IMPEX is open on screen, the
  // app itself listens for its name. A phone allows the microphone only after a tap, so it starts on the first one.
  // Only sound that rises above the room is sent to be written down, so silence costs nothing.
  let earOn = false;
  const ear = async () => {
    if (earOn) return;
    earOn = true;
    try {
      while (true) {
        const idle = !S.info || S.info.settings.alwaysListen !== true || S.wakeOffline || document.hidden || V.wake || V.hands || V.speaking || S.busy;
        if (idle) {
          // the microphone stays granted while IMPEX is open, so the phone does not ask again
          await sleep(700);
          continue;
        }
        let heard = "";
        try { heard = await listenOnce({ pause: 800, patience: 15000 }); } catch (e) {
          if (e && e.name === "NotAllowedError") { toast("Allow the microphone so IMPEX can hear its name", 6000); break; }
          await sleep(2000);
          continue;
        }
        if (!heard || V.wake || V.speaking) continue;
        const rest = afterWake(heard);
        if (rest !== undefined) onWake(rest);
      }
    } finally { earOn = false; }
  };
  const startEar = () => {
    if (S.wakeOffline) return;
    if (!V.stream && serverEars()) microphone().catch((e) => { if (e && e.name === "NotAllowedError") toast("Allow the microphone so IMPEX can hear its name", 6000); });
    ear();
  };
  // An iPhone forgets a web app's microphone permission every time the app is opened (an iOS rule no page can
  // change), so there IMPEX never touches the microphone on its own: only the voice button starts listening,
  // and the question appears only when Michael wants to talk.
  const iPhone = /iPhone|iPad|iPod/.test(navigator.userAgent);
  for (const ev of ["pointerdown", "keydown", "touchend"]) addEventListener(ev, startEar, { passive: true });
  if (iPhone && !store.get("impex.earTip")) { store.set("impex.earTip", "1"); toast("Tap once, then just say IMPEX", 5000); }
  if (!iPhone) setTimeout(() => { if (!S.wakeOffline && navigator.userActivation && navigator.userActivation.hasBeenActive) ear(); }, 2500);
  const autoListen = async () => {
    return; // only the offline wake word opens listening now (say IMPEX); the browser never records by itself
    if (S.wakeOffline) return; // the server listens offline; no recording here
    if (!S.info || S.info.settings.alwaysListen !== true || !$("voice").hidden || $("handsfree").hidden) return;
    try {
      const p = navigator.permissions ? await navigator.permissions.query({ name: "microphone" }) : null;
      if (p && p.state === "denied") return;
    } catch { /* not supported: just try */ }
    handsFree();
  };
  setTimeout(autoListen, 1500);
  document.addEventListener("pointerdown", () => { if ($("voice").hidden) autoListen(); }, { once: true });
  loadChats();
  pollApprovals();
  pollInbox();
  showProposals();
  if (S.session) {
    api("/v1/sessions/" + encodeURIComponent(S.session)).then(async (data) => {
      if (S.busy || msgs.childElementCount) return;
      showHello(data.messages.length === 0);
      for (const m of data.messages.slice(-40)) {
        if (m.role === "user") addUser(m.text, undefined, m.at || null);
        else await addAssistant({ working: false }).finish({ text: m.text }, { instant: true });
      }
      toBottom(true);
    }).catch(() => { S.session = null; store.set("impex.session", null); });
  }
  box.focus();
}

// Phone: tapping the conversation or opening a chat closes the drawer.
document.querySelector(".main").addEventListener("click", (e) => {
  if (matchMedia("(max-width: 760px)").matches && !$("app").classList.contains("is-collapsed") && !e.target.closest("#expand")) $("app").classList.add("is-collapsed");
});
$("chats").addEventListener("click", () => { if (matchMedia("(max-width: 760px)").matches) $("app").classList.add("is-collapsed"); });


// ---------------------------------------------------------------- one dashboard (2026-11-16)
// The chat is the dashboard. Goals, automations, connections, models, memory and preferences are sections of
// Settings, switched with the tabs at the top; the sidebar holds only new chat, recent chats and Settings.
const SECTIONS = [["settings", "General"], ["models", "Models"], ["connections", "Connectors"], ["automations", "Automations"], ["goals", "Goals"], ["knowledge", "Memory & skills"]];
const renderSection = renderView;
renderView = async function (view) {
  await renderSection(view);
  const page = $("view-" + view).querySelector(".page");
  if (!page || page.querySelector(".settings-head")) return;
  const bar = el("div", "tabs");
  bar.setAttribute("role", "tablist");
  for (const [v, label] of SECTIONS) {
    const t = el("button", "tab" + (v === view ? " is-on" : ""), label);
    t.type = "button";
    t.setAttribute("role", "tab");
    t.setAttribute("aria-selected", String(v === view));
    t.onclick = () => show(v);
    bar.appendChild(t);
  }
  const back = el("button", "btn sm back", view === "settings" ? "← Chat" : "← Settings");
  back.type = "button";
  back.onclick = () => show(view === "settings" ? "chat" : "settings");
  const head = el("div", "settings-head");
  head.append(back, bar);
  page.prepend(head);
};
document.querySelectorAll(".nav-item").forEach((n) => { if (n.dataset.view === "settings") n.lastChild && n.dataset && (n.title = "Settings: models, connections, automations, goals, memory"); });

// Recent chats open and close under their label; the choice is remembered.
(() => {
  const side = $("side");
  const label = side.querySelector(".side-label");
  if (!label) return;
  if (store.get("impex.recent") === "1") side.classList.add("recent-open");
  label.setAttribute("role", "button");
  label.tabIndex = 0;
  const toggle = () => { side.classList.toggle("recent-open"); store.set("impex.recent", side.classList.contains("recent-open") ? "1" : "0"); };
  label.addEventListener("click", toggle);
  label.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } });
  const grow = document.createElement("div");
  grow.className = "spacer-grow";
  side.querySelector(".chats").after(grow);
})();
// The space scene is the background: the desktop wallpaper is no longer fetched for it.
document.documentElement.dataset.wall = "light";

// ---------------------------------------------------------------- settings are the chat (2026-11-16)
// Everything is done by talking to IMPEX: connecting a service (its sign-in page pops up), schedules, goals,
// models, memory and skills all still work, they just have no page. Settings keeps one thing: Restart.
// Autonomy (act without asking), voice replies and "listen for my name" are fixed on.
// 2026-11-26: Connectors is a page again (Michael asked for one in Settings and in the sidebar). The pages listed in
// SETTINGS_PAGES open; any other view goes back to the chat. This is the last word on renderView: a page that is
// not in SETTINGS_PAGES cannot open, however it is drawn above. test/unit/web-ui.test.ts clicks every button.
const SETTINGS_PAGES = [["settings", "General"], ["connections", "Connectors"], ["models", "Models"], ["automations", "Automations"], ["goals", "Goals"], ["workflows", "Workflows"], ["knowledge", "Memory & skills"]];
const renderDashboardSection = renderView;
renderView = async function (view) {
  if (!SETTINGS_PAGES.some(([v]) => v === view)) return show("chat");
  await renderDashboardSection(view);
  if (S.view !== view) return;
  const page = $("view-" + view).querySelector(".page");
  if (!page) return;
  page.querySelector(".settings-head")?.remove();
  const back = el("button", "btn sm back", "← Chat");
  back.type = "button";
  back.onclick = () => show("chat");
  const bar = el("div", "tabs");
  bar.setAttribute("role", "tablist");
  for (const [v, label] of SETTINGS_PAGES) {
    const t = el("button", "tab" + (v === view ? " is-on" : ""), label);
    t.type = "button";
    t.setAttribute("role", "tab");
    t.setAttribute("aria-selected", String(v === view));
    t.onclick = () => show(v);
    bar.appendChild(t);
  }
  const head = el("div", "page-tabs");
  head.append(back, bar);
  if (view === "settings") {
    const restart = [...page.querySelectorAll(".set")].find((s) => /Restart/.test(s.querySelector(".name")?.textContent || ""));
    page.textContent = "";
    page.append(head, el("h2", "", "Settings"), el("p", "lead", "Everything else is done in the chat: just ask IMPEX."));
    const go = el("button", "btn sm go", "Open Connectors");
    go.type = "button";
    go.onclick = () => show("connections");
    const conn = el("div", "set");
    const g = el("div", "grow");
    g.append(el("div", "name", "Connectors"), el("div", "desc", "Connect outside services (Gmail, GitHub, Notion and more), sign in, and manage the ones you have."));
    conn.append(g, go);
    page.appendChild(conn);
    if (restart) page.appendChild(restart);
  } else {
    page.prepend(head);
  }
};
// The fixed choices, set once on the server (they are remembered there).
(async () => {
  try {
    const s = (await api("/v1/settings")).settings || {};
    const want = { autonomy: "full", alwaysListen: true, speakReplies: false, speakNotifications: false, wakeWords: ["impex"] };
    const missing = Object.fromEntries(Object.entries(want).filter(([k, v]) => JSON.stringify(s[k]) !== JSON.stringify(v)));
    if (Object.keys(missing).length) { await api("/v1/settings", missing); refreshState(); }
  } catch { /* the server will be asked again next time the window opens */ }
})();

// Keep every orb in step with IMPEX (speaking starts and stops inside the voice code).
setInterval(() => orbState(), 250);

// When a voice conversation ends (nothing said after the name, or two quiet minutes), IMPEX writes a summary of it
// with the important points and links, shows it here and sends it to Michael's phone.
async function voiceSummary() {
  if (!V.talked || S.busy) return;
  const worth = V.didWork || V.talked >= 4;
  V.talked = 0;
  V.didWork = false;
  if (!worth) return; // small talk: nothing to summarize
  await sendMessage("Michael has finished talking with you by voice. Write a short summary of that voice conversation: what he asked, what you did and the results, decisions, anything still open, and every link or address that came up. Then send the same summary to him with notify_michael so it reaches his phone.", { hidden: true, silent: true });
}
setInterval(() => { if (V.talked && Date.now() - (V.lastTalk || 0) > 120000 && !S.busy && !V.speaking) voiceSummary(); }, 15000);

// Spoken requests run one after another in the background; their messages stay out of the chat (only the spoken
// answer is heard). The conversation's summary is what appears in the chat afterwards.
V.queue = [];
function queueVoice(request) {
  V.queue.push(request);
  if (!V.draining) drainVoice();
}
async function drainVoice() {
  V.draining = true;
  while (V.queue.length) {
    while (S.busy) await sleep(300);
    const request = V.queue.shift();
    const box = $("msgs");
    const before = box.childElementCount;
    await sendMessage(request, { spoken: true, hidden: true });
    for (const node of [...box.children].slice(before)) node.remove();
    V.lastTalk = Date.now();
  }
  V.draining = false;
}

// A short, clean two-note chime when IMPEX hears its name.
function beep() {
  try {
    const ctx = audioOut();
    if (ctx.state === "suspended") ctx.resume();
    const t = ctx.currentTime;
    for (const [f, at] of [[880, 0], [1318.5, 0.09]]) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t + at);
      g.gain.linearRampToValueAtTime(0.18, t + at + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.16);
      o.connect(g).connect(ctx.destination);
      o.start(t + at);
      o.stop(t + at + 0.18);
    }
  } catch { /* no sound device */ }
}


// ---------------------------------------------------------------- IMPEX's browser (ADR-0063, 2026-11-19)
// IMPEX's own Chrome, live: the page as a picture about twice a second, and Michael's clicks, scrolling and typing
// sent back to it. It is the same Chrome IMPEX's browser tools use, so he can watch IMPEX browse and take over
// (a sign-in, a robot check). On the phone it is the PC's Chrome while the PC is on.
(() => {
  const panel = $("browser");
  if (!panel || !token) return;
  const img = $("br-img");
  const note = $("br-note");
  const url = $("br-url");
  const stage = $("br-stage");
  const B = { open: false, size: [1280, 800], shown: null, loop: 0, typed: "", typing: null, wheeling: null, sizing: null, sent: null };
  const act = (a) => api("/v1/browser", a).then(() => setTimeout(frame, 150)).catch((e) => toast(e.message, 4000));
  async function frame() {
    if (!B.open || document.hidden) return;
    try {
      const res = await fetch("/v1/browser/frame", { headers: { authorization: "Bearer " + token } });
      if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error || "HTTP " + res.status); }
      const next = URL.createObjectURL(await res.blob());
      img.src = next;
      if (B.shown) setTimeout(((old) => () => URL.revokeObjectURL(old))(B.shown), 1000);
      B.shown = next;
      B.size = (res.headers.get("x-size") || "1280x800").split("x").map(Number);
      const where = res.headers.get("x-where");
      $("br-where").textContent = where === "pc" ? "on your PC" : where === "server" ? "on the server" : "";
      const at = decodeURIComponent(res.headers.get("x-url") || "");
      if (at === "about:blank" && !B.homed) { B.homed = true; act({ do: "go", to: "https://www.google.com/" }); } // a blank start (the server's light Chrome): Google
      if (document.activeElement !== url) url.value = at === "about:blank" ? "" : at;
      note.textContent = "";
    } catch (e) { note.textContent = e.message; }
  }
  async function run() {
    const mine = ++B.loop;
    while (B.open && mine === B.loop) {
      await frame();
      await sleep(document.hidden ? 2000 : 550);
    }
  }
  // Chrome lays the page out for the panel's own size, so it fills the panel with readable text.
  const phone = () => matchMedia("(max-width: 760px)").matches;
  function sendSize() {
    clearTimeout(B.sizing);
    B.sizing = setTimeout(() => {
      if (!B.open) return;
      const w = Math.round(stage.clientWidth), h = Math.round(stage.clientHeight);
      if (w < 200 || h < 150 || (B.sent && B.sent[0] === w && B.sent[1] === h)) return;
      B.sent = [w, h];
      api("/v1/browser", { do: "size", width: w, height: h, dpr: Math.min(2, Math.max(1, Math.round(devicePixelRatio || 1))) }).then(() => setTimeout(frame, 150)).catch(() => {});
    }, 200);
  }
  try { const w = Number(store.get("impex.browserWidth")); if (w >= 320) document.documentElement.style.setProperty("--brw", w + "px"); } catch { /* default width */ }
  function open() {
    if (B.open) return;
    B.open = true;
    panel.hidden = false;
    document.body.classList.add("browser-open");
    if (!B.shown) note.textContent = "Starting the browser…";
    B.sent = null;
    sendSize();
    run();
    if (!phone()) stage.focus({ preventScroll: true });
  }
  function close() {
    B.open = false;
    panel.hidden = true;
    document.body.classList.remove("browser-open");
    B.sent = null;
    api("/v1/browser", { do: "size", width: 0, height: 0 }).catch(() => {}); // back to its normal size for IMPEX
  }
  addEventListener("resize", () => { if (B.open) sendSize(); });
  // Drag the left edge to make the browser wider or narrower (remembered).
  $("br-grip").addEventListener("pointerdown", (e) => {
    e.preventDefault();
    const grip = e.currentTarget;
    grip.setPointerCapture(e.pointerId);
    panel.classList.add("is-resizing");
    const move = (ev) => {
      const w = Math.max(320, Math.min(innerWidth - 360, innerWidth - ev.clientX));
      document.documentElement.style.setProperty("--brw", w + "px");
    };
    const up = () => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      panel.classList.remove("is-resizing");
      const w = parseInt(getComputedStyle(document.documentElement).getPropertyValue("--brw"), 10);
      if (w) store.set("impex.browserWidth", String(w));
      sendSize();
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
  });
  $("browser-btn").addEventListener("click", open);
  $("br-close").addEventListener("click", close);
  $("br-back").addEventListener("click", () => act({ do: "back" }));
  $("br-fwd").addEventListener("click", () => act({ do: "forward" }));
  $("br-reload").addEventListener("click", () => act({ do: "reload" }));
  $("br-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const to = url.value.trim();
    if (!to) return;
    url.blur();
    act({ do: "go", to });
  });
  $("br-typeform").addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = $("br-type").value;
    $("br-type").value = "";
    try {
      if (text) await api("/v1/browser", { do: "type", text });
      await act({ do: "key", key: "Enter" });
    } catch (err) { toast(err.message, 4000); }
  });
  // A tap or click clicks the page; a drag scrolls it (a finger on the phone).
  let down = null;
  img.addEventListener("pointerdown", (e) => { down = { y: e.clientY, at: e.clientY, moved: false }; try { img.setPointerCapture(e.pointerId); } catch { /* fine */ } });
  img.addEventListener("pointermove", (e) => {
    if (!down) return;
    const step = down.at - e.clientY;
    if (Math.abs(down.y - e.clientY) > 10 && Math.abs(step) > 24) {
      down.at = e.clientY;
      down.moved = true;
      act({ do: "scroll", dy: Math.max(-5000, Math.min(5000, Math.round(step * (B.size[0] / img.clientWidth)))) });
    }
  });
  img.addEventListener("pointerup", (e) => {
    const d = down;
    down = null;
    if (!d || d.moved || Math.abs(d.y - e.clientY) > 10) return;
    const r = img.getBoundingClientRect();
    act({ do: "click", x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) });
    stage.focus({ preventScroll: true });
  });
  img.addEventListener("pointercancel", () => { down = null; });
  let wheel = 0;
  stage.addEventListener("wheel", (e) => {
    e.preventDefault();
    wheel += e.deltaY * (e.deltaMode === 1 ? 40 : 1);
    if (B.wheeling) return;
    B.wheeling = setTimeout(() => { B.wheeling = null; const dy = wheel; wheel = 0; if (dy) act({ do: "scroll", dy: Math.max(-5000, Math.min(5000, Math.round(dy))) }); }, 80);
  }, { passive: false });
  // Typing while the page has focus goes into the page (letters in batches, special keys one by one).
  const SPECIAL = new Set(["Enter", "Backspace", "Tab", "Escape", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End"]);
  stage.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key.length === 1) {
      e.preventDefault();
      B.typed += e.key;
      clearTimeout(B.typing);
      B.typing = setTimeout(() => { const text = B.typed; B.typed = ""; if (text) act({ do: "type", text }); }, 150);
    } else if (SPECIAL.has(e.key)) {
      e.preventDefault();
      e.stopPropagation(); // Escape here goes to the page, not to closing the panel
      const flush = B.typed;
      B.typed = "";
      clearTimeout(B.typing);
      (flush ? api("/v1/browser", { do: "type", text: flush }) : Promise.resolve()).then(() => act({ do: "key", key: e.key })).catch((err) => toast(err.message, 4000));
    }
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && B.open && document.activeElement !== stage) close(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && B.open) frame(); });
})();


// ---------------------------------------------------------------- side chats (ADR-0064, 2026-11-19)
// More conversations beside the main one: each is its own IMPEX conversation and runs at the same time as the
// main chat and the others (ask something quick while a long job works). They stay open across reloads, keep
// working when hidden, and any chat in the list opens in one with "side".
const SC = { chats: [], on: null, open: false };
(() => {
  const panel = $("sidechats");
  if (!panel || !token) return;
  const tabs = $("sc-tabs");
  const bodies = $("sc-bodies");
  const MAX = 5;
  const save = () => store.set("impex.sidechats", JSON.stringify(SC.chats.filter((c) => c.session).map((c) => ({ session: c.session, title: c.title }))));
  const dot = () => { $("side-dot").hidden = !SC.chats.some((c) => c.busy || c.unread); };
  function setOpen(on) {
    SC.open = on;
    panel.hidden = !on;
    document.body.classList.toggle("side-open", on);
    if (on && SC.on) { SC.on.unread = false; paint(SC.on); SC.on.input.focus({ preventScroll: true }); }
    dot();
  }
  function paint(c) {
    c.tab.classList.toggle("is-on", c === SC.on);
    c.tab.classList.toggle("is-busy", c.busy);
    c.tab.classList.toggle("is-new", Boolean(c.unread) && !c.busy);
    c.name.textContent = c.title || "New side chat";
    c.tab.title = c.title || "New side chat";
    c.btn.innerHTML = c.busy
      ? '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" stroke="none"/></svg>'
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>';
    c.btn.title = c.busy ? "Stop" : "Send";
    c.btn.setAttribute("aria-label", c.btn.title);
    dot();
  }
  function select(c) {
    SC.on = c;
    for (const x of SC.chats) { x.body.hidden = x !== c; paint(x); }
    c.unread = false;
    paint(c);
    c.list.scrollTop = c.list.scrollHeight;
  }
  const bottom = (c) => { c.list.scrollTop = c.list.scrollHeight; };
  function userMsg(c, text) {
    c.hello.remove();
    const m = el("div", "msg me");
    m.appendChild(el("div", "bubble", text));
    c.list.appendChild(m);
    bottom(c);
  }
  function itMsg(c, text) {
    c.hello.remove();
    const m = el("div", "msg it");
    const body = el("div", "md");
    if (text !== undefined) body.innerHTML = md(text);
    m.appendChild(body);
    c.list.appendChild(m);
    bottom(c);
    return body;
  }
  function make(session, title) {
    if (SC.chats.length >= MAX) { toast("Up to " + MAX + " side chats at once: close one first"); return null; }
    const c = { session: session || null, title: title || "", busy: false, abort: null, unread: false };
    c.tab = el("button", "sc-tab");
    c.tab.type = "button";
    c.tab.setAttribute("role", "tab");
    c.tab.append(el("i"), (c.name = el("span")), el("b", "", "×"));
    c.tab.onclick = (e) => { if (e.target.tagName === "B") return close(c); select(c); };
    c.body = el("div", "sc-body");
    c.list = el("div", "sc-list");
    c.hello = el("div", "sc-hello", "A side chat runs at the same time as your main chat. Ask anything.");
    c.list.appendChild(c.hello);
    const form = el("form", "sc-form");
    c.input = el("textarea");
    c.input.rows = 1;
    c.input.placeholder = "Ask in this side chat";
    c.input.setAttribute("aria-label", "Message for this side chat");
    c.btn = el("button");
    c.btn.type = "submit";
    form.append(c.input, c.btn);
    c.body.append(c.list, form);
    const grow = () => { c.input.style.height = "auto"; c.input.style.height = Math.min(160, c.input.scrollHeight) + "px"; };
    c.input.addEventListener("input", grow);
    c.input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (c.busy) return stop(c);
      const text = c.input.value.trim();
      if (!text) return;
      c.input.value = "";
      grow();
      send(c, text);
    });
    tabs.appendChild(c.tab);
    bodies.appendChild(c.body);
    SC.chats.push(c);
    select(c);
    return c;
  }
  function close(c) {
    if (c.busy && !confirm("This side chat is still working. Close it anyway? (IMPEX finishes the job; the chat stays in your list.)")) return;
    c.tab.remove();
    c.body.remove();
    SC.chats = SC.chats.filter((x) => x !== c);
    save();
    if (SC.on === c) { if (SC.chats.length) select(SC.chats[SC.chats.length - 1]); else { SC.on = null; setOpen(false); } }
    dot();
  }
  function stop(c) {
    if (c.abort) c.abort.abort();
    if (c.session) api("/v1/stop", { session: c.session }).catch(() => {});
  }
  async function send(c, text) {
    c.busy = true;
    paint(c);
    userMsg(c, text);
    if (!c.title) { c.title = text.slice(0, 40); paint(c); }
    const work = itMsg(c);
    work.className = "sc-work";
    work.textContent = "Thinking…";
    let steps = 0;
    const ac = new AbortController();
    c.abort = ac;
    let reply;
    try {
      try {
        const res = await fetch("/v1/messages", {
          method: "POST",
          headers: { authorization: "Bearer " + token, "content-type": "application/json" },
          body: JSON.stringify({ text, interactive: true, stream: true, ...(c.session ? { session: c.session } : {}) }),
          signal: ac.signal,
        });
        if (!res.ok) { const d = await res.json().catch(() => ({})); throw Object.assign(new Error(d.error || "HTTP " + res.status), { status: res.status }); }
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let nl;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl);
            buf = buf.slice(nl + 1);
            if (!line.trim()) continue;
            const ev = JSON.parse(line);
            if (ev.type === "session") { c.session = ev.session; save(); }
            else if (ev.type === "step") { steps++; work.textContent = "Working… " + steps + " step" + (steps === 1 ? "" : "s") + (ev.step && ev.step.tool ? " · " + String(ev.step.tool).replace(/^\w+__/, "").replace(/_/g, " ") : ""); }
            else if (ev.type === "wait") work.textContent = "Waiting for a free model…";
            else if (ev.type === "reply") reply = ev.reply;
            else if (ev.type === "error") throw new Error(ev.error);
          }
        }
      } catch (e) {
        // The connection dropped (the phone slept): IMPEX kept working, so fetch the answer.
        if (ac.signal.aborted || e.status || !c.session || !(e instanceof TypeError || /network|fetch|load/i.test(e.message))) throw e;
        work.textContent = "Reconnecting…";
        reply = await recoverReply(c.session, text, ac.signal);
      }
      if (!reply) throw new Error("The connection to IMPEX ended before it answered.");
      const answer = String(reply.text || "").replace(/^\s*\[react:[^\]]{1,8}\]\s*/, "");
      work.className = "md";
      work.innerHTML = md(answer || "(no answer)");
      if (SC.on !== c || !SC.open) c.unread = true;
    } catch (e) {
      work.className = "sc-work";
      work.textContent = ac.signal.aborted ? "Stopped." : "Failed: " + e.message;
    } finally {
      c.busy = false;
      c.abort = null;
      paint(c);
      bottom(c);
      save();
      loadChats();
    }
  }
  async function openSession(session, title) {
    const have = SC.chats.find((c) => c.session === session);
    if (have) { select(have); setOpen(true); return; }
    const c = make(session, title);
    if (!c) return;
    setOpen(true);
    try {
      const data = await api("/v1/sessions/" + encodeURIComponent(session));
      for (const m of data.messages.slice(-30)) (m.role === "user" ? userMsg(c, m.text) : itMsg(c, m.text));
      if (!c.title) { c.title = (data.messages.find((m) => m.role === "user") || {}).text?.slice(0, 40) || "Side chat"; paint(c); }
      if (data.busy) {
        // It is still working on something: show its answer when it comes.
        c.busy = true;
        paint(c);
        const work = itMsg(c);
        work.className = "sc-work";
        work.textContent = "Still working…";
        const last = [...data.messages].reverse().find((m) => m.role === "user");
        const ac = new AbortController();
        c.abort = ac;
        recoverReply(session, last ? last.text : "", ac.signal)
          .then((r) => { work.className = "md"; work.innerHTML = md((r && r.text) || ""); })
          .catch(() => { work.textContent = "Open it again in a moment to see the answer."; })
          .finally(() => { c.busy = false; c.abort = null; paint(c); bottom(c); });
      }
      save();
    } catch {
      toast("That conversation could not be opened");
      close(c);
    }
  }
  SC.openSession = openSession;
  $("side-btn").addEventListener("click", () => {
    if (SC.open && SC.chats.length) return setOpen(false);
    if (!SC.chats.length) make();
    setOpen(true);
  });
  $("sc-new").addEventListener("click", () => { if (make()) setOpen(true); });
  $("sc-close").addEventListener("click", () => setOpen(false));
  // Drag the left edge to resize (remembered).
  try { const w = Number(store.get("impex.sideWidth")); if (w >= 300) document.documentElement.style.setProperty("--scw", w + "px"); } catch { /* default */ }
  $("sc-grip").addEventListener("pointerdown", (e) => {
    e.preventDefault();
    const grip = e.currentTarget;
    grip.setPointerCapture(e.pointerId);
    const right = panel.getBoundingClientRect().right;
    const move = (ev) => document.documentElement.style.setProperty("--scw", Math.max(300, Math.min(innerWidth - 420, right - ev.clientX)) + "px");
    const up = () => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      const w = parseInt(getComputedStyle(document.documentElement).getPropertyValue("--scw"), 10);
      if (w) store.set("impex.sideWidth", String(w));
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
  });
  // The side chats that were open come back (hidden until asked for).
  try {
    const kept = JSON.parse(store.get("impex.sidechats") || "[]");
    for (const k of kept.slice(0, MAX)) if (k && k.session) {
      const c = make(k.session, k.title);
      if (!c) break;
      api("/v1/sessions/" + encodeURIComponent(k.session)).then((data) => {
        for (const m of data.messages.slice(-30)) (m.role === "user" ? userMsg(c, m.text) : itMsg(c, m.text));
      }).catch(() => close(c));
    }
    if (SC.chats.length) select(SC.chats[0]);
  } catch { /* nothing kept */ }
  dot();
})();

// With the browser and side chats both open, the left sidebar folds away so the main chat keeps room (it comes
// back by itself when one of them closes, unless Michael opened or closed it meanwhile).
new MutationObserver(() => {
  const both = document.body.classList.contains("side-open") && document.body.classList.contains("browser-open");
  const app_ = $("app");
  if (both && innerWidth < 1800 && !app_.classList.contains("is-collapsed")) { app_.classList.add("is-collapsed"); app_.dataset.autoFold = "1"; }
  else if (!both && app_.dataset.autoFold) { delete app_.dataset.autoFold; if (store.get("impex.side") !== "0") app_.classList.remove("is-collapsed"); }
}).observe(document.body, { attributes: true, attributeFilter: ["class"] });

// ---------------------------------------------------------------- Scheduled (2026-11-26)
// Every reminder, repeating task and watch, with the next run in Michael's time, and a form to add one. On the PC
// the list is the server's schedule, so what is set here runs even while the PC is off.
(() => {
  const KIND = { reminder: ["Reminder", "🔔"], task: ["Task", "⚡"], watch: ["Watch", "👁"], trigger: ["When it happens", "↯"] };
  const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  let timer = 0;
  const count = (n) => { const c = $("n-scheduled"); c.hidden = !n; c.textContent = n || ""; };
  const opt = (sel, items, value) => { for (const [v, label] of items) sel.appendChild(new Option(label, v, false, v === value)); return sel; };
  const field = (label, control) => { const w = el("label", "sf"); w.append(el("span", "sf-label", label), control); return w; };
  const input = (type, attrs = {}) => { const i = el("input"); i.type = type; Object.assign(i, attrs); return i; };

  function addForm(page, reload) {
    const card = el("form", "sched-add");
    card.autocomplete = "off";
    let mode = "reminder";
    const what = el("textarea", "sf-what");
    what.rows = 2; what.maxLength = 1000;
    what.placeholder = "What should I remind you? e.g. Stretch";
    const when = opt(el("select"), [["in", "In…"], ["at", "At a time"], ["daily", "Every day at"], ["weekly", "Every week on"], ["hourly", "Every hour"], ["every", "Every N minutes"], ["cron", "Custom (cron)"]], "in");
    when.setAttribute("aria-label", "When");
    const n = input("number", { min: 1, value: 10 }), unit = opt(el("select"), [["60", "minutes"], ["3600", "hours"], ["86400", "days"]], "60");
    const at = input("datetime-local");
    const d = new Date(Date.now() + 3600_000); d.setMinutes(0, 0, 0);
    at.value = new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    const time = input("time", { value: "08:00" });
    const day = opt(el("select"), WEEKDAYS.map((w, i) => [String(i), w]), "1");
    const every = input("number", { min: 5, value: 30 });
    const cron = input("text", { placeholder: "0 7 * * 1-5", spellcheck: false });
    const quiet = input("checkbox");
    const quietRow = field("Only tell me when there is something new", quiet);
    quietRow.classList.add("sf-check");
    const repeating = () => !["in", "at"].includes(when.value);
    const parts = el("div", "sf-when");
    const draw = () => {
      parts.textContent = "";
      if (when.value === "in") parts.append(n, unit);
      if (when.value === "at") parts.append(at);
      if (when.value === "daily") parts.append(time);
      if (when.value === "weekly") parts.append(day, time);
      if (when.value === "every") parts.append(every, el("span", "sf-unit", "minutes"));
      if (when.value === "cron") parts.append(cron);
      quietRow.hidden = mode !== "task" || !repeating();
    };
    const kind = el("div", "seg");
    kind.setAttribute("role", "tablist");
    for (const [v, label] of [["reminder", "Reminder"], ["task", "Task for IMPEX"]]) {
      const b = el("button", v === mode ? "is-on" : "", label);
      b.type = "button";
      b.onclick = () => {
        mode = v;
        kind.querySelectorAll("button").forEach((x) => x.classList.toggle("is-on", x === b));
        what.placeholder = v === "reminder" ? "What should I remind you? e.g. Stretch" : "What should IMPEX do? e.g. Brief me on my day";
        draw();
      };
      kind.appendChild(b);
    }
    when.onchange = draw;
    draw();
    const go = el("button", "btn go", "Schedule");
    go.type = "submit";
    const row = el("div", "sf-row");
    row.append(when, parts);
    const head = el("div", "sched-add-head");
    head.append(el("b", "", "New"), kind);
    card.append(head, what, row, quietRow, go);
    card.onsubmit = async (e) => {
      e.preventDefault();
      const text = what.value.trim();
      if (!text) return what.focus();
      const body = mode === "reminder" ? { message: text } : { objective: text };
      const [hh, mm] = time.value.split(":").map(Number);
      if (when.value === "in") body.in_seconds = Math.max(10, Math.round(Number(n.value) * Number(unit.value)));
      if (when.value === "at") body.at = at.value + ":00";
      if (when.value === "daily") body.cron = `${mm} ${hh} * * *`;
      if (when.value === "weekly") body.cron = `${mm} ${hh} * * ${day.value}`;
      if (when.value === "hourly") body.repeat = "hourly";
      if (when.value === "every") body.every_minutes = Math.max(5, Math.round(Number(every.value)));
      if (when.value === "cron") body.cron = cron.value.trim();
      if (mode === "task" && repeating() && quiet.checked) body.quiet = true;
      go.disabled = true;
      try {
        const r = await api("/v1/schedules", body);
        toast(r.text.replace(/^Scheduled \[[^\]]+\] /, "Scheduled ").replace(/ \(Kept on the IMPEX server[^)]*\)/, "").slice(0, 160), 4500);
        what.value = "";
        await reload();
      } catch (err) {
        toast(err.message, 6000);
      } finally {
        go.disabled = false;
      }
    };
    page.appendChild(card);
  }

  function row(j, reload) {
    const [label, icon] = KIND[j.kind] || KIND.task;
    const r = el("div", "sched-item kind-" + j.kind);
    r.append(el("span", "sched-ico", icon));
    const body = el("div", "sched-body");
    body.append(el("div", "sched-text", j.text));
    const meta = el("div", "sched-meta");
    meta.append(el("span", "sched-tag", label));
    meta.append(el("span", "", j.trigger ? j.trigger + " · checked " + j.repeat : "Next " + j.nextLocal + (j.repeat !== "once" ? " · " + j.repeat : "")));
    if (j.where === "pc") meta.append(el("span", "sched-tag warn", "on this PC for now"));
    body.append(meta);
    const x = el("button", "icon-btn round sched-cancel");
    x.type = "button"; x.title = "Cancel"; x.setAttribute("aria-label", "Cancel this " + label.toLowerCase());
    x.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    x.onclick = async () => {
      if (!confirm("Cancel \"" + clip(j.text, 80) + "\"?")) return;
      x.disabled = true;
      try { await api("/v1/schedules/cancel", { id: j.id }); r.classList.add("is-gone"); setTimeout(reload, 250); }
      catch (err) { toast(err.message, 5000); x.disabled = false; }
    };
    r.append(body, x);
    return r;
  }

  async function renderScheduled() {
    const root = $("view-scheduled");
    clearInterval(timer);
    root.textContent = "";
    const page = el("div", "page sched-page");
    const back = el("button", "btn sm back", "← Chat");
    back.type = "button";
    back.onclick = () => show("chat");
    const lead = el("p", "lead", "Loading…");
    const list = el("div", "sched-list");
    page.append(back, el("h2", "", "Scheduled"), lead);
    const reload = async () => {
      try {
        const r = await api("/v1/schedules");
        count(r.jobs.length);
        lead.textContent = r.server === "unreachable"
          ? "The IMPEX server can't be reached right now: these are only the tasks this PC holds. New ones wait here and move to the server when it is back."
          : r.remote ? "Kept on the IMPEX server, so they run even while your PC is off." : "These run on their own at their time, even while your PC is off.";
        lead.classList.toggle("warn", r.server === "unreachable");
        list.textContent = "";
        if (!r.jobs.length) list.append(el("div", "sched-empty", "Nothing scheduled yet. Add a reminder or a task above, or just ask IMPEX in the chat."));
        for (const j of r.jobs) list.append(row(j, reload));
      } catch (err) {
        lead.textContent = "Could not load the schedule: " + err.message;
        lead.classList.add("warn");
      }
    };
    addForm(page, reload);
    page.append(el("h3", "", "Coming up"), list);
    root.append(page);
    await reload();
    timer = setInterval(() => { if (S.view === "scheduled" && !document.hidden) reload(); else clearInterval(timer); }, 30_000);
  }

  const before = renderView;
  renderView = async function (view) {
    if (view === "scheduled") return renderScheduled();
    return before(view);
  };
  // The count beside "Scheduled" in the sidebar.
  setTimeout(() => api("/v1/schedules").then((r) => count(r.jobs.length)).catch(() => {}), 1500);
})();

// ---------------------------------------------------------------- updates arrive by themselves (2026-11-27)
// The server reports a fingerprint of the app's files on /health. When it changes (an edit, a deploy), this window
// reloads itself, in the PC app, a browser or on the phone, but not while Michael is typing or IMPEX is answering.
(() => {
  let loaded = null;
  let lastKey = 0;
  addEventListener("keydown", () => { lastKey = Date.now(); }, true);
  const check = async () => {
    try {
      const r = await fetch("/health", { cache: "no-store" });
      const v = (await r.json()).web;
      if (!v) return;
      if (loaded === null) { loaded = v; return; }
      if (v === loaded) return;
      const box = document.querySelector("#form textarea, #form input[type=text]");
      const typing = (box && box.value.trim()) || Date.now() - lastKey < 20000;
      if (!typing && !S.busy) location.reload();
    } catch { /* IMPEX is restarting: try again next time */ }
  };
  check();
  setInterval(check, 15000);
  addEventListener("focus", check);
})();
