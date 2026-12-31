// Connected accounts, part 1 (ADR-0514): YouTube is its own permission on Google's page, a second Google account can never
// replace the connected one unseen, his YouTube account is read through Google's API, and one list says what is connected.
// Everything here runs against a stub `fetch`: no request leaves the machine and no real Google account is involved.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSecretVault } from "../../src/secrets/vault.ts";
import { createConnectionSetup } from "../../src/connections/setup.ts";
import { GMAIL_SCOPE } from "../../src/email/gmail.ts";
import { youtubeTools } from "../../src/tools/builtin/youtube.ts";
import { createAccounts, forDive, refusalClass } from "../../src/accounts/registry.ts";
import { NotAttempted } from "../../src/tools/outcome.ts";
import { startFakeLive } from "../../scripts/fake-live.ts";
import { testApp } from "./helpers.ts";
import type { ConnectionView } from "../../src/connections/manager.ts";

const PASS = "a long vault passphrase";
const CLIENT = { clientId: "web.apps.googleusercontent.com", clientSecret: "GOCSPX-TEST-SECRET" };
const YT_READ = "https://www.googleapis.com/auth/youtube.readonly", YT_MANAGE = "https://www.googleapis.com/auth/youtube", WHO = "https://www.googleapis.com/auth/userinfo.email";
const ctx = { signal: new AbortController().signal, now: () => 0, fetch: globalThis.fetch } as never;

/** Google's token endpoint, userinfo and Gmail profile. `signsInAs`: the account chosen on Google's page. */
function google(o: { was: string; signsInAs: string; grants: string; calls?: string[] }) {
  return (async (url: string | URL, init?: RequestInit) => {
    const u = String(url), body = String(init?.body ?? "");
    o.calls?.push(u.split("?")[0]!);
    if (u.startsWith("https://oauth2.googleapis.com/token")) {
      if (body.includes("grant_type=authorization_code")) return Response.json({ refresh_token: "1//NEW-REFRESH", scope: o.grants });
      return Response.json({ access_token: body.includes("NEW-REFRESH") ? "ya29.new" : "ya29.old", expires_in: 3600 });
    }
    const bearer = String((init?.headers as Record<string, string> | undefined)?.authorization ?? "");
    if (u.startsWith("https://www.googleapis.com/oauth2/v3/userinfo")) return Response.json({ email: bearer.endsWith("new") ? o.signsInAs : o.was });
    if (u.endsWith("/profile")) return Response.json({ emailAddress: bearer.endsWith("new") ? o.signsInAs : o.was });
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
}

function connected(fetchStub: typeof fetch, grant: Record<string, string> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-acc-"));
  const vault = createSecretVault(path.join(dir, "vault.json"));
  vault.create(PASS);
  vault.put("account.google", JSON.stringify({ ...CLIENT, refreshToken: "1//OLD-REFRESH", scope: GMAIL_SCOPE, ...grant }));
  let refreshed = 0;
  const setup = createConnectionSetup({ vault, connections: { get: () => undefined } as never, baseUrl: () => "http://127.0.0.1:7700", now: () => 0, refreshTools: () => void refreshed++, fetch: fetchStub });
  return { dir, vault, setup, refreshed: () => refreshed };
}
const idOf = (signInUrl: string) => new URL(signInUrl).searchParams.get("id")!;

test("a Gmail sign-in says nothing about YouTube: the permission is asked for by itself, on top of what he allowed", async () => {
  const { setup, vault } = connected(google({ was: "mike@example.com", signsInAs: "mike@example.com", grants: `${GMAIL_SCOPE} ${YT_READ} ${WHO}` }));
  assert.equal(setup.account()!.youtube, false);
  assert.deepEqual(setup.lacking(["youtube"]), ["youtube"]);
  const view = setup.request({ name: "youtube" });
  assert.deepEqual((setup.inspect(idOf(view.signInUrl!)) as { asks?: string[] }).asks, ["YouTube: see your channel, subscriptions, playlists, liked videos and uploads"]);
  const { url } = await setup.submit({ id: idOf(view.signInUrl!) });
  const q = new URL(url!).searchParams;
  const scopes = q.get("scope")!.split(" ");
  assert.ok(scopes.includes(YT_READ) && !scopes.includes(YT_MANAGE), "reading only: changing playlists is a further permission");
  for (const s of GMAIL_SCOPE.split(" ")) assert.ok(scopes.includes(s));
  assert.equal(q.get("include_granted_scopes"), "true");
  assert.equal(q.get("login_hint"), "mike@example.com");
  assert.equal(q.get("code_challenge_method"), "S256");
  const done = await setup.finishGoogle(q.get("state")!, "code-1");
  assert.equal(done.ok, true, done.message);
  const a = setup.account()!;
  assert.deepEqual([a.youtube, a.youtubeManage, a.gmail, a.address], [true, false, true, "mike@example.com"]);
  assert.deepEqual(setup.lacking(["youtube"]), []);
  assert.deepEqual(setup.lacking(["youtube_manage"]), ["youtube_manage"]);
  assert.match(vault.get("account.google")!, /NEW-REFRESH/);
});

test("another Google account chosen on Google's page never replaces the connected one", async () => {
  const { setup, vault, refreshed } = connected(google({ was: "mike@example.com", signsInAs: "other@example.com", grants: `${YT_READ} ${WHO}` }));
  const before = vault.get("account.google");
  const { url } = await setup.submit({ id: idOf(setup.request({ name: "google", permissions: ["youtube"] }).signInUrl!) });
  const done = await setup.finishGoogle(new URL(url!).searchParams.get("state")!, "code-1");
  assert.equal(done.ok, false);
  assert.match(done.message, /signed in as other@example\.com.*connected to mike@example\.com.*Nothing was changed/);
  assert.equal(vault.get("account.google"), before);
  assert.equal(refreshed(), 0);
  assert.equal(setup.account()!.youtube, false);
});

test("a sign-in whose owner cannot be confirmed is refused instead of trusted", async () => {
  // The old sign-in is dead (no answer to "who are you") and no address was kept with it.
  const dead = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url), body = String(init?.body ?? "");
    if (u.includes("/token")) return body.includes("authorization_code") ? Response.json({ refresh_token: "1//NEW-REFRESH", scope: `${GMAIL_SCOPE} ${WHO}` }) : body.includes("NEW-REFRESH") ? Response.json({ access_token: "ya29.new", expires_in: 3600 }) : Response.json({ error: "invalid_grant" }, { status: 400 });
    return Response.json({ email: "someone@example.com", emailAddress: "someone@example.com" });
  }) as typeof fetch;
  const { setup, vault } = connected(dead);
  const before = vault.get("account.google");
  const { url } = await setup.submit({ id: idOf(setup.request({ name: "google", renew: true }).signInUrl!) });
  const done = await setup.finishGoogle(new URL(url!).searchParams.get("state")!, "code-1");
  assert.equal(done.ok, false);
  assert.match(done.message, /could not confirm/);
  assert.equal(vault.get("account.google"), before);
});

