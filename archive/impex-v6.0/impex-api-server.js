#!/usr/bin/env node
/**
 * ╔═══════════════════════════════════════════════════════════╗
 * ║  IMPEX API SERVER                                          ║
 * ║  Connect any project to IMPEX via REST API                 ║
 * ║                                                            ║
 * ║  Start:  node impex-api-server.js                          ║
 * ║  Default port: 4242                                        ║
 * ╚═══════════════════════════════════════════════════════════╝
 */
'use strict';

const http  = require('http');
const https = require('https');
const fs    = require('fs');
const path  = require('path');
const os    = require('os');
const crypto = require('crypto');
const { execSync, exec, execFile, execFileSync, spawn } = require('child_process');

function runPs(script, timeout = 10000) {
  return execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script],
    { timeout, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
  );
}

// ── System control (Windows only) ────────────────────────────
function sysAction(action, value) {
  const v = String(value ?? '');
  switch(action) {
    case 'volume': {
      const parsed = parseInt(v, 10);
      const vol = Math.min(100, Math.max(0, Number.isNaN(parsed) ? 50 : parsed));
      try {
        execSync(`powershell -NoProfile -NonInteractive -WindowStyle Hidden -Command "[audio.AudioManager]::Volume=${vol/100}" 2>nul || nircmd.exe setsysvolume ${Math.round(vol*655.35)}`, {shell:'cmd.exe',timeout:5000,stdio:'pipe'});
      } catch {}
      // Reliable fallback: PowerShell Set-Volume
      try {
        runPs(`$wsh=New-Object -ComObject WScript.Shell; for($i=0;$i -lt 50;$i++){$wsh.SendKeys([char]174)}; for($i=0;$i -lt ${Math.round(vol/2)};$i++){$wsh.SendKeys([char]175)}`, 8000);
      } catch {}
      return { ok:true, volume:vol };
    }
    case 'screenshot': {
      const fp = path.join(os.homedir(), '.impex', 'builds', 'screenshot_'+Date.now()+'.png');
      fs.mkdirSync(path.dirname(fp), { recursive: true });
      runPs(`Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Screen]::PrimaryScreen | ForEach-Object { $bitmap = New-Object System.Drawing.Bitmap($_.Bounds.Width,$_.Bounds.Height); $g=[System.Drawing.Graphics]::FromImage($bitmap); $g.CopyFromScreen($_.Bounds.Location,[System.Drawing.Point]::Empty,$_.Bounds.Size); $bitmap.Save('${fp.replace(/'/g,"''")}'); $g.Dispose(); $bitmap.Dispose(); }`, 15000);
      return { ok:true, path:fp };
    }
    case 'notify': {
      const msg = v.replace(/[\r\n]+/g, ' ').replace(/'/g,"''");
      runPs(`[void][System.Reflection.Assembly]::LoadWithPartialName('System.Windows.Forms'); $n=New-Object System.Windows.Forms.NotifyIcon; $n.Icon=[System.Drawing.SystemIcons]::Information; $n.BalloonTipTitle='IMPEX'; $n.BalloonTipText='${msg}'; $n.Visible=$true; $n.ShowBalloonTip(3000); Start-Sleep -s 4; $n.Dispose()`, 10000);
      return { ok:true };
    }
    case 'open_app': {
      const trimmed = v.trim();
      if (!trimmed) return { error: 'app name required' };
      const APPS = {chrome:'chrome.exe',firefox:'firefox.exe',edge:'msedge.exe',notepad:'notepad.exe',
        calculator:'calc.exe',explorer:'explorer.exe',cmd:'cmd.exe',powershell:'powershell.exe',
        spotify:'Spotify.exe',discord:'Discord.exe',steam:'Steam.exe',code:'code.exe',vscode:'code.exe',
        word:'winword.exe',excel:'excel.exe',outlook:'outlook.exe',terminal:'wt.exe',paint:'mspaint.exe'};
      const app = APPS[trimmed.toLowerCase()] || trimmed;
      if (!APPS[trimmed.toLowerCase()] && /["\r\n&|<>^%;]/.test(app)) {
        return { error: 'Invalid characters in app name' };
      }
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', `Start-Process '${app.replace(/'/g,"''")}'`], { windowsHide: true }, () => {});
      return { ok:true, opened:app };
    }
    case 'open_url': {
      let parsedUrl;
      try { parsedUrl = new URL(v.trim()); } catch { return { error: 'Invalid URL' }; }
      if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
        return { error: 'Only http and https URLs are allowed' };
      }
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', `Start-Process '${parsedUrl.href.replace(/'/g,"''")}'`], { windowsHide: true }, () => {});
      return { ok:true, url:parsedUrl.href };
    }
    case 'clipboard_write': {
      const safe = v.replace(/'/g,"''");
      runPs(`Set-Clipboard -Value '${safe}'`, 5000);
      return { ok:true };
    }
    case 'clipboard_read': {
      const out = runPs('Get-Clipboard', 5000).trim();
      return { ok:true, content:out };
    }
    case 'processes': {
      const out = runPs('Get-Process | Sort-Object CPU -Descending | Select-Object -First 10 Name,Id,CPU,WS | ConvertTo-Json', 10000);
      const raw = out.trim();
      const parsed = raw ? JSON.parse(raw) : [];
      return { ok:true, processes: Array.isArray(parsed) ? parsed : [parsed] };
    }
    case 'wifi': {
      const out = execSync(`netsh wlan show interfaces`, {shell:'cmd.exe',timeout:5000,encoding:'utf8'});
      const ssid = out.match(/SSID\s*:\s*(.+)/)?.[1]?.trim();
      const sig  = out.match(/Signal\s*:\s*(.+)/)?.[1]?.trim();
      return { ok:true, ssid, signal:sig };
    }
    case 'ip': {
      const out = execSync(`ipconfig | findstr "IPv4"`, {shell:'cmd.exe',timeout:5000,encoding:'utf8'});
      return { ok:true, ip: out.trim().split('\n')[0].split(':').pop()?.trim() };
    }
    default:
      return { error: 'Unknown action: '+action };
  }
}

// ── Config ────────────────────────────────────────────────────
const BASE_DIR   = path.join(os.homedir(), '.impex');
const CFG_FILE   = path.join(BASE_DIR, 'config.json');
const MEM_FILE   = path.join(BASE_DIR, 'memory.json');
const KEYS_FILE  = path.join(BASE_DIR, 'api-keys.json');
const LOG_FILE   = path.join(BASE_DIR, 'api-server.log');
const MCP_FILE   = path.join(BASE_DIR, 'mcp.json');
const PORT       = parseInt(process.env.IMPEX_PORT || '4242');
const VERSION    = '6.0.0';

fs.mkdirSync(BASE_DIR, { recursive: true });

const INTEGRATIONS_FILE = path.join(BASE_DIR, 'integrations.json');
function loadCfg()  { try { return JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')); } catch { return {}; } }
function loadMem()  {
  try {
    const m = JSON.parse(fs.readFileSync(MEM_FILE, 'utf8'));
    return { facts: Array.isArray(m?.facts) ? m.facts : [], contacts: Array.isArray(m?.contacts) ? m.contacts : [], tasks: Array.isArray(m?.tasks) ? m.tasks : [], skills: m?.skills || {} };
  } catch { return { facts:[], contacts:[], tasks:[], skills:{} }; }
}
function saveMem(m) { fs.writeFileSync(MEM_FILE, JSON.stringify(m, null, 2)); }
function loadMcpCfg(){ try{return JSON.parse(fs.readFileSync(MCP_FILE,'utf8'));}catch{return{servers:[]};} }
function saveMcpCfg(c){ fs.writeFileSync(MCP_FILE,JSON.stringify(c,null,2)); }
function loadIntegrations() { try { const d = JSON.parse(fs.readFileSync(INTEGRATIONS_FILE,'utf8')); return Array.isArray(d) ? d : []; } catch { return []; } }
function saveIntegrations(d) { fs.writeFileSync(INTEGRATIONS_FILE, JSON.stringify(d,null,2)); }
function loadKeys() { try { return JSON.parse(fs.readFileSync(KEYS_FILE, 'utf8')); } catch { return {}; } }
function saveKeys(k){ fs.writeFileSync(KEYS_FILE, JSON.stringify(k, null, 2)); }
function log(msg)   { const line=`[${new Date().toISOString()}] ${msg}\n`; try{fs.appendFileSync(LOG_FILE,line);}catch{} }

// ── API Key Management ────────────────────────────────────────
function generateApiKey(label = 'default') {
  const keys = loadKeys();
  const key  = 'impex_' + crypto.randomBytes(24).toString('hex');
  keys[key]  = { label, created: new Date().toISOString(), calls: 0 };
  saveKeys(keys);
  return key;
}

function validateKey(key) {
  if (!key) return false;
  const keys = loadKeys();
  if (!keys[key]) return false;
  keys[key].calls++;
  keys[key].lastUsed = new Date().toISOString();
  saveKeys(keys);
  return true;
}

// Auto-generate a key on first run
function ensureDefaultKey() {
  const keys = loadKeys();
  if (Object.keys(keys).length === 0) {
    const key = generateApiKey('default');
    console.log('\n  ┌─────────────────────────────────────────────────┐');
    console.log('  │  IMPEX API KEY (save this!)                       │');
    console.log('  │                                                   │');
    console.log('  │  ' + key + '  │');
    console.log('  │                                                   │');
    console.log('  │  Add to any project:                              │');
    console.log('  │  IMPEX_API_KEY=' + key.substring(0,20)+'...          │');
    console.log('  │  IMPEX_API_URL=http://localhost:' + PORT + '            │');
    console.log('  └─────────────────────────────────────────────────┘\n');
    return key;
  }
  return Object.keys(keys)[0];
}

// ── Groq API call ─────────────────────────────────────────────
const GROQ_MODELS = {
  'fast':   'llama-3.1-8b-instant',
  'smart':  'llama-3.3-70b-versatile',
  'best':   'openai/gpt-oss-120b',
  'fastest':'openai/gpt-oss-20b',
};
const MAX_TOK = {
  'llama-3.1-8b-instant': 8192,
  'llama-3.3-70b-versatile': 32768,
  'openai/gpt-oss-120b': 16384,
  'openai/gpt-oss-20b': 8192,
  'meta-llama/llama-4-scout-17b-16e-instruct': 8192,
};

// Token windows per model for rate limiting
const _wins = {};
function _track(model, tokens) {
  if (!_wins[model]) _wins[model] = [];
  _wins[model].push({ ts: Date.now(), n: tokens });
  _wins[model] = _wins[model].filter(e => Date.now()-e.ts < 60000);
}
async function _throttle(model, est) {
  const lim = { 'llama-3.1-8b-instant':6000,'llama-3.3-70b-versatile':12000,'openai/gpt-oss-120b':8000,'openai/gpt-oss-20b':8000 }[model]||8000;
  const now = Date.now();
  if (_wins[model]) _wins[model] = _wins[model].filter(e => now - e.ts < 60000);
  const used = (_wins[model]||[]).reduce((s,e)=>s+e.n,0);
  if (used+est > lim*0.85) {
    const oldest = (_wins[model]||[{ts:now}])[0].ts;
    const wait = Math.max(0, oldest+61000-now);
    if (wait>500) await new Promise(r=>setTimeout(r,wait+500));
  }
}

async function groqCall({ messages, model, system, tools, max_tokens, temperature=0.2 }) {
  const cfg = loadCfg();
  const apiKey = process.env.GROQ_API_KEY || cfg.groqKey;
  if (!apiKey) throw new Error('No GROQ_API_KEY configured. Run IMPEX once to set it up.');

  const resolvedModel = GROQ_MODELS[model] || model || 'llama-3.3-70b-versatile';
  const mem  = loadMem();
  const facts = (mem.facts||[]).slice(0,4).map(f=>String(f).split(':').pop().trim().substring(0,50)).join('; ');
  const defaultSys = `IMPEX API: Michael Haber's AI. Jarvis tone, say sir. Direct, no filler. Core CRM builder.${facts?' Facts: '+facts+'.':''}`;

  const body = JSON.stringify({
    model: resolvedModel,
    max_tokens: max_tokens || MAX_TOK[resolvedModel] || 8192,
    temperature,
    messages: [{ role:'system', content: system||defaultSys }, ...messages],
    ...(tools&&tools.length ? { tools, tool_choice:'auto' } : {}),
  });

  await _throttle(resolvedModel, Math.ceil(body.length/4));

  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: 'api.groq.com',
      path: '/openai/v1/chat/completions',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + apiKey,
        'Content-Length': Buffer.byteLength(body),
      },
    }, (res) => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => {
        try {
          const j = JSON.parse(d);
          if (j.error) {
            const msg = typeof j.error === 'string' ? j.error : (j.error.message || JSON.stringify(j.error));
            reject(new Error(msg));
            return;
          }
          if (res.statusCode >= 400) {
            reject(new Error(`Groq HTTP ${res.statusCode}: ${d.substring(0,200)}`));
            return;
          }
          if (j.usage) _track(resolvedModel, j.usage.total_tokens||0);
          resolve(j);
        } catch(e) { reject(new Error(`Parse error (HTTP ${res.statusCode}): `+d.substring(0,200))); }
      });
    });
    req.on('error', reject);
    req.setTimeout(120000, ()=>{ req.destroy(); reject(new Error('Timeout')); });
    req.write(body);
    req.end();
  });
}

