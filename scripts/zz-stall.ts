import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { DEFAULT_VIEWPORTS, SiteBrowser } from "../src/sitebuilder/runner.ts";
import { startPreview } from "../src/sitebuilder/serve.ts";
import { renderSite } from "../src/sitebuilder/render.ts";
import { bistro } from "../test/fixtures/site-specs.ts";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stall-"));
const out = renderSite(bistro(), { now: new Date() });
for (const [f, c] of [...out.files, ...out.starters]) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), c); }
const vp = DEFAULT_VIEWPORTS.find((v) => v.name === "desktop")!;
const end = Date.now() + Number(process.argv[2]) * 1000; const ms: number[] = []; let bad = 0;
while (Date.now() < end) {
  const pv = await startPreview(dir); const b = await SiteBrowser.launch({ ports: [pv.port] }); const p: any = await b.newPage();
  const ev: string[] = []; const t0 = Date.now(); p.cdp.on((m: string, q: any) => { if (/^(Page|Fetch|Network\.(req|loading))/.test(m)) ev.push(`${Date.now() - t0} ${m} ${q.requestId ?? q.networkId ?? ""} ${q.request?.url ?? q.name ?? q.errorText ?? ""}`.slice(0, 160)); });
  await p.emulate(vp);
  for (let i = 0; i < 3; i++) { const r = await p.navigate(pv.url + "/index.html"); ms.push(r.loadMs); if (r.error) { bad++; console.log("STALL", i, r, [...p.inflight].map((x: string) => p.urls.get(x)), pv.log.slice(-15)); console.log(ev.slice(-60).join("\n")); } }
  p.close(); await b.close(); await pv.close();
}
ms.sort((a, b) => a - b); console.log("n", ms.length, "bad", bad, "median", ms[ms.length >> 1], "max", ms.at(-1));
fs.rmSync(dir, { recursive: true, force: true });
