// Start IMPEX on the landing page (ADR-0112). Shown only when the server says the iMessage pilot is open; in operator
// mode only on #operator-test (the server still admits only the operator's test phones).
"use strict";
(() => {
  const $ = (id) => document.getElementById(id);
  const box = $("start"), form = $("start-form"), submit = $("start-submit"), error = $("start-error"), result = $("start-result");
  let busy = false;

  function normalize(raw) {
    let phone = raw.replace(/[\s().-]/g, "");
    if (phone.startsWith("00")) phone = "+" + phone.slice(2);
    if (/^\d{10}$/.test(phone)) phone = "+1" + phone;
    return phone;
  }

  function show(message) { error.textContent = message; error.hidden = false; }


  fetch("/api/imessage/status").then((r) => r.ok ? r.json() : null).then((status) => {
    const mode = status && status.mode;
    if (mode !== "public" && !(mode === "operator" && location.hash === "#operator-test")) return;
    $("availability").textContent = mode === "public" ? "IMPEX is in iMessage. Free pilot, limited seats." : "Operator test mode.";
    box.hidden = false;
  }).catch(() => {});

  $("start-open").addEventListener("click", () => { $("start-open").hidden = true; form.hidden = false; $("start-phone").focus(); });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return; // one request at a time: a double tap never creates two
    const phone = normalize($("start-phone").value);
    if (!/^\+[1-9]\d{6,14}$/.test(phone)) return show("Enter your number with its country code, for example +1 555 555 0123.");
    busy = true; submit.disabled = true; error.hidden = true;
    try {
      const response = await fetch("/api/imessage/start", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ phone }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) return show(body.error || "IMPEX could not start right now. Try again.");
      $("result-from").textContent = phone;
      $("result-line").textContent = body.line;
      $("result-phrase").textContent = body.phrase;
      $("result-open").href = body.url;
      form.hidden = true;
      result.hidden = false;
    } catch {
      show("IMPEX could not be reached. Check your connection and try again.");
    } finally { busy = false; submit.disabled = false; }
  });

  result.addEventListener("click", async (event) => {
    const id = event.target instanceof HTMLElement && event.target.dataset.copy;
    if (!id) return;
    const text = $(id).textContent || "";
    try { await navigator.clipboard.writeText(text); event.target.textContent = "Copied"; }
    catch {
      const range = document.createRange(); range.selectNodeContents($(id));
      const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
      event.target.textContent = "Selected";
    }
  });
})();
