// The accessibility-tree check (E-739, ADR-0271): what assistive technology is given, read from the browser's own
// accessibility tree (Chrome DevTools Protocol, Accessibility.getFullAXTree) rather than guessed from the source: every
// control has an accessible name, one h1 and no skipped heading levels, the main landmarks once, pictures with a text
// alternative or marked decorative, labelled fields, nothing focusable hidden from the tree, a tab order that follows the
// reading order (a heuristic: a warning only), and a skip link. This is NOT a screen-reader pass: no NVDA, JAWS,
// VoiceOver or TalkBack was run and no person listened to the page; it does not establish WCAG conformance.
import type { Findings } from "./findings.ts";
import type { PageSession } from "./runner.ts";

export const SCREEN_READER_DISCLAIMER = "The accessibility-tree check reads what the browser gives assistive technology; it is NOT a screen-reader pass (no NVDA, JAWS, VoiceOver or TalkBack was run, no person listened to the pages) and does not replace one. It does not establish WCAG conformance.";

interface AxValue { type?: string; value?: unknown }
interface AxNode { nodeId: string; ignored?: boolean; role?: AxValue; name?: AxValue; properties?: Array<{ name: string; value: AxValue }>; backendDOMNodeId?: number; childIds?: string[]; parentId?: string }

export interface AxIssue { id: string; role: string; name: string; where: string }
export interface AxResult {
  nodes: number;
  headings: Array<{ level: number; name: string }>;
  landmarks: Record<string, number>;
  unnamed: AxIssue[];
  images: AxIssue[];
  /** Focusable elements inside an aria-hidden region or with a presentational role: reachable by keyboard, absent from the tree. */
  hiddenFocusable: Array<{ where: string; name: string }>;
  /** Places where Tab moves backwards against the reading order (up and to the left, or left on the same line). */
  tabOrderJumps: Array<{ from: string; to: string }>;
  positiveTabindex: number;
  skipLink: boolean;
  tabbables: number;
  /** nav elements in the page, shown or not (a menu collapsed behind a button at a narrow width is not missing). */
  navInDom: number;
  /** The page read out in reading order the way a screen reader announces it (role, level, name), bounded. A simulation from the tree, not a recording. */
  readout: string[];
  /** Every named link with its target, for the link-purpose check. */
  links: Array<{ name: string; url: string }>;
}

const NAMED_ROLES = new Set(["button", "link", "checkbox", "radio", "textbox", "searchbox", "combobox", "listbox", "menuitem", "menuitemcheckbox", "menuitemradio", "tab", "switch", "slider", "spinbutton", "treeitem", "option"]);
const FIELD_ROLES = new Set(["textbox", "searchbox", "combobox", "listbox", "checkbox", "radio", "switch", "slider", "spinbutton"]);
const LANDMARKS = ["main", "navigation", "banner", "contentinfo"];

