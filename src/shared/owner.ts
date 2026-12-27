// Whose IMPEX this is (E-301). What IMPEX itself writes to a model (its instructions, its tools' descriptions, its automatic notes) calls
// the person "Michael". On an install for somebody else (IMPEX_OWNER_NAME, set by the device install) those texts say that person's name.
// Only IMPEX's own words go through here, never a message, a memory or a mail: another Michael in them is another Michael.
const FIRST = "Michael", FULL = "Michael Haber";
let owner = "";

/** The app sets it once at start; "" or his own name leaves every text as written. */
export function setOwnerName(name: string): void { owner = name === FIRST || name === FULL ? "" : name.trim(); }

/** For a template that also holds the person's own words. */
export const ownerName = (): string => owner || FIRST;

/** What a note or a search may call them: the whole name and the first one ("Dana Ruiz", "Dana"). */
export const ownerNames = (): string[] => { const full = owner || FULL, first = full.split(" ")[0]!; return first !== full && /^\p{Lu}/u.test(first) ? [full, first] : [full]; };

/** A text IMPEX wrote, with the owner's name in it (a folder in a path keeps its name). */
export const own = (text: string): string => owner ? text.replace(/(?<![\\/])\bMichael(?: Haber)?\b(?![\\/])/g, () => owner) : text;

/** The same for every text in a value (a tool's input description). */
export const ownIn = <T>(value: T): T => owner ? JSON.parse(own(JSON.stringify(value))) as T : value;
