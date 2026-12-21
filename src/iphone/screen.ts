// What is on the iPhone's screen, as short text a model can act on (ADR-0315). The phone's element tree has hundreds of
// nested containers; this keeps what a person would see or touch, each with a ref like f3e12 (read 3, element 12) that
// iphone_act takes. A ref is tied to the element's kind, name and place, never to bare coordinates: before a touch the
// screen is read again and the same element has to be there.
export interface Rect { x: number; y: number; width: number; height: number }

export interface ScreenRow {
  ref: string;
  /** "button", "text", "text field", "password field", "switch"… */
  kind: string;
  /** The name the app gives it; for a control without one, its developer identifier. */
  name: string;
  /** No name a person would see: the app only gave an identifier or nothing. */
  unnamed: boolean;
  value: string;
  /** The app shows a hint and nothing has been typed. */
  empty: boolean;
  enabled: boolean;
  rect: Rect;
  popup: boolean;
}

export interface Screen {
  read: number;
  bundleId: string;
  app: string;
  rows: ScreenRow[];
  keyboard: boolean;
  /** Rows left out because the screen holds more than `MAX_ROWS`. */
  more: number;
  width: number;
  height: number;
}

export const MAX_ROWS = 120;
const MAX_NAME = 300;
const MAX_DEPTH = 120;

const KINDS: Record<string, string> = {
  Button: "button", Link: "link", Cell: "row", Icon: "app icon", TextField: "text field", SecureTextField: "password field",
  SearchField: "search field", TextView: "text box", Switch: "switch", Toggle: "switch", CheckBox: "checkbox", RadioButton: "option",
  Slider: "slider", PickerWheel: "wheel", Picker: "picker", DatePicker: "date picker", Stepper: "stepper", SegmentedControl: "segments",
  Tab: "tab", MenuItem: "menu item", MenuButton: "menu button", PopUpButton: "menu button", ComboBox: "menu button",
  StaticText: "text", Image: "image",
};
const TEXT_ENTRY = new Set(["text field", "password field", "search field", "text box"]);
const PASSIVE = new Set(["text", "image"]);
/** Controls whose own name already says what the text inside them says. */
const SWALLOWS = new Set(["button", "link", "row", "app icon", "switch", "tab", "menu item", "menu button", "checkbox", "option"]);

export const isTextEntry = (r: ScreenRow) => TEXT_ENTRY.has(r.kind);
export const isPassword = (r: ScreenRow) => r.kind === "password field";

interface Node { type?: unknown; label?: unknown; name?: unknown; value?: unknown; rawIdentifier?: unknown; placeholderValue?: unknown; rect?: unknown; isVisible?: unknown; isEnabled?: unknown; children?: unknown }

// One line, no control or invisible characters: an app's text must not be able to look like another row.
const line = (v: unknown): string => {
  if (typeof v !== "string" && typeof v !== "number") return "";
  const s = String(v).replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").replace(/"/g, "'").trim();
  return s.length > MAX_NAME ? `${s.slice(0, MAX_NAME)}…` : s;
};
const yes = (v: unknown) => v === "1" || v === 1 || v === true || v === "true";
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const rectOf = (v: unknown): Rect => {
  const r = (v ?? {}) as Record<string, unknown>;
  return { x: num(r.x), y: num(r.y), width: num(r.width), height: num(r.height) };
};
const typeOf = (n: Node) => (typeof n.type === "string" ? n.type.replace(/^XCUIElementType/, "") : "");
const kids = (n: Node): Node[] => (Array.isArray(n.children) ? n.children.filter((c): c is Node => typeof c === "object" && c !== null) : []);

function innerText(n: Node, depth = 0): string[] {
  if (depth > 12) return [];
  return kids(n).flatMap((c) => {
    const own = typeOf(c) === "StaticText" && yes(c.isVisible) ? line(c.label) || line(c.value) : "";
    return own ? [own] : innerText(c, depth + 1);
  });
}

