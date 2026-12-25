// The Business OS controls (ADR-0091). Uses the token the IMPEX window saved in this browser. Everything shown is
// set as text, never as markup: names, subjects and errors come from outside.
const token = (() => { try { return localStorage.getItem("impex.token"); } catch { return null; } })();
const $ = (id) => document.getElementById(id);
const KINDS = ["leads.discover", "crm.write", "marketing.import", "marketing.send", "support.reply", "followup.send", "orders.sync", "spend", "website.change", "price.change", "records.delete", "external.other"];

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
async function act(path, body, done = "Saved.") {
  say("", true);
  // The page is redrawn before it says so: what he types after reading "Saved." is not thrown away by the redraw.
  try { const r = await api(path, body); await load(); say(done, true); return r; } catch (e) { say(e.message, false); return undefined; }
}
const button = (text, onclick, className = "") => el("button", { textContent: text, className, onclick });
const check = (text, on, change) => { const box = el("input", { type: "checkbox", checked: Boolean(on) }); box.onchange = () => change(box.checked); return el("label", {}, box, text); };
const list = (items) => el("ul", {}, ...items.map((t) => el("li", { textContent: t })));

function rulesCard(v) {
  const input = el("input", { type: "text", placeholder: "Never offer discounts above 10%" });
  return el("section", {},
    el("h2", { textContent: "Emergency stop and permanent rules" }),
    el("p", { textContent: v.stop.global ? `STOPPED: ${v.stop.global.reason}` : "Nothing is stopped globally." }),
    v.stop.global ? button("Resume everything", () => act("/v1/business/resume", {}, "Resumed.")) : button("Stop everything", () => act("/v1/business/stop", {}, "Stopped."), "stop"),
    el("h3", { textContent: "Rules (enforced in code before every action)" }),
    ...v.rules.map((r) => el("p", {}, `B${r.n}${r.business ? ` (${r.business})` : ""}: "${r.said}" → ${r.means} `, button("Lift", () => { if (confirm(`Lift rule B${r.n}?`)) act("/v1/business/rules/lift", { n: r.n }, "Lifted."); }, "ghost"))),
    input, button("Add rule", () => act("/v1/business/rules", { said: input.value }, "Rule added.")),
  );
}

