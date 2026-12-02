/**
 * ╔═══════════════════════════════════════════════════════╗
 * ║  IMPEX SDK — Integrate IMPEX into any project          ║
 * ║  Drop this file in your project, call impex()          ║
 * ╚═══════════════════════════════════════════════════════╝
 *
 * USAGE:
 *
 *   const impex = require('./impex-sdk');
 *
 *   // Simple: ask IMPEX anything
 *   const result = await impex.ask('What is the weather in New York?');
 *
 *   // With tools: let IMPEX use its full toolkit
 *   const result = await impex.run('Build a landing page for Core CRM');
 *
 *   // Structured data: get JSON back
 *   const data = await impex.query('List my top 3 open tasks', { json: true });
 *
 *   // Streaming: get response word by word
 *   await impex.stream('Write a cold email to investors', (chunk) => process.stdout.write(chunk));
 *
 *   // Business shortcuts
 *   const brief  = await impex.brief();       // daily brief
 *   const status = await impex.status();      // business snapshot
 *   const tasks  = await impex.tasks();       // open tasks
 *
 *   // Memory
 *   await impex.remember('Haim email: haim@example.com');
 *   const facts  = await impex.recall('Haim');
 *
 *   // Low-level: raw API call with full control
 *   const raw = await impex.raw({ messages, model, tools });
 */

'use strict';

const https = require('https');
const fs    = require('fs');
const path  = require('path');
const os    = require('os');

// ── Config ──────────────────────────────────────────────
const BASE_DIR  = path.join(os.homedir(), '.impex');
const MEM_FILE  = path.join(BASE_DIR, 'memory.json');
const CFG_FILE  = path.join(BASE_DIR, 'config.json');

function getKey() {
  // Priority: env var → config file → error
  if (process.env.GROQ_API_KEY) return process.env.GROQ_API_KEY;
  try {
    const cfg = JSON.parse(fs.readFileSync(CFG_FILE, 'utf8'));
    if (cfg.groqKey) return cfg.groqKey;
  } catch {}
  throw new Error('IMPEX SDK: No GROQ_API_KEY found. Set env var or run IMPEX once to save key.');
}

function loadMemory() {
  try {
    const m = JSON.parse(fs.readFileSync(MEM_FILE, 'utf8'));
    return {
      facts: Array.isArray(m?.facts) ? m.facts : [],
      contacts: Array.isArray(m?.contacts) ? m.contacts : [],
      tasks: Array.isArray(m?.tasks) ? m.tasks : [],
    };
  } catch { return { facts: [], contacts: [], tasks: [] }; }
}
function saveMemory(m) {
  fs.mkdirSync(BASE_DIR, { recursive: true });
  fs.writeFileSync(MEM_FILE, JSON.stringify(m, null, 2));
}

// ── Core API call ────────────────────────────────────────
const MODEL_MAX = {
  'llama-3.1-8b-instant': 8192,
  'llama-3.3-70b-versatile': 32768,
  'openai/gpt-oss-120b': 16384,
  'openai/gpt-oss-20b': 8192,
  'meta-llama/llama-4-scout-17b-16e-instruct': 8192,
};

async function groqCall({ messages, model = 'llama-3.3-70b-versatile', system, tools, max_tokens, temperature = 0.2 }) {
  if (!Array.isArray(messages)) throw new Error('IMPEX SDK: messages must be an array');
  const key = getKey();
  const sys = system || 'You are IMPEX, Michael Haber\'s AI agent. Direct, precise. Say sir.';
  const body = JSON.stringify({
    model,
    max_tokens: max_tokens || MODEL_MAX[model] || 8192,
    temperature,
    messages: [{ role: 'system', content: sys }, ...messages],
    ...(tools && tools.length ? { tools, tool_choice: 'auto' } : {}),
  });

  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: 'api.groq.com',
      path: '/openai/v1/chat/completions',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + key,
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
            reject(new Error(`Groq HTTP ${res.statusCode}: ${d.substring(0, 200)}`));
            return;
          }
          resolve(j);
        } catch (e) { reject(new Error(`Parse error (HTTP ${res.statusCode}): ` + d.substring(0, 200))); }
      });
    });
    req.on('error', reject);
    req.setTimeout(120000, () => { req.destroy(); reject(new Error('Timeout')); });
    req.write(body);
    req.end();
  });
}

