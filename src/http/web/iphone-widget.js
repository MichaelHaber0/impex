const byId = (id) => document.getElementById(id);
const copyScript = byId("copy-script");
const scriptText = byId("script-text");
const scriptStatus = byId("script-status");
const pairStatus = byId("pair-status");
const pairControls = byId("pair-controls");
const codeControls = byId("code-controls");
const newCode = byId("new-code");
const revoke = byId("revoke");
const code = byId("pairing-code");

async function copy(field, status, name) {
  try {
    await navigator.clipboard.writeText(field.value);
    status.textContent = `${name} copied.`;
  } catch {
    if (field === code) field.type = "text";
    field.hidden = false;
    field.focus();
    field.select();
    status.textContent = `Touch and hold the selected ${name.toLowerCase()} and tap Copy.`;
  }
}

copyScript.onclick = () => copy(scriptText, scriptStatus, "Script");
byId("copy-code").onclick = () => copy(code, pairStatus, "Pairing code");
try {
  const response = await fetch("/iphone-widget.script.js?v=2");
  if (!response.ok) throw new Error();
  scriptText.value = await response.text();
  copyScript.disabled = false;
} catch {
  scriptStatus.textContent = "Couldn’t load the script. Reload this page to try again.";
}

let token;
try { token = localStorage.getItem("impex.token"); } catch { /* storage unavailable */ }

function promptSignIn() {
  pairControls.hidden = true;
  codeControls.hidden = true;
  byId("sign-in").hidden = false;
  pairStatus.textContent = "Sign in, then open iPhone widget from Scheduled.";
}

async function pairing(method = "GET") {
  const response = await fetch("/v1/widget/pairing", { method, headers: { authorization: `Bearer ${token}` } });
  if (response.status === 401) {
    promptSignIn();
    return;
  }
  if (!response.ok) throw new Error();
  return response.json();
}

function updateControls(paired) {
  newCode.textContent = paired ? "Create a new pairing code" : "Create pairing code";
  revoke.hidden = !paired;
}

async function changePairing(method) {
  newCode.disabled = true;
  revoke.disabled = true;
  try {
    const result = await pairing(method);
    if (!result) return;
    code.hidden = true;
    code.type = "password";
    code.value = result.key ? `${location.origin}#${result.key}` : "";
    codeControls.hidden = !result.key;
    updateControls(Boolean(result.key));
    pairStatus.textContent = result.key ? "Copy the code and paste it into Scriptable." : "Widget disconnected.";
  } catch {
    pairStatus.textContent = "Couldn’t update the pairing. Try again in a moment.";
  } finally {
    newCode.disabled = false;
    revoke.disabled = false;
  }
}

newCode.onclick = () => {
  if (revoke.hidden || confirm("Creating a new code disconnects the previous pairing. Continue?")) changePairing("POST");
};
revoke.onclick = () => {
  if (confirm("Disconnect the iPhone reminders widget?")) changePairing("DELETE");
};

if (!token) promptSignIn();
else if (location.protocol !== "https:") pairStatus.textContent = "Open IMPEX over HTTPS to create a pairing code.";
else {
  try {
    const result = await pairing();
    if (result) {
      updateControls(result.paired);
      pairControls.hidden = false;
    }
  } catch {
    pairStatus.textContent = "Couldn’t reach IMPEX. Reload to try again.";
  }
}
