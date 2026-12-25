// How Michael's own words ask IMPEX to hand a file to a website (E-1754). Used by src/governor-refusals.ts once a task has read outside text: no page
// may choose a file of his. He seldom says "upload": "post the beach photo on my instagram", "apply for this job with my resume" and "change my avatar
// to beach.jpg" ask for it too. So three readings, each of requests only (src/governor-asked.ts):
//   1. a word for handing over ("upload", "attach", "submit", "put taxes.pdf in the form") and the files or the folder he names there;
//   2. a file he names in anything he wants done with it but read, kept or made ("compress beach.jpg on tinypng.com"): that file;
//   3. a file he calls by its kind as what a job takes along ("my resume", "the beach photo"): one with an ending of that kind.
// This narrows; it does not prove intent. On auto a question still shows him which file it is.
import { DETERMINER, ME, NOUN_NEXT, noun, requested, sendRequestRecipients, sendWordAsked, SUBJECTS } from "./governor-asked.ts";
import { BOUNDARY, REACH, SELF, SENTENCE_END, tokens } from "./shared/forbids.ts";

/** Handing a file to a website. "send" too, unless he says to whom: to himself or to an address is a message. */
const UPLOADS: ReadonlySet<string> = new Set(["upload", "attach", "submit", "send"]);
/** These ask for it only together with the name of a file: "put my taxes.pdf in the form", not "put the total in the summary". */
const GIVES: ReadonlySet<string> = new Set(["put", "add", "drop", "insert", "include", "give", "provide", "share", "post", "publish", "apply", "fill", "load", "deliver", "turn", "hand"]);
const UPLOAD_NOUN_NEXT: ReadonlySet<string> = new Set([...NOUN_NEXT, ...SELF]);
/** After these stands where it goes or what else he wants, no longer what is uploaded. */
const AFTER_OBJECT = new Set(["to", "on", "onto", "in", "into", "at", "via", "through", "with", "for", "from", "so", "because", "and", "or", "then", "but"]);
/** What he submits, sends or attaches without any file: "submit the form", "send a request". */
const NO_FILE = /^(?:forms?|orders?|requests?|tickets?|messages?|msgs?|reviews?|comments?|answers?|votes?|bids?|offers?|search(?:es)?|quer(?:y|ies)|questions?|feedback|ratings?|notes?|cards?|gifts?|links?|emails?|repl(?:y|ies)|codes?|payments?|money|complaints?|reservations?|bookings?|registrations?|applications?|entry|entries|guess|scores?|surveys?|quiz|page|inquir(?:y|ies)|enquir(?:y|ies)|invites?|invitations?|tips?|cancellation)$/;
const LIST_ENDS = new Set(["then", "but", "not", "except", "without", "never"]);
/** Endings of files people hand in. Not .md, .zip, .mov or .ai, which are endings of web addresses too. */
const FILE_NAME = /^(.*[\p{L}\p{N}].*\.(?:pdf|docx?|xlsx?|pptx?|csv|txt|rtf|od[tsp]|png|jpe?g|gif|webp|heic|svg|bmp|tiff?|mp[34]|m4a|wav|avi|mkv|json|xml|html?|ics|vcf|epub|psd|stl))([^\p{L}\p{N}]{0,6})$/isu;
/** The words of a file's name, without its folder and ending: "C:\\Docs\\Haber Resume.PDF" gives haber, resume. */
const nameWords = (file: string): string[] => file.normalize("NFC").toLowerCase().split(/[\\/]/).at(-1)!.replace(/\.[a-z0-9]{1,5}$/, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** A path taken apart: "C:\\Users\\M\\Scans" and "~/Users/m/./scans/x/.." both give users, m, scans. */
function pathParts(file: string): string[] {
  const out: string[] = [];
  for (const p of file.normalize("NFC").toLowerCase().split(/[\\/]+/)) if (p === "..") out.pop(); else if (p && !/^(?:\.|~|[a-z]:)$/.test(p)) out.push(p);
  return out;
}
/** A folder he names by its path. Not an address ("jobs.test/apply", "https://…") and not a date. */
const isPlace = (w: string) => /[\\/]/.test(w) && !/:\/\//.test(w) && !/^[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+\//u.test(w) && pathParts(w).some((p) => /\p{L}/u.test(p));
const FOLDER_WORD = /^(?:folders?|director(?:y|ies)|path)$/;

/** What he calls a file when he does not name it ("my resume", "the beach photo"), and the endings such a file has. */
const PICTURE = "png|jpe?g|gif|webp|hei[cf]|avif|svg|bmp|tiff?", PAPER = "pdf|docx?|odt|rtf|txt|md|pages", FILM = "mp4|mov|m4v|webm|avi|mkv|wmv";
const KINDS: ReadonlyArray<{ words: RegExp; endings: RegExp }> = [
  ["photos?|pictures?|pics?|images?|selfies?|screenshots?|headshots?|logos?|avatars?|banners?|flyers?|posters?|memes?|gifs?", PICTURE],
  ["videos?|clips?|movies?", FILM],
  ["resumes?|cvs?|essays?|papers?|homework|assignments?|thesis|letters?|transcripts?", PAPER],
  ["documents?|docs?|pdfs?|scans?|invoices?|receipts?|contracts?|reports?|statements?|bills?|certificates?|licen[cs]es?|passports?|paperwork|stubs?|payslips?|leases?|diplomas?|brochures?", `${PAPER}|${PICTURE}|xlsx?`],
  ["decks?|slides?|slideshows?|presentations?|powerpoints?", "pptx?|odp|pdf"],
  ["spreadsheets?|sheets?|contacts|csvs?|excel", "csv|tsv|xlsx?|ods|numbers|vcf|json|xml"],
  ["songs?|recordings?|podcasts?|episodes?|audio", "mp3|m4a|wav|ogg|flac|aac|mp4"],
  ["files?|attachments?", "[a-z0-9]{1,8}"],
].map(([words, endings]) => ({ words: new RegExp(`^(?:${words})$`), endings: new RegExp(`\\.(?:${endings})$`, "i") }));
const ANY = /$/, PICTURES = KINDS[0]!.endings, FILMS = KINDS[1]!.endings, PAPERS = KINDS[2]!.endings;
/** What may stand behind such a word: "the photo online", "the photo Bob sent". Any other noun makes it something else: "the photo page", "the invoice number". */
const GOES_ON = /^(?:online|attached|asap|instead|publicly)$/, BY_SOMEONE = /^(?:sent|took|made|gave|drew|wrote|shot|shared|emailed|texted|designed)$/;
/** "The youtube video" is no file of his. */
const ONLINE = /^(?:youtube|tiktok|instagram|facebook|twitter|reddit|online|web|website|page)$/;

/** Verbs that put something in the place of what is there. */
const CHANGES: ReadonlySet<string> = new Set(["set", "change", "update", "replace", "switch", "swap", "edit", "frame", "restore", "retouch"]);
const MAKES: ReadonlySet<string> = new Set(["make", "create", "build", "generate", "draft", "prepare"]);
/** Verbs that hand over the thing right behind them: "post the photo", "import my contacts". */
const HANDS_OVER: ReadonlySet<string> = new Set([...CHANGES, "put", "add", "drop", "insert", "include", "give", "provide", "share", "post", "publish", "load", "deliver", "import", "bring", "convert", "compress", "resize", "crop", "enhance", "upscale", "print", "tweet", "pin", "use", "run", "make"]);
/** Jobs on a page that may take a file along: "apply for this job with my resume", "sell the chair with the photo". */
const JOBS: ReadonlySet<string> = new Set([...HANDS_OVER, ...UPLOADS, "apply", "fill", "complete", "finish", "enter", "register", "enroll", "list", "sell", "advertise", "create", "file", "order", "reply"]);
/** Keeping something in the cloud is an upload: "save taxes.pdf to my google drive", "back up the photos to dropbox". */
const KEEPS: ReadonlySet<string> = new Set(["save", "store", "keep", "move", "copy", "back"]);
const CLOUD = /^(?:dropbox|onedrive|gdrive|icloud|cloud|google (?:drive|photos|docs|sheets|slides))$/;
/** Verbs that only read a file, or keep, move or send it. Any other one does something with the file he names, once he says where: "translate lease.pdf on deepl.com". */
const ONLY_READS: ReadonlySet<string> = new Set([...KEEPS, "read", "open", "check", "summarize", "summarise", "look", "review", "compare", "show", "find", "tell", "explain", "describe", "see", "view", "watch", "listen", "count", "search", "analyze", "analyse", "study",
  "calculate", "sum", "extract", "download", "get", "fetch", "delete", "erase", "trash", "rename", "write", "remember", "note", "know", "ask", "wait", "play", "close", "quote", "cite", "zip", "unzip", "call", "name", "help",
  "think", "go", "hide", "ignore", "skip", "remind", "verify", "confirm", "learn", "teach", "understand", "figure", "continue", "email", "mail", "text", "message", "forward", "send"]);
/** They stand where a verb may stand: "yesterday taxes.pdf came", "regarding taxes.pdf". */
const NO_VERB: ReadonlySet<string> = new Set(["yesterday", "regarding", "concerning", "per", "re", "subject", "attached", "maybe", "perhaps", "because", "since", "while", "although", "though", "during", "according", "hey"]);
/** "Use my resume to apply", not "use my contacts to find his number". */
const USED_TO = /^(?:apply|register|enroll|complete|submit|upload|sell|advertise)$/;
/** There a thing is only noted: "add the song to my playlist", "put the bill in my calendar". */
const NOTED = /^(?:playlist|watchlist|wishlist|cart|basket|calendar|queue|favou?rites|reminders?)$/;
/** "The numbers from taxes.pdf": what stands in it, not the file. */
const WHAT_IT_SAYS = /^(?:numbers?|figures?|totals?|amounts?|values?|data|details?|info|information|texts?|words|answers?|names?|address(?:es)?|dates?|contents?|rows?|summary)$/;
/** The part of a page that shows a picture: "change my avatar to beach.jpg". */
const SHOWS_IT = /^(?:photo|picture|pic|image|avatar|logo|banner|cover|background|wallpaper|header|icon|thumbnail)$/;
const OWN_DEVICE = /^(?:computer|pc|mac|laptop|desktop|phone|iphone|ipad|tablet|disk|drive|usb|stick|screen|desk|machine|downloads|documents|paper)$/;
const WHERE_TO: ReadonlySet<string> = new Set(["to", "in", "into", "on", "onto", "at"]);
const PREPOSITION: ReadonlySet<string> = new Set([...WHERE_TO, "with", "using", "from", "of", "for", "as", "about", "by", "via", "through", "than", "like", "under", "over", "inside", "within", "against", "between"]);
/** Words of a sentence that tells something: "here is taxes.pdf", "yesterday I got taxes.pdf". */
const TELLING: ReadonlySet<string> = new Set([...SUBJECTS, "is", "are", "was", "were", "has", "have", "had", "says", "said"]);
const THE = /^(?:my|our|the|this|that|these|those|his|her|their)$/, MINE = /^(?:my|our|this|these|those)$/;

/**
 * What the things he wants done take along, though he says no word for uploading: the files he names there, and the endings of those he calls by their
 * kind. `named`: the file name a word stands for. `its`: the words in the name of the file in question, since "taxes 2025.pdf" is two words of his text.
 * `isIt`: may the name at `k`, behind the verb at `i`, mean that file? `files` has the answer for each name.
 */
function takenAlong(ws: string[], named: (w: string | undefined) => string | undefined, its: ReadonlySet<string>, isIt: (k: number, i: number) => boolean): { files: boolean[]; kinds: RegExp[] } {
  const files: boolean[] = [], kinds: RegExp[] = [];
  const at = (k: number) => ws[k] ?? "", isFile = (k: number) => named(ws[k]) !== undefined, isKind = (w: string) => KINDS.find(({ words }) => words.test(w))?.endings;
  const kindAt = (k: number): RegExp | undefined => {
    const next = at(k + 1), more = noun(next) && !PREPOSITION.has(next) && !GOES_ON.test(next) && !BY_SOMEONE.test(at(k + 2));
    const called = /[a-z]{3}/.test(at(k)) && its.has(at(k)) && !WHAT_IT_SAYS.test(at(k)) && !NO_FILE.test(at(k)); // "share the menu", and this is "summer menu.pdf"
    return more || ONLINE.test(at(k - 1)) || (DETERMINER.has(next) && isFile(k + 2)) ? undefined : isKind(at(k)) ?? (called ? ANY : undefined);
  };
  /** The first word of the file at `k`, without "the" and with the rest of its own name. */
  const startOf = (k: number, i: number) => { while (k - 1 > i && (DETERMINER.has(at(k - 1)) || its.has(at(k - 1)))) k--; return k; };
  /** Where the preposition stands that ties the thing at `k` to the verb at `i`; `i` when the verb is about the thing itself. */
  const tiedBy = (i: number, k: number): number => {
    const start = startOf(k, i);
    let p = start - 1;
    while (p > i && p > start - 7 && !PREPOSITION.has(at(p))) p--;
    if (p <= i || !PREPOSITION.has(at(p))) return i;
    // "post on facebook beach.jpg", "post on instagram the beach photo": behind the place a new thing begins.
    const between = ws.slice(p + 1, start), begins = between.findIndex((w) => DETERMINER.has(w));
    return WHERE_TO.has(at(p)) && (begins > 0 || (begins < 0 && between.length > 0 && !between.some(isKind))) ? i : p;
  };
  /** He says where it is done: "on tinypng.com", "at walgreens", "online"; not "on my desktop". */
  const elsewhere = (k: number): boolean => {
    for (let n = k + 1; n < ws.length && n < k + REACH && !SENTENCE_END.test(at(n)) && at(n) !== ","; n++) {
      const where = at(DETERMINER.has(at(n + 1)) ? n + 2 : n + 1);
      if (at(n) === "online" || (/^(?:on|at|into|via|through)$/.test(at(n)) && /^[a-z0-9]/.test(where) && !OWN_DEVICE.test(where))) return true;
    }
    return false;
  };
  const toCloud = (k: number): boolean => ws.slice(k + 1, k + 9).some((w, n) => WHERE_TO.has(w) && [k + n + 2, k + n + 3].some((m) => CLOUD.test(at(m)) || CLOUD.test(`${at(m)} ${at(m + 1)}`)));
  /** "Post a comment that the picture is nice": another thing stands before it. Only "give the insurance my tax file" takes two. */
  const second = (i: number, k: number): boolean => !/^(?:give|bring)$/.test(at(i)) && !PREPOSITION.has(at(i + 1)) && ws.slice(i + 2, k).some((w, n) => DETERMINER.has(w) && !DETERMINER.has(at(i + 1 + n)));

  /** Does what he asks for at `i` hand over the thing at `k`: a file he names, or one of this `kind`? */
  const handsOver = (i: number, k: number, kind: RegExp | undefined): boolean => {
    const verb = at(i), p = tiedBy(i, k), tie = p === i ? "" : at(p), after = at(k + 1), seen = kind === PICTURES || kind === FILMS;
    if (KEEPS.has(verb)) return !tie && toCloud(k);
    if (ME.has(at(i - 1))) return !tie && (elsewhere(k) || after === "as"); // "I want beach.jpg on my site"
    // "Host beach.jpg on imgur", "remove the background from this photo on remove.bg".
    if (!JOBS.has(verb)) return !ONLY_READS.has(verb) && elsewhere(k) && (kind ? kind === PICTURES && /^(?:of|from)$/.test(tie) : /^(?:|of|from)$/.test(tie));
    const shown = ws.slice(i + 1, k).some((w) => SHOWS_IT.test(w)); // "change my avatar to beach.jpg"
    if (CHANGES.has(verb) && /^(?:to|for)$/.test(tie)) return shown;
    if (!tie) {
      // "Make beach.jpg my profile picture", "make the photo into a cartoon"; not "make report.pdf from the page".
      if (MAKES.has(verb)) return shown || after === "into" || DETERMINER.has(after);
      if (verb === "use" && after === "to") return USED_TO.test(at(k + 2));
      if (verb === "print") return elsewhere(k);
      // "Set beach.jpg as my picture"; not "update taxes.pdf with the new prices".
      if (!kind) return !CHANGES.has(verb) || /^(?:as|on|at|in|online)$/.test(after);
      if (CHANGES.has(verb) && kind !== PICTURES && !(kind === PAPERS && elsewhere(k))) return false; // "update the document title", but "update my resume on indeed"
      return HANDS_OVER.has(verb) && (verb !== "run" || after === "through") && !second(i, k) && !ws.slice(k + 1, k + 7).some((w) => NOTED.test(w));
    }
    if (tie === "with" || tie === "using") return !kind || seen || (!MAKES.has(verb) && ws.slice(p + 1, k).some((w) => THE.test(w))); // not "with a statement of what happened"
    if (kind) return MAKES.has(verb) && seen && /^(?:from|of)$/.test(tie) && (ws.slice(p + 1, k).some((w) => MINE.test(w)) || (PREPOSITION.has(after) && MINE.test(at(k + 2)))); // "a slideshow from my photos"
    if (tie === "of") return elsewhere(k); // "remove the background of beach.jpg on remove.bg"; not "make a copy of taxes.pdf"
    return tie === "via" || tie === "through" || (tie === "from" && HANDS_OVER.has(verb) && (verb !== "make" || elsewhere(k)) && !(GIVES.has(verb) && verb !== "load" && WHAT_IT_SAYS.test(at(p - 1))));
  };

  let job = false;
  ws.forEach((verb, i) => {
    const wish = /^(?:want|need)$/.test(verb) && ME.has(at(i - 1)) && requested(ws, i - 1);
    const other = !JOBS.has(verb) && !KEEPS.has(verb); // any word that may be a verb
    if (!wish && ((other && (!noun(verb) || NO_VERB.has(verb) || PREPOSITION.has(verb) || its.has(verb))) || SELF.has(at(i + 1)) || !requested(ws, i))) return;
    if (JOBS.has(verb) || (!ONLY_READS.has(verb) && elsewhere(i))) job = true;
    for (let k = i + 1; k < ws.length && k < i + REACH && !TELLING.has(at(k)); k++) {
      if (/^(?:,|and|or)$/.test(at(k)) && DETERMINER.has(at(k + 1)) && isFile(k + 2)) continue; // "use a.jpg and b.jpg"
      if (BOUNDARY.test(at(k)) || /^(?:and|or|then|but)$/.test(at(k))) break;
      const name = named(ws[k]), kind = name === undefined ? kindAt(k) : undefined;
      if ((name === undefined && !kind) || !handsOver(i, k, kind)) continue;
      if (name !== undefined) files.push(isIt(k, i)); else kinds.push(kind!);
    }
  });
  // The file stands in a sentence of its own: "apply for the job, my resume is in Documents", "sell the couch, here are the pictures", "photo: chair.jpg",
  // and what the chat writes under "post this": "(Michael sent files, saved at: a.jpg, b.jpg)".
  const listed = new Set<number>();
  if (job) ws.forEach((w, k) => {
    const name = named(w);
    if (name === undefined) {
      const is = /^(?:is|are)$/.test(at(k + 1)) && /^(?:in|on|at|under|inside|attached|called|named|here)$/.test(at(k + 2)), here = /\bhere (?:is|are) (?:my|our|the)\b/.test(ws.slice(Math.max(0, k - 5), k).join(" "));
      const kind = is || here || at(k + 1) === "attached" ? kindAt(k) : undefined;
      if (kind) kinds.push(kind);
      return;
    }
    const before = startOf(k, -1) - 1;
    if (!/^(?::|is|are|it's|called|named)$/.test(at(before)) && !(/^(?:,|and)$/.test(at(before)) && listed.has(before - 1))) return;
    listed.add(k);
    files.push(isIt(k, before));
  });
  return { files, kinds };
}

/**
 * Does he ask, in his own words, for this file to be handed to a website (E-1754)? "other": he named the files or the folder he wants there, and it
 * is none of them. A name is matched by its words: "upload my resume.pdf" also means "Haber Resume 2026.pdf". `whole`: it is a folder, that goes
 * with everything in it; then he must have named that folder.
 */
export function askedToUpload(text: string, file: string, whole = false): "yes" | "no" | "other" {
  // `tokens` would read "resume.pdf" as the end of a sentence: every file name becomes one word, "the file0x", and every path of a folder too.
  const names: string[] = [], leads: string[] = [], at = pathParts(file), its = new Set(nameWords(file));
  const word = (kind: "file" | "place", name: string) => ` the ${kind}${names.push(name) - 1}x `;
  /** The word right before a name, which may be the beginning of it. */
  const lead = (all: string, from: number) => /([\p{L}\p{N}]{1,100})[ \t]{1,9}$/u.exec(all.slice(Math.max(0, from - 110), from))?.[1]?.normalize("NFC").toLowerCase() ?? "";
  const his = text.replace(/["“«]([^"“”«»\n]{1,200})["”»]/g, (all, quoted: string) => (FILE_NAME.test(quoted) ? word("file", quoted) : isPlace(quoted) ? word("place", quoted) : all))
    .replace(/[^\s,;()<>|"*?]+/g, (w, from: number, all: string) => {
      if (w.length > 300) return w;
      leads[names.length] = lead(all, from);
      const m = FILE_NAME.exec(w), [, place, end] = /^(.*?)([.!':]*)$/s.exec(w)!;
      return m ? word("file", m[1]!) + m[2]! : isPlace(place!) ? word("place", place!) + end! : place!.toLowerCase() === at.at(-1) ? word("file", place!) + end! : w;
    });
  const ws = tokens(his), of = (kind: "file" | "place", w: string | undefined) => { const n = new RegExp(`^${kind}(\\d+)x$`).exec(w ?? "")?.[1]; return n === undefined ? undefined : names[Number(n)]; };
  const named = (w: string | undefined) => of("file", w);
  /**
   * Of "upload taxes 2025.pdf" only "2025.pdf" is surely a name, and "bank statement 2025.pdf" ends the same. So when this file has more words than the
   * name, the word right before must be one of them, or one that begins no name: the verb at `i`, "my", "with", "file".
   */
  const isIt = (k: number, i: number): boolean => {
    const all = nameWords(named(ws[k])!), first = k - 2 > i ? leads[Number(/\d+/.exec(ws[k]!)![0])] ?? "" : "";
    if (!all.length || !all.every((x) => its.has(x))) return false;
    const begins = first !== "" && !/^(?:files?|named|called)$/.test(first) && !PREPOSITION.has(first) && (!/^[a-z]+$/.test(first) || noun(first));
    return !begins || its.has(first) || [...its].every((x) => all.includes(x));
  };
  /** "Submit the form", "fill it in and submit it": nothing there is a file. */
  const noFile = (from: number, i: number): boolean => {
    const aFile = (w: string) => named(w) !== undefined || KINDS.some(({ words }) => words.test(w)) || (its.has(w) && /[a-z]{3}/.test(w));
    let end = from;
    while (end < ws.length && end < from + 12 && !AFTER_OBJECT.has(ws[end]!) && !BOUNDARY.test(ws[end]!)) end++;
    const what = ws.slice(from, end), said = what.every((w) => /^(?:it|them|this|that|these|those|now|please)$/.test(w)) ? ws.slice(Math.max(0, i - REACH), i) : what;
    return !said.some(aFile) && said.some((w) => NO_FILE.test(w));
  };
  const object = (w: string | undefined) => w !== undefined && (DETERMINER.has(w) || w === "it" || w === "them");
  const wanted: boolean[] = [], places: string[][] = [];
  let anyFile = false, namedBefore = false, sendsAway: boolean | undefined;
  ws.forEach((w, i) => {
    let from = i + 1, uploads = UPLOADS.has(w);
    // "turn in my essay", "hand it in"; not "turn in early", "turn the page in the reader".
    if (w === "turn" || w === "hand") {
      const at = ws[from] === "in" ? from : object(ws[from]) ? [from + 1, from + 2].find((k) => ws[k] === "in" && !DETERMINER.has(ws[k + 1] ?? "")) : undefined;
      if (at !== undefined && object(ws[at === from ? at + 1 : from])) { uploads = true; if (at === from) from++; }
    }
    if (!uploads && !GIVES.has(w) || !sendWordAsked(ws, i, UPLOAD_NOUN_NEXT) || ws[from] === "nothing") return;
    if (w === "send" && !(sendsAway ??= sendRequestRecipients(his, { self: true }) === undefined)) return;
    const list: boolean[] = [];
    for (let k = from; k < ws.length && k < from + REACH && !SENTENCE_END.test(ws[k]!) && !LIST_ENDS.has(ws[k]!); k++) {
      const name = named(ws[k]);
      if (ws[k] === "with" && named(ws[DETERMINER.has(ws[k + 1] ?? "") ? k + 2 : k + 1])) continue; // "submit the form with resume.pdf"
      // No file among what he wants uploaded ("upload my photo, and read notes.txt"): then any file may be the one he means.
      if (!list.length && !name && (uploads ? AFTER_OBJECT.has(ws[k]!) || BOUNDARY.test(ws[k]!) : ws[k] === "and" || ws[k] === "or" || k > from + 12)) break;
      let before = k - 1;
      while (before > i && (DETERMINER.has(ws[before]!) || its.has(ws[before]!))) before--; // "to taxes 2025.pdf"
      if (!name || WHERE_TO.has(ws[before]!)) continue; // "add the total to summary.xlsx": where it goes
      if (uploads || w === "load" || ws[before] !== "from" || !WHAT_IT_SAYS.test(ws[before - 1]!)) list.push(isIt(k, i));
    }
    // The folder they come from: "upload the photos in Documents/photos", not "to the folder jobs/2026" and not "put the total in Documents/sums".
    for (let k = from, to = !uploads; k < ws.length && k < from + REACH && !SENTENCE_END.test(ws[k]!) && !LIST_ENDS.has(ws[k]!); k++) {
      if (/^(?:in|on)?to$/.test(ws[k]!)) to = true;
      const place = of("place", ws[k]);
      if (place === undefined) continue;
      let before = k - 1;
      while (before >= from && (DETERMINER.has(ws[before]!) || FOLDER_WORD.test(ws[before]!))) before--;
      if (ws[before] === "from" || (!to && (before < from || /^(?:in|inside|under|within|of)$/.test(ws[before]!)))) places.push(pathParts(place));
    }
    // "Attach resume.pdf to the form and send it": what he named before.
    if (uploads && !list.length && !(w !== "upload" && noFile(from, i))) if (/^(?:it|them|this|that|these|those)$/.test(ws[from] ?? "") && !noun(ws[from + 1])) namedBefore = true; else anyFile = true;
    wanted.push(...list);
  });
  if (places.some((place) => at.some((_, s) => place.every((p, n) => at[s + n] === p)))) return "yes"; // the folder it lies in, or the file itself
  const some = wanted.length + places.length > 0;
  if (whole) {
    if (!some && !anyFile && !namedBefore) return "no";
    const said = new Set(text.normalize("NFC").toLowerCase().split(/[^\p{L}\p{N}]+/u)), name = nameWords(file);
    return [...said].some((w) => FOLDER_WORD.test(w)) && name.length && name.every((w) => said.has(w) || said.has(`${w}s`) || said.has(w.replace(/s$/, ""))) ? "yes" : "other";
  }
  if ((anyFile && !places.length) || (namedBefore && !some)) return "yes";
  const along = takenAlong(ws, named, its, isIt);
  if (wanted.includes(true) || along.files.includes(true) || (!places.length && along.kinds.some((endings) => endings.test(file)))) return "yes";
  return some || along.files.length || along.kinds.length ? "other" : "no";
}