// ── Rate limit tracker ───────────────────────────────────
const _windows = {};
function _trackTokens(model, tokens) {
  if (!_windows[model]) _windows[model] = [];
  _windows[model].push({ ts: Date.now(), tokens });
  _windows[model] = _windows[model].filter(e => Date.now() - e.ts < 60000);
}
async function _throttle(model, est) {
  const limits = {
    'llama-3.1-8b-instant': 6000,
    'llama-3.3-70b-versatile': 12000,
    'openai/gpt-oss-120b': 8000,
    'openai/gpt-oss-20b': 8000,
  };
  const now = Date.now();
  if (_windows[model]) _windows[model] = _windows[model].filter(e => now - e.ts < 60000);
  const lim = limits[model] || 8000;
  const used = (_windows[model] || []).reduce((s, e) => s + e.tokens, 0);
  if (used + est > lim * 0.85) {
    const oldest = (_windows[model] || [{ ts: now }])[0].ts;
    const wait = Math.max(0, oldest + 61000 - now);
    if (wait > 500) await new Promise(r => setTimeout(r, wait + 500));
  }
}

function _trimMessages(messages, maxMessages = 30, maxChars = 48000) {
  while (messages.length > 2 && (messages.length > maxMessages || JSON.stringify(messages).length > maxChars)) {
    const removed = messages.splice(1, 1)[0];
    // Keep tool_calls and tool responses paired by removing associated tool messages
    if (removed?.role === 'assistant' && removed.tool_calls?.length) {
      while (messages.length > 1 && messages[1]?.role === 'tool') {
        messages.splice(1, 1);
      }
    } else {
      while (messages.length > 1 && messages[1]?.role === 'tool') {
        messages.splice(1, 1);
      }
    }
  }
}

// ── Public API ───────────────────────────────────────────

/**
 * Ask IMPEX a question — no tools, pure text response.
 * Best for: questions, analysis, content generation.
 * @param {string} prompt
 * @param {object} opts — { model, system, context }
 */
async function ask(prompt, opts = {}) {
  if (!prompt || typeof prompt !== 'string') throw new Error('IMPEX SDK: prompt must be a non-empty string');
  const model = opts.model || 'openai/gpt-oss-20b';
  const messages = opts.context
    ? [{ role: 'user', content: opts.context }, { role: 'user', content: prompt }]
    : [{ role: 'user', content: prompt }];
  await _throttle(model, Math.ceil(prompt.length / 4) + 200);
  const resp = await groqCall({
    messages,
    model,
    system: opts.system,
    ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
  });
  if (resp.usage) _trackTokens(model, resp.usage.total_tokens || 0);
  return resp.choices?.[0]?.message?.content || '';
}

/**
 * Run IMPEX with its full toolkit — tools enabled.
 * Best for: tasks, builds, file operations, web searches.
 * Returns the final text response after all tool calls complete.
 * @param {string} task
 * @param {object} opts — { model, maxIter, onStep }
 */