function businessCard(b, stop) {
  const p = b.profile;
  const base = `/v1/business/${p.id}`;
  const set = (patch, done) => act(`${base}/settings`, patch, done);
  const mode = el("select", {}, ...["advisory", "approval", "autonomous"].map((m) => el("option", { value: m, textContent: m, selected: m === p.mode })));
  mode.onchange = () => set({ mode: mode.value });
  const budget = el("input", { type: "number", min: 0, step: "0.01", value: (p.budget.monthlyCents / 100).toString() });
  const categories = el("input", { type: "text", placeholder: "approved spending categories, comma separated", value: p.budget.categories.join(", ") });
  const facts = el("textarea", { rows: 5, value: p.knowledge.facts.join("\n") });
  const key = el("input", { type: "password", placeholder: "Brevo API key (stored in the vault)" });
  const campaign = el("input", { type: "number", min: 1, value: p.marketing.templateCampaignId || "" });
  const templateView = el("div");
  const address = el("input", { type: "email", placeholder: "address@example.com" });
  const limit = el("input", { type: "number", min: 1, max: 300, value: p.marketing.dailyLimit });
  limit.dataset.field = "dailyLimit";
  const file = el("input", { type: "file", accept: ".csv" });
  file.onchange = async () => { if (file.files[0]) await act(`${base}/import`, { text: await file.files[0].text() }, "Imported."); };
  const r = b.report;
  const usd = (c) => `$${(c / 100).toFixed(2)}`;

  return el("section", {},
    el("h2", { textContent: `${p.name} ${p.enabled ? `· ${p.mode}` : "· off"}${p.dryRun ? " · dry run" : ""}` }),
    el("p", { textContent: b.readiness.length ? `Still needed: ${b.readiness.join("; ")}.` : "Running by itself within your permissions." }),
    stop.businesses?.[p.id] ? button("Resume this business", () => act("/v1/business/resume", { business: p.id }, "Resumed.")) : button("Stop this business", () => act("/v1/business/stop", { business: p.id }, "Stopped."), "stop"),

    el("h3", { textContent: "Last 7 days" }),
    list([
      `Verified revenue ${usd(r.newVerifiedCents)} from ${r.newOrders} orders (all time ${usd(r.totalVerifiedCents)}); unpaid ${usd(r.pendingCents)}`,
      `${r.customers} contacts, ${r.buyers} buyers, ${r.newSignups} new signups, ${r.newProspects} new prospects`,
      `${r.emailsSent} campaign emails, ${r.replies} replies, ${r.hardBounces} hard bounces, ${r.complaints} complaints`,
      `Spent ${usd(r.spentMonthCents)} of ${usd(r.budgetCents)} this month`,
      ...r.opportunities.map((o) => `${o.title}${o.estimateCents ? ` (estimate ${usd(o.estimateCents)})` : ""} [${o.status.replace("_", " ")}]`),
    ]),
    r.paused ? el("p", { className: "bad", textContent: `Marketing paused: ${r.paused}` }) : null,
    r.paused ? button("Resume marketing", () => act(`${base}/marketing/resume`, {})) : null,

    b.approvals.length ? el("h3", { textContent: "Waiting for your yes" }) : null,
    ...b.approvals.map((a) => el("p", {}, `${a.summary} (${a.reason}) `, button("Approve", () => act(`${base}/approvals`, { id: a.id, approve: true }, "Approved.")), button("Decline", () => act(`${base}/approvals`, { id: a.id, approve: false }, "Declined."), "ghost"))),

    el("h3", { textContent: "Switches" }),
    check("Switched on", p.enabled, (on) => set({ enabled: on })),
    check("Dry run", p.dryRun, (on) => { if (on || confirm("Turn dry run off? Real emails can then be sent within your permissions.")) set({ dryRun: on }); else load(); }),
    check("I confirm past customers and signups may receive this business's marketing", p.data.historicalAuthorized, (on) => set({ data: { historicalAuthorized: on } })),
    mode,
    el("h3", { textContent: "Standing permissions" }),
    ...KINDS.map((k) => check(k, p.permissions[k], (on) => set({ permissions: { ...p.permissions, [k]: on } }))),

    el("h3", { textContent: "Monthly budget (dollars) and categories" }),
    budget, categories,
    button("Save budget", () => set({ budget: { monthlyCents: Math.round(Number(budget.value) * 100), categories: categories.value.split(",").map((s) => s.trim()).filter(Boolean) } })),

    el("h3", { textContent: "Facts customers may be told (one per line)" }),
    facts, button("Save facts", () => set({ knowledge: { facts: facts.value.split("\n").map((s) => s.trim()).filter(Boolean) } })),

    el("h3", { textContent: "Email marketing" }),
    el("p", { textContent: b.connected.marketing ? `Connected: ${b.connected.marketing}.` : "Not connected." }),
    el("p", { textContent: `Campaign emails per day (at most 300; ${p.marketing.reserveForCustomers} of them are kept for replies):` }),
    limit, button("Save limit", () => set({ marketing: { dailyLimit: Number(limit.value) } })),
    key, button("Save key", () => act(`${base}/brevo-key`, { key: key.value })),
    campaign,
    button("Look at template", async () => {
      try {
        const t = await api(`${base}/template`, { campaignId: Number(campaign.value) });
        const words = new DOMParser().parseFromString(t.html, "text/html").body.textContent.replace(/\s+/g, " ").trim();
        templateView.replaceChildren(el("p", { textContent: `${t.name}. From ${t.sender.name} <${t.sender.email}>. Subject: ${t.subject}` }), el("pre", { textContent: words.slice(0, 3000) }),
          button("Approve exactly this", () => act(`${base}/template`, { campaignId: t.campaignId, approve: t.fingerprint }, "Template approved.")));
      } catch (e) { say(e.message, false); }
    }, "ghost"),
    el("p", { textContent: p.marketing.approvedFingerprint ? "A template is approved." : "No template approved yet." }),
    templateView,

    el("h3", { textContent: "Never email an address again" }),
    address, button("Stop emailing it", () => act(`${base}/suppress`, { address: address.value.trim() }, "It will not be emailed again.")),

    el("h3", { textContent: "Import orders or signups (CSV export)" }),
    file,

    b.errors.length ? el("h3", { textContent: "Errors" }) : null,
    list(b.errors.map((e) => `${e.kind}: ${e.error}`)),
    el("h3", { textContent: "Recent activity" }),
    el("pre", { textContent: b.activity.slice(0, 25).map((a) => `${new Date(a.at).toLocaleString()}  ${a.event}  ${a.subject}`).join("\n") || "Nothing yet." }),
  );
}

// Any business, not only Saunders (E-390): the id is made from the name; it starts off, advisory, $0, dry run.
function addCard() {
  const name = el("input", { type: "text", placeholder: "Name, e.g. Blue Door Bakery", maxLength: 120 });
  const site = el("input", { type: "text", placeholder: "Website (optional, https://...)", maxLength: 200 });
  return el("section", {},
    el("h2", { textContent: "Add a business" }),
    el("p", { textContent: "It starts switched off, asking before anything, with no spending and no sending. You turn on what you want afterwards." }),
    name, site,
    button("Add business", () => {
      const n = name.value.trim();
      if (n.length < 2) { say("Give the business a name.", false); return; }
      const w = site.value.trim();
      act("/v1/business/create", { name: n, ...(w ? { website: /^https?:\/\//i.test(w) ? w : `https://${w}` } : {}) }, `${n} is added, switched off.`);
    }),
  );
}

async function load() {
  if (!token) { $("summary").textContent = "Sign in first: open IMPEX in this browser, then come back to this page."; return; }
  try {
    const v = await api("/v1/business");
    $("summary").textContent = v.businesses.length ? "" : "No business is set up yet.";
    $("app").replaceChildren(rulesCard(v), ...v.businesses.map((b) => businessCard(b, v.stop)), addCard(v),
      v.copy || v.businesses.some((b) => b.profile.id === "saunders") ? el("span") : button("Set up Saunders Wholesale", () => act("/v1/business/saunders", {}, "Saunders is set up, switched off."), "ghost"));
  } catch (e) { $("summary").textContent = e.message; }
}
load();
