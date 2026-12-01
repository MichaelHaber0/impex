// The Saunders outreach setup page (ADR-0064). Uses the token the IMPEX window saved in this browser.
const token = (() => { try { return localStorage.getItem("impex.token"); } catch { return null; } })();
const $ = (id) => document.getElementById(id);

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

function say(id, text, ok) {
  const el = $(id);
  el.textContent = text;
  el.className = `msg ${ok ? "ok" : "bad"}`;
}

function show(v) {
  const mark = (id, on, text) => { const el = $(id); el.textContent = text; el.className = `state${on ? " ok" : ""}`; };
  mark("gmailState", Boolean(v.gmail), v.gmail ? `✓ ${v.gmail}` : "not connected");
  mark("addrState", Boolean(v.address), v.address ? "✓ saved" : "missing");
  mark("brevoState", v.brevoVerified, v.brevoVerified ? "✓ verified" : v.brevo ? "saved" : "not set");
  $("checkBrevo").hidden = !v.brevo;
  mark("braveState", v.brave, v.brave ? "✓ saved" : "not set");
  if (v.address) $("address").placeholder = v.address;
  $("summary").textContent = !v.on
    ? "The outreach is switched off on this IMPEX."
    : v.waitingFor.length
      ? `IMPEX is finding stores already. Before it can email them it needs: ${v.waitingFor.map((w) => w.replace(/ \(.*\)$/, "")).join(" and ")}.`
      : "IMPEX sends outreach Sunday through Friday, 9 a.m. to 4 p.m. New York time, when the queue and delivery checks are clear. A report goes out on Mondays.";
}

async function load() {
  if (!token) { $("signin").classList.remove("hidden"); $("summary").textContent = ""; return; }
  $("setup").classList.remove("hidden");
  try { show(await api("/v1/sales")); } catch (e) { $("summary").textContent = e.message; }
}

$("connect").addEventListener("click", async () => {
  try {
    const { url } = await api("/v1/sales/google", {});
    window.open(url, "_blank", "noopener") || (location.href = url);
    say("gmailMsg", "After you tap Allow, copy the address your browser ends on and paste it above.", true);
  } catch (e) { say("gmailMsg", e.message, false); }
});

$("finish").addEventListener("click", async () => {
  try {
    const v = await api("/v1/sales/google/finish", { pasted: $("pasted").value });
    $("pasted").value = "";
    show(v);
    say("gmailMsg", `Connected to ${v.gmail}.`, true);
  } catch (e) { say("gmailMsg", e.message, false); }
});

const saver = (button, input, field, msg) => $(button).addEventListener("click", async () => {
  try {
    const v = await api("/v1/sales/settings", { [field]: $(input).value });
    $(input).value = "";
    show(v);
    say(msg, "Saved.", true);
  } catch (e) { say(msg, e.message, false); }
});
saver("saveAddress", "address", "address", "addrMsg");
async function connectBrevo(useSavedKey) {
  const input = $("brevoKey");
  const key = input.value.trim();
  if (!useSavedKey && !key) { say("brevoMsg", "Paste your Brevo API key first.", false); return; }
  $("saveBrevo").disabled = $("checkBrevo").disabled = true;
  say("brevoMsg", "Checking Brevo access…", true);
  try {
    const result = useSavedKey ? await api("/v1/sales/brevo/check", {}) : await api("/v1/sales/settings", { brevoKey: key });
    if (useSavedKey) {
      $("brevoState").textContent = "✓ verified";
      $("brevoState").className = "state ok";
    } else {
      input.value = "";
      show(result);
    }
    say("brevoMsg", "Connected. IMPEX verified access to Brevo contacts and email campaigns.", true);
  } catch (e) {
    say("brevoMsg", e.message, false);
  } finally {
    $("saveBrevo").disabled = $("checkBrevo").disabled = false;
  }
}
$("saveBrevo").addEventListener("click", () => void connectBrevo(false));
$("checkBrevo").addEventListener("click", () => void connectBrevo(true));
saver("saveBrave", "braveKey", "braveKey", "braveMsg");

load();
