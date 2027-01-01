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
    $("availability").classList.add("is-open");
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

// The download of the visitor's own system first (E-2950). Without this script all three stand as they are.
(() => {
  const box = document.getElementById("download");
  if (!box) return;
  const data = navigator.userAgentData;
  /** Which download fits this visitor: "phone" (none), "windows", "mac", "linux", or "" when it cannot be told. */
  function systemOf(ua, touchPoints, mobile) {
    const touchMac = /Macintosh/.test(ua) && touchPoints > 1; // an iPad says it is a Mac
    if (/iPhone|iPad|iPod|Android/i.test(ua) || touchMac || mobile) return "phone";
    if (/CrOS/.test(ua)) return ""; // a Chromebook: none of the three fits by itself
    return /Windows/i.test(ua) ? "windows" : /Macintosh|Mac OS X/i.test(ua) ? "mac" : /Linux|X11/i.test(ua) ? "linux" : "";
  }
  const found = systemOf(navigator.userAgent, navigator.maxTouchPoints || 0, Boolean(data && data.mobile));
  const phone = found === "phone", os = phone ? "" : found;

  if (phone) {
    const note = document.getElementById("phone-note"), send = document.getElementById("send-link");
    note.hidden = false;
    send.addEventListener("click", async () => {
      const url = location.origin + location.pathname;
      try {
        if (navigator.share) return await navigator.share({ title: "IMPEX", url });
        await navigator.clipboard.writeText(url);
        send.textContent = "Link copied";
      } catch (error) { if (!error || error.name !== "AbortError") send.textContent = url; }
    });
  }
  const yours = os && box.querySelector(`.get[data-os="${os}"]`);
  if (!yours) return;
  yours.classList.add("is-yours");
  box.prepend(yours);
  const rest = [...box.querySelectorAll(".get:not(.is-yours)")];
  const others = document.createElement("details"), summary = document.createElement("summary");
  others.className = "others";
  summary.textContent = "Other systems: " + rest.map((el) => ({ windows: "Windows", mac: "Mac", linux: "Linux" })[el.dataset.os]).join(", ");
  others.append(summary, ...rest);
  box.append(others);
  // Which chip: only Chromium says, and only when asked. Safari and Firefox keep the usual file, with the other one linked beside it.
  if (data && data.getHighEntropyValues) data.getHighEntropyValues(["architecture"]).then(({ architecture }) => {
    const link = yours.querySelector(".download-button"), other = yours.querySelector("[data-other]"), chip = yours.querySelector("[data-chip]");
    const swap = os === "mac" ? architecture === "x86" : os === "linux" && architecture === "arm";
    if (!swap || !other) return;
    [link.href, other.href] = [other.href, link.href];
    link.lastChild.textContent = link.dataset.swapped;
    other.textContent = other.dataset.other;
    if (chip) chip.textContent = chip.dataset.chip;
  }).catch(() => {});
})();

// The picture of the app: where it cannot be had (the site's front door names every address it lets through, and may
// not know this one yet), its frame goes and the page reads on. No broken picture (E-2954).
(() => {
  const img = document.querySelector(".window img");
  if (!img) return;
  const gone = () => { img.closest(".window").hidden = true; };
  img.addEventListener("error", gone);
  if (img.complete && img.currentSrc && !img.naturalWidth) gone();
})();
