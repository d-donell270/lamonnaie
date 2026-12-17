/* LaMonnaie — personal money app. All data stays on this device (localStorage). */
(() => {
'use strict';

const STORE_KEY = 'lamonnaie.v1';
const VERSION = '1.0 (step 1)';
const LOCK_AFTER_MS = 60 * 1000;

/* ---------- helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-5);
const money = (cents, o = {}) => {
  const neg = cents < 0, v = Math.abs(cents) / 100;
  const whole = o.whole && Number.isInteger(v);
  const s = v.toLocaleString('en-US', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 });
  return (neg ? '−' : (o.sign ? '+' : '')) + '$' + s;
};
const toCents = (str) => { const n = parseFloat(String(str).replace(/[^0-9.]/g, '')); return Number.isFinite(n) ? Math.round(n * 100) : 0; };
const centsToInput = (c) => (c ? (c / 100).toFixed(2).replace(/\.00$/, '') : '');
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const parseYmd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const today = () => ymd(new Date());
const monthOf = (s) => s.slice(0, 7);
const monthName = (key, withYear) => parseYmd(key + '-01').toLocaleDateString('en-US', withYear ? { month: 'long', year: 'numeric' } : { month: 'long' });
const shiftMonth = (key, n) => { const d = parseYmd(key + '-01'); d.setMonth(d.getMonth() + n); return monthOf(ymd(d)); };
const niceDate = (s) => {
  const t = today(); if (s === t) return 'Today';
  const y = new Date(); y.setDate(y.getDate() - 1); if (s === ymd(y)) return 'Yesterday';
  return parseYmd(s).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
};
const rand = (n) => crypto.getRandomValues(new Uint8Array(n));
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/* ---------- default data ---------- */
const PALETTE = ['#0071E3', '#34C759', '#FF9F0A', '#AF52DE', '#5AC8FA', '#FF375F', '#5856D6', '#30B0C7', '#A2845E', '#FFCC00', '#FF6482', '#64D2FF', '#8E8E93', '#636366'];
const DEFAULT_CATS = [
  ['Home', '#0071E3', ['Rent/Mortgage', 'Electric', 'Gas/Heat', 'Water/Sewer', 'Trash', 'Wi-Fi', "Renter's/Home insurance", 'Repairs', 'Furniture', 'Household supplies'], true],
  ['Food', '#34C759', ['Groceries', 'Eating out', 'Coffee & snacks', 'Delivery'], true],
  ['Car', '#FF9F0A', ['Car payment', 'Fuel', 'Car insurance', 'Car service', 'Registration', 'Parking & tolls', 'Car wash'], true],
  ['Girlfriend', '#AF52DE', ['Dates', 'Food & drinks', 'Gifts', 'Birthdays & anniversaries', 'Trips & getaways', 'Shared expenses'], true],
  ['Transport', '#5AC8FA', ['Rideshare', 'Public transit'], false],
  ['Phone & Subscriptions', '#5856D6', ['Phone bill', 'Streaming', 'Music', 'Cloud storage', 'Apps', 'Memberships'], true],
  ['Health', '#FF375F', ['Health insurance', 'Doctor/Dental/Vision', 'Prescriptions', 'Gym'], false],
  ['Personal', '#30B0C7', ['Clothing', 'Haircuts & grooming', 'Toiletries', 'Laundry'], true],
  ['Debt', '#8E8E93', ['Credit card', 'Student loan', 'Personal loan'], false],
  ['Fun', '#FFCC00', ['Entertainment', 'Food & drinks', 'Hobbies', 'Travel', 'Events'], true],
  ['Giving', '#FF6482', ['Gifts', 'Donations/Tithe'], false],
  ['Education', '#64D2FF', ['Courses', 'Books'], false],
  ['Pets', '#A2845E', ['Pet food', 'Vet', 'Pet supplies'], false],
  ['Family', '#636366', ['Childcare', 'School', 'Allowance'], false],
  ['Other', '#636366', ['Bank fees', 'Unexpected'], true]
];
const INCOME_SOURCES = ['Paycheck', 'Side job', 'Refund', 'Gift', 'Cash back', 'Other'];

function freshState() {
  return {
    v: 1, setupDone: false, createdAt: today(),
    profile: { name: '' }, sec: null, faceId: null, theme: 'system',
    pay: { amount: 0, anchor: '', posted: [] },
    cats: DEFAULT_CATS.map(([name, color, subs, on]) => ({ id: uid(), name, color, on, custom: false,
      subs: subs.map((s) => ({ id: uid(), name: s, on: true, budget: 0, custom: false })) })),
    txns: [], adj: {}
  };
}

/* ---------- storage ---------- */
let S;
function load() {
  try { const raw = localStorage.getItem(STORE_KEY); S = raw ? JSON.parse(raw) : freshState(); }
  catch (e) { S = freshState(); }
}
function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(S)); }
  catch (e) { toast('Could not save. Storage may be full.'); }
}
try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) {}

/* ---------- lookups & money math ---------- */
const catById = (id) => S.cats.find((c) => c.id === id);
const subById = (cat, id) => cat && cat.subs.find((s) => s.id === id);
const findSub = (subId) => { for (const c of S.cats) { const s = c.subs.find((x) => x.id === subId); if (s) return [c, s]; } return [null, null]; };
const activeCats = () => S.cats.filter((c) => c.on);
const subBudget = (sub, m) => sub.budget + ((S.adj[m] && S.adj[m][sub.id]) || 0);
const spentIn = (m, pred) => S.txns.reduce((t, x) => (x.type === 'expense' && monthOf(x.date) === m && pred(x) ? t + x.amount : t), 0);
const incomeIn = (m) => S.txns.reduce((t, x) => (x.type === 'income' && monthOf(x.date) === m ? t + x.amount : t), 0);
function catSummary(cat, m) {
  const subs = cat.subs.filter((s) => s.on || spentIn(m, (x) => x.subId === s.id) > 0);
  const rows = subs.map((s) => { const b = s.on ? subBudget(s, m) : 0; const sp = spentIn(m, (x) => x.subId === s.id); return { sub: s, budget: b, spent: sp, left: b - sp }; });
  const budget = rows.reduce((t, r) => t + r.budget, 0);
  const spent = spentIn(m, (x) => x.catId === cat.id);
  return { cat, rows, budget, spent, left: budget - spent };
}
function monthSummary(m) {
  const cats = S.cats.filter((c) => c.on || spentIn(m, (x) => x.catId === c.id) > 0).map((c) => catSummary(c, m));
  const budget = cats.reduce((t, c) => t + c.budget, 0);
  const spent = cats.reduce((t, c) => t + c.spent, 0);
  return { cats, budget, spent, left: budget - spent };
}

/* ---------- paychecks: every other Wednesday from the anchor date ---------- */
function paydaysBetween(fromYmd, toYmd) {
  const out = []; if (!S.pay.anchor) return out;
  const d = parseYmd(S.pay.anchor); const end = parseYmd(toYmd); const start = parseYmd(fromYmd);
  while (d <= end) { if (d >= start) out.push(ymd(d)); d.setDate(d.getDate() + 14); }
  return out;
}
function nextPayday() {
  if (!S.pay.anchor) return null;
  const d = parseYmd(S.pay.anchor); const t = parseYmd(today());
  while (d < t) d.setDate(d.getDate() + 14);
  return ymd(d);
}
function postPaychecks() {
  if (!S.pay.amount || !S.pay.anchor) return 0;
  let n = 0;
  for (const day of paydaysBetween(S.pay.anchor, today())) {
    if (S.pay.posted.includes(day)) continue;
    S.pay.posted.push(day);
    S.txns.push({ id: uid(), type: 'income', amount: S.pay.amount, source: 'Paycheck', date: day, note: 'Automatic', auto: true, at: Date.now() });
    n++;
  }
  if (n) save();
  return n;
}

