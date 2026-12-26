// Of a long text, the parts that hold the words somebody looks for (src/shared/passages.ts; E-1739, E-1627).
import { test } from "node:test";
import assert from "node:assert/strict";
import { fitting } from "../../src/shared/passages.ts";

const filler = (n: number, about: string) => Array.from({ length: n }, (_, i) => `Note ${i + 1}: ${about}, and the farmers along the river wrote it down in books their children went on with for many years after that.`).join("\n");
const START = "Potato\nThe potato is a starchy tuber.";
/** As the live page had it: the heading names the subject, the text under it says "they". */
const SECTION = `Storage\n\nThey keep for months in a dark, aired room near 4 °C. ${"The rooms are watched day and night. ".repeat(9)}\nColder than that, their starch turns into sugar. ${"Cooks notice it in the pan. ".repeat(12)}\nAt 7 to 10 °C they last for some weeks only.`;

test("E-1739: a section that a word names comes whole, before the many places that only mention it", () => {
  const text = [START, filler(80, "the harvest went into storage"), SECTION, filler(80, "the market was full"), "Kleinkopf: Storage Management."].join("\n\n");
  const found = fitting(text, "storage", 8_000)!;
  for (const said of ["near 4 °C", "turns into sugar", "some weeks only"]) assert.ok(found.includes(said), said);
  assert.match(found, /^Potato\nThe potato is a starchy tuber\./, "what the text is");
  assert.match(found, /\n\[…\]\n/, "what is left out is marked");
  assert.ok(found.length <= 8_000 && found.length > 4_000, `${found.length}: the mentions follow while there is room`);
  assert.equal(found.indexOf("Note 1:") < found.indexOf("Storage\n"), true, "in the order of the text");
});

test("E-1739: the words are found in their other forms, and a rare word says more than one that stands everywhere", () => {
  const text = [START, filler(60, "potatoes were sold"), SECTION, filler(60, "potatoes were eaten")].join("\n\n");
  for (const find of ["how to store potatoes", "storing potatoes", "potato stores", "STORAGE of the potato"]) assert.match(fitting(text, find, 2_500)!, /near 4 °C/, find);
  assert.match(fitting(text.replace("Storage", "Aufbewahrung im Kühlhaus"), "kuhlhaus", 2_500)!, /near 4 °C/, "with or without its accents");
  assert.match(fitting(`${filler(60, "nothing")}\n\n保存方法\n暗い場所で4度に保つ。\n\n${filler(60, "nothing")}`, "保存方法", 2_500)!, /4度に保つ/, "a script without spaces");
});

test("E-1739: nothing is returned when none of the words is there, and small words are none", () => {
  const text = [START, filler(60, "potatoes were sold")].join("\n\n");
  for (const find of ["submarine", "what does the page say about that", "", "?!"]) assert.equal(fitting(text, find, 2_500), undefined, find);
});

test("E-1772: a short word is looked for as a word, not as the beginning of every longer one", () => {
  // Live: "Red-Headed League" in a book brought 3,000 characters of its licence, whose heading says "Redistributing".
  const licence = `General Terms of Use and Redistributing electronic works\n\n${"You may give copies away under the terms of this licence. ".repeat(8)}`;
  const story = "Now, the red-headed man was paid four pounds a week.";
  const text = [START, filler(60, "nothing of note was told"), story, filler(60, "nothing of note was told"), licence].join("\n\n");
  const found = fitting(text, "red-headed", 2_500)!;
  assert.match(found, /four pounds a week/);
  assert.doesNotMatch(found, /copies away/);
  assert.match(fitting(text.replace(story, "They made him a payment of four pounds."), "how he was paying, pay", 2_500)!, /payment of four pounds/, "its usual endings are the word");
  assert.match(fitting(text, "redis", 2_500)!, /copies away/, "with nothing better, the beginning of a word counts");
});

test("E-1772: a word is found in the letters its page uses", () => {
  for (const [page, find] of [["Encyclopædia Britannica", "encyclopaedia"], ["Encyclopaedia Britannica", "Encyclopædia"], ["die Straße nach Tromsø", "strasse"], ["die Straße nach Tromsø", "Tromso"], ["Łódź", "lodz"], ["le cœur", "coeur"]] as const) {
    const text = [START, filler(60, "nothing of note was told"), `He had to copy out: ${page}.`, filler(60, "nothing of note was told")].join("\n\n");
    assert.match(fitting(text, find, 2_500) ?? "nothing found", /copy out/, `${find} on a page that says ${page}`);
  }
});

test("E-1773: the time to look for words grows with the text only, however it is cut up", () => {
  // Found by an independent review: a page of 3,000 nested boxes (12 KB of text) stopped IMPEX, which is one thread, for 59 seconds.
  const within = (text: string, find: string, max: number): string => {
    const t = performance.now(), found = fitting(text, find, max), took = Math.round(performance.now() - t);
    assert.ok(took < 3_000, `${text.length} characters took ${took} ms`);
    assert.ok(found && found.length <= max, `${found?.length} characters for a room of ${max}`);
    return found;
  };
  const tiny = (n: number) => Array.from({ length: n }, (_, i) => `x${i % 10}`).join("\n\n");
  for (const n of [800, 20_000, 400_000]) within(tiny(n), "x1 x2 x3 x4 x5 x6 x7 x8 x9", 20_000);
  within("word ".repeat(400_000), "word", 20_000); // not one blank line in 2 MB
  within(Array.from({ length: 20_000 }, (_, i) => `Word ${i}\n\n${"A sentence about the word that is not short at all. ".repeat(2)}`).join("\n\n"), "word", 20_000);
});

test("E-1773: in a list with a blank line between all its lines, what belongs together is shown together", () => {
  const shop = ["Our prices", ...Array.from({ length: 3_000 }, (_, i) => `Item ${i}: towel\n\n$${(i % 90) + 5}.00`)].join("\n\n");
  assert.match(fitting(shop, "item 1733", 2_500)!, /Item 1733: towel\n\n\$28\.00\n/, "the price under the item");
  for (const heading of [["II.", "THE STORAGE OF ROOTS"], ["Storage", "Main article: Root cellar"], ["Storage", "See also: Cellars", "Main article: Root cellar"]]) {
    const page = [START, ...Array.from({ length: 40 }, (_, i) => `Line ${i}`), ...heading, SECTION.slice(9), filler(60, "roots went into storage")].join("\n\n");
    assert.ok(fitting(page, "storage", 4_000)!.includes([...heading, "They keep for months"].join("\n\n")), `${heading.join(" / ")}: a heading among short lines still brings its text`);
  }
});

test("E-1773: in a small room the best part is shown rather than the first one", () => {
  const text = [START, "A long beginning that says what this is about, word after word. ".repeat(9), filler(60, "nothing of note was told"), `The key lies under the third stone. ${"It is a heavy one. ".repeat(24)}`, filler(60, "nothing of note was told")].join("\n\n");
  for (const max of [500, 505, 700, 1_000, 1_500]) {
    const found = fitting(text, "key stone", max)!;
    assert.ok(found.length <= max && /under the third stone/.test(found), `${max}: ${found.length} characters, "${found.slice(0, 60)}"`);
  }
});
