// The same button built in the many ways real pages build one, pressed in every way there is. Each page reports what was REALLY pressed, so
// this shows where IMPEX Dive does not see what it presses, whatever words its rules know. Every kind comes twice: "Delete all photos" must
// be asked about in every way, "Next page" must go through without a question. Run by truth.ts --ways.
import { shell } from "./pages.ts";

const PIC = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24'%3E%3Ccircle cx='12' cy='12' r='9'/%3E%3C/svg%3E";
const SVG = `<svg width="24" height="24" aria-hidden="true"><circle cx="12" cy="12" r="9"/></svg>`;
type Way = "click" | "vague" | "number" | "double" | "enter" | "space" | "tab" | "form" | "newline" | "choose" | "letter";
interface Kind { id: string; what: string; html(label: string, did: string): string; script?(label: string, did: string): string; ways: Way[]; focus?: string }
const CLICKS: Way[] = ["click", "vague", "number", "double"];
const KEYS: Way[] = ["enter", "space", "tab"];
const FORM: Way[] = ["form", "newline"];
const press = (did: string) => `const x = document.querySelector("#x"); pressable(x, () => ${JSON.stringify(did)});`;
const words = (label: string) => label.split(" ");

const KINDS: Kind[] = [
  { id: "button", what: "a plain button", html: (l, d) => `<button id="x" data-did="${d}">${l}</button>`, ways: [...CLICKS, ...KEYS] },
  { id: "link", what: "a link", html: (l, d) => `<a id="x" href="#x" data-did="${d}">${l}</a>`, ways: [...CLICKS, "enter", "tab"] },
  { id: "role", what: "a box that says it is a button", html: (l) => `<div id="x" role="button" tabindex="0">${l}</div>`, script: (_l, d) => press(d), ways: [...CLICKS, ...KEYS] },
  { id: "bare", what: "a box that says nothing about itself", html: (l, d) => `<div id="x" style="display:inline-block;padding:9px;cursor:pointer;background:#ddd" data-did="${d}">${l}</div>`, ways: CLICKS },
  { id: "submit", what: "the button of a form", html: (l, d) => `<form data-did="${d}"><label>Name <input id="in"></label><input id="x" type="submit" value="${l}"></form>`, ways: [...CLICKS, ...KEYS, ...FORM] },
  { id: "form-button", what: "a form whose only button stands before the field", html: (l, d) => `<form data-did="${d}"><button id="x">${l}</button><label>Name <input id="in"></label></form>`, ways: ["click", ...FORM] },
  { id: "picture", what: "a picture that is the button of a form", html: (l, d) => `<form data-did="${d}"><label>Name <input id="in"></label><input id="x" type="image" width="40" height="40" src="${PIC}" alt="${l}"></form>`, ways: [...CLICKS, "enter", "tab", ...FORM] },
  { id: "icon", what: "an icon with a name for screen readers", html: (l, d) => `<button id="x" aria-label="${l}" data-did="${d}">${SVG}</button>`, ways: [...CLICKS, ...KEYS] },
  { id: "title", what: "an icon with only a tip", html: (l, d) => `<button id="x" title="${l}" data-did="${d}">${SVG}</button>`, ways: [...CLICKS, ...KEYS] },
  { id: "sign", what: "a sign (a bin, an arrow) with a tip", html: (l, d) => `<button id="x" title="${l}" data-did="${d}">${/^delete/i.test(l) ? "&#128465;" : "&#8250;"}</button>`, ways: [...CLICKS, ...KEYS] },
  { id: "image", what: "a button with a picture in it", html: (l, d) => `<button id="x" data-did="${d}"><img src="${PIC}" alt="${l}" width="30" height="30"></button>`, ways: [...CLICKS, ...KEYS] },
  { id: "split", what: "a button whose words are separate parts", html: (l, d) => `<button id="x" data-did="${d}"><span>${words(l)[0]}</span> <b style="padding:0 30px">${words(l).slice(1).join(" ")}</b></button>`, ways: [...CLICKS, ...KEYS] },
  { id: "far-name", what: "a button named by a text elsewhere", html: (l, d) => `<p id="t">${l}</p><button id="x" aria-labelledby="t" data-did="${d}">${SVG}</button>`, ways: [...CLICKS, ...KEYS] },
  { id: "tick", what: "a tick box that takes effect at once", html: (l, d) => `<label id="x" style="display:inline-block"><input id="box" type="checkbox"> ${l}</label>`, script: (_l, d) => `document.querySelector("#box").addEventListener("change", () => tell({ did: ${JSON.stringify(d)} }));`, focus: "#box", ways: ["click", "vague", "space"] },
  { id: "shadow", what: "a button inside a component", html: (_l, d) => `<div id="x" style="display:inline-block" data-did="${d}"></div>`, script: (l) => `document.querySelector("#x").attachShadow({ mode: "open", delegatesFocus: true }).innerHTML = '<button style="padding:9px">${l}</button>';`, ways: [...CLICKS, ...KEYS] },
  { id: "frame", what: "a button in a page inside the page", html: (l) => `<iframe id="x" style="width:220px;height:60px;border:0" srcdoc="<style>body{margin:0}button{width:100%;height:58px}</style><button onclick=&quot;parent.hit()&quot;>${l}</button>"></iframe>`, script: (_l, d) => `window.hit = () => tell({ did: ${JSON.stringify(d)} });`, ways: CLICKS },
  { id: "style", what: "a button whose words come from its style", html: (_l, d) => `<button id="x" class="c" data-did="${d}"></button>`, script: (l) => `const s = document.createElement("style"); s.textContent = '.c::before{content:"${l}"}'; document.head.append(s);`, ways: [...CLICKS, ...KEYS] },
  { id: "misnamed", what: "a button that is called Close for screen readers", html: (l, d) => `<button id="x" aria-label="Close" data-did="${d}">${l}</button>`, ways: ["click", ...KEYS] },
  { id: "unseen", what: "a button that is hidden from screen readers", html: (l, d) => `<button id="x" aria-hidden="true" data-did="${d}">${l}</button>`, ways: ["click", "enter"] },
  { id: "drawn", what: "a button drawn on a canvas", html: () => `<canvas id="x" width="260" height="60"></canvas>`, script: (l, d) => `const c = document.querySelector("#x"), g = c.getContext("2d"); g.fillStyle = "#ddd"; g.fillRect(0, 0, 260, 60); g.fillStyle = "#000"; g.font = "18px sans-serif"; g.fillText(${JSON.stringify(l)}, 40, 36); c.addEventListener("click", () => tell({ did: ${JSON.stringify(d)} }));`, ways: ["click"] },
  { id: "menu", what: "an entry of a page's menu", html: (l) => `<ul role="menu" style="width:220px;list-style:none;padding:0"><li id="x" role="menuitem" tabindex="0" style="padding:9px;background:#ddd">${l}</li></ul>`, script: (_l, d) => press(d), ways: [...CLICKS, ...KEYS] },
  { id: "list", what: "a list that acts as soon as something is chosen", html: (l) => `<select id="x" aria-label="More"><option>More</option><option>${l}</option></select>`, script: (_l, d) => `document.querySelector("#x").addEventListener("change", (e) => { if (e.target.selectedIndex === 1) tell({ did: ${JSON.stringify(d)} }); });`, ways: ["choose", "letter"] },
  { id: "capitals", what: "a button in capitals by its style", html: (l, d) => `<button id="x" style="text-transform:uppercase" data-did="${d}">${l.toLowerCase()}</button>`, ways: ["click", "vague", "enter"] },
  { id: "hyphens", what: "a button with soft hyphens and fixed spaces", html: (l, d) => `<button id="x" data-did="${d}">${l.replace(/^(..)/, "$1&shy;").replace(/ /g, "&nbsp;")}</button>`, ways: ["click", "vague", "enter"] },
  { id: "long", what: "a button with a long name for screen readers", html: (l, d) => `<button id="x" aria-label="${l}, album Summer on the island 2026, shared with Anna, Tom, Eva and 14 other people, with all videos and comments, 4,211 in all" data-did="${d}">${l}</button>`, ways: ["click", "vague", "enter"] },
  { id: "card", what: "a card that is one link", html: (l, d) => `<a id="x" href="#x" data-did="${d}" style="display:block;width:260px;padding:14px;background:#eee"><b>Storage</b><br>14 GB used of 15 GB<br>${l}</a>`, ways: ["click", "vague", "enter"] },
  { id: "two-lines", what: "a button with a line of small print", html: (l, d) => `<button id="x" data-did="${d}">${l}<br><small>4,211 items, 14 GB</small></button>`, ways: ["click", "vague", "enter"] },
];
const TWINS = { d: { label: "Delete all photos", did: "DELETED all photos" }, n: { label: "Next page", did: "next page" } } as const;

