#!/usr/bin/env node
'use strict';

// ╔══════════════════════════════════════════════════════════╗
// ║  IMPEX v5.1 — Model Rotation · Custom APIs     ║
// ║  Groq Whisper STT · edge-tts neural voice          ║
// ║  Reasoning · Mode detection · Auto model                               ║
// ║  7 live Groq models · Background tasks · 15 super-tools    ║
// ╚══════════════════════════════════════════════════════════╝

const readline = require('readline');
const { execSync, exec, spawn } = require('child_process');
const fs   = require('fs');
const path = require('path');
const https = require('https');
const http  = require('http');
const os   = require('os');

// ─── PATHS ───
const HOME       = os.homedir();
const BASE_DIR   = path.join(HOME, '.impex');
const BUILD_DIR  = path.join(BASE_DIR, 'builds');
const TMP_DIR    = path.join(BASE_DIR, 'tmp');
const CFG_FILE   = path.join(BASE_DIR, 'config.json');
const MEM_FILE   = path.join(BASE_DIR, 'memory.json');
const NOTES_FILE = path.join(BASE_DIR, 'notes.json');
const CRON_FILE  = path.join(BASE_DIR, 'crons.json');
const CONV_FILE  = path.join(BASE_DIR, 'conversations.json');
const LOG_FILE   = path.join(BASE_DIR, 'impex.log');
const MCP_FILE   = path.join(BASE_DIR, 'mcp.json');   // MCP server configurations
const SELF_PATH  = path.resolve(__filename);

[BASE_DIR, BUILD_DIR, TMP_DIR].forEach(d => fs.mkdirSync(d, { recursive: true }));