// In the page: keyboard facts that the tree alone does not give.
const DOM_FACTS = String.raw`(() => {
  const shown = (e) => { const r = e.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false; for (let n = e; n && n.nodeType === 1; n = n.parentElement) { const s = getComputedStyle(n); if (s.display === 'none' || s.visibility === 'hidden') return false; } return true; };
  const rendered = (e) => { for (let n = e; n && n.nodeType === 1; n = n.parentElement) { const s = getComputedStyle(n); if (s.display === 'none' || s.visibility === 'hidden') return false; } return true; };
  const selOf = (e) => { const parts = []; for (let n = e; n && n.nodeType === 1 && parts.length < 4; n = n.parentElement) { let s = n.tagName.toLowerCase(); if (n.id) { parts.unshift(s + '#' + n.id); break; } const c = (n.getAttribute('class') || '').trim().split(/\s+/).filter(Boolean)[0]; if (c) s += '.' + c; parts.unshift(s); } return parts.join(' > '); };
  const nameOf = (e) => (e.getAttribute('aria-label') || e.innerText || e.value || e.getAttribute('title') || '').replace(/\s+/g, ' ').trim().slice(0, 50);
  const focusable = Array.from(document.querySelectorAll('a[href],area[href],button,input:not([type=hidden]),select,textarea,summary,iframe,[tabindex],[contenteditable=""],[contenteditable=true]'))
    .filter((e) => !e.disabled && !e.closest('[inert]') && e.tabIndex >= 0 && rendered(e));
  const hidden = focusable.filter((e) => e.closest('[aria-hidden="true"]') || /^(?:none|presentation)$/.test(e.getAttribute('role') || '')).slice(0, 10).map((e) => ({ where: selOf(e), name: nameOf(e) }));
  const seq = focusable.filter(shown);
  const pos = seq.filter((e) => e.tabIndex > 0).sort((a, b) => a.tabIndex - b.tabIndex);
  const order = pos.concat(seq.filter((e) => e.tabIndex === 0));
  // Where it starts: a link that wraps has one frame around all its lines, which begins at the paragraph's left edge (E-1417).
  const at = (e) => { const r = Array.from(e.getClientRects()).find((x) => x.width > 0 && x.height > 0) || e.getBoundingClientRect(); return { top: r.top + scrollY, left: r.left + scrollX, bottom: r.bottom + scrollY }; };
  const jumps = [];
  for (let i = 1; i < order.length && jumps.length < 5; i++) {
    const a = at(order[i - 1]), b = at(order[i]);
    const upLeft = b.top < a.top - 20 && b.bottom <= a.top + 4 && b.left <= a.left + 20; // fully above, not a new column to the right
    const leftSameLine = Math.abs(b.top - a.top) < 12 && b.left < a.left - 40;
    if (upLeft || leftSameLine) jumps.push({ from: nameOf(order[i - 1]) || selOf(order[i - 1]), to: nameOf(order[i]) || selOf(order[i]) });
  }
  // A skip link: one of the first three stops is a same-page link to an element that exists, worded as a skip.
  const first = focusable.filter((e) => e.tabIndex >= 0).slice(0, 3);
  const skip = first.some((e) => { const h = e.getAttribute && e.getAttribute('href'); if (!h || h[0] !== '#' || h.length < 2) return false; let t = null; try { t = document.getElementById(decodeURIComponent(h.slice(1))); } catch (x) {} return !!t && /skip|jump|main|content|inhalt|contenu|contenido|conteúdo/i.test((e.innerText || e.textContent || '') + ' ' + (e.getAttribute('aria-label') || '')); });
  return { hidden, jumps, positive: pos.length, skip, tabbables: seq.length, navInDom: document.querySelectorAll('nav,[role=navigation]').length };
})()`;

const DESCRIBE = String.raw`function () { const e = this; const parts = []; for (let n = e; n && n.nodeType === 1 && parts.length < 4; n = n.parentElement) { let s = n.tagName.toLowerCase(); if (n.id) { parts.unshift(s + '#' + n.id); break; } const c = (n.getAttribute('class') || '').trim().split(/\s+/).filter(Boolean)[0]; if (c) s += '.' + c; parts.unshift(s); } const src = e.getAttribute && (e.getAttribute('src') || e.getAttribute('href')); return parts.join(' > ') + (src ? ' (' + String(src).slice(0, 60) + ')' : ''); }`;

async function whereOf(p: PageSession, backend: number | undefined): Promise<string> {
  if (!backend) return "";
  try {
    const r = await p.cdp.send("DOM.resolveNode", { backendNodeId: backend }, 5000);
    const id = r.object?.objectId as string | undefined;
    if (!id) return "";
    const d = await p.cdp.send("Runtime.callFunctionOn", { objectId: id, functionDeclaration: DESCRIBE, returnByValue: true }, 5000);
    return String(d.result?.value ?? "");
  } catch { return ""; }
}

/** Read the page's accessibility tree (the page must be loaded) and the keyboard facts. */
const ANNOUNCE: Record<string, string> = { link: "link", button: "button", textbox: "edit text", searchbox: "search edit text", combobox: "combo box", checkbox: "check box", radio: "radio button", switch: "switch", slider: "slider", spinbutton: "spin button", tab: "tab", menuitem: "menu item", image: "graphic", img: "graphic" };
const LANDMARK_SAY: Record<string, string> = { banner: "banner landmark", navigation: "navigation landmark", main: "main landmark", contentinfo: "content info landmark", complementary: "complementary landmark", search: "search landmark", form: "form", region: "region" };