test("an ended sign-in is renewed for the same person, by the address kept with it", async () => {
  const stub = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url), body = String(init?.body ?? "");
    if (u.includes("/token")) return body.includes("authorization_code") ? Response.json({ refresh_token: "1//NEW-REFRESH", scope: `${GMAIL_SCOPE} ${WHO}` }) : body.includes("NEW-REFRESH") ? Response.json({ access_token: "ya29.new", expires_in: 3600 }) : Response.json({ error: "invalid_grant" }, { status: 400 });
    return Response.json({ email: "Mike@Example.com" });
  }) as typeof fetch;
  const { setup } = connected(stub, { address: "mike@example.com" });
  // Nothing is lacking, and without `renew` the page would say "connected" and give no link.
  const { url } = await setup.submit({ id: idOf(setup.request({ name: "google", renew: true }).signInUrl!) });
  assert.ok(url, "a link to Google's own page");
  const done = await setup.finishGoogle(new URL(url!).searchParams.get("state")!, "code-1");
  assert.equal(done.ok, true, done.message);
  assert.match(done.message, /mike@example\.com/);
});

// ---------- his YouTube account ----------

/** A small YouTube: two pages of subscriptions, playlists, items. Records every request. */
function youtube(o: { seen?: string[]; refuse?: { status: number; reason: string }; inList?: boolean } = {}) {
  return (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    const method = init?.method ?? "GET";
    o.seen?.push(`${method} ${u.pathname.split("/").pop()} ${u.search}`);
    assert.equal((init?.headers as Record<string, string>).authorization, "Bearer ya29.SECRET-ACCESS");
    if (o.refuse) return Response.json({ error: { message: "no ya29.SECRET-ACCESS for you", errors: [{ reason: o.refuse.reason }] } }, { status: o.refuse.status });
    const p = u.pathname.split("/").pop();
    if (p === "subscriptions" && method === "GET") {
      const second = u.searchParams.get("pageToken") === "p2";
      return Response.json({ items: [{ id: second ? "s2" : "s1", snippet: { title: second ? "Unreal Sensei" : "Cooking Daily", resourceId: { channelId: second ? "UCbbbbbbbbbbbbbbbbbbbbbb" : "UCaaaaaaaaaaaaaaaaaaaaaa" } } }], ...(second ? {} : { nextPageToken: "p2" }) });
    }
    if (p === "playlists" && method === "GET") return Response.json({ items: [
      { id: "PL1", snippet: { title: "Coding" }, contentDetails: { itemCount: 2 }, status: { privacyStatus: "private" } },
      { id: "PL2", snippet: { title: "Coding music" }, contentDetails: { itemCount: 9 }, status: { privacyStatus: "public" } },
    ] });
    if (p === "playlistItems" && method === "GET") {
      if (u.searchParams.get("videoId")) return Response.json({ items: o.inList ? [{ id: "entry9", snippet: { title: "Deploying an Unreal Engine project" } }] : [] });
      return Response.json({ items: [
        { id: "e1", snippet: { title: "Unreal Engine 5 beginner tutorial", videoOwnerChannelTitle: "Unreal Sensei", resourceId: { videoId: "aaaaaaaaaaa" } } },
        { id: "e2", snippet: { title: "Sourdough at home", videoOwnerChannelTitle: "Cooking Daily", resourceId: { videoId: "bbbbbbbbbbb" } } },
      ] });
    }
    if (p === "playlistItems" && method === "POST") return Response.json({ id: "new", snippet: { title: "Deploying an Unreal Engine project" } });
    if (p === "playlistItems" && method === "DELETE") return new Response(null, { status: 204 });
    return Response.json({ items: [] });
  }) as typeof fetch;
}
const tools = (fetchStub: typeof fetch, manage = true) => Object.fromEntries(youtubeTools({ token: async () => "ya29.SECRET-ACCESS", manage, fetch: fetchStub }).map((t) => [t.name, t]));

