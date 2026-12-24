// What a talk with Dive costs the computer: adds three measurements to the version's own window check (scripts/dive-steps.ts), in the copy
// under test, and the check runs them with its pretend Google: IMPEX's window alone, Dive on with a still screen, Dive on with a moving one.
import fs from "node:fs";
import path from "node:path";
const file = path.join(process.argv[2] ?? "under-test", "scripts/dive-steps.ts");
let s = fs.readFileSync(file, "utf8");
const step = (name, before, after) => `    [${JSON.stringify(name)}, async () => {
      const { execFileSync, spawn } = await import("node:child_process");
      const take = (): any[] => JSON.parse(execFileSync("powershell.exe", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | ? { $_.Name -match '^(electron|node|powershell|MsMpEng|dwm)' } | % { [pscustomobject]@{ id = $_.ProcessId; name = $_.Name; line = [string]$_.CommandLine; cpu = ([double]$_.KernelModeTime + [double]$_.UserModeTime) / 1e7; mb = [math]::Round($_.WorkingSetSize / 1MB) } } | ConvertTo-Json -Compress"], { encoding: "utf8", maxBuffer: 1 << 26 }));
      const label = (p: any) => (p.name.startsWith("electron") ? "window " + (/--type=([\\w-]+)/.exec(p.line)?.[1] ?? "main") + (/sub-type=([\\w.]+)/.exec(p.line)?.[1]?.replace(/^.*\\./, " ") ?? "") : p.name.startsWith("node") ? (/window-check/.test(p.line) ? "(the pretend Google)" : "IMPEX") : p.name.startsWith("powershell") ? "Dive's helper" : p.name);
      ${before}
      await sleep(5000);
      const t0 = Date.now(), a = take(), p0 = h.live.talks.at(-1)?.pictures ?? 0, s0 = h.live.talks.at(-1)?.sounds ?? 0;
      let bytes = 0, last: Buffer | undefined;
      const watch = setInterval(() => { const now = h.live.talks.at(-1)?.lastPicture; if (now && now !== last) { bytes += now.length; last = now; } }, 50);
      await sleep(30_000);
      clearInterval(watch);
      const b = take(), s = (Date.now() - t0) / 1000, sums = new Map<string, [number, number]>();
      ${after}
      for (const p of b) { const was = a.find((x) => x.id === p.id); if (!was) continue; const k = label(p), [c, m] = sums.get(k) ?? [0, 0]; sums.set(k, [c + (p.cpu - was.cpu) / s * 100, m + p.mb]); }
      const mine = [...sums].filter(([k]) => /^(window|IMPEX|Dive)/.test(k));
      return \`\${mine.reduce((n, [, v]) => n + v[0], 0).toFixed(0)} percent of ONE of \${(await import("node:os")).cpus().length} cores, \${mine.reduce((n, [, v]) => n + v[1], 0)} MB; pictures \${(h.live.talks.at(-1)?.pictures ?? 0) - p0}, together \${Math.round(bytes / 1024)} KB, pieces of sound \${(h.live.talks.at(-1)?.sounds ?? 0) - s0} in \${s.toFixed(0)} s; \` + [...sums].sort((x, y) => y[1][0] - x[1][0]).map(([k, v]) => \`\${k} \${v[0].toFixed(1)} % \${v[1]} MB\`).join(", ");
    }],
`;
const moving = `const film = path.join(process.env.TEMP!, "moving.html");
      fs.writeFileSync(film, "<!doctype html><title>Holiday film</title><body style='margin:0;overflow:hidden'><canvas></canvas><script>const c = document.querySelector('canvas'), g = c.getContext('2d'); c.width = innerWidth; c.height = innerHeight; let n = 0; setInterval(() => { n++; for (let i = 0; i < 60; i++) { g.fillStyle = 'hsl(' + (n * 7 + i * 23) % 360 + ' 70% 50%)'; g.fillRect((i * 97 + n * 11) % c.width, (i * 53 + n * 5) % c.height, 160, 120); } }, 33);</script>");
      const player = spawn("C:\\\\Program Files (x86)\\\\Microsoft\\\\Edge\\\\Application\\\\msedge.exe", ["--app=file:///" + film.replaceAll("\\\\", "/"), "--user-data-dir=" + path.join(process.env.TEMP!, "film-profile"), "--no-first-run", "--window-size=1500,900", "--window-position=100,40"], { stdio: "ignore" });`;
const first = '    ["Dive opens from the tray and asks who may look, before anything is sent"', later = '    ["passwords on the screen: it stops looking and says so, and goes on once the window is gone"';
for (const mark of [first, later]) if (!s.includes(mark)) { console.error(`the check has no step ${mark}`); process.exit(1); }
s = s.replace(first, () => step("LOAD: IMPEX's window, no Dive", "", "") + first);
s = s.replace(later, () => step("LOAD: Dive listens and looks, the screen stands still", "", "") + step("LOAD: the same, a film runs over most of the screen", moving, 'execFileSync("taskkill", ["/f", "/t", "/pid", String(player.pid)]);') + later);
fs.writeFileSync(file, s);
console.log("three measurements added");