/** The tree in reading order, as announcements. Named controls are read once (their text is their name), never twice. */
export function readoutOf(nodes: AxNode[]): { readout: string[]; links: Array<{ name: string; url: string }> } {
  const byId = new Map(nodes.map((n) => [n.nodeId, n]));
  const role = (n: AxNode) => String(n.role?.value ?? "");
  const name = (n: AxNode) => String(n.name?.value ?? "").replace(/\s+/g, " ").trim();
  const prop = (n: AxNode, k: string) => n.properties?.find((x) => x.name === k)?.value?.value;
  const out: string[] = []; const links: Array<{ name: string; url: string }> = [];
  const say = (t: string) => { if (out.length < 250) out.push(t.slice(0, 140)); };
  const visit = (n: AxNode, depth: number): void => {
    if (depth > 60 || out.length >= 250) return;
    const r = role(n); const nm = name(n);
    if (!n.ignored) {
      if (r === "heading") { say(`heading, level ${Number(prop(n, "level") ?? 2)}, ${nm || "(no name)"}`); return; }
      if (ANNOUNCE[r]) {
        const state = [prop(n, "required") === true ? "required" : "", prop(n, "checked") === "true" ? "checked" : "", prop(n, "disabled") === true ? "unavailable" : ""].filter(Boolean).join(", ");
        say(`${ANNOUNCE[r]}, ${nm || "(no name)"}${state ? `, ${state}` : ""}`);
        if (r === "link" && nm) links.push({ name: nm, url: String(prop(n, "url") ?? "") });
        return;
      }
      if (LANDMARK_SAY[r] && (r !== "region" && r !== "form" || nm)) say(`${LANDMARK_SAY[r]}${nm ? `, ${nm}` : ""}`);
      else if (r === "list") say(`list, ${(n.childIds ?? []).length} item${(n.childIds ?? []).length === 1 ? "" : "s"}`);
      else if (r === "StaticText" && nm) { const last = out[out.length - 1]; if (last && last.startsWith("text, ") && last.length + nm.length < 130) out[out.length - 1] = `${last} ${nm}`; else say(`text, ${nm}`); return; }
    }
    for (const id of n.childIds ?? []) { const c = byId.get(id); if (c) visit(c, depth + 1); }
  };
  const roots = nodes.filter((n) => !n.parentId || !byId.has(n.parentId));
  for (const r of roots) visit(r, 0);
  return { readout: out, links };
}

const GENERIC_LINK = /^(?:click here|here|read more|more|learn more|more info|details|link|this|this link|continue)$/i;

export async function axAudit(p: PageSession): Promise<AxResult> {
  await p.cdp.send("DOM.enable", {}, 10_000).catch(() => {});
  await p.cdp.send("Accessibility.enable", {}, 10_000);
  const tree = await p.cdp.send("Accessibility.getFullAXTree", {}, 30_000) as { nodes: AxNode[] };
  const nodes = tree.nodes ?? [];
  const role = (n: AxNode) => String(n.role?.value ?? "");
  const name = (n: AxNode) => String(n.name?.value ?? "").trim();
  const prop = (n: AxNode, k: string) => n.properties?.find((x) => x.name === k)?.value?.value;
  const live = nodes.filter((n) => !n.ignored);
  const headings = live.filter((n) => role(n) === "heading").map((n) => ({ level: Number(prop(n, "level") ?? 2), name: name(n).slice(0, 60) }));
  const landmarks: Record<string, number> = {};
  for (const l of LANDMARKS) landmarks[l] = live.filter((n) => role(n) === l).length;
  const unnamed: AxIssue[] = [], images: AxIssue[] = [];
  for (const n of live) {
    const r = role(n);
    if (NAMED_ROLES.has(r) && !name(n) && unnamed.length < 12) unnamed.push({ id: n.nodeId, role: r, name: "", where: await whereOf(p, n.backendDOMNodeId) });
    if ((r === "image" || r === "img") && !name(n) && images.length < 12) images.push({ id: n.nodeId, role: r, name: "", where: await whereOf(p, n.backendDOMNodeId) });
  }
  const { readout, links } = readoutOf(nodes);
  const facts = await p.evaluate<{ hidden: Array<{ where: string; name: string }>; jumps: Array<{ from: string; to: string }>; positive: number; skip: boolean; tabbables: number; navInDom: number }>(DOM_FACTS);
  return { nodes: nodes.length, headings, landmarks, unnamed, images, hiddenFocusable: facts.hidden, tabOrderJumps: facts.jumps, positiveTabindex: facts.positive, skipLink: facts.skip, tabbables: facts.tabbables, navInDom: facts.navInDom, readout, links };
}