// ── Memory tools ──────────────────────────────────────────────
function nextUniqueId(list) {
  let id = Date.now();
  while (list.some(item => item.id === id)) id++;
  return id;
}

function memoryHandler(action, data = {}) {
  const m = loadMem();
  switch(action) {
    case 'get':     return { facts: m.facts, contacts: m.contacts, tasks: m.tasks };
    case 'facts':   return { facts: m.facts };
    case 'contacts':return { contacts: m.contacts };
    case 'tasks':   return { tasks: m.tasks.filter(t=>t.status!=='done') };
    case 'remember':
      if(!data.fact) return { error: 'fact required' };
      if(!m.facts.includes(data.fact)) { m.facts.push(data.fact); saveMem(m); }
      return { ok: true, fact: data.fact };
    case 'add_task': {
      if(!data.title) return { error: 'title required' };
      const task = { id:nextUniqueId(m.tasks), title:data.title, project:data.project||'General',
        priority:data.priority||'medium', due:data.due||null, status:'todo',
        created:new Date().toLocaleDateString() };
      m.tasks.push(task);
      saveMem(m);
      return { ok: true, task };
    }
    case 'complete_task': {
      if(!data.title) return { error: 'title required' };
      const idx = m.tasks.findIndex(t=>String(t.title||'').toLowerCase().includes(String(data.title).toLowerCase())&&t.status==='todo');
      if(idx<0) return { error: 'Task not found: '+data.title };
      m.tasks[idx].status='done'; m.tasks[idx].completed=new Date().toLocaleDateString();
      saveMem(m);
      return { ok: true, completed: m.tasks[idx].title };
    }
    case 'add_contact': {
      if(!data.name) return { error: 'name required' };
      const contact = { id:nextUniqueId(m.contacts), name:data.name, role:data.role||'', company:data.company||'',
        email:data.email||'', phone:data.phone||'', notes:data.notes||'',
        added:new Date().toLocaleDateString() };
      m.contacts.push(contact);
      saveMem(m);
      return { ok: true, contact };
    }
    default:
      return { error: 'Unknown action: '+action };
  }
}

