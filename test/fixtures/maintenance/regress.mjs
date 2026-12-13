// Regression test of the maintenance acceptance site (ADR-0273): every page a page links to exists. Copied into the
// generated test site and run by IMPEX's maintenance module as "node regress.mjs" (a real child process, no network).
import fs from "node:fs";
const missing = [];
for (const f of fs.readdirSync(".").filter((x) => x.endsWith(".html"))) {
  for (const m of fs.readFileSync(f, "utf8").matchAll(/href="([\w-]+\.html)"/g)) if (!fs.existsSync(m[1])) missing.push(`${f} -> ${m[1]}`);
}
if (missing.length) { console.error(`missing pages: ${missing.join(", ")}`); process.exit(1); }
console.log("every linked page exists");