export function readScreen(tree: unknown, at: { read: number; bundleId: string; app: string }): Screen {
  const root = (typeof tree === "object" && tree !== null ? tree : {}) as Node;
  const full = rectOf(root.rect);
  const found: Array<Omit<ScreenRow, "ref">> = [];
  let keyboard = false;

  const visit = (n: Node, depth: number, inside: string, popup: boolean) => {
    if (depth > MAX_DEPTH) return;
    const type = typeOf(n);
    if (type === "Keyboard") { keyboard ||= yes(n.isVisible); return; } // typing goes through text, not key by key
    const pop = popup || type === "Alert" || type === "Sheet";
    const rect = rectOf(n.rect);
    const label = line(n.label);
    const id = line(n.rawIdentifier) || (line(n.name) !== label ? line(n.name) : "");
    const centre = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    const seen = yes(n.isVisible) && rect.width > 0 && rect.height > 0
      && (full.width === 0 || (centre.x >= full.x && centre.x <= full.x + full.width && centre.y >= full.y && centre.y <= full.y + full.height));
    // A container with a name of its own and nothing inside is a hand-drawn control (many apps build buttons that way).
    const kind = KINDS[type] ?? (label && !kids(n).length ? "item" : undefined);
    let within = inside;
    if (kind && seen) {
      const entry = TEXT_ENTRY.has(kind);
      const hint = line(n.placeholderValue);
      const raw = kind === "password field" ? (line(n.value) && line(n.value) !== hint ? "(hidden)" : "") : line(n.value);
      const empty = entry && (raw === "" || raw === hint);
      const visible = label || (kind === "row" ? line(innerText(n).join(", ")) : "") || (entry ? hint : "") || (PASSIVE.has(kind) ? raw : "");
      const repeated = PASSIVE.has(kind) && (!visible || (inside !== "" && inside.includes(visible)));
      if (!repeated) {
        found.push({
          kind, name: visible || id, unnamed: !visible, value: empty || raw === visible ? "" : raw, empty,
          enabled: n.isEnabled === undefined || yes(n.isEnabled), rect, popup: pop,
        });
      }
      if (SWALLOWS.has(kind) && visible) within = `${inside} ${visible}`;
    }
    for (const c of kids(n)) visit(c, depth + 1, within, pop);
  };
  visit(root, 0, "", false);
  // A pop-up covers the rest, so it comes first and is never cut off.
  const ordered = [...found.filter((r) => r.popup), ...found.filter((r) => !r.popup)];
  // Over the limit, controls and fields matter more than running text, in the order they were on the screen.
  let kept = ordered;
  if (ordered.length > MAX_ROWS) {
    const rank = (r: Omit<ScreenRow, "ref">) => (r.popup ? 0 : PASSIVE.has(r.kind) ? 2 : 1);
    const pick = new Set(ordered.map((r, i) => ({ r, i })).sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i).slice(0, MAX_ROWS).map((x) => x.r));
    kept = ordered.filter((r) => pick.has(r));
  }
  return {
    read: at.read, bundleId: at.bundleId, app: line(at.app) || line(root.label) || "the current app", keyboard,
    rows: kept.map((r, i) => ({ ...r, ref: `f${at.read}e${i + 1}` })), more: ordered.length - kept.length,
    width: full.width, height: full.height,
  };
}

const SWITCH: Record<string, string> = { "1": "on", "0": "off" };

export function rowText(r: ScreenRow): string {
  const value = r.kind === "switch" || r.kind === "checkbox" ? SWITCH[r.value] ?? r.value : r.value;
  return [
    `[${r.ref}] ${r.kind}`,
    r.unnamed ? (r.name ? `(no visible name, id "${r.name}")` : "(no name)") : `"${r.name}"`,
    value ? `= "${value}"` : "",
    isTextEntry(r) && r.empty ? "(empty)" : "",
    r.enabled ? "" : "(disabled)",
  ].filter(Boolean).join(" ");
}

export function screenText(s: Screen): string {
  const popup = s.rows.some((r) => r.popup);
  return [
    `iPhone: ${s.app}${s.keyboard ? " (keyboard open)" : ""}`,
    ...(popup ? ["A pop-up is open:"] : []),
    ...s.rows.filter((r) => r.popup).map(rowText),
    ...(popup ? ["Behind it:"] : []),
    ...s.rows.filter((r) => !r.popup).map(rowText),
    ...(s.more ? [`(${s.more} more left out: scroll or look for something specific)`] : []),
    ...(s.rows.length ? [] : ["(the app shows no readable text or controls: a game, a video or a drawing; iphone_look with what=picture shows it)"]),
  ].join("\n");
}

const middle = (r: Rect) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
const NEAR = 40; // points; about one row

/**
 * The same element on a newer reading of the screen, or undefined. An element whose name was unique may have moved (the
 * keyboard opened); one of several with the same name must still be where it was, or it could be another row's button.
 */
export function sameElement(old: Screen, row: ScreenRow, now: Screen): ScreenRow | undefined {
  if (old.bundleId !== now.bundleId) return undefined;
  const alike = (s: Screen) => s.rows.filter((r) => r.kind === row.kind && r.name === row.name && r.unnamed === row.unnamed && r.popup === row.popup);
  const then = alike(old);
  const here = alike(now);
  if (!here.length) return undefined;
  const from = middle(row.rect);
  const away = (r: ScreenRow) => { const m = middle(r.rect); return Math.hypot(m.x - from.x, m.y - from.y); };
  const nearest = here.reduce((a, b) => (away(b) < away(a) ? b : a));
  if (then.length === 1 && here.length === 1 && !(row.unnamed && !row.name)) return nearest;
  return away(nearest) <= NEAR ? nearest : undefined;
}

export const centre = middle;
