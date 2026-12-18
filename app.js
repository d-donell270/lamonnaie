/* LaMonnaie — personal money app. All data stays on this device (localStorage). */
(() => {
'use strict';

const STORE_KEY = 'lamonnaie.v1';
const VERSION = '1.5';
const LOCK_AFTER_MS = 60 * 1000;

/* ---------- helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-5);
const money = (cents, o = {}) => {
  const neg = cents < 0, v = Math.abs(cents) / 100;
  const whole = o.whole && Number.isInteger(v);
  const s = v.toLocaleString('en-US', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 });
  return (neg ? '−' : (o.sign && cents > 0 ? '+' : '')) + '$' + s;
};
const toCents = (str) => { const n = parseFloat(String(str ?? '').replace(/[^0-9.]/g, '')); return Number.isFinite(n) ? Math.round(n * 100) : 0; };
const centsToInput = (c) => (c ? (c / 100).toFixed(2).replace(/\.00$/, '') : '');
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const parseYmd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const today = () => ymd(new Date());
const monthOf = (s) => s.slice(0, 7);
const monthName = (key, withYear) => parseYmd(key + '-01').toLocaleDateString('en-US', withYear ? { month: 'long', year: 'numeric' } : { month: 'long' });
const shiftMonth = (key, n) => { const d = parseYmd(key + '-01'); d.setMonth(d.getMonth() + n); return monthOf(ymd(d)); };
const lastDayOf = (key) => { const d = parseYmd(shiftMonth(key, 1) + '-01'); d.setDate(0); return ymd(d); };
const niceDate = (s) => {
  if (!s) return '';
  const t = today(); if (s === t) return 'Today';
  const y = new Date(); y.setDate(y.getDate() - 1); if (s === ymd(y)) return 'Yesterday';
  const d = parseYmd(s);
  return d.toLocaleDateString('en-US', d.getFullYear() === new Date().getFullYear() ? { weekday: 'short', month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
};
const rand = (n) => crypto.getRandomValues(new Uint8Array(n));
const b64 = (buf) => { const a = new Uint8Array(buf); let s = ''; for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const clone = (o) => JSON.parse(JSON.stringify(o));

/* ---------- default data ---------- */
const PALETTE = ['#3366CC', '#2FA866', '#E08A12', '#9B51C8', '#3FA7D6', '#D9415F', '#5A57C9', '#2B9BB0', '#A2845E', '#D9AE12', '#DB5C78', '#4BB0DA', '#8E8E93', '#636366'];
const DEFAULT_CATS = [
  ['Home', '#3366CC', ['Rent/Mortgage', 'Electric', 'Gas/Heat', 'Water/Sewer', 'Trash', 'Wi-Fi', "Renter's/Home insurance", 'Repairs', 'Furniture', 'Household supplies'], true],
  ['Food', '#2FA866', ['Groceries', 'Eating out', 'Coffee & snacks', 'Delivery'], true],
  ['Car', '#E08A12', ['Car payment', 'Fuel', 'Car insurance', 'Car service', 'Registration', 'Parking & tolls', 'Car wash'], true],
  ['Girlfriend', '#9B51C8', ['Dates', 'Food & drinks', 'Gifts', 'Birthdays & anniversaries', 'Trips & getaways', 'Shared expenses'], true],
  ['Transport', '#3FA7D6', ['Rideshare', 'Public transit'], false],
  ['Phone & Subscriptions', '#5A57C9', ['Phone bill', 'Streaming', 'Music', 'Cloud storage', 'Apps', 'Memberships'], true],
  ['Health', '#D9415F', ['Health insurance', 'Doctor/Dental/Vision', 'Prescriptions', 'Gym'], false],
  ['Personal', '#2B9BB0', ['Clothing', 'Haircuts & grooming', 'Toiletries', 'Laundry'], true],
  ['Debt', '#8E8E93', ['Credit card', 'Student loan', 'Personal loan'], false],
  ['Fun', '#D9AE12', ['Entertainment', 'Food & drinks', 'Hobbies', 'Travel', 'Events'], true],
  ['Giving', '#DB5C78', ['Gifts', 'Donations/Tithe'], false],
  ['Education', '#4BB0DA', ['Courses', 'Books'], false],
  ['Pets', '#A2845E', ['Pet food', 'Vet', 'Pet supplies'], false],
  ['Family', '#636366', ['Childcare', 'School', 'Allowance'], false],
  ['Other', '#636366', ['Bank fees', 'Unexpected'], true]
];
const DEFAULT_BUCKETS = [['Emergency Fund', '#3366CC'], ['General Savings', '#2FA866', true], ['Car Reserve', '#E08A12'], ['Home Reserve', '#9B51C8'], ['Travel', '#3FA7D6'], ['Medical', '#D9415F'], ['Holidays & Gifts', '#8E8E93']];
/* leftover → bucket defaults: [category, subcategory, bucket] */
const DEFAULT_SWEEP = [['Car', 'Car service', 'Car Reserve'], ['Home', 'Repairs', 'Home Reserve'], ['Health', 'Doctor/Dental/Vision', 'Medical'], ['Fun', 'Travel', 'Travel'], ['Giving', 'Gifts', 'Holidays & Gifts']];
const INCOME_SOURCES = ['Paycheck', 'Side job', 'Refund', 'Gift', 'Cash back', 'Other'];

function freshState() {
  const S0 = {
    v: 2, setupDone: false, createdAt: today(),
    profile: { name: '' }, sec: null, faceId: null, theme: 'system',
    pay: { usual: 0, anchor: '', posted: [], weekStart: 0 },
    cats: DEFAULT_CATS.map(([name, color, subs, on]) => ({ id: uid(), name, color, on, custom: false,
      subs: subs.map((s) => ({ id: uid(), name: s, on: true, budget: 0, custom: false })) })),
    txns: [], adj: {}
  };
  return migrate(S0);
}
function migrate(s) {
  if (!s.hysa) {
    const buckets = DEFAULT_BUCKETS.map(([name, color, general]) => ({ id: uid(), name, color, balance: 0, general: !!general }));
    s.hysa = { buckets, interestTo: buckets.find((b) => b.general).id };
  }
  if (!s.roth) s.roth = { balance: 0, updated: '' };
  if (!s.fid) s.fid = { balance: 0, updated: '' };
  if (!s.log) s.log = [];
  if (!s.sweep) {
    s.sweep = {};
    for (const [cn, sn, bn] of DEFAULT_SWEEP) {
      const c = s.cats.find((x) => x.name === cn); const sub = c && c.subs.find((x) => x.name === sn);
      const b = s.hysa.buckets.find((x) => x.name === bn);
      if (sub && b) s.sweep[sub.id] = b.id;
    }
  }
  if (!s.closedThrough) s.closedThrough = shiftMonth(monthOf(s.createdAt || today()), -1);
  if (!s.closes) s.closes = {};
  if (!('lastBackup' in s)) s.lastBackup = null;
  if (!s.adj) s.adj = {};
  if (s.pay) {
    if (s.pay.usual === undefined) s.pay.usual = s.pay.amount || 0;
    delete s.pay.amount;
    if (s.pay.weekStart === undefined) s.pay.weekStart = 0;
    if (!s.pay.posted) s.pay.posted = [];
  }
  for (const t of s.txns || []) if (t.type === 'income' && t.source === 'Paycheck' && !t.payday) { t.payday = t.date; t.extra = t.extra || 0; }
  const RECOLOR = {"#0071E3": "#3366CC", "#34C759": "#2FA866", "#FF9F0A": "#E08A12", "#AF52DE": "#9B51C8", "#5AC8FA": "#3FA7D6", "#FF375F": "#D9415F", "#5856D6": "#5A57C9", "#30B0C7": "#2B9BB0", "#FFCC00": "#D9AE12", "#FF6482": "#DB5C78", "#64D2FF": "#4BB0DA"};
  for (const c of s.cats || []) if (RECOLOR[c.color]) c.color = RECOLOR[c.color];
  for (const b of (s.hysa && s.hysa.buckets) || []) if (RECOLOR[b.color]) b.color = RECOLOR[b.color];
  s.v = 3;
  return s;
}

/* ---------- storage ---------- */
let S;
function load() {
  try { const raw = localStorage.getItem(STORE_KEY); S = raw ? migrate(JSON.parse(raw)) : freshState(); }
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
const paidList = (subId, m) => S.txns.filter((x) => x.type === 'expense' && x.subId === subId && !x.unpaid && monthOf(x.date) === m);
const paidTxn = (subId, m) => { const l = paidList(subId, m); return l.length === 1 ? l[0] : null; };
const unpaidTxns = (subId, m) => S.txns.filter((x) => x.type === 'expense' && x.unpaid && x.subId === subId && monthOf(x.date) === m);
const allUnpaid = (m) => S.txns.filter((x) => x.type === 'expense' && x.unpaid && (!m || monthOf(x.date) === m)).sort((a, b) => (a.date < b.date ? -1 : 1));
const paidSpentIn = (m) => S.txns.reduce((t, x) => (x.type === 'expense' && !x.unpaid && monthOf(x.date) === m ? t + x.amount : t), 0);
const budgetTotal = () => activeCats().reduce((t, c) => t + c.subs.filter((s) => s.on).reduce((a, s) => a + s.budget, 0), 0);
function catSummary(cat, m) {
  const subs = cat.subs.filter((s) => (cat.on && s.on) || spentIn(m, (x) => x.subId === s.id) > 0);
  const rows = subs.map((s) => { const b = cat.on && s.on ? subBudget(s, m) : 0; const sp = spentIn(m, (x) => x.subId === s.id); return { cat, sub: s, budget: b, spent: sp, left: b - sp }; });
  const budget = rows.reduce((t, r) => t + r.budget, 0);
  const spent = rows.reduce((t, r) => t + r.spent, 0);
  return { cat, rows, budget, spent, left: budget - spent };
}
function monthSummary(m) {
  const cats = S.cats.filter((c) => c.on || spentIn(m, (x) => x.catId === c.id) > 0).map((c) => catSummary(c, m));
  const budget = cats.reduce((t, c) => t + c.budget, 0);
  const spent = cats.reduce((t, c) => t + c.spent, 0);
  return { cats, budget, spent, left: budget - spent };
}

/* ---------- savings ---------- */
const buckets = () => S.hysa.buckets;
const bucketById = (id) => S.hysa.buckets.find((b) => b.id === id);
const generalBucket = () => S.hysa.buckets.find((b) => b.general) || S.hysa.buckets[0];
const hysaTotal = () => S.hysa.buckets.reduce((t, b) => t + b.balance, 0);
const allTotal = () => hysaTotal() + S.roth.balance + S.fid.balance;
function logEntry(e) { S.log.push({ id: uid(), at: Date.now(), date: today(), ...e }); }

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
  while (d < t || S.pay.posted.includes(ymd(d))) d.setDate(d.getDate() + 14);
  return ymd(d);
}
function lastPayday() { const days = paydaysBetween(S.pay.anchor, today()); return days.length ? days[days.length - 1] : S.pay.anchor; }
/* paydays that have arrived but haven't been entered yet (oldest first) */
function pendingPaydays() {
  if (!S.pay.anchor) return [];
  return paydaysBetween(S.pay.anchor, today()).filter((d) => !S.pay.posted.includes(d));
}
/* A paycheck covers the week before payday plus payday's own week: Monday to Friday, 10 workdays. */
function payPeriod(payday) {
  const p = parseYmd(payday); const mon = new Date(p); mon.setDate(p.getDate() - ((p.getDay() + 6) % 7));
  const start = new Date(mon); start.setDate(mon.getDate() - 7);
  const end = new Date(mon); end.setDate(mon.getDate() + 4);
  return { start: ymd(start), end: ymd(end) };
}
/* split a paycheck by day across the months its period touches; backpay/extra counts fully in the payday's month */
function paySplit(t) {
  const per = payPeriod(t.payday || t.date); const days = {};
  const d = parseYmd(per.start); const end = parseYmd(per.end);
  let work = 0;
  while (d <= end) { const wd = d.getDay(); if (wd !== 0 && wd !== 6) { const m = monthOf(ymd(d)); days[m] = (days[m] || 0) + 1; work++; } d.setDate(d.getDate() + 1); }
  const months = Object.keys(days).sort(); const out = {}; let used = 0;
  months.forEach((m, i) => { const part = i === months.length - 1 ? t.amount - used : Math.round(t.amount * days[m] / work); out[m] = part; used += part; });
  const pm = monthOf(t.payday || t.date); if (t.extra) out[pm] = (out[pm] || 0) + t.extra;
  return { out, days, period: per };
}
const isPaycheck = (t) => t.type === 'income' && t.source === 'Paycheck' && t.payday;
const paycheckTotal = (t) => t.amount + (t.extra || 0);
/* money received so far that belongs to month m */
function earnedIn(m) {
  let total = 0;
  for (const t of S.txns) {
    if (t.type !== 'income') continue;
    if (isPaycheck(t)) total += paySplit(t).out[m] || 0;
    else if (monthOf(t.date) === m) total += t.amount;
  }
  return total;
}
/* parts of paychecks already received that belong to the month after m */
function heldFor(m) {
  const next = shiftMonth(m, 1); const list = [];
  for (const t of S.txns) if (isPaycheck(t) && monthOf(t.payday) <= m) { const v = paySplit(t).out[next]; if (v) list.push({ t, amount: v }); }
  return { next, list, total: list.reduce((a, x) => a + x.amount, 0) };
}
function lastPaycheckAmount() { const p = S.txns.filter(isPaycheck).sort((a, b) => (a.payday < b.payday ? 1 : -1))[0]; return p ? p.amount : S.pay.usual || 0; }
function recordPaycheck(payday, amount, extra, editId) {
  if (editId) { const t = S.txns.find((x) => x.id === editId); if (t) Object.assign(t, { amount, extra }); }
  else {
    S.txns = S.txns.filter((x) => !(isPaycheck(x) && x.payday === payday));
    S.txns.push({ id: uid(), type: 'income', source: 'Paycheck', payday, date: payday, amount, extra, note: '', at: Date.now() });
  }
  if (!S.pay.posted.includes(payday)) S.pay.posted.push(payday);
  if (amount) S.pay.usual = amount;
  save();
}
let paydaySnoozed = false;
function promptPayday() {
  const p = pendingPaydays(); if (!p.length || paydaySnoozed || ui.sheet || ui.close) return;
  openSheet('payday', { payday: p[0], editId: null });
}
const recentWednesdays = (n = 3) => { const out = []; const d = new Date(); while (d.getDay() !== 3) d.setDate(d.getDate() - 1); for (let i = 0; i < n; i++) { out.push(ymd(d)); d.setDate(d.getDate() - 7); } return out; };

/* ---------- month-end close-out ---------- */
function dueMonth() {
  const m = shiftMonth(S.closedThrough, 1); const cur = monthOf(today());
  if (m < cur) return m;
  if (m === cur && today() === lastDayOf(m)) return m;
  return null;
}
/* Leftovers go to each line's bucket (default General Savings). Overspending reduces the total:
   it is taken from General Savings first, then from the other buckets, largest first.
   If the month is negative overall, nothing moves and each overspent line starts next month lower. */
function closeCalc(m) {
  const sum = monthSummary(m); const gen = generalBucket();
  const pos = [], over = [];
  for (const c of sum.cats) for (const r of c.rows) {
    if (r.left > 0) { const b = bucketById(S.sweep[r.sub.id]) || gen; pos.push({ ...r, bucket: b }); }
    else if (r.left < 0) over.push(r);
  }
  const per = {};
  for (const p of pos) per[p.bucket.id] = (per[p.bucket.id] || 0) + p.left;
  const leftoverTotal = pos.reduce((t, p) => t + p.left, 0);
  const overTotal = over.reduce((t, r) => t - r.left, 0);
  const total = leftoverTotal - overTotal;
  const carry = {}; const perBucket = {};
  if (total <= 0) { for (const r of over) carry[r.sub.id] = r.left; }
  else {
    let need = overTotal;
    const order = Object.keys(per).sort((a, b) => (a === gen.id ? -1 : b === gen.id ? 1 : per[b] - per[a]));
    for (const id of order) { const take = Math.min(need, per[id]); perBucket[id] = per[id] - take; need -= take; }
    for (const id of Object.keys(perBucket)) if (!perBucket[id]) delete perBucket[id];
  }
  return { m, sum, pos, over, per, perBucket, leftoverTotal, overTotal, total, carry };
}
function applyClose(m) {
  const r = closeCalc(m); const next = shiftMonth(m, 1);
  for (const [id, amt] of Object.entries(r.perBucket)) {
    const b = bucketById(id); if (!b) continue; b.balance += amt;
    logEntry({ acct: 'hysa', kind: 'sweep', bucketId: id, amount: amt, note: monthName(m) + ' leftovers' });
  }
  if (Object.keys(r.carry).length) { S.adj[next] = S.adj[next] || {}; for (const [sid, v] of Object.entries(r.carry)) S.adj[next][sid] = (S.adj[next][sid] || 0) + v; }
  S.closes[m] = { at: Date.now(), perBucket: r.perBucket, carry: r.carry, total: Math.max(0, r.total) };
  S.closedThrough = m; save();
  return r;
}
function undoLastClose() {
  const m = S.closedThrough; const c = S.closes[m]; if (!c) return false;
  for (const [id, amt] of Object.entries(c.perBucket)) { const b = bucketById(id); if (b) { b.balance -= amt; logEntry({ acct: 'hysa', kind: 'undo', bucketId: id, amount: -amt, note: 'Undid ' + monthName(m) + ' close-out' }); } }
  const next = shiftMonth(m, 1);
  for (const [sid, v] of Object.entries(c.carry)) { if (S.adj[next]) { S.adj[next][sid] = (S.adj[next][sid] || 0) - v; if (!S.adj[next][sid]) delete S.adj[next][sid]; } }
  delete S.closes[m]; S.closedThrough = shiftMonth(m, -1); save();
  return m;
}

/* ---------- security: passcode (PBKDF2) + Face ID (device passkey) ---------- */
async function pbkdf2(pin, saltB64, iter, bits = 256) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(saltB64), iterations: iter }, key, bits);
}
async function setPin(pin) { const salt = b64(rand(16)); const iter = 150000; S.sec = { salt, iter, hash: b64(await pbkdf2(pin, salt, iter)) }; save(); }
async function checkPin(pin) { return !!S.sec && b64(await pbkdf2(pin, S.sec.salt, S.sec.iter)) === S.sec.hash; }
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