test("his subscriptions come from every page, and a word filter keeps the ones he means", async () => {
  const seen: string[] = [];
  const t = tools(youtube({ seen }));
  const all = String(await t.youtube_mine!.run({ what: "subscriptions" }, ctx));
  assert.match(all, /Subscriptions: 2\n- Cooking Daily .*\n- Unreal Sensei/);
  assert.equal(seen.filter((s) => s.startsWith("GET subscriptions")).length, 2);
  assert.match(String(await t.youtube_mine!.run({ what: "subscriptions", query: "unreal" }, ctx)), /matching "unreal": 1\n- Unreal Sensei/);
});

test("a playlist is found by its name, two fitting names are not guessed between, and the saved videos about a subject are picked out", async () => {
  const t = tools(youtube());
  assert.match(String(await t.youtube_mine!.run({ what: "playlist", playlist: "coding", query: "unreal engine" }, ctx)), /Playlist "Coding" matching "unreal engine": 1\n- Unreal Engine 5 beginner tutorial \| Unreal Sensei \| https:\/\/www\.youtube\.com\/watch\?v=aaaaaaaaaaa/);
  await assert.rejects(() => Promise.resolve(t.youtube_mine!.run({ what: "playlist", playlist: "cod" }, ctx)), (e: Error) => e instanceof NotAttempted && /Several playlists fit.*PL1.*PL2/.test(e.message));
  await assert.rejects(() => Promise.resolve(t.youtube_mine!.run({ what: "playlist", playlist: "gardening" }, ctx)), (e: Error) => e instanceof NotAttempted && /no playlist named "gardening". His playlists: Coding; Coding music/.test(e.message));
});

test("Watch later and history are never answered as empty: the tool says only the signed-in website has them", async () => {
  const seen: string[] = [];
  const t = tools(youtube({ seen }));
  for (const [what, page] of [["watch_later", "playlist?list=WL"], ["history", "feed/history"]] as const) {
    await assert.rejects(() => Promise.resolve(t.youtube_mine!.run({ what }, ctx)), (e: Error) => e instanceof NotAttempted && e.message.includes(page) && /no app/.test(e.message));
  }
  assert.deepEqual(seen, [], "no request is made for what the API does not give");
});

