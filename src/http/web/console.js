// The live log page (/console). A file of its own: the server's rules let no script inside a page run (GitHub 219).
const token = (() => { try { return localStorage.getItem("impex.token"); } catch { return null; } })();
const box = document.getElementById("log");
let rows = [], since = "", level = "all", paused = false, cleared = "";
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const fmt = (l) => {
  const { ts, level: lv, event, ...rest } = l;
  const kv = Object.entries(rest).map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`).join("  ");
  const t = ts ? new Date(ts).toLocaleTimeString([], { hour12: false }) : "";
  return `<div class="row ${esc(lv)}"><span class="t">${t}</span><span class="lv">${esc(lv || "")}</span><span><span class="ev">${esc(event || "")}</span>  <span class="kv">${esc(kv)}</span></span></div>`;
};
function render() {
  const q = document.getElementById("q").value.toLowerCase();
  const shown = rows.filter((l) => (!cleared || l.ts > cleared) && (level === "all" || (level === "warn" ? l.level !== "info" : l.level === "error")) && (!q || JSON.stringify(l).toLowerCase().includes(q)));
  const stick = box.scrollTop + box.clientHeight >= box.scrollHeight - 40;
  box.innerHTML = shown.length ? shown.slice(-600).map(fmt).join("") : `<div class="empty">Nothing to show${q || level !== "all" ? " for this filter" : " yet"}.</div>`;
  if (stick) box.scrollTop = box.scrollHeight;
  const recent = rows.filter((l) => l.ts > new Date(Date.now() - 3600e3).toISOString());
  document.getElementById("counts").innerHTML = `last hour: <b style="color:var(--error)">${recent.filter((l) => l.level === "error").length}</b> errors · <b style="color:var(--warn)">${recent.filter((l) => l.level === "warn").length}</b> warnings`;
}
async function poll() {
  if (!paused) {
    try {
      const r = await fetch(`/v1/logs?limit=${since ? 400 : 800}${since ? `&since=${encodeURIComponent(since)}` : ""}`, { headers: { authorization: "Bearer " + token } });
      if (!r.ok) throw new Error(String(r.status));
      const { lines } = await r.json();
      if (lines.length) { rows = rows.concat(lines).slice(-3000); since = lines[lines.length - 1].ts || since; render(); }
      else if (!rows.length) render();
      document.getElementById("dot").className = "dot";
    } catch {
      document.getElementById("dot").className = "dot off";
      if (!rows.length) box.innerHTML = `<div class="empty">${token ? "IMPEX is not answering (it may be restarting). Retrying…" : "Open the console from IMPEX's settings so it can sign in."}</div>`;
    }
  }
  setTimeout(poll, 1500);
}
for (const id of ["all", "warn", "error"]) document.getElementById(id).onclick = () => {
  level = id;
  for (const b of ["all", "warn", "error"]) document.getElementById(b).setAttribute("aria-pressed", String(b === id));
  render();
};
document.getElementById("q").oninput = render;
document.getElementById("pause").onclick = (e) => { paused = !paused; e.target.setAttribute("aria-pressed", String(paused)); e.target.textContent = paused ? "Resume" : "Pause"; };
document.getElementById("clear").onclick = () => { cleared = rows.length ? rows[rows.length - 1].ts : ""; render(); };
poll();