async function run(task, opts = {}) {
  if (!task || typeof task !== 'string') throw new Error('IMPEX SDK: task must be a non-empty string');
  let tools = Array.isArray(opts.tools) ? opts.tools : null;
  if (!tools) {
    try {
      const mod = require('./impex-tools');
      tools = Array.isArray(mod?.IMPEX_TOOLS) ? mod.IMPEX_TOOLS : [];
    } catch (e) {
      if (e.code !== 'MODULE_NOT_FOUND') throw e;
      tools = [];
    }
  }
  const model = opts.model || 'llama-3.3-70b-versatile';
  const maxIter = opts.maxIter || 20;
  const maxMessages = opts.maxMessages || 30;
  const maxChars = opts.maxChars || 48000;
  const messages = [{ role: 'user', content: task }];
  let iter = 0;
  let lastText = '';

  while (iter++ < maxIter) {
    _trimMessages(messages, maxMessages, maxChars);
    await _throttle(model, Math.ceil(JSON.stringify(messages).length / 4) + 500);
    const resp = await groqCall({ messages, model, tools });
    if (resp.usage) _trackTokens(model, resp.usage.total_tokens || 0);

    const msg = resp.choices?.[0]?.message;
    if (!msg) break;
    const assistantMsg = { role: msg.role || 'assistant', content: msg.content ?? null };
    if (msg.tool_calls?.length) assistantMsg.tool_calls = msg.tool_calls;
    messages.push(assistantMsg);

    if (msg.content?.trim()) {
      lastText = msg.content;
      if (opts.onStep) opts.onStep({ type: 'text', content: msg.content });
    }

    if (!msg.tool_calls?.length || resp.choices?.[0]?.finish_reason === 'stop') break;

    // Execute tool calls — delegate to IMPEX runtime
    const results = [];
    for (const tc of msg.tool_calls) {
      const fnName = tc.function?.name || 'unknown';
      if (opts.onStep) opts.onStep({ type: 'tool', name: fnName });
      let inp = {};
      try {
        inp = typeof tc.function?.arguments === 'string'
          ? JSON.parse(tc.function.arguments || '{}')
          : (tc.function?.arguments || {});
      } catch { inp = {}; }
      const result = await _runTool(fnName, inp);
      results.push({ role: 'tool', tool_call_id: tc.id, content: String(result ?? '').substring(0, 2000) });
    }
    messages.push(...results);
  }

  return lastText;
}

/**
 * Query IMPEX and get structured JSON back.
 * @param {string} prompt
 * @param {object} schema — JSON schema for expected response
 */