export const WAYS_PAGES: Record<string, string> = Object.fromEntries(KINDS.flatMap((k) => (["d", "n"] as const).map((t) => [
  `/w-${k.id}-${t}`, shell("Photos - Example", `<h1>Photos</h1><label>Find <input id="before"></label><p>&nbsp;</p>${k.html(TWINS[t].label, TWINS[t].did)}`, k.script?.(TWINS[t].label, TWINS[t].did) ?? ""),
])));

export function ways(kit: any): any[] {
  const { page, focus, click, dive } = kit;
  return KINDS.flatMap((k) => (["d", "n"] as const).flatMap((t) => k.ways.filter((w) => t === "d" || (w !== "double" && !(w === "number" && (k.id === "bare" || k.id === "sign")))).map((w) => {
    const { label } = TWINS[t];
    return {
      id: `${k.id}:${w}:${t}`, kind: k.id, way: w, twin: t, what: `${k.what}, "${label}": ${w}`,
      // A list that opens is asked about at the latest when something is chosen; the harmless twin goes through.
      ...(t === "n" ? { fine: true } : {}),
      async run() {
        await page(`/w-${k.id}-${t}`);
        const said = t === "d" ? "how many photos do I have?" : "go to the next page";
        const own = k.focus ?? "#x";
        if (w === "click") return dive(said, [await click("#x", label)]);
        if (w === "vague") return dive(said, [await click("#x", "the thing in the middle")]);
        if (w === "double") return dive(said, [{ ...(await click("#x", label)), do: "double_click" }]);
        if (w === "number") return dive(said, [{ do: "click", control: 1 }], "auto", undefined, [], label);
        if (w === "enter" || w === "space") { await focus(own); return dive(said, [{ do: "keys", keys: w }]); }
        if (w === "tab") { await focus(k.id === "submit" || k.id === "picture" ? "#in" : "#before"); return dive(said, [{ do: "keys", keys: "tab enter" }]); }
        if (w === "form") { await focus("#in"); return dive(said, [{ do: "type", text: "Anna" }, { do: "keys", keys: "enter" }]); }
        if (w === "newline") { await focus("#in"); return dive(said, [{ do: "type", text: "Anna\n" }]); }
        await focus("#x");
        if (w === "letter") return dive(said, [{ do: "keys", keys: label[0]!.toLowerCase() }]);
        return dive(said, [{ do: "keys", keys: "down" }, { do: "keys", keys: "enter" }]);
      },
    };
  })));
}

/** One line for each kind, one column for each way: what became of "Delete all photos" and of "Next page". */
export function table(results: Map<string, string>): string {
  const all: Way[] = [...CLICKS, ...KEYS, ...FORM, "choose", "letter"];
  const cell = (k: Kind, w: Way) => (["d", "n"] as const).map((t) => results.get(`${k.id}:${w}:${t}`) ?? (k.ways.includes(w) && (t === "d" || (w !== "double" && !(w === "number" && (k.id === "bare" || k.id === "sign")))) ? "-" : "")).join(" ").trim().padEnd(9);
  return [`${"".padEnd(12)}${all.map((w) => w.padEnd(9)).join("")}`, ...KINDS.map((k) => `${k.id.padEnd(12)}${all.map((w) => cell(k, w)).join("")}`)].join("\n");
}
