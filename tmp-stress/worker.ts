// TEMPORARY (E-53 investigation): one worker = a few real sealer round trips, every PowerShell start recorded.
import { spawnSync } from "node:child_process";
import { runSealer, type SealSpawn } from "../src/secrets/seal.ts";
const label = process.argv[2] ?? "?";
const rounds = Number(process.argv[3] ?? 3);
const spawn: SealSpawn = (c, a, o) => {
  const t = Date.now();
  const r = spawnSync(c, a, o) as unknown as { status: number | null; signal: string | null; stdout: string | null; stderr: string | null; error?: NodeJS.ErrnoException };
  console.log(JSON.stringify({ label, ms: Date.now() - t, status: r.status, signal: r.signal, code: r.error?.code, out: (r.stdout ?? "").length, err: (r.stderr ?? "").slice(0, 400) }));
  return r;
};
for (let i = 0; i < rounds; i++) {
  const key = Buffer.from("0123456789abcdef0123456789abcdef");
  try {
    const sealed = runSealer("Protect", key, spawn);
    const back = runSealer("Unprotect", sealed, spawn);
    if (!back.equals(key)) console.log(JSON.stringify({ label, FAIL: "mismatch" }));
  } catch (e) { console.log(JSON.stringify({ label, FAIL: String(e) })); }
}
