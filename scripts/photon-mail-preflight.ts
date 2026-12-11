// Read-only check that the Photon API key a deploy would give the broker can do what email needs, for the right project (ADR-0178).
// It sends only GET requests, prints pass/fail and HTTP status codes, and never prints a key, a secret or a message.
//   node scripts/photon-mail-preflight.ts --env <file> --project pho_prj_... --domain mail.impex.dpdns.org [--key-name NAME] [--project-name NAME] [--org pho_org_...]
// The env file is read here only (NAME=value lines). `--key-name` defaults to IMPEX_BROKER_PHOTON_MAIL_KEY; to test the existing
// public-line key before it is copied, pass the name it has in its own file with `--key-name`.
import { readFileSync } from "node:fs";
import { photonMailApi } from "../src/billing/photon-mail-api.ts";
import { PhotonApiError, type PhotonMailApi } from "../src/billing/photon-mail.ts";

export interface PreflightCheck { name: string; ok: boolean; detail: string }

const status = (e: unknown) => (e instanceof PhotonApiError ? `HTTP ${e.status}` : "no answer");

/** What the read-only calls say. Writes (users, spaces, messages, attachments) are not tried here: the iMessage line already uses them with this key. */
export async function preflight(api: PhotonMailApi, o: { domain: string; organization?: boolean }): Promise<PreflightCheck[]> {
  const out: PreflightCheck[] = [];
  const run = async <T>(name: string, work: () => Promise<T>, judge: (v: T) => { ok: boolean; detail: string }) => {
    try { out.push({ name, ...judge(await work()) }); } catch (e) { out.push({ name, ok: false, detail: status(e) }); }
  };
  await run("project reachable and email sending policy readable (platforms:read)", () => api.policy(), (p) => ({ ok: true, detail: p.paused || p.organizationPaused ? "readable, sending is PAUSED by Photon" : "readable" }));
  await run(`domain ${o.domain} is connected to this project and healthy`, () => api.domain(o.domain), (d) => d ? { ok: d.healthy, detail: d.healthy ? "connected, healthy" : "connected, NOT healthy yet" } : { ok: false, detail: "not connected to this project" });
  await run("usage readable (billing read)", () => api.usage(), (u) => ({ ok: true, detail: `${u.cents} cents used so far` }));
  if (o.organization) await run("organization credit readable (optional)", () => api.credit(), (c) => c ? { ok: true, detail: `${c.cents} cents of credit` } : { ok: false, detail: "the key cannot read it; the broker will count locally only" });
  return out;
}

function parse(file: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const hit = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (hit && !line.trim().startsWith("#")) m.set(hit[1]!, hit[2]!.replace(/^["']|["']$/g, ""));
  }
  return m;
}

async function main() {
  const args = new Map<string, string>();
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 2) args.set(argv[i]!.replace(/^--/, ""), argv[i + 1] ?? "");
  const file = args.get("env"), project = args.get("project"), domain = args.get("domain");
  if (!file || !project || !domain || !/^pho_prj_[\w-]+$/.test(project)) { console.error("Usage: --env <file> --project pho_prj_... --domain <domain> [--key-name NAME] [--org pho_org_...]"); process.exit(2); }
  const env = parse(file);
  const keyName = args.get("key-name") || "IMPEX_BROKER_PHOTON_MAIL_KEY";
  const key = env.get(keyName);
  if (!key) { console.error(`${keyName} is not in that file.`); process.exit(2); }
  const org = args.get("org");
  const checks = await preflight(photonMailApi({ apiKey: key, projectId: project, ...(org ? { organizationId: org } : {}) }), { domain, organization: Boolean(org) });
  for (const c of checks) console.log(`${c.ok ? "PASS" : "FAIL"}  ${c.name}: ${c.detail}`);
  const projectInFile = env.get(args.get("project-name") || "IMPEX_BROKER_PHOTON_PROJECT_ID");
  if (projectInFile && projectInFile !== project) { console.log(`FAIL  the project id in the file differs from the expected one`); process.exit(1); }
  process.exit(checks.filter((c) => !c.name.includes("optional")).every((c) => c.ok) ? 0 : 1);
}

if (import.meta.url === `file://${process.argv[1]}`) void main();