/* ---------- security: passcode (PBKDF2) + Face ID (device passkey) ---------- */
async function hashPin(pin, saltB64, iter) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(saltB64), iterations: iter }, key, 256);
  return b64(bits);
}
async function setPin(pin) { const salt = b64(rand(16)); const iter = 150000; S.sec = { salt, iter, hash: await hashPin(pin, salt, iter) }; save(); }
async function checkPin(pin) { return S.sec && (await hashPin(pin, S.sec.salt, S.sec.iter)) === S.sec.hash; }
async function faceIdAvailable() {
  try { return !!(window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()); } catch (e) { return false; }
}
async function faceIdRegister() {
  const cred = await navigator.credentials.create({ publicKey: {
    challenge: rand(32), rp: { name: 'LaMonnaie' },
    user: { id: rand(16), name: 'lamonnaie', displayName: (S.profile.name || 'Me') + ' · LaMonnaie' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
    timeout: 60000, attestation: 'none' } });
  S.faceId = { id: b64(cred.rawId) }; save();
}
async function faceIdCheck() {
  const res = await navigator.credentials.get({ publicKey: {
    challenge: rand(32), userVerification: 'required', timeout: 60000,
    allowCredentials: [{ type: 'public-key', id: unb64(S.faceId.id), transports: ['internal', 'hybrid'] }] } });
  return !!res;
}

/* ---------- UI state ---------- */
const ui = {
  view: 'lock', unlocked: false, tab: 'home', budgetMonth: monthOf(today()), open: {}, hiddenAt: 0,
  pin: '', pinBad: false, pinFails: 0, pinLockUntil: 0,
  setup: { step: 0, pin1: '', pin: '', openCat: null },
  sheet: null
};
let faceOk = false;

/* ---------- icons ---------- */
const I = {
  home: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg>',
  budget: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M21 12A9 9 0 1 1 12 3v9z"/><path d="M15 3.5A9 9 0 0 1 20.5 9H15z"/></svg>',
  bank: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10h18L12 4z"/><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 21h18"/></svg>',
  settings: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/></svg>',
  plus: '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  face: '<svg width="52" height="52" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><path d="M9 9.5v1M15 9.5v1M12 9.5v3.5h-1M9.5 15.5c1.4 1.2 3.6 1.2 5 0"/></svg>',
  logo: '<svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10h18L12 4z"/><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 21h18"/></svg>',
  back: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>',
  fwd: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>'
};

/* ---------- toast ---------- */
let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

/* ---------- render root ---------- */
function applyTheme() { document.documentElement.dataset.theme = S.theme || 'system'; }
function render() {
  applyTheme();
  const app = $('#app');
  if (!S.setupDone) app.innerHTML = renderSetup();
  else if (!ui.unlocked) app.innerHTML = renderLock();
  else app.innerHTML = renderTab() + renderTabbar();
  afterRender();
}
function afterRender() {
  document.querySelectorAll('[data-count]').forEach((el) => {
    const target = Number(el.dataset.count); if (el.dataset.done) return; el.dataset.done = '1';
    const t0 = performance.now(), dur = 700;
    const step = (t) => { const p = Math.min(1, (t - t0) / dur); const e = 1 - Math.pow(1 - p, 3); el.textContent = money(Math.round(target * e)); if (p < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
  const am = document.getElementById('d-amount'); if (am) sizeAmount(am);
  const af = document.querySelector('[data-autofocus]'); if (af && !af.dataset.focused) { af.dataset.focused = '1'; setTimeout(() => af.focus(), 60); }
}

/* ---------- keypad (shared by lock, setup, change passcode) ---------- */
function keypad(prefix) {
  const k = (v, label, cls = '') => `<button class="key ${cls}" data-act="${prefix}-key" data-v="${v}" aria-label="${label || v}">${label || v}</button>`;
  return `<div class="keypad">${[1,2,3,4,5,6,7,8,9].map((n) => k(n)).join('')}<span></span>${k(0)}${k('del', 'Delete', 'ghost')}</div>`;
}
const dots = (n, bad) => `<div class="pin-dots ${bad ? 'bad' : ''}" aria-label="${n} of 6 digits">${[0,1,2,3,4,5].map((i) => `<span class="${i < n ? 'on' : ''}"></span>`).join('')}</div>`;

/* ---------- lock screen ---------- */
function renderLock() {
  const waiting = ui.pinLockUntil > Date.now();
  return `<div class="lock">
    <div class="app-icon rise">${I.logo}</div>
    <p class="sub rise" style="margin-top:22px">Welcome back${S.profile.name ? ', ' + esc(S.profile.name) : ''}</p>
    <h1 class="title rise" style="font-size:30px">LaMonnaie</h1>
    ${dots(ui.pin.length, ui.pinBad)}
    <p class="sub" style="min-height:20px;margin-bottom:14px">${waiting ? 'Too many tries. Wait 30 seconds.' : (ui.pinBad ? 'Wrong passcode' : 'Enter passcode')}</p>
    ${keypad('lock')}
    ${S.faceId && faceOk ? `<button class="btn" style="margin-top:26px;max-width:320px" data-act="faceid-unlock">Unlock with Face ID</button>` : ''}
  </div>`;
}
async function lockKey(v) {
  if (ui.pinLockUntil > Date.now()) return;
  ui.pinBad = false;
  if (v === 'del') ui.pin = ui.pin.slice(0, -1); else if (ui.pin.length < 6) ui.pin += v;
  render();
  if (ui.pin.length === 6) {
    const ok = await checkPin(ui.pin);
    if (ok) return unlock();
    ui.pin = ''; ui.pinBad = true; ui.pinFails++;
    if (ui.pinFails >= 5) { ui.pinFails = 0; ui.pinLockUntil = Date.now() + 30000; setTimeout(render, 30100); }
    if (navigator.vibrate) navigator.vibrate(120);
    render();
  }
}
function unlock() {
  ui.unlocked = true; ui.pin = ''; ui.pinBad = false; ui.pinFails = 0;
  const n = postPaychecks();
  render();
  if (n) toast(`${n === 1 ? 'Paycheck' : n + ' paychecks'} added: ${money(S.pay.amount * n, { sign: true })}`);
}
async function faceUnlock() {
  try { if (await faceIdCheck()) unlock(); }
  catch (e) { toast('Face ID didn’t work. Use your passcode.'); }
}

/* ---------- setup wizard ---------- */
const SETUP_STEPS = 7;
function renderSetup() {
  const st = ui.setup; const step = st.step;
  const bar = step > 0 ? `<div class="steps">${Array.from({ length: SETUP_STEPS }, (_, i) => `<span class="${i < step ? 'on' : ''}"></span>`).join('')}</div>` : '';
  const back = step > 0 ? `<button class="link-btn" data-act="setup-back" style="align-self:flex-start;display:inline-flex;align-items:center;gap:2px">${I.back}Back</button>` : '';
  let body = '';
  if (step === 0) {
    body = `<div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:14px">
      <div class="app-icon rise">${I.logo}</div>
      <h1 class="title rise">Welcome to LaMonnaie</h1>
      <p class="sub rise" style="font-size:16px;max-width:320px">Your budget, your savings, your rules. Everything stays on this iPhone. No bank connection, no account online.</p>
    </div>
    <button class="btn" data-act="setup-next">Get started</button>`;
  } else if (step === 1) {
    body = `<h1 class="title rise">What should we call you?</h1>
      <label class="field rise">Your name<input class="input" id="f-name" value="${esc(S.profile.name)}" placeholder="First name" autocomplete="given-name" data-autofocus></label>
      <div style="flex:1"></div><button class="btn" data-act="setup-name">Continue</button>`;
  } else if (step === 2) {
    const confirming = !!st.pin1;
    body = `<div style="text-align:center;display:flex;flex-direction:column;align-items:center">
      <h1 class="title rise" style="font-size:28px">${confirming ? 'Enter it again' : 'Create a passcode'}</h1>
      <p class="sub" style="margin-top:6px">${confirming ? 'Just to be sure.' : '6 digits. You’ll use it when Face ID can’t.'}</p>
      ${dots(st.pin.length, ui.pinBad)}
      <p class="sub" style="min-height:20px;margin-bottom:10px">${ui.pinBad ? 'They didn’t match. Try again.' : ''}</p>
      ${keypad('setup')}</div>`;
  } else if (step === 3) {
    body = `<div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:14px">
      <div style="width:96px;height:96px;border-radius:28px;background:var(--card);box-shadow:var(--shadow);display:flex;align-items:center;justify-content:center;color:var(--accent);animation:pulse 2.4s ease-in-out infinite">${I.face}</div>
      <h1 class="title" style="font-size:28px">Unlock with Face ID</h1>
      <p class="sub" style="max-width:320px;font-size:15px">${faceOk ? 'Open LaMonnaie with a glance. Your iPhone saves a passkey for it, and your passcode still works as a backup.' : 'Face ID isn’t available here. Once the app is installed on your iPhone, turn it on in Settings.'}</p>
    </div>
    ${faceOk ? `<button class="btn" data-act="setup-faceid">Turn on Face ID</button>` : ''}
    <button class="link-btn" data-act="setup-next" style="align-self:center">${faceOk ? 'Not now' : 'Continue'}</button>`;
  } else if (step === 4) {
    const nextWed = (() => { const d = new Date(); while (d.getDay() !== 3) d.setDate(d.getDate() - 1); return ymd(d); })();
    body = `<h1 class="title rise">Your paycheck</h1>
      <p class="sub rise" style="font-size:15px">It’s added as income automatically every other Wednesday.</p>
      <div class="card rise" style="display:flex;flex-direction:column;gap:14px">
        <label class="field">Take-home amount<input class="input num" id="f-pay" inputmode="decimal" placeholder="$0.00" value="${esc(centsToInput(S.pay.amount))}"></label>
        <label class="field">Date of one recent payday<input class="input" id="f-anchor" type="date" value="${esc(S.pay.anchor || nextWed)}"></label>
        <p class="small sub">Pick a real payday so the app can count every other Wednesday from it.</p>
      </div>
      <div style="flex:1"></div>
      <button class="btn" data-act="setup-pay">Continue</button>
      <button class="link-btn" data-act="setup-next" style="align-self:center">Skip for now</button>`;
  } else if (step === 5) {
    body = `<h1 class="title rise">Pick your categories</h1>
      <p class="sub rise" style="font-size:15px">Switch on what you use. Tap a name to choose its subcategories.</p>
      ${categoryEditor()}
      <button class="btn" data-act="setup-next" style="margin-top:6px">Continue</button>`;
  } else if (step === 6) {
    body = `<h1 class="title rise">Monthly budgets</h1>
      <p class="sub rise" style="font-size:15px">How much for each, per month? Leave a box empty for $0. You can change these anytime in Settings.</p>
      ${budgetEditor()}
      <button class="btn" data-act="setup-next" style="margin-top:6px">Continue</button>`;
  } else {
    const m = monthSummary(monthOf(today()));
    body = `<div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:14px">
      <div style="width:84px;height:84px;border-radius:42px;background:#34C759;display:flex;align-items:center;justify-content:center;box-shadow:0 12px 28px rgba(52,199,89,.35)" class="rise"><svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="#FFF" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div>
      <h1 class="title rise">You’re all set${S.profile.name ? ', ' + esc(S.profile.name) : ''}</h1>
      <p class="sub rise" style="font-size:15px;max-width:320px">Monthly budget: <b class="num">${money(m.budget)}</b>${S.pay.amount ? `<br>Paycheck: <b class="num">${money(S.pay.amount)}</b> every other Wednesday` : ''}</p>
    </div>
    <button class="btn" data-act="setup-finish">Open LaMonnaie</button>`;
  }
  return `<div class="screen plain">${bar}${back}${body}</div>`;
}

/* category editor (setup + settings) */
function categoryEditor() {
  const open = ui.setup.openCat;
  return `<div class="card tight">${S.cats.map((c) => {
    const isOpen = open === c.id && c.on;
    const onCount = c.subs.filter((s) => s.on).length;
    return `<div style="border-top:0.5px solid var(--line)">
      <div class="list-row" style="border:0">
        <span class="dot" style="background:${c.color}"></span>
        <button class="grow" data-act="cat-open" data-id="${c.id}" style="border:0;background:none;text-align:left;padding:6px 0;min-height:44px">
          <span style="display:block;font-size:16px;font-weight:600">${esc(c.name)}</span>
          <span class="small sub">${c.on ? onCount + ' of ' + c.subs.length + ' on · ' + (isOpen ? 'tap to close' : 'tap to edit') : 'Off'}</span>
        </button>
        <button class="switch" role="switch" aria-checked="${c.on}" aria-label="${esc(c.name)}" data-act="cat-toggle" data-id="${c.id}"><span></span></button>
      </div>
      ${isOpen ? `<div style="padding:0 16px 12px 38px;display:flex;flex-direction:column;gap:2px">
        ${c.subs.map((s) => `<div class="between" style="min-height:44px"><span style="font-size:15px">${esc(s.name)}</span>
          <span class="row">${s.custom ? `<button class="link-btn small" data-act="sub-del" data-cat="${c.id}" data-id="${s.id}" style="color:var(--red);font-size:14px">Remove</button>` : ''}
          <button class="switch" role="switch" aria-checked="${s.on}" aria-label="${esc(s.name)}" data-act="sub-toggle" data-cat="${c.id}" data-id="${s.id}"><span></span></button></span></div>`).join('')}
        <div class="row" style="margin-top:6px"><input class="input" id="new-sub-${c.id}" placeholder="New subcategory" style="height:44px;font-size:16px"><button class="btn small" style="width:auto;padding:0 16px" data-act="sub-add" data-cat="${c.id}">Add</button></div>
        ${c.custom ? `<button class="link-btn" data-act="cat-del" data-id="${c.id}" style="color:var(--red);align-self:flex-start">Delete this category</button>` : ''}
      </div>` : ''}
    </div>`;
  }).join('')}
    <div class="row" style="padding:12px 16px;border-top:0.5px solid var(--line)"><input class="input" id="new-cat" placeholder="New category" style="height:44px;font-size:16px"><button class="btn small" style="width:auto;padding:0 16px" data-act="cat-add">Add</button></div>
  </div>`;
}
function budgetEditor() {
  const cats = activeCats();
  if (!cats.length) return '<div class="card empty">Switch on at least one category first.</div>';
  const total = cats.reduce((t, c) => t + c.subs.filter((s) => s.on).reduce((a, s) => a + s.budget, 0), 0);
  return `<div class="card" style="display:flex;justify-content:space-between;align-items:baseline"><span class="sub">Total per month</span><b class="num" id="budget-total" style="font-size:22px">${money(total)}</b></div>
  ${cats.map((c) => `<div class="card tight">
    <div class="row" style="padding:14px 16px 6px"><span class="dot" style="background:${c.color}"></span><b>${esc(c.name)}</b></div>
    ${c.subs.filter((s) => s.on).map((s) => `<label class="list-row" style="min-height:50px"><span class="grow" style="font-size:15px">${esc(s.name)}</span>
      <input class="mini-money num" inputmode="decimal" placeholder="$0" value="${esc(centsToInput(s.budget))}" data-in="budget" data-cat="${c.id}" data-id="${s.id}" aria-label="${esc(c.name + ' ' + s.name)} budget"></label>`).join('')}
  </div>`).join('')}`;
}

/* ---------- main tabs ---------- */
function renderTabbar() {
  const t = (id, label, icon) => `<button class="tab ${ui.tab === id ? 'on' : ''}" data-act="tab" data-id="${id}" aria-label="${label}">${icon}${label}</button>`;
  return `<nav class="tabbar" aria-label="Main">${t('home', 'Home', I.home)}${t('budget', 'Budget', I.budget)}
    <button class="tab-add" data-act="add" aria-label="Add expense">${I.plus}</button>${t('savings', 'Savings', I.bank)}${t('settings', 'Settings', I.settings)}</nav>`;
}
function renderTab() {
  if (ui.tab === 'budget') return renderBudget();
  if (ui.tab === 'savings') return renderSavings();
  if (ui.tab === 'settings') return renderSettings();
  return renderHome();
}

function txnRow(x) {
  if (x.type === 'income') {
    return `<button class="list-row" data-act="edit" data-id="${x.id}" style="padding-left:0;padding-right:0">
      <span class="txn-icon" style="color:var(--green)">$</span>
      <span class="grow"><span style="display:block;font-size:15px;font-weight:500">${esc(x.note && !x.auto ? x.note : x.source)}</span><span class="small sub">Income · ${niceDate(x.date)}</span></span>
      <span class="num" style="font-weight:600;color:var(--green)">${money(x.amount, { sign: true })}</span></button>`;
  }
  const c = catById(x.catId), s = subById(c, x.subId);
  return `<button class="list-row" data-act="edit" data-id="${x.id}" style="padding-left:0;padding-right:0">
    <span class="txn-icon" style="color:${c ? c.color : 'var(--sub)'}">${esc((c ? c.name : '?').charAt(0))}</span>
    <span class="grow"><span style="display:block;font-size:15px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(x.note || (s ? s.name : 'Expense'))}</span><span class="small sub">${esc(c ? c.name : 'Deleted')} · ${esc(s ? s.name : '')} · ${niceDate(x.date)}</span></span>
    <span class="num" style="font-weight:600">${money(-x.amount)}</span></button>`;
}
const sortTxns = (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.at || 0) - (a.at || 0));

function renderHome() {
  const m = monthOf(today()); const sum = monthSummary(m);
  const pct = sum.budget ? Math.min(100, Math.round(sum.spent / sum.budget * 100)) : 0;
  const np = nextPayday();
  const recent = S.txns.slice().sort(sortTxns).slice(0, 8);
  const hour = new Date().getHours();
  const hello = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const cats = sum.cats.filter((c) => c.budget || c.spent);
  return `<main class="screen">
    <div class="rise between" style="align-items:flex-end"><div>
      <p class="eyebrow">${esc(hello)}${S.profile.name ? ', ' + esc(S.profile.name) : ''}</p>
      <h1 class="title">${monthName(m)}</h1></div></div>
    <section class="card rise">
      <p class="sub">Left to spend this month</p>
      <p class="big num" style="margin:4px 0 14px;color:${sum.left < 0 ? 'var(--red)' : 'inherit'}" data-count="${sum.left}">${money(sum.left)}</p>
      <div class="bar thick"><span class="bar-fill" style="width:${pct}%;background:${sum.left < 0 ? 'var(--red)' : 'var(--accent)'}"></span></div>
      <div class="between small sub" style="margin-top:8px"><span class="num">${money(sum.spent)} spent</span><span class="num">of ${money(sum.budget)}</span></div>
      ${sum.budget === 0 ? `<button class="link-btn" data-act="goto-budgets" style="margin-top:6px;padding:0">Set your monthly budgets ›</button>` : ''}
    </section>
    <div class="grid2 rise">
      <div class="card" style="padding:16px"><p class="small sub">Next payday</p>
        ${np ? `<p style="font-size:17px;font-weight:600;margin-top:4px">${niceDate(np)}</p><p class="num" style="font-weight:600;color:var(--green);margin-top:2px">${money(S.pay.amount, { sign: true })}</p>`
             : `<button class="link-btn" data-act="goto-pay" style="padding:0">Set paycheck ›</button>`}</div>
      <div class="card" style="padding:16px"><p class="small sub">Income in ${monthName(m)}</p>
        <p class="num" style="font-size:17px;font-weight:600;margin-top:4px">${money(incomeIn(m))}</p>
        <p class="small sub" style="margin-top:2px">Spent ${money(sum.spent, { whole: true })}</p></div>
    </div>
    <section class="card rise" style="padding-bottom:6px">
      <div class="between" style="margin-bottom:4px"><h2 class="h2">Categories</h2><button class="link-btn" data-act="tab" data-id="budget">See all</button></div>
      ${cats.length ? cats.map((c) => { const p = c.budget ? Math.min(100, Math.round(c.spent / c.budget * 100)) : (c.spent ? 100 : 0); const over = c.left < 0;
        return `<button class="sub-row" data-act="open-cat" data-id="${c.cat.id}" style="display:block;padding:10px 0 14px">
          <span class="between" style="font-size:15px;margin-bottom:8px"><span style="font-weight:600">${esc(c.cat.name)}</span><span class="num" style="color:${over ? 'var(--red)' : 'var(--sub)'}">${over ? money(-c.left) + ' over' : money(c.left) + ' left'}</span></span>
          <span class="bar" style="display:block;height:6px"><span class="bar-fill" style="width:${p}%;background:${over ? 'var(--red)' : c.cat.color}"></span></span></button>`; }).join('')
        : `<p class="empty">No budgets yet.</p>`}
    </section>
    <section class="card rise">
      <h2 class="h2" style="margin-bottom:4px">Recent</h2>
      ${recent.length ? recent.map(txnRow).join('') : `<p class="empty">Nothing yet. Tap <b>＋</b> to add your first expense.</p>`}
    </section>
  </main>`;
}

function renderBudget() {
  const m = ui.budgetMonth; const sum = monthSummary(m);
  return `<main class="screen">
    <div class="between rise"><h1 class="title">Budget</h1>
      <div class="row" style="gap:2px;background:var(--track);border-radius:999px;padding:2px">
        <button class="icon-btn" style="background:none;width:40px;height:36px" data-act="month" data-n="-1" aria-label="Previous month">${I.back}</button>
        <span style="font-size:14px;font-weight:600;min-width:74px;text-align:center">${parseYmd(m + '-01').toLocaleDateString('en-US', { month: 'short', year: m.slice(0, 4) === today().slice(0, 4) ? undefined : '2-digit' })}</span>
        <button class="icon-btn" style="background:none;width:40px;height:36px" data-act="month" data-n="1" aria-label="Next month">${I.fwd}</button></div></div>
    <div class="card grid3 rise" style="padding:16px">
      <div><p class="small sub">Budget</p><p class="num" style="font-size:17px;font-weight:700;margin-top:2px">${money(sum.budget, { whole: true })}</p></div>
      <div><p class="small sub">Spent</p><p class="num" style="font-size:17px;font-weight:700;margin-top:2px">${money(sum.spent, { whole: true })}</p></div>
      <div><p class="small sub">Left</p><p class="num" style="font-size:17px;font-weight:700;margin-top:2px;color:${sum.left < 0 ? 'var(--red)' : 'var(--green)'}">${money(sum.left, { whole: true })}</p></div>
    </div>
    <p class="small sub" style="margin:0 4px">Tap a category to open it. Tap a line to see its expenses.</p>
    ${sum.cats.map((c) => { const open = !!ui.open[c.cat.id]; const p = c.budget ? Math.min(100, Math.round(c.spent / c.budget * 100)) : (c.spent ? 100 : 0); const over = c.left < 0;
      return `<section class="card tight rise">
        <button data-act="toggle-cat" data-id="${c.cat.id}" aria-expanded="${open}" style="width:100%;border:0;background:none;text-align:left;padding:16px;display:flex;flex-direction:column;gap:10px">
          <span class="row" style="width:100%"><span class="dot" style="background:${c.cat.color}"></span><span class="grow" style="font-size:17px;font-weight:600">${esc(c.cat.name)}</span>
            <span class="num small" style="color:${over ? 'var(--red)' : 'var(--sub)'};font-size:14px">${over ? money(-c.left) + ' over' : money(c.left) + ' left'}</span>
            <span class="sub" style="display:inline-block;transition:transform .3s;transform:rotate(${open ? 90 : 0}deg)">›</span></span>
          <span class="bar" style="display:block;width:100%;height:6px"><span class="bar-fill" style="width:${p}%;background:${over ? 'var(--red)' : c.cat.color}"></span></span>
        </button>
        ${open ? `<div style="padding:0 16px 8px;animation:fade .3s both">
          <div class="btable head"><span>Item</span><span class="r">Budget</span><span class="r">Spent</span><span class="r">Left</span></div>
          ${c.rows.map((r) => `<button class="sub-row btable" data-act="sub-txns" data-id="${r.sub.id}">
            <span style="font-weight:500">${esc(r.sub.name)}</span><span class="r sub num">${money(r.budget, { whole: true })}</span><span class="r sub num">${money(r.spent, { whole: true })}</span>
            <span class="r num" style="font-weight:600;color:${r.left < 0 ? 'var(--red)' : 'var(--text)'}">${money(r.left, { whole: true })}</span></button>`).join('')}
        </div>` : ''}
      </section>`; }).join('') || '<div class="card empty">No categories switched on. Go to Settings › Categories.</div>'}
  </main>`;
}

function renderSavings() {
  return `<main class="screen">
    <h1 class="title rise">Savings</h1>
    <section class="hero rise"><p class="sub">Coming in step 2</p>
      <p style="font-size:24px;font-weight:700;margin-top:6px">HYSA, Roth IRA & Fidelity</p>
      <p class="sub" style="margin-top:8px;font-size:15px;line-height:1.45">Your HYSA split into buckets, single totals for your Roth IRA and Fidelity, and the month-end close-out that moves leftovers into the right bucket.</p></section>
  </main>`;
}

function renderSettings() {
  const themeBtn = (id, label) => {
    const sw = id === 'system' ? 'linear-gradient(135deg,#F5F5F7 50%,#000 50%)' : id === 'dark' ? '#000' : '#F5F5F7';
    const card = id === 'system' ? 'rgba(142,142,147,.55)' : id === 'dark' ? '#2C2C2E' : '#FFF';
    const ink = id === 'system' ? '#8E8E93' : id === 'dark' ? '#F5F5F7' : '#1D1D1F';
    const on = (S.theme || 'system') === id;
    return `<button role="radio" aria-checked="${on}" data-act="theme" data-id="${id}" style="border:2px solid ${on ? 'var(--accent)' : 'transparent'};border-radius:14px;background:transparent;padding:8px 6px 10px;display:flex;flex-direction:column;align-items:center;gap:8px;transition:border-color .25s">
      <span style="width:56px;height:72px;border-radius:10px;background:${sw};box-shadow:inset 0 0 0 1px rgba(127,127,127,.3);display:flex;flex-direction:column;gap:5px;padding:8px 7px">
        <span style="height:8px;width:60%;border-radius:4px;background:${ink}"></span><span style="height:16px;border-radius:5px;background:${card}"></span><span style="height:16px;border-radius:5px;background:${card}"></span></span>
      <span style="font-size:14px;font-weight:600">${label}</span></button>`;
  };
  const row = (tile, color, label, value, act) => `<button class="list-row" data-act="${act}"><span class="tile" style="background:${color}">${tile}</span><span class="grow" style="font-size:16px">${label}</span><span class="sub num" style="font-size:15px">${value}</span><span class="chev" aria-hidden="true">›</span></button>`;
  const budgetTotal = activeCats().reduce((t, c) => t + c.subs.filter((s) => s.on).reduce((a, s) => a + s.budget, 0), 0);
  return `<main class="screen" style="gap:6px">
    <h1 class="title rise" style="margin-bottom:6px">Settings</h1>
    <div class="rise"><p class="group-label">Appearance</p>
      <div class="card" style="padding:12px"><div role="radiogroup" aria-label="Theme" class="grid3">${themeBtn('system', 'System')}${themeBtn('light', 'Light')}${themeBtn('dark', 'Dark')}</div>
      <p class="small sub" style="margin:10px 4px 0">${(S.theme || 'system') === 'system' ? 'Matches your iPhone’s light or dark setting.' : 'Always ' + S.theme + ', whatever your iPhone is set to.'}</p></div></div>
    <div class="rise"><p class="group-label">Profile & security</p><div class="card tight">
      ${row('A', '#636366', 'Name', esc(S.profile.name || 'Add'), 'edit-name')}
      <div class="list-row"><span class="tile" style="background:#1A7F37">ID</span><span class="grow" style="font-size:16px">Unlock with Face ID</span>
        <button class="switch" role="switch" aria-checked="${!!S.faceId}" aria-label="Unlock with Face ID" data-act="faceid-toggle"><span></span></button></div>
      ${row('#', '#636366', 'Passcode', 'Change', 'change-pin')}
      ${row('⏻', '#636366', 'Lock now', '', 'lock-now')}
    </div></div>
    <div class="rise"><p class="group-label">Money</p><div class="card tight">
      ${row('$', '#1A7F37', 'Paycheck', S.pay.amount ? money(S.pay.amount, { whole: true }) + ' · biweekly' : 'Set up', 'edit-pay')}
      ${row('C', '#0071E3', 'Categories', activeCats().length + ' on', 'edit-cats')}
      ${row('B', '#B25000', 'Monthly budgets', money(budgetTotal, { whole: true }), 'edit-budgets')}
    </div></div>
    <div class="rise"><p class="group-label">Data</p><div class="card tight">
      <div class="list-row"><span class="tile" style="background:#0071E3">↑</span><span class="grow" style="font-size:16px">Back up & restore</span><span class="sub" style="font-size:14px">Step 2</span></div>
      <button class="list-row" data-act="erase"><span class="tile" style="background:#D70015">!</span><span class="grow" style="font-size:16px;color:var(--red)">Erase everything</span></button>
    </div></div>
    <p class="small sub" style="text-align:center;margin-top:14px">Everything stays on this iPhone. No bank connection.<br>LaMonnaie ${VERSION}</p>
  </main>`;
}

/* ---------- sheets ---------- */
function openSheet(kind, data = {}) { ui.sheet = { kind, ...data }; renderSheet(true); }
function closeSheet() {
  const sh = $('.sheet'); if (!sh) { ui.sheet = null; return; }
  sh.classList.add('closing'); $('.dim') && ($('.dim').style.opacity = '0');
  setTimeout(() => { ui.sheet = null; $('#sheet-root').innerHTML = ''; }, 220);
}
function renderSheet(fresh) {
  const root = $('#sheet-root'); const s = ui.sheet; if (!s) { root.innerHTML = ''; return; }
  let html = '';
  if (s.kind === 'add') html = sheetAdd();
  else if (s.kind === 'name') html = sheetName();
  else if (s.kind === 'pay') html = sheetPay();
  else if (s.kind === 'cats') html = sheetCats();
  else if (s.kind === 'budgets') html = sheetBudgets();
  else if (s.kind === 'pin') html = sheetPin();
  else if (s.kind === 'erase') html = sheetErase();
  else if (s.kind === 'subtx') html = sheetSubTx();
  if (fresh || !$('.sheet', root)) root.innerHTML = `<div class="dim" data-act="sheet-close"></div><div class="sheet" role="dialog" aria-modal="true">${html}</div>`;
  else { const sh = $('.sheet', root); const top = sh.scrollTop; sh.innerHTML = html; sh.scrollTop = top; }
  afterRender();
}
const sheetHead = (title, left = 'Cancel', right = '') => `<div class="grabber"></div><div class="between"><button class="link-btn" data-act="sheet-close" style="min-width:64px;text-align:left">${left}</button><h2 style="font-size:17px;font-weight:600;text-align:center">${title}</h2><span style="min-width:64px;text-align:right">${right}</span></div>`;

/* add / edit expense */
function newDraft(type = 'expense') {
  const cats = activeCats(); const last = S.txns.filter((x) => x.type === 'expense').sort(sortTxns)[0];
  const cat = (last && catById(last.catId) && catById(last.catId).on) ? catById(last.catId) : cats[0];
  const sub = cat ? (cat.subs.find((s) => s.on) || cat.subs[0]) : null;
  return { type, amount: '', catId: cat ? cat.id : null, subId: sub ? sub.id : null, source: 'Side job', date: today(), note: '', editId: null, newMode: null };
}
function sheetAdd() {
  const d = ui.sheet.d; const income = d.type === 'income';
  const cat = catById(d.catId); const sub = subById(cat, d.subId);
  const cats = activeCats();
  let picker;
  if (income) {
    picker = `<p class="small sub" style="font-weight:600;margin-bottom:8px">Source</p><div class="chips">${INCOME_SOURCES.map((x) => `<button class="chip ${d.source === x ? 'on' : ''}" data-act="d-source" data-id="${esc(x)}">${esc(x)}</button>`).join('')}</div>`;
  } else {
    const newRow = (what) => `<div class="row" style="margin-top:10px;padding-right:18px"><input class="input" id="d-new" placeholder="${what === 'cat' ? 'New category name' : 'New subcategory in ' + esc(cat ? cat.name : '')}" style="height:44px;font-size:16px" data-autofocus>
      <button class="btn small" style="width:auto;padding:0 14px" data-act="d-new-save">Add</button><button class="link-btn" data-act="d-new-cancel">Cancel</button></div>`;
    picker = `<p class="small sub" style="font-weight:600;margin-bottom:8px">1 · Category</p>
      <div class="hscroll">${cats.map((c) => `<button class="chip cat ${c.id === d.catId ? 'on' : ''}" data-act="d-cat" data-id="${c.id}"><span class="dot" style="width:8px;height:8px;background:${c.id === d.catId ? 'var(--bg)' : c.color}"></span>${esc(c.name)}</button>`).join('')}
        <button class="chip cat new" data-act="d-new" data-id="cat">＋ New</button></div>
      ${d.newMode === 'cat' ? newRow('cat') : ''}
      ${cat ? `<p class="small sub" style="font-weight:600;margin:14px 0 8px">2 · Subcategory in ${esc(cat.name)}</p>
      <div class="chips" style="padding-right:18px">${cat.subs.filter((s) => s.on).map((s) => `<button class="chip ${s.id === d.subId ? 'on' : ''}" data-act="d-sub" data-id="${s.id}">${esc(s.name)}</button>`).join('')}
        <button class="chip new" data-act="d-new" data-id="sub">＋ New</button></div>
      ${d.newMode === 'sub' ? newRow('sub') : ''}
      <p style="margin:14px 18px 0 0;padding:10px 12px;border-radius:12px;background:var(--soft);font-size:14px">Goes to <b>${esc(cat.name)} › ${esc(sub ? sub.name : 'pick a subcategory')}</b></p>` : ''}`;
  }
  const can = toCents(d.amount) > 0 && (income || (cat && sub));
  return `${sheetHead(d.editId ? (income ? 'Edit income' : 'Edit expense') : (income ? 'New income' : 'New expense'), 'Cancel', d.editId ? `<button class="link-btn" data-act="d-delete" style="color:var(--red)">Delete</button>` : '')}
    <div class="seg"><button class="${income ? '' : 'on'}" data-act="d-type" data-id="expense">Expense</button><button class="${income ? 'on' : ''}" data-act="d-type" data-id="income">Extra income</button></div>
    <div style="text-align:center"><label for="d-amount" class="small sub">Amount</label>
      <div class="money-input" style="color:${income ? 'var(--green)' : 'var(--text)'}"><span>$</span><input id="d-amount" class="num" inputmode="decimal" placeholder="0" value="${esc(d.amount)}" data-in="d-amount" ${d.editId ? '' : 'data-autofocus'} autocomplete="off"></div></div>
    <div class="card" style="padding:16px 0 16px 16px">${picker}</div>
    <div class="card tight">
      <label class="list-row"><span class="grow">Date</span><input type="date" class="input" style="width:auto;height:38px;font-size:15px;background:var(--soft);border:0" value="${esc(d.date)}" data-in="d-date"></label>
      <label class="list-row"><span>Note</span><input class="grow" placeholder="Optional (store, what for)" value="${esc(d.note)}" data-in="d-note" style="border:0;background:transparent;font:inherit;font-size:16px;text-align:right;color:var(--text);min-width:0"></label>
    </div>
    <button class="btn" data-act="d-save" id="d-save" ${can ? '' : 'disabled'}>${d.editId ? 'Save changes' : (income ? 'Save income' : 'Save expense')}</button>`;
}
function saveDraft() {
  const d = ui.sheet.d; const amount = toCents(d.amount);
  if (amount <= 0) return toast('Enter an amount');
  const x = d.type === 'income'
    ? { type: 'income', amount, source: d.source, date: d.date || today(), note: d.note.trim() }
    : { type: 'expense', amount, catId: d.catId, subId: d.subId, date: d.date || today(), note: d.note.trim() };
  if (x.type === 'expense' && !(catById(x.catId) && subById(catById(x.catId), x.subId))) return toast('Pick a subcategory');
  if (d.editId) { const i = S.txns.findIndex((t) => t.id === d.editId); if (i >= 0) S.txns[i] = { ...S.txns[i], ...x, auto: false }; }
  else S.txns.push({ id: uid(), at: Date.now(), ...x });
  save(); closeSheet(); render();
  if (x.type === 'income') toast(`Added ${money(amount, { sign: true })} income`);
  else { const c = catById(x.catId); const s = subById(c, x.subId); const left = subBudget(s, monthOf(x.date)) - spentIn(monthOf(x.date), (t) => t.subId === s.id);
    toast(`${money(amount)} · ${s.name}: ${left < 0 ? money(-left) + ' over' : money(left) + ' left'}`); }
}

function sheetName() {
  return `${sheetHead('Your name', 'Cancel', '<button class="link-btn" data-act="name-save" style="font-weight:600">Save</button>')}
    <label class="field">Name<input class="input" id="f-name" value="${esc(S.profile.name)}" data-autofocus></label>`;
}
function sheetPay() {
  const np = nextPayday();
  return `${sheetHead('Paycheck', 'Cancel', '<button class="link-btn" data-act="pay-save" style="font-weight:600">Save</button>')}
    <div class="card" style="display:flex;flex-direction:column;gap:14px">
      <label class="field">Take-home amount<input class="input num" id="f-pay" inputmode="decimal" value="${esc(centsToInput(S.pay.amount))}" placeholder="$0.00"></label>
      <label class="field">Date of one real payday<input class="input" id="f-anchor" type="date" value="${esc(S.pay.anchor || today())}"></label>
    </div>
    <p class="small sub" style="margin:0 4px">Paychecks are added every 14 days from that date. A new amount applies to paychecks from now on; past ones stay as they were.${np ? ' Next: ' + niceDate(np) + '.' : ''}</p>`;
}
function sheetCats() { return `${sheetHead('Categories', 'Done')}${categoryEditor()}`; }
function sheetBudgets() { return `${sheetHead('Monthly budgets', 'Done')}<p class="small sub" style="margin:0 4px">Each resets on the 1st of the month.</p>${budgetEditor()}`; }
function sheetPin() {
  const p = ui.sheet;
  const titles = { old: 'Enter current passcode', new1: 'Enter a new passcode', new2: 'Enter it again' };
  return `${sheetHead('Change passcode')}
    <div style="text-align:center"><p style="font-size:18px;font-weight:600;margin-top:8px">${titles[p.stage]}</p>${dots(p.pin.length, p.bad)}
    <p class="sub" style="min-height:20px;margin-bottom:10px">${p.bad ? (p.stage === 'old' ? 'Wrong passcode' : 'They didn’t match') : ''}</p>${keypad('cp')}</div>`;
}
function sheetErase() {
  return `${sheetHead('Erase everything')}
    <p class="warn">This deletes every expense, budget and setting on this iPhone. It can’t be undone.</p>
    <label class="field">Type ERASE to confirm<input class="input" id="f-erase" autocapitalize="characters" autocomplete="off"></label>
    <button class="btn danger" data-act="erase-confirm">Erase everything</button>`;
}
function sheetSubTx() {
  const [c, s] = findSub(ui.sheet.subId); const m = ui.budgetMonth;
  const list = S.txns.filter((x) => x.type === 'expense' && x.subId === ui.sheet.subId && monthOf(x.date) === m).sort(sortTxns);
  const b = s ? subBudget(s, m) : 0, sp = list.reduce((t, x) => t + x.amount, 0);
  return `${sheetHead(esc(s ? s.name : ''), 'Done')}
    <div class="card grid3" style="padding:16px"><div><p class="small sub">Budget</p><b class="num">${money(b)}</b></div><div><p class="small sub">Spent</p><b class="num">${money(sp)}</b></div><div><p class="small sub">Left</p><b class="num" style="color:${b - sp < 0 ? 'var(--red)' : 'var(--green)'}">${money(b - sp)}</b></div></div>
    <div class="card" style="padding:4px 16px">${list.length ? list.map(txnRow).join('') : `<p class="empty">No expenses in ${esc(c ? c.name : '')} › ${esc(s ? s.name : '')} for ${monthName(m)}.</p>`}</div>`;
}

/* ---------- actions ---------- */
const A = {
  'tab': (el) => { ui.tab = el.dataset.id; if (ui.tab === 'budget') ui.budgetMonth = ui.budgetMonth || monthOf(today()); render(); window.scrollTo(0, 0); },
  'add': () => { if (!activeCats().length) { toast('Switch on a category in Settings first'); return; } openSheet('add', { d: newDraft() }); },
  'edit': (el) => { const x = S.txns.find((t) => t.id === el.dataset.id); if (!x) return;
    const d = { ...newDraft(x.type), type: x.type, amount: centsToInput(x.amount), date: x.date, note: x.auto ? '' : (x.note || ''), editId: x.id };
    if (x.type === 'income') d.source = x.source || 'Other'; else { d.catId = x.catId; d.subId = x.subId; }
    openSheet('add', { d }); },
  'sheet-close': () => { closeSheet(); render(); },
  'open-cat': (el) => { ui.tab = 'budget'; ui.budgetMonth = monthOf(today()); ui.open[el.dataset.id] = true; render(); window.scrollTo(0, 0); },
  'toggle-cat': (el) => { ui.open[el.dataset.id] = !ui.open[el.dataset.id]; render(); },
  'month': (el) => { ui.budgetMonth = shiftMonth(ui.budgetMonth, Number(el.dataset.n)); render(); },
  'sub-txns': (el) => openSheet('subtx', { subId: el.dataset.id }),
  'goto-budgets': () => openSheet('budgets'),
  'goto-pay': () => openSheet('pay'),

  /* draft */
  'd-type': (el) => { const d = ui.sheet.d; d.type = el.dataset.id; renderSheet(); },
  'd-cat': (el) => { const d = ui.sheet.d; d.catId = el.dataset.id; const c = catById(d.catId); const s = c.subs.find((x) => x.on); d.subId = s ? s.id : null; d.newMode = null; renderSheet(); },
  'd-sub': (el) => { ui.sheet.d.subId = el.dataset.id; renderSheet(); },
  'd-source': (el) => { ui.sheet.d.source = el.dataset.id; renderSheet(); },
  'd-new': (el) => { ui.sheet.d.newMode = el.dataset.id; renderSheet(); },
  'd-new-cancel': () => { ui.sheet.d.newMode = null; renderSheet(); },
  'd-new-save': () => {
    const d = ui.sheet.d; const name = ($('#d-new').value || '').trim(); if (!name) return;
    if (d.newMode === 'cat') {
      const ex = S.cats.find((c) => c.name.toLowerCase() === name.toLowerCase());
      if (ex) { ex.on = true; d.catId = ex.id; const s = ex.subs.find((x) => x.on); d.subId = s ? s.id : null; }
      else { const c = { id: uid(), name, color: PALETTE[S.cats.length % PALETTE.length], on: true, custom: true, subs: [] }; S.cats.push(c); d.catId = c.id; d.subId = null; d.newMode = 'sub'; save(); renderSheet(); return toast(`Added ${name}. Now add a subcategory.`); }
    } else {
      const c = catById(d.catId); const ex = c.subs.find((s) => s.name.toLowerCase() === name.toLowerCase());
      if (ex) { ex.on = true; d.subId = ex.id; } else { const s = { id: uid(), name, on: true, budget: 0, custom: true }; c.subs.push(s); d.subId = s.id; toast(`Added ${c.name} › ${name}. Set its budget in Settings.`); }
    }
    d.newMode = null; save(); renderSheet();
  },
  'd-save': () => saveDraft(),
  'd-delete': () => {
    const d = ui.sheet.d; if (!confirm('Delete this ' + (d.type === 'income' ? 'income' : 'expense') + '?')) return;
    const x = S.txns.find((t) => t.id === d.editId);
    S.txns = S.txns.filter((t) => t.id !== d.editId); save(); closeSheet(); render(); toast('Deleted ' + (x ? money(x.amount) : ''));
  },

  /* lock */
  'lock-key': (el) => lockKey(el.dataset.v),
  'faceid-unlock': () => faceUnlock(),

  /* setup */
  'setup-next': () => { ui.setup.step++; ui.pinBad = false; render(); window.scrollTo(0, 0); },
  'setup-back': () => { const st = ui.setup; if (st.step === 2 && st.pin1) { st.pin1 = ''; st.pin = ''; } else st.step = Math.max(0, st.step - 1); ui.pinBad = false; render(); },
  'setup-name': () => { S.profile.name = ($('#f-name').value || '').trim(); save(); A['setup-next'](); },
  'setup-key': async (el) => {
    const st = ui.setup; ui.pinBad = false; const v = el.dataset.v;
    if (v === 'del') st.pin = st.pin.slice(0, -1); else if (st.pin.length < 6) st.pin += v;
    render();
    if (st.pin.length === 6) {
      if (!st.pin1) { st.pin1 = st.pin; st.pin = ''; setTimeout(render, 150); }
      else if (st.pin1 === st.pin) { await setPin(st.pin); st.pin1 = ''; st.pin = ''; A['setup-next'](); }
      else { st.pin1 = ''; st.pin = ''; ui.pinBad = true; render(); }
    }
  },
  'setup-faceid': async () => { try { await faceIdRegister(); toast('Face ID is on'); A['setup-next'](); } catch (e) { toast('Face ID wasn’t set up. You can try again in Settings.'); } },
  'setup-pay': () => {
    S.pay.amount = toCents($('#f-pay').value); S.pay.anchor = $('#f-anchor').value || '';
    if (S.pay.anchor && parseYmd(S.pay.anchor).getDay() !== 3 && !confirm('That date isn’t a Wednesday. Use it anyway?')) return;
    save(); A['setup-next']();
  },
  'setup-finish': () => { S.setupDone = true; save(); ui.unlocked = true; ui.tab = 'home'; const n = postPaychecks(); render(); if (n) toast(`${n === 1 ? 'Paycheck' : n + ' paychecks'} added`); },

  /* category editor */
  'cat-open': (el) => { ui.setup.openCat = ui.setup.openCat === el.dataset.id ? null : el.dataset.id; const c = catById(el.dataset.id); if (c && !c.on) { c.on = true; save(); } refresh(); },
  'cat-toggle': (el) => { const c = catById(el.dataset.id); c.on = !c.on; if (!c.on && ui.setup.openCat === c.id) ui.setup.openCat = null; save(); refresh(); },
  'sub-toggle': (el) => { const s = subById(catById(el.dataset.cat), el.dataset.id); s.on = !s.on; save(); refresh(); },
  'sub-add': (el) => { const c = catById(el.dataset.cat); const inp = $('#new-sub-' + c.id); const name = (inp.value || '').trim(); if (!name) return;
    if (c.subs.some((s) => s.name.toLowerCase() === name.toLowerCase())) return toast('Already there');
    c.subs.push({ id: uid(), name, on: true, budget: 0, custom: true }); save(); refresh(); },
  'sub-del': (el) => { const c = catById(el.dataset.cat); const used = S.txns.some((x) => x.subId === el.dataset.id);
    if (used) { subById(c, el.dataset.id).on = false; toast('It has expenses, so it was switched off instead'); }
    else c.subs = c.subs.filter((s) => s.id !== el.dataset.id);
    save(); refresh(); },
  'cat-add': () => { const inp = $('#new-cat'); const name = (inp.value || '').trim(); if (!name) return;
    if (S.cats.some((c) => c.name.toLowerCase() === name.toLowerCase())) return toast('Already there');
    const c = { id: uid(), name, color: PALETTE[S.cats.length % PALETTE.length], on: true, custom: true, subs: [] };
    S.cats.push(c); ui.setup.openCat = c.id; save(); refresh(); toast('Added. Now add its subcategories.'); },
  'cat-del': (el) => { const id = el.dataset.id; if (S.txns.some((x) => x.catId === id)) { catById(id).on = false; toast('It has expenses, so it was switched off instead'); }
    else if (confirm('Delete this category?')) S.cats = S.cats.filter((c) => c.id !== id);
    save(); refresh(); },

  /* settings */
  'theme': (el) => { S.theme = el.dataset.id; save(); render(); },
  'edit-name': () => openSheet('name'),
  'name-save': () => { S.profile.name = ($('#f-name').value || '').trim(); save(); closeSheet(); render(); },
  'edit-pay': () => openSheet('pay'),
  'pay-save': () => {
    const amount = toCents($('#f-pay').value); const anchor = $('#f-anchor').value || '';
    if (anchor && parseYmd(anchor).getDay() !== 3 && !confirm('That date isn’t a Wednesday. Use it anyway?')) return;
    if (anchor !== S.pay.anchor) { S.pay.posted = S.txns.filter((x) => x.auto).map((x) => x.date); }
    S.pay.amount = amount; S.pay.anchor = anchor; save(); closeSheet(); const n = postPaychecks(); render(); toast(n ? 'Saved. Paycheck added.' : 'Paycheck saved');
  },
  'edit-cats': () => { ui.setup.openCat = null; openSheet('cats'); },
  'edit-budgets': () => openSheet('budgets'),
  'faceid-toggle': async () => {
    if (S.faceId) { if (confirm('Turn off Face ID? You’ll use your passcode to unlock.')) { S.faceId = null; save(); render(); } return; }
    if (!faceOk) return toast('Face ID works once the app is installed on your iPhone');
    try { await faceIdRegister(); toast('Face ID is on'); render(); } catch (e) { toast('Face ID wasn’t set up'); }
  },
  'change-pin': () => openSheet('pin', { stage: 'old', pin: '', first: '', bad: false }),
  'cp-key': async (el) => {
    const p = ui.sheet; const v = el.dataset.v; p.bad = false;
    if (v === 'del') p.pin = p.pin.slice(0, -1); else if (p.pin.length < 6) p.pin += v;
    renderSheet();
    if (p.pin.length < 6) return;
    if (p.stage === 'old') { if (await checkPin(p.pin)) { p.stage = 'new1'; p.pin = ''; } else { p.pin = ''; p.bad = true; } }
    else if (p.stage === 'new1') { p.first = p.pin; p.pin = ''; p.stage = 'new2'; }
    else { if (p.pin === p.first) { await setPin(p.pin); closeSheet(); toast('Passcode changed'); return; } p.stage = 'new1'; p.pin = ''; p.first = ''; p.bad = true; }
    setTimeout(renderSheet, 120);
  },
  'lock-now': () => { ui.unlocked = false; render(); },
  'erase': () => openSheet('erase'),
  'erase-confirm': () => {
    if (($('#f-erase').value || '').trim().toUpperCase() !== 'ERASE') return toast('Type ERASE to confirm');
    localStorage.removeItem(STORE_KEY); S = freshState(); ui.unlocked = false; ui.setup = { step: 0, pin1: '', pin: '', openCat: null }; ui.tab = 'home';
    closeSheet(); render(); toast('Everything was erased');
  }
};
function refresh() { if (ui.sheet) renderSheet(); else render(); }

/* inputs that update without re-rendering (keeps the keyboard open) */
function sizeAmount(el) { el.style.width = Math.max(1, (el.value || el.placeholder || '0').length) + 0.4 + 'ch'; }
function onInput(el) {
  const k = el.dataset.in;
  if (k === 'd-amount') { const v = el.value.replace(/[^0-9.]/g, ''); const parts = v.split('.'); el.value = parts[0] + (parts.length > 1 ? '.' + parts[1].slice(0, 2) : ''); ui.sheet.d.amount = el.value; sizeAmount(el); }
  else if (k === 'd-date') ui.sheet.d.date = el.value;
  else if (k === 'd-note') ui.sheet.d.note = el.value;
  else if (k === 'budget') {
    const s = subById(catById(el.dataset.cat), el.dataset.id); s.budget = toCents(el.value); save();
    const t = $('#budget-total'); if (t) t.textContent = money(activeCats().reduce((a, c) => a + c.subs.filter((x) => x.on).reduce((b, x) => b + x.budget, 0), 0));
    return;
  }
  if (ui.sheet && ui.sheet.kind === 'add') {
    const d = ui.sheet.d; const cat = catById(d.catId);
    const can = toCents(d.amount) > 0 && (d.type === 'income' || (cat && subById(cat, d.subId)));
    const b = $('#d-save'); if (b) b.disabled = !can;
  }
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const fn = A[el.dataset.act]; if (fn) { e.preventDefault(); fn(el, e); }
});
document.addEventListener('input', (e) => { if (e.target.dataset && e.target.dataset.in) onInput(e.target); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.id === 'd-new') { e.preventDefault(); A['d-new-save'](); }
  if (e.key === 'Enter' && e.target.id && e.target.id.startsWith('new-sub-')) { e.preventDefault(); A['sub-add']({ dataset: { cat: e.target.id.slice(8) } }); }
  if (e.key === 'Enter' && e.target.id === 'new-cat') { e.preventDefault(); A['cat-add'](); }
  if (!ui.unlocked && S.setupDone && !ui.sheet && /^[0-9]$/.test(e.key)) lockKey(e.key);
  if (!ui.unlocked && S.setupDone && e.key === 'Backspace') lockKey('del');
});

/* lock again after the app has been in the background for a while */
document.addEventListener('visibilitychange', () => {
  if (document.hidden) ui.hiddenAt = Date.now();
  else if (ui.unlocked && ui.hiddenAt && Date.now() - ui.hiddenAt > LOCK_AFTER_MS) { ui.unlocked = false; if (ui.sheet) { ui.sheet = null; $('#sheet-root').innerHTML = ''; } render(); }
  else if (ui.unlocked) { const n = postPaychecks(); if (n) { render(); toast('Paycheck added'); } }
});
window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').addEventListener && window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', render);

/* ---------- start ---------- */
load();
faceIdAvailable().then((ok) => { faceOk = ok; render(); });
render();
if ('serviceWorker' in navigator && location.hostname.endsWith('github.io')) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
