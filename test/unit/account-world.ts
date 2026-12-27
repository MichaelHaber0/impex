// The IMPEX account's service (ADR-0424), the real one on 127.0.0.1, and computers that talk to it.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { createAccount, type Account } from "../../src/account/index.ts";
import { accountService } from "../../src/account/service.ts";
import { createSettings } from "../../src/config/settings.ts";
import { Accounts } from "../../src/public/accounts.ts";
import { PublicAssistant } from "../../src/public/assistant.ts";
import { createPlatform } from "../../src/public/platform.ts";
import { publicServer } from "../../src/public/server.ts";
import type { Sealer } from "../../src/secrets/seal.ts";

export const origin = "https://public.example";

export async function world(t: Pick<TestContext, "after">) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-account-"));
  const accounts = new Accounts(path.join(dir, "public.sqlite"), randomBytes(32));
  let time = Date.parse("2026-12-26T12:00:00Z");
  const now = () => time;
  const platform = createPlatform({ accounts, dataDir: dir, backupDir: path.join(dir, "bk"), adminToken: "a".repeat(40), memoryLimit: 1e12, now, policies: [], candidates: [], sendCode: async () => true, providers: () => undefined });
  const { server } = publicServer({ accounts, assistant: new PublicAssistant(accounts), origin, platform: platform.api, trustProxy: true, now });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const open: Account[] = [];
  t.after(() => new Promise<void>((r) => { for (const a of open) a.close(); server.closeAllConnections(); server.close(() => { accounts.close(); fs.rmSync(dir, { recursive: true, force: true }); r(); }); }));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const net = { down: false, seen: [] as Buffer[], before: undefined as ((path: string) => void | Promise<void>) | undefined, change: undefined as ((path: string, r: Response) => Response | Promise<Response>) | undefined };
  const fetcher = (from: string) => (async (url: string, init: RequestInit) => {
    if (net.down) throw new TypeError("fetch failed");
    const at = new URL(url).pathname;
    await net.before?.(at);
    net.seen.push(Buffer.from(JSON.stringify(init.headers)), Buffer.from(init.body as string));
    const r = await fetch(base + at, { ...init, headers: { ...init.headers as Record<string, string>, "x-impex-client-ip": from } });
    return net.change ? net.change(at, r) : r;
  }) as unknown as typeof fetch;
  const computer = (name: string, o: { sealer?: Sealer; ip?: string } = {}) => {
    const dataDir = path.join(dir, name);
    fs.mkdirSync(dataDir, { recursive: true });
    const settings = createSettings(path.join(dataDir, "settings.json"));
    const env: Record<string, string> = {}, logged: string[] = [];
    let changes = 0;
    const account = createAccount({ dataDir, settings, env, now, service: accountService(origin, fetcher(o.ip ?? "203.0.113.7")), sealer: o.sealer, onChanged: () => { changes++; }, log: (e, d) => logged.push(JSON.stringify([e, d])) });
    open.push(account);
    const file = (f: string) => path.join(dataDir, f);
    return {
      account, settings, dataDir, env, logged, changes: () => changes, file,
      write: (f: string, v: unknown) => { fs.mkdirSync(path.dirname(file(f)), { recursive: true }); fs.writeFileSync(file(f), JSON.stringify(v)); },
      read: (f: string) => JSON.parse(fs.readFileSync(file(f), "utf8")) as any,
      has: (f: string) => fs.existsSync(file(f)),
      notes: () => (JSON.parse(fs.readFileSync(file("memory.json"), "utf8")) as { items: { text: string }[] }).items.map((i) => i.text).sort(),
    };
  };
  return { dir, accounts, computer, net, fetcher, port: (server.address() as { port: number }).port, later: (ms: number) => { time += ms; }, now };
}