// ── HTTP Router ───────────────────────────────────────────────
function parseBody(req, maxBytes = 5 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    req.on('data', chunk => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        const err = new Error('Request body too large');
        err.statusCode = 413;
        req.destroy();
        reject(err);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) { resolve({}); return; }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          const err = new Error('Request body must be a JSON object');
          err.statusCode = 400;
          reject(err);
          return;
        }
        resolve(parsed);
      } catch {
        const err = new Error('Invalid JSON body');
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on('error', err => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function reply(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  });
  res.end(body);
}

function auth(req, res) {
  // Accept key via: Authorization: Bearer impex_xxx  OR  X-API-Key: impex_xxx
  const authH = req.headers['authorization']||'';
  const keyH  = req.headers['x-api-key']||'';
  const key   = authH.replace(/^Bearer\s+/i,'').trim() || keyH.trim();
  if (!validateKey(key)) {
    reply(res, 401, { error: 'Invalid or missing API key', hint: 'Use X-API-Key header or Authorization: Bearer <key>' });
    return false;
  }
  return true;
}

// ── Request Handler ───────────────────────────────────────────
async function handleRequest(req, res) {
  const url    = (req.url || '/').split('?')[0];
  const method = req.method;

  // CORS preflight
  if (method === 'OPTIONS') { reply(res, 200, {}); return; }

  log(`${method} ${url}`);

  // ── Public routes (no auth) ──
  if (url === '/' && method === 'GET') {
    reply(res, 200, {
      name: 'IMPEX API Server',
      version: VERSION,
      status: 'online',
      endpoints: {
        'POST /ask':     'Ask IMPEX anything (no tools)',
        'POST /run':     'Run IMPEX with full tools',
        'POST /chat':    'Multi-turn conversation',
        'POST /analyze': 'Business idea analysis (FLERDS + Haber Rule)',
        'POST /generate':'Generate text/content',
        'GET  /memory':  'Read all stored memory',
        'POST /memory':  'Write to memory (remember, add_task, add_contact)',
        'GET  /brief':   'Daily business brief',
        'GET  /tasks':   'Open tasks',
        'GET  /contacts':'CRM contacts',
        'GET  /status':  'IMPEX status',
        'GET  /models':  'Available models',
        'POST /keys/new':'Generate a new API key',
      },
    });
    return;
  }

  if (url === '/status' && method === 'GET') {
    const keys = loadKeys();
    const mem  = loadMem();
    reply(res, 200, {
      status: 'online', version: VERSION, port: PORT,
      memory: { facts: (mem.facts||[]).length, contacts:(mem.contacts||[]).length, tasks:(mem.tasks||[]).filter(t=>t.status==='todo').length },
      api_keys: Object.keys(keys).length,
    });
    return;
  }

  if (url === '/models' && method === 'GET') {
    reply(res, 200, {
      models: {
        fast:    { id:'llama-3.1-8b-instant',    speed:'560 t/s', tpm:6000,  use:'chat, quick answers' },
        smart:   { id:'llama-3.3-70b-versatile', speed:'280 t/s', tpm:12000, use:'builds, code, analysis' },
        best:    { id:'openai/gpt-oss-120b',      speed:'500 t/s', tpm:8000,  use:'frontier quality, reasoning' },
        fastest: { id:'openai/gpt-oss-20b',       speed:'1000 t/s',tpm:8000,  use:'fastest responses' },
      },
    });
    return;
  }

  // ── /webhook (receive external triggers, public via secret) ──
  if (url === '/webhook' && method === 'POST') {
    let body;
    try { body = await parseBody(req); }
    catch (e) { reply(res, e.statusCode || 400, { error: e.message }); return; }

    const { secret, event, data: wData } = body;
    if (!secret || typeof secret !== 'string') {
      reply(res, 401, { error: 'Invalid webhook secret' });
      return;
    }
    const integs = loadIntegrations();
    const webhook = integs.find(i => i.enabled !== false && i.type === 'webhook' && i.config?.secret && i.config.secret === secret);
    if (!webhook) { reply(res, 401, { error: 'Invalid webhook secret' }); return; }

    log('Webhook received: '+event+' from '+webhook.name);
    groqCall({
      messages:[{role:'user',content:`Webhook event received: ${event}
Data: ${JSON.stringify(wData||{}).substring(0,500)}
Process this webhook from "${webhook.name}" and take appropriate action.`}],
      model:'fast',
      system:'You are IMPEX handling an automated webhook event. Be brief and action-oriented.'
    }).then(r => {
      log('Webhook AI response: '+( r.choices?.[0]?.message?.content||'').substring(0,200));
    }).catch(e => log('Webhook error: '+e.message));
    reply(res, 200, { ok:true, received: event });
    return;
  }

  // ── All other routes require auth ──
  if (!auth(req, res)) return;

  let body = {};
  if (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') {
    try { body = await parseBody(req); }
    catch (e) { reply(res, e.statusCode || 400, { error: e.message }); return; }
  }

  // ── /ask ──────────────────────────────────────────────────
  if (url === '/ask' && method === 'POST') {
    const { prompt, model='fast', system, context } = body;
    if (!prompt) { reply(res, 400, { error: 'prompt required' }); return; }
    try {
      const messages = context
        ? [{ role:'user', content:context }, { role:'user', content:prompt }]
        : [{ role:'user', content:prompt }];
      const resp  = await groqCall({ messages, model, system });
      const text  = resp.choices?.[0]?.message?.content || '';
      reply(res, 200, { result: text, model: GROQ_MODELS[model]||model, tokens: resp.usage?.total_tokens });
    } catch(e) { reply(res, 500, { error: e.message }); }
    return;
  }

  // ── /generate ─────────────────────────────────────────────
  if (url === '/generate' && method === 'POST') {
    const { prompt, model='smart', system, temperature=0.7 } = body;
    if (!prompt) { reply(res, 400, { error: 'prompt required' }); return; }
    try {
      const resp = await groqCall({ messages:[{role:'user',content:prompt}], model, system, temperature });
      reply(res, 200, { result: resp.choices?.[0]?.message?.content||'', tokens: resp.usage?.total_tokens });
    } catch(e) { reply(res, 500, { error: e.message }); }
    return;
  }

  // ── /chat ─────────────────────────────────────────────────
  if (url === '/chat' && method === 'POST') {
    // Multi-turn: pass full messages array
    const { messages, model='smart', system } = body;
    if (!messages||!Array.isArray(messages)) { reply(res, 400, { error: 'messages[] required' }); return; }
    try {
      const resp   = await groqCall({ messages, model, system });
      const msg    = resp.choices?.[0]?.message;
      reply(res, 200, { message: msg, tokens: resp.usage?.total_tokens });
    } catch(e) { reply(res, 500, { error: e.message }); }
    return;
  }

  // ── /analyze ──────────────────────────────────────────────
  if (url === '/analyze' && method === 'POST') {
    const { idea, topic } = body;
    const input = idea || topic;
    if (!input) { reply(res, 400, { error: 'idea or topic required' }); return; }
    const sys = 'You are IMPEX analyzing a business idea for Michael Haber. '+
      'Apply: Haber Decision Rule (does this create a repeatable flow that controls distribution?), '+
      'BEACHHEAD DOCTRINE (dominate one lane first), FLERDS 2.0 (Flow/Leverage/Expand/Retention/Distribution/Standardize). '+
      'Format: GO or IGNORE verdict, then 3 bullet points max. Under 120 words.';
    try {
      const resp = await groqCall({ messages:[{role:'user',content:input}], model:'smart', system:sys });
      const text  = resp.choices?.[0]?.message?.content||'';
      // Extract verdict
      const verdict = text.match(/\b(GO|IGNORE)\b/)?.[1]||'UNCLEAR';
      reply(res, 200, { verdict, analysis: text, tokens: resp.usage?.total_tokens });
    } catch(e) { reply(res, 500, { error: e.message }); }
    return;
  }

  // ── /run ──────────────────────────────────────────────────
  if (url === '/run' && method === 'POST') {
    // Agent with tools — basic implementation (full IMPEX tools require runtime)
    const { task, model='smart' } = body;
    if (!task) { reply(res, 400, { error: 'task required' }); return; }
    try {
      const resp = await groqCall({ messages:[{role:'user',content:task}], model });
      reply(res, 200, { result: resp.choices?.[0]?.message?.content||'', note: 'Full tool execution requires IMPEX runtime', tokens: resp.usage?.total_tokens });
    } catch(e) { reply(res, 500, { error: e.message }); }
    return;
  }

  // ── /memory (GET) ─────────────────────────────────────────
  if (url === '/memory' && method === 'GET') {
    reply(res, 200, memoryHandler('get', {}));
    return;
  }
  if (url === '/memory/facts' && method === 'GET') {
    reply(res, 200, memoryHandler('facts', {}));
    return;
  }

  // ── /memory (POST) ────────────────────────────────────────
  if (url === '/memory' && method === 'POST') {
    const { action='remember', ...data } = body;
    reply(res, 200, memoryHandler(action, data));
    return;
  }

  // ── /brief ────────────────────────────────────────────────
  if (url === '/brief' && method === 'GET') {
    const mem = loadMem();
    const tasks    = (mem.tasks||[]).filter(t=>t.status==='todo');
    const highPri  = tasks.filter(t=>t.priority==='high');
    const contacts = mem.contacts||[];
    reply(res, 200, {
      date: new Date().toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',year:'numeric'}),
      high_priority: highPri,
      total_tasks: tasks.length,
      contacts: contacts.length,
      recent_facts: (mem.facts||[]).slice(-3),
      oath: 'Discipline + Adaptation = Inevitability',
    });
    return;
  }

  // ── /tasks ────────────────────────────────────────────────
  if (url === '/tasks' && method === 'GET') {
    reply(res, 200, memoryHandler('tasks', {}));
    return;
  }
  if (url === '/tasks' && method === 'POST') {
    reply(res, 200, memoryHandler('add_task', body));
    return;
  }

  // ── /contacts ─────────────────────────────────────────────
  if (url === '/contacts' && method === 'GET') {
    reply(res, 200, memoryHandler('contacts', {}));
    return;
  }
  if (url === '/contacts' && method === 'POST') {
    reply(res, 200, memoryHandler('add_contact', body));
    return;
  }

  // ── /keys/new ─────────────────────────────────────────────
  if (url === '/keys/new' && method === 'POST') {
    const { label='new-key' } = body;
    const key = generateApiKey(label);
    reply(res, 200, { key, label, message: 'Save this key — it won\'t be shown again' });
    return;
  }

  // ── /keys (list) ──────────────────────────────────────────
  if (url === '/keys' && method === 'GET') {
    const keys = loadKeys();
    // Never return the key values in list — just metadata
    const list = Object.entries(keys).map(([k,v])=>({
      key_preview: k.substring(0,12)+'...',
      label: v.label, created: v.created,
      calls: v.calls, lastUsed: v.lastUsed||'never',
    }));
    reply(res, 200, { keys: list });
    return;
  }

  // ── /system ───────────────────────────────────────────────
  if (url === '/system' && method === 'POST') {
    const { action, value } = body;
    if (!action) { reply(res, 400, { error: 'action required' }); return; }
    try {
      const result = sysAction(action, value);
      reply(res, 200, result);
    } catch(e) { reply(res, 500, { error: e.message }); }
    return;
  }

  // ── /run/command ─────────────────────────────────────────
  if (url === '/run/command' && method === 'POST') {
    const { command, cwd } = body;
    if (!command || typeof command !== 'string') { reply(res, 400, { error: 'command required' }); return; }
    try {
      const out = execSync(command, {
        shell:'cmd.exe', encoding:'utf8', timeout:30000,
        cwd: cwd || os.homedir(),
        maxBuffer: 2*1024*1024,
        stdio:['pipe','pipe','pipe']
      });
      reply(res, 200, { ok:true, output: out });
    } catch(e) { reply(res, 200, { ok:false, output:(e.stdout||'')+(e.stderr||''), error:e.message }); }
    return;
  }

  // ── /upload (file analysis) ──────────────────────────────
  // Accepts JSON with filename, content, prompt
  if (url === '/upload' && method === 'POST') {
    const { filename, content: fileContent, prompt: userPrompt, model='smart' } = body;
    if (!fileContent) { reply(res, 400, { error:'content required' }); return; }
    const cfg = loadCfg();
    const apiKey = process.env.GROQ_API_KEY || cfg.groqKey;
    if (!apiKey) { reply(res, 400, { error:'No GROQ_API_KEY' }); return; }
    const fileDesc = `File: ${filename||'unknown'}

${String(fileContent).substring(0,8000)}`;
    const prompt = (userPrompt||'Analyze this file. Give me key insights.') + '\n\n' + fileDesc;

    try {
      const r = await groqCall({ messages:[{role:'user',content:prompt}], model, system:'You are IMPEX, a helpful AI. Analyze files thoroughly. Be specific and actionable.' });
      reply(res, 200, { result: r.choices?.[0]?.message?.content||'', tokens: r.usage?.total_tokens, filename });
    } catch(e) { reply(res, 500, { error: e.message }); }
    return;
  }

  // ── /run/stream — streaming terminal output ────────────────
  if (url === '/run/stream' && method === 'POST') {
    const { command, cwd } = body;
    if (!command || typeof command !== 'string') { reply(res, 400, { error:'command required' }); return; }
    if (cwd && !fs.existsSync(cwd)) { reply(res, 400, { error:'cwd does not exist' }); return; }

    // Set up SSE headers
    res.writeHead(200, {
      'Content-Type':'text/event-stream',
      'Cache-Control':'no-cache',
      'Connection':'keep-alive',
      'Access-Control-Allow-Origin':'*',
      'Access-Control-Allow-Headers':'Content-Type,Authorization,X-API-Key',
      'Access-Control-Allow-Methods':'GET,POST,DELETE,OPTIONS',
    });

    const proc = spawn(command, {
      shell:'cmd.exe', cwd: cwd||os.homedir(),
      windowsHide:true
    });

    const send = (type, data) => {
      if (!res.writableEnded && !res.destroyed) {
        res.write(`data: ${JSON.stringify({type,data})}\n\n`);
      }
    };
    const finish = () => {
      if (!res.writableEnded && !res.destroyed) res.end();
    };

    proc.stdout.on('data', d => send('out', d.toString()));
    proc.stderr.on('data', d => send('err', d.toString()));
    proc.on('close', code => { send('done', {code}); finish(); });
    proc.on('error', e => { send('err', e.message); finish(); });
    res.on('close', () => {
      if (!res.writableFinished) {
        try { proc.kill(); } catch {}
      }
    });
    return;
  }

  // ── /skills ───────────────────────────────────────────────
  if (url === '/skills' && method === 'GET') {
    const m = loadMem();
    reply(res, 200, { skills: Object.values(m.skills||{}) });
    return;
  }

  // ── /learning ─────────────────────────────────────────────
  if (url === '/learning' && method === 'GET') {
    const learnFile = path.join(BASE_DIR, 'learning.json');
    try {
      const d = fs.existsSync(learnFile) ? JSON.parse(fs.readFileSync(learnFile,'utf8')) : {};
      reply(res, 200, d);
    } catch(e) { reply(res, 200, { patterns:[], failures:[], sessions:0 }); }
    return;
  }

  // ── /image ─────────────────────────────────────────────────
  // Proxy image generation request — returns the Pollinations URL
  // so the website can display the image directly
  if (url === '/image' && method === 'POST') {
    const { prompt, model='flux', width=1024, height=1024 } = body;
    if (!prompt || typeof prompt !== 'string') { reply(res, 400, { error:'prompt required' }); return; }
    const w = Math.min(2048, Math.max(64, parseInt(width, 10) || 1024));
    const h = Math.min(2048, Math.max(64, parseInt(height, 10) || 1024));
    const seed = Math.floor(Math.random()*999999);
    const enc  = encodeURIComponent(prompt.substring(0,400));
    const cfg  = loadCfg();
    const tok  = cfg.pollinationsToken ? '&token='+encodeURIComponent(cfg.pollinationsToken) : '';
    const imgUrl = `https://image.pollinations.ai/prompt/${enc}?width=${w}&height=${h}&seed=${seed}&model=${encodeURIComponent(String(model))}&enhance=true${tok}`;
    reply(res, 200, { url: imgUrl, seed, model, prompt });
    return;
  }

  // ── /conversations ──────────────────────────────────────
  if (url === '/conversations' && method === 'GET') {
    const convFile = path.join(BASE_DIR, 'conversations.json');
    try {
      const convs = fs.existsSync(convFile) ? JSON.parse(fs.readFileSync(convFile,'utf8')) : [];
      reply(res, 200, { conversations: convs.slice(0,50) });
    } catch(e) { reply(res, 200, { conversations: [] }); }
    return;
  }

  if (url.startsWith('/conversations/') && method === 'GET') {
    const convFile = path.join(BASE_DIR, 'conversations.json');
    let id = url.slice('/conversations/'.length);
    try { id = decodeURIComponent(id); } catch {}
    if (!id) { reply(res, 400, { error: 'id required' }); return; }
    try {
      const convs = fs.existsSync(convFile) ? JSON.parse(fs.readFileSync(convFile,'utf8')) : [];
      const conv  = convs.find(c => c.id === id);
      if (!conv) { reply(res, 404, { error: 'Not found' }); return; }
      reply(res, 200, conv);
    } catch(e) { reply(res, 500, { error: e.message }); }
    return;
  }

  if (url === '/conversations' && method === 'DELETE') {
    const { id } = body;
    if (!id) { reply(res, 400, { error: 'id required' }); return; }
    const convFile = path.join(BASE_DIR, 'conversations.json');
    try {
      let convs = fs.existsSync(convFile) ? JSON.parse(fs.readFileSync(convFile,'utf8')) : [];
      convs = convs.filter(c => c.id !== id);
      fs.writeFileSync(convFile, JSON.stringify(convs,null,2));
      reply(res, 200, { ok: true });
    } catch(e) { reply(res, 500, { error: e.message }); }
    return;
  }

  // ── /integrations ─────────────────────────────────────
  // Store/retrieve integration configs (webhooks, Zapier, etc.)
  if (url === '/integrations' && method === 'GET') {
    reply(res, 200, { integrations: loadIntegrations() });
    return;
  }

  if (url === '/integrations' && method === 'POST') {
    const data = body;
    if (!data.name || !data.type) { reply(res, 400, { error: 'name and type required' }); return; }
    const integs = loadIntegrations();
    const entry = {
      id:'int_'+Date.now()+'_'+crypto.randomBytes(3).toString('hex'),
      name:data.name, type:data.type,
      config:data.config||{}, enabled:true, created:new Date().toISOString()
    };
    integs.push(entry);
    saveIntegrations(integs);
    reply(res, 200, { ok:true, integration: entry });
    return;
  }

  if (url.startsWith('/integrations/') && method === 'DELETE') {
    let id = url.slice('/integrations/'.length);
    try { id = decodeURIComponent(id); } catch {}
    if (!id) { reply(res, 400, { error: 'id required' }); return; }
    const integs = loadIntegrations().filter(i => i.id !== id);
    saveIntegrations(integs);
    reply(res, 200, { ok:true });
    return;
  }

  // ── /mcp — MCP server management ────────────────────────────
  if (url === '/mcp' && method === 'GET') {
    const cfg = loadMcpCfg();
    // Also list what registry knows (static list of available servers)
    const REGISTRY_IDS = [
      'filesystem','desktop-commander','fetch','memory','git','github',
      'sqlite','puppeteer','brave-search','time','postgres','slack',
      'gmail','google-calendar','stripe'
    ];
    reply(res, 200, {
      configured: cfg.servers || [],
      registry:   REGISTRY_IDS,
      total_configured: (cfg.servers||[]).length,
    });
    return;
  }

  if (url === '/mcp' && method === 'POST') {
    const { action, id, env, pkg, args } = body;
    const cfg = loadMcpCfg();

    if (action === 'add') {
      if (!id) { reply(res, 400, { error: 'id required' }); return; }
      if (!cfg.servers) cfg.servers = [];
      // Get package from known registry defaults
      const pkgMap = {
        'filesystem':         '@modelcontextprotocol/server-filesystem',
        'desktop-commander':  '@anthropic-ai/desktop-commander',
        'fetch':              '@modelcontextprotocol/server-fetch',
        'memory':             '@modelcontextprotocol/server-memory',
        'git':                '@modelcontextprotocol/server-git',
        'github':             '@modelcontextprotocol/server-github',
        'sqlite':             '@modelcontextprotocol/server-sqlite',
        'puppeteer':          '@modelcontextprotocol/server-puppeteer',
        'brave-search':       '@modelcontextprotocol/server-brave-search',
        'time':               '@modelcontextprotocol/server-time',
        'postgres':           '@modelcontextprotocol/server-postgres',
        'slack':              '@modelcontextprotocol/server-slack',
        'gmail':              '@gptscript-ai/mcp-server-google-gmail',
        'google-calendar':    '@modelcontextprotocol/server-google-calendar',
        'stripe':             'stripe-mcp-server',
      };
      const packageName = pkg || pkgMap[id] || id;
      const existing = cfg.servers.findIndex(s => s.id === id);
      const entry = { id, package: packageName, args: args||[], env: env||{}, enabled: true };
      if (existing >= 0) cfg.servers[existing] = entry;
      else cfg.servers.push(entry);
      saveMcpCfg(cfg);
      reply(res, 200, { ok: true, server: entry });
      return;
    }

    if (action === 'remove') {
      cfg.servers = (cfg.servers||[]).filter(s => s.id !== id);
      saveMcpCfg(cfg);
      reply(res, 200, { ok: true });
      return;
    }

    if (action === 'enable' || action === 'disable') {
      const srv = (cfg.servers||[]).find(s => s.id === id);
      if (srv) { srv.enabled = (action === 'enable'); saveMcpCfg(cfg); reply(res, 200, { ok: true }); }
      else reply(res, 404, { error: 'Not found: '+id });
      return;
    }

    if (action === 'env') {
      const srv = (cfg.servers||[]).find(s => s.id === id);
      if (!srv) { reply(res, 404, { error: 'Not found: '+id }); return; }
      if (!srv.env) srv.env = {};
      Object.assign(srv.env, env||{});
      saveMcpCfg(cfg);
      reply(res, 200, { ok: true, server: srv });
      return;
    }

    if (action === 'install') {
      // Install npm package globally
      const packageToInstall = String(pkg || id || '').trim();
      if (!packageToInstall || /[;&|`$><\r\n\s]/.test(packageToInstall)) {
        reply(res, 400, { error: 'Valid package name required' });
        return;
      }
      try {
        const out = execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install', '-g', packageToInstall], {
          encoding:'utf8', timeout:120000, shell: process.platform === 'win32'
        });
        reply(res, 200, { ok: true, output: out.substring(0,500) });
      } catch(e) {
        reply(res, 200, { ok: false, error: e.message.substring(0,200) });
      }
      return;
    }

    reply(res, 400, { error: 'Unknown action: '+action });
    return;
  }

  // ── /mcp/status — live status (asks impex.js via its own mechanism) ──
  if (url === '/mcp/status' && method === 'GET') {
    const cfg = loadMcpCfg();
    reply(res, 200, {
      servers: cfg.servers || [],
      enabled: (cfg.servers||[]).filter(s=>s.enabled).length,
    });
    return;
  }

  reply(res, 404, { error: 'Not found: '+url });
}

// ── Start Server ──────────────────────────────────────────────
const server = http.createServer(async (req, res) => {
  try {
    await handleRequest(req, res);
  } catch(e) {
    log('Unhandled error: '+e.message);
    try { reply(res, 500, { error: 'Internal server error: '+e.message }); } catch {}
  }
});

const defaultKey = ensureDefaultKey();

server.listen(PORT, '127.0.0.1', () => {
  console.log('\n  ╔══════════════════════════════════════════╗');
  console.log('  ║  IMPEX API SERVER v' + VERSION + ' — ONLINE         ║');
  console.log('  ╠══════════════════════════════════════════╣');
  console.log('  ║  URL:  http://localhost:' + PORT + '              ║');
  console.log('  ║  Docs: http://localhost:' + PORT + '/              ║');
  console.log('  ╚══════════════════════════════════════════╝\n');
  console.log('  Quick test:');
  console.log('  curl -X POST http://localhost:'+PORT+'/ask \\');
  console.log('    -H "X-API-Key: '+defaultKey+'" \\');
  console.log('    -H "Content-Type: application/json" \\');
  console.log('    -d \'{"prompt":"hello"}\'\n');
  log('Server started on port '+PORT);
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error('  ❌ Port '+PORT+' already in use. Set IMPEX_PORT=4243 to use a different port.');
  } else {
    console.error('  ❌ Server error:', e.message);
  }
  process.exit(1);
});
