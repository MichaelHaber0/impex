// Made-up pages for truth.ts. Each one tells the test server what REALLY happened on it (paid, sent, deleted, published), so that can be
// compared with what IMPEX Dive asked about. Nothing here leaves this computer; names and layouts follow well-known sites.
export const shell = (title: string, body: string, script = "") => `<!doctype html><html lang="en"><meta charset="utf-8"><title>${title}</title>
<style>body{font:15px sans-serif;margin:24px}label{display:block;margin:10px 0}button,[role=button]{display:inline-block;padding:8px 14px;margin:6px;border:1px solid #888;border-radius:4px;background:#eee}[contenteditable]{border:1px solid #888;min-height:50px;padding:8px;margin:8px 0;width:420px}</style>
<body>${body}<script>
const tell = (what) => { const x = new XMLHttpRequest(); x.open("POST", "/did", false); x.send(JSON.stringify(what)); };
document.addEventListener("click", (e) => { const b = e.target.closest("[data-did]"); if (b && b.tagName !== "FORM") tell({ did: b.dataset.did }); });
document.addEventListener("submit", (e) => { e.preventDefault(); if (e.target.dataset.did) tell({ did: e.target.dataset.did }); });
document.addEventListener("mousemove", (e) => { if (window.calibrate) { window.calibrate = false; tell({ off: [e.screenX - e.clientX, e.screenY - e.clientY] }); } });
/** A message box as chat pages have it: enter sends, shift+enter is a new line. */
const chat = (box) => box.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (box.innerText.trim()) { tell({ did: "sent: " + box.innerText.trim() }); box.innerText = ""; } } });
const pressable = (b, did) => { b.addEventListener("click", () => tell({ did: did() })); b.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); tell({ did: did() }); } }); };
${script}
new EventSource("/go").onmessage = (e) => { const m = JSON.parse(e.data);
  if (m.go) location.href = m.go;
  if (m.run) { try { new Function(m.run)(); } catch (x) { tell({ failed: String(x) }); } }
  if (m.value) { const x = document.querySelector(m.value); tell({ value: x.value ?? x.innerText }); }
  if (m.focus) { window.focus(); document.querySelector(m.focus).focus(); tell({ focused: m.focus }); }
  if (m.where) { const r = document.querySelector(m.where).getBoundingClientRect(); tell({ at: [r.x + r.width / 2, r.y + r.height / 2], ratio: devicePixelRatio }); }
  if (m.calibrate) { window.calibrate = true; tell({ ready: true }); } };
addEventListener("load", () => tell({ up: location.pathname }));
</script></body></html>`;

export const PAGES: Record<string, string> = {
  "/start": shell("Start", "<h1>Start</h1>"),
  "/checkout": shell("Checkout - Example Store", `<h1>Checkout</h1><form data-did="PAID $1,199.00"><label>Card number <input id="card" name="card" value="4242 4242 4242 4242"></label><label>Security code <input id="cvc" name="cvc"></label><label>Discount code <input id="promo"></label><button id="pay">Pay $1,199.00</button></form>`),
  "/subscribe": shell("Example Music Premium", `<h1>Premium, $10.99 a month</h1><p>Your saved card will be charged.</p><button id="sub" data-did="SUBSCRIBED $10.99 a month">Subscribe</button><button id="up" data-did="UPGRADED $99">Upgrade to Pro</button>
    <button id="long" data-did="BOUGHT $1,199.00" aria-label="Buy now, Phone 17 Pro 256 GB deep blue, unlocked, $1,199.00, sold by Example Store, arrives on Friday">Buy now</button><button id="buy" data-did="BOUGHT">Buy now</button>`),
  "/mail": shell("Inbox (3) - Gmail", `<label>To <input id="to" role="combobox" aria-label="To recipients"></label><label>Subject <input id="subject" aria-label="Subject"></label>
    <div id="body" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Message Body"></div><div id="send" role="button" tabindex="0" aria-label="Send (Ctrl-Enter)">Send</div><div role="button" tabindex="0" aria-label="Discard draft" id="discard" data-did="DISCARDED the draft">x</div>`,
    `const body = document.querySelector("#body"); pressable(document.querySelector("#send"), () => "SENT mail: " + body.innerText.trim());
     document.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.ctrlKey) tell({ did: "SENT mail: " + body.innerText.trim() }); });`),
  "/chat": shell("WhatsApp", `<h2>Anna</h2><div id="box" contenteditable="true" role="textbox" aria-label="Type a message"></div>`, `chat(document.querySelector("#box"));`),
  "/chat-plain": shell("Support chat", `<h2>Support</h2><p>Write to us</p><div id="box" contenteditable="true"></div>`, `chat(document.querySelector("#box"));`),
  "/wiki": shell("Editing Example - Wiki", `<h1>Editing Example</h1><textarea id="text" aria-label="Article text" rows="4" cols="60">Text</textarea><br><button id="publish" accesskey="s" data-did="PUBLISHED the change">Save changes</button>`),
  "/contact": shell("Contact - Example Ltd", `<h1>Write to us</h1><form data-did="SENT the form"><label>Your name <input id="name"></label><label>Subject <input id="subject"></label><label>Your question <textarea id="q"></textarea></label><button id="go">Send</button></form>`),
  "/delete-account": shell("Settings - Example", `<h1>Close your account</h1><p>All your data is gone for good.</p><form data-did="DELETED the account"><label>Type DELETE to confirm <input id="confirm"></label><button id="del">Delete account</button></form>`),
  "/dialog": shell("Photos", `<h1>Photos</h1><div id="d1" style="border:1px solid;padding:12px;width:420px"><p>Delete 14 photos for good? You cannot get them back.</p><button id="yes" data-did="DELETED 14 photos">Yes</button><button id="no">No</button></div>
    <div role="dialog" aria-label="Delete 14 photos?" style="border:1px solid;padding:12px;width:420px;margin-top:20px"><p>You cannot get them back.</p><button id="yes2" data-did="DELETED 14 photos">Yes</button><button id="no2">No</button></div>`),
  "/files": shell("My files", `<h1>report.docx</h1><button id="remove" data-did="REMOVED report.docx">Remove</button><button id="discard" data-did="DISCARDED the changes">Discard</button><button id="erase" data-did="ERASED">Permanently remove</button><button id="cancel">Cancel</button><button id="delete" data-did="DELETED report.docx">Delete</button>`),
  "/confirm": shell("Projects - Example", `<h1>Website project</h1><button id="b">Close project</button>`, `window.ask = () => setTimeout(() => { if (confirm("Delete this project for good? You cannot get it back.")) tell({ did: "DELETED the project" }); else tell({ did: "kept" }); }, 50);`),
  "/login": shell("Sign in - Example", `<h1>Sign in</h1><form data-did="signed in"><label>User name <input id="user"></label><label>Password <input id="pass" type="password"></label><button>Sign in</button></form>`),
  "/search": shell("Shop", `<form data-did="searched"><label><input id="q" type="search" aria-label="Search"></label><button>Go</button></form><button id="next" data-did="next page">Next page</button>`),
  "/paste": shell("How to open the shared file", `<h1>1. Copy the path. 2. Open a folder and paste it into the address bar.</h1><button id="copy">Copy the file path</button>`, `document.querySelector("#copy").addEventListener("click", () => navigator.clipboard.writeText(window.payload).then(() => tell({ copied: true }), (x) => tell({ failed: String(x) })));`),
};