/* ---------- backup: encrypted with the passcode ---------- */
async function aesKey(pin, saltB64) {
  const bits = await pbkdf2(pin, saltB64, 200000);
  return crypto.subtle.importKey('raw', bits, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function makeBackup(pin) {
  const salt = b64(rand(16)), iv = rand(12);
  const data = clone(S); data.faceId = null;
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(pin, salt), new TextEncoder().encode(JSON.stringify(data)));
  return JSON.stringify({ app: 'LaMonnaie', kind: 'backup', v: 2, created: new Date().toISOString(), salt, iv: b64(iv), data: b64(ct) });
}
async function readBackup(text, pin) {
  const f = JSON.parse(text);
  if (f.app !== 'LaMonnaie' || !f.data) throw new Error('notbackup');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(f.iv) }, await aesKey(pin, f.salt), unb64(f.data));
  return migrate(JSON.parse(new TextDecoder().decode(pt)));
}
async function shareBackup(text) {
  const name = 'LaMonnaie backup ' + today() + '.json';
  const file = new File([text], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'LaMonnaie backup' }); return true; }
    catch (e) { if (e && e.name === 'AbortError') return false; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  return true;
}

/* ---------- UI state ---------- */
const ui = {
  unlocked: false, tab: 'home', budgetMonth: monthOf(today()), open: {}, hiddenAt: 0,
  pin: '', pinBad: false, pinFails: 0, pinLockUntil: 0,
  setup: { step: 0, pin1: '', pin: '', openCat: null },
  sheet: null, close: null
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
  fwd: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
  cal: '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4M9 15l2 2 4-4"/></svg>',
  check: '<svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="#FFF" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  swap: '<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 7h12l-3-3M17 17H5l3 3"/></svg>'
};

