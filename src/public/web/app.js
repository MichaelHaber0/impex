const el = (id) => document.getElementById(id);
const modes = [...document.querySelectorAll('input[name="mode"]')];
let pending;
let busy = false;
let signupAvailable = false;

async function api(path, body) {
  const response = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'IMPEX is temporarily unavailable.');
  return result;
}

function mode(value) { for (const input of modes) input.checked = input.value === value; }
function approval(id) { pending = id; el('approval').hidden = !id; }

function append(role, text) {
  const item = document.createElement('div');
  item.className = `turn ${role}`;
  const name = document.createElement('strong');
  name.textContent = role === 'user' ? 'You' : 'IMPEX';
  item.append(name, document.createTextNode(text));
  const history = el('history');
  history.append(item);
  history.scrollTop = history.scrollHeight;
}

async function refresh() {
  try {
    const result = await api('/api/bootstrap');
    signupAvailable = result.signup;
    el('download').hidden = !result.download;
    el('send-code').disabled = !result.signup;
    el('auth-status').textContent = result.signup ? '' : 'Signup is waiting for verified email delivery and a configured WhatsApp sender.';
    el('account').hidden = !result.account;
    el('marketing').hidden = Boolean(result.account);
    el('workflow-link').hidden = Boolean(result.account);
    el('signin').hidden = Boolean(result.account);
    el('enroll').hidden = !result.needsEnrollment || !result.signup;
    el('cancel-enrollment').hidden = !result.account;
    el('history').replaceChildren();
    approval(result.account?.pending ?? null);
    if (result.account) {
      mode(result.account.mode);
      for (const { role, text } of result.account.messages) append(role, text);
    }
  } catch (error) { el('auth-status').textContent = error.message; }
}

function resetSignIn() {
  el('phone-form').hidden = false;
  el('code-form').hidden = true;
  el('activation-form').hidden = true;
  el('open-whatsapp').removeAttribute('href');
  el('code').value = '';
  el('auth-status').textContent = '';
}

el('phone-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const number = el('phone').value.trim().replace(/[\s()-]/g, '');
  if (!/^\+[1-9]\d{6,14}$/.test(number)) { el('auth-status').textContent = 'Enter your number starting with + and the country code.'; return; }
  el('send-code').disabled = true;
  try {
    await api('/api/signup', { email: el('email').value.trim(), phone: number, consent: el('consent').checked });
    el('phone-form').hidden = true;
    el('code-form').hidden = false;
    el('code').focus();
    el('auth-status').textContent = 'Check your inbox for a code that expires in 10 minutes.';
  } catch (error) { el('auth-status').textContent = error.message; }
  finally { el('send-code').disabled = !signupAvailable; }
});

el('change-number').addEventListener('click', resetSignIn);
el('restart-activation').addEventListener('click', resetSignIn);
el('code-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const controls = [...el('code-form').querySelectorAll('input,button')];
  controls.forEach((control) => { control.disabled = true; });
  try {
    const result = await api('/api/verify', { code: el('code').value.trim() });
    el('code').value = '';
    el('open-whatsapp').href = result.whatsappUrl;
    el('code-form').hidden = true;
    el('activation-form').hidden = false;
    el('auth-status').textContent = 'Your email is verified. Open WhatsApp within 10 minutes to link your number.';
    el('open-whatsapp').focus();
  }
  catch (error) { el('auth-status').textContent = error.message; }
  finally { controls.forEach((control) => { control.disabled = false; }); }
});

el('activation-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.submitter;
  if (button) button.disabled = true;
  try {
    const result = await api('/api/activate', {});
    if (!result.active) {
      el('auth-status').textContent = 'Activation is pending. Send the prefilled message from the number you entered, then check again.';
      return;
    }
    resetSignIn();
    await refresh();
  } catch (error) { el('auth-status').textContent = error.message; }
  finally { if (button) button.disabled = false; }
});

