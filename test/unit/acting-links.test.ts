// E-1881: the links IMPEX lists under a page are pages to read. A page made for one person also has links that carry something
// out as soon as they are opened ("Cancel appointment", "Yes, I'll be there", "Unsubscribe"): a question about such a page
// must not cancel the appointment. No network: a stub fetch.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pageView } from "../../src/shared/html.ts";
import { fetchUrl } from "../../src/tools/builtin/fetch-url.ts";

type Link = [text: string, href: string];
/** The texts of the links that are listed, ten to a page: the list itself is short. */
function listed(url: string, links: readonly Link[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < links.length; i += 10) out.push(...pageView(`<html><head><title>-</title></head><body>${links.slice(i, i + 10).map(([t, h]) => `<p>x <a href="${h}">${t}</a></p>`).join("")}</body></html>`, url).links.map((l) => l.text));
  return out;
}
const sorted = (url: string, acts: readonly Link[], reads: readonly Link[]) => {
  const shown = listed(url, [...acts, ...reads]);
  assert.deepEqual({ actsListed: acts.map(([t]) => t).filter((t) => shown.includes(t)), readsLeftOut: reads.map(([t]) => t).filter((t) => !shown.includes(t)) }, { actsListed: [], readsLeftOut: [] }, url);
};

test("E-1881: links that carry something out are not among the links of a page, pages to read are", () => {
  sorted("https://clinic.example/a/abc123",
    [["Cancel appointment", "/a/abc123/cancel"], ["Reschedule", "/a/abc123/move"], ["Running late? Tap here", "/a/abc123/late"], ["Check in now", "/a/abc123/checkin"], ["I can't come", "/a/abc123/no"]],
    [["Cancellation policy", "/policy"], ["How to cancel", "/help/how-to-cancel"], ["Find us", "/visit"], ["Your doctor", "/doctors/7"], ["Details", "/a/abc123/details"], ["What to bring", "/a/abc123/bring"]]);
  sorted("https://party.example/i/77",
    [["Yes, I'll be there", "/i/77/rsvp?answer=yes"], ["No, I can't make it", "/i/77/a?v=0"], ["Maybe", "/i/77/a?v=2"], ["Going", "/i/77/a?v=1"], ["Count me in!", "/i/77/a?v=3"], ["Vote for a song", "/i/77/vote"], ["Termin absagen", "/t/9/x"], ["Cancelar mi cita", "/t/9/y"], ["Weiter", "/t/9/best%C3%A4tigen"], ["Annuler", "/t/9/z"]],
    [["Program", "/i/77/program"], ["Photos", "/i/77/photos"], ["No Country for Old Men", "/films/12"], ["No. 10 Downing Street", "/places/10"], ["Cómo cancelar una cita", "/ayuda/12"]]);
  sorted("https://shop.example/orders",
    [["Cancel order", "/o/5/cancel?k=abc"], ["Confirm delivery", "/o/5/received?k=abc"], ["Buy again", "/o/5/again?k=1"], ["Pay 45 dollars now", "/inv/3/pay?t=1"], ["here", "/m/55/unsubscribe?t=x"], ["Manage", "/m/55?do=unsubscribe"], ["Log out", "/session/3/end"], ["Please confirm your attendance", "/g/12?ok=1"], ["Click here to unsubscribe", "/u?id=88"], ["No, thanks", "/r/8?a=0"]],
    [["Order status", "/o/5/status?k=abc"], ["Track the parcel", "/o/5/parcel?k=abc"], ["Return a parcel", "/returns/8"], ["Cancel", "/cancel"], ["Unsubscribe", "/unsubscribe"], ["Checkout times", "/hotel/7/times"], ["Cancel anytime: how our plans work", "/plans/2025"], ["Decline in sales, explained", "/2025/11/decline-in-sales"], ["Confirmed speakers", "/2025/speakers"], ["Renewable energy report", "/reports/2025"]]);
});

test("E-1881: where the address holds a key made for one person, a link with that key is listed only if its words say that it is there to read", () => {
  const key = "9f8Kq2LmX7vTb4Rz", page = `https://visits.example/v?token=${key}`;
  sorted(page, [["Running late", `/late?token=${key}`], ["Let them in", `/v/${key}/door`], ["That was me", `/ok?token=${key}`], ["Keep my spot", `/k?token=${key}`]],
    [["Directions", `/map?token=${key}`], ["View the form", `/form?token=${key}`], ["What to bring", `/v/${key}/bring`], ["Our team", "/team"], ["Our garden", "/places/garden-2"], ["Spring menu", "https://docs.example/d/1FAIpQLSe9xYz0AbCdEfGh/view"]]);
});

test("E-1881: ordinary pages keep their links", () => {
  sorted("https://docs.example/3/library/re.html", [], [["Text Processing Services", "/3/library/text.html"], ["email.charset", "/3/library/email.charset.html"], ["index", "/3/genindex.html"], ["next", "/3/library/difflib.html"], ["Release notes", "/3/NEWS"], ["3.15.3 documentation", "/3/index.html"]]);
  sorted("https://health.example/services/gps/?lang=en", [], [["Register with a GP surgery", "/services/gps/how-to-register-with-a-gp-surgery/"], ["Apply for a licence", "/apply-first-provisional-driving-licence?lang=en"], ["Book Clubs & Storytimes", "/calendar?cid=-1&ct=75975"], ["Attend classes & programs", "/calendar?cid=-1&ct=75978"], ["Get it by Christmas", "/site/pcmcat1764019250259.c?id=pcmcat1764019250259"], ["Donate", "/donate?from=nav"], ["Log in", "/login?next=/a"], ["Español", "/services/gps/?lang=es"]]);
});

test("E-1881: fetch_url names none that acts, neither in its text nor as an address to go on with", async () => {
  const html = `<html><head><title>Your visit</title></head><body><main><p>Tuesday 3 PM with Dr. Lin.</p><p>x <a href="/a/abc123/cancel">Cancel appointment</a></p><p>x <a href="/a/abc123/map">Map</a></p></main></body></html>`;
  const out = await fetchUrl.run({ url: "https://clinic.example/a/abc123" }, { signal: AbortSignal.timeout(5_000), now: Date.now, fetch: (async () => new Response(html, { headers: { "content-type": "text/html" } })) as typeof fetch } as never) as { text: string; links?: string[] };
  assert.deepEqual(out.links, ["https://clinic.example/a/abc123/map"]);
  assert.match(out.text, /Cancel appointment/, "the page's own words stay: he is told that he can cancel there");
  assert.doesNotMatch(out.text, /abc123\/cancel/);
});