test("Google's refusals say what has to happen, and never carry the token", async () => {
  for (const [status, reason, says] of [[403, "insufficientPermissions", /does not include this YouTube permission/], [403, "accessNotConfigured", /not switched on in the Google Cloud project/], [403, "quotaExceeded", /daily allowance/], [401, "authError", /no longer accepts the Google sign-in/]] as const) {
    const t = tools(youtube({ refuse: { status, reason } }));
    await assert.rejects(() => Promise.resolve(t.youtube_mine!.run({ what: "liked" }, ctx)), (e: Error) => says.test(e.message) && !e.message.includes("SECRET"));
  }
});

test("changing playlists exists only with its own permission, adds once and removes what is there", async () => {
  assert.deepEqual(Object.keys(tools(youtube(), false)), ["youtube_mine", "youtube_search"]);
  const seen: string[] = [];
  const t = tools(youtube({ seen }));
  assert.equal(t.youtube_playlist_change!.risk, "consequential");
  assert.equal(t.youtube_subscription_change!.risk, "consequential");
  assert.match(String(await t.youtube_playlist_change!.run({ action: "add", playlist: "Coding", video: "https://www.youtube.com/watch?v=ccccccccccc&t=3s" }, ctx)), /Added "Deploying an Unreal Engine project" to the playlist "Coding"/);
  assert.equal(seen.filter((s) => s.startsWith("POST playlistItems")).length, 1);
  const again: string[] = [];
  const t2 = tools(youtube({ seen: again, inList: true }));
  assert.match(String(await t2.youtube_playlist_change!.run({ action: "add", playlist: "PL1", video: "ccccccccccc" }, ctx)), /already in "Coding"; nothing was added/);
  assert.equal(again.filter((s) => s.startsWith("POST")).length, 0);
  assert.match(String(await t2.youtube_playlist_change!.run({ action: "remove", playlist: "PL1", video: "ccccccccccc" }, ctx)), /Removed/);
  assert.equal(again.filter((s) => s.startsWith("DELETE playlistItems ?id=entry9")).length, 1);
  await assert.rejects(() => Promise.resolve(t.youtube_playlist_change!.run({ action: "add", playlist: "Coding", video: "not a video link" }, ctx)), NotAttempted);
});

// ---------- one list of his accounts ----------

function registry(o: { google?: Parameters<typeof createAccounts>[0]["google"]; connections?: ConnectionView[]; vault?: "locked" | "unlocked" } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-accl-"));
  let t = Date.parse("2026-12-31T10:00:00Z");
  const accounts = createAccounts({
    file: path.join(dir, "accounts-health.json"), now: () => (t += 1000), vaultState: () => o.vault ?? "unlocked",
    google: o.google ?? (() => ({ address: "mike@example.com", scopes: [...GMAIL_SCOPE.split(" "), YT_READ], gmail: true, driveRead: true, driveFile: true, calendar: true, youtube: true, youtubeManage: false })),
    googleIdentity: async () => "mike@example.com", extraMail: () => [{ label: "saunders", address: "sales@saunders.example", isDefault: false }], mainMailIsDefault: () => true,
    connections: () => o.connections ?? [],
  });
  return { accounts, file: path.join(dir, "accounts-health.json") };
}

test("the list names each account, who it is, how it is signed in, what it allows and which one is the default", async () => {
  const site: ConnectionView = { name: "canvas", title: "Canvas", url: "https://canvas.example", about: "", status: "sign_in", tools: 0, hidden: 0, addedAt: "", route: "browser", needs: "Sign in to Canvas yourself in this computer's IMPEX Browser panel." };
  const api: ConnectionView = { name: "github", title: "GitHub", url: "https://api.github.com", about: "", status: "connected", tools: 3, hidden: 0, addedAt: "", route: "api", usesKey: true, verified: true, evidence: { kind: "operation", at: "2026-12-30T09:00:00.000Z", credentialPresented: true } };
  const { accounts } = registry({ connections: [site, api] });
  const list = accounts.list();
  assert.deepEqual(list.map((a) => [a.id, a.method, a.status, a.identity ?? "", a.isDefault ?? false]), [
    ["google", "oauth", "unverified", "mike@example.com", true],
    ["gmail:saunders", "oauth", "connected", "sales@saunders.example", false],
    ["canvas", "browser_session", "needs_sign_in", "", false],
    ["github", "api_key", "connected", "", false],
  ]);
  assert.ok(list[0]!.permissions.some((p) => p.startsWith("YouTube: read subscriptions")) && !list[0]!.permissions.some((p) => /change playlists/.test(p)));
  assert.ok(list[0]!.capabilities.includes("youtube"));
  const said = String(await accounts.tool.run({ service: "youtube" }, ctx));
  assert.match(said, /^- google: Google Account as mike@example\.com \(default\) \| oauth/);
  assert.doesNotMatch(said, /canvas|github/);
  assert.match(String(await accounts.tool.run({ service: "spotify" }, ctx)), /No connected account for "spotify". Connected: google, gmail:saunders, canvas, github/);
});