el('enroll').addEventListener('click', () => {
  resetSignIn();
  el('account').hidden = true;
  el('signin').hidden = false;
  el('email').focus();
});
el('cancel-enrollment').addEventListener('click', async () => { resetSignIn(); await refresh(); });

async function send(path, body, display) {
  if (busy) return;
  busy = true;
  const controls = [...el('account').querySelectorAll('button,input')];
  controls.forEach((control) => { control.disabled = true; });
  el('chat-status').textContent = 'Working…';
  try {
    const request = path === '/api/chat' ? { ...body, requestId: crypto.randomUUID() } : body;
    const result = await api(path, request).catch((error) => {
      if (path === '/api/chat' && error instanceof TypeError) return api(path, request);
      throw error;
    });
    if (result.mode === null) { el('message').value = ''; await refresh(); el('auth-status').textContent = result.reply; return; }
    if (body.text === '/new') el('history').replaceChildren();
    if (display) { append('user', display); el('message').value = ''; }
    append('assistant', result.reply);
    mode(result.mode);
    approval(result.pending);
    el('chat-status').textContent = '';
  } catch (error) { await refresh(); el('chat-status').textContent = error.message; }
  finally { busy = false; controls.forEach((control) => { control.disabled = false; }); }
}

for (const input of modes) input.addEventListener('change', () => send('/api/mode', { mode: input.value }));
el('chat-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const text = el('message').value.trim();
  if (text) send('/api/chat', { text }, text);
});
el('approve').addEventListener('click', () => send('/api/chat', { text: `/approve ${pending}` }));
el('deny').addEventListener('click', () => send('/api/chat', { text: `/deny ${pending}` }));
el('new-chat').addEventListener('click', () => send('/api/chat', { text: '/new' }));
el('disconnect-whatsapp').addEventListener('click', async () => {
  const button = el('disconnect-whatsapp');
  button.disabled = true;
  try { await api('/api/disconnect-whatsapp', {}); el('chat-status').textContent = 'WhatsApp disconnected.'; }
  catch (error) { el('chat-status').textContent = error.message; }
  finally { button.disabled = false; }
});
el('delete').addEventListener('click', () => { if (confirm('Permanently delete your IMPEX account, notes, and conversation?')) send('/api/chat', { text: '/delete-account confirm' }); });
el('logout').addEventListener('click', async () => {
  try { await api('/api/logout', {}); el('message').value = ''; await refresh(); }
  catch (error) { el('chat-status').textContent = error.message; }
});

const scenarios = {
  inbox: {
    objective: 'Find the customer messages that need a reply.',
    steps: [['Review incoming messages', 'Read'], ['Group issues by priority', 'Organized'], ['Suggest replies for review', 'Awaiting review']],
  },
  planning: {
    objective: 'Turn next week’s priorities into a work plan.',
    steps: [['Collect the priorities', 'Read'], ['Order the work by dependency', 'Organized'], ['Review the proposed plan', 'Awaiting review']],
  },
  followup: {
    objective: 'Prepare a follow-up for a pending quote.',
    steps: [['Review the quote and conversation', 'Read'], ['Draft a follow-up', 'Drafted'], ['Wait for approval before sending', 'Awaiting review']],
  },
};

for (const button of document.querySelectorAll('[data-scenario]')) {
  button.addEventListener('click', () => {
    const scenario = scenarios[button.dataset.scenario];
    if (!scenario) return;
    for (const option of document.querySelectorAll('[data-scenario]')) option.setAttribute('aria-pressed', String(option === button));
    el('scenario-objective').textContent = scenario.objective;
    el('scenario-steps').replaceChildren(...scenario.steps.map(([label, status], index) => {
      const item = document.createElement('li');
      const marker = document.createElement('span');
      marker.className = `step-marker ${index < 2 ? 'complete' : 'waiting'}`;
      marker.setAttribute('aria-hidden', 'true');
      const content = document.createElement('div');
      const state = document.createElement('small');
      state.textContent = status;
      content.append(document.createTextNode(label), state);
      item.append(marker, content);
      return item;
    }));
  });
}

await refresh();