/** The static check's finding for the same problem: when it already reported it on this page, the tree check does not repeat it. */
const SAME_AS: Record<string, string> = { "ax-h1-missing": "h1-missing", "ax-h1-many": "h1-many", "ax-heading-skip": "heading-skip", "ax-landmark-main": "landmark-main", "ax-img-name": "img-alt", "ax-field-name": "field-label", "ax-link-name": "link-name", "ax-button-name": "button-name", "ax-tabindex": "tabindex-positive" };

/** Findings from one page's tree. `already` holds the static check's finding ids on this page. */
export function axFindings(r: AxResult, page: string, out: Findings, o: { already?: Set<string>; viewport?: string; isApp?: boolean } = {}): void {
  const add = (f: { id: string; severity: "major" | "minor"; message: string; where?: string | undefined; fix: string }) => {
    const twin = SAME_AS[f.id];
    if (twin && o.already?.has(twin)) return;
    out.add({ ...f, category: "a11y", page, ...(o.viewport ? { viewport: o.viewport } : {}) });
  };
  for (const u of r.unnamed) {
    const kind = FIELD_ROLES.has(u.role) ? "field" : u.role === "link" ? "link" : "button";
    add({ id: `ax-${kind}-name`, severity: "major", message: `A ${u.role} has no accessible name in the browser's accessibility tree: a screen reader announces only "${u.role}".`, where: u.where, fix: kind === "field" ? "Give the field a <label for=...> (or aria-label / aria-labelledby)." : "Give it visible text, or aria-label for an icon-only control; an image inside needs alt text." });
  }
  for (const im of r.images) add({ id: "ax-img-name", severity: "major", message: "A picture has no text alternative in the accessibility tree and is not marked decorative.", where: im.where, fix: 'Say what it shows with alt="..." (or aria-label on an svg with role="img"); use alt="" or aria-hidden="true" only for decoration.' });
  const h1 = r.headings.filter((h) => h.level === 1).length;
  if (h1 === 0) add({ id: "ax-h1-missing", severity: "major", message: "The accessibility tree has no level-1 heading: a screen-reader user cannot find what the page is about.", fix: "Give the page one <h1> (visible, not hidden)." });
  else if (h1 > 1 && !o.isApp) add({ id: "ax-h1-many", severity: "minor", message: `The accessibility tree has ${h1} level-1 headings.`, fix: "Keep one h1 per page; make the others h2." });
  for (let i = 1; i < r.headings.length; i++) {
    const a = r.headings[i - 1]!, b = r.headings[i]!;
    if (b.level > a.level + 1) { add({ id: "ax-heading-skip", severity: "minor", message: `The heading "${b.name}" is level ${b.level} right after level ${a.level}: a level is skipped.`, fix: `Use h${a.level + 1}, or style the heading instead of choosing its level by size.` }); break; }
  }
  if (r.landmarks.main === 0) add({ id: "ax-landmark-main", severity: "major", message: "No main landmark in the accessibility tree: screen-reader users cannot jump to the content.", fix: "Wrap the main content in <main>." });
  else if ((r.landmarks.main ?? 0) > 1) add({ id: "ax-landmark-main-many", severity: "minor", message: `${r.landmarks.main} main landmarks: there should be one.`, fix: "Keep one <main> per page." });
  if (r.landmarks.banner === 0) add({ id: "ax-landmark-banner", severity: "minor", message: "No banner landmark (a page-level <header>).", fix: "Put the site name and menu in a <header> outside <main>." });
  if ((r.landmarks.banner ?? 0) > 1) add({ id: "ax-landmark-banner", severity: "minor", message: `${r.landmarks.banner} banner landmarks: there should be one.`, fix: "Keep one page-level <header>; headers inside sections or articles are not banners." });
  if (r.landmarks.contentinfo === 0) add({ id: "ax-landmark-contentinfo", severity: "minor", message: "No contentinfo landmark (a page-level <footer>).", fix: "Put the footer in a <footer> outside <main>." });
  if ((r.landmarks.contentinfo ?? 0) > 1) add({ id: "ax-landmark-contentinfo", severity: "minor", message: `${r.landmarks.contentinfo} contentinfo landmarks: there should be one.`, fix: "Keep one page-level <footer>." });
  if (r.landmarks.navigation === 0 && r.navInDom === 0 && r.tabbables >= 4) add({ id: "ax-landmark-nav", severity: "minor", message: "No navigation landmark although the page has several links.", fix: 'Put the menu in <nav aria-label="Main">.' });
  // Links read out of context (a screen-reader user lists the page's links): "click here", or one name for different places.
  const plain = (n: string): string => n.replace(/[\s.,;:!?…→»›>←«‹<\-–—|]+$/u, "").replace(/^[\s←«‹<→»›>\-–—|]+/u, "").trim();
  const sameUrl = (u: string): string => u.replace(/#.*$/, "").replace(/(?:^|\/)index\.html?$/i, "/").replace(/(.)\/+$/, "$1");
  const vague = [...new Set(r.links.filter((l) => GENERIC_LINK.test(plain(l.name))).map((l) => l.name))];
  const targets = new Map<string, Set<string>>();
  for (const l of r.links) { const set = targets.get(l.name.toLowerCase()) ?? new Set<string>(); set.add(sameUrl(l.url)); targets.set(l.name.toLowerCase(), set); }
  const same = [...targets].filter(([, u]) => u.size > 1).map(([n]) => n);
  if (vague.length || same.length) {
    const names = [...new Set([...vague, ...same])].slice(0, 4).map((n) => `"${n}"`).join(", ");
    add({ id: "ax-link-purpose", severity: "minor", message: `Links that say nothing out of context, or one name for different places: ${names}. A screen-reader user who lists the page's links hears only these words.`, fix: "Say where each link goes in its own words (\"Rye bread details\", \"Opening hours\"), or add a hidden or aria-label text that does." });
  }
  for (const h of r.hiddenFocusable.slice(0, 3)) add({ id: "ax-hidden-focusable", severity: "major", message: `"${h.name || h.where}" can be reached with Tab but is hidden from the accessibility tree (aria-hidden or a presentational role): a screen-reader user lands on something that is not announced.`, where: h.where, fix: 'Remove aria-hidden from regions that hold controls, or take the controls out of the tab order (tabindex="-1", hidden or inert) while the region is hidden.' });
  if (r.positiveTabindex) add({ id: "ax-tabindex", severity: "minor", message: `${r.positiveTabindex} element(s) use a positive tabindex, which reorders the keyboard path.`, fix: 'Use tabindex="0" or none, and order the HTML in reading order.' });
  if (r.tabOrderJumps.length) add({ id: "ax-tab-order", severity: "minor", message: `The keyboard order may not follow the reading order (a heuristic, check by hand): Tab goes from "${r.tabOrderJumps[0]!.from}" back to "${r.tabOrderJumps[0]!.to}"${r.tabOrderJumps.length > 1 ? ` and ${r.tabOrderJumps.length - 1} more` : ""}.`, fix: "Order the HTML as it is read; avoid CSS order, row-reverse and positioning that move controls away from their place in the source." });
  if (!r.skipLink && r.tabbables >= 4) add({ id: "ax-skip-link", severity: "minor", message: "No skip link: keyboard users must Tab through the whole header on every page.", fix: 'Make the first focusable element <a class="skip-link" href="#main">Skip to content</a>, visible when focused.' });
}
