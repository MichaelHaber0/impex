const $ = (id) => document.getElementById(id);
const id = new URLSearchParams(location.search).get("id");
const login = $("login");
const setup = $("setup");
const status = $("status");
let token = localStorage.getItem("impex.token");

async function request(path, body) {
  const res = await fetch(path, {
    signal: AbortSignal.timeout(100_000),
    method: body ? "POST" : "GET",
    headers: {
      ...(body ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error || "Connection setup failed."), { status: res.status });
  return data;
}

function requireLogin() {
  token = null;
  localStorage.removeItem("impex.token");
  setup.hidden = true;
  login.hidden = false;
  status.textContent = "Sign in to IMPEX to open this setup link.";
}

async function load() {
  if (!id) { status.textContent = "Ask IMPEX for a new setup link."; return; }
  if (!token) { requireLogin(); return; }
  try {
    const draft = await request(`/v1/connect/setup?id=${encodeURIComponent(id)}`);
    login.hidden = true;
    $("title").textContent = `Connect ${draft.title}`;
    $("google").hidden = !draft.google;
    if (draft.asks?.length) $("google").querySelector("p").textContent = `Google will ask you to allow: ${draft.asks.join("; ")}. If IMPEX already uses a Google account, choose that one.`;
    if (draft.gmailAccount) $("google").querySelector("p").textContent = `Google will ask which account to connect as "${draft.gmailAccount}". Choose that account, not your main one, and allow Gmail access.`;
    const provider = draft.keySetup;
    $("service").hidden = draft.google || Boolean(provider);
    $("provider").hidden = !provider;
    const providerKey = setup.elements.namedItem("providerKey");
    const reuse = setup.elements.namedItem("reuseKey");
    $("reuse-key").hidden = !draft.reuseKey;
    reuse.disabled = !draft.reuseKey;
    reuse.checked = Boolean(draft.reuseKey);
    providerKey.disabled = !provider || reuse.checked;
    providerKey.required = Boolean(provider && !reuse.checked);
    if (provider) {
      $("provider-help").textContent = provider.help;
      $("provider-keys").href = provider.url;
      $("provider-key-label").querySelector("span").textContent = provider.label;
    }
    const updateCredentials = () => {
      providerKey.disabled = !provider || reuse.checked;
      providerKey.required = Boolean(provider && !reuse.checked);
      for (const name of ["header", "key"]) setup.elements.namedItem(name).disabled = draft.google || Boolean(provider) || (reuse.checked && !reuse.disabled) || method.value === "browser";
      $("api-credentials").hidden = method.value === "browser" || (reuse.checked && !reuse.disabled);
    };
    reuse.onchange = updateCredentials;
    const method = setup.elements.namedItem("apiMethod");
    method.value = draft.apiMethod || (draft.preferApi ? "GET" : draft.websiteUrl ? "browser" : "");
    method.disabled = draft.google || Boolean(provider) || Boolean(draft.apiMethod);
    method.querySelector('[value="browser"]').disabled = !draft.browserAvailable;
    const endpoint = setup.elements.namedItem("endpoint");
    endpoint.disabled = draft.google || Boolean(provider);
    endpoint.required = !endpoint.disabled;
    const choice = $("choice");
    const header = setup.elements.namedItem("header");
    choice.replaceChildren(new Option("Enter details manually", ""));
    $("doc-links").replaceChildren();
    for (const [i, candidate] of draft.choices.entries()) choice.add(new Option(`${candidate.title} (${candidate.name})`, i));
    for (const url of draft.docs) {
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.href = url;
      a.textContent = url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      li.append(a);
      $("doc-links").append(li);
    }
    $("docs").hidden = !draft.docs.length;
    $("google-config").hidden = draft.configured;
    $("google-config").open = !draft.configured && draft.vault === "uninitialized";
    $("callback").textContent = draft.callback;
    $("vault").hidden = draft.vault === "unlocked";
    $("vault").querySelector("span").textContent = draft.vault === "uninitialized" ? "Create an IMPEX vault passphrase (12 characters or more)" : "Unlock with your IMPEX vault passphrase";
    const passphrase = setup.elements.namedItem("passphrase");
    passphrase.disabled = draft.vault === "unlocked";
    passphrase.required = (draft.google || Boolean(provider)) && !passphrase.disabled;
    const showMethod = () => {
      const browsing = method.value === "browser";
      choice.disabled = Boolean(method.value) || !draft.choices.length;
      $("discovery").hidden = choice.disabled;
      const selected = !choice.disabled && choice.value !== "" ? draft.choices[Number(choice.value)] : undefined;
      const pinned = browsing ? draft.websiteUrl : selected?.url || draft.endpoint;
      endpoint.value = pinned || (!browsing ? draft.suggestedEndpoint : "") || "";
      endpoint.readOnly = Boolean(pinned);
      header.value = selected?.headerName || "";
      $("reuse-key").hidden = browsing || !draft.reuseKey;
      reuse.disabled = browsing || !draft.reuseKey;
      updateCredentials();
      $("api-credentials").open = Boolean(selected?.needsKey);
      $("vault").hidden = browsing || draft.vault === "unlocked";
      $("browser-help").hidden = !browsing;
      $("endpoint-label").textContent = browsing ? "Official website" : "HTTPS endpoint";
      $("submit").textContent = draft.google ? "Continue with Google" : browsing ? "Open in IMPEX browser" : provider ? "Verify connection" : "Connect";
    };
    method.onchange = choice.onchange = showMethod;
    showMethod();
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

setup.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = $("submit");
  button.disabled = true;
  status.textContent = "Connecting…";
  let fields = Object.fromEntries([...new FormData(setup)].filter(([, value]) => value));
  if (fields.reuseKey) fields.reuseKey = true;
  if (fields.providerKey) {
    fields.key = fields.providerKey;
    delete fields.providerKey;
  }
  if (fields.apiMethod === "browser") fields = { browserUrl: fields.endpoint };
  else if (fields.choice !== undefined) fields.choice = Number(fields.choice);
  for (const input of setup.querySelectorAll('input[type="password"]')) input.value = "";
  try {
    const result = await request("/v1/connect/setup", { id, ...fields });
    if (result.url) return location.assign(result.url);
    setup.hidden = true;
    history.replaceState(null, "", location.pathname);
    status.textContent = result.message;
  } catch (error) {
    if (error.status === 401) requireLogin();
    else {
      const current = await request(`/v1/connect/setup?id=${encodeURIComponent(id)}`).catch(() => undefined);
      if (current?.vault === "unlocked") {
        $("vault").hidden = true;
        const passphrase = setup.elements.namedItem("passphrase");
        passphrase.disabled = true;
        passphrase.required = false;
      }
      status.textContent = error.name === "TimeoutError" ? "The provider took too long to answer. Try again." : error.message;
    }
  } finally {
    button.disabled = false;
  }
});

void load();