test("a refused sign-in shows as needing him, a working request clears it, and the health file holds times and one word only", () => {
  const { accounts, file } = registry();
  accounts.failed("google", "Gmail sign-in failed: invalid_grant (Token has been expired or revoked.) refresh 1//SECRET-REFRESH");
  const g = accounts.list()[0]!;
  assert.equal(g.status, "needs_sign_in");
  assert.match(g.health, /no longer accepts the sign-in.*connect_service/);
  const kept = fs.readFileSync(file, "utf8");
  assert.doesNotMatch(kept, /SECRET|invalid_grant|Token has/);
  assert.deepEqual(Object.keys(JSON.parse(kept).google).sort(), ["refusedAt", "why"]);
  accounts.failed("google", "YouTube answered HTTP 500."); // says nothing about the account
  accounts.worked("google");
  assert.equal(accounts.list()[0]!.status, "connected");
  assert.equal(refusalClass("The Google sign-in does not include this YouTube permission."), "permission_missing");
  assert.equal(refusalClass("fetch failed"), undefined);
});

test("with the vault locked the list says so instead of claiming there is no Google account", () => {
  const { accounts } = registry({ google: () => undefined, vault: "locked" });
  assert.deepEqual(accounts.list().filter((a) => a.id === "google").map((a) => a.status), ["locked"]);
});

test("E-2854, E-2868: Dive's line about accounts: his own rules keep their places, no account of his is named, and what ADR-0443 allows stays allowed", () => {
  const [line, ...more] = forDive([]);
  for (const n of [1, 11, 12, 15]) { // what Dive makes of it: the first twelve entries, one under the other (src/dive/session.ts)
    const his = Array.from({ length: n }, (_, i) => `rule ${i + 1}`);
    assert.equal(forDive(his).slice(0, 12).join("\n"), [...his.slice(0, 12), line].join("\n"), `${n} rules of his: his first twelve and the line, nothing pushed out`);
  }
  assert.equal(more.length, 0);
  assert.match(line!, /no job by itself/, "a line among his wishes was once taken for a job (E-2650)");
  assert.match(line!, /which one is signed in, on the page or in its account menu, and switch to theirs/);
  assert.match(line!, /When they name none, use the one that is signed in/, "no stop where nobody named an account");
  assert.match(line!, /code sent to the user and a check that one is human are theirs/);
  assert.doesNotMatch(line!, /password|sign-in page/i, "decided in ADR-0443");
  assert.doesNotMatch(line!, /\b(?:he|him|his)\b/, "in a chat that would be the person he writes to");
  assert.doesNotMatch(line!, /@|Google Account/, "my_accounts is private; Dive's live model may learn from what it gets");
});

test("E-2868: what reaches Google's live model when Dive opens: the line about accounts, and none of his accounts", async (t) => {
  const live = await startFakeLive((m, talk) => { if (m.setup) talk.say({ setupComplete: {} }); });
  const x = testApp({}, { IMPEX_GEMINI_BASE_URL: `${live.url}/v1beta/openai` }, { platform: "linux", fetch: google({ was: "owner@example.com", signsInAs: "owner@example.com", grants: GMAIL_SCOPE }) });
  t.after(async () => { x.app.close(); await live.close(); });
  x.app.vault.create(PASS);
  x.app.vault.put("account.google", JSON.stringify({ ...CLIENT, refreshToken: "1//OLD-REFRESH", scope: GMAIL_SCOPE, address: "owner@example.com" }));
  x.app.accounts.worked("google");
  assert.equal(x.app.accounts.list()[0]!.identity, "owner@example.com");
  x.app.dive.store.change({ mode: "live" });
  const talk = x.app.dive.open({ screen: { x: 0, y: 0, w: 1920, h: 1080 }, screens: 1, own: [] }, () => {}, () => {});
  for (let i = 0; i < 300 && !live.talks[0]?.got[0]; i++) await new Promise((r) => setTimeout(r, 10));
  talk.close("done");
  const told = JSON.stringify(live.talks[0]!.got);
  assert.ok(told.includes(JSON.stringify(forDive([])[0]!).slice(1, -1)), "the line is in Dive's instructions");
  assert.doesNotMatch(told, /owner@example\.com|Google Account/);
});