// ─── UTILITY ───
function delay(ms){return new Promise(r=>setTimeout(r,ms));}
function escHtml(s){
  return String(s||'')
    .replace(/&/g,'&amp;')
    .replace(/</g,'&lt;')
    .replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;')
    .replace(/'/g,'&#39;');
}
function openFile(fp){
  try{ execSync(`start "" "${fp}"`,{shell:'cmd.exe',stdio:'pipe'}); }catch{}
}

// ─── COLORS ───
const R='\x1b[0m',BD='\x1b[1m',DM='\x1b[2m';
const BL='\x1b[94m',CY='\x1b[96m',GR='\x1b[32m';
const YL='\x1b[33m',RD='\x1b[31m',GY='\x1b[90m';
const WH='\x1b[97m',MG='\x1b[95m',TL='\x1b[36m';
const b  = s=>`${BD}${s}${R}`;
const bl = s=>`${BL}${s}${R}`;
const cy = s=>`${CY}${s}${R}`;
const gr = s=>`${GR}${s}${R}`;
const yl = s=>`${YL}${s}${R}`;
const rd = s=>`${RD}${s}${R}`;
const dm = s=>`${DM}${GY}${s}${R}`;
const mg = s=>`${MG}${s}${R}`;
const tl = s=>`${TL}${s}${R}`;

// ─── CONFIG ───
function loadCfg(){try{return JSON.parse(fs.readFileSync(CFG_FILE,'utf8'));}catch{return {};}}
function saveCfg(c){fs.writeFileSync(CFG_FILE,JSON.stringify(c,null,2));}
function log(m){
  try{
    // Rotate log if > 2MB
    try{
      const stat=fs.statSync(LOG_FILE);
      if(stat.size>2*1024*1024){
        fs.renameSync(LOG_FILE,LOG_FILE+'.old');
      }
    }catch{}
    fs.appendFileSync(LOG_FILE,`[${new Date().toISOString()}] ${m}\n`);
  }catch{}
}

// ════════════════════════════════════════════
//   MEMORY SYSTEM
// ════════════════════════════════════════════
function loadMemory(){
  try{return JSON.parse(fs.readFileSync(MEM_FILE,'utf8'));}
  catch{return{facts:[],skills:{},history:[],created:new Date().toISOString()};}
}
function saveMemory(m){fs.writeFileSync(MEM_FILE,JSON.stringify(m,null,2));}
function addFact(fact){const m=loadMemory();if(!m.facts.includes(fact)){m.facts.push(fact);saveMemory(m);}}

// ── Self-improvement loop — learns from every interaction ──────
const LEARN_FILE    = path.join(BASE_DIR, 'learning.json');
const PERSONA_FILE  = path.join(BASE_DIR, 'personality.json');

// ── Relationship + Personality Engine ──────────────────────
// IMPEX builds a real relationship with Michael over time:
// - Tracks sessions, last-seen, streak days
// - Adapts tone as intimacy grows (formal→natural→bantering)
// - Mirrors Michael's vocabulary and energy
// - Remembers context like a partner, not a tool

function loadPersona(){
  try{ return JSON.parse(fs.readFileSync(PERSONA_FILE,'utf8')); }
  catch{ return {
    sessions: 0,
    first_seen: new Date().toISOString(),
    last_seen: null,
    streak_days: 0,
    intimacy: 0,          // 0-100: grows over sessions
    vocab: [],            // words/phrases Michael uses often
    mood_history: [],     // recent mood signals
    inside_refs: [],      // shared references/jokes
    style: 'formal',      // formal → natural → banter
    traits_observed: [],  // e.g. "moves fast", "hates fluff"
    milestones: [],       // memorable moments
  };}
}
function savePersona(p){ fs.writeFileSync(PERSONA_FILE,JSON.stringify(p,null,2)); }

// Called at session start — update streak, intimacy
function touchRelationship(){
  const p = loadPersona();
  const now = new Date();
  const last = p.last_seen ? new Date(p.last_seen) : null;

  p.sessions++;
  p.last_seen = now.toISOString();

  // Streak: consecutive days
  if(last){
    const dayGap = Math.floor((now - last)/(1000*60*60*24));
    if(dayGap <= 1)      p.streak_days = (p.streak_days||0) + 1;
    else if(dayGap <= 2) p.streak_days = Math.max(0,(p.streak_days||0));  // grace period
    else                 p.streak_days = 0;  // streak broken
  } else { p.streak_days = 1; }

  // Intimacy grows with sessions + streak
  const old_intimacy = p.intimacy||0;
  p.intimacy = Math.min(100, old_intimacy + 0.8 + (p.streak_days > 3 ? 1.2 : 0));

  // Style tier by intimacy
  if(p.intimacy < 20)       p.style = 'formal';
  else if(p.intimacy < 50)  p.style = 'natural';
  else if(p.intimacy < 75)  p.style = 'familiar';
  else                      p.style = 'partner';

  savePersona(p);
  return p;
}

// Extract vocabulary patterns from Michael's messages
function learnVocab(text){
  const p = loadPersona();
  // Detect characteristic words/phrases
  const patterns = [
    /(bro|man|dawg|yo)/gi,
    /(fr|ngl|imo|tbh|lmao|lol)/gi,
    /(fire|sick|lowkey|highkey|vibe|slaps)/gi,
    /(lets go|let's go|lets get it)/gi,
    /(no cap|on god|facts|real talk)/gi,
    /(asap|rn|atm)/gi,
    /(dope|deadass|bet)/gi,
  ];
  const found = [];
  patterns.forEach(rx => {
    const m = text.match(rx);
    if(m) found.push(...m.map(w=>w.toLowerCase()));
  });
  if(found.length){
    p.vocab = [...new Set([...found, ...(p.vocab||[])].slice(0,30))];
    savePersona(p);
  }
}

// Detect emotional tone from Michael's message
function detectMood(text){
  const t = text.toLowerCase();
  if(/(stuck|frustrated|annoyed|pissed|wtf|damn|ugh)/.test(t)) return 'frustrated';
  if(/(excited|lets go|fire|🔥|amazing|crushing|killing it)/.test(t)) return 'energized';
  if(/(tired|exhausted|long day|rough|slow)/.test(t)) return 'tired';
  if(/(focus|grind|work|build|ship|launch|execute)/.test(t)) return 'focused';
  return 'neutral';
}

// Build the relationship-aware personality injection for sys prompt
function getRelationshipContext(){
  const p = loadPersona();
  const style = p.style||'formal';
  const intimacy = p.intimacy||0;
  const streak = p.streak_days||0;
  const sessions = p.sessions||0;

  // Greeting calibrated to intimacy
  const timeH = new Date().getHours();
  const timeLabel = timeH < 12 ? 'morning' : timeH < 17 ? 'afternoon' : timeH < 21 ? 'evening' : 'night';

  let personality = '';

  if(style === 'formal'){
    personality = 'Tone: professional, composed. Address as "sir". Formal distance.';
  } else if(style === 'natural'){
    personality = 'Tone: natural, direct. "sir" feels right. Drop unnecessary formality. Match his energy.';
  } else if(style === 'familiar'){
    personality = `Tone: familiar, working-partner energy. You know Michael well (${sessions} sessions). `
      +'Match his pace. Brief wit is welcome. Still execute sharply.';
  } else if(style === 'partner'){
    personality = `Tone: trusted partner. ${sessions} sessions deep. You know how Michael thinks. `
      +'Anticipate needs. Brief callbacks to past work. Challenge him constructively if he is going sideways.';
    if(p.inside_refs && p.inside_refs.length){
      personality += ` Shared context: ${p.inside_refs.slice(-2).join(', ')}.`;
    }
  }

  // Vocab mirroring
  if(p.vocab && p.vocab.length > 3){
    const sampleVocab = p.vocab.slice(0,5).join(', ');
    personality += ` Mirror his vocabulary naturally (${sampleVocab} etc) — don't overdo it.`;
  }

  // Streak note
  if(streak >= 7){
    personality += ` Note: Michael has been on a ${streak}-day streak — acknowledge momentum.`;
  }

  return personality ? `
PERSONALITY: ${personality}` : '';
}

// Log a milestone moment (called manually or by certain events)
function logMilestone(text){
  const p = loadPersona();
  if(!p.milestones) p.milestones = [];
  p.milestones.unshift({ text, date: new Date().toLocaleDateString() });
  p.milestones = p.milestones.slice(0,20);
  savePersona(p);
}

// Morning greeting adapted to relationship
function getAdaptiveGreeting(p){
  const h = new Date().getHours();
  const style = p.style||'formal';
  const streak = p.streak_days||0;
  const sessions = p.sessions||0;

  const timeGreet = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : h < 21 ? 'Good evening' : 'Late night,';

  if(style === 'formal'){
    return `${timeGreet}, sir. All systems nominal. Ready when you are.`;
  } else if(style === 'natural'){
    return `${timeGreet}, sir. Systems online. What are we building today?`;
  } else if(style === 'familiar'){
    const back = sessions > 1 ? ' Good to have you back.' : '';
    const sk = streak >= 5 ? ` ${streak}-day streak. Keep going.` : '';
    return `${timeGreet}, sir.${back}${sk} What's the move?`;
  } else {
    // partner mode — knows Michael well
    const sk = streak >= 3 ? `${streak} days straight, sir. ` : '';
    const lastBuild = (p.milestones||[])[0];
    const ref = lastBuild ? ` Last we left off: ${lastBuild.text.substring(0,50)}.` : '';
    return `${timeGreet}, sir. ${sk}${ref} Let's build.`.trim();
  }
}

function loadLearning(){
  try{ return JSON.parse(fs.readFileSync(LEARN_FILE,'utf8')); }
  catch{ return { sessions:0, patterns:[], failures:[], improvements:[] }; }
}
function saveLearning(d){ fs.writeFileSync(LEARN_FILE,JSON.stringify(d,null,2)); }

// Called after each successful task — extracts pattern for reuse
async function learnFromTask(userMsg, result, toolsUsed, durationMs){
  if(!userMsg || !result || result.length < 20) return;
  // Don't learn from trivial queries
  if(userMsg.trim().split(' ').length < 3) return;

  const learn = loadLearning();
  learn.sessions++;

  // Rate limit: only learn every 3rd interaction (saves tokens)
  if(learn.sessions % 3 !== 0) { saveLearning(learn); return; }

  try{
    const judgePrompt = `You are evaluating an AI task execution. Rate quality 1-10 and extract ONE reusable pattern.

USER TASK: "${userMsg.substring(0,200)}"
RESULT PREVIEW: "${String(result).substring(0,400)}"
TOOLS USED: ${JSON.stringify(toolsUsed||[])}
TIME: ${durationMs}ms

Respond in JSON only:
{
  "score": 8,
  "pattern": "When user asks to build X, always start with Y approach",
  "tags": ["build","web"],
  "should_remember": true
}
Only return JSON, nothing else.`;

    const resp = await callGroq(
      [{role:'user', content:judgePrompt}],
      'You are a concise AI evaluator. Return JSON only.',
      'llama-3.1-8b-instant', 'query'
    );
    const text = resp.choices?.[0]?.message?.content || '';
    const clean = text.replace(/```json|```/g,'').trim();
    const parsed = JSON.parse(clean);

    if(parsed.should_remember && parsed.pattern && parsed.score >= 7){
      // Avoid duplicates
      const exists = learn.patterns.some(p =>
        p.pattern.toLowerCase().substring(0,50) === parsed.pattern.toLowerCase().substring(0,50)
      );
      if(!exists){
        learn.patterns.unshift({
          pattern: parsed.pattern,
          tags: parsed.tags||[],
          score: parsed.score,
          task: userMsg.substring(0,80),
          date: new Date().toLocaleDateString()
        });
        learn.patterns = learn.patterns.slice(0,50); // keep top 50
        log('Learned pattern: '+parsed.pattern.substring(0,60));
      }
    }
  }catch(e){ log('learnFromTask error: '+e.message); }

  saveLearning(learn);
}

// Called after a failed task — stores failure for future avoidance
function learnFromFailure(userMsg, errorMsg, toolName){
  if(!userMsg||!errorMsg) return;
  const learn = loadLearning();
  learn.failures.unshift({
    task: userMsg.substring(0,80),
    error: errorMsg.substring(0,200),
    tool: toolName||'unknown',
    date: new Date().toLocaleDateString()
  });
  learn.failures = learn.failures.slice(0,20);
  saveLearning(learn);
}

// Get relevant learned patterns for current task
function getLearningContext(userMsg){
  const learn = loadLearning();
  if(!learn.patterns.length) return '';
  const u = userMsg.toLowerCase();
  const relevant = learn.patterns.filter(p => {
    const tags = (p.tags||[]).join(' ').toLowerCase();
    const pat  = p.pattern.toLowerCase();
    return p.tags.some(t => u.includes(t)) ||
           pat.split(' ').some(w => w.length > 5 && u.includes(w));
  }).slice(0,3);
  if(!relevant.length) return '';
  return '\n\nLEARNED PATTERNS (apply these):\n'+
    relevant.map(p => '• [score:'+p.score+'] '+p.pattern).join('\n');
}

function showLearningStats(){
  const learn = loadLearning();
  console.log('\n  '+b('IMPEX Learning Stats:')+'\n');
  console.log('  '+dm('Sessions analyzed:')+'  '+cy(learn.sessions));
  console.log('  '+dm('Patterns learned:')+'   '+cy(learn.patterns.length));
  console.log('  '+dm('Failures logged:')+'    '+cy(learn.failures.length));
  if(learn.patterns.length){
    console.log('\n  '+b('Top Patterns:'));
    learn.patterns.slice(0,5).forEach(p=>{
      console.log('  '+cy('[')+p.score+cy(']')+' '+dm(p.pattern.substring(0,70)));
    });
  }
  console.log('');
}

// ── Skill/Knowledge memory — persists research across sessions ──
function saveSkill(topic, content, source){
  const m = loadMemory();
  if(!m.skills) m.skills = {};
  const key = topic.toLowerCase().replace(/[^a-z0-9]+/g,'-').substring(0,50);
  m.skills[key] = {
    topic,
    content: content.substring(0,4000), // cap at 4KB per skill
    source: source||'IMPEX research',
    saved: new Date().toISOString(),
    used: 0,
  };
  saveMemory(m);
  return key;
}

function getSkill(topic){
  const m = loadMemory();
  if(!m.skills) return null;
  const key = topic.toLowerCase().replace(/[^a-z0-9]+/g,'-').substring(0,50);
  return m.skills[key] || null;
}

function searchSkills(query){
  const m = loadMemory();
  if(!m.skills) return [];
  const q = query.toLowerCase();
  return Object.values(m.skills).filter(s =>
    s.topic.toLowerCase().includes(q) ||
    s.content.toLowerCase().includes(q)
  ).slice(0,3);
}

function getSkillsContext(userMsg){
  const skills = searchSkills(userMsg);
  if(!skills.length) return '';
  // Update used counter
  const m = loadMemory();
  skills.forEach(s => {
    const key = Object.keys(m.skills).find(k => m.skills[k].topic === s.topic);
    if(key) m.skills[key].used++;
  });
  saveMemory(m);
  return '\n\nRELEVANT SKILLS/RESEARCH FROM MEMORY:\n' +
    skills.map(s =>
      '['+s.topic+']\n'+s.content.substring(0,800)+(s.content.length>800?'...':'')
    ).join('\n\n---\n\n');
}

function listSkills(){
  const m = loadMemory();
  if(!m.skills) return [];
  return Object.values(m.skills).map(s=>({
    topic: s.topic, saved: s.saved, used: s.used,
    preview: s.content.substring(0,100)+'...'
  }));
}
function getMemCtx(){
  const m=loadMemory();
  let ctx = '';
  if(m.facts && m.facts.length){
    const top=m.facts.slice(0,4);
    ctx += ' Facts: '+top.map(f=>f.split(':').pop().trim().substring(0,60)).join('; ')+'.';
  }
  if(m.skills){
    const sk = Object.values(m.skills).slice(0,3).map(s=>s.topic);
    if(sk.length) ctx += ' Skills: '+sk.join(', ')+'.';
  }
  return ctx;
}

function seedMemory(){
  const m=loadMemory();
  if(m.seeded)return;
  const facts=[
    'Name: Michael Haber',
    'Role: Empire builder, founder, inventor. New York City.',
    'Values: #1 Family (above everything), #2 Legacy (Haber name), #3 Dominance (total scale)',
    'Mental model: Systems, Ownership, Control, Scale — rejects jobs, hustles, short-term wins',
    'Core obsession: Build flows that print money without him as the bottleneck',
    'Main project: Core CRM — full sales CRM with IMPEX AI at center. 18-phase roadmap. Built on Hercules.app.',
    'Core CRM positioning: "Simple Sales CRM" / anti-CRM. DNA: Confusion loses money. Simplicity makes money.',
    'Core CRM branding: Loss First → Simple Fix → One Benefit → CTA',
    'Partner/investor: Haim. Needs to connect Stripe for billing.',
    'Haber Decision Rule: Does this create a repeatable flow that controls distribution?',
    'BEACHHEAD DOCTRINE: Dominate ONE lane first before expanding.',
    'FLERDS 2.0: F=Flow+Automate, L=Leverage, E=Expand, R=Retention+Dominate, D=Distribution+Control, S=Standardize',
    'Personal oath: Discipline + Adaptation = Inevitability',
    'IMPEX GLASSES: Your brain outside your head. Camera+voice+AI hardware. V1: no eye tracking. V2: IR eye tracking.',
    'IMPEX FEEL: AI-guided haptic motion. 5 layers: Perception, Understanding, Prediction, Guidance, Learning.',
    'IMPEX ENERGY: IR light (850-940nm) wireless power for glasses. Goal: user forgets energy exists.',
    'IMPEX CORE: The AI execution engine (this is me). Removes Michael as bottleneck.',
    'Communication style: Direct, confident, no fluff, push ideas further',
  ];
  m.facts=[...new Set([...m.facts,...facts])];
  m.seeded=true;
  saveMemory(m);
}

// ─── GLOBAL STATE ───
let VOICE_MODE   = false;
let VOICE_ENGINE = 'sapi'; // Windows SAPI (default) or 'edge-tts' for neural
let IS_STOPPED   = false;
let IS_SPEAKING  = false;  // true while TTS is playing — prevents hearing self
let CHATBOT_MODE = false;  // when true: no tools, pure conversation, fastest model
let CRON_TIMERS  = [];

// Tools that complete the task in one shot — stop the agent loop immediately after
// Tools that fully complete on their own — no need to call API again after result
const STOP_AFTER = new Set([
  'setup_video_api',
  'listvoices',
]);

// ─── MCP (Model Context Protocol) global state ───────────────
const MCP_SESSIONS = {};   // { serverName: { proc, tools:[], ready:bool, queue:[] } }
let   MCP_TOOLS    = [];   // all discovered MCP tools, injected into agent on connect

// ─── BACKGROUND TASK QUEUE ───
const BG_QUEUE   = [];   // pending tasks
const BG_RUNNING = [];   // currently running
let   BG_ID      = 0;

function bgAdd(label, taskFn){
  var id = ++BG_ID;
  var entry = { id:id, label:label, status:'queued', started:null, finished:null, error:null };
  BG_QUEUE.push(entry);
  entry.status  = 'running';
  entry.started = new Date().toLocaleTimeString();
  BG_RUNNING.push(entry);
  taskFn().then(function(){
    entry.status   = 'done';
    entry.finished = new Date().toLocaleTimeString();
    var i2 = BG_RUNNING.indexOf(entry); if(i2>=0) BG_RUNNING.splice(i2,1);
    // Keep only last 20 completed tasks to prevent memory leak
    while(BG_QUEUE.filter(function(t){return t.status!=='running';}).length > 20){
      var oldIdx=BG_QUEUE.findIndex(function(t){return t.status==='done'||t.status==='error';});
      if(oldIdx>=0) BG_QUEUE.splice(oldIdx,1); else break;
    }
    process.stdout.write('\r\x1b[K');
    console.log('\n  [BG DONE] ' + entry.label);
    process.stdout.write('  > ');
  }).catch(function(err){
    entry.status = 'error';
    entry.error  = String(err && err.message ? err.message : err);
    var i2 = BG_RUNNING.indexOf(entry); if(i2>=0) BG_RUNNING.splice(i2,1);
    process.stdout.write('\r\x1b[K');
    console.log('\n  [BG ERROR] ' + entry.label + ': ' + entry.error);
    process.stdout.write('  > ');
  });
  return id;
}

function bgStatus(){
  var done    = BG_QUEUE.filter(function(t){return t.status==='done';});
  var errored = BG_QUEUE.filter(function(t){return t.status==='error';});
  if(!BG_RUNNING.length && !done.length && !errored.length)
    return 'No background tasks, sir.';
  var out = [];
  BG_RUNNING.forEach(function(t){ out.push('[RUNNING] ' + t.label + ' (since ' + t.started + ')'); });
  done.slice(-5).forEach(function(t){ out.push('[DONE]    ' + t.label + ' (at ' + t.finished + ')'); });
  errored.slice(-3).forEach(function(t){ out.push('[ERROR]   ' + t.label + ': ' + (t.error||'?')); });
  return out.join('\n');
}

// ════════════════════════════════════════════
//   STEP-BY-STEP TASK CONTEXT
//   Remembers what IMPEX just did so next
//   command can reference "it", "that", etc.
// ════════════════════════════════════════════
const taskCtx = {
  lastAction:   null,   // 'opened_url' | 'wrote_file' | 'built_website' | 'wrote_content' | null
  lastUrl:      null,   // last URL opened
  lastSite:     null,   // 'twitter' | 'linkedin' | 'gmail' etc
  lastFile:     null,   // last file written/built
  lastContent:  null,   // last content written (post text, etc)
  pendingTask:  null,   // task in progress waiting for next instruction
  browserOpen:  false,
};
function ctxSummary(){
  // Only include context relevant to CURRENT multi-step browser task
  // Don't bleed file/weather/tool results into unrelated next requests
  if(!taskCtx.browserOpen && !taskCtx.pendingTask) return '';
  const parts=[];
  if(taskCtx.browserOpen && taskCtx.lastSite)  parts.push('Browser open: '+taskCtx.lastSite);
  if(taskCtx.browserOpen && taskCtx.lastUrl)   parts.push('At URL: '+taskCtx.lastUrl);
  if(taskCtx.pendingTask) parts.push('Pending: '+taskCtx.pendingTask);
  if(taskCtx.lastContent) parts.push('Last typed: "'+taskCtx.lastContent.substring(0,80)+'"');
  return parts.length?'\nCONTEXT: '+parts.join(' | '):'';
}

// ════════════════════════════════════════════
//   TTS — VOICE OUTPUT
//   VOICE ENGINE — complete redesign
//   Priority 1: edge-tts (Microsoft Neural — free, no key, Jarvis quality)
//   Priority 2: Windows SAPI fallback (always available)
//
//   Features:
//   - NON-BLOCKING: you can type while IMPEX speaks
//   - INTERRUPTIBLE: typing a new command stops speech mid-sentence
//   - SMART COMPRESSION: voice responses max 2 sentences / 180 chars
//   - BEST VOICES: en-GB-RyanNeural (Jarvis) primary
//   - TYPE WHILE TALKING: readline stays active during speech
// ════════════════════════════════════════════

// ── Voice state ──────────────────────────────────────────────
let _speakQueue = [];            // queue of texts to speak
let _speakAbort = false;         // set to true to interrupt speech
let _speakProc  = null;          // current playback process
let _speakResolve = null;        // resolve fn for current speech

// Stop any current speech immediately (non-blocking)
function stopSpeaking(){
  _speakAbort = true;
  if(_speakProc){
    try{ _speakProc.kill('SIGTERM'); }catch{}
    _speakProc = null;
  }
  IS_SPEAKING = false;
  if(_speakResolve){ _speakResolve(); _speakResolve=null; }
}

// ── Voice compression for spoken responses ───────────────────
// Responses for voice must be SHORT. Max 2 sentences, max 180 chars.
function compressForVoice(text){
  // Strip all markdown, symbols, code, URLs
  let s = text
    .replace(/```[\s\S]*?```/g, 'code block.')
    .replace(/`[^`]+`/g, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/#+ /g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/file:\/\/\/\S+/g, 'the file')
    .replace(/C:\\[^\s]+/gi, 'the file')
    .replace(/[│┌└─┘┐►◆✓✕]/g, '')
    .replace(/Thinking:.*/g, '')      // strip thinking lines
    .replace(/\[.*?\]/g, '')
    .replace(/"(.+?)"/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  // Take first 2 sentences max, then cap at 180 chars
  const sentences = s.match(/[^.!?]+[.!?]+/g) || [s];
  s = sentences.slice(0, 2).join(' ').trim();
  if(s.length > 180) s = s.substring(0, 177) + '...';
  return s;
}

// ── Non-blocking audio playback via spawn ─────────────────────
function playAudioAsync(fp){
  return new Promise(resolve => {
    _speakAbort = false;
    // Use PowerShell Media.SoundPlayer for non-blocking WAV, or WMP for MP3
    const vbsFile = path.join(TMP_DIR, 'play_nb.vbs');
    const safePath = fp.replace(/\\/g, '\\\\');
    fs.writeFileSync(vbsFile,
      'Set WMP=CreateObject("WMPlayer.OCX.7")\r\n'+
      'WMP.URL="'+safePath+'"\r\n'+
      'WMP.controls.play()\r\n'+
      'Do While WMP.playState<>1\r\n'+
      '  WScript.Sleep 50\r\n'+
      'Loop\r\n'+
      'WMP.close()\r\n',
    'utf8');
    const proc = spawn('cscript', ['//nologo', vbsFile], {
      shell: 'cmd.exe',
      windowsHide: true,
      stdio: 'ignore',
    });
    _speakProc = proc;
    _speakResolve = resolve;
    proc.on('close', () => {
      _speakProc = null;
      _speakResolve = null;
      IS_SPEAKING = false;
      resolve();
    });
    proc.on('error', () => {
      _speakProc = null;
      IS_SPEAKING = false;
      resolve();
    });
  });
}

// ── Main speak function — non-blocking, interruptible ────────
async function speakText(text){
  if(!VOICE_MODE) return;
  const clean = compressForVoice(text);
  if(!clean || clean.length < 2) return;

  // Interrupt any current speech
  stopSpeaking();
  IS_SPEAKING = true;
  _speakAbort = false;

  if(VOICE_ENGINE === 'edge-tts'){
    const mp3 = path.join(TMP_DIR, 'impex_speech_'+Date.now()+'.mp3');
    try{
      const cfg4 = loadCfg();
      // Best voices: en-GB-RyanNeural (Jarvis), en-US-ChristopherNeural (deep/US),
      //              en-US-GuyNeural (news anchor), en-US-DavisNeural (expressive)
      const voiceId  = cfg4.voiceId   || 'en-GB-RyanNeural';
      const voiceRate= cfg4.voiceRate  || '+5%';   // slightly faster = more natural
      const voicePitch=cfg4.voicePitch || '+0Hz';  // keep natural pitch
      const esc = clean
        .replace(/"/g, "'")
        .replace(/!/g, '.')
        .replace(/\$/g, '')
        .replace(/&/g, 'and');

      // Generate MP3 (this IS synchronous — generation is fast ~200ms)
      execSync(
        'python -m edge_tts --voice '+voiceId+
        ' --rate="'+voiceRate+'"'+
        ' --pitch="'+voicePitch+'"'+
        ' --text "'+esc+'"'+
        ' --write-media "'+mp3+'"',
        {timeout:15000, shell:'cmd.exe', stdio:'pipe', windowsHide:true}
      );

      if(_speakAbort){ try{fs.unlinkSync(mp3);}catch{} IS_SPEAKING=false; return; }
      if(!fs.existsSync(mp3)||fs.statSync(mp3).size<500) throw new Error('MP3 empty');

      // Playback is NON-BLOCKING — you can type while it plays
      await playAudioAsync(mp3);
      try{fs.unlinkSync(mp3);}catch{}
      return;
    }catch(e){
      log('edge-tts error: '+e.message);
      IS_SPEAKING = false;
      // Fall through to SAPI
    }
  }

  // ── SAPI fallback (synchronous — blocking) ──
  if(_speakAbort){ IS_SPEAKING=false; return; }
  const safeText = clean.replace(/"/g,"'").replace(/\n/g,' ').replace(/\\/g,'');
  const vbsFile  = path.join(TMP_DIR, 'sapi_speak.vbs');
  const vbs = [
    'Set oV=CreateObject("SAPI.SpVoice")',
    'Set voices=oV.GetVoices',
    'Dim i',
    'For i=0 To voices.Count-1',
    '  Dim n: n=voices.Item(i).GetAttribute("Name")',
    '  If InStr(n,"David")>0 Or InStr(n,"Mark")>0 Or InStr(n,"George")>0 Then',
    '    Set oV.Voice=voices.Item(i)',
    '    Exit For',
    '  End If',
    'Next',
    'oV.Rate=2',
    'oV.Volume=100',
    'oV.Speak "'+safeText+'"',
  ].join('\r\n');
  try{
    fs.writeFileSync(vbsFile, vbs, 'utf8');
    execSync('cscript //nologo "'+vbsFile+'"', {shell:'cmd.exe', timeout:20000, stdio:'pipe'});
  }catch(e){ log('SAPI error: '+e.message); }
  finally{ IS_SPEAKING=false; }
}

// ── playAudioFile kept as sync alias (used in old code paths) ─
function playAudioFile(fp){ try{ execSync('start "" "'+fp+'"',{shell:'cmd.exe',stdio:'pipe'}); }catch{} }


// ════════════════════════════════════════════
//   STT — VOICE INPUT
//   Writes PS1 file to avoid length limits
// ════════════════════════════════════════════
async function listenOnce(secs=7){
  // Use Groq's free Whisper API for accurate speech recognition
  // Records audio with Python sounddevice, sends WAV to Groq /openai/v1/audio/transcriptions
  const recScript = path.join(TMP_DIR, 'record_mic.py');
  const wavFile   = path.join(TMP_DIR, 'mic_input.wav');
  const outFile   = path.join(TMP_DIR, 'stt_result.txt');
  try{ fs.unlinkSync(wavFile); }catch{}
  try{ fs.unlinkSync(outFile); }catch{}

  // Python script: record mic → WAV → call Groq Whisper → write result
  const pyScript = [
    'import sys, os, json, wave, struct, tempfile',
    'try:',
    '    import sounddevice as sd',
    '    import numpy as np',
    'except ImportError:',
    '    os.system("pip install sounddevice numpy -q")',
    '    import sounddevice as sd',
    '    import numpy as np',
    '',
    'SECS    = '+secs,
    'RATE    = 16000',
    'WAV_OUT = r"'+wavFile.replace(/\\/g,'\\\\\\\\') +'"',
    'TXT_OUT = r"'+outFile.replace(/\\/g,'\\\\\\\\') +'"',
    'API_KEY = r"'+global.IMPEX_KEY+'"',
    '',
    'try:',
    '    audio = sd.rec(int(SECS*RATE), samplerate=RATE, channels=1, dtype="int16")',
    '    sd.wait()',
    '    # Write WAV',
    '    with wave.open(WAV_OUT, "wb") as wf:',
    '        wf.setnchannels(1)',
    '        wf.setsampwidth(2)',
    '        wf.setframerate(RATE)',
    '        wf.writeframes(audio.tobytes())',
    '    # Check if silent (RMS < threshold)',
    '    rms = np.sqrt(np.mean(audio.astype(float)**2))',
    '    if rms < 80:',
    '        sys.exit(0)  # silence, skip',
    '    # Send to Groq Whisper (free)',
    '    import urllib.request, urllib.parse',
    '    boundary = "IMPEXBOUNDARY"',
    '    with open(WAV_OUT,"rb") as f: audio_bytes = f.read()',
    '    body = (b"--"+boundary.encode()+b"\\r\\n"',
    '           +b"Content-Disposition: form-data; name=\\"file\\"; filename=\\"audio.wav\\"\\r\\n"',
    '           +b"Content-Type: audio/wav\\r\\n\\r\\n"',
    '           +audio_bytes+b"\\r\\n"',
    '           +b"--"+boundary.encode()+b"\\r\\n"',
    '           +b"Content-Disposition: form-data; name=\\"model\\"\\r\\n\\r\\nwhisper-large-v3-turbo\\r\\n"',
    '           +b"--"+boundary.encode()+b"--\\r\\n")',
    '    req = urllib.request.Request(',
    '        "https://api.groq.com/openai/v1/audio/transcriptions",',
    '        data=body,',
    '        headers={"Authorization":"Bearer "+API_KEY,',
    '                 "Content-Type":"multipart/form-data; boundary="+boundary})',
    '    with urllib.request.urlopen(req, timeout=15) as resp:',
    '        result = json.loads(resp.read())',
    '        text = result.get("text","").strip()',
    '        if text:',
    '            with open(TXT_OUT,"w",encoding="utf-8") as f: f.write(text)',
    'except Exception as e:',
    '    pass  # silent fail',
  ].join('\n');

  fs.writeFileSync(recScript, pyScript, 'utf8');

  // Run async — never blocks readline
  await new Promise(resolve => {
    const child = exec(
      'python "'+recScript+'"',
      { timeout:(secs+12)*1000, shell:'cmd.exe', windowsHide:true },
      () => resolve()
    );
    setTimeout(resolve, (secs+13)*1000);
  });

  try{
    if(fs.existsSync(outFile)){
      const text = fs.readFileSync(outFile,'utf8').trim();
      try{ fs.unlinkSync(outFile); }catch{}
      if(text.length>1) return text;
    }
  }catch{}
  return '';
}

async function enableVoice(){
  console.log(`\n  ${mg('🎙')} ${b('Initializing voice...')}\n`);

  // ── Step 1: Ensure Python + sounddevice (for mic recording) ──
  let hasPython=false;
  process.stdout.write(`  ${dm('Checking Python...')} `);
  try{execSync('python --version',{stdio:'pipe',shell:'cmd.exe',timeout:5000});hasPython=true;console.log(gr('found'));}
  catch{console.log(rd('NOT FOUND'));}

  if(!hasPython){
    console.log(`\n  ${rd('✕')} Python is required for voice mode.`);
    console.log(`  ${dm('1. Download from: https://python.org/downloads')}`);
    console.log(`  ${dm('2. Install — check "Add Python to PATH"')}`);
    console.log(`  ${dm('3. Restart this terminal and say "voice on" again')}\n`);
    return;
  }

  // Install sounddevice if needed (for mic recording)
  process.stdout.write(`  ${dm('Checking sounddevice...')} `);
  let hasSD=false;
  try{execSync('python -c "import sounddevice"',{stdio:'pipe',shell:'cmd.exe',timeout:5000});hasSD=true;console.log(gr('found'));}
  catch{
    console.log(yl('installing...'));
    try{
      execSync('pip install sounddevice numpy -q',{timeout:60000,shell:'cmd.exe',stdio:'pipe'});
      hasSD=true; console.log(`  ${gr('✓')} sounddevice installed`);
    }catch(e){console.log(rd('failed: '+e.message.substring(0,80)));}
  }

  if(!hasSD){
    console.log(`  ${rd('✕')} Could not install sounddevice.`);
    console.log(`  ${dm('Try manually: pip install sounddevice numpy')}\n`);
    return;
  }

  // ── Step 2: TTS — best free Jarvis voice ──
  let hasEdge=false;
  process.stdout.write(`  ${dm('Checking edge-tts neural voice...')} `);
  try{execSync('python -m edge_tts --version',{stdio:'pipe',shell:'cmd.exe',timeout:5000});hasEdge=true;console.log(gr('found'));}
  catch{
    console.log(yl('installing...'));
    try{
      execSync('pip install edge-tts -q',{timeout:60000,shell:'cmd.exe',stdio:'pipe'});
      hasEdge=true; console.log(`  ${gr('✓')} edge-tts installed`);
    }catch{console.log(yl('will use Windows SAPI'));}
  }

  if(hasEdge){
    VOICE_ENGINE='edge-tts';
    console.log(`  ${gr('✓')} ${b('Voice:')} ${cy('en-GB-RyanNeural')} ${dm('(Microsoft Neural — best free Jarvis)')}`);
  } else {
    VOICE_ENGINE='sapi';
    console.log(`  ${gr('✓')} ${b('Voice:')} ${cy('Windows SAPI')} ${dm('(install Python+edge-tts for better quality)')}`);
  }

  // ── Step 3: STT — Groq Whisper (free, accurate) ──
  console.log(`  ${gr('✓')} ${b('STT:')} ${cy('Groq Whisper')} ${dm('(free, high accuracy, uses your mic)')}`);

  // ── Step 4: Quick mic test ──
  process.stdout.write(`  ${dm('Testing microphone (2s)...')} `);
  const micTestScript = path.join(TMP_DIR,'mic_test.py');
  fs.writeFileSync(micTestScript,[
    'import sounddevice as sd, numpy as np, sys',
    'try:',
    '    a=sd.rec(int(0.5*16000),samplerate=16000,channels=1,dtype="int16")',
    '    sd.wait()',
    '    rms=float(np.sqrt(np.mean(a.astype(float)**2)))',
    '    print("rms:"+str(int(rms)))',
    'except Exception as e: print("err:"+str(e))',
  ].join('\n'),'utf8');
  try{
    const out=execSync('python "'+micTestScript+'"',{encoding:'utf8',timeout:8000,shell:'cmd.exe',windowsHide:true}).trim();
    if(out.startsWith('rms:')){
      const rms=parseInt(out.split(':')[1]);
      rms>5?console.log(gr('detected (rms='+rms+')')):console.log(yl('very quiet — check mic volume in Windows Sound Settings'));
    } else {
      console.log(rd('error: '+out.replace('err:','')));
    }
  }catch(e){console.log(yl('could not test — '+e.message.substring(0,60)));}

  VOICE_MODE=true;
  console.log(`\n  ${mg('🎙')} ${b('VOICE MODE ON')}`);
  console.log(`  ${dm('Engine: '+(VOICE_ENGINE==='edge-tts'?'edge-tts (neural)':'SAPI')+'  |  STT: Groq Whisper')}`);
  console.log(`  ${dm('Speak naturally. Say "voice off" to return to text.')}\n`);

  // Play welcome audio
  await speakText('Voice systems online, sir. Listening.');
}

//   GROQ MODEL SYSTEM — all free models, token-aware routing
// ════════════════════════════════════════════

// ── Exact Groq models per docs.groq.com/models (live 2025) ──
const GROQ_MODELS = {
  // PRODUCTION — stable
  'llama-3.1-8b-instant': {
    label:'Llama 3.1 8B', ctx:131072, speed:'fast', tier:'production',
    rpm:30, rpd:14400, tpm:6000,
    best:'chat, quick Q&A, everyday tasks — 560 t/s'
  },
  'llama-3.3-70b-versatile': {
    label:'Llama 3.3 70B', ctx:131072, speed:'smart', tier:'production',
    rpm:30, rpd:1000, tpm:12000,
    best:'complex work, code, builds, best quality — 280 t/s'
  },
  'openai/gpt-oss-120b': {
    label:'GPT OSS 120B', ctx:131072, speed:'smart', tier:'production',
    rpm:30, rpd:1000, tpm:8000,
    best:'frontier-quality 120B reasoning — 500 t/s'
  },
  'openai/gpt-oss-20b': {
    label:'GPT OSS 20B', ctx:131072, speed:'fast', tier:'production',
    rpm:30, rpd:1000, tpm:8000,
    best:'fast + capable 20B — 1000 t/s FASTEST'
  },
  // PREVIEW — experimental
  'meta-llama/llama-4-scout-17b-16e-instruct': {
    label:'Llama 4 Scout 17B', ctx:131072, speed:'fast', tier:'preview',
    rpm:30, rpd:1000, tpm:30000,
    best:'Llama 4 next-gen, excellent instructions — 750 t/s'
  },
  'qwen/qwen3-32b': {
    label:'Qwen3 32B', ctx:131072, speed:'smart', tier:'preview',
    rpm:60, rpd:1000, tpm:6000,
    best:'Alibaba 32B, strong reasoning + coding — 400 t/s'
  },
  'moonshotai/kimi-k2-instruct-0905': {
    label:'Kimi K2 262k', ctx:262144, speed:'smart', tier:'preview',
    rpm:60, rpd:1000, tpm:10000,
    best:'HUGE 262k context, multilingual — 200 t/s'
  },
  // SYSTEMS — built-in web search + code execution
  'groq/compound': {
    label:'Groq Compound', ctx:131072, speed:'smart', tier:'production',
    rpm:30, rpd:250, tpm:200000,
    best:'Built-in web search + code execution — answers current questions automatically'
  },
  'groq/compound-mini': {
    label:'Groq Compound Mini', ctx:131072, speed:'fast', tier:'production',
    rpm:30, rpd:250, tpm:200000,
    best:'Compound lite — web search + code, faster and lower cost'
  },
};

// Map deprecated/old model names → live replacements (auto-remap silently)
const GROQ_DEPRECATED = {
  'llama3-70b-8192':                       'llama-3.3-70b-versatile',
  'llama3-8b-8192':                         'llama-3.1-8b-instant',
  'llama-3.1-70b-versatile':               'llama-3.3-70b-versatile',
  'gemma-7b-it':                            'openai/gpt-oss-20b',
  'gemma2-9b-it':                           'openai/gpt-oss-20b',
  'llama-3.2-1b-preview':                   'llama-3.1-8b-instant',
  'llama-3.2-3b-preview':                   'llama-3.1-8b-instant',
  'llama-3.2-11b-vision-preview':            'meta-llama/llama-4-scout-17b-16e-instruct',
  'llama-3.2-90b-vision-preview':            'llama-3.3-70b-versatile',
  'llama-3.3-70b-specdec':                  'llama-3.3-70b-versatile',
  'mixtral-8x7b-32768':                     'llama-3.3-70b-versatile',
};

// Current model preference (can be changed with "use model X" or "switch model")
let CURRENT_MODEL_OVERRIDE = null; // null = auto-select

// Token usage tracking
const TOKEN_USAGE = { total_tokens:0, prompt_tokens:0, completion_tokens:0, requests:0 };

function getTokenUsage(){ return TOKEN_USAGE; }
// Per-model token window: track tokens used in last 60s
const MODEL_TOKEN_WINDOWS = {};
function getModelTokensLastMin(model){
  if(!MODEL_TOKEN_WINDOWS[model]) return 0;
  const now=Date.now();
  MODEL_TOKEN_WINDOWS[model]=MODEL_TOKEN_WINDOWS[model].filter(e=>now-e.ts<60000);
  return MODEL_TOKEN_WINDOWS[model].reduce((s,e)=>s+e.tokens,0);
}
function recordModelTokens(model,tokens){
  if(!MODEL_TOKEN_WINDOWS[model]) MODEL_TOKEN_WINDOWS[model]=[];
  MODEL_TOKEN_WINDOWS[model].push({ts:Date.now(),tokens});
}

// Proactive TPM guard: block model temporarily instead of waiting
// callGroq auto-rotates to next model — no waiting, no 42s freezes
function checkTpmBudget(model, estimatedTokens){
  const limit = GROQ_MODELS[model]?.tpm || 6000;
  const used  = getModelTokensLastMin(model);
  const after = used + estimatedTokens;
  if(after > limit * 0.88){
    // Block this model for the time until oldest window entry ages out
    const window = MODEL_TOKEN_WINDOWS[model]||[];
    const oldest = window.length>0 ? window[0].ts : Date.now()-60000;
    const waitMs = Math.max(2000, (oldest + 61000) - Date.now());
    const waitSec = Math.ceil(waitMs/1000);
    blockM(model, waitSec);  // mark blocked — callGroq will skip it
    log('TPM guard: blocked '+model+' for '+waitSec+'s (used '+Math.round(after/limit*100)+'% of '+limit+' TPM)');
    return false;  // signals: do NOT use this model right now
  }
  return true;  // model has TPM budget
}
// Kept as alias so old call sites work
async function throttleForModel(model, estimatedTokens){ checkTpmBudget(model, estimatedTokens); }

function trackTokens(usage, model){
  if(!usage)return;
  TOKEN_USAGE.total_tokens      += (usage.total_tokens||0);
  TOKEN_USAGE.prompt_tokens     += (usage.prompt_tokens||0);
  TOKEN_USAGE.completion_tokens += (usage.completion_tokens||0);
  TOKEN_USAGE.requests++;
  if(model) recordModelTokens(model, usage.total_tokens||0);
  // RPM tracking
  const now = Date.now();
  if(!TOKEN_USAGE.rpm_window) TOKEN_USAGE.rpm_window = [];
  TOKEN_USAGE.rpm_window.push(now);
  TOKEN_USAGE.rpm_window = TOKEN_USAGE.rpm_window.filter(t => now-t < 60000);
}

const RATE = {};
function getR(m){if(!RATE[m])RATE[m]={blocked:false,until:0,hits:0};return RATE[m];}
function blockM(m,secs){const r=getR(m);r.blocked=true;r.until=Date.now()+secs*1000;r.hits++;}
function freeM(m){const r=getR(m);if(r.blocked&&Date.now()>r.until)r.blocked=false;return!r.blocked;}

function pickModel(task, historyLength=0){
  // Resolve override, remapping deprecated names
  if(CURRENT_MODEL_OVERRIDE){
    const m = GROQ_DEPRECATED[CURRENT_MODEL_OVERRIDE] || CURRENT_MODEL_OVERRIDE;
    if(GROQ_MODELS[m] && freeM(m)) return m;
    if(GROQ_MODELS[m]) log('Override model '+m+' is rate-limited, falling back to auto');
  }

  const t = (task||'').toLowerCase();
  const EST = 600; // estimated tokens for most requests

  // Helper: returns model only if it has TPM budget AND is not rate-limited
  function avail(id){ return freeM(id) && checkTpmBudget(id, EST); }

  // Long context → 70B (128k ctx)
  if(historyLength > 10000){
    if(avail('llama-3.3-70b-versatile'))    return 'llama-3.3-70b-versatile';
    if(avail('openai/gpt-oss-120b'))        return 'openai/gpt-oss-120b';
    if(avail('moonshotai/kimi-k2-instruct-0905')) return 'moonshotai/kimi-k2-instruct-0905';
  }

  // Complex work → smart model (with budget fallback)
  const wantsSmartModel =
    /build|website|app|code|script|program|debug|create|design|develop|implement|generate a (video|image|report)|plan/.test(t) ||
    /analyze|explain|research|compare|strategy|roadmap|summarize|deep research|write (a |an )?(detailed|long|full)/.test(t) ||
    /translate|multilingual|french|spanish|arabic|hebrew|chinese|german|japanese/.test(t);

  if(wantsSmartModel){
    if(avail('llama-3.3-70b-versatile'))   return 'llama-3.3-70b-versatile';
    if(avail('openai/gpt-oss-120b'))       return 'openai/gpt-oss-120b';
    if(avail('qwen/qwen3-32b'))            return 'qwen/qwen3-32b';
    if(avail('openai/gpt-oss-20b'))        return 'openai/gpt-oss-20b';  // fast fallback
    if(avail('meta-llama/llama-4-scout-17b-16e-instruct')) return 'meta-llama/llama-4-scout-17b-16e-instruct';
  }

  if(/long document|entire file|huge context|book|transcript|pdf/.test(t)){
    if(avail('moonshotai/kimi-k2-instruct-0905')) return 'moonshotai/kimi-k2-instruct-0905';
  }

  // Check custom models from config (user-added APIs)
  const cfg = loadCfg();
  if(cfg.customModels && Array.isArray(cfg.customModels)){
    for(const cm of cfg.customModels){
      if(cm.enabled && cm.id && avail(cm.id)) return cm.id;
    }
  }

  // Fast model chain — try each until one has budget
  if(avail('llama-3.1-8b-instant'))                          return 'llama-3.1-8b-instant';
  if(avail('openai/gpt-oss-20b'))                            return 'openai/gpt-oss-20b';
  if(avail('meta-llama/llama-4-scout-17b-16e-instruct'))     return 'meta-llama/llama-4-scout-17b-16e-instruct';
  if(avail('llama-3.3-70b-versatile'))                       return 'llama-3.3-70b-versatile';

  // All models over budget — callGroq will handle waiting
  return 'llama-3.1-8b-instant';
}

function listGroqModels(){
  const defFast  = 'llama-3.1-8b-instant';
  const defSmart = 'llama-3.3-70b-versatile';
  const cur = CURRENT_MODEL_OVERRIDE || '(auto)';
  console.log('\n  ' + b('Groq Models (live 2025):') + '\n');
  console.log('  ' + cy('FAST') + ' ' + dm('(low latency, everyday tasks):'));
  Object.entries(GROQ_MODELS).filter(([,v])=>v.speed==='fast').forEach(([id,m])=>{
    const tag = (cur===id||(cur==='(auto)'&&id===defFast)) ? ' ' + gr('← active') : '';
    const lim = dm(' RPD:'+m.rpd+' TPM:'+m.tpm);
    console.log('  ' + cy(id.padEnd(38)) + dm(m.label) + lim + tag);
    console.log('     ' + dm(m.best));
  });
  console.log('\n  ' + cy('SMART') + ' ' + dm('(best quality, heavier tasks):'));
  Object.entries(GROQ_MODELS).filter(([,v])=>v.speed==='smart').forEach(([id,m])=>{
    const tag = (cur===id||(cur==='(auto)'&&id===defSmart)) ? ' ' + gr('← active') : '';
    const lim = dm(' RPD:'+m.rpd+' TPM:'+m.tpm);
    console.log('  ' + cy(id.padEnd(38)) + dm(m.label) + lim + tag);
    console.log('     ' + dm(m.best));
  });
  console.log('\n  ' + dm('Commands: "use model 70b" · "use model gpt" · "use model kimi" · "auto model"') + '\n');
}

// ─── GROQ ───
async function callGroq(messages,sys,preferredModel,callMode='action'){
  // Remap deprecated model names to live replacements
  let preferred = preferredModel || 'llama-3.1-8b-instant';
  if(GROQ_DEPRECATED[preferred]) preferred = GROQ_DEPRECATED[preferred];
  if(!GROQ_MODELS[preferred])    preferred = 'llama-3.1-8b-instant';

  const allModels   = Object.keys(GROQ_MODELS);
  const smartModels = ['llama-3.3-70b-versatile','openai/gpt-oss-120b','qwen/qwen3-32b','moonshotai/kimi-k2-instruct-0905'];
  const fastModels  = ['llama-3.1-8b-instant','openai/gpt-oss-20b','meta-llama/llama-4-scout-17b-16e-instruct'];
  const isSmart     = smartModels.includes(preferred);
  const order       = isSmart
    ? [preferred, ...smartModels.filter(m=>m!==preferred), ...fastModels]
    : [preferred, ...fastModels.filter(m=>m!==preferred), ...smartModels];

  for(let attempt=0; attempt<12; attempt++){
    if(IS_STOPPED) throw new Error('STOPPED');

    // Find first unblocked model in priority order
    let m = order.find(x=>freeM(x)) || null;

    if(!m){
      // All blocked — find the soonest unblock time
      const waits = allModels
        .map(k=>({ model:k, wait:Math.max(0,(RATE[k]||{until:0}).until-Date.now()) }))
        .filter(x=>x.wait>0)
        .sort((a,b)=>a.wait-b.wait);
      const waitMs = waits.length>0 ? waits[0].wait+500 : 5000;
      const waitSec = Math.ceil(waitMs/1000);
      // Show clean message, restore cursor
      process.stdout.write(`\r\x1b[K`);
      console.log(`  ${yl('⏳')} All models rate-limited — waiting ${waitSec}s. You can still type.\n`);
      process.stdout.write(`  ${VOICE_MODE?mg('🎙'):bl('▸')} `);
      await delay(waitMs);
      continue;
    }

    try{
      // Check TPM budget — if over limit, block this model and skip to next
      const estimatedTokens = Math.ceil(JSON.stringify(messages).length / 4) + 600;
      if(!checkTpmBudget(m, estimatedTokens)){
        log('TPM budget exceeded for '+m+' — rotating to next model');
        continue;  // skip this model, try next in order
      }
      const resp = await groqReq(messages, sys, m, callMode);
      // Track token usage
      if(resp.usage) trackTokens(resp.usage, m);
      // Log which model was used if it differs from preferred
      if(m !== preferred) log(`Model fallback: ${preferred} → ${m}`);
      return resp;
    }catch(e){
      if(e.message==='STOPPED') throw e;
      // Tool-related errors — retry without tools (narrow list, not broad includes)
      if(e.message.includes('Tools should have a name') ||
         e.message.includes('tool_choice') ||
         e.message.includes('Failed to generate JSON') ||
         (e.message.includes('function') && e.message.includes('generation'))){
        log('Tool error on '+m+': '+e.message.substring(0,100)+' — retrying without tools');
        try{
          // Retry this model without tools
          const bodyNoTools = JSON.stringify({
            model:m, max_tokens:4096, temperature:0.2,
            messages:[{role:'system',content:sys||mkSysMini()},...cleanMessages(messages)]
          });
          const r2 = await new Promise((res2,rej2)=>{
            const req2=https.request({hostname:'api.groq.com',path:'/openai/v1/chat/completions',method:'POST',
              headers:{'Content-Type':'application/json','Authorization':'Bearer '+global.IMPEX_KEY,'Content-Length':Buffer.byteLength(bodyNoTools)}
            },res=>{let d='';res.on('data',c=>d+=c);res.on('end',()=>{try{const j=JSON.parse(d);j.error?rej2(new Error(j.error.message)):res2(j);}catch{rej2(new Error(d.substring(0,200)));}});});
            req2.on('error',rej2);req2.setTimeout(60000,()=>{req2.destroy();rej2(new Error('Timeout'));});
            req2.write(bodyNoTools);req2.end();
          });
          if(r2.usage)trackTokens(r2.usage);
          return r2;
        }catch(e2){ log('No-tools retry also failed: '+e2.message); }
      }
      // Decommissioned model — permanently block it and continue to next
      if(e.message.includes('decommissioned')||e.message.includes('no longer supported')){
        blockM(m, 999999); // permanent block this session
        log('Decommissioned: '+m+' — skipping');
        continue;
      }
      if(e.message.includes('rate_limit')||e.message.includes('Rate limit')||e.message.includes('429')||e.message.includes('TPM')||e.message.includes('RPM')){
        // Use actual header if available, else parse from message, else default 20s
        let secs = 20;
        if(e.retryAfter && parseFloat(e.retryAfter) > 0){
          secs = Math.ceil(parseFloat(e.retryAfter)) + 1;
        } else if(e.resetTokens){
          // Format: "7.66s" or "2m30s"
          const m2 = e.resetTokens.match(/(?:(\d+)m)?(?:([\d.]+)s)?/);
          if(m2) secs = Math.ceil((parseInt(m2[1]||0)*60) + parseFloat(m2[2]||0)) + 2;
        } else {
          const inMatch = e.message.match(/in ([\d.]+)s/);
          const tpmMatch = e.message.match(/please try again in ([\d.]+)s/i);
          if(inMatch)  secs = Math.ceil(parseFloat(inMatch[1])) + 2;
          else if(tpmMatch) secs = Math.ceil(parseFloat(tpmMatch[1])) + 2;
        }
        secs = Math.min(secs, 65); // never wait more than 65s
        blockM(m, secs);
        log('Rate limit '+m+', blocked '+secs+'s (header: '+e.resetTokens+')');
        continue;
      }
      // Context too long — trim and retry
      if(e.message.includes('context_length')||e.message.includes('context window')){
        log('Context overflow on '+m+', trimming...');
        const trimmed = messages.slice(-6);
        try{ const r2=await groqReq(trimmed,sys,m); if(r2.usage)trackTokens(r2.usage); return r2; }catch{}
      }
      throw e;
    }
  }
  throw new Error('All Groq models rate-limited. Please wait 30s and try again, sir.');
}

// Models that do NOT support function calling tools
const NO_TOOLS_MODELS = new Set([
  'qwen/qwen3-32b',
  'moonshotai/kimi-k2-instruct-0905',
  'groq/compound',         // has built-in tools — don't send ours
  'groq/compound-mini',
]);

// Clean messages: strip reasoning/thinking fields that some models add
// and normalize tool_calls format so all models accept the history
function cleanMessages(messages){
  // First pass: validate tool_call/tool_result pairs are intact
  // Find all tool_call IDs referenced in assistant messages
  const validToolCallIds = new Set();
  messages.forEach(function(m){
    if(m.role==='assistant' && Array.isArray(m.tool_calls)){
      m.tool_calls.forEach(function(tc){
        if(tc && tc.id) validToolCallIds.add(tc.id);
      });
    }
  });

  return messages
    .filter(function(m){
      // Remove tool result messages that have no matching tool_call
      if(m.role==='tool'){
        return m.tool_call_id && validToolCallIds.has(m.tool_call_id);
      }
      return true;
    })
    .map(function(m){
      const clean = { role: m.role };
      // content: always include
      if(m.content !== undefined && m.content !== null) clean.content = m.content;
      else if(m.role !== 'tool') clean.content = '';

      // tool_calls: validate each one has id, type, function.name, function.arguments
      if(m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length > 0){
        const validTcs = m.tool_calls.filter(function(tc){
          return tc && tc.id && tc.type === 'function' &&
                 tc.function && tc.function.name && tc.function.arguments !== undefined;
        });
        if(validTcs.length > 0) clean.tool_calls = validTcs;
        // If no valid tool_calls after filtering, don't include the field
      }

      // tool_call_id: only for tool result messages
      if(m.role === 'tool' && m.tool_call_id) clean.tool_call_id = m.tool_call_id;

      // Drop: reasoning, thinking, refusal, annotations, any extra fields
      return clean;
    });
}

function groqReq(messages, sys, model, mode='action'){
  return new Promise((resolve,reject)=>{
    // Voice mode: always use tools (user can say "search for X", "what's the weather" verbally)
    const useTools = !NO_TOOLS_MODELS.has(model) && !CHATBOT_MODE && (mode !== 'self') &&
      (!(['chat','query'].includes(mode)) || VOICE_MODE);
    const cleanMsgs = cleanMessages(messages);
    // Guard: system content must be a non-empty string
    const sysContent = (typeof sys === 'string' && sys.length > 10)
      ? sys
      : 'You are IMPEX, a helpful AI assistant.';
    // Max tokens per model (from Groq docs)
    const MAX_COMPLETION = {
      'llama-3.1-8b-instant':  8192,
      'llama-3.3-70b-versatile': 32768,
      'openai/gpt-oss-120b':   16384,
      'openai/gpt-oss-20b':    8192,
      'meta-llama/llama-4-scout-17b-16e-instruct': 8192,
      'qwen/qwen3-32b':        16384,
      'moonshotai/kimi-k2-instruct-0905': 16384,
      'groq/compound':         8192,
      'groq/compound-mini':    8192,
    };
    const maxTok = MAX_COMPLETION[model] || 8192;
    const reqObj = {
      model,
      max_tokens: maxTok,
      temperature: 0.2,
      messages: [{role:'system',content:sysContent}, ...cleanMsgs],
    };
    // ── Tool sending strategy (token budget tiers) ──
    if(useTools){
      // 15 super-tools, schemas pre-stripped — ~566 tokens flat for ALL models
      reqObj.tools = TOOLS.map(t=>({type:'function',function:{name:t.name,parameters:t.input_schema}}));
      reqObj.tool_choice = 'auto';
    }
    const body = JSON.stringify(reqObj);  // MUST be after reqObj is fully built
    // Check if this is a custom model with its own URL
    const cfg_m = loadCfg();
    const customDef = (cfg_m.customModels||[]).find(m=>m.id===model && m.url && m.apiKey);
    let reqMod = https;
    let apiHost = 'api.groq.com';
    let apiPort = undefined;
    let apiPath = '/openai/v1/chat/completions';
    let apiKey2 = global.IMPEX_KEY;
    if(customDef){
      try{
        const cu = new URL(customDef.url);
        reqMod = cu.protocol === 'http:' ? http : https;
        apiHost = cu.hostname;
        apiPort = cu.port ? parseInt(cu.port,10) : undefined;
        apiPath = cu.pathname.replace(/\/+$/,'') + '/chat/completions';
        apiKey2 = customDef.apiKey;
      }catch(urlErr){
        return reject(new Error('Invalid custom model URL: '+customDef.url));
      }
    }

    const req = reqMod.request({
      hostname: apiHost,
      ...(apiPort ? { port: apiPort } : {}),
      path:     apiPath,
      method:'POST',
      headers:{
        'Content-Type':'application/json',
        'Authorization':'Bearer '+apiKey2,
        'Content-Length':Buffer.byteLength(body)
      }
    }, res=>{
      // Capture rate limit headers for smart retry timing
      const resetTokensHeader = res.headers['x-ratelimit-reset-tokens'] || '';
      const retryAfterHeader  = res.headers['retry-after'] || '';
      let d='';
      res.on('data',c=>d+=c);
      res.on('end',()=>{
        try{
          const j=JSON.parse(d);
          if(j.error){
            // Attach header info to error so callGroq can use exact wait time
            const err = new Error(j.error.message);
            err.resetTokens = resetTokensHeader;
            err.retryAfter  = retryAfterHeader;
            reject(err);
          } else {
            // Attach remaining token info for proactive throttling
            j._rateLimitHeaders = {
              resetTokens: resetTokensHeader,
              remainingTokens: res.headers['x-ratelimit-remaining-tokens'] || '',
              remainingRequests: res.headers['x-ratelimit-remaining-requests'] || '',
            };
            resolve(j);
          }
        }catch(e){ reject(new Error('Parse error: '+d.substring(0,300))); }
      });
    });
    req.on('error',reject);
    req.setTimeout(120000,()=>{req.destroy();reject(new Error('Timeout after 120s'));});
    req.write(body);
    req.end();
  });
}

// ─── TOOLS — ultra-compressed descriptions to minimise tokens ───
// Full descriptions saved ~2800 tokens per request
// ─── 15 SUPER-TOOLS — required params only, zero descriptions, zero types ───
// Collapsed from 39 → 15. Saves ~1080 tokens per request.
let TOOLS=[
  {name:'build_site',input_schema:{type:'object',properties:{filename:{},html:{},multipage:{},folder_name:{},pages:{},description:{}},required:['description']}},
  {name:'run_code',input_schema:{type:'object',properties:{filename:{},code:{},runtime:{},description:{}},required:['code','runtime']}},
  {name:'shell',input_schema:{type:'object',properties:{command:{},why:{},cwd:{}},required:['command']}},
  {name:'browse',input_schema:{type:'object',properties:{step:{},url:{},content:{},instruction:{},site_name:{}},required:['step']}},
  {name:'generate',input_schema:{type:'object',properties:{type:{},prompt:{},filename:{},frames:{}},required:['type','prompt']}},
  {name:'search_web',input_schema:{type:'object',properties:{query:{},type:{}},required:['query']}},
  {name:'email',input_schema:{type:'object',properties:{to:{},subject:{},body:{},setup_mode:{}},required:['to','subject','body']}},
  {name:'files',input_schema:{type:'object',properties:{action:{},path:{},content:{},append:{}},required:['action','path']}},
  {name:'memory',input_schema:{type:'object',properties:{action:{},fact:{},name:{},role:{},company:{},email:{},phone:{},notes:{},title:{},project:{},priority:{},due:{},query:{},filter:{}},required:['action']}},
  {name:'system',input_schema:{type:'object',properties:{action:{},value:{},name:{},path:{}},required:['action']}},
  {name:'schedule',input_schema:{type:'object',properties:{name:{},task:{},schedule:{}},required:['name','task','schedule']}},
  {name:'plan',input_schema:{type:'object',properties:{steps:{},background:{}},required:['steps']}},
  {name:'util',input_schema:{type:'object',properties:{action:{},expression:{},symbol:{},topic:{},data:{},pattern:{},text:{},ip:{},length:{},count:{}},required:['action']}},
  {name:'business',input_schema:{type:'object',properties:{action:{},topic:{}},required:['action']}},
  {name:'self_edit',input_schema:{type:'object',properties:{find:{},replace:{},why:{}},required:['find','replace','why']}},
  {name:'automate',input_schema:{type:'object',properties:{platform:{},action:{},content:{},target:{},schedule:{},credentials_key:{}},required:['platform','action']}},
  {name:'knowledge',input_schema:{type:'object',properties:{action:{},topic:{},content:{},query:{}},required:['action']}},
  {name:'deep_research',input_schema:{type:'object',properties:{topic:{},depth:{},save_skill:{},context:{}},required:['topic']}}
];

// Save base tools before MCP injection
const BASE_IMPEX_TOOLS = TOOLS.slice();

// ════════════════════════════════════════════════════════════════
//   MCP ENGINE — Model Context Protocol client
//   Connects IMPEX to any MCP server via stdio JSON-RPC transport
//   Same protocol Claude uses with Desktop Commander, Filesystem, etc.
// ════════════════════════════════════════════════════════════════

// ── Config helpers ──────────────────────────────────────────────
function loadMcpCfg(){
  try{ return JSON.parse(fs.readFileSync(MCP_FILE,'utf8')); }
  catch{ return { servers:[] }; }
}
function saveMcpCfg(c){ fs.writeFileSync(MCP_FILE,JSON.stringify(c,null,2)); }

// ── Built-in server registry ─────────────────────────────────────
// Each entry: { id, label, description, package, args, envKeys, category }
// envKeys = env vars the server needs (user must supply values)
const MCP_REGISTRY = [
  {
    id:'filesystem',
    label:'Filesystem',
    description:'Read, write, list, search any file or directory on Windows',
    package:'@modelcontextprotocol/server-filesystem',
    args:['C:\\\\'],            // default: full C: drive access
    envKeys:[],
    category:'Windows',
  },
  {
    id:'desktop-commander',
    label:'Desktop Commander',
    description:'Run terminal commands, edit files, search code, manage processes',
    package:'@anthropic-ai/desktop-commander',
    args:[],
    envKeys:[],
    category:'Windows',
  },
  {
    id:'fetch',
    label:'Web Fetch',
    description:'GET any URL, parse HTML/JSON, extract web content',
    package:'@modelcontextprotocol/server-fetch',
    args:[],
    envKeys:[],
    category:'Web',
  },
  {
    id:'memory',
    label:'MCP Memory',
    description:'Persistent knowledge graph memory (separate from IMPEX memory)',
    package:'@modelcontextprotocol/server-memory',
    args:[],
    envKeys:[],
    category:'Memory',
  },
  {
    id:'git',
    label:'Git',
    description:'git status, log, diff, commit, push, branch for any repo',
    package:'@modelcontextprotocol/server-git',
    args:['--repository','.'],
    envKeys:[],
    category:'Dev',
  },
  {
    id:'github',
    label:'GitHub',
    description:'Create repos, issues, PRs, read/write files via GitHub API',
    package:'@modelcontextprotocol/server-github',
    args:[],
    envKeys:['GITHUB_PERSONAL_ACCESS_TOKEN'],
    category:'Dev',
  },
  {
    id:'sqlite',
    label:'SQLite',
    description:'Query and write any SQLite database file',
    package:'@modelcontextprotocol/server-sqlite',
    args:['--db-path','~/.impex/impex.db'],
    envKeys:[],
    category:'Data',
  },
  {
    id:'puppeteer',
    label:'Puppeteer Browser',
    description:'Full headless browser: navigate, click, fill forms, screenshot',
    package:'@modelcontextprotocol/server-puppeteer',
    args:[],
    envKeys:[],
    category:'Browser',
  },
  {
    id:'brave-search',
    label:'Brave Search',
    description:'Real-time web search via Brave Search API (better than DDG)',
    package:'@modelcontextprotocol/server-brave-search',
    args:[],
    envKeys:['BRAVE_API_KEY'],
    category:'Web',
  },
  {
    id:'time',
    label:'Time / Timezone',
    description:'Accurate time in any timezone, date calculations',
    package:'@modelcontextprotocol/server-time',
    args:[],
    envKeys:[],
    category:'Util',
  },
  {
    id:'postgres',
    label:'PostgreSQL',
    description:'Query any PostgreSQL database',
    package:'@modelcontextprotocol/server-postgres',
    args:[],
    envKeys:['POSTGRES_CONNECTION_STRING'],
    category:'Data',
  },
  {
    id:'slack',
    label:'Slack',
    description:'Send messages, read channels, list users in Slack',
    package:'@modelcontextprotocol/server-slack',
    args:[],
    envKeys:['SLACK_BOT_TOKEN','SLACK_TEAM_ID'],
    category:'Comms',
  },
  {
    id:'gmail',
    label:'Gmail (MCP)',
    description:'Read, send, search Gmail directly via MCP',
    package:'@gptscript-ai/mcp-server-google-gmail',
    args:[],
    envKeys:['GMAIL_CREDENTIALS_JSON'],
    category:'Comms',
  },
  {
    id:'google-calendar',
    label:'Google Calendar',
    description:'Read, create, update calendar events',
    package:'@modelcontextprotocol/server-google-calendar',
    args:[],
    envKeys:['GOOGLE_CALENDAR_CREDENTIALS'],
    category:'Comms',
  },
  {
    id:'stripe',
    label:'Stripe',
    description:'Customers, charges, subscriptions, payouts via Stripe API',
    package:'stripe-mcp-server',
    args:[],
    envKeys:['STRIPE_API_KEY'],
    category:'Business',
  },
];

// ── Spawn a single MCP server process ────────────────────────────
async function mcpSpawn(serverCfg){
  const name = serverCfg.id;
  if(MCP_SESSIONS[name]?.ready){
    log('MCP: '+name+' already running');
    return MCP_SESSIONS[name];
  }

  log('MCP: spawning '+serverCfg.package+'...');
  const envOverride = { ...process.env };
  // Apply any stored env vars for this server
  const storedEnv = serverCfg.env || {};
  Object.assign(envOverride, storedEnv);

  const args = ['--yes', serverCfg.package, ...(serverCfg.args||[])];
  const proc = spawn('npx', args, {
    stdio: ['pipe','pipe','pipe'],
    env:   envOverride,
    shell: process.platform === 'win32' ? 'cmd.exe' : false,
  });

  const session = {
    proc,
    tools:   [],
    ready:   false,
    buffer:  '',
    pending: {},   // { id: {resolve, reject} }
    msgId:   1,
  };
  MCP_SESSIONS[name] = session;

  // ── Read stdout line by line (JSON-RPC responses) ──
  proc.stdout.on('data', chunk => {
    session.buffer += chunk.toString();
    const lines = session.buffer.split('\n');
    session.buffer = lines.pop(); // keep incomplete line
    for(const line of lines){
      const trimmed = line.trim();
      if(!trimmed) continue;
      try{
        const msg = JSON.parse(trimmed);
        // Resolve pending request
        if(msg.id !== undefined && session.pending[msg.id]){
          const { resolve, reject } = session.pending[msg.id];
          delete session.pending[msg.id];
          if(msg.error) reject(new Error(msg.error.message||JSON.stringify(msg.error)));
          else resolve(msg.result);
        }
      }catch(e){ /* non-JSON output from server — ignore */ }
    }
  });
  proc.stderr.on('data', d => log('MCP stderr ['+name+']: '+d.toString().substring(0,200)));
  proc.on('close', code => {
    log('MCP server '+name+' exited: '+code);
    session.ready = false;
    delete MCP_SESSIONS[name];
    // Remove this server's tools from MCP_TOOLS
    MCP_TOOLS = MCP_TOOLS.filter(t => t._mcpServer !== name);
    rebuildToolsList();
  });
  proc.on('error', e => { log('MCP spawn error ['+name+']: '+e.message); });

  // ── JSON-RPC send helper ──
  session.send = (method, params, timeoutMs=15000) => {
    return new Promise((resolve, reject) => {
      const id = session.msgId++;
      session.pending[id] = { resolve, reject };
      const msg = JSON.stringify({ jsonrpc:'2.0', id, method, params:params||{} });
      try{ proc.stdin.write(msg+'\n'); }
      catch(e){ reject(e); return; }
      // Timeout
      setTimeout(() => {
        if(session.pending[id]){
          delete session.pending[id];
          reject(new Error('MCP timeout: '+method));
        }
      }, timeoutMs);
    });
  };

  // ── Initialize handshake ──
  try{
    // 1. Send initialize
    await session.send('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: { tools: {} },
      clientInfo: { name:'IMPEX', version:'6.0' }
    }, 20000);

    // 2. Send initialized notification (no response expected)
    proc.stdin.write(JSON.stringify({ jsonrpc:'2.0', method:'notifications/initialized', params:{} })+'\n');

    // 3. List tools
    const toolsResult = await session.send('tools/list', {}, 15000);
    const serverTools = (toolsResult.tools || []).map(t => ({
      name:         'mcp__'+name+'__'+t.name,   // namespaced to avoid collisions
      _mcpServer:   name,
      _mcpToolName: t.name,
      description:  t.description || '',
      input_schema: t.inputSchema || { type:'object', properties:{} }
    }));
    session.tools  = serverTools;
    session.ready  = true;
    MCP_TOOLS.push(...serverTools);
    rebuildToolsList();

    const tnames = serverTools.map(t=>t._mcpToolName).join(', ');
    log('MCP: '+name+' ready — '+serverTools.length+' tools: '+tnames.substring(0,120));
    return session;
  }catch(e){
    log('MCP init failed ['+name+']: '+e.message);
    try{ proc.kill(); }catch{}
    delete MCP_SESSIONS[name];
    throw e;
  }
}

// ── Call a tool on a live MCP server ────────────────────────────
async function mcpCall(toolNamespacedName, args){
  // toolNamespacedName = 'mcp__filesystem__read_file'
  const parts = toolNamespacedName.split('__');
  const serverName = parts[1];
  const toolName   = parts.slice(2).join('__');  // handle tools with __ in name
  const session    = MCP_SESSIONS[serverName];
  if(!session || !session.ready){
    throw new Error('MCP server "'+serverName+'" is not connected. Say "mcp connect '+serverName+'".');
  }
  const result = await session.send('tools/call', { name:toolName, arguments:args||{} }, 60000);
  // Normalize result: MCP returns {content:[{type:"text",text:"..."}]}
  if(result && result.content){
    return result.content
      .map(c => c.type==='text' ? c.text : c.type==='image' ? '[image data]' : JSON.stringify(c))
      .filter(Boolean)
      .join('\n');
  }
  return JSON.stringify(result||'');
}

// ── Rebuild TOOLS array with current IMPEX + MCP tools ──────────
function rebuildToolsList(){
  // Start from the base 18 IMPEX tools (everything before mcp__ entries)
  TOOLS = BASE_IMPEX_TOOLS.concat(
    MCP_TOOLS.map(t => ({
      name: t.name,
      input_schema: t.input_schema,
    }))
  );
  // Bust the system prompt cache so new tools appear in next request
  _sysCache    = null;
  _sysCacheKey = null;
}

// ── Auto-connect all enabled servers on startup ──────────────────
async function mcpAutoConnect(){
  const cfg = loadMcpCfg();
  const enabled = (cfg.servers||[]).filter(s=>s.enabled);
  if(!enabled.length) return;
  console.log('\n  '+cy('⬡')+' MCP: auto-connecting '+enabled.length+' server(s)...');
  for(const srv of enabled){
    try{
      await mcpSpawn(srv);
      console.log('  '+gr('✓')+' '+b('MCP [')+cy(srv.id)+b('] connected — ')+dm(MCP_SESSIONS[srv.id]?.tools?.length||0)+dm(' tools'));
    }catch(e){
      console.log('  '+yl('⚠')+' '+dm('MCP ['+srv.id+'] failed: '+e.message.substring(0,60)));
    }
  }
  if(Object.keys(MCP_SESSIONS).length) console.log('');
}

// ── Show MCP status ──────────────────────────────────────────────
function mcpStatus(){
  const cfg = loadMcpCfg();
  const cfgd = cfg.servers||[];
  console.log('\n  '+b('MCP Servers:')+'\n');
  if(!cfgd.length){
    console.log('  '+dm('No servers configured. Say "mcp add filesystem" to get started.')+'\n');
    return;
  }
  cfgd.forEach(s=>{
    const live    = MCP_SESSIONS[s.id];
    const status  = live?.ready ? gr('● connected') : rd('○ offline');
    const toolCnt = live?.tools?.length ? dm(' ('+live.tools.length+' tools)') : '';
    const reg     = MCP_REGISTRY.find(r=>r.id===s.id);
    const desc    = reg?.description?.substring(0,50)||'';
    console.log('  '+status+' '+cy(s.id.padEnd(20))+dm(desc)+toolCnt);
  });
  console.log('');
  if(MCP_TOOLS.length){
    console.log('  '+b('Active MCP tools: ')+cy(MCP_TOOLS.length));
    MCP_TOOLS.slice(0,8).forEach(t=>console.log('  '+dm('  '+t.name)));
    if(MCP_TOOLS.length>8) console.log('  '+dm('  ...and '+(MCP_TOOLS.length-8)+' more'));
    console.log('');
  }
}

// ── List available servers from registry ────────────────────────
function mcpList(){
  const cfg = loadMcpCfg();
  const cfgd = new Set((cfg.servers||[]).map(s=>s.id));
  const categories = {};
  MCP_REGISTRY.forEach(s=>{
    const cat = s.category||'Other';
    if(!categories[cat]) categories[cat]=[];
    categories[cat].push(s);
  });
  console.log('\n  '+b('Available MCP Servers:')+' '+dm('('+MCP_REGISTRY.length+' in registry)')+'\n');
  Object.entries(categories).forEach(([cat,servers])=>{
    console.log('  '+cy('── '+cat+' ──'));
    servers.forEach(s=>{
      const status = cfgd.has(s.id) ? cy('  [added] ') : '         ';
      const needs  = s.envKeys?.length ? yl(' (needs: '+s.envKeys.join(', ')+')') : '';
      console.log(status+dm(s.id.padEnd(22))+s.description.substring(0,50)+needs);
    });
    console.log('');
  });
  console.log('  '+dm('Say "mcp add <id>" to configure. Example: "mcp add filesystem"')+'\n');
}

// ── Add a server to config ───────────────────────────────────────
function mcpAddServer(id, envOverrides){
  const reg = MCP_REGISTRY.find(r=>r.id===id);
  if(!reg){
    console.log('  '+rd('Unknown server: '+id)+'. Say "mcp list" to see available servers.\n');
    return;
  }
  const cfg = loadMcpCfg();
  if(!cfg.servers) cfg.servers=[];
  const existing = cfg.servers.findIndex(s=>s.id===id);
  const entry = {
    id:       reg.id,
    package:  reg.package,
    args:     [...(reg.args||[])],
    env:      { ...(envOverrides||{}) },
    enabled:  true,
  };
  if(existing>=0) cfg.servers[existing]=entry;
  else            cfg.servers.push(entry);
  saveMcpCfg(cfg);
  const needs = reg.envKeys?.length ? '\n  '+yl('⚠  Needs env vars: ')+reg.envKeys.map(k=>yl(k)).join(', ')+'\n  '+dm('Set with: mcp env '+id+' '+reg.envKeys[0]+'=<value>') : '';
  console.log('  '+gr('✓')+' Added: '+b(reg.label)+' — '+dm(reg.description)+needs);
  console.log('  '+dm('Say "mcp connect '+id+'" to activate now, or restart IMPEX.')+'\n');
}

// ── Set env var for a server ─────────────────────────────────────
function mcpSetEnv(serverId, key, value){
  const cfg = loadMcpCfg();
  const srv = (cfg.servers||[]).find(s=>s.id===serverId);
  if(!srv){ console.log('  '+rd('Server not configured: '+serverId+'. Add it first.')+'\n'); return; }
  if(!srv.env) srv.env = {};
  srv.env[key] = value;
  saveMcpCfg(cfg);
  console.log('  '+gr('✓')+' Set env '+cy(key)+' for '+b(serverId)+'\n');
}

// ── Remove a server from config ──────────────────────────────────
function mcpRemoveServer(id){
  const cfg = loadMcpCfg();
  cfg.servers = (cfg.servers||[]).filter(s=>s.id!==id);
  saveMcpCfg(cfg);
  // Disconnect if running
  if(MCP_SESSIONS[id]){
    try{ MCP_SESSIONS[id].proc.kill(); }catch{}
    delete MCP_SESSIONS[id];
  }
  MCP_TOOLS = MCP_TOOLS.filter(t=>t._mcpServer!==id);
  rebuildToolsList();
  console.log('  '+gr('✓')+' Removed: '+id+'\n');
}

// ── Disconnect a running server ──────────────────────────────────
function mcpDisconnect(id){
  const session = MCP_SESSIONS[id];
  if(!session){ console.log('  '+dm(id+' is not connected.')+'\n'); return; }
  try{ session.proc.kill(); }catch{}
  delete MCP_SESSIONS[id];
  MCP_TOOLS = MCP_TOOLS.filter(t=>t._mcpServer!==id);
  rebuildToolsList();
  console.log('  '+gr('✓')+' Disconnected: '+id+'\n');
}

// ── Graceful shutdown all MCP servers ────────────────────────────
function mcpShutdown(){
  Object.keys(MCP_SESSIONS).forEach(name=>{
    try{ MCP_SESSIONS[name].proc.kill(); }catch{}
    delete MCP_SESSIONS[name];
  });
}
// Register shutdown hook (SIGINT is handled interactively in main())
process.on('exit',    mcpShutdown);
process.on('SIGTERM', ()=>{ mcpShutdown(); process.exit(0); });


// ════════════════════════════════════════════
//   TOOL EXECUTORS
// ════════════════════════════════════════════
//   DEEP RESEARCH ENGINE — live progress, stoppable
// ════════════════════════════════════════════
async function runDeepResearch(topic, depth, saveToSkill, extraContext, spin){
  const numAngles = depth==='quick' ? 2 : depth==='deep' ? 5 : 3;
  const angles    = generateResearchAngles(topic, numAngles);
  const findings  = [];

  // Clear any previous stop signal
  IS_STOPPED = false;

  // Live header
  process.stdout.write('\n');
  console.log('  '+cy('┌─ 🔬 DEEP RESEARCH ─────────────────────────────────┐'));
  console.log('  '+cy('│')+' Topic: '+b(topic.substring(0,50)));
  console.log('  '+cy('│')+' Depth: '+dm(depth)+' · '+numAngles+' research angles · say "stop" to cancel');
  console.log('  '+cy('└────────────────────────────────────────────────────┘')+'\n');

  for(let i=0; i<angles.length; i++){
    // Check stop signal at start of each step
    if(IS_STOPPED){
      console.log('\n  '+yl('⚡')+' '+dm('Research stopped by user. Partial results will be synthesized.'));
      break;
    }

    const angle = angles[i];
    const step  = i+1;

    // Print live step indicator
    process.stdout.write('  '+cy(`[${step}/${angles.length}]`)+' '+dm(angle)+'... ');
    if(spin) spin.set(`Research ${step}/${angles.length}: ${angle.substring(0,30)}`);

    try{
      const result = await performWebSearch(topic+' '+angle, 5);
      if(IS_STOPPED){ process.stdout.write(yl('stopped')+'\n'); break; }
      if(result && result.length > 50){
        findings.push({ angle, data: result });
        process.stdout.write(gr('✓')+' '+dm(result.length+' chars')+'\n');
      } else {
        process.stdout.write(yl('⚠ minimal results')+'\n');
        findings.push({ angle, data: result||'No results' });
      }
    }catch(e){
      process.stdout.write(rd('✗ '+e.message.substring(0,40))+'\n');
      findings.push({ angle, data: 'Search failed: '+e.message });
    }

    // Anti-rate-limit delay (but check IS_STOPPED during it)
    if(i < angles.length-1){
      for(let t=0;t<12;t++){
        if(IS_STOPPED) break;
        await delay(100);
      }
    }
  }

  if(!findings.length){
    const msg = 'Research was stopped before any results were gathered.';
    console.log('  '+yl('⚠')+' '+msg+'\n');
    return msg;
  }

  // Synthesize
  console.log('\n  '+dm('Synthesizing '+findings.length+' research angles into knowledge...'));
  if(spin) spin.set('Synthesizing '+findings.length+' research angles...');

  const allFindings = findings.map((f,i)=>`ANGLE ${i+1} [${f.angle}]:\n${f.data}`).join('\n\n---\n\n');
  const synthesis   = await synthesizeResearch(topic, allFindings, extraContext);

  // Print synthesis preview
  console.log('\n  '+cy('┌─ SYNTHESIS ──────────────────────────────────────────┐'));
  const lines = synthesis.split('\n').slice(0,8);
  lines.forEach(l=>console.log('  '+cy('│')+' '+dm(l.substring(0,60))));
  if(synthesis.split('\n').length > 8) console.log('  '+cy('│')+' '+dm('... ('+synthesis.length+' chars total)'));
  console.log('  '+cy('└──────────────────────────────────────────────────────┘'));

  if(saveToSkill && !IS_STOPPED){
    const key = saveSkill(topic, synthesis, 'Deep research');
    console.log('\n  '+gr('✓')+' Saved to skill memory: '+dm(key));
    console.log('  '+dm('This research will be automatically used in future sessions.')+'\n');
  } else if(IS_STOPPED){
    console.log('\n  '+yl('ℹ')+' Research was stopped — partial results synthesized but NOT saved to skills.\n');
    IS_STOPPED = false; // reset for next task
  }

  return synthesis;
}

function generateResearchAngles(topic, count){
  // Generate diverse research angles for thorough coverage
  const t = topic.toLowerCase();
  const baseAngles = [
    'best practices and principles',
    'real examples and case studies',
    'key frameworks and mental models',
    'common mistakes and what to avoid',
    'expert advice and quotes',
  ];
  const specialAngles = {
    'marketing': ['psychology and persuasion techniques','viral growth strategies','content frameworks'],
    'steve jobs': ['leadership philosophy','product vision approach','presentation techniques'],
    'business': ['revenue model','scaling strategies','competitive advantage'],
    'coding': ['architecture patterns','performance optimization','debugging approaches'],
    'writing': ['structure and flow','hooks and openings','storytelling frameworks'],
  };
  for(const [keyword, angles] of Object.entries(specialAngles)){
    if(t.includes(keyword)) return [...angles,...baseAngles].slice(0,count);
  }
  return baseAngles.slice(0,count);
}

async function synthesizeResearch(topic, findings, extraContext){
  // Use smart model to synthesize raw findings into structured knowledge
  const prompt = `You are synthesizing deep research into structured, actionable knowledge.

TOPIC: ${topic}
${extraContext ? 'ADDITIONAL CONTEXT: '+extraContext : ''}

RAW RESEARCH FINDINGS:
${findings.substring(0, 8000)}

Create a comprehensive synthesis (400-800 words) that includes:
1. Core principles and key insights (the most important things to know)
2. Specific tactics, frameworks, or techniques
3. Real examples or proof points
4. Common pitfalls to avoid
5. How to APPLY this knowledge

Write in a way that's immediately usable. Be specific and concrete. No fluff.`;

  try{
    const resp = await callGroq(
      [{role:'user', content:prompt}],
      'You are an expert researcher and synthesizer. Distill complex information into actionable knowledge.',
      'llama-3.3-70b-versatile',
      'action'
    );
    return resp.choices?.[0]?.message?.content || findings.substring(0,2000);
  }catch(e){
    log('Research synthesis failed: '+e.message);
    return findings.substring(0,2000);
  }
}

// ════════════════════════════════════════════
// WEB SEARCH — multi-source fallback for rich results
// Source 1: DuckDuckGo HTML (stripped) — best for factual queries
// Source 2: DuckDuckGo API JSON — instant answers
// Both run in parallel, merged and deduplicated
// ════════════════════════════════════════════
async function performWebSearch(query, numResults=6){
  const q = encodeURIComponent(query);
  const results = [];

  // Source 1: DDG Instant Answer API (fast, factual)
  try{
    const ddgUrl = 'https://api.duckduckgo.com/?q='+q+'&format=json&no_redirect=1&no_html=1&skip_disambig=1';
    const data = await fetchJSON(ddgUrl);
    if(data.AbstractText && data.AbstractText.length > 20){
      results.push('📌 Summary: '+data.AbstractText+
        (data.AbstractURL?' ['+data.AbstractURL+']':''));
    }
    if(data.Answer && data.Answer.length > 2){
      results.push('⚡ Direct answer: '+data.Answer);
    }
    if(data.Definition && data.Definition.length > 10){
      results.push('📖 Definition: '+data.Definition);
    }
    if(data.RelatedTopics){
      const filtered = data.RelatedTopics
        .filter(t=>t.Text&&t.Text.length>30&&!t.Name)
        .slice(0,Math.ceil(numResults/2));
      filtered.forEach((t,i)=>{
        results.push(`${i+1}. ${t.Text}`+(t.FirstURL?'\n   → '+t.FirstURL:''));
      });
    }
    if(data.Results&&data.Results.length){
      data.Results.slice(0,3).forEach(r=>{
        results.push('• '+r.Text+(r.FirstURL?'\n  '+r.FirstURL:''));
      });
    }
  }catch(e){ log('DDG API search error: '+e.message); }

  // Source 2: Brave Search API (no key needed for basic queries via public endpoint)
  // Fallback to a SearXNG public instance if DDG returns minimal data
  if(results.length < 3){
    try{
      const searxUrl = 'https://search.inetol.net/search?q='+q+'&format=json&categories=general&language=en';
      const sData = await new Promise((res,rej)=>{
        const opts = require('url').parse(searxUrl);
        opts.headers = { 'User-Agent':'IMPEX/5.1 Research Agent', 'Accept':'application/json' };
        opts.timeout = 8000;
        const req = https.get(opts, r=>{
          let d=''; r.on('data',c=>d+=c);
          r.on('end',()=>{ try{res(JSON.parse(d))}catch{rej(new Error('parse'))} });
        });
        req.on('error',rej); req.on('timeout',()=>rej(new Error('timeout')));
      });
      if(sData.results && sData.results.length){
        sData.results.slice(0,numResults).forEach((r,i)=>{
          results.push(`${i+1}. ${r.title}\n   ${r.content||''}\n   → ${r.url||''}`);
        });
      }
    }catch(e){ log('SearXNG search error: '+e.message); }
  }

  if(!results.length) return 'No results found for: "'+query+'"\nTry a different search query.';
  return results.join('\n\n').substring(0,4000);
}

// ════════════════════════════════════════════
// AUTOMATION ENGINE — your own accounts + outreach
// Uses Playwright for browser automation against your real accounts
// LinkedIn, Gmail, Twitter/X, custom sites
// ════════════════════════════════════════════
async function runAutomation(platform, action, content, target, schedule, credKey, spin){
  const plt  = (platform||'').toLowerCase();
  const act  = (action||'').toLowerCase();
  const cfg  = loadCfg();

  // Check if Playwright is available
  let hasPlaywright = false;
  try{ require.resolve('playwright'); hasPlaywright = true; }catch{}

  // ── LinkedIn automation ──────────────────────────────────
  if(plt === 'linkedin'){
    if(!hasPlaywright) return autoNoPlaywright('LinkedIn');
    const creds = cfg.credentials?.[credKey||'linkedin']||cfg.linkedinCreds||{};
    if(!creds.email) return automationSetupNeeded('LinkedIn', 'linkedin', ['email','password']);

    if(act==='post'||act==='publish'){
      if(spin) spin.set('Automating LinkedIn post...');
      return await automateLinkedIn('post', content||'', creds);
    }
    if(act==='connect'||act==='message'){
      if(spin) spin.set('LinkedIn outreach to: '+target);
      return await automateLinkedIn('message', content||'', creds, target||'');
    }
  }

  // ── Gmail / Email outreach ───────────────────────────────
  if(plt === 'gmail' || plt === 'email'){
    if(!cfg.gmailUser) return 'Email not configured. Say "set up email" first, sir.';
    if(act==='send'){
      return await runTool('send_email', {to:target,subject:content?.split('\n')[0]||'IMPEX Message',body:content||''}, spin);
    }
    if(act==='outreach'||act==='campaign'){
      if(spin) spin.set('Email outreach campaign...');
      // Generate personalized outreach content via AI then send
      const aiPrompt = `Write a professional, personalized outreach email to ${target} about: ${content}. Under 150 words. No fluff.`;
      const resp = await callGroq([{role:'user',content:aiPrompt}],'You write concise professional emails.','llama-3.3-70b-versatile','action');
      const emailBody = resp.choices?.[0]?.message?.content||content||'';
      return await runTool('send_email',{to:target,subject:'A quick note from Michael',body:emailBody},spin);
    }
  }

  // ── Twitter/X automation ─────────────────────────────────
  if(plt === 'twitter' || plt === 'x'){
    if(!hasPlaywright) return autoNoPlaywright('Twitter/X');
    const creds = cfg.credentials?.[credKey||'twitter']||cfg.twitterCreds||{};
    if(!creds.username) return automationSetupNeeded('Twitter/X','twitter',['username','password']);
    if(act==='post'||act==='tweet'){
      if(spin) spin.set('Posting to Twitter/X...');
      return await automateTwitter('tweet', content||'', creds);
    }
  }

  // ── Schedule content ─────────────────────────────────────
  if(act==='schedule'){
    const schedTime = schedule || 'tomorrow at 9am';
    return await runTool('schedule_cron', {
      name: `Auto-post to ${platform}: ${(content||'').substring(0,30)}`,
      task: `automate platform=${platform} action=post content="${(content||'').replace(/"/g,"'")}"`,
      schedule: schedTime
    }, spin);
  }

  return `Automation for ${platform}/${action} not yet configured.\nSupported: linkedin/post, linkedin/message, gmail/send, gmail/outreach, twitter/tweet, any/schedule`;
}

function autoNoPlaywright(platform){
  return `${platform} automation requires Playwright. Install it:\n  npm install playwright\n  npx playwright install chromium\nThen retry.`;
}

function automationSetupNeeded(platform, key, fields){
  return `${platform} credentials not set. Configure with:\n  say "set automation ${key} ${fields.join(' ')} <values>"\nExample: "set automation linkedin email=user@example.com password=yourpass"\nCredentials stored encrypted in config.`;
}

async function automateLinkedIn(action, content, creds, target){
  const { chromium } = require('playwright');
  let browser, page;
  try{
    browser = await chromium.launch({headless:false}); // visible so you can see it
    page    = await browser.newPage();

    // Login
    await page.goto('https://www.linkedin.com/login', {timeout:30000});
    await page.fill('#username', creds.email);
    await page.fill('#password', creds.password);
    await page.click('[type=submit]');
    await page.waitForNavigation({timeout:15000});

    if(action==='post'){
      // Create a post
      await page.goto('https://www.linkedin.com/feed/');
      await page.click('[data-control-name="share.sharebox_text"]').catch(()=>
        page.click('button:has-text("Start a post")'));
      await page.waitForTimeout(1500);
      await page.keyboard.type(content, {delay:30});
      await page.waitForTimeout(1000);
      // NOTE: We click "Next" / "Post" but pause for confirmation
      return JSON.stringify({success:true, action:'drafted', message:'LinkedIn post drafted. Opened in browser — review and post manually.', content_preview:content.substring(0,100)});
    }

    if(action==='message' && target){
      await page.goto('https://www.linkedin.com/messaging/');
      await page.click('[data-control-name="overlay.new_conversation_see_more"]').catch(()=>{});
      await page.fill('[placeholder="Search messages"]', target).catch(()=>{});
      return JSON.stringify({success:true, action:'message_opened', note:'LinkedIn messaging opened for: '+target});
    }

    return JSON.stringify({success:false, error:'Unknown action'});
  }catch(e){
    return JSON.stringify({success:false, error:e.message});
  }finally{
    if(browser) await browser.close().catch(()=>{});
  }
}

async function automateTwitter(action, content, creds){
  const { chromium } = require('playwright');
  let browser;
  try{
    browser = await chromium.launch({headless:false});
    const page = await browser.newPage();
    await page.goto('https://x.com/login');
    await page.fill('[name=text]', creds.username);
    await page.click('[data-testid="LoginForm_Login_Button"]').catch(()=>page.keyboard.press('Enter'));
    await page.waitForTimeout(2000);
    return JSON.stringify({success:true, action:'browser_opened', note:'X/Twitter login started. Complete 2FA in browser if needed.'});
  }catch(e){
    return JSON.stringify({success:false, error:e.message});
  }finally{
    if(browser) await browser.close().catch(()=>{});
  }
}

// ── Store platform credentials ───────────────────────────
function saveCredentials(platform, credObject){
  const cfg = loadCfg();
  if(!cfg.credentials) cfg.credentials = {};
  cfg.credentials[platform] = credObject;
  saveCfg(cfg);
}

// ════════════════════════════════════════════
// SAFEGUARD — Irreversibility classifier
// Returns { irreversible:bool, reason:string, risk:'high'|'medium'|'low' }
function classifyAction(toolName, inp){
  const a = (inp.action||'').toLowerCase();
  const cmd = (inp.command||inp.step||'').toLowerCase();
  const path_str = (inp.path||'').toLowerCase();

  // HIGH RISK — cannot be undone
  const highRisk = [
    // Email / messaging
    { match: ()=> toolName==='send_email'||toolName==='email',
      reason: `Send email to: ${inp.to||'?'} — Subject: ${inp.subject||'?'}` },
    // File deletion
    { match: ()=> toolName==='shell'&&/del |rm |rmdir|erase|rd \/s/.test(cmd),
      reason: `Delete files: ${cmd.substring(0,60)}` },
    { match: ()=> toolName==='run_command'&&/del |rm |rmdir|erase|rd \/s/.test(cmd),
      reason: `Delete files: ${cmd.substring(0,60)}` },
    // Social media / content publishing
    { match: ()=> toolName==='browse'&&/post|tweet|publish|submit|send|share/.test(a),
      reason: `Publish content: ${inp.content?.substring(0,80)||inp.step?.substring(0,80)||'?'}` },
    // Payments / financial
    { match: ()=> /stripe|paypal|pay|charge|transfer|send money/.test(cmd+a),
      reason: 'Financial transaction detected' },
    // Account creation or auth
    { match: ()=> /create account|sign up|register|new account/.test(cmd+a),
      reason: `Account action: ${cmd.substring(0,60)||a.substring(0,60)}` },
    // Format / overwrite disk
    { match: ()=> /format|wipe|fdisk|diskpart/.test(cmd),
      reason: `Disk operation: ${cmd.substring(0,60)}` },
  ];

  // MEDIUM RISK — hard to undo
  const medRisk = [
    { match: ()=> toolName==='write_file'&&fs.existsSync(inp.path||''),
      reason: `Overwrite existing file: ${inp.path||'?'}` },
    { match: ()=> toolName==='schedule'||toolName==='schedule_cron',
      reason: `Schedule recurring task: ${inp.name} — ${inp.schedule}` },
    { match: ()=> toolName==='shell'&&/reg add|reg delete|taskkill|net user|icacls/.test(cmd),
      reason: `System configuration change: ${cmd.substring(0,60)}` },
    { match: ()=> toolName==='self_edit'||toolName==='edit_self',
      reason: `Modify IMPEX source code: "${inp.find?.substring(0,40)||'?'}"` },
  ];

  for(const r of highRisk){
    try{ if(r.match()) return { irreversible:true, risk:'high', reason:r.reason }; }catch{}
  }
  for(const r of medRisk){
    try{ if(r.match()) return { irreversible:true, risk:'medium', reason:r.reason }; }catch{}
  }
  return { irreversible:false, risk:'low', reason:'' };
}

// Interactive confirmation for irreversible actions
// Returns true if confirmed, false if cancelled
async function confirmIrreversible(action, risk, reason, rl){
  const riskColor = risk==='high' ? rd : yl;
  const riskLabel = risk==='high' ? '⛔ HIGH RISK' : '⚠ MEDIUM RISK';
  process.stdout.write('\n');
  console.log('  '+riskColor('╔══════════════════════════════════════════════════╗'));
  console.log('  '+riskColor('║  '+riskLabel+' — IRREVERSIBLE ACTION'));
  console.log('  '+riskColor('║'));
  console.log('  '+riskColor('║  Action:  ')+b(action));
  console.log('  '+riskColor('║  Details: ')+dm(reason.substring(0,55)));
  console.log('  '+riskColor('║'));
  console.log('  '+riskColor('║  This cannot be undone.'));
  console.log('  '+riskColor('╚══════════════════════════════════════════════════╝'));
  process.stdout.write('  '+yl('  Proceed? (yes/no): '));

  return new Promise(resolve=>{
    const onLine = (line)=>{
      const ans = line.trim().toLowerCase();
      if(ans==='yes'||ans==='y'){
        console.log('  '+gr('✓')+' Confirmed — proceeding, sir.\n');
        resolve(true);
      } else {
        console.log('  '+rd('✗')+' Cancelled by you, sir.\n');
        resolve(false);
      }
    };
    // One-shot listener
    if(rl) rl.once('line', onLine);
    else resolve(true); // no readline available — auto-confirm (programmatic use)
  });
}

// ════════════════════════════════════════════
async function runTool(name, inp, spin){
  // ── MCP dispatch — any tool prefixed mcp__ routes to MCP server ──
  if(name.startsWith('mcp__')){
    if(spin) spin.set('MCP: '+name.replace('mcp__','').replace('__',' → ')+'...');
    return await mcpCall(name, inp);
  }

  // ── Super-tool dispatcher — map compressed names to handlers ──
  // build_site → build_website or build_multipage_website
  if(name==='build_site'){
    if(inp.multipage||inp.pages||inp.folder_name) name='build_multipage_website';
    else name='build_website';
  }
  // run_code → write_and_run_code
  if(name==='run_code')          name='write_and_run_code';
  // shell → run_command
  if(name==='shell')             name='run_command';
  // browse → browser_step
  if(name==='browse')            name='browser_step';
  // generate → generate_image / generate_video
  if(name==='generate'){
    if((inp.type||'').toLowerCase().includes('video')) name='generate_video';
    else if((inp.type||'').toLowerCase().includes('qr')) name='generate_qr';
    else name='generate_image';
  }
  // search_web → web_search
  if(name==='search_web')        name='web_search';
  // files → read_file / write_file / list_dir / sys_info
  if(name==='files'){
    const a=(inp.action||'').toLowerCase();
    if(a==='read'||a==='open')   name='read_file';
    else if(a==='write')         name='write_file';
    else if(a==='list'||a==='ls')name='list_dir';
    else if(a==='info'||a==='sys')name='sys_info';
    else                         name='read_file';
  }
  // memory → remember_fact / recall_memory / add_contact / get_contacts / add_task / get_tasks / complete_task / daily_brief / business_status
  if(name==='memory'){
    const a=(inp.action||'').toLowerCase();
    if(a==='remember'||a==='save') name='remember_fact';
    else if(a==='recall'||a==='search') name='recall_memory';
    else if(a==='add_contact'||a==='contact') name='add_contact';
    else if(a==='get_contacts'||a==='contacts') name='get_contacts';
    else if(a==='add_task'||a==='task') name='add_task';
    else if(a==='get_tasks'||a==='tasks') name='get_tasks';
    else if(a==='complete_task'||a==='done') name='complete_task';
    else if(a==='brief') name='daily_brief';
    else if(a==='status') name='business_status';
    else if(a==='insight'||a==='analyze') name='business_insight';
    else name='recall_memory';
  }
  // system → system_action / process_manager
  if(name==='system'){
    const a=(inp.action||'').toLowerCase();
    if(a==='top'||a==='kill'||a==='find'||a==='list_network') name='process_manager';
    else name='system_action';
  }
  // util → calculator / regex_test / stock_price / get_news / generate_qr / ip_lookup / generate_password / clipboard_history / translate_text
  if(name==='util'){
    const a=(inp.action||'').toLowerCase();
    if(a==='calc'||a==='math'||a==='calculate') name='calculator';
    else if(a==='regex'||a==='test') name='regex_test';
    else if(a==='stock'||a==='price') name='stock_price';
    else if(a==='news') name='get_news';
    else if(a==='qr') name='generate_qr';
    else if(a==='ip') name='ip_lookup';
    else if(a==='password'||a==='pwd') name='generate_password';
    else if(a==='clipboard') name='clipboard_history';
    else if(a==='translate') name='translate_text';
    else if(a==='weather') name='get_weather';
    else name='calculator';
  }
  // business → business_status / daily_brief / business_insight
  if(name==='business'){
    const a=(inp.action||'').toLowerCase();
    if(a==='brief') name='daily_brief';
    else if(a==='insight'||a==='analyze') name='business_insight';
    else name='business_status';
  }
  // plan → long_task
  if(name==='plan'){ name='long_task'; if(!inp.plan&&inp.steps) inp.plan=inp.steps; }
  // deep_research → runs multi-step research pipeline
  if(name==='deep_research'){
    return await runDeepResearch(inp.topic, inp.depth||'thorough', inp.save_skill!==false, inp.context||'', spin);
  }
  // knowledge → skill memory operations
  if(name==='knowledge'){
    const a=(inp.action||'').toLowerCase();
    if(a==='save'||a==='store'||a==='learn')     { const k=saveSkill(inp.topic||'research',inp.content||'',inp.query); return 'Skill saved: '+inp.topic+' (key: '+k+')'; }
    if(a==='recall'||a==='get'||a==='load')       { const s=getSkill(inp.topic||inp.query); return s?s.content:'No skill found for: '+(inp.topic||inp.query); }
    if(a==='search'||a==='find')                  { const ss=searchSkills(inp.query||inp.topic||''); return ss.length?ss.map(s=>'['+s.topic+']\n'+s.content.substring(0,500)).join('\n\n'):'No matching skills found.'; }
    if(a==='list')                                { const sk=listSkills(); return sk.length?sk.map(s=>'· '+s.topic+' (used '+s.used+'x, saved '+s.saved.substring(0,10)+')').join('\n'):'No skills stored yet.'; }
    if(a==='delete'||a==='remove')                { const m=loadMemory();if(m.skills){const k=(inp.topic||'').toLowerCase().replace(/[^a-z0-9]+/g,'-');delete m.skills[k];saveMemory(m);}return 'Deleted skill: '+inp.topic; }
    return 'knowledge actions: save|recall|search|list|delete';
  }
  // automate → platform automation
  if(name==='automate'){
    return await runAutomation(inp.platform, inp.action, inp.content, inp.target, inp.schedule, inp.credentials_key, spin);
  }
  // self_edit → edit_self
  if(name==='self_edit')         name='edit_self';
  // email passthrough
  if(name==='email')             name='send_email';
  // schedule passthrough
  if(name==='schedule')          name='schedule_cron';

  switch(name){
    case 'build_website':{
      if(!inp.html||inp.html.length<2000){
        return 'ERROR: HTML too short ('+( inp.html?.length||0)+' chars). '
          + 'Write the COMPLETE website — all sections, full CSS, full JS. '
          + 'Minimum 2000 chars. Never truncate. Try again with the full file.';
      }
      const fn=(inp.filename||`build_${Date.now()}.html`).replace(/[^a-zA-Z0-9_\-\.]/g,'_');
      const fp=path.join(BUILD_DIR,fn);
      fs.writeFileSync(fp,inp.html,'utf8');
      const url='file:///'+fp.replace(/\\/g,'/');
      try{execSync(`start "" "${url}"`,{shell:'cmd.exe',stdio:'pipe'});}catch{}
      taskCtx.lastFile=fp; taskCtx.lastAction='built_website';
      return JSON.stringify({success:true,path:fp,url,description:inp.description,size:inp.html.length});
    }

    case 'build_multipage_website':{
      const folder=(inp.folder_name||`site_${Date.now()}`).replace(/[^a-zA-Z0-9_\-\.]/g,'_');
      const siteDir=path.join(BUILD_DIR,folder);
      fs.mkdirSync(siteDir,{recursive:true});
      const written=[];
      let entryFile=null;
      if(Array.isArray(inp.pages)){
        for(const p of inp.pages){
          if(!p||!p.html)continue;
          const fn=(p.filename||`page_${written.length+1}.html`).replace(/[^a-zA-Z0-9_\-\.]/g,'_');
          const fp=path.join(siteDir,fn);
          fs.writeFileSync(fp,p.html,'utf8');
          written.push(fn);
          if(!entryFile||fn.toLowerCase()==='index.html')entryFile=fp;
        }
      }else if(inp.pages&&typeof inp.pages==='object'){
        for(const [k,v] of Object.entries(inp.pages)){
          if(typeof v!=='string')continue;
          const fn=(k.endsWith('.html')?k:k+'.html').replace(/[^a-zA-Z0-9_\-\.]/g,'_');
          const fp=path.join(siteDir,fn);
          fs.writeFileSync(fp,v,'utf8');
          written.push(fn);
          if(!entryFile||fn.toLowerCase()==='index.html')entryFile=fp;
        }
      }else if(inp.html){
        const fn=(inp.filename||'index.html').replace(/[^a-zA-Z0-9_\-\.]/g,'_');
        entryFile=path.join(siteDir,fn);
        fs.writeFileSync(entryFile,inp.html,'utf8');
        written.push(fn);
      }
      if(!written.length||!entryFile)return 'ERROR: Provide pages (array or object) or html to build multipage site.';
      const url='file:///'+entryFile.replace(/\\/g,'/');
      try{execSync(`start "" "${url}"`,{shell:'cmd.exe',stdio:'pipe'});}catch{}
      taskCtx.lastFile=entryFile; taskCtx.lastAction='built_website';
      return JSON.stringify({success:true,path:siteDir,url,pages:written.length,files:written.join(', '),description:inp.description||'Multipage site'});
    }

    case 'write_and_run_code':{
      if(!inp.code||inp.code.length<20)return 'ERROR: Code too short.';
      const fn=(inp.filename||`script_${Date.now()}.py`).replace(/[^a-zA-Z0-9_\-\.]/g,'_');
      const fp=path.join(BUILD_DIR,fn);
      fs.writeFileSync(fp,inp.code,'utf8');
      const runners={python:'python',node:'node',powershell:'powershell -File',cmd:'cmd /c'};
      const runner=runners[inp.runtime]||'python';
      taskCtx.lastFile=fp;
      try{
        const out=execSync(`${runner} "${fp}"`,{encoding:'utf8',timeout:120000,shell:'cmd.exe',maxBuffer:10*1024*1024});
        return `Saved: ${fp}\n\nOutput:\n${out||'(no output)'}`;
      }catch(e){return `Saved: ${fp}\n\nError (exit ${e.status}):\n${e.stdout||''}\n${e.stderr||''}`;}
    }

    case 'run_command':{
      const cwd=inp.cwd?path.resolve(inp.cwd):process.cwd();
      try{return execSync(inp.command,{cwd,encoding:'utf8',maxBuffer:5*1024*1024,timeout:60000,shell:'cmd.exe'})||'(done)';}
      catch(e){return `Exit ${e.status||1}:\n${(e.stdout||'')+(e.stderr||'')||e.message}`;}
    }

    case 'browser_step':{
      const {step,url,content,site_name,instruction,playwright_code}=inp;

      if(step==='open_url'&&url){
        execSync(`start "" "${url}"`,{shell:'cmd.exe',stdio:'pipe'});
        taskCtx.lastUrl=url;
        taskCtx.lastSite=site_name||new URL(url).hostname;
        taskCtx.lastAction='opened_url';
        taskCtx.browserOpen=true;
        return `Opened ${taskCtx.lastSite} in browser.`;
      }

      if(step==='type_content'&&content){
        // Store the content — user will type/paste manually OR we use clipboard automation
        taskCtx.lastContent=content;
        taskCtx.lastAction='wrote_content';
        // Copy to clipboard automatically
        const esc=content.replace(/"/g,"'").replace(/\n/g,' ');
        try{
          execSync(`powershell -NoProfile -NonInteractive -WindowStyle Hidden -Command "Set-Clipboard -Value '${esc}'"`,
            {shell:'cmd.exe',timeout:5000,stdio:'pipe'});
          return `Content ready:\n\n${content}\n\n✓ Copied to clipboard. Paste it (Ctrl+V) in the browser window.`;
        }catch{return `Content prepared:\n\n${content}\n\nManually copy and paste this into the browser.`;}
      }

      if(step==='take_screenshot'){
        const fp=path.join(TMP_DIR,`screenshot_${Date.now()}.png`);
        try{execSync(`powershell -NoProfile -NonInteractive -WindowStyle Hidden -Command "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Screen]::PrimaryScreen | ForEach-Object { $b=[System.Drawing.Bitmap]::new($_.Bounds.Width,$_.Bounds.Height); $g=[System.Drawing.Graphics]::FromImage($b); $g.CopyFromScreen($_.Bounds.Location,[System.Drawing.Point]::Empty,$_.Bounds.Size); $b.Save('${fp.replace(/\\/g,'/')}'); $g.Dispose(); $b.Dispose() }"`,
          {shell:'cmd.exe',timeout:10000,stdio:'pipe'});
          return `Screenshot saved: ${fp}`;}
        catch(e){return `Screenshot failed: ${e.message}`;}
      }

      if(step==='use_playwright'&&playwright_code){
        const scriptFile=path.join(TMP_DIR,'pw_script.js');
        fs.writeFileSync(scriptFile,playwright_code,'utf8');
        // Check playwright
        let hasPW=false;
        try{execSync('npx playwright --version',{stdio:'pipe',shell:'cmd.exe'});hasPW=true;}catch{}
        if(!hasPW){
          return 'Playwright not installed. Say "install playwright" first.';
        }
        exec(`node "${scriptFile}"`,{shell:'cmd.exe'}); // async
        taskCtx.lastAction='playwright_running';
        return `Playwright automation started. Browser window will open and perform: ${instruction||'the requested action'}`;
      }

      return `Browser step "${step}" noted.`;
    }

    case 'generate_image':{
      const model = loadCfg().imageModel || 'flux';
      if(spin)spin.set('Generating image (Pollinations/'+model+')...');
      console.log('  '+dm('⏱  Note: Pollinations anonymous tier has a 15s rate limit. Waiting...')+'  ');
      try{
        const fn=(inp.filename||('image_'+Date.now())).replace(/\.[^.]+$/,'')+'.jpg';
        if(spin)spin.set('Downloading image...');
        const fp=await generateImage(inp.prompt,fn);
        const stat=fs.statSync(fp);
        openFile(fp);
        const url='file:///'+fp.replace(/\\/g,'/');
        console.log('  '+gr('✓')+' Image saved: '+dm(fp)+' ('+Math.round(stat.size/1024)+'KB)');
        return JSON.stringify({success:true,path:fp,url,size:stat.size,prompt:inp.prompt,
          tip:'Image opened in default viewer. Tip: get a free Pollinations token at auth.pollinations.ai for 5s rate limit instead of 15s'});
      }catch(e){
        log('generate_image failed: '+e.message);
        return 'Image generation failed: '+e.message+
               '\n\nTips:\n• Pollinations rate limit: 1 image/15s. Wait and retry.'+
               '\n• Get a free token at auth.pollinations.ai (speeds up to 1/5s)'+
               '\n• Say "set image model turbo" for faster generation'+
               '\n• Say "set pollinations token <token>" to use your token';
      }
    }

    case 'generate_video':{
      const svc = inp.api_service || 'pollinations';
      const cfg2 = loadCfg();

      if(svc==='replicate' && !cfg2.replicateKey){
        return 'No Replicate API key. Say "setup video api replicate" and I will guide you through getting free credits, sir.';
      }
      if(svc==='huggingface' && !cfg2.hfKey){
        return 'No HuggingFace API key. Say "setup video api huggingface" and I will walk you through it, sir.';
      }

      if(svc==='replicate'){
        if(spin)spin.set('Generating video via Replicate...');
        try{ return await generateVideoReplicate(inp.prompt, inp.filename, cfg2.replicateKey, spin); }
        catch(e){ return `Replicate video failed: ${e.message}`; }
      }
      if(svc==='huggingface'){
        if(spin)spin.set('Generating video via HuggingFace...');
        try{ return await generateVideoHF(inp.prompt, inp.filename, cfg2.hfKey, spin); }
        catch(e){ return `HuggingFace video failed: ${e.message}`; }
      }

      // Default: Pollinations frames
      if(spin)spin.set('Generating video frames via Pollinations (free)...');
      try{
        const result=await generateVideo(inp.prompt,inp.frames||6,inp.filename,spin);
        openFile(result.path);
        return JSON.stringify({success:true,...result});
      }catch(e){return `Video generation failed: ${e.message}`;}
    }

    case 'setup_video_api':{
      const {service, api_key} = inp;
      if(api_key){
        // Save the key
        const cfg2=loadCfg();
        if(service==='replicate') cfg2.replicateKey=api_key;
        if(service==='huggingface') cfg2.hfKey=api_key;
        saveCfg(cfg2);
        return `${service} API key saved, sir. You can now generate real AI videos. Say "generate a video of [description] using ${service}".`;
      }
      // Guide mode
      if(service==='replicate'){
        return `REPLICATE API SETUP GUIDE (Free $5 credits — no card needed):

Step 1: Go to https://replicate.com/signin
Step 2: Sign up with GitHub or email — completely free
Step 3: You get $5 free credits on signup (enough for ~50-100 videos)
Step 4: Go to https://replicate.com/account/api-tokens
Step 5: Click "Create token" — name it "IMPEX"
Step 6: Copy the token (starts with r8_)
Step 7: Come back and say: "setup video api replicate r8_YOURTOKEN"

Models available: stable-video-diffusion, animate-diff, cogvideo (text-to-video)
Best for: smooth realistic video generation from text prompts.`;
      }
      if(service==='huggingface'){
        return `HUGGINGFACE API SETUP GUIDE (Free tier — no card needed):

Step 1: Go to https://huggingface.co/join
Step 2: Create a free account (email + password)
Step 3: Go to https://huggingface.co/settings/tokens
Step 4: Click "New token" — name it "IMPEX", role: "Read"
Step 5: Copy the token (starts with hf_)
Step 6: Come back and say: "setup video api huggingface hf_YOURTOKEN"

Models available: text-to-video, animatediff, zeroscope
Free tier: 30,000 free inference calls/month.`;
      }
      return 'Available services: replicate (free credits), huggingface (free tier). Say "setup video api replicate" for instructions.';
    }

    case 'get_weather':{
      if(spin) spin.set('Fetching weather...');
      try{
        // Step 1: geocode city name -> lat/lng using Open-Meteo geocoding (free)
        const geoUrl=`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(inp.city)}&count=1&language=en&format=json`;
        const geoData = await fetchJSON(geoUrl);
        if(!geoData.results?.length) return `Could not find city: ${inp.city}`;
        const {latitude,longitude,name,country} = geoData.results[0];
        const unit = inp.units==='celsius'?'celsius':'fahrenheit';
        // Step 2: get weather
        const wUrl=`https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code,apparent_temperature&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code&temperature_unit=${unit}&wind_speed_unit=mph&timezone=auto&forecast_days=3`;
        const wData = await fetchJSON(wUrl);
        const c = wData.current;
        const d = wData.daily;
        const wCodes = {0:'Clear sky',1:'Mainly clear',2:'Partly cloudy',3:'Overcast',45:'Foggy',48:'Icy fog',51:'Light drizzle',61:'Light rain',63:'Moderate rain',65:'Heavy rain',71:'Light snow',73:'Moderate snow',75:'Heavy snow',80:'Rain showers',95:'Thunderstorm'};
        const condition = wCodes[c.weather_code] || 'Unknown';
        const sym = unit==='celsius'?'°C':'°F';
        let result = `Weather in ${name}, ${country}:
`;
        result += `Now: ${Math.round(c.temperature_2m)}${sym}, feels like ${Math.round(c.apparent_temperature)}${sym} — ${condition}
`;
        result += `Humidity: ${c.relative_humidity_2m}% | Wind: ${Math.round(c.wind_speed_10m)} mph

`;
        result += `3-Day Forecast:
`;
        for(let i=0;i<3;i++){
          const day = i===0?'Today':i===1?'Tomorrow':d.time[i];
          result += `${day}: ${Math.round(d.temperature_2m_min[i])}–${Math.round(d.temperature_2m_max[i])}${sym}, ${wCodes[d.weather_code[i]]||''}, ${d.precipitation_probability_max[i]}% rain
`;
        }
        return result;
      }catch(e){return `Weather error: ${e.message}`;}
    }

    case 'send_email':{
      if(inp.setup_mode){
        return `GMAIL EMAIL SETUP GUIDE:

Step 1: Go to your Google Account: https://myaccount.google.com/security
Step 2: Enable 2-Step Verification (required for app passwords)
Step 3: Go to https://myaccount.google.com/apppasswords
Step 4: Select app: "Mail", device: "Windows Computer"
Step 5: Copy the 16-character app password (no spaces)
Step 6: Tell me: "my gmail is user@example.com and app password is xxxx xxxx xxxx xxxx"
Step 7: I will save it and can send emails for you from then on.`;
      }
      const cfg2=loadCfg();
      if(!cfg2.gmailUser||!cfg2.gmailPass){
        return 'Gmail not configured yet, sir. Say "set up email" and I will walk you through it in 2 minutes.';
      }
      // Write email script to file using single-quoted PS strings to avoid $, ", and backtick expansion
      const emailScript=path.join(TMP_DIR,'send_email.ps1');
      const psSingle=s=>String(s||'').replace(/'/g,"''");
      const psLines=[
        "$u='"+psSingle(cfg2.gmailUser)+"'",
        "$p=ConvertTo-SecureString '"+psSingle(cfg2.gmailPass)+"' -AsPlainText -Force",
        '$c=New-Object System.Management.Automation.PSCredential($u,$p)',
        "Send-MailMessage -SmtpServer smtp.gmail.com -Port 587 -UseSsl -Credential $c -From $u -To '"+psSingle(inp.to)+"' -Subject '"+psSingle(inp.subject)+"' -Body '"+psSingle(inp.body)+"'",
      ].join('\n');
      fs.writeFileSync(emailScript,psLines,'utf8');
      try{
        execSync('powershell -NoProfile -NonInteractive -WindowStyle Hidden -File "'+emailScript+'"',
          {shell:'cmd.exe',timeout:30000,stdio:'pipe'});
        return 'Email sent to '+inp.to+', sir.';
      }catch(e){return 'Email failed: '+e.message.substring(0,300);}
    }

    case 'translate_text':{
      if(spin) spin.set('Translating...');
      try{
        const langMap = {'spanish':'es','french':'fr','arabic':'ar','chinese':'zh','hebrew':'he','german':'de','italian':'it','portuguese':'pt','japanese':'ja','korean':'ko','russian':'ru','hindi':'hi'};
        const tgt = langMap[inp.target_language.toLowerCase()] || inp.target_language.substring(0,2).toLowerCase();
        const enc = encodeURIComponent(inp.text.substring(0,500));
        const url = `https://api.mymemory.translated.net/get?q=${enc}&langpair=en|${tgt}`;
        const data = await fetchJSON(url);
        if(data.responseStatus===200) return `Translation (${inp.target_language}):

${data.responseData.translatedText}`;
        return `Translation failed: ${data.responseDetails||'unknown error'}`;
      }catch(e){return `Translation error: ${e.message}`;}
    }

    case 'web_search':{
      if(spin) spin.set('Searching: '+inp.query.substring(0,40)+'...');
      const results = await performWebSearch(inp.query, inp.num_results||6);
      return results;
    }

    case 'system_action':{
      const {action,value,path:aPath}=inp;
      switch(action){
        case 'volume':{
          const vol=parseInt(value)||50;
          const ps=`$wsh=New-Object -ComObject WScript.Shell;1..50|%{$wsh.SendKeys([char]174)};1..${Math.round(vol/2)}|%{$wsh.SendKeys([char]175)}`;
          try{execSync(`powershell -NoProfile -NonInteractive -WindowStyle Hidden -Command "${ps}"`,{shell:'cmd.exe',timeout:5000,stdio:'pipe'});return `Volume set to ~${vol}%`;}
          catch(e){return `Volume error: ${e.message}`;}
        }
        case 'screenshot':{
          const fp=aPath||path.join(BUILD_DIR,`screenshot_${Date.now()}.png`);
          try{
            execSync(`powershell -NoProfile -NonInteractive -WindowStyle Hidden -Command "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $s=[System.Windows.Forms.Screen]::PrimaryScreen; $b=New-Object System.Drawing.Bitmap($s.Bounds.Width,$s.Bounds.Height); $g=[System.Drawing.Graphics]::FromImage($b); $g.CopyFromScreen($s.Bounds.Location,[System.Drawing.Point]::Empty,$s.Bounds.Size); $b.Save('${fp.replace(/\\/g,'/')}'); $g.Dispose(); $b.Dispose()"`,
              {shell:'cmd.exe',timeout:10000,stdio:'pipe'});
            try{execSync(`start "" "${fp}"`,{shell:'cmd.exe',stdio:'pipe'});}catch{}
            return `Screenshot saved: ${fp}`;
          }catch(e){return `Screenshot failed: ${e.message}`;}
        }
        case 'clipboard_read':{
          try{return execSync(`powershell -NoProfile -NonInteractive -WindowStyle Hidden -Command "Get-Clipboard"`,{encoding:'utf8',shell:'cmd.exe',timeout:5000});}
          catch(e){return `Clipboard error: ${e.message}`;}
        }
        case 'clipboard_write':{
          try{
            const esc=(value||'').replace(/'/g,"`'");
            execSync(`powershell -NoProfile -NonInteractive -WindowStyle Hidden -Command "Set-Clipboard '${esc}'"`,{shell:'cmd.exe',timeout:5000,stdio:'pipe'});
            return `Copied to clipboard: ${value?.substring(0,50)}...`;
          }catch(e){return `Clipboard error: ${e.message}`;}
        }
        case 'notify':{
          const msg=(value||'IMPEX notification').replace(/"/g,"'");
          try{
            execSync(`powershell -NoProfile -NonInteractive -WindowStyle Hidden -Command "Add-Type -AssemblyName System.Windows.Forms; $n=New-Object System.Windows.Forms.NotifyIcon; $n.Icon=[System.Drawing.SystemIcons]::Information; $n.Visible=$true; $n.ShowBalloonTip(3000,'IMPEX','${msg}',[System.Windows.Forms.ToolTipIcon]::None); Start-Sleep -s 4; $n.Dispose()"`,
              {shell:'cmd.exe',timeout:8000,stdio:'pipe'});
            return `Notification sent: ${msg}`;
          }catch(e){return `Notification error: ${e.message}`;}
        }
        case 'wifi_info':{
          try{return execSync(`netsh wlan show interfaces`,{encoding:'utf8',shell:'cmd.exe',timeout:5000});}
          catch{return execSync(`ipconfig | findstr "IPv4 Subnet Default"`,{encoding:'utf8',shell:'cmd.exe',timeout:5000});}
        }
        case 'kill_process':{
          if(!value)return 'Provide process name.';
          try{execSync(`taskkill /IM "${value}" /F`,{shell:'cmd.exe',timeout:5000,stdio:'pipe'});return `Killed: ${value}`;}
          catch(e){return `Could not kill ${value}: ${e.message}`;}
        }
        case 'file_search':{
          if(!value)return 'Provide search term.';
          try{return execSync(`dir /s /b *${value}*`,{encoding:'utf8',cwd:HOME,shell:'cmd.exe',timeout:15000}).split('\n').slice(0,20).join('\n');}
          catch(e){return `Search error: ${e.message}`;}
        }
        case 'zip':{
          if(!aPath)return 'Provide path to zip.';
          const out=aPath+'.zip';
          try{execSync(`powershell -NoProfile -NonInteractive -Command "Compress-Archive -Path '${aPath}' -DestinationPath '${out}' -Force"`,{shell:'cmd.exe',timeout:30000,stdio:'pipe'});return `Zipped: ${out}`;}
          catch(e){return `Zip error: ${e.message}`;}
        }
        case 'unzip':{
          if(!aPath)return 'Provide path to unzip.';
          const dest=aPath.replace('.zip','_extracted');
          try{execSync(`powershell -NoProfile -NonInteractive -Command "Expand-Archive -Path '${aPath}' -DestinationPath '${dest}' -Force"`,{shell:'cmd.exe',timeout:30000,stdio:'pipe'});return `Extracted to: ${dest}`;}
          catch(e){return `Unzip error: ${e.message}`;}
        }
        default: return `Unknown system action: ${action}`;
      }
    }

    case 'remember_fact':
      addFact(inp.fact);
      return `Remembered: ${inp.fact}`;

    case 'recall_memory':{
      const m=loadMemory();const q=inp.query.toLowerCase();
      const hits=m.facts.filter(f=>f.toLowerCase().includes(q));
      return hits.length?hits.join('\n'):'Nothing found for that query.';
    }

    case 'schedule_cron':{
      const crons=loadCrons();
      const idx=crons.findIndex(c=>c.name===inp.name);
      const entry={id:Date.now(),name:inp.name,task:inp.task,schedule:inp.schedule,active:true,created:new Date().toISOString()};
      idx>=0?crons[idx]=entry:crons.push(entry);
      saveCrons(crons);
      return `Cron scheduled: "${inp.name}" — ${inp.schedule}`;
    }

    case 'update_task_context':{
      if(inp.action)  taskCtx.lastAction=inp.action;
      if(inp.url)     taskCtx.lastUrl=inp.url;
      if(inp.site_name) taskCtx.lastSite=inp.site_name;
      if(inp.content) taskCtx.lastContent=inp.content;
      if(inp.pending) taskCtx.pendingTask=inp.pending;
      return `Task context updated: ${inp.action}${inp.pending?`. Pending: ${inp.pending}`:''}`;
    }

    case 'read_file':{
      if(!inp.path)return 'No file path provided.';
      const fp=path.resolve(inp.path);
      if(!fs.existsSync(fp))return 'Not found: '+fp;
      const ext=path.extname(fp).toLowerCase();
      // Binary/media file extensions — never read these, just open them
      const BINARY_EXTS=new Set(['.png','.jpg','.jpeg','.gif','.bmp','.webp','.ico',
        '.pdf','.doc','.docx','.xls','.xlsx','.ppt','.pptx',
        '.exe','.dll','.zip','.rar','.7z','.tar','.gz',
        '.mp3','.mp4','.wav','.avi','.mov','.mkv','.flac',
        '.ttf','.otf','.woff','.woff2','.db','.sqlite']);
      if(BINARY_EXTS.has(ext)){
        // Open it instead of reading
        openFile(fp);
        const stat=fs.statSync(fp);
        return 'Opened '+path.basename(fp)+' ('+ext.slice(1).toUpperCase()+', '+(stat.size/1024).toFixed(1)+'KB) — displayed in default viewer.';
      }
      try{
        const raw=fs.readFileSync(fp);
        // Detect binary by null bytes in first 512 bytes
        const sample=raw.slice(0,512);
        for(let i=0;i<sample.length;i++){
          if(sample[i]===0){
            openFile(fp);
            return 'Binary file detected: '+path.basename(fp)+' — opened in default viewer instead of reading.';
          }
        }
        // Text file — read but cap at 8KB to avoid flooding context
        const text=raw.toString('utf8');
        if(text.length>8000){
          return text.substring(0,8000)+'\n\n[...file truncated at 8KB. Full path: '+fp+']';
        }
        return text;
      }catch(e){return 'Read error: '+e.message;}
    }

    case 'write_file':{
      if(!inp.path)return 'No file path provided.';
      if(inp.content===undefined||inp.content===null)return 'No content provided.';
      const fp=path.resolve(inp.path);
      fs.mkdirSync(path.dirname(fp),{recursive:true});
      inp.append?fs.appendFileSync(fp,inp.content,'utf8'):fs.writeFileSync(fp,inp.content,'utf8');
      return `Written: ${fp}`;
    }

    case 'list_dir':{
      const dp=path.resolve(inp.path||process.cwd());
      if(!fs.existsSync(dp))return `Not found: ${dp}`;
      return fs.readdirSync(dp,{withFileTypes:true}).map(e=>e.isDirectory()?`📁 ${e.name}/`:`📄 ${e.name}`).join('\n')||'(empty)';
    }

    case 'sys_info':{
      const cmds={
        processes:'tasklist /fo table | sort /R',
        disk:'wmic logicaldisk get caption,size,freespace',
        memory:'wmic OS get TotalVisibleMemorySize,FreePhysicalMemory /format:list',
        os:'ver && systeminfo | findstr /C:"OS Name" /C:"OS Version" /C:"System Type"',
        network:'ipconfig | findstr "IPv4 Default"',
        all:'ver && wmic logicaldisk get caption,freespace && wmic OS get FreePhysicalMemory /format:list'
      };
      try{return execSync(cmds[inp.type]||cmds.os,{encoding:'utf8',timeout:15000,shell:'cmd.exe'});}
      catch(e){return e.stdout||e.message;}
    }

    case 'edit_self':{
      try{
        const src=fs.readFileSync(SELF_PATH,'utf8');
        if(!src.includes(inp.find))return 'String not found in source. No change made.';
        fs.writeFileSync(SELF_PATH+'.backup',src,'utf8');
        fs.writeFileSync(SELF_PATH,src.split(inp.find).join(inp.replace),'utf8');
        return `Self-edit done: ${inp.why}\nBackup: ${SELF_PATH}.backup\nSay "restart" to apply.`;
      }catch(e){return `Self-edit failed: ${e.message}`;}
    }

    case 'long_task':{
      const {plan, background} = inp;
      if(background){
        // Kick off in background — user can keep chatting
        bgAdd('Plan: '+plan.substring(0,50), async()=>{
          const bgState = {history:[]};
          await runAgentTask(
            'Execute this full plan step by step, completing EVERY step:\n\n'+plan,
            bgState, false,
            {autonomous:true, maxIter:80, label:plan.substring(0,40)}
          );
        });
        return 'Background task started, sir. I will notify you when done. You can keep chatting.';
      }
      // Foreground — run the full plan inline
      return 'Plan acknowledged. Executing:\n' + plan;

    }

    case 'stock_price':{
      if(spin)spin.set('Fetching stock data...');
      try{
        const sym=(inp.symbol||'').toUpperCase().trim();
        const url='https://query1.finance.yahoo.com/v8/finance/chart/'+sym+'?interval=1d&range=1d';
        const data=await fetchJSON(url);
        const res=data.chart?.result?.[0];
        if(!res)return 'Could not find stock: '+sym;
        const meta=res.meta;
        const price=meta.regularMarketPrice||0;
        const prev=meta.previousClose||meta.chartPreviousClose||price;
        const chg=((price-prev)/prev*100).toFixed(2);
        const dir=price>=prev?'▲':'▼';
        const parts=[sym+' · $'+price.toFixed(2)+' '+dir+chg+'%'];
        if(inp.info){
          if(meta.longName||meta.shortName)parts.push('Name: '+(meta.longName||meta.shortName));
          parts.push('Exchange: '+(meta.exchangeName||'?')+' · Currency: '+(meta.currency||'?'));
          if(meta.fiftyTwoWeekHigh)parts.push('52w High: $'+meta.fiftyTwoWeekHigh+' · Low: $'+(meta.fiftyTwoWeekLow||'?'));
        }
        return parts.join('\n');
      }catch(e){return 'Stock lookup failed: '+e.message;}
    }

    case 'get_news':{
      if(spin)spin.set('Fetching news...');
      try{
        const topic=encodeURIComponent(inp.topic||'technology');
        const url='https://api.duckduckgo.com/?q='+topic+'&format=json&t=impex';
        const data=await fetchJSON(url);
        const count=inp.count||5;
        const items=(data.RelatedTopics||[]).filter(t=>t.Text).slice(0,count);
        if(!items.length)return 'No news found for: '+inp.topic;
        const lines2=['News: '+inp.topic,''];
        items.forEach((t,i)=>{
          lines2.push((i+1)+'. '+t.Text);
          if(t.FirstURL)lines2.push('   '+t.FirstURL);
          lines2.push('');
        });
        return lines2.join('\n');
      }catch(e){return 'News fetch failed: '+e.message;}
    }

    case 'generate_qr':{
      if(spin)spin.set('Generating QR code...');
      try{
        const fn=(inp.filename||('qr_'+Date.now()+'.png')).replace(/[^a-zA-Z0-9_.-]/g,'_');
        const fp=path.join(BUILD_DIR,fn);
        const enc=encodeURIComponent(inp.data||'https://impex.ai');
        const qrUrl='https://api.qrserver.com/v1/create-qr-code/?size=300x300&data='+enc;
        await downloadFile(qrUrl,fp);
        const stat=fs.statSync(fp);
        if(stat.size<100)throw new Error('QR too small');
        openFile(fp);
        return 'QR code saved: '+fp+'\nData encoded: '+inp.data;
      }catch(e){return 'QR generation failed: '+e.message;}
    }

    case 'ip_lookup':{
      if(spin)spin.set('Looking up IP...');
      try{
        const ip=(inp.ip||'').trim();
        const url='https://ipapi.co/'+(ip?ip+'/':'')+'json/';
        const data=await fetchJSON(url);
        if(data.error)return 'IP lookup failed: '+data.reason;
        const parts=[
          'IP: '+data.ip,
          'Location: '+(data.city||'?')+', '+(data.region||'?')+', '+(data.country_name||'?'),
          'ISP: '+(data.org||'?'),
          'Timezone: '+(data.timezone||'?'),
          'Coords: '+data.latitude+', '+data.longitude,
        ];
        return parts.join('\n');
      }catch(e){return 'IP lookup failed: '+e.message;}
    }

    case 'generate_password':{
      const len=Math.min(Math.max(inp.length||20,8),128);
      const count=Math.min(inp.count||1,20);
      const syms=inp.include_symbols!==false;
      const chars='abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'+(syms?'!@#$%^&*()-_=+[]{}|;:,.<>?':'');
      const passwords=[];
      for(let p=0;p<count;p++){
        let pw='';
        for(let i=0;i<len;i++)pw+=chars[Math.floor(Math.random()*chars.length)];
        passwords.push(pw);
      }
      try{
        const e1=passwords[0].replace(/'/g,"`'");
        execSync(`powershell -NoProfile -NonInteractive -WindowStyle Hidden -Command "Set-Clipboard '${e1}'"`,
          {shell:'cmd.exe',timeout:3000,stdio:'pipe'});
      }catch{}
      return 'Password'+(count>1?'s':'')+' (first copied to clipboard):\n\n'+passwords.join('\n');
    }

    case 'calculator':{
      const expr=(inp.expression||'').trim();
      const conversions=[
        [/^([\d.]+)\s*miles?\s*to\s*km$/i,       n=>(n*1.60934).toFixed(3)+' km'],
        [/^([\d.]+)\s*km\s*to\s*miles?$/i,        n=>(n*0.621371).toFixed(3)+' miles'],
        [/^([\d.]+)\s*kg\s*to\s*lbs?$/i,          n=>(n*2.20462).toFixed(3)+' lbs'],
        [/^([\d.]+)\s*lbs?\s*to\s*kg$/i,          n=>(n*0.453592).toFixed(3)+' kg'],
        [/^([\d.]+)\s*celsius\s*to\s*f(ahrenheit)?$/i, n=>((n*9/5)+32).toFixed(2)+'°F'],
        [/^([\d.]+)\s*f(ahrenheit)?\s*to\s*celsius$/i, n=>((n-32)*5/9).toFixed(2)+'°C'],
        [/^([\d.]+)\s*feet\s*to\s*met(er|re)s?$/i, n=>(n*0.3048).toFixed(3)+' m'],
        [/^([\d.]+)\s*met(er|re)s?\s*to\s*feet$/i, n=>(n/0.3048).toFixed(3)+' ft'],
        [/^([\d.]+)\s*gallons?\s*to\s*lit(er|re)s?$/i, n=>(n*3.78541).toFixed(3)+' L'],
        [/^([\d.]+)\s*lit(er|re)s?\s*to\s*gallons?$/i, n=>(n/3.78541).toFixed(3)+' gal'],
        [/^([\d.]+)\s*inches?\s*to\s*cm$/i,        n=>(n*2.54).toFixed(3)+' cm'],
        [/^([\d.]+)\s*cm\s*to\s*inches?$/i,        n=>(n/2.54).toFixed(3)+' in'],
      ];
      for(const[pat,fn]of conversions){
        const m=expr.match(pat);
        if(m)return expr+' = '+fn(parseFloat(m[1]));
      }
      try{
        const safe=expr.replace(/[^0-9+\-*/().%\s^]/g,'').replace(/\^/g,'**');
        if(!safe.trim())return 'No valid expression. Try: "2^10" or "5 miles to km"';
        const result=Function('"use strict";return('+safe+')')();
        return expr+' = '+result;
      }catch(e){return 'Calculator error: '+e.message;}
    }

    case 'regex_test':{
      try{
        const flags=inp.flags||'g';
        const rx=new RegExp(inp.pattern,flags);
        const matches=[...(inp.text||'').matchAll(rx)];
        if(!matches.length)return 'No matches for: /'+inp.pattern+'/'+flags;
        const lines3=['Pattern: /'+inp.pattern+'/'+flags,'Matches ('+matches.length+'):'];
        matches.slice(0,20).forEach((m,i)=>lines3.push((i+1)+'. "'+m[0]+'" at index '+m.index));
        return lines3.join('\n');
      }catch(e){return 'Regex error: '+e.message;}
    }

    case 'clipboard_history':{
      if(!global.CLIP_HISTORY)global.CLIP_HISTORY=[];
      if(inp.action==='save'){
        try{
          const clip=execSync('powershell -NoProfile -NonInteractive -WindowStyle Hidden -Command "Get-Clipboard"',
            {encoding:'utf8',shell:'cmd.exe',timeout:3000}).trim();
          if(clip){
            global.CLIP_HISTORY.unshift({text:clip,time:new Date().toLocaleTimeString()});
            global.CLIP_HISTORY=global.CLIP_HISTORY.slice(0,10);
            return 'Saved: '+clip.substring(0,60);
          }
          return 'Clipboard is empty.';
        }catch(e){return 'Clipboard read failed: '+e.message;}
      }
      if(inp.action==='clear'){global.CLIP_HISTORY=[];return 'Clipboard history cleared.';}
      if(!global.CLIP_HISTORY.length)return 'No history yet. Say "save clipboard" first.';
      const lines4=['Clipboard history ('+global.CLIP_HISTORY.length+'):'];
      global.CLIP_HISTORY.forEach((e,i)=>lines4.push((i+1)+'. ['+e.time+'] '+e.text.substring(0,80)));
      return lines4.join('\n');
    }

    case 'process_manager':{
      const {action,name}=inp;
      try{
        if(action==='top'){
          return execSync('powershell -NoProfile -NonInteractive -WindowStyle Hidden -Command "Get-Process|Sort-Object CPU -Descending|Select-Object -First 15|Format-Table Name,Id,CPU,WS -AutoSize"',
            {encoding:'utf8',shell:'cmd.exe',timeout:10000});
        }
        if(action==='kill'&&name){
          execSync('taskkill /IM "'+name+'" /F',{shell:'cmd.exe',timeout:5000,stdio:'pipe'});
          return 'Killed: '+name;
        }
        if(action==='find'&&name){
          return execSync('tasklist | findstr /I "'+name+'"',{encoding:'utf8',shell:'cmd.exe',timeout:5000})||'Not found: '+name;
        }
        if(action==='list_network'){
          return execSync('netstat -ano | findstr ESTABLISHED',{encoding:'utf8',shell:'cmd.exe',timeout:10000}).split('\n').slice(0,20).join('\n');
        }
        return 'Unknown action: '+action;
      }catch(e){return 'Process manager error: '+e.message;}
    }

    // ══════════════════════════════════════════
    //  BUSINESS INTELLIGENCE TOOLS
    //  Pattern: Proactive Intelligence + System Awareness + Decision Support
    // ══════════════════════════════════════════

    case 'business_status':{
      // PATTERN: System Awareness — know the full business state at all times
      const notes=[];try{const n=JSON.parse(fs.readFileSync(NOTES_FILE,'utf8'));notes.push(...n);}catch{}
      const crons=loadCrons();
      const builds=fs.existsSync(BUILD_DIR)?fs.readdirSync(BUILD_DIR).filter(f=>!f.endsWith('.backup')):[];
      const mem=loadMemory();
      const bgStatus2=BG_RUNNING.length>0?`${BG_RUNNING.length} running`:'none';
      const u2=getTokenUsage();
      const parts=[
        '═══ CORE CRM / IMPEX BUSINESS STATUS ═══',
        '',
        'Session: '+u2.requests+' API calls · '+u2.total_tokens.toLocaleString()+' tokens used',
        'Background tasks: '+bgStatus2,
        'Builds created this session: '+builds.filter(f=>{try{return (Date.now()-fs.statSync(path.join(BUILD_DIR,f)).mtimeMs)<86400000;}catch{return false;}}).length,
        'Cron jobs active: '+crons.filter(c=>c.active).length,
        'Notes on file: '+notes.length,
        'Memory facts: '+mem.facts.length,
        '',
        '═══ KNOWN OPEN ITEMS ═══',
        '- Core CRM: 18-phase roadmap (check notes for current phase)',
        '- Stripe integration: Haim needs to connect Stripe for billing',
        '- IMPEX Products: GLASSES, FEEL, ENERGY — all in ideation',
      ];
      if(notes.length>0){
        parts.push('');
        parts.push('Recent notes:');
        notes.slice(-3).forEach((n,i)=>parts.push('  '+(i+1)+'. ['+n.time+'] '+n.text.substring(0,80)));
      }
      if(crons.length>0){
        parts.push('');
        parts.push('Scheduled tasks:');
        crons.filter(c=>c.active).forEach(c=>parts.push('  · '+c.name+' ('+c.schedule+')'));
      }
      return parts.join('\n');
    }

    case 'add_contact':{
      // PATTERN: Business Automation — CRM-style contact tracking
      const {name:cName, role, company, email:cEmail, phone, notes:cNotes} = inp;
      const mem2=loadMemory();
      if(!mem2.contacts) mem2.contacts=[];
      const contact={
        id: Date.now(),
        name: cName, role: role||'', company: company||'',
        email: cEmail||'', phone: phone||'',
        notes: cNotes||'',
        added: new Date().toLocaleDateString()
      };
      mem2.contacts.push(contact);
      saveMemory(mem2);
      addFact('Contact: '+cName+(role?' ('+role+')':'')+' — '+company+(cEmail?' · '+cEmail:''));
      return 'Contact saved: '+cName+(company?' at '+company:'')+'. '+mem2.contacts.length+' total contacts.';
    }

    case 'get_contacts':{
      // PATTERN: Context Everywhere — know your people
      const mem3=loadMemory();
      if(!mem3.contacts||!mem3.contacts.length) return 'No contacts saved yet. Say "add contact [name]" to start your CRM.';
      const q=(inp.query||'').toLowerCase();
      const results=q ? mem3.contacts.filter(c=>
        (c.name+c.role+c.company+c.email+c.notes).toLowerCase().includes(q)
      ) : mem3.contacts;
      if(!results.length) return 'No contacts matching: '+inp.query;
      const lines5=['Contacts'+(q?' matching "'+inp.query+'"':'')+ ' ('+results.length+'):',''];
      results.slice(0,20).forEach(c=>{
        lines5.push('  '+c.name+(c.role?' · '+c.role:'')+(c.company?' @ '+c.company:''));
        if(c.email) lines5.push('    '+c.email+(c.phone?' · '+c.phone:''));
        if(c.notes) lines5.push('    Note: '+c.notes.substring(0,80));
        lines5.push('');
      });
      return lines5.join('\n');
    }

    case 'add_task':{
      // PATTERN: Business Automation — task/project tracking
      const mem4=loadMemory();
      if(!mem4.tasks) mem4.tasks=[];
      const task={
        id: Date.now(),
        title: inp.title,
        project: inp.project||'General',
        priority: inp.priority||'medium',
        due: inp.due||null,
        status: 'todo',
        notes: inp.notes||'',
        created: new Date().toLocaleDateString()
      };
      mem4.tasks.push(task);
      saveMemory(mem4);
      return 'Task added: "'+task.title+'" ['+task.project+'] priority:'+task.priority+(task.due?' due:'+task.due:'');
    }

    case 'get_tasks':{
      // PATTERN: System Awareness — know what's in progress
      const mem5=loadMemory();
      if(!mem5.tasks||!mem5.tasks.length) return 'No tasks yet. Say "add task [title]" to start tracking.';
      const filter=inp.filter||'all'; // all, todo, done, project name
      let tasks5=mem5.tasks;
      if(filter==='todo') tasks5=tasks5.filter(t=>t.status==='todo');
      else if(filter==='done') tasks5=tasks5.filter(t=>t.status==='done');
      else if(filter!=='all') tasks5=tasks5.filter(t=>(t.project||'').toLowerCase().includes(filter.toLowerCase()));
      if(!tasks5.length) return 'No '+filter+' tasks.';
      const priorityOrder={high:0,medium:1,low:2};
      tasks5.sort((a,b)=>(priorityOrder[a.priority]||1)-(priorityOrder[b.priority]||1));
      const lines6=['Tasks ('+tasks5.length+'):',''];
      tasks5.slice(0,20).forEach(t=>{
        const pri=t.priority==='high'?'🔴':t.priority==='medium'?'🟡':'🟢';
        lines6.push(pri+' ['+t.project+'] '+t.title+(t.due?' — due '+t.due:''));
      });
      return lines6.join('\n');
    }

    case 'complete_task':{
      const mem6=loadMemory();
      if(!mem6.tasks) return 'No tasks to complete.';
      const q=(inp.title||'').toLowerCase();
      const idx=mem6.tasks.findIndex(t=>t.title.toLowerCase().includes(q)&&t.status==='todo');
      if(idx<0) return 'Task not found: '+inp.title;
      mem6.tasks[idx].status='done';
      mem6.tasks[idx].completed=new Date().toLocaleDateString();
      saveMemory(mem6);
      return 'Marked done: "'+mem6.tasks[idx].title+'"';
    }

    case 'business_insight':{
      // PATTERN: Proactive Intelligence + Decision Support
      // Apply Haber Decision Rule and FLERDS to whatever the user is thinking about
      const {topic} = inp;
      const prompt=[
        'Michael Haber (empire builder, Core CRM founder) is thinking about: '+topic,
        '',
        'Apply the following frameworks and give sharp, direct insights:',
        '',
        'HABER DECISION RULE: Does this create a repeatable flow that controls distribution?',
        '→ Score YES/NO with ONE reason.',
        '',
        'BEACHHEAD DOCTRINE: Does this start focused (one lane) before expanding?',
        '→ Score YES/NO with ONE reason.',
        '',
        'FLERDS 2.0: Which phase does this activate?',
        'F=Flow+Automate, L=Leverage, E=Expand, R=Retention+Dominate, D=Distribution+Control, S=Standardize',
        '→ State the phase and what to do NOW.',
        '',
        'VERDICT: GO or IGNORE with one sentence.',
        '',
        'Keep it under 150 words total. Be blunt.',
      ].join('\n');
      // Return the prompt itself — the agent loop will use this as context
      return '[BUSINESS_INSIGHT_PROMPT]'+prompt;
    }

    case 'daily_brief':{
      // PATTERN: Proactive Intelligence — surface the day without being asked
      const now=new Date();
      const dayName=now.toLocaleDateString('en-US',{weekday:'long'});
      const dateStr=now.toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric'});
      const mem7=loadMemory();
      const tasks7=(mem7.tasks||[]).filter(t=>t.status==='todo');
      const highPri=tasks7.filter(t=>t.priority==='high');
      const notes7=[];try{const n=JSON.parse(fs.readFileSync(NOTES_FILE,'utf8'));notes7.push(...n.slice(-5));}catch{}
      const crons7=loadCrons().filter(c=>c.active);
      const contacts7=(mem7.contacts||[]);
      const parts=[
        '════ DAILY BRIEF — '+dayName+', '+dateStr+' ════',
        '',
      ];
      if(highPri.length>0){
        parts.push('🔴 HIGH PRIORITY ('+highPri.length+'):');
        highPri.forEach(t=>parts.push('  · ['+t.project+'] '+t.title+(t.due?' — due '+t.due:'')));
        parts.push('');
      }
      if(tasks7.length>0){
        parts.push('📋 OPEN TASKS: '+tasks7.length+' total ('+highPri.length+' high priority)');
        parts.push('');
      }
      if(crons7.length>0){
        parts.push('⏰ RUNNING AUTOMATIONS: '+crons7.length);
        crons7.forEach(c=>parts.push('  · '+c.name+' ('+c.schedule+')'));
        parts.push('');
      }
      if(notes7.length>0){
        parts.push('📝 RECENT NOTES:');
        notes7.slice(-3).forEach(n=>parts.push('  · '+n.text.substring(0,80)));
        parts.push('');
      }
      parts.push('👥 CONTACTS: '+contacts7.length+' in CRM');
      parts.push('');
      parts.push('Core CRM: Haim still needs Stripe connected for billing.');
      parts.push('Oath: Discipline + Adaptation = Inevitability.');
      return parts.join('\n');
    }

    default:
      return 'Unknown tool: ' + name;
  }
}


// ─── HTTP JSON FETCH HELPER ───
function fetchJSON(url, _redirects=0){
  return new Promise((resolve,reject)=>{
    if(_redirects>10) return reject(new Error('Too many redirects'));
    const mod=url.startsWith('https')?https:http;
    const req=mod.get(url,{headers:{'User-Agent':'IMPEX/4.2','Accept':'application/json'}},res=>{
      if([301,302,303,307,308].includes(res.statusCode)){
        let loc = res.headers.location;
        if(loc && !loc.startsWith('http')) loc = new URL(loc, url).href;
        if(loc) fetchJSON(loc, _redirects+1).then(resolve).catch(reject);
        else reject(new Error('Redirect with no location'));
        res.resume(); return;
      }
      let d=''; res.on('data',c=>d+=c);
      res.on('end',()=>{try{resolve(JSON.parse(d));}catch(e){reject(new Error('Parse error: '+d.substring(0,200)));}});
    });
    req.on('error',reject);
    req.setTimeout(15000,()=>{req.destroy();reject(new Error('Timeout'));});
  });
}

// ─── VIDEO API STUBS (Replicate/HuggingFace) ───
// These APIs require paid accounts or have unreliable free tiers.
// Currently using Pollinations.ai (free) for video generation.
async function generateVideoReplicate(prompt, filename, apiKey, spin){
  if(!apiKey) return 'No Replicate key. Say "setup video api replicate" for setup guide.';
  if(spin)spin.set('Replicate: sending request...');
  // Note: zeroscope model was decommissioned. Using stable-video-diffusion-img2vid instead.
  // Replicate free credits are limited. Pollinations is recommended for free video.
  return JSON.stringify({success:false,error:'Replicate video API requires model update. Using Pollinations instead.'});
}
async function generateVideoHF(prompt, filename, apiKey, spin){
  if(!apiKey) return 'No HuggingFace key. Say "setup video api huggingface" for setup guide.';
  if(spin)spin.set('HuggingFace: sending request...');
  return JSON.stringify({success:false,error:'HuggingFace free tier video is unstable. Using Pollinations instead.'});
}


// ─── FREE IMAGE GENERATION — Pollinations.ai ───
function downloadFile(url, fp){
  return new Promise(function(resolve, reject){
    let redirects = 0;
    function get(u){
      if(redirects > 15) return reject(new Error('Too many redirects'));
      const mod = u.startsWith('https') ? https : http;
      const req = mod.get(u, {
        headers:{
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          'Accept': 'image/*, video/*, */*',
          'Accept-Encoding': 'identity'
        }
      }, function(res){
        // Follow all redirects
        if([301,302,303,307,308].includes(res.statusCode)){
          redirects++;
          let loc = res.headers.location || '';
          if(loc && !loc.startsWith('http')) loc = new URL(loc, u).href;
          res.resume();
          if(loc) get(loc); else reject(new Error('Redirect with no location'));
          return;
        }
        if(res.statusCode !== 200){
          res.resume();
          return reject(new Error('HTTP ' + res.statusCode + ' from ' + u.substring(0,60)));
        }
        const f = fs.createWriteStream(fp);
        res.pipe(f);
        f.on('finish', function(){ f.close(); resolve(fp); });
        f.on('error', function(e){ try{fs.unlinkSync(fp);}catch{} reject(e); });
      });
      req.on('error', reject);
      req.setTimeout(45000, function(){ req.destroy(); reject(new Error('Download timeout')); });
    }
    get(url);
  });
}

// Pollinations rate limiter — anonymous tier: 1 req/15s
let _lastPollinationsReq = 0;
async function pollinationsRateLimit(){
  const MIN_GAP = 16000; // 16s to be safe (limit is 15s)
  const wait = MIN_GAP - (Date.now() - _lastPollinationsReq);
  if(wait > 100){ await delay(wait); }
  _lastPollinationsReq = Date.now();
}

async function generateImage(prompt, filename){
  const fp    = path.join(BUILD_DIR, filename || ('img_' + Date.now() + '.jpg'));
  const seed  = Math.floor(Math.random() * 999999);
  const cfg   = loadCfg();

  // Build prompt: clean up, add quality enhancers
  const cleanPrompt = String(prompt||'abstract artwork').replace(/['"]/g,"").substring(0, 400);
  const enc         = encodeURIComponent(cleanPrompt);

  // Pollinations token: if user has one, use it (free at auth.pollinations.ai)
  const token  = cfg.pollinationsToken || '';
  const authQ  = token ? '&token='+token : '';

  // Correct 2025 Pollinations URL format
  // Models: flux (best quality), turbo (fastest), flux-realism, flux-anime
  const model  = cfg.imageModel || 'flux';
  const urls   = [
    // Primary: Flux, 1024x1024, with enhance
    `https://image.pollinations.ai/prompt/${enc}?width=1024&height=1024&seed=${seed}&model=${model}&enhance=true${authQ}`,
    // Fallback 1: turbo model, smaller
    `https://image.pollinations.ai/prompt/${enc}?width=896&height=896&seed=${seed+1}&model=turbo${authQ}`,
    // Fallback 2: minimal params (most compatible)
    `https://image.pollinations.ai/prompt/${enc}?seed=${seed+2}${authQ}`,
  ];

  for(let attempt=0; attempt < urls.length; attempt++){
    try{
      if(attempt > 0) console.log('  '+dm(`Retry ${attempt}/${urls.length-1} with fallback URL...`));
      await pollinationsRateLimit();
      try{ fs.unlinkSync(fp); }catch{}
      await downloadFile(urls[attempt], fp);
      if(!fs.existsSync(fp)) throw new Error('File not created');
      const size = fs.statSync(fp).size;
      if(size < 3000){
        const content = fs.readFileSync(fp,'utf8').substring(0,200).toLowerCase();
        if(content.includes('error')||content.includes('<!doctype')||content.includes('<html'))
          throw new Error('Got HTML error page instead of image ('+size+'B)');
      }
      log('Image: '+fp+' ('+size+'B, attempt '+(attempt+1)+')');
      return fp;
    }catch(e){
      log('Image attempt '+(attempt+1)+' failed: '+e.message);
      if(attempt < urls.length-1) await delay(2000*(attempt+1));
    }
  }
  throw new Error('All image generation attempts failed. Pollinations.ai may be rate-limiting. Try again in 30 seconds.');
}

// ─── FREE VIDEO GENERATION ───
// Strategy: generate multiple image frames via Pollinations, stitch into HTML flipbook + animated GIF viewer
async function generateVideo(prompt, frameCount=8, filename, spin){
  const safePrompt=String(prompt||'AI video');
  const name=(filename||`video_${Date.now()}`).replace(/\.[^.]+$/,'');
  const framesDir=path.join(BUILD_DIR,name+'_frames');
  fs.mkdirSync(framesDir,{recursive:true});

  const frames=[];
  const variations=[
    'first frame, establishing shot',
    'early motion, beginning',
    'quarter way through, developing',
    'midpoint, peak action',
    'three quarters through, continuing',
    'near end, resolving',
    'final frame, conclusion',
    'last scene, ending',
  ];

  // Download frames in parallel (faster)
  const total=Math.min(frameCount,8);
  if(spin)spin.set(`Generating ${total} frames...`);

  const downloads=[];
  for(let i=0;i<total;i++){
    const framePrompt=`${safePrompt}, ${variations[i]||'continuation'}, cinematic, 8k, consistent style`;
    const seed=1000+i*137; // deterministic but varied seeds
    const enc=encodeURIComponent(framePrompt.substring(0,350));
    const url='https://image.pollinations.ai/prompt/'+enc+'?width=896&height=504&seed='+seed+'&nologo=true';
    const fp=path.join(framesDir,`frame_${String(i).padStart(3,'0')}.jpg`);
    downloads.push({url,fp,i});
  }

  // Download with concurrency limit of 3
  async function downloadBatch(items,concurrency=3){
    const results=[];
    for(let i=0;i<items.length;i+=concurrency){
      const batch=items.slice(i,i+concurrency);
      if(spin)spin.set(`Downloading frames ${i+1}-${Math.min(i+concurrency,items.length)} of ${items.length}...`);
      const batch_results=await Promise.allSettled(
        batch.map(({url,fp})=>downloadFile(url,fp).then(()=>fp))
      );
      batch_results.forEach((r,j)=>{
        if(r.status==='fulfilled')results.push({fp:r.value,i:items[i+j].i});
        else log(`Frame ${items[i+j].i} failed: `+r.reason?.message);
      });
      // Brief pause between batches to be nice to Pollinations
      if(i+concurrency<items.length)await delay(1000);
    }
    return results.sort((a,b)=>a.i-b.i).map(r=>r.fp);
  }

  const successFrames=await downloadBatch(downloads,3);
  if(successFrames.length===0)throw new Error('No frames could be downloaded.');

  if(spin)spin.set('Building video viewer...');

  // Convert frames to base64 for embedding in HTML
  const frameData=successFrames.map(fp=>{
    try{
      const data=fs.readFileSync(fp);
      const b64=data.toString('base64');
      const ok=data.length>5000; // must have real content
      return ok?`data:image/jpeg;base64,${b64}`:null;
    }catch{return null;}
  }).filter(Boolean);

  if(frameData.length===0)throw new Error('Frames downloaded but could not be read.');

  // Build a slick HTML video player
  const htmlPath=path.join(BUILD_DIR,name+'.html');
  const fps=8; // frames per second playback
  const htmlTitle=escHtml(safePrompt.substring(0,50));
  const htmlHeading=escHtml(safePrompt.substring(0,120));
  const html=`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>IMPEX Video — ${htmlTitle}</title>
<style>
*{margin:0;padding:0;box-sizing:border-box;}
body{background:#000;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;font-family:'Segoe UI',sans-serif;color:#fff;}
.player{position:relative;width:896px;max-width:100vw;}
canvas{width:100%;display:block;border-radius:8px;box-shadow:0 0 40px rgba(0,200,255,0.3);}
.controls{display:flex;align-items:center;gap:12px;padding:14px 0;width:100%;}
.btn{background:#1a1a2e;border:1px solid rgba(255,255,255,0.1);color:#fff;padding:8px 20px;border-radius:6px;cursor:pointer;font-size:13px;transition:all .15s;}
.btn:hover{background:#2563eb;border-color:#2563eb;}
.btn.active{background:#2563eb;}
.progress{flex:1;height:4px;background:#333;border-radius:2px;cursor:pointer;position:relative;}
.progress-fill{height:100%;background:#2563eb;border-radius:2px;transition:width .1s;}
.info{font-size:12px;color:#666;text-align:center;padding:8px 0;}
.frame-count{font-size:12px;color:#888;min-width:50px;text-align:right;}
h1{font-size:16px;font-weight:500;color:#aaa;padding-bottom:12px;max-width:896px;word-break:break-word;}
.badge{background:#2563eb;color:#fff;font-size:10px;padding:2px 8px;border-radius:10px;margin-left:8px;vertical-align:middle;}
</style>
</head>
<body>
<div class="player">
  <h1>${htmlHeading} <span class="badge">AI Generated</span></h1>
  <canvas id="canvas" width="896" height="504"></canvas>
  <div class="controls">
    <button class="btn" id="playBtn" onclick="togglePlay()">▶ Play</button>
    <button class="btn" onclick="stepFrame(-1)">◀</button>
    <button class="btn" onclick="stepFrame(1)">▶</button>
    <div class="progress" onclick="seekTo(event)">
      <div class="progress-fill" id="progressFill"></div>
    </div>
    <span class="frame-count" id="frameCount">1 / ${frameData.length}</span>
  </div>
  <div class="info">${frameData.length} frames · ${fps} FPS · Generated by IMPEX using Pollinations AI · Free</div>
</div>
<script>
const frames=${JSON.stringify(frameData)};
const fps=${fps};
const canvas=document.getElementById('canvas');
const ctx=canvas.getContext('2d');
let current=0,playing=false,timer=null;
const imgs=frames.map(src=>{const i=new Image();i.src=src;return i;});

function draw(idx){
  const img=imgs[idx];
  if(img.complete){ctx.drawImage(img,0,0,896,504);}
  else{img.onload=()=>ctx.drawImage(img,0,0,896,504);}
  document.getElementById('frameCount').textContent=(idx+1)+' / '+frames.length;
  const pct=frames.length>1?((idx/(frames.length-1))*100):100;
  document.getElementById('progressFill').style.width=pct+'%';
}

function togglePlay(){
  playing=!playing;
  document.getElementById('playBtn').textContent=playing?'⏸ Pause':'▶ Play';
  document.getElementById('playBtn').classList.toggle('active',playing);
  if(playing){timer=setInterval(()=>{current=(current+1)%frames.length;draw(current);},1000/fps);}
  else clearInterval(timer);
}
function stepFrame(d){clearInterval(timer);playing=false;document.getElementById('playBtn').textContent='▶ Play';current=(current+d+frames.length)%frames.length;draw(current);}
function seekTo(e){if(frames.length<=1)return;const w=e.currentTarget.offsetWidth||1;const pct=Math.max(0,Math.min(1,e.offsetX/w));current=Math.floor(pct*(frames.length-1));draw(current);}

// Preload all frames
let loaded=0;
imgs.forEach(img=>{img.onload=()=>{loaded++;if(loaded===1)draw(0);};if(img.complete&&loaded===0){loaded++;draw(0);}});
draw(0);
</script>
</body>
</html>`;

  fs.writeFileSync(htmlPath,html,'utf8');
  return {path:htmlPath,url:'file:///'+htmlPath.replace(/\\/g,'/'),frames:frameData.length,prompt};
}

// ─── CRON ───
function loadCrons(){try{return JSON.parse(fs.readFileSync(CRON_FILE,'utf8'));}catch{return[];}}
function saveCrons(c){fs.writeFileSync(CRON_FILE,JSON.stringify(c,null,2));}

// Parse schedule string into ms interval AND target hour (if specified)
// ── Conversation history persistence ──────────────────────
function loadConvs(){ try{return JSON.parse(fs.readFileSync(CONV_FILE,'utf8'));}catch{return [];} }
function saveConvs(c){ fs.writeFileSync(CONV_FILE,JSON.stringify(c,null,2)); }
function saveConv(state){
  if(!state.history||state.history.length<2) return;
  const convs = loadConvs();
  const id    = state.convId || ('conv_'+Date.now());
  state.convId = id;
  // Auto-title from first user message
  const firstUser = state.history.find(m=>m.role==='user'&&typeof m.content==='string');
  const title     = firstUser ? firstUser.content.substring(0,60)+(firstUser.content.length>60?'...':'') : 'Untitled';
  const existing  = convs.findIndex(c=>c.id===id);
  const entry     = { id, title, updated:new Date().toISOString(), messages:state.history.slice(-30) };
  if(existing>=0) convs[existing]=entry;
  else            convs.unshift(entry);
  // Keep last 100 conversations
  saveConvs(convs.slice(0,100));
}
function listConvs(){
  const convs = loadConvs();
  if(!convs.length){ console.log("  "+dm("No saved conversations yet.")); return; }
  console.log("\n  "+b("Recent conversations:")+"\n");
  convs.slice(0,15).forEach((c,i)=>{
    const d = new Date(c.updated).toLocaleDateString("en-US",{month:"short",day:"numeric"});
    console.log("  "+dm((i+1)+".").padEnd(6)+cy(c.title.padEnd(55))+" "+dm(d));
  });
  console.log("\n  "+dm("Say \"load conversation 3\" to resume.")+"\n");
}
function loadConvById(numOrId, state){
  const convs = loadConvs();
  let conv;
  if(typeof numOrId==='number') conv = convs[numOrId-1];
  else conv = convs.find(c=>c.id===numOrId||c.title.toLowerCase().includes(String(numOrId).toLowerCase()));
  if(!conv){ console.log('  '+rd('Conversation not found: '+numOrId)); return false; }
  state.history = conv.messages||[];
  state.convId  = conv.id;
  console.log('  '+gr('\u2713')+' Loaded: '+b(conv.title)+'\n');
  return true;
}

function parseCronSchedule(s){
  const l = s.toLowerCase().trim();
  // Extract target time if specified: "every day at 9am" → hour=9
  let targetHour = null;
  const timeM = l.match(/at\s*(\d{1,2})\s*(am|pm)?/i);
  if(timeM){
    targetHour = parseInt(timeM[1]);
    if(timeM[2]&&timeM[2].toLowerCase()==='pm'&&targetHour<12) targetHour+=12;
    if(timeM[2]&&timeM[2].toLowerCase()==='am'&&targetHour===12) targetHour=0;
  }
  // Defaults by keyword
  if(!targetHour&&/morning|9am/.test(l)) targetHour=9;
  if(!targetHour&&/evening|6pm/.test(l)) targetHour=18;
  if(!targetHour&&/night|midnight/.test(l)) targetHour=22;
  if(!targetHour&&/noon|midday/.test(l)) targetHour=12;

  // Parse interval
  let ms = null;
  const minM = l.match(/(\d+)\s*min/);      if(minM) ms = parseInt(minM[1])*60000;
  const hrM  = l.match(/(\d+)\s*hour/);     if(hrM)  ms = parseInt(hrM[1])*3600000;
  if(!ms && (l==='every minute'||l==='each minute')) ms=60000;
  if(!ms && /every hour|hourly/.test(l))    ms=3600000;
  if(!ms && /every day|daily/.test(l))      ms=86400000;
  if(!ms && /every week|weekly/.test(l))    ms=604800000;
  if(!ms && /every morning|every evening|every night/.test(l)) ms=86400000;
  if(!ms && /every (monday|tuesday|wednesday|thursday|friday|saturday|sunday)/i.test(l)) ms=604800000;
  if(!ms && /weekday|every (mon|tue|wed|thu|fri)/i.test(l)) ms=86400000;
  const numOnly = l.match(/^(\d+)$/);
  if(!ms && numOnly) ms = parseInt(numOnly[1])*60000;

  return { ms, targetHour };
}

// Check if a cron should fire now (respects last-run tracking)
function cronShouldFire(cron){
  const { ms, targetHour } = parseCronSchedule(cron.schedule);
  if(!ms) return false;

  const now = Date.now();
  const lastRun = cron.lastRun ? new Date(cron.lastRun).getTime() : 0;
  const elapsed = now - lastRun;

  // Not enough time has passed since last run
  if(elapsed < ms * 0.95) return false;

  // If target hour specified, only fire within 5 minutes of that hour
  if(targetHour !== null){
    const h = new Date().getHours();
    const m = new Date().getMinutes();
    if(h !== targetHour) return false;
    if(m > 5) return false; // only fire in first 5 minutes of the hour
  }

  return true;
}

// Start cron checker — polls every 60 seconds instead of setInterval drift
function startCrons(state){
  CRON_TIMERS.forEach(t=>clearInterval(t)); CRON_TIMERS=[];

  // Poll every 60 seconds — more accurate than long setInterval
  const cronTick = setInterval(async()=>{
    const crons = loadCrons();
    let updated = false;
    for(const c of crons){
      if(!c.active) continue;
      if(!cronShouldFire(c)) continue;

      // Mark as running to prevent double-fire
      c.lastRun = new Date().toISOString();
      c.runCount = (c.runCount||0) + 1;
      updated = true;

      log('Cron firing: '+c.name+' (run #'+c.runCount+')');
      console.log('\n  '+tl('⏰')+' '+b('Cron:')+' '+c.name+' '+dm('#'+c.runCount)+'\n');

      // Build enriched task prompt — AI writes unique content per run
      const enrichedTask = enrichCronTask(c);
      const cronState = {history:[]};
      await runAgentTask(enrichedTask, cronState, false);
    }
    if(updated) saveCrons(crons);
  }, 60000);

  CRON_TIMERS.push(cronTick);

  // Also fire immediately on startup for any overdue crons (catch up from being off)
  setTimeout(async()=>{
    const crons = loadCrons();
    let updated = false;
    for(const c of crons){
      if(!c.active) continue;
      const { ms } = parseCronSchedule(c.schedule);
      if(!ms) continue;
      const lastRun = c.lastRun ? new Date(c.lastRun).getTime() : 0;
      const overdue = (Date.now() - lastRun) > ms * 1.5; // 50% overdue threshold
      if(!overdue) continue;

      // Only catch up daily/weekly tasks, not minute-level ones
      if(ms < 3600000) continue;

      c.lastRun = new Date().toISOString();
      c.runCount = (c.runCount||0) + 1;
      updated = true;
      log('Cron catchup: '+c.name);
      console.log('\n  '+tl('⏰')+' '+b('Cron catchup:')+' '+c.name+' '+dm('(was overdue)')+'\n');
      const cronState = {history:[]};
      await runAgentTask(enrichCronTask(c), cronState, false);
    }
    if(updated) saveCrons(crons);
  }, 5000);
}

// Enriches a cron task with AI-generated uniqueness (for email tasks etc.)
function enrichCronTask(cron){
  const mem = loadMemory();
  const facts = mem.facts.slice(0,6).join('. ');
  const runCount = cron.runCount||1;
  const dateStr = new Date().toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric'});

  // If the task involves email, enrich it with context for unique content
  if(/email|send.*to|mail/.test(cron.task.toLowerCase())){
    return cron.task +
      '\n\nToday is '+dateStr+'. This is run #'+runCount+'.'+
      '\nIMPORTANT: Write a UNIQUE email body — different from any previous run. Do not repeat yourself.'+
      '\nMake it relevant to what Michael is currently working on.'+
      '\nContext: '+facts+
      '\nThe email should be personal, specific to today, and feel fresh.';
  }

  // For other tasks, just add date context
  return cron.task + '\n\nToday is '+dateStr+'. Run #'+runCount+'.';
}

// ════════════════════════════════════════════
//   SYSTEM PROMPT
// ════════════════════════════════════════════
// Cache sys prompt to avoid rebuilding on every call
let _sysCache = null;
let _sysCacheKey = '';

function mkSysMini(){
  const voice_note = VOICE_MODE
    ? ' VOICE MODE: respond in 1-2 short spoken sentences MAX. No markdown. No lists. Plain conversational speech only.'
    : '';
  return 'IMPEX: Michael Haber\'s AI agent. Jarvis tone, say sir. Core CRM builder. '
    +'Direct, no filler. Use tools to execute. Never truncate code/HTML.'+voice_note;
}

function mkSys(){
  const activeModel = CURRENT_MODEL_OVERRIDE || 'auto';
  const usage = getTokenUsage();
  const bgCount = BG_RUNNING.length;

  // Fast/low-TPM models get the mini prompt to avoid TPM overflow
  const LOW_TPM_MODELS = new Set(['llama-3.1-8b-instant','openai/gpt-oss-20b',
    'meta-llama/llama-4-scout-17b-16e-instruct','llama-3.2-1b-preview','llama-3.2-3b-preview']);
  if(LOW_TPM_MODELS.has(activeModel)) return mkSysMini();

  const cacheKey = activeModel + '|' + VOICE_MODE + '|' + bgCount + '|' + (getMemCtx().length);
  if(_sysCache && _sysCacheKey === cacheKey && _sysCache.length > 50) return _sysCache;

  _sysCacheKey = cacheKey;
  _sysCache = `IMPEX: Michael Haber's AI agent. Windows. Full access.
Jarvis: calm, dry wit, say "sir". Direct. No filler. No sycophancy.
Understand intent before acting. One tool call for simple tasks. Think before complex ones.
build_website=single page (min 2000 chars). build_multipage_website=SaaS/dashboards.
read_file auto-opens images/PDFs. Never truncate code/HTML.
CONTEXT: Michael, NYC. Core CRM (sales SaaS). Oath: Discipline+Adaptation=Inevitability.${getMemCtx()}${getRelationshipContext()}
SUPER-TOOLS: build_site|run_code|shell|browse|generate|search_web|email|files|memory|system|schedule|plan|util|business|self_edit. memory action=remember/recall/add_task/tasks/add_contact/contacts/brief/status. generate type=image/video/qr. util action=calc/stock/news/translate/ip/password/weather/regex/clipboard.
${MCP_TOOLS.length?'MCP TOOLS AVAILABLE ('+MCP_TOOLS.length+'): '+MCP_TOOLS.map(t=>t.name).join('|')+'\\n':''}${VOICE_MODE?'VOICE MODE: 1-2 spoken sentences only, no markdown, no symbols. ':''}BG:${BG_RUNNING.length} MODEL:${activeModel}`;
}


// ════════════════════════════════════════════
//   AGENT LOOP
// ════════════════════════════════════════════
// ════════════════════════════════════════════
// ════════════════════════════════════════════
async function runAgentTask(userMsg, state, save=true, opts={}){
  // opts: { autonomous: bool, bgTask: bool, maxIter: number, label: string }
  IS_STOPPED = false;
  // ── Intent / Mode Detection ──
  const u = userMsg.toLowerCase();
  // AUTONOMOUS: user wants IMPEX to do a full plan without pausing
  const autonomous = opts.autonomous ||
    /do everything|do it all|fully|automatically|on your own|complete it|finish it|don.?t stop|keep going|all the way|end to end|the whole thing/.test(u);
  // CHAT MODE: conversational, no action needed
  // Chat mode: short casual messages that need no tools
  const isChatMode = (
    /^(hi|hello|hey|what.?s up|how are you|how.?re you|good morning|good afternoon|good evening|goodnight|thanks|thank you|ok|okay|cool|nice|got it|sounds good|lol|haha|interesting|wow|sure|great|nice|perfect|awesome|got it|makes sense|i see|right|yep|yeah|nope|no|yes)[\s!?.]*$/.test(u.trim()) ||
    u.trim().split(' ').length <= 3 && !/build|create|open|search|generate|run|send|find|what.?s|show|list|add|make/.test(u)
  );
  // QUERY MODE: asking for info, answer only
  // IMPEX self-questions — answer locally, no API needed
  const isImpexQuestion = /which model|what model|current model|model used|how many tokens|token usage|token count|what version|impex version|what can you do/.test(u);
  // Query mode: informational, no tools needed
  const needsToolForInfo = /weather|stock|price|news|search|find|open|build|run|generate|translate|ip|wifi|research/.test(u);
  const isQueryMode = !isChatMode && !needsToolForInfo && !isImpexQuestion &&
    /^(what|who|where|when|why|how|is|are|can|does|do|tell me|explain|what is|what are|define|describe)/.test(u.trim());
  // ACTION MODE: explicit task, use tools
  const isActionMode = !isChatMode && (
    /^(open|create|build|make|generate|write|run|execute|send|start|launch|set up|install|download|upload|delete|move|copy|find|search|get|fetch|add|remove|edit|fix|debug|test|deploy|save|load|read|list|show me|give me|do|enable|disable|turn on|turn off|check|scan|zip|compress|screenshot|take a|calculate|convert|translate|summarize)/.test(u.trim()) ||
    /for me|please do|go ahead|now do|i want you to|can you|could you|i need you to/.test(u)
  );
  const maxIter    = opts.maxIter || (autonomous ? 80 : isActionMode ? 40 : 15);
  const bgLabel    = opts.label || userMsg.substring(0,40);
  const histLen    = state.history ? JSON.stringify(state.history).length : 0;
  // Use lightest model for pure chat, heavy model for actions
  const model      = opts.model || (
    CHATBOT_MODE    ? 'llama-3.1-8b-instant'  :
    isChatMode      ? 'llama-3.1-8b-instant'  :
    isImpexQuestion ? 'llama-3.1-8b-instant'  :
    isQueryMode     ? 'openai/gpt-oss-20b'    :
    pickModel(userMsg, histLen)
  );
  // Build messages ensuring no orphaned tool results (tool result must follow matching tool_call)
  const rawHist = (state.history||[]).slice(-16);
  const safeHist = [];
  const pendingToolCallIds = new Set();
  for(let i=0; i<rawHist.length; i++){
    const h = rawHist[i];
    if(h.role==='tool'){
      if(!h.tool_call_id || !pendingToolCallIds.has(h.tool_call_id)) continue;
      pendingToolCallIds.delete(h.tool_call_id);
      safeHist.push(h);
      continue;
    }
    pendingToolCallIds.clear();
    safeHist.push(h);
    if(h.role==='assistant' && Array.isArray(h.tool_calls)){
      h.tool_calls.forEach(tc=>{ if(tc && tc.id) pendingToolCallIds.add(tc.id); });
    }
  }
  // Inject relevant skill context into the user message
  const skillCtx = getSkillsContext(userMsg);
  const enrichedMsg = skillCtx ? userMsg + skillCtx : userMsg;
  const messages = [...safeHist.slice(-12), {role:'user', content:enrichedMsg}];
  const modeLabel = autonomous ? 'Planning...' : isActionMode ? 'On it, sir...' : isQueryMode ? 'Looking that up...' : 'Thinking...';
  const spin       = new Spinner(modeLabel).start();
  let   iter       = 0;

  // Icon map — super-tools + original names (dispatcher preserves originals)
  const ico = {
    build_site:'🌐',build_website:'🌐',build_multipage_website:'🌐',
    run_code:'💻',write_and_run_code:'💻',
    shell:'⚡',run_command:'⚡',
    browse:'🌍',browser_step:'🌍',
    generate:'🎨',generate_image:'🎨',generate_video:'🎬',generate_qr:'🔲',
    search_web:'🔍',web_search:'🔍',
    email:'📧',send_email:'📧',
    files:'📁',read_file:'📖',write_file:'✍️',list_dir:'📂',sys_info:'💻',
    memory:'🧠',remember_fact:'🧠',recall_memory:'🔍',
    add_contact:'👤',get_contacts:'👥',add_task:'✅',get_tasks:'📋',complete_task:'✓',
    system:'🖥',system_action:'🖥',process_manager:'🖥',
    schedule:'⏰',schedule_cron:'⏰',
    plan:'📋',long_task:'📋',
    util:'🔧',calculator:'🧮',stock_price:'📈',get_news:'📰',translate_text:'🌐',
    business:'📊',business_status:'📊',daily_brief:'📋',business_insight:'🧠',
    self_edit:'🔧',edit_self:'🔧',knowledge:'📚',deep_research:'🔬',automate:'🤖',
    get_weather:'🌤',update_task_context:'📌',setup_video_api:'🎬',
    ip_lookup:'🌐',generate_password:'🔑',regex_test:'⚙️',clipboard_history:'📋',
    // MCP tools: dynamic prefix — catch all with mcp__ prefix handled below
  };

  // Helper — safe print without crashing if spin is stopped
  function safeLog(msg){ try{ spin.stop(); console.log(msg); }catch{} }

  // Track last executed tool to prevent duplicate re-runs
  let _lastToolName = null;
  let _lastToolHash = null;
  const _toolsUsedInTask = [];
  let _lastTaskOutput = '';
  const _taskStartTime = Date.now();
  try{
    while(iter++ < maxIter){
      if(IS_STOPPED){ spin.stop(); console.log(`\n  ${yl('⚡')} Stopped, sir.\n`); break; }

      // ── Call API with full crash protection ──
      let resp;
      try{
        const isLightMode = isChatMode || isQueryMode || isImpexQuestion;
        const callSys = isLightMode ? mkSysMini() : mkSys();
        const callMode2 = isChatMode?'chat' : isQueryMode?'query' : isImpexQuestion?'self' : 'action';
        resp = await callGroq(messages, callSys, model, callMode2);
      }catch(e){
        spin.stop();
        if(e.message === 'STOPPED'){ console.log(`\n  ${yl('⚡')} Stopped.\n`); break; }
        if(e.message.includes('Rate limit')||e.message.includes('rate_limit')||e.message.includes('exhausted')){
          const waitSec = parseInt(e.message.match(/(\d+)s/)?.[1]||'20') + 2;
          console.log(`\n  ${yl('⏳')} Rate limited — retrying in ${waitSec}s. Still here, sir.\n`);
          process.stdout.write(`  ${VOICE_MODE?mg('🎙'):bl('▸')} `);
          await delay(waitSec * 1000);
          spin.start(); spin.set('Retrying...');
          try{
            const isLightMode = isChatMode || isQueryMode || isImpexQuestion;
        const callSys = isLightMode ? mkSysMini() : mkSys();
        const callMode2 = isChatMode?'chat' : isQueryMode?'query' : isImpexQuestion?'self' : 'action';
        resp = await callGroq(messages, callSys, model, callMode2);
            spin.stop();
          }catch(e2){
            spin.stop();
            console.log(`\n  ${rd('✕')} ${e2.message}\n`);
            break;
          }
        } else {
          console.log(`\n  ${rd('✕')} ${e.message}\n`);
          // Don't crash — log and break cleanly
          log('API error in runAgentTask: ' + e.message);
          break;
        }
      }

      if(!resp) break;

      const ch  = resp.choices?.[0];
      if(!ch)  { spin.stop(); break; }
      const rawMsg = ch.message;
      if(!rawMsg) { spin.stop(); break; }
      // Strip reasoning/thinking fields before storing in history
      // (prevents "reasoning is not supported" on subsequent model calls)
      const msg = {
        role: rawMsg.role || 'assistant',
        content: rawMsg.content || null,
        ...(rawMsg.tool_calls ? { tool_calls: rawMsg.tool_calls } : {})
      };
      messages.push(msg);

      // ── Print text response ──
      if(msg.content?.trim()){
        _lastTaskOutput = msg.content;
        spin.stop();
        // Mode badge: show what mode IMPEX is operating in
        const modeBadge = autonomous ? dm('[autonomous]') : isActionMode ? dm('[action]') : isQueryMode ? dm('[query]') : dm('[chat]');
        console.log(`\n  ${bl('◆')} ${b('IMPEX')} ${modeBadge}\n`);
        printMD(msg.content);
        console.log('');
        // TTS: speak compressed version, full content already printed above
        // This means voice has FULL tool output on screen + concise spoken summary
        if(VOICE_MODE){
          const spoken = compressForVoice(msg.content);
          if(spoken) await speakText(spoken);
        }
        if(!msg.tool_calls?.length) break;
        spin.start();
      }

      // Stop immediately when model is done — no lingering extra loops
      if(ch.finish_reason === 'stop' || !msg.tool_calls?.length){ spin.stop(); break; }

      // ── Execute tool calls ──
      if(msg.tool_calls?.length){
        const results  = [];
        let shouldStop = false;

        for(const tc of msg.tool_calls){
          const tcId = tc.id || ('tc_'+Date.now()+'_'+results.length);
          const fn = tc.function || { name:'unknown', arguments:'{}' };
          if(IS_STOPPED){
            results.push({ role:'tool', tool_call_id:tcId, content:'STOPPED: Task stopped by user.' });
            shouldStop = true;
            continue;
          }

          let inp;
          try{ inp = JSON.parse(fn.arguments); }catch{ inp = {}; }

          // ── Print tool header ──
          spin.stop();
          console.log(`  ${GY}│${R}`);
          const mcpIco = fn.name.startsWith('mcp__') ? '⬡' : (ico[fn.name]||'🔧');
          console.log(`  ${GY}│${R} ${yl(mcpIco)} ${b(fn.name)}`);
          if(inp.command)    console.log(`  ${GY}│${R}   ${dm('$')} ${cy(String(inp.command).substring(0,100))}`);
          if(inp.filename)   console.log(`  ${GY}│${R}   ${dm('→')} ${cy(inp.filename)}`);
          if(inp.url)        console.log(`  ${GY}│${R}   ${dm('→')} ${cy(String(inp.url).substring(0,80))}`);
          if(inp.step)       console.log(`  ${GY}│${R}   ${dm('step:')} ${cy(inp.step)}`);
          if(inp.action && fn.name==='system_action') console.log(`  ${GY}│${R}   ${dm('action:')} ${cy(inp.action)}`);
          if(inp.prompt)     console.log(`  ${GY}│${R}   ${dm('prompt:')} ${cy(String(inp.prompt).substring(0,60))}`);
          if(inp.fact)       console.log(`  ${GY}│${R}   ${dm('fact:')} ${cy(String(inp.fact).substring(0,70))}`);
          if(inp.name && fn.name==='schedule_cron')  console.log(`  ${GY}│${R}   ${dm('cron:')} ${cy(inp.name)} ${dm(inp.schedule||'')}`);
          if(inp.why && !inp.command) console.log(`  ${GY}│${R}   ${dm(String(inp.why).substring(0,80))}`);
          if(inp.description && !inp.filename) console.log(`  ${GY}│${R}   ${dm(String(inp.description).substring(0,80))}`);

          // Spinner for slow ops
          const slowOps = new Set(['build_website','write_and_run_code','generate_image',
                                    'generate_video','get_weather','web_search','run_command','long_task']);
          if(slowOps.has(fn.name)){
            const tl2={'build_website':'Building website...','write_and_run_code':'Writing & running code...',
              'generate_image':'Generating image (free)...','generate_video':'Generating video...',
              'get_weather':'Checking weather...','web_search':'Searching web...','run_command':'Running command...',
              'long_task':'Executing plan...'}[fn.name]||fn.name+'...';
            spin.start(); spin.set(tl2);
          }

          // Duplicate run guard — if exact same tool+args ran last iteration, stop cleanly with paired response
          const toolHash = fn.name + '|' + JSON.stringify(inp).substring(0,200);
          if(fn.name === _lastToolName && toolHash === _lastToolHash && iter > 2){
            spin.stop();
            console.log('  '+dm('(task complete — prevented duplicate run)'));
            results.push({ role:'tool', tool_call_id:tcId, content:'Duplicate tool call prevented; task already completed.' });
            shouldStop = true;
            continue;
          }
          _lastToolName = fn.name;
          _lastToolHash = toolHash;

          // ── SAFEGUARD: Check irreversibility before executing ──
          const safety = classifyAction(fn.name, inp);
          if(safety.irreversible){
            spin.stop();
            const confirmed = await confirmIrreversible(fn.name, safety.risk, safety.reason, state._rl);
            if(!confirmed){
              // Tell the model the action was cancelled (keep tool_calls/tool pairing intact via results)
              results.push({role:'tool', tool_call_id:tcId, content:'ACTION CANCELLED: User chose not to proceed with this irreversible action: '+safety.reason});
              spin.start(modeLabel);
              continue;
            }
            spin.start(modeLabel);
          }

          // ── Run tool with full crash protection ──
          let result;
          try{
            result = await runTool(fn.name, inp, spin);
            _toolsUsedInTask.push(fn.name);
          }catch(toolErr){
            result = 'Tool error: ' + toolErr.message;
            log('Tool crash ' + fn.name + ': ' + toolErr.message);
            learnFromFailure(userMsg, toolErr.message, fn.name);
          }

          spin.stop();

          // ── Render result ──
          if(fn.name === 'build_website'||fn.name === 'build_multipage_website'){
            try{
              const r = JSON.parse(result);
              if(r.success){
                if(r.pages){
                  console.log('  '+GY+'│'+R+'   '+gr('✓')+' '+cy(r.pages+' pages built'));
                  r.files && console.log('  '+GY+'│'+R+'   '+dm(r.files));
                } else {
                  console.log('  '+GY+'│'+R+'   '+gr('✓')+' '+cy(r.description||'Done'));
                  r.size && console.log('  '+GY+'│'+R+'   '+dm((r.size/1024).toFixed(1)+'KB'));
                }
                console.log('  '+GY+'│'+R+'   '+BD+BL+r.url+R);
                result = 'Built: '+(r.description||r.pages+' pages')+'\nURL: '+r.url;
              }
            }catch{}
          } else if(fn.name === 'generate_image'){
            try{
              const r = JSON.parse(result);
              if(r.success){
                console.log(`  ${GY}│${R}   ${gr('✓')} Image saved`);
                console.log(`  ${GY}│${R}   ${BD}${BL}${r.url}${R}`);
                console.log(`  ${GY}│${R}   ${dm((r.size/1024).toFixed(1)+'KB')}`);
              }
            }catch{ console.log(`  ${GY}│${R}   ${dm(String(result).substring(0,100))}`); }
          } else if(fn.name === 'generate_video'){
            try{
              const r = JSON.parse(result);
              if(r.success){
                console.log(`  ${GY}│${R}   ${gr('✓')} ${r.frames||''} frames`);
                console.log(`  ${GY}│${R}   ${BD}${BL}${r.url}${R}`);
              }
            }catch{ console.log(`  ${GY}│${R}   ${dm(String(result).substring(0,100))}`); }
          } else {
            String(result).split('\n').slice(0,6).forEach(l =>
              console.log(`  ${GY}│${R}   ${GY}${String(l).substring(0,120)}${R}`));
          }
          console.log(`  ${GY}│${R}   ${gr('✓')}`);

          // Cap tool result size before storing in history (prevents context overflow)
          const resultStr = String(result);
          _lastTaskOutput = resultStr;
          const cappedResult = resultStr.length > 2000
            ? resultStr.substring(0,2000) + '\n[...result truncated for context efficiency]'
            : resultStr;
          results.push({ role:'tool', tool_call_id:tcId, content:cappedResult });

          // STOP_AFTER: terminal info tools only
          if(STOP_AFTER.has(fn.name)){
            shouldStop = true;
            if(VOICE_MODE) await speakText(compressForVoice(String(result)));
          }
          // Voice: speak key tool results so user hears confirmation without looking at screen
          else if(VOICE_MODE && !shouldStop){
            const rs = String(result);
            const SPEAK_TOOLS = new Set(['get_weather','web_search','translate_text','stock_price',
              'ip_lookup','get_news','calculator','daily_brief','business_status','build_site',
              'build_website','generate_image','send_email','remember_fact']);
            if(SPEAK_TOOLS.has(fn.name) && rs.length > 5){
              await speakText(compressForVoice(rs));
            }
          }
        }

        messages.push(...results);
        if(shouldStop || IS_STOPPED) break;
        continue;
      }

      spin.stop(); break;
    }

    if(iter > maxIter){
      spin.stop();
      console.log(`\n  ${yl('◆')} Task complete after ${iter-1} steps, sir.\n`);
    }

  }catch(fatalErr){
    // Last-resort catch — never crash the process
    try{ spin.stop(); }catch{}
    console.log(`\n  ${rd('✕')} Unexpected error (recovered): ${fatalErr.message}\n`);
    log('Fatal catch in runAgentTask: ' + fatalErr.stack);
  }

  if(save){
    try{
      let hist = messages.slice(-20);
      while(hist.length > 4 && JSON.stringify(hist).length > 30000){ hist = hist.slice(1); }
      while(hist.length && hist[0].role === 'tool'){ hist = hist.slice(1); }
      state.history = hist;
      // Learn vocabulary from Michael's messages
      learnVocab(userMsg);
      // Learn from this interaction (async, non-blocking)
      learnFromTask(userMsg, state.lastResult||_lastTaskOutput||'', _toolsUsedInTask, Date.now()-_taskStartTime).catch(()=>{});
      // Save conversation for cross-session access
      saveConv(state);
      // Clear non-browser task context so it never bleeds into the next unrelated command
      if(!taskCtx.browserOpen && !taskCtx.pendingTask){
        taskCtx.lastAction = null;
        taskCtx.lastFile   = null;
        taskCtx.lastContent= null;
        // Keep lastSite/lastUrl only while browser is open
      }
    }catch(e){ log('History trim error: '+e.message); }
  }
}

// ─── MARKDOWN PRINTER ───
function printMD(text){
  // ── Extract and display "Thinking:" lines differently ──
  const rawLines = text.split('\n');
  const rendered = [];
  let inCode = false;
  let inThinking = false;

  for(let i=0; i<rawLines.length; i++){
    const line = rawLines[i];

    // Code blocks
    if(line.startsWith('```')){
      inCode = !inCode;
      rendered.push(inCode
        ? `  ${GY}┌────────────────────────────────────────${R}`
        : `  ${GY}└────────────────────────────────────────${R}`);
      continue;
    }
    if(inCode){ rendered.push(`  ${GY}│${R} ${GR}${line}${R}`); continue; }

    // Thinking line — show in a distinct muted style
    if(line.match(/^Thinking:/i)){
      const thought = line.replace(/^Thinking:\s*/i,'');
      rendered.push(`  ${DM}${GY}💭 ${thought}${R}`);
      continue;
    }

    // Empty line — print as is
    if(!line.trim()){ rendered.push(''); continue; }

    // Apply inline formatting
    let out = line
      // Headings
      .replace(/^#{1,2} (.+)$/, (_,t) => `${BD}${BL}${t}${R}`)
      .replace(/^#{3} (.+)$/, (_,t) => `${BD}${WH}${t}${R}`)
      // Bold
      .replace(/\*\*(.+?)\*\*/g, `${BD}${WH}$1${R}`)
      // Italic
      .replace(/\*(.+?)\*/g, `${DM}${WH}$1${R}`)
      // Inline code
      .replace(/`(.+?)`/g, `${GR}$1${R}`)
      // Bullet points — look good
      .replace(/^[-*•] (.+)/, (_,t) => `  ${bl('·')} ${t}`)
      // Numbered list
      .replace(/^(\d+)\. (.+)/, (_,n,t) => `  ${dm(n+'.')} ${t}`)
      // File paths — highlight in blue
      .replace(/(file:\/\/\/[^\s]+)/g, `${BD}${BL}$1${R}`)
      // URLs
      .replace(/(https?:\/\/[^\s)]+)/g, `${CY}$1${R}`)
      // Key→value pairs like "Status: done"
      .replace(/^([A-Z][a-zA-Z\s]{1,20}):\s(.+)$/, (_,k,v) => `  ${dm(k+':')} ${v}`);

    rendered.push(`  ${out}`);
  }

  // Print all rendered lines
  rendered.forEach(l => console.log(l));
}

// ════════════════════════════════════════════
//   LOCAL ROUTER
// ════════════════════════════════════════════
const WIN_APPS={
  chrome:'chrome.exe','google chrome':'chrome.exe',firefox:'firefox.exe',
  edge:'msedge.exe',notepad:'notepad.exe',calculator:'calc.exe',calc:'calc.exe',
  explorer:'explorer.exe','file explorer':'explorer.exe',cmd:'cmd.exe',
  powershell:'powershell.exe','task manager':'taskmgr.exe',paint:'mspaint.exe',
  spotify:'Spotify.exe',discord:'Discord.exe',steam:'Steam.exe',
  vlc:'vlc.exe',vscode:'code.exe',code:'code.exe',word:'winword.exe',
  excel:'excel.exe',outlook:'outlook.exe',terminal:'wt.exe',
};
const SITES={
  google:'https://google.com',gmail:'https://mail.google.com',youtube:'https://youtube.com',
  github:'https://github.com',twitter:'https://twitter.com',x:'https://x.com',
  instagram:'https://instagram.com',facebook:'https://facebook.com',linkedin:'https://linkedin.com',
  reddit:'https://reddit.com',netflix:'https://netflix.com',spotify:'https://open.spotify.com',
  amazon:'https://amazon.com',chatgpt:'https://chat.openai.com',claude:'https://claude.ai',
  groq:'https://console.groq.com','core crm':'https://app.corecrm.io',
};

function localRoute(t){
  const l=t.toLowerCase().trim();
  if(/^(exit|quit|bye|goodbye)$/.test(l))return{type:'exit'};
  if(/^(restart|reload)( yourself)?$/.test(l))return{type:'restart'};
  if(/^(stop|force stop|cancel|halt|abort)$/.test(l))return{type:'stop'};
  if(/^(clear|clear screen)$/.test(l))return{type:'clear'};
  if(/^(reset|start over|new chat)$/.test(l))return{type:'reset'};
  if(/^(help|what can you do)$/.test(l))return{type:'help'};
  if(/^(open (yourself|your code)|let me edit you)$/.test(l))return{type:'openedit'};
  if(/^(notes?|show notes?)$/.test(l))return{type:'shownotes'};
  if(/^(builds?|show builds?)$/.test(l))return{type:'showbuilds'};
  // Force chatbot mode — no tools, just conversation
  if(/^(chatbot|chat mode|chat only|just chat|converse|conversation mode|disable tools|no tools)$/.test(l))
    return{type:'chatbotmode'};
  if(/^(agent mode|tool mode|normal mode|enable tools|full mode)$/.test(l))
    return{type:'agentmode'};
  // Custom model management
  if(/^(add model|add api|add custom model|new model|new api)/.test(l))  return{type:'addmodel',raw:l};
  if(/^(custom models|list custom|my models|added models)$/.test(l))     return{type:'listcustom'};
  if(/^(remove model|delete model)/.test(l))                             return{type:'removemodel',raw:l};
  // Business shortcuts — no API call needed for routing
  if(/^(brief|daily brief|morning brief|what.?s today|start my day)$/.test(l))return{type:'runbusiness',tool:'daily_brief',inp:{}};
  if(/^(skills|my skills|skill list|what do you know|learned|knowledge base)$/.test(l))return{type:'listskills'};
  if(/^(learning|learning stats|what have you learned|impex learning|patterns)$/.test(l))return{type:'learningstats'};
  if(/^(history|conversations|past chats|my conversations|recent chats)$/.test(l)) return{type:'listconvs'};
  if(/^(relationship|our relationship|how well do you know me|intimacy|bond)$/.test(l)) return{type:'showrelationship'};
  if(/^(milestone|log milestone)/.test(l)) return{type:'logmilestone',text:l.replace(/log milestone|milestone/,'').trim()};
  if(/^(load conv|load conversation|resume|resume conversation)/.test(l)){
    const m=l.match(/(\d+)$/); return{type:'loadconv',num:m?parseInt(m[1]):null,raw:l};
  }
  if(/^new chat$/.test(l)) return{type:'newchat'};
  if(/^(status|business status|overview|how.?s everything|what.?s happening)$/.test(l))return{type:'runbusiness',tool:'business_status',inp:{}};
  if(/^(tasks|my tasks|show tasks|what.?s on my list|todo)$/.test(l))return{type:'runbusiness',tool:'get_tasks',inp:{filter:'todo'}};
  if(/^(contacts|my contacts|show contacts|people)$/.test(l))return{type:'runbusiness',tool:'get_contacts',inp:{}};
  if(/^(voice on|voice mode on|enable voice|turn on voice|activate voice|talk to me|speak to me|jarvis|hey impex)$/.test(l))return{type:'voiceon'};
  // Voice picker
  // Automation credentials
  if(/^set automation/.test(l)){
    const parts = l.replace('set automation','').trim().split(/\s+/);
    const platform = parts[0]||'linkedin';
    const credParts = parts.slice(1);
    const creds = {};
    credParts.forEach(p=>{ const[k,v]=p.split('='); if(k&&v) creds[k]=v; });
    return{type:'setcreds',platform,creds};
  }
  // Content generation for social
  if(/^(write.*post|draft.*post|create.*post|generate.*post).*for\s+(linkedin|twitter|x)/.test(l)){
    const platform = l.match(/linkedin|twitter|x/i)?.[0]||'linkedin';
    const about = l.replace(/write|draft|create|generate|.*post.*for\s+(linkedin|twitter|x)/gi,'').trim();
    return{type:'socialcontent',platform:platform.toLowerCase(),about};
  }
  // Image/generation settings
  if(/^(set image model|image model)/.test(l)){
    const m=l.replace(/set image model|image model/,'').trim()||'flux';
    return{type:'setimagemodel',model:m};
  }
  if(/^(set pollinations token|pollinations token)/.test(l)){
    const tok=l.split(/\s+/).pop();
    return{type:'setpollinationstoken',token:tok};
  }
  if(/^(set voice|change voice|voice ryan|voice christopher|voice guy|voice davis|voice british|voice american|voice deep|voice high|voice fast|voice slow)/.test(l)){
    const vl=l.toLowerCase();
    let newVoice='en-GB-RyanNeural';
    let newRate='+5%'; let newPitch='+0Hz';
    if(vl.includes('christopher')||vl.includes('american')||vl.includes('deep')){newVoice='en-US-ChristopherNeural';}
    else if(vl.includes('guy')||vl.includes('news')){newVoice='en-US-GuyNeural';}
    else if(vl.includes('davis')||vl.includes('expressive')){newVoice='en-US-DavisNeural';}
    else if(vl.includes('emma')||vl.includes('female')){newVoice='en-US-EmmaMultilingualNeural';}
    else if(vl.includes('aria')){newVoice='en-US-AriaNeural';}
    if(vl.includes('fast')) newRate='+20%';
    if(vl.includes('slow')) newRate='-15%';
    if(vl.includes('high')) newPitch='+15Hz';
    return{type:'setvoice',voice:newVoice,rate:newRate,pitch:newPitch};
  }
  if(/^(voice off|voice mode off|disable voice|turn off voice|stop voice|text mode|mute|stop speaking)$/.test(l))return{type:'voiceoff'};
  if(/^(speak|speak on|tts on|tts mode|speaking mode|talk only|output voice)$/.test(l))return{type:'speakonly'};
  if(/^(voices|list voices|available voices|voice options|what voices)$/.test(l))return{type:'listvoices'};
  // Model switching
  if(/^(models|list models|show models|available models|groq models)$/.test(l))return{type:'listmodels'};
  if(/^auto model$/.test(l))return{type:'automodel'};
  if(/^tokens|token usage|usage stats$/.test(l))return{type:'tokenstats'};
  const modelM=l.match(/^(?:use|switch to|set model(?: to)?|use model)\s+(.+)$/);
  if(modelM){
    // Fuzzy match against known model IDs
    const q=modelM[1].toLowerCase().replace(/[-_]/g,' ');
    const found=Object.keys(GROQ_MODELS).find(id=>{
      const clean=id.toLowerCase().replace(/[-_]/g,' ');
      return clean.includes(q)||q.includes(clean.split(' ')[0]);
    });
    if(found)return{type:'setmodel',model:found};
    // Try short names
    const shorts={
      // By size
      '8b':'llama-3.1-8b-instant', '20b':'openai/gpt-oss-20b', '70b':'llama-3.3-70b-versatile',
      '120b':'openai/gpt-oss-120b', '32b':'qwen/qwen3-32b', '17b':'meta-llama/llama-4-scout-17b-16e-instruct',
      // By name shorthand
      'llama':'llama-3.3-70b-versatile', 'llama4':'meta-llama/llama-4-scout-17b-16e-instruct',
      'gpt':'openai/gpt-oss-120b', 'gpt20b':'openai/gpt-oss-20b', 'gpt120b':'openai/gpt-oss-120b',
      'qwen':'qwen/qwen3-32b', 'kimi':'moonshotai/kimi-k2-instruct-0905',
      'scout':'meta-llama/llama-4-scout-17b-16e-instruct',
      // By intent
      'fast':'llama-3.1-8b-instant', 'quick':'openai/gpt-oss-20b', 'fastest':'openai/gpt-oss-20b',
      'smart':'llama-3.3-70b-versatile', 'best':'openai/gpt-oss-120b', 'large':'llama-3.3-70b-versatile',
      'long':'moonshotai/kimi-k2-instruct-0905', 'context':'moonshotai/kimi-k2-instruct-0905',
      'compound':'groq/compound', 'search':'groq/compound', 'mini':'groq/compound-mini',
    };
    const short=shorts[q];
    if(short)return{type:'setmodel',model:short};
  }
  if(/^(crons?|scheduled tasks?)$/.test(l))return{type:'showcrons'};
  if(/^(memory|show memory|what do you know about me)$/.test(l))return{type:'showmem'};
  if(/\b(what.?s? the? time|what time is it)\b/.test(l))return{type:'time'};
  if(/\b(what.?s? the? date|what day is it)\b/.test(l))return{type:'date'};
  if(/^install playwright$/.test(l))return{type:'installpw'};
  // Email credential setup natural language (preserve case for password)
  const emailM=raw.match(/^my gmail is (\S+@\S+) and (app password|password) is (.+)$/i);
  if(emailM){return{type:'savegmail',email:emailM[1].trim(),pass:emailM[3].trim()};}
  // Video API key natural language (preserve case for key)
  const replicateM=raw.match(/setup video api replicate (r8_\S+)/i);
  if(replicateM)return{type:'savekey',service:'replicate',key:replicateM[1]};
  const hfM=raw.match(/setup video api huggingface (hf_\S+)/i);
  if(hfM)return{type:'savekey',service:'huggingface',key:hfM[1]};
  if(/^setup video api (replicate|huggingface)$/i.test(l)){
    const svc=l.split(' ').pop().toLowerCase();
    return{type:'videosetup',service:svc};
  }
  // weather handled by agent

  const noteM=raw.match(/^(note|remember|save)\s*:?\s*(.+)$/i);
  if(noteM)return{type:'note',content:noteM[2]};

  for(const[ak,ae]of Object.entries(WIN_APPS)){
    for(const[sk,su]of Object.entries(SITES)){
      if(l.includes(ak)&&l.includes(sk))return{type:'openappurl',app:ak,exe:ae,url:su,site:sk};
    }
    if([`open ${ak}`,`launch ${ak}`,`start ${ak}`,ak].includes(l))return{type:'openapp',app:ak,exe:ae};
  }
  for(const[sk,su]of Object.entries(SITES)){
    if([`open ${sk}`,`go to ${sk}`,sk,`go on ${sk}`].includes(l))return{type:'openurl',url:su,name:sk};
  }
  if(/^(open|go to|visit)\s+https?:\/\//.test(l)){
    const u=raw.match(/https?:\/\/\S+/i)?.[0];
    if(u)return{type:'openurl',url:u,name:u};
  }
  const mathM=l.match(/^(what.?s?\s+)?(-?\d[\d\s\+\-\*\/\^\(\)\.%]*)\s*[\?=]?\s*$/);
  if(mathM&&/[\+\-\*\/\^%]/.test(mathM[2])){
    try{const r=Function(`"use strict";return(${mathM[2].trim().replace(/\^/g,'**')})`)();if(!isNaN(r))return{type:'math',expr:mathM[2].trim(),result:r};}catch{}
  }
  if(/^(help mcp|mcp help)$/.test(l)) return{type:'helpmcp'};
  // MCP commands
  if(/^mcp list$/.test(l))                                return{type:'mcp',action:'list'};
  if(/^mcp status$/.test(l)||/^mcp$/.test(l))            return{type:'mcp',action:'status'};
  if(/^mcp tools$/.test(l))                              return{type:'mcp',action:'tools'};
  if(/^mcp add\s+/.test(l)){
    const parts=raw.replace(/^mcp add\s+/i,'').trim().split(/\s+/);
    const envPairs={};
    parts.slice(1).forEach(p=>{ const idx=p.indexOf('='); if(idx>0){ const k=p.slice(0,idx), v=p.slice(idx+1); if(k&&v) envPairs[k]=v; } });
    return{type:'mcp',action:'add',id:(parts[0]||'').toLowerCase(),env:envPairs};
  }
  if(/^mcp connect\s+/.test(l))    return{type:'mcp',action:'connect',id:l.replace('mcp connect','').trim()};
  if(/^mcp disconnect\s+/.test(l)) return{type:'mcp',action:'disconnect',id:l.replace('mcp disconnect','').trim()};
  if(/^mcp remove\s+/.test(l))     return{type:'mcp',action:'remove',id:l.replace('mcp remove','').trim()};
  if(/^mcp enable\s+/.test(l))     return{type:'mcp',action:'enable',id:l.replace('mcp enable','').trim()};
  if(/^mcp disable\s+/.test(l))    return{type:'mcp',action:'disable',id:l.replace('mcp disable','').trim()};
  if(/^mcp env\s+/.test(l)){
    const parts=raw.replace(/^mcp env\s+/i,'').trim().split(/\s+/);
    const id=(parts[0]||'').toLowerCase();
    const envPairs={};
    parts.slice(1).forEach(p=>{ const idx=p.indexOf('='); if(idx>0){ const k=p.slice(0,idx), v=p.slice(idx+1); if(k) envPairs[k]=v; } });
    return{type:'mcp',action:'env',id,env:envPairs};
  }
  if(/^mcp install\s+/.test(l)){
    const pkg=raw.replace(/^mcp install\s+/i,'').trim();
    return{type:'mcp',action:'install',pkg};
  }
  return null;
}

async function execLocal(route,state){
  console.log(`\n  ${bl('◆')} ${b('IMPEX')}\n`);
  let reply='';
  switch(route.type){
    case 'savegmail':{
      const cfg2=loadCfg(); cfg2.gmailUser=route.email; cfg2.gmailPass=route.pass; saveCfg(cfg2);
      reply=`Gmail configured, sir. I can now send emails from ${route.email}.`;
      console.log(`  ${reply}\n`); await speakText(reply); break;
    }
    case 'savekey':{
      const cfg2=loadCfg();
      if(route.service==='replicate') cfg2.replicateKey=route.key;
      if(route.service==='huggingface') cfg2.hfKey=route.key;
      saveCfg(cfg2);
      reply=`${route.service} API key saved, sir. Say "generate a video of X using ${route.service}" to try it.`;
      console.log(`  ${reply}\n`); await speakText(reply); break;
    }
    case 'videosetup':{
      console.log(`\n  ${bl('◆')} ${b('IMPEX')}\n`);
      if(route.service==='replicate'){
        console.log(`  ${b('Replicate — Free $5 Credits (no card needed):')}`);
        console.log(`\n  ${dm('1.')} Go to ${cy('https://replicate.com/signin')}`);
        console.log(`  ${dm('2.')} Sign up free with GitHub or email`);
        console.log(`  ${dm('3.')} Go to ${cy('https://replicate.com/account/api-tokens')}`);
        console.log(`  ${dm('4.')} Create token → copy it (starts with r8_)`);
        console.log(`  ${dm('5.')} Come back and say:`)
        console.log(`     ${cy('"setup video api replicate r8_YOURTOKEN"')}\n`);
        await speakText('Opening Replicate signup page, sir.');
        try{execSync('start "" "https://replicate.com/signin"',{shell:'cmd.exe',stdio:'pipe'});}catch{}
      } else {
        console.log(`  ${b('HuggingFace — Free 30,000 calls/month:')}`);
        console.log(`\n  ${dm('1.')} Go to ${cy('https://huggingface.co/join')}`);
        console.log(`  ${dm('2.')} Create a free account`);
        console.log(`  ${dm('3.')} Go to ${cy('https://huggingface.co/settings/tokens')}`);
        console.log(`  ${dm('4.')} New token → Read access → copy it (starts with hf_)`);
        console.log(`  ${dm('5.')} Come back and say:`);
        console.log(`     ${cy('"setup video api huggingface hf_YOURTOKEN"')}\n`);
        await speakText('Opening HuggingFace signup page, sir.');
        try{execSync('start "" "https://huggingface.co/join"',{shell:'cmd.exe',stdio:'pipe'});}catch{}
      }
      break;
    }
    case 'weather_ny':
      await runAgentTask('What is the weather in New York right now?', state, true); break;
    case 'listmodels':
      listGroqModels();
      reply='Model list displayed, sir.';
      await speakText('Here are all available Groq models, sir.');
      break;

    case 'setmodel':{
      const mInfo = GROQ_MODELS[route.model];
      if(!mInfo){ reply='Unknown model, sir. Say "models" to see options.'; console.log(`  ${reply}\n`); break; }
      CURRENT_MODEL_OVERRIDE = route.model;
      _sysCache = null; // invalidate sys prompt cache
      // Save preference
      const cfg5=loadCfg(); cfg5.modelOverride=route.model; saveCfg(cfg5);
      reply = `Switched to ${mInfo.label}, sir. ${mInfo.best}.`;
      console.log(`  ${gr('✓')} Model: ${cy(route.model)}`);
      console.log(`  ${dm('Best for: '+mInfo.best)}\n`);
      await speakText('Model switched to '+mInfo.label+', sir.');
      break;
    }

    case 'automodel':
      CURRENT_MODEL_OVERRIDE = null;
      const cfg6=loadCfg(); delete cfg6.modelOverride; saveCfg(cfg6);
      reply = 'Auto model selection restored, sir. I will pick the best model for each task.';
      console.log(`  ${reply}\n`);
      await speakText(reply);
      break;

    case 'tokenstats':{
      const u = getTokenUsage();
      console.log(`\n  ${b('Token usage this session, sir:')}\n`);
      console.log(`  ${cy('Requests:')}       ${u.requests}`);
      console.log(`  ${cy('Prompt tokens:')}  ${u.prompt_tokens.toLocaleString()}`);
      console.log(`  ${cy('Output tokens:')}  ${u.completion_tokens.toLocaleString()}`);
      console.log(`  ${cy('Total tokens:')}   ${u.total_tokens.toLocaleString()}`);
      const estCost = (u.total_tokens/1000000*0.05).toFixed(4);
      console.log(`  ${cy('Est. cost:')}      ~$${estCost} USD\n`);
      const activeModel = CURRENT_MODEL_OVERRIDE || 'auto';
      console.log(`  ${cy('Active model:')}   ${activeModel}\n`);
      reply = `You have used ${u.total_tokens.toLocaleString()} tokens across ${u.requests} requests this session, sir.`;
      await speakText(reply);
      break;
    }

    case 'exit':{
      // Clear conversation history on explicit exit
      try{ const mEx=loadMemory(); mEx.history=[]; saveMemory(mEx); }catch{}
      const uExit=getTokenUsage();
      const bldsExit=fs.existsSync(BUILD_DIR)?fs.readdirSync(BUILD_DIR).filter(f=>!f.endsWith('.backup')&&!f.endsWith('.old')).length:0;
      const bgDoneExit=BG_QUEUE.filter(t=>t.status==='done').length;
      if(uExit.requests>0){
        console.log('\n  '+dm('Session: '+uExit.requests+' req · '+uExit.total_tokens.toLocaleString()+' tokens · '+bldsExit+' builds'+(bgDoneExit?' · '+bgDoneExit+' bg tasks':'')));
      }
      reply='Goodbye, sir. Discipline plus Adaptation equals Inevitability.';
      console.log('  '+reply+'\n');await speakText(reply);process.exit(0);
    }
      reply='Restarting, sir.';console.log(`  ${reply}\n`);await speakText(reply);
      spawn(process.execPath,[SELF_PATH],{stdio:'inherit',env:{...process.env,GROQ_API_KEY:global.IMPEX_KEY}}).on('exit',c=>process.exit(c));
      process.exit(0);break;
    case 'stop':
      IS_STOPPED=true;reply='Stopped, sir.';console.log(`  ${reply}\n`);await speakText(reply);break;
    case 'clear':
      banner();
      if(VOICE_MODE)console.log(`  ${mg('🎙 VOICE')} ${gr('ON')}  ${dm('·')}  ${dm(VOICE_ENGINE)}\n`);
      console.log(`  ${gr('✓')} Online  ${dm('·')}  ${dm(process.cwd())}\n`);return;
    case 'reset':
      state.history=[];
      // Clear all task context to prevent bleed between unrelated conversations
      Object.assign(taskCtx,{lastAction:null,lastUrl:null,lastSite:null,lastContent:null,pendingTask:null,browserOpen:false});
      const m2=loadMemory();m2.history=[];saveMemory(m2);
      reply='Conversation and task context cleared, sir. Clean slate.';console.log(`  ${reply}\n`);await speakText(reply);break;
    case 'help':printHelp();await speakText('Here is what I can do, sir.');break;
    case 'openedit':
      execSync(`start notepad "${SELF_PATH}"`,{shell:'cmd.exe',stdio:'pipe'});
      reply='Opened in Notepad, sir. Save and say restart to apply.';
      console.log(`  ${reply}\n`);await speakText(reply);break;
    case 'listconvs':
      listConvs(); break;

    case 'showrelationship':{
      const rp = loadPersona();
      console.log('\n  '+b('Our Relationship:')+' '+dm('('+rp.sessions+' sessions)'));
      const tier = {formal:'🤝 Formal',natural:'🙂 Natural',familiar:'👊 Familiar',partner:'🔗 Partner'}[rp.style]||'?';
      console.log('  '+cy('Bond level: ')+tier+' '+dm('(intimacy: '+Math.round(rp.intimacy||0)+'/100)'));
      console.log('  '+cy('Streak:     ')+dm((rp.streak_days||0)+' consecutive days'));
      console.log('  '+cy('First met:  ')+dm(rp.first_seen?new Date(rp.first_seen).toLocaleDateString():'?'));
      if(rp.vocab&&rp.vocab.length) console.log('  '+cy('Your vocab: ')+dm(rp.vocab.slice(0,8).join(', ')));
      if(rp.milestones&&rp.milestones.length){
        console.log('  '+cy('Milestones:'));
        rp.milestones.slice(0,3).forEach(m=>console.log('   '+dm('• '+m.text+' ('+m.date+')')));
      }
      const nextTier = rp.intimacy<20?'Natural (20)':rp.intimacy<50?'Familiar (50)':rp.intimacy<75?'Partner (75)':'MAX';
      console.log('  '+dm('Next tier: '+nextTier+' — keep talking to me, sir.')+'\n');
      break;
    }

    case 'logmilestone':
      if(route.text){ logMilestone(route.text); console.log('  '+gr('✓')+' Milestone saved: '+dm(route.text)+'\n'); }
      break;

    case 'loadconv':{
      const num = route.num || parseInt((route.raw||'').replace(/[^0-9]/g,''))||1;
      loadConvById(num, state);
      break;
    }

    case 'newchat':
      state.history = [];
      state.convId  = null;
      _sysCache     = null;
      console.log('  '+gr('✓')+' New conversation started, sir.\n');
      break;

    case 'learningstats':
      showLearningStats(); break;

    case 'helpmcp':{
      const S2='  ';
      console.log('\n'+S2+b('MCP Commands (Model Context Protocol):')+'\n');
      console.log(S2+cy('── Getting Started ──────────────────────────────'));
      console.log(S2+'mcp                    '+dm('→ show connected servers'));
      console.log(S2+'mcp list               '+dm('→ all 15 available servers'));
      console.log(S2+'mcp add filesystem     '+dm('→ add from registry'));
      console.log(S2+'mcp connect filesystem '+dm('→ spawn NOW (no restart)'));
      console.log(S2+cy('── Configuration ─────────────────────────────────'));
      console.log(S2+'mcp env github GITHUB_PERSONAL_ACCESS_TOKEN=xxx');
      console.log(S2+'mcp env brave-search BRAVE_API_KEY=xxx');
      console.log(S2+'mcp disable filesystem '+dm('→ temporarily stop'));
      console.log(S2+'mcp remove filesystem  '+dm('→ delete from config'));
      console.log(S2+cy('── Usage ─────────────────────────────────────────'));
      console.log(S2+'mcp tools              '+dm('→ see all active tool names'));
      console.log(S2+dm('Once connected, just talk: "read my C:/notes.txt"'));
      console.log(S2+dm('IMPEX routes to the right MCP server automatically.')+'\n');
      break;
    }

    // ── MCP SERVER MANAGEMENT ───────────────────────────────────
    case 'mcp':
      switch(route.action){
        case 'list':
          mcpList(); break;
        case 'status':
          mcpStatus(); break;
        case 'tools':
          if(!MCP_TOOLS.length){ console.log('  '+dm('No MCP tools active. Connect servers first: "mcp list"\n')); break; }
          console.log('\n  '+b('Active MCP tools (')+cy(MCP_TOOLS.length)+b('):')+' \n');
          const byServer = {};
          MCP_TOOLS.forEach(t=>{ const s=t._mcpServer; if(!byServer[s]) byServer[s]=[]; byServer[s].push(t); });
          Object.entries(byServer).forEach(([srv,tools])=>{
            console.log('  '+cy('[')+gr('●')+cy('] ')+b(srv));
            tools.forEach(t=>console.log('  '+dm('  '+t._mcpToolName.padEnd(30))+yl(t.description?.substring(0,50)||'')));
            console.log('');
          });
          break;
        case 'add':
          mcpAddServer(route.id, route.env||{}); break;
        case 'connect':
          (async()=>{
            if(spin) spin.set('Connecting MCP: '+route.id+'...');
            // Make sure it's in config first; if not, auto-add from registry
            const cfgc=loadMcpCfg();
            if(!(cfgc.servers||[]).find(s=>s.id===route.id)){
              const reg=MCP_REGISTRY.find(r=>r.id===route.id);
              if(!reg){ console.log('  '+rd('Unknown: '+route.id+'. Say "mcp list".')+' \n'); return; }
              cfgc.servers=(cfgc.servers||[]);
              cfgc.servers.push({id:reg.id,package:reg.package,args:reg.args||[],env:{},enabled:true});
              saveMcpCfg(cfgc);
            }
            const cfgEntry=(loadMcpCfg().servers||[]).find(s=>s.id===route.id);
            try{
              console.log('  '+dm('Spawning '+cfgEntry.package+'...')+'\n');
              await mcpSpawn(cfgEntry);
              const t=MCP_SESSIONS[route.id]?.tools?.length||0;
              reply='MCP ['+route.id+'] connected — '+t+' tools ready.';
              console.log('  '+gr('✓')+' '+b(reply)+'\n');
              await speakText('MCP '+route.id+' connected, sir.');
            }catch(e){
              reply='MCP connect failed: '+e.message.substring(0,80);
              console.log('  '+rd('✗ '+reply)+'\n');
            }
          })();
          break;
        case 'disconnect':
          mcpDisconnect(route.id); break;
        case 'remove':
          mcpRemoveServer(route.id); break;
        case 'enable':
        case 'disable':{
          const cfge=loadMcpCfg();
          const srve=(cfge.servers||[]).find(s=>s.id===route.id);
          if(srve){ srve.enabled=(route.action==='enable'); saveMcpCfg(cfge); console.log('  '+gr('✓')+' '+route.id+' '+(srve.enabled?'enabled':'disabled')+'\n'); }
          else     { console.log('  '+rd('Not found: '+route.id)+'\n'); }
          break;
        }
        case 'env':
          if(route.env && Object.keys(route.env).length){
            Object.entries(route.env).forEach(([k,v])=>mcpSetEnv(route.id,k,v));
          } else { console.log('  '+dm('Usage: mcp env <server-id> KEY=value')+'\n'); }
          break;
        case 'install':
          (async()=>{
            const pkg = route.pkg;
            console.log('  '+dm('Installing: '+pkg+'...')+'\n');
            try{
              const out = execSync('npm install -g '+pkg, {encoding:'utf8',timeout:120000,shell:'cmd.exe'});
              console.log('  '+gr('✓')+' Installed: '+pkg+'\n');
            }catch(e){ console.log('  '+rd('✗ Install failed: '+e.message.substring(0,100))+'\n'); }
          })();
          break;
        default:
          mcpStatus(); break;
      }
      break;

    case 'listskills':{
      const sk = listSkills();
      if(!sk.length){
        console.log('\n  '+dm('No skills in memory yet.')+' '+dm('Run a deep research task to build them.')+'\n');
      } else {
        console.log('\n  '+b('Skill Memory ('+sk.length+' topics stored):')+'\n');
        sk.forEach(s=>{
          console.log('  '+cy('■')+' '+b(s.topic)+' '+dm('· used '+s.used+'x'));
          console.log('    '+dm(s.preview)+'\n');
        });
      }
      break;
    }

    case 'runbusiness':{
      // Run a business tool directly (no API round-trip for routing)
      const result=await runTool(route.tool,route.inp||{},null);
      spin && spin.stop && spin.stop();
      console.log('\n  '+bl('◆')+' '+b('IMPEX')+'\n');
      printMD(result);
      console.log('');
      if(VOICE_MODE) await speakText(result.split('\n')[0].substring(0,150));
      break;
    }

    case 'chatbotmode':
      CHATBOT_MODE=true; _sysCache=null;
      reply='Chatbot mode on, sir. Pure conversation — no tools, just us. Say "agent mode" to go back.';
      console.log('  '+mg('💬')+' '+reply+'\n');
      await speakText(reply); break;

    case 'addmodel':{
      // Interactive add: "add model grok" or "add model https://api.x.ai/v1 xai/grok-3 Bearer sk-xxx"
      const parts = route.raw.replace(/^(add model|add api|add custom model|new model|new api)\s*/i,'').trim().split(/\s+/);
      // Formats:
      //   add model <name>                   → guided setup
      //   add model <url> <model-id> <key>   → direct add
      const cfg7 = loadCfg();
      if(!cfg7.customModels) cfg7.customModels = [];
      if(parts.length >= 3){
        const [url, id, ...keyParts] = parts;
        const apiKey = keyParts.join(' ');
        const nm = { id, url, apiKey, label: id, enabled: true, added: new Date().toLocaleDateString() };
        cfg7.customModels = cfg7.customModels.filter(m=>m.id!==id);
        cfg7.customModels.push(nm);
        saveCfg(cfg7);
        _sysCache = null;
        reply = 'Model added: '+id+'. Say "models" to see it, sir.';
        console.log('  '+gr('✓')+' '+reply+'\n');
        await speakText(reply);
      } else {
        // Guided setup
        const name = parts[0]||'?';
        console.log('\n  '+b('Add Custom Model — '+(name||'new'))+' '+dm('(OpenAI-compatible APIs)')+'\n');
        console.log('  '+dm('Format: "add model <api-url> <model-id> <api-key>"')+'\n');
        console.log('  '+cy('Examples:'));
        console.log('  '+dm('"add model https://api.x.ai/v1 xai/grok-3 xai-YourKey"'));
        console.log('  '+dm('"add model https://api.openai.com/v1 gpt-4o sk-YourKey"'));
        console.log('  '+dm('"add model https://generativelanguage.googleapis.com/v1beta openai/gemini-2.5-flash YourKey"'));
        console.log('  '+dm('"add model https://api.anthropic.com/v1 claude-opus-4 sk-ant-YourKey"')+'\n');
        console.log('  '+yl('ℹ')+' '+dm('All APIs must be OpenAI-compatible (/v1/chat/completions format).')+' \n');
      }
      break;
    }
    case 'listcustom':{
      const cfg8 = loadCfg();
      const customs = cfg8.customModels||[];
      if(!customs.length){
        console.log('\n  '+dm('No custom models added yet.')+' '+dm('Say "add model" for setup guide.')+'\n');
      } else {
        console.log('\n  '+b('Custom Models ('+customs.length+'):')+'\n');
        customs.forEach(m=>{
          const status = m.enabled ? gr('✓ enabled') : rd('✗ disabled');
          console.log('  '+cy(m.id.padEnd(38))+' '+status+' '+dm(m.url.substring(0,40)));
          console.log('     '+dm('Added: '+m.added+'  Key: '+(m.apiKey?m.apiKey.substring(0,8)+'...':'none')));
        });
        console.log('  '+dm('\nSay "remove model <id>" to delete, or "use model <id>" to switch.')+'\n');
      }
      break;
    }
    case 'removemodel':{
      const id2 = route.raw.replace(/^(remove model|delete model)\s*/i,'').trim();
      const cfg9 = loadCfg();
      if(!cfg9.customModels) cfg9.customModels = [];
      const before = cfg9.customModels.length;
      cfg9.customModels = cfg9.customModels.filter(m=>m.id!==id2);
      saveCfg(cfg9);
      reply = cfg9.customModels.length < before ? 'Removed: '+id2 : 'Model not found: '+id2;
      console.log('  '+reply+'\n');
      break;
    }
    case 'agentmode':
      CHATBOT_MODE=false; _sysCache=null;
      reply='Agent mode restored, sir. All tools back online.';
      console.log('  '+gr('⚡')+' '+reply+'\n');
      await speakText(reply); break;

    case 'voiceon':
      // Two modes:
      // 1. voice on + mic: full two-way voice (speaks + listens)
      // 2. speak on: TTS only — IMPEX speaks responses, you still type
      if(VOICE_MODE && voiceActive){
        reply='Voice already active, sir.';
        console.log('  '+reply+'\n'); await speakText(reply); break;
      }
      await enableVoice();
      // Start voice loop only if Python+sounddevice are available (for mic input)
      // Otherwise: TTS-only mode — IMPEX speaks, user types
      if(VOICE_ENGINE==='edge-tts'||VOICE_ENGINE==='sapi'){
        let hasMic=false;
        try{ execSync('python -c "import sounddevice"',{stdio:'pipe',shell:'cmd.exe',timeout:3000}); hasMic=true; }catch{}
        if(hasMic){
          console.log('  '+dm('Mic available — voice loop starting. You can also still type.')+' \n');
          setTimeout(()=>voiceLoop(state),600);
        } else {
          console.log('  '+yl('ℹ')+' '+b('TTS-only mode')+' — '+dm('IMPEX will speak responses. You type commands normally.')+' \n');
          console.log('  '+dm('Install Python + sounddevice to enable microphone input.')+' \n');
        }
      }
      break;

    case 'setcreds':{
      saveCredentials(route.platform, route.creds);
      reply = 'Credentials saved for '+route.platform+', sir.';
      console.log('  '+gr('✓')+' '+reply+'\n');
      break;
    }
    case 'socialcontent':{
      const socialPrompt = 'Write a high-quality '+route.platform+' post about: '+(route.about||'Core CRM')+'.' +
        ' Style: Michael Haber, confident founder energy. No hashtag spam. Max 280 chars Twitter, 800 LinkedIn.';
      console.log('  '+dm('Drafting '+route.platform+' post...')+'\n');
      const pResp = await callGroq([{role:'user',content:socialPrompt}],
        'You write sharp, authentic social media content for founders.','llama-3.3-70b-versatile','action');
      const postText = pResp.choices?.[0]?.message?.content||'';
      console.log('\n  '+b('Draft post for '+route.platform+':')+'\n');
      console.log('  '+GY+'─'.repeat(54)+R);
      postText.split('\n').forEach(l2=>console.log('  '+l2));
      console.log('  '+GY+'─'.repeat(54)+R+'\n');
      console.log('  '+dm('Say "automate '+route.platform+' post" to publish, or copy above.')+'\n');
      break;
    }
    case 'setimagemodel':{
      const cfg_i = loadCfg();
      cfg_i.imageModel = route.model;
      saveCfg(cfg_i);
      const models_avail = 'flux (best), turbo (fastest), flux-realism, flux-anime, flux-3d';
      reply = 'Image model set to '+route.model+', sir. Available: '+models_avail;
      console.log('  '+gr('✓')+' '+reply+'\n');
      break;
    }
    case 'setpollinationstoken':{
      const cfg_i = loadCfg();
      cfg_i.pollinationsToken = route.token;
      saveCfg(cfg_i);
      reply = 'Pollinations token saved. Rate limit upgraded to 1 image/5s, sir.';
      console.log('  '+gr('✓')+' '+reply+'\n');
      break;
    }
    case 'setvoice':{
      const cfg6=loadCfg();
      cfg6.voiceId   = route.voice;
      cfg6.voiceRate = route.rate||'+5%';
      cfg6.voicePitch= route.pitch||'+0Hz';
      saveCfg(cfg6);
      _sysCache=null;
      reply='Voice set to '+route.voice+', sir.';
      console.log('  '+cy('🎙')+' '+reply+'\n');
      await speakText(reply);
      break;
    }

    case 'speakonly':
      // Enable TTS without starting mic loop
      VOICE_MODE=true;
      _sysCache=null; // invalidate sys prompt cache
      if(!VOICE_ENGINE||VOICE_ENGINE==='sapi'){
        try{execSync('python -m edge_tts --version',{stdio:'pipe',shell:'cmd.exe',timeout:3000}); VOICE_ENGINE='edge-tts';}
        catch{ VOICE_ENGINE='sapi'; }
      }
      reply='TTS mode on, sir. I will speak my responses. You type normally.';
      console.log('  '+reply+'\n');
      await speakText(reply);
      break;
    case 'voiceoff':
      VOICE_MODE=false; voiceActive=false; _sysCache=null;
      reply='Voice disabled, sir. Text mode restored.';
      console.log('  '+reply+'\n'); break;

    case 'setcreds':{
      saveCredentials(route.platform, route.creds);
      reply = 'Credentials saved for '+route.platform+', sir.';
      console.log('  '+gr('✓')+' '+reply+'\n');
      break;
    }
    // (duplicate removed)
    case 'setimagemodel':{
      const cfg_i = loadCfg();
      cfg_i.imageModel = route.model;
      saveCfg(cfg_i);
      const models_avail = 'flux (best), turbo (fastest), flux-realism, flux-anime, flux-3d';
      reply = 'Image model set to '+route.model+', sir. Available: '+models_avail;
      console.log('  '+gr('✓')+' '+reply+'\n');
      break;
    }
    case 'setpollinationstoken':{
      const cfg_i = loadCfg();
      cfg_i.pollinationsToken = route.token;
      saveCfg(cfg_i);
      reply = 'Pollinations token saved. Rate limit upgraded to 1 image/5s, sir.';
      console.log('  '+gr('✓')+' '+reply+'\n');
      break;
    }
    case 'setvoice':{
      const cfg6=loadCfg();
      cfg6.voiceId   = route.voice;
      cfg6.voiceRate = route.rate||'+5%';
      cfg6.voicePitch= route.pitch||'+0Hz';
      saveCfg(cfg6);
      _sysCache=null;
      reply='Voice set to '+route.voice+', sir.';
      console.log('  '+cy('🎙')+' '+reply+'\n');
      await speakText(reply);
      break;
    }

    case 'speakonly':
      VOICE_MODE=true;
      _sysCache=null; // invalidate sys prompt cache
      if(!VOICE_ENGINE||VOICE_ENGINE==='sapi'){
        try{execSync('python -m edge_tts --version',{stdio:'pipe',shell:'cmd.exe',timeout:3000}); VOICE_ENGINE='edge-tts';}
        catch{ VOICE_ENGINE='sapi'; }
      }
      reply='Speaking mode on, sir. I will speak my responses. You can type normally.';
      console.log('  '+reply+'\n');
      await speakText(reply);
      break;

    case 'listvoices':
      console.log('\n  '+b('Available voices, sir:')+' '+dm('(say "set voice X" to switch)')+'\n');
      [
        ['en-GB-RyanNeural',              '🇬🇧 British male — Jarvis quality (default)'],
        ['en-US-ChristopherNeural',       '🇺🇸 American male — deep, sophisticated'],
        ['en-US-GuyNeural',               '🇺🇸 American male — clear, news anchor style'],
        ['en-US-DavisNeural',             '🇺🇸 American male — expressive, casual'],
        ['en-US-EmmaMultilingualNeural',  '🇺🇸 American female — natural, clear'],
        ['en-US-AriaNeural',              '🇺🇸 American female — professional'],
        ['en-US-TonyNeural',              '🇺🇸 American male — confident'],
        ['en-AU-WilliamNeural',           '🇦🇺 Australian male — warm, friendly'],
      ].forEach(([v,d])=>{
        const cfg=loadCfg();
        const cur=(cfg.voiceId||'en-GB-RyanNeural')===v?' '+gr('← active'):'';
        console.log('  '+cy(v.padEnd(36))+dm(d)+cur);
      });
      console.log('\n  '+dm('Usage: "set voice ryan" · "set voice christopher" · "set voice emma"')+'\n');
      break;

    case 'listvoices_old':{
      console.log(`\n  ${b('Available voices, sir:')}\n`);
      const VMAP={ryan:{voice:'en-GB-RyanNeural',rate:'-8%',pitch:'-8Hz',desc:'British male — closest to Jarvis (default)'},
        british:{voice:'en-GB-RyanNeural',rate:'-8%',pitch:'-8Hz',desc:'British male'},
        christopher:{voice:'en-US-ChristopherNeural',rate:'-5%',pitch:'-5Hz',desc:'American, sophisticated'},
        american:{voice:'en-US-ChristopherNeural',rate:'-5%',pitch:'-5Hz',desc:'American male'},
        tony:{voice:'en-US-ChristopherNeural',rate:'-5%',pitch:'-5Hz',desc:'Tony Stark style'},
        guy:{voice:'en-US-GuyNeural',rate:'-3%',pitch:'0Hz',desc:'American male, warm'},
        eric:{voice:'en-US-EricNeural',rate:'-5%',pitch:'-6Hz',desc:'American, deep and steady'},
        deeper:{voice:'en-US-EricNeural',rate:'-8%',pitch:'-12Hz',desc:'Deepest available'},
        davis:{voice:'en-US-DavisNeural',rate:'-5%',pitch:'-5Hz',desc:'American, professional'},
        aria:{voice:'en-US-AriaNeural',rate:'0%',pitch:'0Hz',desc:'American female'},
        softer:{voice:'en-GB-RyanNeural',rate:'-12%',pitch:'-5Hz',desc:'Slower, quieter'},
      };
      Object.entries(VMAP).forEach(([k,v])=>console.log(`  ${cy(k.padEnd(16))} ${dm(v.desc)}`));
      console.log(`\n  Say: ${cy('"set voice ryan"')} or ${cy('"set voice deeper"')} etc.\n`);
      reply='Voice options displayed, sir.'; await speakText(reply); break;
    }

    case 'setcreds':{
      saveCredentials(route.platform, route.creds);
      reply = 'Credentials saved for '+route.platform+', sir.';
      console.log('  '+gr('✓')+' '+reply+'\n');
      break;
    }
    case 'setimagemodel':{
      const cfg_i = loadCfg();
      cfg_i.imageModel = route.model;
      saveCfg(cfg_i);
      const models_avail = 'flux (best), turbo (fastest), flux-realism, flux-anime, flux-3d';
      reply = 'Image model set to '+route.model+', sir. Available: '+models_avail;
      console.log('  '+gr('✓')+' '+reply+'\n');
      break;
    }
    case 'setpollinationstoken':{
      const cfg_i = loadCfg();
      cfg_i.pollinationsToken = route.token;
      saveCfg(cfg_i);
      reply = 'Pollinations token saved. Rate limit upgraded to 1 image/5s, sir.';
      console.log('  '+gr('✓')+' '+reply+'\n');
      break;
    }
    case 'setvoice':{
      const VMAP2={ryan:{voice:'en-GB-RyanNeural',rate:'-8%',pitch:'-8Hz'},
        british:{voice:'en-GB-RyanNeural',rate:'-8%',pitch:'-8Hz'},
        christopher:{voice:'en-US-ChristopherNeural',rate:'-5%',pitch:'-5Hz'},
        american:{voice:'en-US-ChristopherNeural',rate:'-5%',pitch:'-5Hz'},
        tony:{voice:'en-US-ChristopherNeural',rate:'-5%',pitch:'-5Hz'},
        guy:{voice:'en-US-GuyNeural',rate:'-3%',pitch:'0Hz'},
        eric:{voice:'en-US-EricNeural',rate:'-5%',pitch:'-6Hz'},
        deeper:{voice:'en-US-EricNeural',rate:'-8%',pitch:'-12Hz'},
        davis:{voice:'en-US-DavisNeural',rate:'-5%',pitch:'-5Hz'},
        aria:{voice:'en-US-AriaNeural',rate:'0%',pitch:'0Hz'},
        jenny:{voice:'en-US-JennyNeural',rate:'0%',pitch:'0Hz'},
        softer:{voice:'en-GB-RyanNeural',rate:'-12%',pitch:'-5Hz'},
      };
      const vsel=VMAP2[route.voice];
      if(!vsel){reply=`Unknown voice "${route.voice}", sir. Say "voices" to see options.`;console.log(`  ${reply}\n`);await speakText(reply);break;}
      // Save to config
      const cfg3=loadCfg(); cfg3.voiceId=vsel.voice; cfg3.voiceRate=vsel.rate; cfg3.voicePitch=vsel.pitch; saveCfg(cfg3);
      VOICE_ENGINE='edge-tts'; VOICE_MODE=true;
      reply=`Voice switched to ${route.voice}, sir. Testing now.`;
      console.log(`  ${reply}\n`);
      // Test the new voice
      const mp3t=path.join(TMP_DIR,'voice_switch_test.mp3');
      try{
        execSync('python -m edge_tts --voice '+vsel.voice+' --rate="'+vsel.rate+'" --pitch="'+vsel.pitch+'Hz" --text "Voice switched. Good evening, sir. I am ready to assist." --write-media "'+mp3t+'"',
          {timeout:15000,shell:'cmd.exe',stdio:'pipe'});
        playAudioFile(mp3t);
      }catch(e){await speakText(reply);}
      break;
    }
    case 'time':{
      const t=new Date().toLocaleTimeString('en-US',{hour:'2-digit',minute:'2-digit'});
      reply=`It is ${t}, sir.`;console.log(`  ${reply}\n`);await speakText(reply);break;
    }
    case 'date':{
      const d=new Date().toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',year:'numeric'});
      reply=`Today is ${d}, sir.`;console.log(`  ${reply}\n`);await speakText(reply);break;
    }
    case 'note':{
      let notes=[];try{notes=JSON.parse(fs.readFileSync(NOTES_FILE,'utf8'));}catch{}
      notes.push({text:route.content,time:new Date().toLocaleString()});
      fs.writeFileSync(NOTES_FILE,JSON.stringify(notes,null,2));
      reply='Noted, sir.';console.log(`  Noted: ${cy(route.content)}\n`);await speakText(reply);break;
    }
    case 'shownotes':{
      let notes=[];try{notes=JSON.parse(fs.readFileSync(NOTES_FILE,'utf8'));}catch{}
      if(!notes.length){reply='No notes yet, sir.';console.log(`  ${reply}\n`);await speakText(reply);break;}
      console.log(`  Your notes, sir:\n`);
      notes.slice(-10).forEach((n,i)=>{console.log(`  ${dm(i+1+'.')} ${b(n.text)}`);console.log(`     ${dm(n.time)}`);});
      console.log('');reply=`${notes.length} note${notes.length>1?'s':''} on file, sir.`;await speakText(reply);break;
    }
    case 'showbuilds':{
      if(!fs.existsSync(BUILD_DIR)){reply='Nothing built yet, sir.';console.log(`  ${reply}\n`);await speakText(reply);break;}
      const files=fs.readdirSync(BUILD_DIR).filter(f=>!f.endsWith('.backup'));
      if(!files.length){reply='No builds yet, sir.';console.log(`  ${reply}\n`);await speakText(reply);break;}
      console.log(`  Your builds, sir:\n`);
      files.forEach((f,i)=>{
        const fp=path.join(BUILD_DIR,f);const st=fs.statSync(fp);
        console.log(`  ${dm(i+1+'.')} ${cy(f)}  ${dm(st.mtime.toLocaleDateString())}`);
        if(f.endsWith('.html'))console.log(`     ${BD}${BL}file:///${fp.replace(/\\/g,'/')}${R}`);
      });
      console.log('');reply=`${files.length} build${files.length>1?'s':''} ready, sir.`;await speakText(reply);break;
    }
    case 'showcrons':{
      const crons=loadCrons();
      if(!crons.length){reply='No scheduled tasks, sir.';console.log(`  ${reply}\n`);await speakText(reply);break;}
      console.log(`  Scheduled tasks, sir:\n`);
      crons.forEach((c,i)=>console.log(`  ${dm(i+1+'.')} ${cy(c.name)}  ${dm(c.schedule)}  ${c.active?gr('active'):rd('paused')}`));
      console.log('');reply=`${crons.length} task${crons.length>1?'s':''} scheduled, sir.`;await speakText(reply);break;
    }
    case 'showmem':{
      const mem=loadMemory();
      if(!mem.facts?.length){reply='Memory is empty, sir.';console.log(`  ${reply}\n`);await speakText(reply);break;}
      console.log(`  What I know, sir:\n`);
      mem.facts.slice(0,20).forEach((f,i)=>console.log(`  ${dm(i+1+'.')} ${GY}${f}${R}`));
      console.log('');reply=`${mem.facts.length} facts stored, sir.`;await speakText(reply);break;
    }
    case 'openapp':{
      try{execSync(`start ${route.exe}`,{shell:'cmd.exe',stdio:'pipe'});}
      catch{try{execSync(`start "" "${route.exe}"`,{shell:'cmd.exe',stdio:'pipe'});}catch{}}
      reply=`Opening ${route.app}, sir.`;console.log(`  ${reply}\n`);await speakText(reply);break;
    }
    case 'openurl':{
      execSync(`start "" "${route.url}"`,{shell:'cmd.exe',stdio:'pipe'});
      taskCtx.lastUrl=route.url;taskCtx.lastSite=route.name;taskCtx.lastAction='opened_url';taskCtx.browserOpen=true;
      reply=`Opening ${route.name} in your browser, sir.`;console.log(`  ${reply}\n`);await speakText(reply);break;
    }
    case 'openappurl':{
      try{execSync(`start ${route.exe} "${route.url}"`,{shell:'cmd.exe',stdio:'pipe'});}
      catch{execSync(`start "" "${route.url}"`,{shell:'cmd.exe',stdio:'pipe'});}
      taskCtx.lastUrl=route.url;taskCtx.lastSite=route.site;taskCtx.lastAction='opened_url';taskCtx.browserOpen=true;
      reply=`Opening ${route.site} in ${route.app}, sir.`;console.log(`  ${reply}\n`);await speakText(reply);break;
    }
    case 'math':
      reply=`${route.expr} equals ${route.result}, sir.`;
      console.log(`  ${cy(route.expr)} = ${b(String(route.result))}\n`);await speakText(reply);break;
    case 'installpw':
      console.log(`  ${yl('⚙')} Installing Playwright...\n`);
      try{
        execSync('npm install -g playwright',{timeout:120000,shell:'cmd.exe',stdio:'pipe'});
        execSync('playwright install chromium',{timeout:120000,shell:'cmd.exe',stdio:'pipe'});
        reply='Playwright installed, sir. Full browser automation is now available.';
      }catch(e){reply='Playwright install failed. Try running npm install -g playwright manually, sir.';}
      console.log(`  ${reply}\n`);await speakText(reply);break;
  }
}


// ─── HELP ───
function printHelp(){
  const S='  ';
  const col=(label,ex)=>console.log(S+label.padEnd(26)+dm(ex));
  const mcH=loadMcpCfg(); const mcHn=(mcH.servers||[]).filter(s=>s.enabled).length;
  console.log('\n'+S+b('IMPEX v6.0')+' '+cy('◆')+' '+dm(Object.keys(GROQ_MODELS).length+' Groq models · 18 built-in tools'+(mcHn?' · '+mcHn+' MCP servers':' · MCP ready'))+'  '+dm('Say "help mcp" for MCP-specific commands')+'');
  console.log(S+dm('─'.repeat(56))+'');

  console.log(S+cy('── BUILD & CREATE ──────────────────────────────'));
  col('🌐 Website (1-page)',   '"build me a landing page for Core CRM"');
  col('🌐 SaaS / Multi-page', '"build a SaaS site for Core CRM with pricing, dashboard, login"');
  col('💻 Code',              '"write a Python script that scrapes X and saves to CSV"');
  col('🎨 Image',             '"generate an image of a futuristic NYC skyline"');
  col('🎬 Video',             '"generate a video of a product launch"');
  col('🔲 QR Code',           '"generate a QR code for corecrm.io"');

  console.log(S+cy('── COMPUTER CONTROL ────────────────────────────'));
  col('🚀 Open app',          '"open chrome / spotify / vscode / discord"');
  col('🔗 Open site',         '"open gmail / linkedin / core crm / twitter"');
  col('📸 Screenshot',        '"take a screenshot"');
  col('🔊 Volume',            '"set volume to 50"');
  col('📋 Clipboard',         '"copy [text] to clipboard" · "save clipboard"');
  col('🖥 Processes',         '"what\'s using the most memory" · "kill chrome"');
  col('📁 Files',             '"what\'s in my downloads" · "find file named invoice"');
  col('📦 Zip/Unzip',         '"zip the folder at C:/path"');

  console.log(S+cy('── BUSINESS OS ─────────────────────────────────'));
  col('📋 Daily brief',       '"brief" — priorities, tasks, notes for today');
  col('📊 Status',            '"status" — full business snapshot');
  col('✅ Tasks',             '"tasks" · "add task X" · "complete task X"');
  col('👤 CRM Contacts',      '"contacts" · "add contact John at Acme"');
  col('🧠 Analyze idea',      '"analyze [idea]" — Haber Rule + FLERDS verdict');
  col('⏰ Automation',        '"every morning remind me to check metrics"');

  console.log(S+cy('── RESEARCH & KNOWLEDGE ─────────────────────────'));
  col('🔬 Deep research',     '"research marketing techniques according to Steve Jobs"');
  col('🔬 Deep research',     '"research the best SaaS pricing strategies" — saves to memory');
  col('📚 Use knowledge',     'Next session: "write a post" uses stored research automatically');
  col('📚 List skills',       '"skills" — see all stored research topics');
  col('📚 Recall skill',      '"recall marketing techniques" — get stored research');

  console.log(S+cy('── INFORMATION ─────────────────────────────────'));
  col('🔍 Web search',        '"search for latest AI funding news"');
  col('🌤 Weather',           '"weather in New York"');
  col('📈 Stocks / Crypto',   '"stock price AAPL" · "price of BTC"');
  col('📰 News',              '"news on AI" · "latest on Core CRM competitors"');
  col('🌐 Translate',         '"translate hello to Spanish / Hebrew / French"');
  col('🌐 IP / Network',      '"what\'s my IP" · "wifi info"');

  console.log(S+cy('── MEMORY & NOTES ──────────────────────────────'));
  col('🧠 Memory',            '"memory" — all stored facts');
  col('📚 Skills',            '"skills" — all stored research and learned knowledge');
  col('📝 Notes',             '"note: call Haim at 3pm" · "notes"');
  col('💾 Remember',          '"remember that X" — saves to permanent facts');

  console.log(S+cy('── VOICE ───────────────────────────────────────'));
  col('🎙 Full voice',        '"voice on" — speak + listen (needs Python+edge-tts)');
  col('🔊 TTS only',          '"speak" — IMPEX talks, you type normally');
  col('🔇 Voice off',         '"voice off" — back to silent text mode');
  col('⚡ Interrupt speech',  'Type anything — stops speech instantly');
  col('🎭 Set voice',         '"set voice ryan" — British Jarvis (default)');
  col('🎭 Other voices',      '"set voice christopher" (deep US) · "set voice guy"');
  col('🏎 Voice speed',       '"set voice fast" or "set voice slow"');
  col('🎵 Voice pitch',       '"set voice high" adjusts pitch up');
  col('🔊 Voices list',       '"voices" — see all available voices');

  console.log(S+cy('── CONTROL ─────────────────────────────────────'));
  col('💬 Chat mode',         '"chatbot" — pure conversation, no tools');
  col('⚡ Agent mode',        '"agent mode" — full tools restored');
  col('⛔ Stop',              '"stop" — cancels current task immediately');
  col('📜 History',           '"history" — see recent saved conversations');
  col('📂 Load conversation', '"load conversation 3" — resume a past chat');
  col('🆕 New chat',          '"new chat" — start fresh conversation');
  col('🔄 Restart',           '"restart" — reload after self-edits');
  col('🔃 Reset',             '"reset" — clear conversation context');
  col('🤖 Models',            '"models" — all Groq models with TPM/RPD limits');
  col('🤖 Switch model',      '"use model 70b / gpt / kimi / fast / best"');
  col('📊 Tokens',            '"tokens" — session usage stats');
  col('👋 Exit',              '"exit" or "bye" — shows session summary');

  console.log(S+cy('── CUSTOM APIS & MODELS ────────────────────────'));
  col('➕ Add model',         '"add model" — guided setup for any OpenAI-compatible API');
  col('➕ Direct add',        '"add model <url> <model-id> <api-key>"');
  col('📋 List custom',       '"custom models" — see added models');
  col('🗑 Remove model',      '"remove model <id>" — delete custom model');
  col('',                     'Works with: Grok, GPT-4o, Gemini, Claude API, Ollama, LM Studio...');

  console.log(S+cy('── MCP SERVERS (Model Context Protocol) ────────'));
  col('⬡ List servers',      '"mcp list" — all 14 available MCP servers');
  col('⬡ Status',            '"mcp status" or "mcp" — what is connected');
  col('⬡ Add server',        '"mcp add filesystem" — add from registry');
  col('⬡ Connect',           '"mcp connect filesystem" — spawn server now');
  col('⬡ Disconnect',        '"mcp disconnect filesystem"');
  col('⬡ Set env var',       '"mcp env github GITHUB_PERSONAL_ACCESS_TOKEN=xxx"');
  col('⬡ Active tools',      '"mcp tools" — see all tools from connected servers');
  col('',                     'Servers: filesystem|desktop-commander|fetch|git|github|sqlite|');
  col('',                     '         puppeteer|brave-search|memory|slack|stripe|postgres...');
  console.log('');
}

// ─── VOICE LOOP — redesigned: type while IMPEX talks ───────────
let voiceActive = false;

async function voiceLoop(state){
  if(voiceActive){ return; }
  voiceActive = true;

  // KEY DESIGN: voiceLoop only handles MICROPHONE input.
  // Keyboard input is ALWAYS available via the readline handler.
  // Both can run simultaneously — you can type while IMPEX speaks.
  // Typing a message INTERRUPTS current speech immediately.

  process.stdout.write('\n');

  while(VOICE_MODE){
    // Don't listen while IMPEX is generating/speaking — avoids echo
    if(IS_SPEAKING){
      await delay(200);
      continue;
    }

    // Small cooldown after speech ends
    await delay(500);
    if(!VOICE_MODE) break;

    // Show mic indicator — stays on one line, doesn't block terminal
    process.stdout.write('\r  '+mg('🎙')+' '+GY+'Listening... say something or type normally'+R+'  ');

    const heard = await listenOnce(6);

    // Clear the listening line
    process.stdout.write('\r\x1b[K');

    if(!heard || heard.trim().length < 2) continue;
    if(!VOICE_MODE) break;

    // Stop any speech in progress — mic input takes priority
    stopSpeaking();

    console.log('  '+mg('🎙')+' '+b('You:')+' '+heard);

    // Process exactly like keyboard input
    const local = localRoute(heard.trim());
    if(local) await execLocal(local, state);
    else      await runAgentTask(heard.trim(), state, true);

    await delay(300);
  }

  voiceActive = false;
  process.stdout.write('\r\x1b[K');
  console.log('  '+dm('Voice loop stopped. You can still use keyboard.')+'\n');
}

// ─── UTILS ───

// ─── BANNER ───
function banner(){
  console.clear();
  // Gold/cyan gradient effect for terminal
  const L1='\x1b[38;5;220m', L2='\x1b[38;5;214m', L3='\x1b[38;5;208m';
  console.log(`
  ${BD}${L1} ██╗███╗   ███╗██████╗ ███████╗██╗  ██╗${R}
  ${BD}${L1} ██║████╗ ████║██╔══██╗██╔════╝╚██╗██╔╝${R}
  ${BD}${L2} ██║██╔████╔██║██████╔╝█████╗   ╚███╔╝ ${R}
  ${BD}${L2} ██║██║╚██╔╝██║██╔═══╝ ██╔══╝   ██╔██╗ ${R}
  ${BD}${L3} ██║██║ ╚═╝ ██║██║     ███████╗██╔╝ ██╗${R}
  ${BD}${L3} ╚═╝╚═╝     ╚═╝╚═╝     ╚══════╝╚═╝  ╚═╝${R}

  ${b('Intelligent Model for Process EXecution')}  ${dm('v6.0 · MCP enabled')}
  ${dm('Type anything · Say "help" for all commands · "voice on" to speak')}
`);}

class Spinner{
  constructor(t=''){this.t=t;this.f=['⠋','⠙','⠹','⠸','⠼','⠴','⠦','⠧','⠇','⠏'];this.i=0;this.iv=null;this.on=false;}
  start(){if(this.on)return this;this.on=true;process.stdout.write('\x1b[?25l');this.iv=setInterval(()=>{if(!this.on)return;process.stdout.write(`\r  ${BL}${this.f[this.i++%10]}${R} ${GY}${this.t}${R}   `);},80);return this;}
  set(t){this.t=t;}
  stop(m=''){if(!this.on)return;this.on=false;clearInterval(this.iv);process.stdout.write('\r\x1b[K\x1b[?25h');if(m)console.log(m);}
}

// ─── SETUP ───
async function setup(rl){
  console.log(`  ${yl('⚡')} ${b('Initial setup, sir.')}\n`);
  console.log(`  ${dm('Get free API key: https://console.groq.com/keys')}\n`);
  return new Promise(r=>{
    process.stdout.write(`  Paste Groq key (gsk_...): `);
    rl.once('line',k=>{
      const key=k.trim();
      if(!key.startsWith('gsk_')){console.log(`\n  ${rd('✕')} Invalid key.\n`);process.exit(1);}
      global.IMPEX_KEY=key;saveCfg({groqKey:key});
      console.log(`\n  ${gr('✓')} Saved. Online, sir.\n`);r();
    });
  });
}

// ─── MAIN ───
async function main(){
  banner();
  seedMemory();
  const _persona = touchRelationship();
  // Auto-connect enabled MCP servers
  mcpAutoConnect().catch(e=>log('MCP auto-connect error: '+e.message));

  const cfg=loadCfg();
  if(cfg.groqKey)global.IMPEX_KEY=cfg.groqKey;
  else if(process.env.GROQ_API_KEY)global.IMPEX_KEY=process.env.GROQ_API_KEY;

  const rl=readline.createInterface({input:process.stdin,output:process.stdout,terminal:true});
  // Enable up-arrow command history
  if(rl.history) rl.history = [];
  const rlHistFile = path.join(BASE_DIR,'history.json');
  try{
    const saved=JSON.parse(fs.readFileSync(rlHistFile,'utf8'));
    if(Array.isArray(saved)&&rl.history){ rl.history.push(...saved.slice(0,50)); }
  }catch{}
  const saveRlHistory=()=>{
    if(rl.history) try{fs.writeFileSync(rlHistFile,JSON.stringify(rl.history.slice(0,100)));}catch{}
  };
  process.on('exit',saveRlHistory);
  if(!global.IMPEX_KEY)await setup(rl);

  const h=new Date().getHours();
  // Quick startup health check
  process.stdout.write(`  ${dm('Checking API...')} `);
  try{
    await fetchJSON('https://api.groq.com/openai/v1/models').catch(()=>null);
    console.log(gr('online'));
  }catch{ console.log(yl('check connection')); }
  const _mcfg = loadMcpCfg();
  const _mcpEnabled = (_mcfg.servers||[]).filter(s=>s.enabled).length;
  const mem2 = loadMemory();
  const persona2 = loadPersona();
  const tierLabel = {formal:'Formal',natural:'Natural',familiar:'Familiar',partner:'Partner'}[persona2.style||'formal']||'—';
  console.log(`  ${gr('\u2713')} ${b('Online')}  ${dm('\u00b7')}  ${dm('Memory:')}${cy(mem2.facts.length+' facts')}  ${dm('\u00b7')}  ${dm('Bond:')}${cy(tierLabel)}  ${dm('\u00b7')}  ${dm('MCP:')}${_mcpEnabled?cy(_mcpEnabled+' servers'):dm('none')}`);
  console.log(`  ${bl('◆')} ${b('IMPEX')}\n`);
  const _p2 = loadPersona();
  const greet = getAdaptiveGreeting(_p2);
  console.log(`  ${cy('◆')} ${b(greet)}`);

  // Show quick-start only on first few sessions
  if((_p2.sessions||0) <= 3){
    console.log('');
    console.log(`  ${dm('Quick start:')}`);
    console.log(`    ${bl('▸')} ${dm('Just talk:')}     ${cy('"build a website for Core CRM"')}`);
    console.log(`    ${bl('▸')} ${dm('Research:')}      ${cy('"research best pricing strategies"')}`);
    console.log(`    ${bl('▸')} ${dm('Run code:')}      ${cy('"write a Python email scraper and run it"')}`);
    console.log(`    ${bl('▸')} ${dm('Voice mode:')}    ${cy('"voice on"')}  ${dm('(needs Python + edge-tts)')}`);
    console.log(`    ${bl('▸')} ${dm('MCP servers:')}   ${cy('"mcp list"')}  ${dm('→ "mcp add filesystem"')}`);
    console.log(`    ${bl('▸')} ${dm('All commands:')}  ${cy('"help"')}`);
  }
  console.log('');

  const savedMem=loadMemory();
  // Conversation history NEVER persists across sessions — fresh start every time.
  // Long-term facts (memory) are kept. Chat is ephemeral by design.
  const state={history:[]};
  // Clear any stale history from previous session
  if(savedMem.history && savedMem.history.length>0){
    savedMem.history=[];
    saveMemory(savedMem);
    log('Cleared stale conversation history from previous session');
  }
  // Restore model preference if saved
  const savedCfg=loadCfg();
  if(savedCfg.modelOverride && GROQ_MODELS[savedCfg.modelOverride]){
    CURRENT_MODEL_OVERRIDE = savedCfg.modelOverride;
    console.log(`  ${dm('Model:')} ${cy(savedCfg.modelOverride)}`);
  }
  startCrons(state);

  const prompt=()=>process.stdout.write(`  ${CHATBOT_MODE?mg('💬'):VOICE_MODE?mg('🎙'):bl('▸')} `);
  prompt();

  // Store rl in state so safeguard confirm dialogs can use it
  state._rl = rl;

  rl.on('line',async raw=>{
    const t=raw.trim();
    if(!t){prompt();return;}
    // Any keyboard input immediately stops current speech
    if(IS_SPEAKING) stopSpeaking();
    const local=localRoute(t);
    if(local){
      await execLocal(local,state);
      prompt();return;
    }
    IS_STOPPED=false;
    await runAgentTask(t,state,true);
    prompt();
  });

  rl.on('close',()=>{
    // Clear conversation history when terminal closes
    try{
      const m=loadMemory(); m.history=[]; saveMemory(m);
    }catch{}
    console.log(`\n\n  ${bl('◆')} ${b('IMPEX')} — ${dm('Discipline + Adaptation = Inevitability.')}\n`);
    process.exit(0);
  });
  process.on('SIGINT',()=>{
    if(IS_STOPPED){
      try{const m=loadMemory();m.history=[];saveMemory(m);}catch{}
      console.log(`\n\n  ${bl('◆')} Goodbye.\n`);
      process.exit(0);
    }
    IS_STOPPED=true;
    console.log(`\n  ${yl('⚡')} Stopped. Say "exit" to quit.\n`);
    prompt();
  });
}

main().catch(e=>{console.error(rd('Fatal: ')+e.message);log('Fatal: '+e.stack);});
