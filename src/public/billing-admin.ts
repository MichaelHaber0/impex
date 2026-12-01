import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { BillingFirewall } from "../billing/firewall.ts";

const page = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Billing &amp; Usage | IMPEX</title><link rel="stylesheet" href="/app.css">
<main><h1>Billing &amp; Usage</h1>
<form id="billing-login"><label for="billing-token">Admin access token</label>
<input id="billing-token" type="password" autocomplete="off" required><button>Load usage</button></form>
<p id="billing-status" role="status"></p>
<section id="billing-controls" hidden><button id="billing-stop-wa">Stop WhatsApp sends</button>
<button id="billing-stop-all">Stop all managed requests</button>
<p>Usage reflects IMPEX reservations. Confirm previous charges and provider balances in the provider’s billing console.</p>
<div id="billing-report"></div></section></main>
<script src="/admin/billing.js" defer></script></html>`;

const script = `
const find = id => document.getElementById(id);
const form = find('billing-login');
const status = find('billing-status');
let access;
async function call(path, method) {
  const res = await fetch('/admin/billing/' + path, { method, headers: { authorization: 'Bearer ' + access } });
  if (!res.ok) throw Error(res.status === 403 ? 'Access denied.' : 'Billing data is temporarily unavailable.');
  return res.json();
}
function section(report, title, data) {
  const heading = document.createElement('h2');
  heading.textContent = title;
  const pre = document.createElement('pre');
  pre.textContent = Array.isArray(data) && !data.length ? 'None recorded' : JSON.stringify(data, null, 2);
  report.append(heading, pre);
}
async function load() {
  const data = await call('usage', 'GET');
  const report = find('billing-report');
  report.replaceChildren();
  section(report, 'Platform budget', '$' + data.platformBudgetUsd.toFixed(2));
  section(report, 'Estimated authorized cost', '$' + data.estimatedAuthorizedCostUsd.toFixed(2));
  section(report, 'Remaining free quotas and reset dates', data.allowances.map(row => ({
    ...row, reset_at: row.reset_at ? new Date(row.reset_at).toISOString() : undefined,
    resetAt: row.resetAt ? new Date(row.resetAt).toISOString() : undefined,
  })));
  section(report, 'Reservations by service and user', data.usage);
  section(report, 'Blocked requests', data.blocked);
  section(report, 'Emergency stops', data.stopped);
  section(report, 'Billing risks', [
    data.pricingAvailable ? 'Only operations with current account-specific evidence can reserve quota.' : 'Pricing evidence is unavailable.',
    'Actual total spending and previous provider charges are unverified.',
  ]);
  find('billing-controls').hidden = false;
  status.textContent = 'Usage loaded.';
}
form.addEventListener('submit', async event => {
  event.preventDefault();
  access = find('billing-token').value;
  find('billing-token').value = '';
  find('billing-controls').hidden = true;
  try { await load(); } catch (error) { status.textContent = error.message; }
});
for (const [id, route] of [['billing-stop-wa', 'stop-whatsapp'], ['billing-stop-all', 'stop-all']]) {
  find(id).addEventListener('click', async () => {
    if (!confirm('Stop these managed outbound operations?')) return;
    try { await call(route, 'POST'); await load(); status.textContent = 'Emergency stop recorded.'; }
    catch (error) { status.textContent = error.message; }
  });
}
`;

export function billingAdmin(firewall: BillingFirewall, token: string | undefined,
  broker?: (control?: "whatsapp" | "all") => Promise<unknown>) {
  const secret = token && /^[a-f\d]{64}$/i.test(token) ? Buffer.from(`Bearer ${token}`) : undefined;
  return (req: IncomingMessage, res: ServerResponse, path: string, origin: string): boolean => {
    if (!secret || !(path === "/admin/billing" || path === "/admin/billing.js" || path.startsWith("/admin/billing/"))) return false;
    if (req.method === "GET" && path === "/admin/billing") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page);
      return true;
    }
    if (req.method === "GET" && path === "/admin/billing.js") {
      res.writeHead(200, { "content-type": "text/javascript; charset=utf-8" }).end(script);
      return true;
    }
    const authorization = Buffer.from(req.headers.authorization ?? "");
    if (authorization.length !== secret.length || !timingSafeEqual(authorization, secret)) {
      res.writeHead(403).end();
      return true;
    }
    if (req.method === "GET" && path === "/admin/billing/usage") {
      if (broker) {
        void broker().then((snapshot) => {
          res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(snapshot));
        }).catch(() => res.writeHead(503).end());
        return true;
      }
      const snapshot = JSON.stringify(firewall.snapshot());
      res.writeHead(200, { "content-type": "application/json" }).end(snapshot);
      return true;
    }
    if (req.method === "POST" && req.headers.origin === origin && ["/admin/billing/stop-all", "/admin/billing/stop-whatsapp"].includes(path)) {
      const service = path.endsWith("whatsapp") ? "whatsapp" : undefined;
      firewall.halt(service, "owner-emergency-stop");
      if (broker) {
        void broker(service ?? "all").then(() => {
          res.writeHead(200, { "content-type": "application/json" }).end('{"stopped":true}');
        }).catch(() => res.writeHead(503).end());
        return true;
      }
      res.writeHead(200, { "content-type": "application/json" }).end('{"stopped":true}');
      return true;
    }
    res.writeHead(404).end();
    return true;
  };
}