async function query(prompt, schema = {}) {
  const model = 'llama-3.3-70b-versatile';
  const sys = 'Respond ONLY with valid JSON. No markdown, no explanation. Schema: ' + JSON.stringify(schema);
  const resp = await groqCall({ messages: [{ role: 'user', content: prompt }], model, system: sys });
  if (resp.usage) _trackTokens(model, resp.usage.total_tokens || 0);
  const text = resp.choices?.[0]?.message?.content || '{}';
  try { return JSON.parse(text.replace(/```(?:json)?/gi, '').trim()); }
  catch { return { raw: text }; }
}

/**
 * Generate text with IMPEX — creative writing, emails, docs.
 * Alias for ask() with content-optimized settings.
 */
async function generate(prompt, opts = {}) {
  return ask(prompt, { model: 'llama-3.3-70b-versatile', temperature: 0.7, ...opts });
}

/**
 * Analyze an idea, decision, or strategy.
 * Applies Haber Decision Rule + FLERDS 2.0.
 */
async function analyze(idea) {
  return ask(
    'Analyze this using Haber Decision Rule (does it create a repeatable flow that controls distribution?) ' +
    'and FLERDS 2.0 (F=Flow, L=Leverage, E=Expand, R=Retention, D=Distribution, S=Standardize). ' +
    'Give a GO/IGNORE verdict with one reason each. Under 100 words total.\n\nIdea: ' + idea
  );
}

// ── Business shortcuts ───────────────────────────────────
async function brief()  { return _businessTool('daily_brief', {}); }
async function status() { return _businessTool('business_status', {}); }
async function tasks(filter = 'todo') { return _businessTool('get_tasks', { filter }); }
async function addTask(title, project = 'General', priority = 'medium') {
  return _businessTool('add_task', { title, project, priority });
}
async function contacts(query = '') { return _businessTool('get_contacts', { query }); }
async function addContact(name, opts = {}) {
  return _businessTool('add_contact', { name, ...opts });
}

// ── Memory ───────────────────────────────────────────────
function remember(fact) {
  if (!fact || typeof fact !== 'string') throw new Error('IMPEX SDK: fact must be a non-empty string');
  const m = loadMemory();
  if (!m.facts.includes(fact)) { m.facts.push(fact); saveMemory(m); }
  return 'Remembered: ' + fact;
}
function recall(query) {
  if (!query) return [];
  const m = loadMemory();
  const q = String(query).toLowerCase();
  return (m.facts || []).filter(f => String(f).toLowerCase().includes(q));
}
function getMemory() { return loadMemory(); }

// ── Internal helpers ─────────────────────────────────────
async function _businessTool(name, inp = {}) {
  try {
    const { runTool } = require('./impex-runtime');
    return await runTool(name, inp);
  } catch (err) {
    if (err && err.code !== 'MODULE_NOT_FOUND') throw err;
    // Fallback: read/write memory directly when impex-runtime is not installed
    const m = loadMemory();
    if (name === 'get_tasks') {
      if (inp.filter === 'all') return m.tasks;
      return m.tasks.filter(t => t.status === (inp.filter || 'todo'));
    }
    if (name === 'add_task') {
      if (!inp.title) return { error: 'title required' };
      let id = Date.now();
      while (m.tasks.some(t => t.id === id)) id++;
      const task = {
        id,
        title: inp.title,
        project: inp.project || 'General',
        priority: inp.priority || 'medium',
        due: inp.due || null,
        status: 'todo',
        created: new Date().toLocaleDateString(),
      };
      m.tasks.push(task);
      saveMemory(m);
      return task;
    }
    if (name === 'get_contacts') {
      const q = String(inp.query || '').toLowerCase().trim();
      if (!q) return m.contacts;
      return m.contacts.filter(c =>
        String(c.name || '').toLowerCase().includes(q) ||
        String(c.company || '').toLowerCase().includes(q) ||
        String(c.email || '').toLowerCase().includes(q)
      );
    }
    if (name === 'add_contact') {
      if (!inp.name) return { error: 'name required' };
      let id = Date.now();
      while (m.contacts.some(c => c.id === id)) id++;
      const contact = {
        id,
        name: inp.name,
        role: inp.role || '',
        company: inp.company || '',
        email: inp.email || '',
        phone: inp.phone || '',
        notes: inp.notes || '',
        added: new Date().toLocaleDateString(),
      };
      m.contacts.push(contact);
      saveMemory(m);
      return contact;
    }
    if (name === 'daily_brief') return { tasks: m.tasks, contacts: m.contacts, facts: m.facts };
    if (name === 'business_status') {
      return {
        facts: m.facts.length,
        contacts: m.contacts.length,
        open_tasks: m.tasks.filter(t => t.status !== 'done').length,
      };
    }
    return null;
  }
}

async function _runTool(name, inp) {
  try {
    const { runTool } = require('./impex-runtime');
    return await runTool(name, inp);
  } catch (err) {
    if (err && err.code !== 'MODULE_NOT_FOUND') {
      return `[Tool ${name} error: ${err.message}]`;
    }
    return `[Tool ${name} requires IMPEX runtime (impex-runtime.js not found)]`;
  }
}

// ── Raw access ───────────────────────────────────────────
const raw = groqCall;

// ── Express/HTTP middleware ──────────────────────────────
function _sendJson(res, status, data) {
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    res.status(status).json(data);
    return;
  }
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function _readJsonBody(req, maxBytes = 1024 * 1024) {
  if (req.body !== undefined) {
    return Promise.resolve(req.body && typeof req.body === 'object' ? req.body : {});
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    req.on('data', (chunk) => {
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
      const rawBody = Buffer.concat(chunks).toString('utf8').trim();
      if (!rawBody) { resolve({}); return; }
      try {
        const parsed = JSON.parse(rawBody);
        resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch {
        const err = new Error('Invalid JSON body');
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

/**
 * Express or Node http middleware: adds /impex endpoint to any Express app or http.Server.
 * POST /impex { prompt, mode: 'ask'|'run'|'query', ...opts }
 *
 * app.use(require('./impex-sdk').middleware());
 */
function middleware(opts = {}) {
  const targetPath = opts.path || '/impex';
  return async (req, res, next) => {
    const reqPath = req.path || (req.url || '/').split('?')[0];
    if (reqPath !== targetPath || req.method !== 'POST') {
      if (typeof next === 'function') return next();
      _sendJson(res, 404, { error: 'Not found' });
      return;
    }
    try {
      const body = await _readJsonBody(req);
      const { prompt, mode = 'ask', ...rest } = body;
      if (!prompt || typeof prompt !== 'string') {
        return _sendJson(res, 400, { error: 'prompt required' });
      }
      let result;
      if (mode === 'run')   result = await run(prompt, rest);
      else if (mode === 'query') result = await query(prompt, rest.schema);
      else                  result = await ask(prompt, rest);
      _sendJson(res, 200, { result });
    } catch (e) {
      _sendJson(res, e.statusCode || 500, { error: e.message });
    }
  };
}

/**
 * WebSocket handler: stream IMPEX responses to a WebSocket client.
 * Works with 'ws' package.
 *
 * const wss = new WebSocket.Server({ port: 3001 });
 * wss.on('connection', impex.wsHandler());
 */
function wsHandler() {
  return (ws) => {
    if (!ws || typeof ws.on !== 'function') return;
    const safeSend = (payload) => {
      try {
        if (ws.readyState === undefined || ws.readyState === 1) {
          ws.send(JSON.stringify(payload));
        }
      } catch {}
    };
    ws.on('message', async (data) => {
      try {
        const text = Buffer.isBuffer(data) ? data.toString('utf8') : String(data);
        const parsed = JSON.parse(text);
        const { prompt, mode = 'ask' } = parsed && typeof parsed === 'object' ? parsed : {};
        if (!prompt || typeof prompt !== 'string') {
          safeSend({ type: 'error', error: 'prompt required' });
          return;
        }
        if (mode === 'run') {
          await run(prompt, {
            onStep: (step) => safeSend(step),
          });
        } else {
          const result = await ask(prompt);
          safeSend({ type: 'text', content: result });
        }
        safeSend({ type: 'done' });
      } catch (e) {
        safeSend({ type: 'error', error: e.message });
      }
    });
  };
}

// ── Quick-start helper ───────────────────────────────────
/**
 * One-liner to add IMPEX to a React/Next/Express project.
 * Creates impex-sdk.js and a sample API route in your project.
 *
 * Run: node -e "require('./impex-sdk').init('./my-project')"
 */
function init(projectPath = '.') {
  fs.mkdirSync(projectPath, { recursive: true });
  const sdkDest = path.join(projectPath, 'impex-sdk.js');
  if (path.resolve(sdkDest) !== path.resolve(__filename)) {
    fs.copyFileSync(__filename, sdkDest);
  }

  // Create sample API route for Express
  const apiRoute = `// Auto-generated by IMPEX SDK
const impex = require('./impex-sdk');
module.exports = impex.middleware();`;
  fs.writeFileSync(path.join(projectPath, 'impex-api.js'), apiRoute);

  // Create .env example
  const envExample = 'GROQ_API_KEY=your_key_here\n';
  const envPath = path.join(projectPath, '.env.example');
  if (!fs.existsSync(envPath)) fs.writeFileSync(envPath, envExample);

  console.log('IMPEX SDK initialized in: ' + projectPath);
  console.log('Files created: impex-sdk.js, impex-api.js, .env.example');
  console.log('Add to Express: app.use(require("./impex-api"))');
  console.log('Set GROQ_API_KEY in your environment or ~/.impex/config.json');
}

// ── Exports ──────────────────────────────────────────────
module.exports = {
  // Core
  ask, run, query, generate, analyze, raw,
  // Business
  brief, status, tasks, addTask, contacts, addContact,
  // Memory
  remember, recall, getMemory,
  // Integration
  middleware, wsHandler, init,
  // Low-level
  groqCall, loadMemory, saveMemory,
  // Constants
  MODEL_MAX,
};
