// The window with the code for the iPhone (ADR-0457).
"use strict";
const $ = (id) => document.getElementById(id);
const only = (id) => { for (const s of ["scan", "code", "done"]) $(s).hidden = s !== id; };
const send = (t) => window.impexCall.send({ t });
$("again").onclick = () => { $("note").textContent = ""; send("again"); };
$("forget").onclick = () => { only("scan"); $("note").textContent = "All phones are forgotten."; send("forget"); };
window.impexCall.on((m) => {
  switch (m.t) {
    case "qr": {
      const c = $("qr"), g = c.getContext("2d"), n = m.rows.length + 8, k = Math.floor(c.width / n), at = Math.floor((c.width - n * k) / 2) + 4 * k;
      g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
      g.fillStyle = "#000";
      m.rows.forEach((row, y) => { for (let x = 0; x < row.length; x++) if (row[x] === "1") g.fillRect(at + x * k, at + y * k, k, k); });
      only("scan");
      break;
    }
    case "paired": $("words").textContent = `my pc ${m.code}`; $("note").textContent = ""; $("forget").hidden = false; only("code"); break;
    case "tied": $("note").textContent = ""; only("done"); break;
    case "server": $("forget").hidden = !m.phones; if (m.up && /server/.test($("note").textContent)) $("note").textContent = ""; break;
    case "note": $("note").textContent = m.text; break;
  }
});
send("ready");
