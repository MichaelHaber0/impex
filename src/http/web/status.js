// What works and what is missing (ADR-0103). Uses the token the IMPEX window saved in this browser. Everything shown
// is set as text, never as markup. A key pasted here goes to the same endpoint as the Models page and is never shown again.
const token = (() => { try { return localStorage.getItem("impex.token"); } catch { return null; } })();
const $ = (id) => document.getElementById(id);
const LABEL = { verified: "Verified", assumed: "Assumed", fact: "Setting", off: "Off", missing: "Missing", broken: "Broken" };

async function api(path, body) {
  const res = await fetch(path, {
    method: body ? "POST" : "GET",
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
}
function say(text, good) { const m = $("msg"); m.textContent = text; m.className = `msg ${good ? "ok" : "bad"}`; }
// Only plain https links: the address comes from IMPEX's own list, but it is checked anyway.
const safeLink = (url, text) => (/^https:\/\/[\w.-]+(\/[\w./%-]*)?$/.test(url) ? el("a", { href: url, target: "_blank", rel: "noopener noreferrer", textContent: text }) : el("span", { textContent: text }));

function fixBox(fix, reload) {
  const box = el("div", {});
  if (fix.text) box.append(el("p", { textContent: fix.text }));
  if (fix.action) {
    // A setup chore IMPEX does itself (S-06): the press is the go-ahead; the answer says what changed.
    const go = el("button", { type: "button", textContent: fix.action.label });
    go.onclick = async () => {
      go.disabled = true;
      say("Working on it…", true);
      try {
        const r = await api("/v1/status/fix", { id: fix.action.id, apply: true });
        say(r.message, true);
        await reload(false);
      } catch (e) { say(e.message, false); } finally { go.disabled = false; }
    };
    box.append(go);
  }
  if (fix.url) box.append(el("p", {}, "Open ", safeLink(fix.url, fix.url.replace("https://", "")), fix.provider ? ", sign in, create the key, and copy it." : "."));
  if (fix.command) box.append(el("p", {}, "Or, in the IMPEX folder: ", el("code", { textContent: fix.command })));
  if (fix.provider) {
    const input = el("input", { type: "password", placeholder: "Paste the key here", autocomplete: "off", spellcheck: false });
    const save = el("button", { type: "button", textContent: "Save key" });
    save.onclick = async () => {
      const key = input.value.trim();
      if (key.length < 8) return say("That is too short to be a key.", false);
      save.disabled = true;
      try {
        const r = await api("/v1/models/key", { provider: fix.provider, key });
        input.value = "";
        say(`Saved and checked: ${r.models.length} model${r.models.length === 1 ? "" : "s"} ready.`, true);
        await reload(true);
      } catch (e) { say(e.message, false); } finally { save.disabled = false; }
    };
    box.append(input, save);
  }
  return box;
}

function render(report, reload) {
  $("headline").textContent = report.headline;
  $("checked").textContent = report.checkedAt ? ` Last checked ${new Date(report.checkedAt).toLocaleTimeString()}.` : " Not checked live yet.";
  const next = $("next");
  next.textContent = "";
  if (report.next) next.append(el("div", { className: "card" }, el("p", { className: "title", textContent: `Next step: ${report.next.why}` }), fixBox(report.next, reload)));
  const items = $("items");
  items.textContent = "";
  let group = "";
  for (const it of report.items) {
    if (it.group !== group) { group = it.group; items.append(el("h2", { textContent: group })); }
    const body = el("div", {}, el("p", { className: "title", textContent: it.title }), el("p", { textContent: it.detail }));
    if (it.fix && !(report.next && report.next.why === it.title)) body.append(fixBox(it.fix, reload));
    items.append(el("div", { className: "card" }, el("div", { className: "row" }, el("span", { className: `dot ${it.state}`, textContent: LABEL[it.state] || it.state }), body)));
  }
}

async function load(live) {
  try { render(await api("/v1/status", live ? {} : undefined), load); } catch (e) { $("headline").textContent = "Could not read the status."; say(e.message, false); }
}

if (!token) {
  $("headline").textContent = "Open this page from the IMPEX window.";
  say("This browser has not signed in to IMPEX yet. Start IMPEX with start-impex.cmd (Windows) or npm run app, and open the status page from its Settings.", false);
  $("check").hidden = true;
} else {
  $("check").onclick = async () => {
    $("check").disabled = true;
    say("Checking each service with one small request…", true);
    await load(true);
    $("check").disabled = false;
    say("Checked.", true);
  };
  load(false);
}
