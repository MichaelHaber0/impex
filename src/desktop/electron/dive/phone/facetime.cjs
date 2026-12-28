// Joins a FaceTime link on Apple's own page as "IMPEX" (ADR-0457): reads where the page is, and says where to type or click next. Apple's
// labels are asked for in English. What the page's scripts can see is not touched; no Electron in here, for the tests.
"use strict";

/** Run in the page, apart from its own scripts. */
function look() {
  const text = (e) => (e.innerText ?? "").replace(/\s+/g, " ").trim();
  const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom <= innerHeight && r.right <= innerWidth && r.x >= 0 && r.y >= 0; };
  const middle = (e) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; };
  const buttons = [...document.querySelectorAll("button, [role=button], ui-button")].filter(seen);
  const button = (...names) => { const b = buttons.find((e) => names.includes(text(e))) ?? buttons.find((e) => names.includes(e.getAttribute("aria-label") ?? "")); return b && middle(b); };
  const name = document.getElementById("name-entry");
  return {
    all: document.body ? text(document.body).slice(0, 4000) : "",
    name: name && seen(name) ? { ...middle(name), value: name.value } : undefined,
    proceed: button("Continue"), join: button("Join"), leave: button("Leave"), unmute: button("Unmute"),
  };
}

const ERRORS = [
  [/This call is not available/i, "Apple says this FaceTime link does not work any more. Make a new one and text it to me.", true],
  [/Request Declined|can.t be joined at this time/i, "The request to join was declined."],
  [/This browser is not supported|Software Update Needed/i, "Apple's page does not work with this version of IMPEX any more. Use \"Show it here\" instead."],
  [/Something went wrong/i, "Apple's page had a problem."],
];
/** One look at the page → what it is at, and what to do next. */
function next(page) {
  for (const [sign, why, bad = false] of ERRORS) if (sign.test(page.all)) return { at: "failed", why, bad };
  if (page.name) return page.name.value ? (page.proceed ? { at: "opening", click: page.proceed } : { at: "opening" }) : { at: "opening", type: page.name };
  if (page.leave) return /Waiting to be let in/i.test(page.all) ? { at: "waiting" } : /Connecting…/.test(page.all) ? { at: "connecting" } : page.unmute ? { at: "joined", click: page.unmute } : { at: "joined" };
  if (page.join) return { at: "ready", click: page.join };
  return { at: "opening" };
}

module.exports = { look, next };