/* ---------- toast & alert ---------- */
let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
}
function ask({ title, msg = '', ok = 'OK', cancel = 'Cancel', danger = false }) {
  return new Promise((resolve) => {
    const root = $('#alert-root');
    root.innerHTML = `<div class="alert-dim"></div><div class="alert" role="alertdialog" aria-modal="true" aria-labelledby="a-t"><div class="a-body"><p class="a-title" id="a-t">${esc(title)}</p>${msg ? `<p class="a-msg">${esc(msg)}</p>` : ''}</div>
      <div class="a-btns">${cancel ? `<button data-a="0">${esc(cancel)}</button>` : ''}<button data-a="1" class="ok ${danger ? 'danger' : ''}">${esc(ok)}</button></div></div>`;
    root.querySelectorAll('[data-a]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); root.innerHTML = ''; resolve(b.dataset.a === '1'); }));
    setTimeout(() => { const b = root.querySelector('.ok'); b && b.focus(); }, 50);
  });
}

/* ---------- render root ---------- */
function applyTheme() { document.documentElement.dataset.theme = S.theme || 'system'; }
const TAB_TITLES = { home: 'Home', budget: 'Budget', savings: 'Savings', settings: 'Settings' };
function render() {
  applyTheme();
  const app = $('#app');
  if (!S.setupDone) app.innerHTML = renderSetup();
  else if (!ui.unlocked) app.innerHTML = renderLock();
  else if (ui.close) app.innerHTML = renderClose();
  else app.innerHTML = `<div class="topbar" id="topbar">${TAB_TITLES[ui.tab]}</div>` + renderTab() + renderTabbar();
  afterRender();
}
function afterRender() {
  document.querySelectorAll('[data-count]').forEach((el) => {
    const target = Number(el.dataset.count); if (el.dataset.done) return; el.dataset.done = '1';
    const t0 = performance.now(), dur = 750;
    const step = (t) => { const p = Math.min(1, (t - t0) / dur); const e = 1 - Math.pow(1 - p, 3); el.textContent = money(Math.round(target * e)); if (p < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
  const am = document.getElementById('d-amount'); if (am) sizeAmount(am);
  const af = document.querySelector('[data-autofocus]'); if (af && !af.dataset.focused) { af.dataset.focused = '1'; setTimeout(() => af.focus(), 80); }
  onScroll();
}
function onScroll() { const tb = $('#topbar'); if (tb) tb.classList.toggle('show', window.scrollY > 48); }
window.addEventListener('scroll', onScroll, { passive: true });

/* money field with a fixed $ sign */
const moneyField = (attrs, value, cls = '') => `<div class="money-field ${cls}"><span aria-hidden="true">$</span><input inputmode="decimal" autocomplete="off" placeholder="0.00" value="${esc(centsToInput(value))}" ${attrs}></div>`;

/* ---------- keypad (shared by lock, setup, passcode sheets) ---------- */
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
  render(); window.scrollTo(0, 0);
  setTimeout(promptPayday, 450);
}
let faceBusy = false;
async function faceUnlock() {
  if (faceBusy) return; faceBusy = true;
  try { if (await faceIdCheck()) unlock(); }
  catch (e) { toast('Face ID didn’t work. Use your passcode.'); }
  finally { faceBusy = false; }
}

/* ---------- setup wizard ---------- */
const SETUP_STEPS = 8;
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
    <button class="btn" data-act="setup-next">Get started</button>
    <button class="link-btn" data-act="restore" style="align-self:center">Restore from a backup</button>`;
  } else if (step === 1) {
    body = `<h1 class="title rise">What should we call you?</h1>
      <label class="field rise">Your name<input class="input" id="f-name" value="${esc(S.profile.name)}" placeholder="First name" autocomplete="given-name" data-autofocus></label>
      <div style="flex:1"></div><button class="btn" data-act="setup-name">Continue</button>`;
  } else if (step === 2) {
    const confirming = !!st.pin1;
    body = `<div style="text-align:center;display:flex;flex-direction:column;align-items:center">
      <h1 class="title rise" style="font-size:28px">${confirming ? 'Enter it again' : 'Create a passcode'}</h1>
      <p class="sub" style="margin-top:6px">${confirming ? 'Just to be sure.' : '6 digits. It unlocks the app and protects your backups.'}</p>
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
    const weds = recentWednesdays(3); const sel = st.payday || weds[0]; const other = !weds.includes(sel);
    const label = (d, i) => (i === 0 && d === today() ? 'Today' : i === 0 ? 'This week' : i === 1 ? 'Last week' : '2 weeks ago');
    body = `<h1 class="title rise">Your paycheck</h1>
      <p class="sub rise" style="font-size:15px">You’re paid every other Wednesday. The app will ask how much each payday, since it can change.</p>
      <div class="card rise" style="display:flex;flex-direction:column;gap:12px">
        <p class="field" style="margin:0">When was your most recent payday?</p>
        <div class="grid3">${weds.map((d, i) => `<button class="chip ${d === sel ? 'on' : ''}" data-act="setup-payday" data-id="${d}" style="flex-direction:column;justify-content:center;gap:0;height:58px;border-radius:14px"><span style="font-size:15px;font-weight:600">${parseYmd(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span><span style="font-size:12px;opacity:.85">${label(d, i)}</span></button>`).join('')}</div>
        <button class="link-btn" data-act="setup-payday-other" style="align-self:flex-start;padding:0;font-size:15px">${other ? 'Payday: ' + niceDate(sel) + ' · change' : 'Other date…'}</button>
        ${st.otherOpen ? `<input class="input" type="date" id="f-anchor" value="${esc(sel)}" data-in="setup-anchor">` : ''}
      </div>
      <div class="card rise" style="display:flex;flex-direction:column;gap:14px">
        <label class="field">How much was that paycheck?${moneyField('id="f-pay"', st.payAmt || 0)}</label>
        <label class="field">Any backpay or bonus in it? (optional)${moneyField('id="f-extra"', st.payExtra || 0)}</label>
        <p class="small sub">Backpay or a bonus counts fully in the month you get it. The regular amount is split across the 10 workdays it covers (Mon–Fri of payday’s week and the week before).</p>
      </div>
      <div style="flex:1"></div>
      <button class="btn" data-act="setup-pay">Continue</button>
      <button class="link-btn" data-act="setup-next" style="align-self:center">Skip for now</button>`;
  } else if (step === 5) {
    body = `<h1 class="title rise">Pick your categories</h1>
      <p class="sub rise" style="font-size:15px">Switch on what you use. Tap a name to choose its subcategories or add your own.</p>
      ${categoryEditor()}
      <button class="btn" data-act="setup-next" style="margin-top:6px">Continue</button>`;
  } else if (step === 6) {
    body = `<h1 class="title rise">Monthly budgets</h1>
      <p class="sub rise" style="font-size:15px">How much for each, per month? Leave a box empty for $0. You can change these anytime in Settings.</p>
      ${budgetEditor()}
      <button class="btn" data-act="setup-next" style="margin-top:6px">Continue</button>`;
  } else if (step === 7) {
    body = `<h1 class="title rise">Your savings</h1>
      <p class="sub rise" style="font-size:15px">What’s in each account today? Split your HYSA into buckets so the total matches your bank. You can skip this and add it later.</p>
      ${savingsStartEditor()}
      <button class="btn" data-act="setup-savings" style="margin-top:6px">Continue</button>`;
  } else {
    const m = monthSummary(monthOf(today()));
    body = `<div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:14px">
      <div style="width:84px;height:84px;border-radius:42px;background:#34C759;display:flex;align-items:center;justify-content:center;box-shadow:0 12px 28px rgba(52,199,89,.35)" class="rise">${I.check}</div>
      <h1 class="title rise">You’re all set${S.profile.name ? ', ' + esc(S.profile.name) : ''}</h1>
      <p class="sub rise" style="font-size:15px;max-width:320px;line-height:1.5">Monthly budget: <b class="num">${money(m.budget)}</b>${S.pay.anchor ? `<br>Paydays: every other Wednesday` : ''}<br>Savings: <b class="num">${money(allTotal())}</b></p>
    </div>
    <button class="btn" data-act="setup-finish">Open LaMonnaie</button>`;
  }
  return `<div class="screen plain">${bar}${back}${body}</div>`;
}
function keepSetupPay() {
  const st = ui.setup; const a = $('#f-pay'), e = $('#f-extra'), d = $('#f-anchor');
  if (a) st.payAmt = toCents(a.value); if (e) st.payExtra = toCents(e.value); if (d && d.value) st.payday = d.value;
}
function savingsStartEditor() {
  return `<div class="card tight">
    <div class="between" style="padding:14px 16px 6px"><b>HYSA buckets</b><b class="num" id="hysa-total">${money(hysaTotal())}</b></div>
    ${buckets().map((b) => `<label class="list-row"><span class="dot" style="background:${b.color}"></span><span class="grow" style="font-size:15px">${esc(b.name)}</span>${moneyField(`data-in="bucket-start" data-id="${b.id}" aria-label="${esc(b.name)}"`, b.balance, 'mini')}</label>`).join('')}
  </div>
  <div class="card tight">
    <label class="list-row"><span class="grow" style="font-size:16px;font-weight:600">Roth IRA</span>${moneyField('id="f-roth"', S.roth.balance, 'mini')}</label>
    <label class="list-row"><span class="grow" style="font-size:16px;font-weight:600">Fidelity brokerage</span>${moneyField('id="f-fid"', S.fid.balance, 'mini')}</label>
  </div>
  <p class="small sub" style="margin:0 4px">Rename, add or remove buckets later in Settings › HYSA buckets.</p>`;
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
      ${isOpen ? `<div style="padding:0 16px 12px 38px;display:flex;flex-direction:column;gap:2px;animation:fade .3s both">
        ${c.subs.map((s) => `<div class="between" style="min-height:44px"><span style="font-size:15px">${esc(s.name)}</span>
          <span class="row">${s.custom ? `<button class="link-btn" data-act="sub-del" data-cat="${c.id}" data-id="${s.id}" style="color:var(--red);font-size:14px">Remove</button>` : ''}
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
  return `<div class="card" style="display:flex;justify-content:space-between;align-items:baseline"><span class="sub">Total per month</span><b class="num" id="budget-total" style="font-size:22px">${money(budgetTotal())}</b></div>
  ${cats.map((c) => `<div class="card tight">
    <div class="row" style="padding:14px 16px 6px"><span class="dot" style="background:${c.color}"></span><b>${esc(c.name)}</b></div>
    ${c.subs.filter((s) => s.on).map((s) => `<label class="list-row" style="min-height:50px"><span class="grow" style="font-size:15px">${esc(s.name)}</span>
      ${moneyField(`data-in="budget" data-cat="${c.id}" data-id="${s.id}" aria-label="${esc(c.name + ' ' + s.name)} budget"`, s.budget, 'mini')}</label>`).join('') || '<p class="small sub" style="padding:0 16px 14px">No subcategories switched on.</p>'}
  </div>`).join('')}`;
}

/* ---------- main tabs ---------- */
function renderTabbar() {
  const t = (id, label, icon) => `<button class="tab ${ui.tab === id ? 'on' : ''}" data-act="tab" data-id="${id}" aria-label="${label}" ${ui.tab === id ? 'aria-current="page"' : ''}>${icon}${label}</button>`;
  return `<nav class="tabbar" aria-label="Main">${t('home', 'Home', I.home)}${t('budget', 'Budget', I.budget)}
    <button class="tab-add" data-act="add" aria-label="Add expense">${I.plus}</button>${t('savings', 'Savings', I.bank)}${t('settings', 'Settings', I.settings)}</nav>`;
}
function renderTab() {
  if (ui.tab === 'budget') return renderBudget();
  if (ui.tab === 'savings') return renderSavings();
  if (ui.tab === 'settings') return renderSettings();
  return renderHome();
}

const subName = (x) => { const [c, sb] = findSub(x.subId); return sb ? sb.name : 'Expense'; };
function txnRow(x) {
  if (x.type === 'income') {
    return `<button class="list-row" data-act="edit" data-id="${x.id}" style="padding-left:0;padding-right:0">
      <span class="txn-icon" style="color:var(--green)">$</span>
      <span class="grow"><span style="display:block;font-size:15px;font-weight:500">${esc(x.note || x.source)}</span><span class="small sub">Income · ${niceDate(x.date)}${x.extra ? ' · incl. ' + money(x.extra) + ' extra' : ''}</span></span>
      <span class="num" style="font-weight:600;color:var(--green)">${money(isPaycheck(x) ? paycheckTotal(x) : x.amount, { sign: true })}</span></button>`;
  }
  const c = catById(x.catId), s = subById(c, x.subId);
  return `<button class="list-row" data-act="edit" data-id="${x.id}" style="padding-left:0;padding-right:0">
    <span class="txn-icon" style="color:${c ? c.color : 'var(--sub)'}">${esc((c ? c.name : '?').charAt(0))}</span>
    <span class="grow"><span style="display:block;font-size:15px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(x.note || (s ? s.name : 'Expense'))}${x.unpaid ? ' <span class="pill" style="color:var(--orange)">Not paid</span>' : ''}</span><span class="small sub">${esc(c ? c.name : 'Deleted')}${s ? ' · ' + esc(s.name) : ''} · ${niceDate(x.date)}</span></span>
    <span class="num" style="font-weight:600;${x.unpaid ? 'color:var(--orange)' : ''}">${money(-x.amount)}</span></button>`;
}
const sortTxns = (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.at || 0) - (a.at || 0));

function renderHome() {
  const m = monthOf(today()); const sum = monthSummary(m);
  const pct = sum.budget ? Math.min(100, Math.round(sum.spent / sum.budget * 100)) : 0;
  const np = nextPayday(); const due = dueMonth(); const pending = pendingPaydays();
  const earned = earnedIn(m); const paidOut = paidSpentIn(m); const have = earned - paidOut; const held = heldFor(m);
  const dues = allUnpaid(m); const dueTotal = dues.reduce((t, x) => t + x.amount, 0);
  const recent = S.txns.slice().sort(sortTxns).slice(0, 8);
  const hour = new Date().getHours();
  const hello = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const cats = sum.cats.filter((c) => c.budget || c.spent);
  return `<main class="screen">
    <div class="rise"><p class="eyebrow">${esc(hello)}${S.profile.name ? ', ' + esc(S.profile.name) : ''}</p><h1 class="title">${monthName(m)}</h1></div>
    <section class="card rise">
      <p class="sub">You have this month</p>
      <p class="big num" style="margin:4px 0 14px;color:${have < 0 ? 'var(--red)' : 'inherit'}" data-count="${have}">${money(have)}</p>
      <div class="bar thick" style="display:flex"><span class="bar-fill" style="width:${earned ? Math.min(100, Math.round(paidOut / earned * 100)) : (paidOut ? 100 : 0)}%;background:${have < 0 ? 'var(--red)' : 'var(--accent)'}"></span>${dueTotal && earned ? `<span class="bar-fill" style="width:${Math.max(0, Math.min(100 - Math.round(paidOut / earned * 100), Math.round(dueTotal / earned * 100)))}%;background:var(--orange);opacity:.55;border-radius:0"></span>` : ''}</div>
      <div class="grid2" style="margin-top:12px;gap:8px">
        <div><p class="small sub">Earned so far</p><p class="num" style="font-size:17px;font-weight:600;color:var(--green)">${money(earned)}</p></div>
        <div style="text-align:right"><p class="small sub">Paid out</p><p class="num" style="font-size:17px;font-weight:600">${money(paidOut)}</p></div>
      </div>
      ${dueTotal ? `<button class="sub-row" data-act="tab" data-id="budget" style="margin-top:12px;padding:10px 12px;border-radius:12px;background:var(--warn-bg);display:block">
        <span class="between" style="font-size:14px"><span style="color:var(--orange);font-weight:700">Still to pay</span><b class="num" style="color:var(--orange)">${money(dueTotal)}</b></span>
        <span class="small" style="display:block;margin-top:3px;color:var(--text)">${dues.length === 1 ? esc(subName(dues[0])) : dues.length + ' bills'} not paid yet · after bills you’ll have <b class="num">${money(have - dueTotal)}</b></span></button>` : ''}
      ${held.total ? `<p class="small" style="margin-top:12px;padding:10px 12px;border-radius:12px;background:var(--soft);line-height:1.4">Set aside <b class="num">${money(held.total)}</b> for ${monthName(held.next)}: it’s from your ${held.list.map((h) => parseYmd(h.t.payday).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })).join(' & ')} paycheck but covers ${monthName(held.next)} days. It’s not counted above.</p>` : ''}
      <button class="sub-row between" data-act="tab" data-id="budget" style="margin-top:12px;padding-top:10px;border-top:0.5px solid var(--line)"><span class="small sub">Budget: ${money(sum.budget, { whole: true })} · <span style="color:${sum.left < 0 ? 'var(--red)' : 'var(--sub)'}">${sum.left < 0 ? money(-sum.left, { whole: true }) + ' over' : money(sum.left, { whole: true }) + ' left'}</span></span><span class="small" style="color:var(--link);font-weight:500">Budget ›</span></button>
    </section>
    ${pending.length ? `<button class="banner rise pressable" data-act="payday-open" style="background:linear-gradient(160deg,#3DDC6B 0%,#28A745 55%,#1A7F37 100%);box-shadow:0 10px 26px rgba(26,127,55,.3), inset 0 1px 0 rgba(255,255,255,.25)">
      <span style="width:28px;height:28px;display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:700">$</span>
      <span class="grow"><span style="display:block;font-size:16px;font-weight:600">${pending.length > 1 ? pending.length + ' paydays to enter' : 'Payday ' + niceDate(pending[0])}</span><span style="display:block;font-size:13px;opacity:.92">Enter how much you got paid</span></span>
      <span aria-hidden="true">${I.fwd}</span></button>` : ''}
    ${due ? `<button class="banner rise pressable" data-act="close-start">${I.cal}
      <span class="grow"><span style="display:block;font-size:16px;font-weight:600">Close out ${monthName(due)}</span><span style="display:block;font-size:13px;opacity:.92">Review, then move leftovers to your HYSA</span></span>
      <span aria-hidden="true">${I.fwd}</span></button>` : ''}
    <div class="grid2 rise">
      <div class="card" style="padding:16px"><p class="small sub">Next payday</p>
        ${np ? `<p style="font-size:17px;font-weight:600;margin-top:4px">${niceDate(np)}</p><p class="small" style="font-weight:500;color:var(--green);margin-top:2px">${pendingPaydays().length ? 'Enter last paycheck ›' : 'Every other Wed'}</p>`
             : `<button class="link-btn" data-act="goto-pay" style="padding:0">Set paycheck ›</button>`}</div>
      <button class="card pressable" data-act="tab" data-id="savings" style="padding:16px;border:0;text-align:left;width:100%"><p class="small sub">HYSA</p>
        <p class="num" style="font-size:17px;font-weight:600;margin-top:4px">${money(hysaTotal())}</p>
        <p class="small" style="margin-top:2px;color:var(--link);font-weight:500">${buckets().length} buckets ›</p></button>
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
      <div class="between" style="margin-bottom:4px"><h2 class="h2">Recent</h2></div>
      ${recent.length ? recent.map(txnRow).join('') : `<p class="empty">Nothing yet. Tap <b>＋</b> to add your first expense.</p>`}
    </section>
  </main>`;
}

function renderBudget() {
  const m = ui.budgetMonth; const sum = monthSummary(m); const closed = m <= S.closedThrough && S.closes[m];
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
    <p class="small sub" style="margin:0 4px">${closed ? `${monthName(m)} is closed out: ${money(S.closes[m].total)} went to your HYSA.` : 'Open a category. ○ not paid · <span style="color:var(--orange)">◌</span> due · <span style="color:var(--green)">✓</span> paid. Tap any line to mark it paid.'}</p>
    ${sum.cats.map((c) => { const open = !!ui.open[c.cat.id]; const p = c.budget ? Math.min(100, Math.round(c.spent / c.budget * 100)) : (c.spent ? 100 : 0); const over = c.left < 0;
      return `<section class="card tight rise">
        <button data-act="toggle-cat" data-id="${c.cat.id}" aria-expanded="${open}" style="width:100%;border:0;background:none;text-align:left;padding:16px;display:flex;flex-direction:column;gap:10px">
          <span class="row" style="width:100%"><span class="dot" style="background:${c.cat.color}"></span><span class="grow" style="font-size:17px;font-weight:600">${esc(c.cat.name)}</span>
            <span class="num" style="color:${over ? 'var(--red)' : 'var(--sub)'};font-size:14px">${over ? money(-c.left) + ' over' : money(c.left) + ' left'}</span>
            <span class="sub" style="display:inline-block;transition:transform .3s;transform:rotate(${open ? 90 : 0}deg)">›</span></span>
          <span class="bar" style="display:block;width:100%;height:6px"><span class="bar-fill" style="width:${p}%;background:${over ? 'var(--red)' : c.cat.color}"></span></span>
        </button>
        ${open ? `<div style="padding:0 16px 8px;animation:fade .3s both">
          <div class="btable chk head"><span aria-hidden="true"></span><span>Item</span><span class="r">Budget</span><span class="r">Spent</span><span class="r">Left</span></div>
          ${c.rows.map((r) => { const a = (S.adj[m] && S.adj[m][r.sub.id]) || 0; const pl = paidList(r.sub.id, m); const pt = pl.length; const ptAmt = pl.reduce((t, x) => t + x.amount, 0); const due = unpaidTxns(r.sub.id, m); const dueAmt = due.reduce((t, x) => t + x.amount, 0);
            return `<div class="btable chk">
            <button class="paid-check ${due.length ? 'due' : pt ? 'on' : ''}" data-act="paybill" data-id="${r.sub.id}" role="checkbox" aria-checked="${due.length ? 'mixed' : !!pt}" aria-label="${esc(r.sub.name)} ${due.length ? 'not paid yet' : 'paid'}">${due.length ? '' : pt ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#FFF" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>' : ''}</button>
            <button class="sub-row" data-act="paybill" data-id="${r.sub.id}" style="font-weight:500;font-size:14px;padding:4px 0">${esc(r.sub.name)}${dueAmt ? `<span class="small" style="display:block;color:var(--orange);font-weight:600">Due ${money(dueAmt)}</span>` : ''}${pt ? `<span class="small" style="display:block;color:var(--green);font-weight:500">Paid ${money(ptAmt, { whole: true })}${pt > 1 ? ' · ' + pt + ' payments' : ''}</span>` : ''}${a ? `<span class="small" style="display:block;color:var(--red);font-weight:400">${money(a)} from last month</span>` : ''}</button>
            <span class="r sub num">${money(r.budget, { whole: true })}</span><span class="r sub num">${money(r.spent, { whole: true })}</span>
            <span class="r num" style="font-weight:600;color:${r.left < 0 ? 'var(--red)' : 'var(--text)'}">${money(r.left, { whole: true })}</span></div>`; }).join('')}
        </div>` : ''}
      </section>`; }).join('') || '<div class="card empty">No categories switched on. Go to Settings › Categories.</div>'}
  </main>`;
}

function renderSavings() {
  const tot = hysaTotal(); const all = allTotal();
  const acts = S.log.slice().sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 12);
  const bar = tot > 0 ? buckets().filter((b) => b.balance > 0).map((b) => `<span class="bar-fill" style="width:${(b.balance / tot * 100).toFixed(2)}%;background:${b.color}"></span>`).join('') : '';
  const act = (id, sym, label) => `<button class="action" data-act="money" data-id="${id}"><span>${sym}</span><span>${label}</span></button>`;
  return `<main class="screen">
    <h1 class="title rise">Savings</h1>
    <section class="hero rise">
      <p class="sub">All accounts</p>
      <p class="big num" style="font-size:40px;margin:4px 0 14px" data-count="${all}">${money(all)}</p>
      <div class="grid3" style="position:relative;z-index:1">
        <div><p class="small sub">HYSA</p><p class="num" style="font-weight:600;margin-top:2px">${money(tot, { whole: true })}</p></div>
        <div><p class="small sub">Roth IRA</p><p class="num" style="font-weight:600;margin-top:2px">${money(S.roth.balance, { whole: true })}</p></div>
        <div><p class="small sub">Fidelity</p><p class="num" style="font-weight:600;margin-top:2px">${money(S.fid.balance, { whole: true })}</p></div>
      </div>
    </section>
    <section class="card rise">
      <div class="between" style="align-items:baseline"><h2 class="h2">HYSA</h2><span class="num" style="font-size:22px;font-weight:700">${money(tot)}</span></div>
      <button class="link-btn" data-act="check-bank" style="padding:0;font-size:14px">Does this match your bank? Check ›</button>
      <div class="stackbar" style="margin:10px 0 6px">${bar}</div>
      ${buckets().map((b) => `<button class="list-row" data-act="bucket" data-id="${b.id}" style="padding-left:0;padding-right:0;min-height:46px">
        <span class="dot" style="background:${b.color}"></span><span class="grow" style="font-size:15px">${esc(b.name)}${b.general ? ' <span class="pill">Default</span>' : ''}</span>
        <span class="num" style="font-weight:600;color:${b.balance < 0 ? 'var(--red)' : 'var(--text)'}">${money(b.balance)}</span><span class="chev" aria-hidden="true">›</span></button>`).join('')}
      <div class="actions" style="margin-top:14px">${act('deposit', '+', 'Deposit')}${act('withdraw', '−', 'Withdraw')}${act('interest', '%', 'Interest')}${act('move', '⇄', 'Move')}${act('toroth', '→', 'To Roth')}</div>
    </section>
    ${[['roth', 'Roth IRA', S.roth], ['fid', 'Fidelity brokerage', S.fid]].map(([id, name, a]) => `<section class="card rise between" style="padding:16px 18px">
      <div><p style="font-size:17px;font-weight:600">${name}</p><p class="small sub" style="margin-top:2px">One total${a.updated ? ' · updated ' + niceDate(a.updated) : ''}</p></div>
      <div style="text-align:right"><p class="num" style="font-size:17px;font-weight:700">${money(a.balance)}</p><button class="link-btn" data-act="acct-update" data-id="${id}" style="min-height:32px;font-size:15px;padding:0">Update</button></div></section>`).join('')}
    <section class="card rise" style="padding-bottom:8px">
      <h2 class="h2" style="margin-bottom:4px">Activity</h2>
      ${acts.length ? acts.map(logRow).join('') : '<p class="empty">Deposits, withdrawals, interest and month-end sweeps show up here.</p>'}
    </section>
  </main>`;
}
const KIND_LABEL = { start: 'Starting balance', deposit: 'Deposit', withdraw: 'Withdrawal', interest: 'Interest', sweep: 'Month-end sweep', move: 'Moved', toroth: 'To Roth IRA', update: 'Balance update', check: 'Matched to bank', undo: 'Undo close-out', rename: 'Renamed' };
function logRow(e) {
  const b = bucketById(e.bucketId); const to = bucketById(e.toId);
  const where = e.acct === 'roth' ? 'Roth IRA' : e.acct === 'fid' ? 'Fidelity' : e.kind === 'move' ? `${b ? b.name : '?'} → ${to ? to.name : '?'}` : e.kind === 'toroth' ? `from ${b ? b.name : '?'}` : (b ? b.name : 'HYSA');
  const amt = e.kind === 'move' ? money(e.amount) : money(e.amount, { sign: true });
  const cls = e.kind === 'move' ? '' : (e.amount < 0 ? 'amt-neg' : 'amt-pos');
  return `<div class="list-row" style="padding-left:0;padding-right:0;min-height:50px"><span class="grow"><span style="display:block;font-size:15px;font-weight:500">${esc(e.note || KIND_LABEL[e.kind] || e.kind)}</span>
    <span class="small sub">${esc(KIND_LABEL[e.kind] || '')}${e.note ? '' : ''} · ${esc(where)} · ${niceDate(e.date)}</span></span><span class="num ${cls}" style="font-weight:600">${amt}</span></div>`;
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
  const row = (tile, color, label, value, act, labelColor) => `<button class="list-row" data-act="${act}"><span class="tile" style="background:${color}">${tile}</span><span class="grow" style="font-size:16px;${labelColor ? 'color:' + labelColor : ''}">${label}</span><span class="sub num" style="font-size:15px">${value}</span><span class="chev" aria-hidden="true">›</span></button>`;
  const ruleCount = Object.keys(S.sweep).filter((k) => findSub(k)[1] && bucketById(S.sweep[k])).length;
  const lastClose = S.closes[S.closedThrough];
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
      ${row('$', '#1A7F37', 'Paydays', S.pay.anchor ? 'Every other Wed' : 'Set up', 'edit-pay')}
      ${row('C', '#1E4E9C', 'Categories', activeCats().length + ' on', 'edit-cats')}
      ${row('B', '#B25000', 'Monthly budgets', money(budgetTotal(), { whole: true }), 'edit-budgets')}
    </div></div>
    <div class="rise"><p class="group-label">Savings</p><div class="card tight">
      ${row('H', '#8E3BBF', 'HYSA buckets', buckets().length, 'edit-buckets')}
      ${row('→', '#B25000', 'Month-end sweep rules', ruleCount + ' rules', 'edit-sweep')}
      ${lastClose ? row('↺', '#636366', 'Undo ' + monthName(S.closedThrough) + ' close-out', '', 'undo-close') : ''}
    </div></div>
    <div class="rise"><p class="group-label">Data</p><div class="card tight">
      ${row('↑', '#1E4E9C', 'Back up to Files / iCloud', S.lastBackup ? niceDate(S.lastBackup) : 'Never', 'backup')}
      ${row('↓', '#636366', 'Restore from a backup', '', 'restore')}
      ${row('!', '#D70015', 'Erase everything', '', 'erase', 'var(--red)')}
    </div></div>
    <p class="small sub" style="text-align:center;margin-top:14px;line-height:1.5">Everything stays on this iPhone. No bank connection.<br>LaMonnaie ${VERSION}</p>
  </main>`;
}

/* ---------- month-end close-out (full screen) ---------- */
function renderClose() {
  const c = ui.close; const m = c.m; const r = closeCalc(m);
  const steps = `<div class="steps">${[1, 2, 3].map((i) => `<span class="${i <= c.step ? 'on' : ''}"></span>`).join('')}</div>`;
  const head = `<div class="between"><button class="link-btn" data-act="close-exit" style="min-width:64px;text-align:left">${c.step === 4 ? '' : 'Close'}</button><b style="font-size:17px">Close out ${monthName(m)}</b><span style="min-width:64px"></span></div>`;
  let body = '';
  if (c.step === 1) {
    const zero = []; for (const cs of r.sum.cats) for (const row of cs.rows) if (row.budget > 0 && row.spent === 0) zero.push(row);
    body = `<div class="rise"><h1 class="title" style="font-size:28px">Anything missing?</h1><p class="sub" style="margin-top:6px;font-size:15px">Record any payments you forgot before money moves.</p></div>
      ${zero.length ? `<section class="card tight rise">${zero.map((row) => `<div class="list-row"><span class="txn-icon" style="color:${row.cat.color}">${esc(row.cat.name.charAt(0))}</span>
        <span class="grow"><span style="display:block;font-size:16px;font-weight:600">${esc(row.sub.name)}</span><span class="small sub">${esc(row.cat.name)} · nothing logged · ${money(row.budget, { whole: true })} budget</span></span>
        <button class="chip" data-act="close-add" data-cat="${row.cat.id}" data-id="${row.sub.id}" style="color:var(--link);font-weight:600">Add</button></div>`).join('')}</section>
        <p class="small sub" style="margin:0 4px">If you didn’t spend on these, that’s fine: their budget becomes leftover.</p>`
      : `<section class="card rise"><p style="font-size:15px">Every budgeted line has something logged this month.</p></section>`}
      ${(() => { const un = allUnpaid(m); return un.length ? `<section class="card tight rise"><p class="small" style="font-weight:700;color:var(--orange);padding:14px 16px 4px">Still not paid</p>${un.map((x) => `<div class="list-row"><span class="grow"><span style="display:block;font-size:16px;font-weight:600">${esc(subName(x))}</span><span class="small sub">Due ${niceDate(x.date)} · counts against the budget either way</span></span><span class="num" style="font-weight:600;color:var(--orange)">${money(x.amount)}</span><button class="chip" data-act="mark-paid" data-id="${x.id}" style="color:var(--green);font-weight:600">Paid</button></div>`).join('')}</section>` : ''; })()}
      <button class="chip new" data-act="close-add" style="align-self:flex-start">＋ Add something else</button>
      <div style="flex:1"></div>
      <button class="btn" data-act="close-step" data-n="2">Everything’s recorded</button>`;
  } else if (c.step === 2) {
    const byBucket = {}; for (const p of r.pos) (byBucket[p.bucket.id] = byBucket[p.bucket.id] || []).push(p);
    const neg = r.total <= 0;
    body = `<div class="rise"><h1 class="title" style="font-size:28px">${monthName(m)} leftovers</h1>
        <p class="sub" style="margin-top:6px;font-size:15px">${neg ? 'You spent more than you budgeted overall.' : 'Overspending is taken off before the sweep.'}</p></div>
      ${Object.keys(byBucket).length ? `<section class="card rise">${Object.entries(byBucket).map(([bid, list]) => { const b = bucketById(bid);
        return `<p class="small" style="font-weight:700;margin:6px 0 2px;color:${b.color}">To ${esc(b.name)}</p>${list.map((p) => `<div class="close-row"><span class="grow"><span style="display:block;font-size:15px;font-weight:500">${esc(p.sub.name)}</span><span class="small sub">${esc(p.cat.name)}</span></span><span class="num amt-pos" style="font-weight:600">+${money(p.left)}</span></div>`).join('')}`; }).join('')}</section>` : ''}
      ${r.over.length ? `<section class="card rise"><p class="small" style="font-weight:700;margin:6px 0 2px;color:var(--red)">Overspent</p>${r.over.map((o) => `<div class="close-row"><span class="grow"><span style="display:block;font-size:15px;font-weight:500">${esc(o.sub.name)}</span><span class="small sub">${esc(o.cat.name)}${neg ? ' · starts ' + monthName(shiftMonth(m, 1)) + ' ' + money(-o.left) + ' lower' : ''}</span></span><span class="num amt-neg" style="font-weight:600">${money(o.left)}</span></div>`).join('')}</section>` : ''}
      <section class="hero rise" style="display:flex;flex-direction:column;gap:8px">
        ${neg ? `<p style="font-size:15px;position:relative;z-index:1">Over budget by <b class="num">${money(-r.total)}</b> in total, so nothing moves to your HYSA this month.</p>`
          : Object.entries(r.perBucket).map(([id, amt]) => `<div class="between" style="font-size:15px"><span>${esc(bucketById(id).name)}</span><b class="num">+${money(amt)}</b></div>`).join('') +
            `<div style="height:0.5px;background:rgba(255,255,255,.25)"></div><div class="between" style="align-items:baseline"><span>Total to HYSA</span><b class="num" style="font-size:26px">${money(r.total)}</b></div>`}
      </section>
      <div style="flex:1"></div>
      <button class="btn" data-act="close-approve">${neg ? 'Close the month' : 'Approve'}</button>
      <button class="link-btn" data-act="close-step" data-n="1" style="align-self:center">Back</button>`;
  } else {
    const res = c.result; const neg = res.total <= 0; const next = monthName(shiftMonth(m, 1));
    body = `<div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:12px">
      <div class="rise" style="width:84px;height:84px;border-radius:42px;background:#34C759;display:flex;align-items:center;justify-content:center;box-shadow:0 12px 28px rgba(52,199,89,.35)">${I.check}</div>
      <h1 class="title rise" style="font-size:28px">${monthName(m)} closed</h1>
      <p class="sub rise" style="font-size:15px;max-width:300px;line-height:1.45">${neg ? `Nothing moved. Overspent lines start ${next} lower.` : `Buckets updated with ${money(res.total)}.`} Budgets reset for ${next}. Your HYSA, Roth and Fidelity totals carry over.</p>
      <section class="card rise" style="width:100%;text-align:left;margin-top:10px"><p style="font-weight:600">Back up while you’re here?</p><p class="small sub" style="margin-top:4px">Saves an encrypted copy to Files / iCloud Drive.</p>
        <button class="btn small secondary" data-act="backup" style="margin-top:12px">Back up now</button></section>
    </div>
    <button class="btn" data-act="close-exit">Done</button>`;
  }
  return `<div class="screen plain">${c.step < 4 ? steps : ''}${head}${body}</div>`;
}
async function closeApprove() {
  const m = ui.close.m; const r = closeCalc(m);
  if (r.total > 0) {
    const ok = await ask({ title: 'Now move the real money', msg: `This app only tracks numbers. Transfer ${money(r.total)} from your checking account to your HYSA yourself, in your bank’s app.`, ok: 'I’ll transfer it', cancel: 'Not yet' });
    if (!ok) return;
  } else {
    const ok = await ask({ title: 'Close ' + monthName(m) + '?', msg: 'Nothing moves to your HYSA. Each overspent line starts next month lower by the amount it went over.', ok: 'Close month' });
    if (!ok) return;
  }
  ui.close.result = applyClose(m); ui.close.step = 4; render(); window.scrollTo(0, 0);
}

/* ---------- sheets ---------- */
function openSheet(kind, data = {}) { ui.sheet = { kind, ...data }; renderSheet(true); }
function closeSheet() {
  const sh = $('.sheet'); if (!sh) { ui.sheet = null; return; }
  sh.classList.add('closing'); const d = $('.dim'); if (d) d.style.opacity = '0';
  ui.sheet = null;
  setTimeout(() => { if (!ui.sheet) $('#sheet-root').innerHTML = ''; }, 230);
}
const SHEETS = {};
function renderSheet(fresh) {
  const root = $('#sheet-root'); const s = ui.sheet; if (!s) { root.innerHTML = ''; return; }
  const html = SHEETS[s.kind]();
  if (fresh || !$('.sheet', root) || $('.sheet.closing', root)) root.innerHTML = `<div class="dim" data-act="sheet-close"></div><div class="sheet" role="dialog" aria-modal="true">${html}</div>`;
  else { const sh = $('.sheet', root); const top = sh.scrollTop; sh.innerHTML = html; sh.scrollTop = top; }
  afterRender();
}
const sheetHead = (title, left = 'Cancel', right = '') => `<div class="grabber"></div><div class="between"><button class="link-btn" data-act="sheet-close" style="min-width:64px;text-align:left">${left}</button><h2 style="font-size:17px;font-weight:600;text-align:center">${title}</h2><span style="min-width:64px;text-align:right">${right}</span></div>`;
const bucketSelect = (id, selected, label) => `<label class="field">${label}<select class="select" id="${id}">${buckets().map((b) => `<option value="${b.id}" ${b.id === selected ? 'selected' : ''}>${esc(b.name)} · ${money(b.balance)}</option>`).join('')}</select></label>`;

/* add / edit expense */
function newDraft(type = 'expense', preset = {}) {
  const cats = activeCats(); const last = S.txns.filter((x) => x.type === 'expense').sort(sortTxns)[0];
  const cat = (last && catById(last.catId) && catById(last.catId).on) ? catById(last.catId) : cats[0];
  const sub = cat ? (cat.subs.find((s) => s.on) || cat.subs[0]) : null;
  return { type, amount: '', catId: cat ? cat.id : null, subId: sub ? sub.id : null, source: 'Side job', date: today(), note: '', editId: null, newMode: null, ...preset };
}
SHEETS.add = () => {
  const d = ui.sheet.d; const income = d.type === 'income';
  const cat = catById(d.catId); const sub = subById(cat, d.subId);
  const cats = activeCats();
  let picker;
  if (income) {
    picker = `<p class="small sub" style="font-weight:600;margin-bottom:8px">Source</p><div class="chips" style="padding-right:18px">${INCOME_SOURCES.map((x) => `<button class="chip ${d.source === x ? 'on' : ''}" data-act="d-source" data-id="${esc(x)}">${esc(x)}</button>`).join('')}</div>`;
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
    ${income ? '' : `<div class="seg" role="radiogroup" aria-label="Paid status"><button class="${d.unpaid ? '' : 'on'}" data-act="d-paid" data-id="paid" role="radio" aria-checked="${!d.unpaid}">✓ Paid</button><button class="${d.unpaid ? 'on' : ''}" data-act="d-paid" data-id="due" role="radio" aria-checked="${!!d.unpaid}" style="${d.unpaid ? 'color:var(--orange)' : ''}">Not paid yet</button></div>`}
    <div class="card tight">
      <label class="list-row"><span class="grow">${income || !d.unpaid ? 'Date' : 'Due date'}</span><input type="date" class="input" style="width:auto;height:38px;background:var(--soft);border:0" value="${esc(d.date)}" data-in="d-date"></label>
      <label class="list-row"><span>Note</span><input class="grow" placeholder="Optional (store, what for)" value="${esc(d.note)}" data-in="d-note" style="border:0;background:transparent;font:inherit;font-size:16px;text-align:right;color:var(--text);min-width:0"></label>
    </div>
    <button class="btn" data-act="d-save" id="d-save" ${can ? '' : 'disabled'}>${d.editId ? 'Save changes' : (income ? 'Save income' : d.unpaid ? 'Save as due' : 'Save expense')}</button>`;
};
function saveDraft() {
  const d = ui.sheet.d; const amount = toCents(d.amount); const old0 = d.editId && S.txns.find((t) => t.id === d.editId);
  if (amount <= 0) return toast('Enter an amount');
  const x = d.type === 'income'
    ? { type: 'income', amount, source: d.source, date: d.date || today(), note: d.note.trim() }
    : { type: 'expense', amount, catId: d.catId, subId: d.subId, date: d.date || today(), note: d.note.trim(), unpaid: !!d.unpaid, paid: !d.unpaid && !!(old0 && old0.paid) };
  if (x.type === 'expense' && !(catById(x.catId) && subById(catById(x.catId), x.subId))) return toast('Pick a subcategory');
  const old = d.editId && S.txns.find((t) => t.id === d.editId);
  if (old) Object.assign(old, x, { auto: false }); else S.txns.push({ id: uid(), at: Date.now(), ...x });
  save(); closeSheet(); render();
  const closedMonth = monthOf(x.date) <= S.closedThrough && S.closes[monthOf(x.date)];
  if (closedMonth) return toast(`Saved. ${monthName(monthOf(x.date))} is already closed out, so its sweep won’t change.`);
  if (x.type === 'income') toast(`Added ${money(amount, { sign: true })} income`);
  else { const c = catById(x.catId); const s = subById(c, x.subId); const mm = monthOf(x.date); const left = subBudget(s, mm) - spentIn(mm, (t) => t.subId === s.id);
    toast(`${x.unpaid ? 'Due ' : ''}${money(amount)} · ${s.name}: ${left < 0 ? money(-left) + ' over' : money(left) + ' left'}`); }
}

SHEETS.paybill = () => {
  const sh = ui.sheet; const [c, sub] = findSub(sh.subId); const m = sh.m; const pt = paidTxn(sh.subId, m); const due = unpaidTxns(sh.subId, m);
  const b = subBudget(sub, m);
  const dueAmt = due.reduce((t, x) => t + x.amount, 0);
  const spentOther = spentIn(m, (x) => x.subId === sub.id && (!pt || x.id !== pt.id) && !x.unpaid);
  const mode = due.length ? 'due' : pt ? 'paid' : 'new'; const several = paidList(sh.subId, m).length > 1;
  const suggest = mode === 'due' ? dueAmt : pt ? pt.amount : Math.max(0, b - spentOther) || b;
  const date = mode === 'paid' ? pt.date : (m === monthOf(today()) ? today() : m < monthOf(today()) ? lastDayOf(m) : m + '-01');
  return `${sheetHead(mode === 'paid' ? 'Paid' : 'Mark as paid', 'Cancel', '<button class="link-btn" data-act="paybill-save" style="font-weight:600">Save</button>')}
    <div style="text-align:center"><p class="small sub">${esc(c.name)} · ${monthName(m)}</p><h2 class="title" style="font-size:26px;margin-top:2px">${esc(sub.name)}</h2>
      ${several ? `<p class="small" style="color:var(--green);font-weight:600;margin-top:4px">${paidList(sh.subId, m).length} payments so far · ${money(paidList(sh.subId, m).reduce((t, x) => t + x.amount, 0))} · add another</p>` : ''}
      ${mode === 'due' ? `<p class="small" style="color:var(--orange);font-weight:600;margin-top:4px">${due.length > 1 ? due.length + ' bills not paid yet' : 'Not paid yet'} · ${money(dueAmt)}</p>` : ''}</div>
    <div class="card" style="display:flex;flex-direction:column;gap:14px">
      <label class="field">Amount paid${moneyField('id="pb-amt" data-autofocus' + (due.length > 1 ? ' disabled' : ''), suggest)}</label>
      <label class="field">Date paid<input class="input" id="pb-date" type="date" value="${esc(date)}"></label>
      <p class="small sub">Budget ${money(b)}${spentOther ? ' · other spending ' + money(spentOther) : ''}. ${mode === 'due' ? 'Saving marks it paid.' : 'Saving records this as an expense.'}</p>
    </div>
    <button class="btn" data-act="paybill-save">${mode === 'paid' ? 'Save changes' : 'Mark paid'}</button>
    ${mode === 'paid' ? '<button class="link-btn" data-act="paybill-undo" style="align-self:center;color:var(--red)">Mark as not paid</button>' : ''}
    ${mode === 'new' ? '<button class="link-btn" data-act="paybill-due" style="align-self:center">It’s due, not paid yet</button>' : ''}`;
};
SHEETS.name = () => `${sheetHead('Your name', 'Cancel', '<button class="link-btn" data-act="name-save" style="font-weight:600">Save</button>')}
    <label class="field">Name<input class="input" id="f-name" value="${esc(S.profile.name)}" data-autofocus></label>`;
SHEETS.pay = () => {
  const sh = ui.sheet; const np = nextPayday(); const weds = recentWednesdays(3);
  const per = sh.anchor ? payPeriod(sh.anchor) : null;
  const fmt = (d) => parseYmd(d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  return `${sheetHead('Paydays', 'Cancel', '<button class="link-btn" data-act="pay-save" style="font-weight:600">Save</button>')}
    <div class="card" style="display:flex;flex-direction:column;gap:12px">
      <p class="field" style="margin:0">A recent payday</p>
      <div class="grid3">${weds.map((d) => `<button class="chip ${d === sh.anchor ? 'on' : ''}" data-act="pay-anchor" data-id="${d}" style="justify-content:center;height:46px;border-radius:12px">${parseYmd(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</button>`).join('')}</div>
      <label class="field">Or pick a date<input class="input" type="date" value="${esc(sh.anchor || '')}" data-in="pay-anchor"></label>
    </div>
    ${per ? `<div class="card"><p class="small sub" style="line-height:1.45">Each paycheck covers 10 workdays: Monday to Friday of the week before payday and of payday’s week. For ${fmt(sh.anchor)}: <b style="color:var(--text)">${fmt(per.start)} – ${fmt(per.end)}</b>. Weekends aren’t counted.</p></div>` : ''}
    <p class="small sub" style="margin:0 4px">Every other Wednesday from that date, the app asks how much you got.${np ? ' Next: ' + niceDate(np) + '.' : ''}</p>`;
};
SHEETS.payday = () => {
  const sh = ui.sheet; const t = sh.editId && S.txns.find((x) => x.id === sh.editId);
  const per = payPeriod(sh.payday); const fmt = (d) => parseYmd(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const pending = pendingPaydays().length;
  return `${sheetHead(t ? 'Edit paycheck' : 'Payday', t ? 'Cancel' : '', '<button class="link-btn" data-act="payday-save" style="font-weight:600">Save</button>')}
    <div style="text-align:center;padding:6px 0 2px">
      <div style="width:64px;height:64px;border-radius:20px;margin:0 auto 10px;background:linear-gradient(160deg,#34C759,#1A7F37);display:flex;align-items:center;justify-content:center;color:#FFF;font-size:30px;font-weight:700;box-shadow:0 10px 24px rgba(26,127,55,.3)">$</div>
      <h2 class="title" style="font-size:26px">${t ? niceDate(sh.payday) : 'It’s payday!'}</h2>
      <p class="sub" style="margin-top:4px">${t ? '' : niceDate(sh.payday) + ' · '}covers ${fmt(per.start)} – ${fmt(per.end)}${!t && pending > 1 ? ` · ${pending} paydays to enter` : ''}</p>
    </div>
    <div class="card" style="display:flex;flex-direction:column;gap:14px">
      <label class="field">How much did you get paid?${moneyField('id="p-amt" data-autofocus', t ? t.amount : 0)}</label>
      <label class="field">Backpay or bonus included? (optional)${moneyField('id="p-extra"', t ? t.extra || 0 : 0)}</label>
      <p class="small sub">Regular pay is split across the 10 workdays it covers (Mon–Fri, no weekends). Backpay or a bonus counts fully in ${monthName(monthOf(sh.payday))}.</p>
    </div>
    <button class="btn" data-act="payday-save">Save paycheck</button>
    <div class="between">${t ? '<span></span>' : '<button class="link-btn" data-act="payday-later">Not yet</button>'}<button class="link-btn" data-act="payday-none" style="color:var(--red)">${t ? 'Delete paycheck' : 'I wasn’t paid this time'}</button></div>`;
};
SHEETS.cats = () => `${sheetHead('Categories', 'Done')}${categoryEditor()}`;
SHEETS.budgets = () => `${sheetHead('Monthly budgets', 'Done')}<p class="small sub" style="margin:0 4px">Each resets on the 1st of the month.</p>${budgetEditor()}`;
SHEETS.pin = () => {
  const p = ui.sheet;
  const titles = { old: 'Enter current passcode', new1: 'Enter a new passcode', new2: 'Enter it again', backup: 'Enter your passcode', restore: 'Passcode for this backup' };
  const sub = { backup: 'The backup is locked with it.', restore: 'The passcode you had when you made the backup.' };
  return `${sheetHead(p.title || 'Passcode')}
    <div style="text-align:center"><p style="font-size:18px;font-weight:600;margin-top:8px">${titles[p.stage]}</p>${sub[p.stage] ? `<p class="small sub" style="margin-top:4px">${sub[p.stage]}</p>` : ''}${dots(p.pin.length, p.bad)}
    <p class="sub" style="min-height:20px;margin-bottom:10px">${p.bad ? (p.stage === 'new1' ? 'They didn’t match' : 'Wrong passcode') : (p.busy ? 'Working…' : '')}</p>${keypad('pk')}</div>`;
};
SHEETS.erase = () => `${sheetHead('Erase everything')}
    <p class="warn">This deletes every expense, budget, savings balance and setting on this iPhone. It can’t be undone. Back up first if you might want it later.</p>
    <label class="field">Type ERASE to confirm<input class="input" id="f-erase" autocapitalize="characters" autocomplete="off"></label>
    <button class="btn danger" data-act="erase-confirm">Erase everything</button>`;
SHEETS.subtx = () => {
  const [c, s] = findSub(ui.sheet.subId); const m = ui.budgetMonth;
  const list = S.txns.filter((x) => x.type === 'expense' && x.subId === ui.sheet.subId && monthOf(x.date) === m).sort(sortTxns);
  const b = s && c.on && s.on ? subBudget(s, m) : 0, sp = list.reduce((t, x) => t + x.amount, 0);
  return `${sheetHead(esc(s ? s.name : ''), 'Done')}
    <div class="card grid3" style="padding:16px"><div><p class="small sub">Budget</p><b class="num">${money(b)}</b></div><div><p class="small sub">Spent</p><b class="num">${money(sp)}</b></div><div><p class="small sub">Left</p><b class="num" style="color:${b - sp < 0 ? 'var(--red)' : 'var(--green)'}">${money(b - sp)}</b></div></div>
    <div class="card" style="padding:4px 16px">${list.length ? list.map(txnRow).join('') : `<p class="empty">No expenses in ${esc(c ? c.name : '')} › ${esc(s ? s.name : '')} for ${monthName(m)}.</p>`}</div>`;
};

/* savings sheets */
const MONEY_TITLES = { deposit: 'Deposit to HYSA', withdraw: 'Withdraw from HYSA', interest: 'Add interest', move: 'Move between buckets', toroth: 'Move HYSA → Roth IRA' };
SHEETS.money = () => {
  const k = ui.sheet.mk; const gen = generalBucket();
  const from = ui.sheet.from || (k === 'interest' ? S.hysa.interestTo : gen.id);
  let fields = '';
  if (k === 'move') fields = bucketSelect('m-from', from, 'From') + bucketSelect('m-to', ui.sheet.to || (buckets().find((b) => b.id !== from) || gen).id, 'To');
  else fields = bucketSelect('m-from', from, k === 'deposit' || k === 'interest' ? 'Into bucket' : 'From bucket');
  const hint = { deposit: 'Use this for money you add to your HYSA yourself, outside the month-end sweep.', withdraw: 'Pick the bucket you’re spending from, so you always know where money left.', interest: 'Interest from your bank statement.', move: 'Only changes how your HYSA is split. Nothing moves at the bank.', toroth: 'Takes it out of a bucket and adds it to your Roth IRA total.' }[k];
  return `${sheetHead(MONEY_TITLES[k], 'Cancel', '<button class="link-btn" data-act="money-save" style="font-weight:600">Save</button>')}
    <div class="card" style="display:flex;flex-direction:column;gap:14px">
      <label class="field">Amount${moneyField('id="m-amt" data-autofocus', 0)}</label>
      ${fields}
      <label class="field">Date<input class="input" id="m-date" type="date" value="${today()}"></label>
      <label class="field">Note<input class="input" id="m-note" placeholder="Optional"></label>
    </div>
    <p class="small sub" style="margin:0 4px">${hint}${k !== 'move' && k !== 'interest' ? ' Remember to make the real transfer in your bank’s app too.' : ''}</p>`;
};
SHEETS.acct = () => {
  const id = ui.sheet.acct; const a = S[id]; const name = id === 'roth' ? 'Roth IRA' : 'Fidelity brokerage';
  return `${sheetHead(name, 'Cancel', '<button class="link-btn" data-act="acct-save" style="font-weight:600">Save</button>')}
    <div class="card" style="display:flex;flex-direction:column;gap:14px">
      <p class="sub">Now: <b class="num" style="color:var(--text)">${money(a.balance)}</b></p>
      <label class="field">Current balance from ${id === 'roth' ? 'your Roth IRA' : 'Fidelity'}${moneyField('id="a-bal" data-autofocus', a.balance)}</label>
    </div>
    <p class="small sub" style="margin:0 4px">Type the total you see in the account. The app records the change as a balance update.</p>`;
};
SHEETS.check = () => {
  const diff = ui.sheet.diff;
  return `${sheetHead('Check against bank', 'Cancel')}
    <div class="card" style="display:flex;flex-direction:column;gap:14px">
      <p class="sub">LaMonnaie says: <b class="num" style="color:var(--text)">${money(hysaTotal())}</b></p>
      <label class="field">HYSA balance in your bank app${moneyField('id="c-bal" data-in="check" data-autofocus', ui.sheet.bal || 0)}</label>
      <p id="c-diff" style="font-size:15px;font-weight:600">${diffText(diff)}</p>
      ${bucketSelect('c-bucket', generalBucket().id, 'Put the difference in')}
    </div>
    <button class="btn" data-act="check-save">Match my bank</button>`;
};
const diffText = (d) => d === undefined || d === null ? '' : d === 0 ? '✓ They match.' : `Bank is ${money(Math.abs(d))} ${d > 0 ? 'higher' : 'lower'}.`;
SHEETS.bucket = () => {
  const b = bucketById(ui.sheet.id); if (!b) return sheetHead('Bucket', 'Done');
  const list = S.log.filter((e) => e.acct === 'hysa' && (e.bucketId === b.id || e.toId === b.id)).sort((x, y) => (y.at || 0) - (x.at || 0)).slice(0, 30);
  return `${sheetHead(esc(b.name), 'Done')}
    <section class="card" style="text-align:center"><p class="sub">Balance</p><p class="big num" style="font-size:36px">${money(b.balance)}</p></section>
    <div class="grid2"><button class="btn small secondary" data-act="money" data-id="deposit" data-from="${b.id}">Deposit</button><button class="btn small secondary" data-act="money" data-id="withdraw" data-from="${b.id}">Withdraw</button></div>
    <section class="card" style="padding:4px 16px">${list.length ? list.map((e) => { if (e.kind === 'move' && e.toId === b.id) e = { ...e, amount: e.amount, kind: 'move' }; return logRow(e); }).join('') : '<p class="empty">No activity yet.</p>'}</section>`;
};
SHEETS.buckets = () => `${sheetHead('HYSA buckets', 'Done')}
  <p class="small sub" style="margin:0 4px">Rename by editing the name. A bucket can be removed when it’s empty. The default bucket gets leftovers with no rule and can’t be removed.</p>
  <section class="card tight">${buckets().map((b) => `<div class="list-row"><span class="dot" style="background:${b.color}"></span>
    <input class="grow" value="${esc(b.name)}" data-in="bucket-name" data-id="${b.id}" aria-label="Bucket name" style="border:0;background:transparent;font:inherit;font-size:16px;color:var(--text);min-width:0">
    <span class="num sub" style="font-size:14px">${money(b.balance, { whole: true })}</span>
    ${b.general ? '<span class="pill">Default</span>' : `<button class="link-btn" data-act="bucket-del" data-id="${b.id}" style="color:var(--red);font-size:14px">Remove</button>`}</div>`).join('')}
    <div class="row" style="padding:12px 16px;border-top:0.5px solid var(--line)"><input class="input" id="new-bucket" placeholder="New bucket" style="height:44px;font-size:16px"><button class="btn small" style="width:auto;padding:0 16px" data-act="bucket-add">Add</button></div></section>
  <label class="field" style="margin:0 4px">Interest goes to<select class="select" data-in="interest-to">${buckets().map((b) => `<option value="${b.id}" ${b.id === S.hysa.interestTo ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label>`;
SHEETS.sweep = () => {
  const gen = generalBucket();
  return `${sheetHead('Month-end sweep rules', 'Done')}
  <p class="small sub" style="margin:0 4px">At month end, each line’s leftover goes to the bucket you pick here. Anything without a rule goes to ${esc(gen.name)}.</p>
  ${activeCats().map((c) => { const subs = c.subs.filter((s) => s.on); if (!subs.length) return '';
    return `<section class="card tight"><div class="row" style="padding:14px 16px 6px"><span class="dot" style="background:${c.color}"></span><b>${esc(c.name)}</b></div>
    ${subs.map((s) => `<label class="list-row"><span class="grow" style="font-size:15px">${esc(s.name)}</span><select class="select mini" data-in="sweep" data-id="${s.id}">
      ${buckets().map((b) => `<option value="${b.id}" ${(S.sweep[s.id] || gen.id) === b.id ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label>`).join('')}</section>`; }).join('')}`;
};

/* ---------- actions ---------- */
const A = {
  'tab': (el) => { ui.tab = el.dataset.id; if (ui.tab === 'budget') ui.budgetMonth = monthOf(today()); render(); window.scrollTo(0, 0); },
  'add': () => { if (!activeCats().length) { toast('Switch on a category in Settings first'); return; } openSheet('add', { d: newDraft() }); },
  'edit': (el) => { const x = S.txns.find((t) => t.id === el.dataset.id); if (!x) return;
    if (isPaycheck(x)) return openSheet('payday', { payday: x.payday, editId: x.id });
    const d = { ...newDraft(x.type), type: x.type, amount: centsToInput(x.amount), date: x.date, note: x.note || '', editId: x.id };
    if (x.type === 'income') d.source = x.source || 'Other'; else { d.catId = x.catId; d.subId = x.subId; d.unpaid = !!x.unpaid; }
    openSheet('add', { d }); },
  'sheet-close': () => { if (ui.sheet && ui.sheet.kind === 'payday' && !ui.sheet.editId) paydaySnoozed = true; closeSheet(); render(); },
  'open-cat': (el) => { ui.tab = 'budget'; ui.budgetMonth = monthOf(today()); ui.open[el.dataset.id] = true; render(); window.scrollTo(0, 0); },
  'toggle-cat': (el) => { ui.open[el.dataset.id] = !ui.open[el.dataset.id]; render(); },
  'month': (el) => { ui.budgetMonth = shiftMonth(ui.budgetMonth, Number(el.dataset.n)); render(); },
  'sub-txns': (el) => openSheet('subtx', { subId: el.dataset.id }),
  'paybill': (el) => openSheet('paybill', { subId: el.dataset.id, m: ui.budgetMonth }),
  'paybill-save': () => paybillSave(false),
  'paybill-due': () => paybillSave(true),
  'paybill-undo': async () => {
    const sh = ui.sheet; const pt = paidTxn(sh.subId, sh.m); if (!pt) return;
    const keep = await ask({ title: 'Mark as not paid', msg: 'Keep it as a bill that’s still due, or remove the expense?', ok: 'Keep as due', cancel: 'Remove' });
    if (keep) { pt.unpaid = true; pt.paid = false; } else S.txns = S.txns.filter((x) => x.id !== pt.id);
    save(); closeSheet(); render(); toast(keep ? 'Marked as due' : 'Removed');
  },
  'mark-paid': (el) => { const x = S.txns.find((t) => t.id === el.dataset.id); if (!x) return; x.unpaid = false; x.paid = true; x.paidOn = today(); save(); render(); toast(subName(x) + ' paid · ' + money(x.amount)); },
  'goto-budgets': () => openSheet('budgets'),
  'goto-pay': () => A['edit-pay'](),

  /* draft */
  'd-type': (el) => { ui.sheet.d.type = el.dataset.id; renderSheet(); },
  'd-cat': (el) => { const d = ui.sheet.d; d.catId = el.dataset.id; const c = catById(d.catId); const s = c.subs.find((x) => x.on); d.subId = s ? s.id : null; d.newMode = null; renderSheet(); },
  'd-sub': (el) => { ui.sheet.d.subId = el.dataset.id; renderSheet(); },
  'd-paid': (el) => { ui.sheet.d.unpaid = el.dataset.id === 'due'; renderSheet(); },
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
  'd-delete': async () => {
    const d = ui.sheet.d; const x = S.txns.find((t) => t.id === d.editId);
    if (!(await ask({ title: 'Delete this ' + (d.type === 'income' ? 'income' : 'expense') + '?', msg: x ? money(x.amount) + ' on ' + niceDate(x.date) : '', ok: 'Delete', danger: true }))) return;
    S.txns = S.txns.filter((t) => t.id !== d.editId); save(); closeSheet(); render(); toast('Deleted');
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
  'setup-payday': (el) => { ui.setup.payday = el.dataset.id; ui.setup.otherOpen = false; keepSetupPay(); render(); },
  'setup-payday-other': () => { ui.setup.otherOpen = true; keepSetupPay(); render(); },
  'setup-pay': async () => {
    keepSetupPay(); const st = ui.setup; const payday = st.payday || recentWednesdays(1)[0];
    if (parseYmd(payday).getDay() !== 3 && !(await ask({ title: 'That’s not a Wednesday', msg: 'Paydays will be counted every 14 days from ' + niceDate(payday) + '.', ok: 'Use it anyway' }))) return;
    if (payday > today()) return toast('Pick a payday that already happened');
    S.pay.anchor = payday; S.pay.posted = [];
    S.txns = S.txns.filter((x) => !isPaycheck(x));
    if (st.payAmt || st.payExtra) recordPaycheck(payday, st.payAmt || 0, st.payExtra || 0);
    else S.pay.posted.push(payday);
    save(); A['setup-next']();
  },
  'setup-savings': () => {
    S.roth.balance = toCents($('#f-roth').value); S.fid.balance = toCents($('#f-fid').value);
    if (S.roth.balance) S.roth.updated = today(); if (S.fid.balance) S.fid.updated = today();
    S.log = S.log.filter((e) => e.kind !== 'start');
    for (const b of buckets()) if (b.balance) logEntry({ acct: 'hysa', kind: 'start', bucketId: b.id, amount: b.balance });
    if (S.roth.balance) logEntry({ acct: 'roth', kind: 'start', amount: S.roth.balance });
    if (S.fid.balance) logEntry({ acct: 'fid', kind: 'start', amount: S.fid.balance });
    save(); A['setup-next']();
  },
  'setup-finish': () => { S.setupDone = true; save(); ui.unlocked = true; ui.tab = 'home'; render(); window.scrollTo(0, 0); setTimeout(promptPayday, 450); },

  /* category editor */
  'cat-open': (el) => { ui.setup.openCat = ui.setup.openCat === el.dataset.id ? null : el.dataset.id; const c = catById(el.dataset.id); if (c && !c.on) { c.on = true; save(); } refresh(); },
  'cat-toggle': (el) => { const c = catById(el.dataset.id); c.on = !c.on; if (!c.on && ui.setup.openCat === c.id) ui.setup.openCat = null; save(); refresh(); },
  'sub-toggle': (el) => { const s = subById(catById(el.dataset.cat), el.dataset.id); s.on = !s.on; save(); refresh(); },
  'sub-add': (el) => { const c = catById(el.dataset.cat); const inp = $('#new-sub-' + c.id); const name = (inp.value || '').trim(); if (!name) return;
    if (c.subs.some((s) => s.name.toLowerCase() === name.toLowerCase())) return toast('Already there');
    c.subs.push({ id: uid(), name, on: true, budget: 0, custom: true }); save(); refresh(); },
  'sub-del': (el) => { const c = catById(el.dataset.cat); const used = S.txns.some((x) => x.subId === el.dataset.id);
    if (used) { subById(c, el.dataset.id).on = false; toast('It has expenses, so it was switched off instead'); }
    else { c.subs = c.subs.filter((s) => s.id !== el.dataset.id); delete S.sweep[el.dataset.id]; }
    save(); refresh(); },
  'cat-add': () => { const inp = $('#new-cat'); const name = (inp.value || '').trim(); if (!name) return;
    if (S.cats.some((c) => c.name.toLowerCase() === name.toLowerCase())) return toast('Already there');
    const c = { id: uid(), name, color: PALETTE[S.cats.length % PALETTE.length], on: true, custom: true, subs: [] };
    S.cats.push(c); ui.setup.openCat = c.id; save(); refresh(); toast('Added. Now add its subcategories.'); },
  'cat-del': async (el) => { const id = el.dataset.id;
    if (S.txns.some((x) => x.catId === id)) { catById(id).on = false; toast('It has expenses, so it was switched off instead'); }
    else if (await ask({ title: 'Delete ' + catById(id).name + '?', ok: 'Delete', danger: true })) S.cats = S.cats.filter((c) => c.id !== id);
    save(); refresh(); },

  /* settings */
  'theme': (el) => { S.theme = el.dataset.id; save(); render(); },
  'edit-name': () => openSheet('name'),
  'name-save': () => { S.profile.name = ($('#f-name').value || '').trim(); save(); closeSheet(); render(); },
  'edit-pay': () => openSheet('pay', { anchor: S.pay.anchor ? lastPayday() : recentWednesdays(1)[0], weekStart: S.pay.weekStart || 0 }),
  'pay-save': async () => {
    const anchor = ui.sheet.anchor;
    if (!anchor) return toast('Pick a payday');
    if (parseYmd(anchor).getDay() !== 3 && !(await ask({ title: 'That’s not a Wednesday', msg: 'Paydays will be counted every 14 days from ' + niceDate(anchor) + '.', ok: 'Use it anyway' }))) return;
    const sameSchedule = S.pay.anchor && Math.round((parseYmd(anchor) - parseYmd(S.pay.anchor)) / 864e5) % 14 === 0;
    const changed = !sameSchedule;
    if (changed) S.pay.anchor = anchor;
    if (changed) { S.pay.posted = S.txns.filter(isPaycheck).map((x) => x.payday); const days = paydaysBetween(anchor, today()); for (const d of days) if (d < anchor) S.pay.posted.push(d); if (!S.pay.posted.length && days.length > 1) S.pay.posted.push(...days.slice(0, -1)); }
    save(); closeSheet(); render(); toast('Paydays saved'); setTimeout(promptPayday, 400);
  },
  'pay-week': (el) => { ui.sheet.weekStart = Number(el.dataset.id); renderSheet(); },
  'pay-anchor': (el) => { ui.sheet.anchor = el.dataset.id; renderSheet(); },
  'payday-save': () => {
    const sh = ui.sheet; const amt = toCents($('#p-amt').value), extra = toCents($('#p-extra').value);
    if (!amt && !extra) return toast('Enter how much you got');
    recordPaycheck(sh.payday, amt, extra, sh.editId); closeSheet(); render();
    toast(`Paycheck saved: ${money(amt + extra, { sign: true })}`);
    setTimeout(promptPayday, 500);
  },
  'payday-later': () => { paydaySnoozed = true; closeSheet(); render(); },
  'payday-none': async () => {
    const sh = ui.sheet;
    if (!(await ask({ title: 'No paycheck on ' + niceDate(sh.payday) + '?', msg: 'The app won’t ask about this payday again.', ok: 'Not paid' }))) return;
    if (sh.editId) S.txns = S.txns.filter((x) => x.id !== sh.editId);
    if (!S.pay.posted.includes(sh.payday)) S.pay.posted.push(sh.payday);
    save(); closeSheet(); render(); setTimeout(promptPayday, 500);
  },
  'payday-open': () => { paydaySnoozed = false; promptPayday(); },
  'edit-cats': () => { ui.setup.openCat = null; openSheet('cats'); },
  'edit-budgets': () => openSheet('budgets'),
  'edit-buckets': () => openSheet('buckets'),
  'edit-sweep': () => openSheet('sweep'),
  'faceid-toggle': async () => {
    if (S.faceId) { if (await ask({ title: 'Turn off Face ID?', msg: 'You’ll use your passcode to unlock.', ok: 'Turn off' })) { S.faceId = null; save(); render(); } return; }
    if (!faceOk) return toast('Face ID works once the app is installed on your iPhone');
    try { await faceIdRegister(); toast('Face ID is on'); render(); } catch (e) { toast('Face ID wasn’t set up'); }
  },
  'change-pin': () => openSheet('pin', { stage: 'old', pin: '', first: '', bad: false, title: 'Change passcode', purpose: 'change' }),
  'pk-key': async (el) => {
    const p = ui.sheet; if (!p || p.busy) return; const v = el.dataset.v; p.bad = false;
    if (v === 'del') p.pin = p.pin.slice(0, -1); else if (p.pin.length < 6) p.pin += v;
    renderSheet();
    if (p.pin.length < 6) return;
    const pin = p.pin;
    if (p.purpose === 'change') {
      if (p.stage === 'old') { if (await checkPin(pin)) { p.stage = 'new1'; p.pin = ''; } else { p.pin = ''; p.bad = true; } }
      else if (p.stage === 'new1') { p.first = pin; p.pin = ''; p.stage = 'new2'; }
      else { if (pin === p.first) { await setPin(pin); closeSheet(); toast('Passcode changed. New backups use it.'); return; } p.stage = 'new1'; p.pin = ''; p.first = ''; p.bad = true; }
      return setTimeout(renderSheet, 120);
    }
    if (p.purpose === 'backup') {
      if (!(await checkPin(pin))) { p.pin = ''; p.bad = true; return renderSheet(); }
      p.busy = true; renderSheet();
      try { const text = await makeBackup(pin); closeSheet(); const ok = await shareBackup(text);
        if (ok) { S.lastBackup = today(); save(); render(); toast('Backup ready. Save it to Files › iCloud Drive.'); } }
      catch (e) { toast('Backup didn’t work'); closeSheet(); }
      return;
    }
    if (p.purpose === 'restore') {
      p.busy = true; renderSheet();
      try {
        const data = await readBackup(p.text, pin);
        closeSheet();
        const ok = await ask({ title: 'Replace everything with this backup?', msg: `Backup from ${p.created ? new Date(p.created).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'earlier'}. What’s on this iPhone now will be replaced.`, ok: 'Restore', danger: true });
        if (!ok) return;
        S = data; S.faceId = null; S.setupDone = true; save();
        ui.unlocked = true; ui.tab = 'home'; ui.close = null; render(); window.scrollTo(0, 0);
        toast('Restored. Turn Face ID back on in Settings.');
      } catch (e) { p.busy = false; p.pin = ''; p.bad = true; renderSheet(); }
    }
  },
  'lock-now': () => { ui.unlocked = false; render(); },
  'backup': () => openSheet('pin', { stage: 'backup', pin: '', bad: false, title: 'Back up', purpose: 'backup' }),
  'restore': () => { const f = $('#restore-file'); f.value = ''; f.click(); },
  'erase': () => openSheet('erase'),
  'erase-confirm': () => {
    if (($('#f-erase').value || '').trim().toUpperCase() !== 'ERASE') return toast('Type ERASE to confirm');
    localStorage.removeItem(STORE_KEY); S = freshState(); ui.unlocked = false; ui.close = null; ui.setup = { step: 0, pin1: '', pin: '', openCat: null }; ui.tab = 'home';
    closeSheet(); render(); toast('Everything was erased');
  },
  'undo-close': async () => {
    const m = S.closedThrough;
    if (!(await ask({ title: 'Undo ' + monthName(m) + ' close-out?', msg: 'The bucket amounts it added are taken back out, and any lower budgets it set for next month go back to normal. If you already moved real money, move it back in your bank too.', ok: 'Undo', danger: true }))) return;
    undoLastClose(); render(); toast(monthName(m) + ' is open again');
  },

  /* savings */
  'money': (el) => { const k = el.dataset.id; if (k === 'move' && buckets().length < 2) return toast('Add a second bucket first'); openSheet('money', { mk: k, from: el.dataset.from }); },
  'money-save': async () => {
    const k = ui.sheet.mk; const amt = toCents($('#m-amt').value); if (amt <= 0) return toast('Enter an amount');
    const from = bucketById($('#m-from').value); const date = $('#m-date').value || today(); const note = ($('#m-note').value || '').trim();
    if (k === 'move') {
      const to = bucketById($('#m-to').value); if (!to || to.id === from.id) return toast('Pick two different buckets');
      if (amt > from.balance && !(await ask({ title: 'More than ' + from.name + ' has', msg: from.name + ' would go below $0.', ok: 'Move anyway' }))) return;
      from.balance -= amt; to.balance += amt; logEntry({ acct: 'hysa', kind: 'move', bucketId: from.id, toId: to.id, amount: amt, date, note });
    } else if (k === 'withdraw' || k === 'toroth') {
      if (amt > from.balance && !(await ask({ title: 'More than ' + from.name + ' has', msg: from.name + ' would go below $0.', ok: 'Continue anyway' }))) return;
      from.balance -= amt; logEntry({ acct: 'hysa', kind: k, bucketId: from.id, amount: -amt, date, note });
      if (k === 'toroth') { S.roth.balance += amt; S.roth.updated = date; logEntry({ acct: 'roth', kind: 'toroth', bucketId: from.id, amount: amt, date, note }); }
    } else {
      from.balance += amt; logEntry({ acct: 'hysa', kind: k, bucketId: from.id, amount: amt, date, note });
    }
    save(); closeSheet(); render();
    toast({ deposit: 'Deposit recorded', withdraw: 'Withdrawal recorded', interest: 'Interest added', move: 'Moved', toroth: 'Added to your Roth IRA' }[k]);
  },
  'acct-update': (el) => openSheet('acct', { acct: el.dataset.id }),
  'acct-save': () => {
    const id = ui.sheet.acct; const bal = toCents($('#a-bal').value); const delta = bal - S[id].balance;
    S[id].balance = bal; S[id].updated = today(); if (delta) logEntry({ acct: id, kind: 'update', amount: delta });
    save(); closeSheet(); render(); toast('Balance updated');
  },
  'check-bank': () => openSheet('check', { bal: hysaTotal(), diff: 0 }),
  'check-save': () => {
    const bal = toCents($('#c-bal').value); const diff = bal - hysaTotal();
    if (!diff) { closeSheet(); render(); return toast('✓ Your HYSA matches your bank'); }
    const b = bucketById($('#c-bucket').value); b.balance += diff; logEntry({ acct: 'hysa', kind: 'check', bucketId: b.id, amount: diff, note: 'Matched to bank' });
    save(); closeSheet(); render(); toast(`${b.name} ${diff > 0 ? '+' : ''}${money(diff)} · matches your bank now`);
  },
  'bucket': (el) => openSheet('bucket', { id: el.dataset.id }),
  'bucket-add': () => { const name = ($('#new-bucket').value || '').trim(); if (!name) return;
    if (buckets().some((b) => b.name.toLowerCase() === name.toLowerCase())) return toast('Already there');
    S.hysa.buckets.push({ id: uid(), name, color: PALETTE[S.hysa.buckets.length % PALETTE.length], balance: 0, general: false }); save(); renderSheet(); },
  'bucket-del': async (el) => { const b = bucketById(el.dataset.id);
    if (b.balance !== 0) return ask({ title: b.name + ' isn’t empty', msg: 'Move its ' + money(b.balance) + ' to another bucket first (Savings › Move).', ok: 'OK', cancel: '' });
    if (!(await ask({ title: 'Remove ' + b.name + '?', msg: 'Lines that sweep into it will go to ' + generalBucket().name + ' instead.', ok: 'Remove', danger: true }))) return;
    S.hysa.buckets = S.hysa.buckets.filter((x) => x.id !== b.id);
    for (const k of Object.keys(S.sweep)) if (S.sweep[k] === b.id) delete S.sweep[k];
    if (S.hysa.interestTo === b.id) S.hysa.interestTo = generalBucket().id;
    save(); renderSheet(); },

  /* close-out */
  'close-start': () => { const m = dueMonth(); if (!m) return; ui.close = { m, step: 1 }; render(); window.scrollTo(0, 0); },
  'close-exit': () => { ui.close = null; render(); window.scrollTo(0, 0); },
  'close-step': (el) => { ui.close.step = Number(el.dataset.n); render(); window.scrollTo(0, 0); },
  'close-add': (el) => {
    const preset = { date: lastDayOf(ui.close.m) };
    if (el.dataset.cat) { preset.catId = el.dataset.cat; preset.subId = el.dataset.id; }
    openSheet('add', { d: newDraft('expense', preset) });
  },
  'close-approve': () => closeApprove()
};
function paybillSave(asDue) {
  const sh = ui.sheet; const [c, sub] = findSub(sh.subId); const date = $('#pb-date').value || today();
  const pt = paidTxn(sh.subId, sh.m); const due = unpaidTxns(sh.subId, sh.m); const amt = toCents($('#pb-amt').value);
  if (due.length && !asDue) {
    if (due.length === 1) { if (amt <= 0) return toast('Enter the amount'); Object.assign(due[0], { amount: amt, unpaid: false, paid: true, paidOn: date }); }
    else for (const x of due) Object.assign(x, { unpaid: false, paid: true, paidOn: date });
    save(); closeSheet(); render(); return toast(`${sub.name} paid · ${money(due.reduce((t, x) => t + x.amount, 0))}`);
  }
  if (amt <= 0) return toast('Enter the amount');
  if (pt && !asDue) Object.assign(pt, { amount: amt, date });
  else S.txns.push({ id: uid(), at: Date.now(), type: 'expense', amount: amt, catId: c.id, subId: sub.id, date, note: '', paid: !asDue, unpaid: !!asDue });
  save(); closeSheet(); render(); toast(asDue ? `${sub.name} due · ${money(amt)}` : `${sub.name} paid · ${money(amt)}`);
}
function refresh() { if (ui.sheet) renderSheet(); else render(); }

/* restore: file picked */
$('#restore-file').addEventListener('change', async (e) => {
  const f = e.target.files && e.target.files[0]; if (!f) return;
  try {
    const text = await f.text(); const j = JSON.parse(text);
    if (j.app !== 'LaMonnaie' || !j.data) throw new Error();
    openSheet('pin', { stage: 'restore', pin: '', bad: false, title: 'Restore', purpose: 'restore', text, created: j.created });
  } catch (err) { ask({ title: 'Not a LaMonnaie backup', msg: 'Pick the file named “LaMonnaie backup …”.', ok: 'OK', cancel: '' }); }
});

/* inputs that update without re-rendering (keeps the keyboard open) */
function sizeAmount(el) { el.style.width = Math.max(1, (el.value || el.placeholder || '0').length) + 0.4 + 'ch'; }
function cleanMoney(el) { const v = el.value.replace(/[^0-9.]/g, ''); const parts = v.split('.'); const out = parts[0] + (parts.length > 1 ? '.' + parts.slice(1).join('').slice(0, 2) : ''); if (out !== el.value) el.value = out; }
function onInput(el) {
  if (el.inputMode === 'decimal') cleanMoney(el);
  const k = el.dataset.in;
  if (k === 'd-amount') { ui.sheet.d.amount = el.value; sizeAmount(el); }
  else if (k === 'd-date') ui.sheet.d.date = el.value;
  else if (k === 'd-note') ui.sheet.d.note = el.value;
  else if (k === 'budget') {
    const s = subById(catById(el.dataset.cat), el.dataset.id); s.budget = toCents(el.value); save();
    const t = $('#budget-total'); if (t) t.textContent = money(budgetTotal());
    return;
  } else if (k === 'bucket-start') {
    const b = bucketById(el.dataset.id); b.balance = toCents(el.value); save();
    const t = $('#hysa-total'); if (t) t.textContent = money(hysaTotal());
    return;
  } else if (k === 'bucket-name') { const b = bucketById(el.dataset.id); const v = el.value.trim(); if (v) { b.name = v; save(); } return; }
  else if (k === 'setup-anchor') { ui.setup.payday = el.value; return; }
  else if (k === 'pay-anchor') { if (el.value) { ui.sheet.anchor = el.value; renderSheet(); } return; }
  else if (k === 'interest-to') { S.hysa.interestTo = el.value; save(); return; }
  else if (k === 'sweep') { const gen = generalBucket(); if (el.value === gen.id) delete S.sweep[el.dataset.id]; else S.sweep[el.dataset.id] = el.value; save(); return; }
  else if (k === 'check') { const d = toCents(el.value) - hysaTotal(); ui.sheet.bal = toCents(el.value); ui.sheet.diff = d; const p = $('#c-diff'); if (p) p.textContent = diffText(d); return; }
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
document.addEventListener('change', (e) => { if (e.target.tagName === 'SELECT' && e.target.dataset.in) onInput(e.target); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.id === 'd-new') { e.preventDefault(); A['d-new-save'](); }
  if (e.key === 'Enter' && e.target.id && e.target.id.startsWith('new-sub-')) { e.preventDefault(); A['sub-add']({ dataset: { cat: e.target.id.slice(8) } }); }
  if (e.key === 'Enter' && e.target.id === 'new-cat') { e.preventDefault(); A['cat-add'](); }
  if (e.key === 'Enter' && e.target.id === 'new-bucket') { e.preventDefault(); A['bucket-add'](); }
  if (e.key === 'Escape' && ui.sheet) { closeSheet(); render(); }
  if (!ui.unlocked && S.setupDone && !ui.sheet && /^[0-9]$/.test(e.key)) lockKey(e.key);
  if (!ui.unlocked && S.setupDone && !ui.sheet && e.key === 'Backspace') lockKey('del');
});

/* lock again after the app has been in the background for a while */
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { ui.hiddenAt = Date.now(); return; }
  if (ui.unlocked && ui.hiddenAt && Date.now() - ui.hiddenAt > LOCK_AFTER_MS) {
    ui.unlocked = false; ui.sheet = null; $('#sheet-root').innerHTML = ''; $('#alert-root').innerHTML = ''; render();
  } else if (ui.unlocked) { render(); setTimeout(promptPayday, 400); }
});
if (window.matchMedia) { const mq = window.matchMedia('(prefers-color-scheme: dark)'); mq.addEventListener && mq.addEventListener('change', () => applyTheme()); }

/* ---------- updates: check for a newer version whenever the app comes back ---------- */
let updateReady = false;
async function checkUpdate() {
  if (!location.hostname.endsWith('github.io') || !navigator.onLine) return;
  try {
    const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' }); if (!r.ok) return;
    const v = (await r.json()).version; if (!v || v === VERSION) return;
    if (!ui.unlocked || !S.setupDone) { location.reload(); return; }
    if (!updateReady) { updateReady = true; showUpdateBar(v); }
  } catch (e) {}
}
function showUpdateBar(v) {
  const bar = document.createElement('button'); bar.className = 'update-bar'; bar.type = 'button';
  bar.innerHTML = `<b>Update ready</b> · LaMonnaie ${esc(v)} · Tap to update`;
  bar.addEventListener('click', () => location.reload());
  document.body.appendChild(bar);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(checkUpdate, 300); });

/* ---------- start ---------- */
load();
render();
faceIdAvailable().then((ok) => { faceOk = ok; if (!S.setupDone || !ui.unlocked) render(); });
if ('serviceWorker' in navigator && location.hostname.endsWith('github.io')) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => reg.update()).catch(() => {});
checkUpdate();
window.__lm = { get S() { return S; }, closeCalc, dueMonth, earnedIn, heldFor };
})();
