/* GetCheckAm — product pack checker for every NAFDAC-regulated product. Plain JavaScript, no build step. */
(() => {
'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- storage (safe if blocked) ---------- */
const store = {
  get(k, d) { try { const v = localStorage.getItem('checkam.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('checkam.' + k, JSON.stringify(v)); } catch (e) {} }
};
let device = store.get('device', null);
if (!device) { device = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()); store.set('device', device); }

/* ---------- backend (optional) ---------- */
const CFG = window.CHECKAM_CONFIG || {};
const Api = {
  on: !!(CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY),
  async rpc(name, body, ms = 7000) {
    if (!this.on) throw new Error('offline');
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
    try {
      const r = await fetch(CFG.SUPABASE_URL.replace(/\/$/, '') + '/rest/v1/rpc/' + name, {
        method: 'POST', signal: ctl.signal,
        headers: Object.assign({ 'Content-Type': 'application/json', apikey: CFG.SUPABASE_ANON_KEY }, /^eyJ/.test(CFG.SUPABASE_ANON_KEY) ? { Authorization: 'Bearer ' + CFG.SUPABASE_ANON_KEY } : {}),
        body: JSON.stringify(body || {})
      });
      if (!r.ok) throw new Error('http ' + r.status);
      const txt = await r.text(); return txt ? JSON.parse(txt) : null;
    } finally { clearTimeout(t); }
  }
};

/* ---------- GS1 helpers ---------- */
const PREFIX = [[0,139,'USA or Canada'],[300,379,'France'],[400,440,'Germany'],[450,459,'Japan'],[490,499,'Japan'],[500,509,'the UK'],[540,549,'Belgium or Luxembourg'],[600,601,'South Africa'],[603,603,'Ghana'],[615,615,'Nigeria'],[616,616,'Kenya'],[690,699,'China'],[760,769,'Switzerland'],[800,839,'Italy'],[840,849,'Spain'],[870,879,'the Netherlands'],[880,880,'South Korea'],[890,890,'India'],[893,893,'Vietnam'],[899,899,'Indonesia']];
function checkDigitOk(g) {
  if (!/^\d{8}$|^\d{12,14}$/.test(g)) return false;
  const d = g.split('').map(Number), last = d.pop(); let s = 0;
  d.reverse().forEach((n, i) => { s += n * (i % 2 === 0 ? 3 : 1); });
  return (10 - s % 10) % 10 === last;
}
function gsCountry(g) { const p = parseInt(g.padStart(14, '0').slice(1, 4), 10); const h = PREFIX.find(([a, b]) => p >= a && p <= b); return h ? h[2] : null; }
function parseYMD(s) {
  if (!/^\d{6}$/.test(s || '')) return null;
  const y = 2000 + +s.slice(0, 2), m = +s.slice(2, 4); let d = +s.slice(4, 6);
  if (m < 1 || m > 12 || d > 31) return null;
  if (d === 0) d = new Date(y, m, 0).getDate();
  return new Date(y, m - 1, d);
}
function parseGS1(text) {
  let t = String(text).trim(); const out = {};
  if (/^\(\d{2,4}\)/.test(t)) { const re = /\((\d{2,4})\)([^(]*)/g; let m; while ((m = re.exec(t))) out[m[1]] = m[2].trim(); return out; }
  t = t.replace(/^\]d2|^\]C1|^\]Q3/, '').replace(/^\u001d/, '');
  if (/^\d{8}$|^\d{12,14}$/.test(t)) { out['01'] = t.padStart(14, '0'); out.plain = true; return out; }
  const fixed = { '01': 14, '02': 14, '11': 6, '13': 6, '15': 6, '17': 6 };
  const varAI = ['10', '21', '22', '240', '241', '710', '711', '712', '713', '714', '91', '92'];
  let i = 0, guard = 0;
  while (i < t.length && guard++ < 20) {
    const two = t.slice(i, i + 2);
    if (fixed[two]) { out[two] = t.slice(i + 2, i + 2 + fixed[two]); i += 2 + fixed[two]; continue; }
    const ai = varAI.find(a => t.startsWith(a, i)); if (!ai) break;
    let j = t.indexOf('\u001d', i + ai.length); if (j < 0) j = t.length;
    out[ai] = t.slice(i + ai.length, j); i = j + 1;
  }
  if (!out['01'] && !out['21']) out.unknown = t;
  return out;
}
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const fmtDate = d => d ? d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear() : '—';
const fmtMonth = d => MONTHS[d.getMonth()] + ' ' + d.getFullYear();
function ago(t) {
  const s = (Date.now() - t) / 1000;
  if (s < 90) return 'just now'; if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago'; if (s < 86400 * 7) { const d = Math.round(s / 86400); return d + (d === 1 ? ' day ago' : ' days ago'); }
  const d = new Date(t); return d.getDate() + ' ' + MONTHS[d.getMonth()];
}

/* ---------- icons ---------- */
const ICON = {
  ok: '<svg class="draw" viewBox="0 0 28 28" aria-hidden="true"><circle cx="14" cy="14" r="13" fill="#0b6b45"/><path d="M8 14.5l4 4 8-9" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  warn: '<svg class="draw" viewBox="0 0 28 28" aria-hidden="true"><path d="M14 2l13 23H1z" fill="#f4b400"/><path d="M14 10v7M14 21v.5" stroke="#3a2600" stroke-width="3" stroke-linecap="round"/></svg>',
  bad: '<svg class="draw" viewBox="0 0 28 28" aria-hidden="true"><circle cx="14" cy="14" r="13" fill="#d7263d"/><path d="M9 9l10 10M19 9L9 19" stroke="#fff" stroke-width="3" stroke-linecap="round"/></svg>',
  info: '<svg viewBox="0 0 28 28" aria-hidden="true"><circle cx="14" cy="14" r="13" fill="none" stroke="currentColor" stroke-width="2" opacity=".5"/><path d="M14 12v8M14 8v.5" stroke="currentColor" stroke-width="3" stroke-linecap="round" opacity=".7"/></svg>'
};
const LEVEL = {
  ok:   { stamp: 'No red flags', small: 'Checked by GetCheckAm', title: 'No red flags found', line: 'Nothing we checked looks wrong. Still buy from licensed shops and pharmacies.' },
  warn: { stamp: 'Check well', small: 'Look closely', title: 'Check this pack carefully', line: 'Something needs a closer look before you use it.' },
  bad:  { stamp: "Don't use", small: 'Likely problem', title: 'This pack looks wrong', line: "Don't use it. Report it, and show it to a pharmacist if it's a medicine." },
  genuine: { stamp: 'Genuine', small: 'Confirmed by maker', title: 'Genuine pack', line: 'Confirmed by the manufacturer. Still check the seal and expiry before use.' }
};

/* ---------- samples ---------- */
const DEMO_MAKER = 'Demo Pharma Ltd (example only)';
const SAMPLES = [
  { name: 'Genuine pack', note: 'Confirmed by the maker', color: '#0b6b45', raw: '(01)06159999000011(17)290131(10)DQ2601(21)DEMO0042', printed: 'yes', copy: { others: 0, cities: [] }, verify: { enrolled: true, verdict: 'genuine', maker: DEMO_MAKER, product: 'Demoquine (example)', strength: '80/480 mg', lot: 'DQ2601' } },
  { name: 'Normal pack', note: 'All checks pass', color: '#13915f', raw: '(01)06151234567891(17)271130(10)LT2405A(21)8KQ2M7XZ41', printed: 'yes', copy: { others: 0, cities: [] } },
  { name: 'Changed expiry', note: 'Box date relabelled', color: '#f4b400', raw: '(01)06151234567891(17)250331(10)LT2311C(21)P3M9RT22B8', printed: 'no', copy: { others: 0, cities: [] } },
  { name: 'Copied code', note: 'Serial seen elsewhere', color: '#d7263d', raw: '(01)06151234567891(17)280630(10)LT2501B(21)7HD2KQ90XA', printed: 'yes', copy: { others: 3, cities: ['kano', 'aba'] } },
  { name: 'Invented number', note: 'Fails the number test', color: '#d7263d', raw: '(01)06151234567895(17)280630(10)BX01(21)00000001', printed: null, copy: { others: 0, cities: [] } },
  { name: 'Not on maker\'s list', note: 'Serial the maker never made', color: '#d7263d', raw: '(01)06159999000011(17)290131(10)DQ2601(21)ZZ998877', printed: 'yes', copy: { others: 0, cities: [] }, verify: { enrolled: true, verdict: 'unknown_serial', maker: DEMO_MAKER, product: 'Demoquine (example)', strength: '80/480 mg', lot: 'DQ2601', batch_known: true } }
];

/* Manufacturer records: what the maker's own list says about this pack. */
function verifyItems(v, add) {
  if (!v || !v.enrolled) return false;
  const who = v.maker || 'The manufacturer', what = [v.product, v.strength].filter(Boolean).join(' ');
  switch (v.verdict) {
    case 'genuine': add('ok', 'Genuine. ' + who + ' confirms this serial number belongs to ' + (what || 'this product') + (v.lot ? ', batch ' + v.lot : '') + '.'); return true;
    case 'genuine_seen': add('warn', who + ' made a pack with this serial number, but it was already scanned on another phone' + (v.first_city ? ' (first in ' + v.first_city + ')' : '') + '. Genuine codes are sometimes copied onto fakes. Compare the pack carefully and ask where it came from.'); return true;
    case 'unknown_serial': add('bad', who + ' has no record of this serial number' + (v.batch_known && v.lot ? ' in batch ' + v.lot : '') + '. This pack is likely fake. Don\'t use it, and report it.'); return true;
    case 'mismatch': add('bad', 'On ' + who + '\'s records this serial belongs to batch ' + (v.lot || '?') + (v.exp ? ', expiring ' + fmtDate(new Date(v.exp + 'T00:00:00')) : '') + ', but the pack shows different details. It may have been relabelled.'); return true;
    case 'recalled': add('bad', who + ' has recalled batch ' + (v.lot || '') + '. Don\'t use it. Take it back to where you bought it.' + (v.recall_note ? ' Note: ' + v.recall_note : '')); return true;
    case 'batch_ok':
      if (v.exp_ok === false) add('bad', 'Batch ' + v.lot + ' is on ' + who + '\'s records, but with a different expiry date. The date may have been changed.');
      else add('ok', 'Batch ' + v.lot + ' is on ' + who + '\'s records. Serial numbers for this batch are not uploaded yet, so the exact pack cannot be confirmed.');
      return false;
    case 'not_uploaded': add('info', who + ' is a verified GetCheckAm partner but has not uploaded this batch yet, so this pack cannot be confirmed.'); return false;
    case 'no_serial': add('info', 'This product is from a verified partner, ' + who + ', but the code has no serial number to confirm.'); return false;
  }
  return false;
}

/* ---------- evaluation ---------- */
function evaluate(e) {
  const f = e.fields, items = []; let level = 'ok';
  const add = (l, t) => { items.push([l, t]); if (l === 'bad' || (l === 'warn' && level === 'ok')) level = l; };
  const g = (f['01'] || '').replace(/\D/g, ''), sn = f['21'] || '', exp = parseYMD(f['17']);
  if (f.unknown && !g) add('warn', "This isn't a product barcode. Scan the barcode near the NAFDAC number, or type the NAFDAC number instead.");
  else if (!g) add('bad', 'No product number in this code. A pack code should always have one.');
  else if (!checkDigitOk(g)) add('bad', 'The product number fails its built-in check. Real numbers always pass, so this one was probably made up or misprinted.');
  else { add('ok', 'The product number is a real-format GS1 number.'); const c = gsCountry(g); if (c) add('info', 'The number was issued through GS1 in ' + c + '. That shows where the brand registered it, not always where it was made.'); }
  if (f.plain) add('warn', 'This is an ordinary barcode. It names the product, but it is the same on every pack, so it can\'t show whether this one is genuine. Check the NAFDAC number, batch and expiry printed near it.');
  else if (g && !sn) add('warn', 'There is no serial number, so this pack cannot be told apart from copies.');
  if (f['17'] && !exp) add('bad', 'The expiry date inside the code is not a real date.');
  if (exp) {
    const days = (exp - Date.now()) / 864e5;
    if (days < 0) add('bad', 'Expired on ' + fmtDate(exp) + '. Do not use it.');
    else if (days < 90) add('warn', 'Expires soon, on ' + fmtDate(exp) + '.');
    else add('ok', 'Not expired. Good until ' + fmtDate(exp) + '.');
    if (e.printed === 'yes') add('ok', 'The date printed on the box matches the code.');
    else if (e.printed === 'no') add('bad', 'The date printed on the box does not match the code (' + fmtMonth(exp) + '). The date may have been changed to hide old stock.');
    else if (e.printed === 'none') add('warn', "You couldn't find a printed expiry date. Genuine packs always show one.");
  }
  const makerSpoke = verifyItems(e.verify, add);
  if (g && sn && !makerSpoke) {
    const c = e.copy;
    if (c === 'off') add('info', 'Copy check needs an internet connection. Try again when you are online.');
    else if (c && c.others === 0) add('ok', 'Nobody else has scanned this serial number. That is what we expect from a genuine pack.');
    else if (c && c.others > 0) {
      const here = (e.opts.city || '').trim().toLowerCase();
      const far = (c.cities || []).filter(x => x && x !== here).map(x => x.replace(/\b\w/g, k => k.toUpperCase()));
      if (c.others >= 2) add('bad', 'This exact serial number was already scanned on ' + c.others + ' other phones' + (far.length ? ', in ' + far.join(', ') : '') + '. Every genuine pack has its own serial, so this code has probably been copied.');
      else if (far.length) add('warn', 'This serial was scanned once before, in ' + far.join(', ') + '. That can happen if a supplier scanned it, but it can also mean the code was copied. Compare the pack carefully and ask the seller where it came from.');
      else add('warn', 'Someone else scanned this serial before, in the same town. It may be the same pack resold. Ask the seller.');
    }
  }
  const rank = { bad: 0, warn: 1, ok: 2, info: 3 };
  items.sort((x, y) => rank[x[0]] - rank[y[0]]);
  const genuine = level === 'ok' && e.verify && e.verify.verdict === 'genuine';
  const gi = items.findIndex(x => /^Genuine\. /.test(x[1])); if (gi > 0) items.unshift(items.splice(gi, 1)[0]);
  return { level, items, g, sn, lot: f['10'] || '', exp, genuine };
}

/* ---------- screens ---------- */
const ORDER = ['home', 'result', 'history', 'alerts', 'biz', 'me'];
let currentScreen = 'home';
// Where the result screen's Back button returns to: the scan page, or My checks when opened from there.
let resultFrom = 'home', histScroll = 0;
function goBackFromResult() {
  const to = resultFrom; resultFrom = 'home'; go(to);
  if (to === 'history') requestAnimationFrame(() => { const el = $('s-history'); if (el) el.scrollTop = histScroll; });
}
function go(name) {
  const from = ORDER.indexOf(currentScreen), to = ORDER.indexOf(name);
  document.querySelectorAll('.screen').forEach(s => {
    const n = s.id.slice(2);
    s.classList.toggle('on', n === name);
    s.classList.toggle('left', n !== name && ORDER.indexOf(n) < to);
    if (n === name) s.scrollTop = 0;
  });
  void from;
  currentScreen = name;
  const tab = name === 'result' ? resultFrom : name;
  document.querySelectorAll('nav.tabs button').forEach(b => b.setAttribute('aria-current', b.dataset.tab === tab ? 'page' : 'false'));
  if (name === 'history') renderHistory();
  if (name === 'alerts') renderAlerts();
  if (name === 'me') renderMe();
}
document.querySelectorAll('nav.tabs button').forEach(b => b.addEventListener('click', () => go(b.dataset.tab)));

let toastT;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2800); }

/* ---------- sheets ---------- */
let sheetClose = null, sheetOpen = false;
function openSheet(html, onMount) {
  $('sheetBody').innerHTML = html; $('sheet').classList.add('on'); $('sheetBg').classList.add('on');
  if (!sheetOpen) { sheetOpen = true; try { history.pushState({ checkamSheet: 1 }, ''); } catch (e) {} }
  if (onMount) onMount();
  $('sheet').scrollTop = 0;
  const first = $('sheetBody').querySelector('input,textarea,select') || $('sheetBody').querySelector('h2');
  if (first) { if (first.tagName === 'H2') first.setAttribute('tabindex', '-1'); setTimeout(() => first.focus({ preventScroll: true }), 300); }
}
// fromHistory: the phone's Back button already removed the history step
function closeSheet(fromHistory) {
  if (!sheetOpen) return;
  sheetOpen = false;
  $('sheet').classList.remove('on'); $('sheetBg').classList.remove('on');
  if (sheetClose) { sheetClose(); sheetClose = null; }
  if (fromHistory !== true) { try { if (history.state && history.state.checkamSheet) history.back(); } catch (e) {} }
}
addEventListener('popstate', () => { if (sheetOpen) closeSheet(true); });
$('sheetBg').addEventListener('click', () => closeSheet());
$('sheetX').addEventListener('click', () => closeSheet());
document.addEventListener('keydown', ev => { if (ev.key === 'Escape') { if ($('scanner').classList.contains('on')) closeScanner(); else closeSheet(); } });

/* ---------- place ---------- */
const STATES = ['Abia','Adamawa','Akwa Ibom','Anambra','Bauchi','Bayelsa','Benue','Borno','Cross River','Delta','Ebonyi','Edo','Ekiti','Enugu','FCT Abuja','Gombe','Imo','Jigawa','Kaduna','Kano','Katsina','Kebbi','Kogi','Kwara','Lagos','Nasarawa','Niger','Ogun','Ondo','Osun','Oyo','Plateau','Rivers','Sokoto','Taraba','Yobe','Zamfara'];
const stateOptions = sel => '<option value="">Choose your state</option>' + STATES.map(s => '<option' + (s === sel ? ' selected' : '') + '>' + s + '</option>').join('');
function place() { return store.get('place', { city: '', state: '' }); }
function renderPlace() { const p = place(); $('placeTxt').textContent = p.city || 'Set your town'; }
$('placeChip').addEventListener('click', () => {
  const p = place();
  openSheet('<h2 id="sheetH">Where do you usually shop?</h2><p class="sub" style="margin-top:6px">This helps spot copied codes moving between towns. It stays on this phone and is shared only with your scans.</p>' +
    '<label class="f" for="pCity">Town or city</label><input class="input" id="pCity" autocomplete="address-level2" value="' + esc(p.city) + '" placeholder="e.g. Onitsha">' +
    '<label class="f" for="pState">State</label><select class="input" id="pState">' + stateOptions(p.state) + '</select>' +
    '<div class="actions"><button class="btn" id="pSave" type="button">Save</button></div>', () => {
    $('pSave').addEventListener('click', () => { store.set('place', { city: $('pCity').value.trim().slice(0, 60), state: $('pState').value }); renderPlace(); closeSheet(); toast('Town saved'); });
  });
});

/* ---------- running a check ---------- */
let current = null;
async function runCheck(fields, opts = {}) {
  resultFrom = 'home';
  const p = place();
  const e = { id: Date.now().toString(36), t: Date.now(), fields, printed: opts.printed ?? null, copy: opts.copy ?? null, verify: opts.verify ?? null, opts: { city: p.city, state: p.state, sample: !!opts.sample, tour: !!opts.tour, name: opts.name || '' } };
  $('s-result').innerHTML = '<div class="carton"><div class="flap">Checking…</div><dl><dt>Reading</dt><dd>Product, batch, expiry, serial</dd></dl></div>';
  go('result');
  const g = (fields['01'] || '').replace(/\D/g, ''), sn = fields['21'] || '';
  if (!e.opts.sample && g) {
    const exp = parseYMD(fields['17']);
    const [cs, vp] = await Promise.allSettled([
      sn && e.copy == null ? Api.rpc('check_serial', { p_key: g + '|' + sn, p_device: device }) : Promise.resolve(null),
      Api.on ? Api.rpc('verify_pack', { p_gtin: g, p_serial: sn, p_lot: fields['10'] || '', p_exp: exp ? exp.toISOString().slice(0, 10) : null, p_device: device, p_city: e.opts.city, p_state: e.opts.state, p_record: true }) : Promise.resolve(null)
    ]);
    if (sn && e.copy == null) e.copy = cs.status === 'fulfilled' && cs.value ? { others: +cs.value.others || 0, cities: cs.value.cities || [] } : 'off';
    if (vp.status === 'fulfilled' && vp.value && vp.value.enrolled) { e.verify = vp.value; rememberProduct(g, [vp.value.product, vp.value.strength].filter(Boolean).join(' '), vp.value.maker); }
  }
  const res = evaluate(e);
  if (!e.opts.sample) {
    const h = store.get('history', []); h.unshift(e); store.set('history', h.slice(0, 60));
    if (Api.on && g) Api.rpc('log_scan', { p_key: g + '|' + sn, p_gtin: g, p_serial: sn, p_lot: res.lot, p_exp: res.exp ? res.exp.toISOString().slice(0, 10) : null, p_city: e.opts.city, p_state: e.opts.state, p_level: res.level, p_device: device }).catch(() => {});
  }
  renderResult(e, true);
  if (navigator.vibrate && !reduceMotion) navigator.vibrate(res.level === 'ok' ? (res.genuine ? [40, 40, 120] : 40) : [60, 60, 60]);
}
function updateHistory(e) { const h = store.get('history', []); const i = h.findIndex(x => x.id === e.id); if (i >= 0) { h[i] = e; store.set('history', h); } }

function renderResult(e, animate) {
  current = e;
  const r = evaluate(e), L = Object.assign({}, r.genuine ? LEVEL.genuine : LEVEL[r.level]);
  if (r.genuine && e.verify.maker) L.line = 'Confirmed by ' + e.verify.maker + '. Still check the seal and expiry before use.';
  const barcodeOnly = !!e.fields.plain && !e.opts.sample && r.level !== 'bad';
  if (barcodeOnly) Object.assign(L, { stamp: 'Next step', small: 'NAFDAC number', title: 'Barcode read: one more step', line: 'Most packs only have a barcode. Check the NAFDAC number, batch and expiry printed near it.' });
  const nudge = !e.opts.sample && !store.get('profile', null) && Date.now() - store.get('nudgeAt', 0) > 3 * 864e5;
  const ask = r.exp && e.printed == null;
  $('s-result').innerHTML =
    '<div class="top" style="margin-bottom:10px"><button class="chip" id="backBtn" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>Back</button>' + (e.opts.sample ? '<span class="tag t-warn">Sample, made-up data</span>' : '<span class="sub" style="font-size:14px">' + esc(ago(e.t)) + '</span>') + '</div>' +
    '<div class="carton ' + r.level + (animate ? ' enter thunk' : '') + '">' +
      '<div class="flap">' + esc(e.verify && e.verify.product ? [e.verify.product, e.verify.strength].filter(Boolean).join(' ') : (e.opts.sample ? e.opts.name : 'Product pack')) + '</div>' +
      '<dl><dt>Product no.</dt><dd>' + esc(r.g || '—') + '</dd><dt>Batch</dt><dd>' + esc(r.lot || '—') + '</dd><dt>Expiry</dt><dd>' + esc(fmtDate(r.exp)) + '</dd><dt>Serial</dt><dd>' + esc(r.sn || '—') + '</dd></dl>' +
      '<div class="stamp ' + r.level + '" aria-hidden="true"><div>' + esc(L.stamp) + '<small>' + esc(L.small) + '</small></div></div>' +
    '</div>' +
    '<div class="' + (animate ? 'reveal' : '') + '">' +
      '<div class="verdict ' + r.level + '" style="--i:0"><h2>' + esc(L.title) + '</h2><p class="sub" style="margin-top:6px">' + esc(L.line) + '</p></div>' +
      (ask ? '<div class="ask" style="--i:1"><strong>Look at the expiry date printed on the box. Does it say ' + esc(fmtMonth(r.exp)) + '?</strong><div class="row"><button type="button" data-p="yes">Yes</button><button type="button" data-p="no">No</button><button type="button" data-p="none">No date</button></div></div>' : '') +
      (barcodeOnly ? '<div class="ask" style="--i:1"><strong>Now check the NAFDAC number</strong><span class="sub">It is printed near the barcode, often as "NAFDAC Reg. No.", with the batch and expiry. GetCheckAm looks it up in NAFDAC\'s records.</span><button class="btn" type="button" id="toNaf">Check the NAFDAC number</button></div>' : '') +
      '<ul class="checks" style="--i:2">' + r.items.map(([l, t], i) => '<li style="--i:' + (i + 2) + '">' + ICON[l] + '<span>' + esc(t) + '</span></li>').join('') + '</ul>' +
      (nudge ? '<div class="nudge" style="--i:3"><button class="x" id="nudgeX" type="button" aria-label="Dismiss">×</button><h3>Get alerts about fakes near you</h3><p>Free. We\'ll message you when a fake product is found in your state.</p><button class="btn" id="nudgeGo" type="button">Sign up for alerts</button></div>' : '') +
      '<div class="actions" style="--i:4">' +
        '<button class="btn" id="againBtn" type="button">Scan another pack</button>' +
        '<div class="row"><button class="btn soft" id="shareBtn" type="button">Share result</button>' + (e.opts.sample && !e.opts.tour ? '' : '<button class="btn soft" id="reportBtn" type="button">Report this pack</button>') + '</div>' +
      '</div>' +
      '<p class="note" style="--i:5">GetCheckAm finds warning signs. A clean result is not proof that a pack is genuine.</p>' +
    '</div>';
  $('backBtn').addEventListener('click', goBackFromResult);
  $('againBtn').addEventListener('click', openScanner);
  const tn = $('toNaf'); if (tn) tn.addEventListener('click', () => openNafdac({ gtin: r.g }));
  $('shareBtn').addEventListener('click', () => share(r));
  const rb = $('reportBtn'); if (rb) rb.addEventListener('click', () => e.opts.sample ? toast('Report a real pack after you scan it') : openReport(e, r));
  $('s-result').querySelectorAll('[data-p]').forEach(b => b.addEventListener('click', () => { e.printed = b.dataset.p; if (!e.opts.sample) updateHistory(e); renderResult(e, false); toast(b.dataset.p === 'yes' ? 'Dates match' : 'Noted'); }));
  if (nudge) {
    $('nudgeX').addEventListener('click', ev => { store.set('nudgeAt', Date.now()); ev.target.closest('.nudge').remove(); });
    $('nudgeGo').addEventListener('click', () => go('me'));
  }
}
async function share(r) {
  const txt = 'I checked a pack with GetCheckAm: ' + LEVEL[r.level].title + '. Check yours free: ' + location.origin + location.pathname;
  try { if (navigator.share) { await navigator.share({ title: 'GetCheckAm', text: txt }); return; } } catch (e) { return; }
  const a = document.createElement('a'); a.href = 'https://wa.me/?text=' + encodeURIComponent(txt); a.target = '_blank'; a.rel = 'noopener'; a.click();
}
/* ---------- reporting & NAFDAC ---------- */
const ISSUES = [['print', 'Blurry or poor print'], ['spelling', 'Spelling mistakes'], ['seal', 'Seal broken or missing'], ['price', 'Price far too low'], ['date', 'Expiry date changed or covered'], ['different', 'Looks, smells or tastes different'], ['no_effect', "Didn't work"], ['ill', 'Made someone ill']];
const ISSUE_LABEL = Object.fromEntries(ISSUES);
const NAFDAC = { phone: '0800-162-3322', tel: '08001623322', email: 'sf.alert@nafdac.gov.ng', pv: 'pharmacovigilance@nafdac.gov.ng' };
function knownProduct(g) { return (store.get('products', {})[g]) || { product: '', maker: '' }; }
function rememberProduct(g, product, maker) {
  if (!g || !product) return; const m = store.get('products', {}); m[g] = { product, maker: maker || '' };
  const keys = Object.keys(m); if (keys.length > 200) delete m[keys[0]]; store.set('products', m);
}
function nafdacEmail(d) {
  const lines = ['I want to report a suspected fake or substandard product. I found it using the GetCheckAm app.', '',
    'Product: ' + (d.product || 'not known'), 'Maker: ' + (d.maker || 'not known'), 'Product number (GTIN): ' + (d.gtin || 'not known'), d.nafdac ? 'NAFDAC number on the pack: ' + d.nafdac : '',
    'Batch: ' + (d.lot || 'not known'), 'Expiry: ' + (d.exp || 'not known'), d.sn ? 'Serial number: ' + d.sn : '',
    d.places ? 'Reported by GetCheckAm users in: ' + d.places.join('; ') : 'Where bought: ' + ([d.seller, d.city, d.state].filter(Boolean).join(', ') || 'not given'),
    'What looks wrong: ' + ((d.issues || []).map(i => ISSUE_LABEL[i]).filter(Boolean).join('; ') || 'not given'),
    d.note ? 'Notes: ' + d.note : '', '', 'My name and phone number (optional): '];
  return 'mailto:' + NAFDAC.email + '?subject=' + encodeURIComponent('Suspected fake product: ' + (d.product || d.gtin || 'unknown product')) + '&body=' + encodeURIComponent(lines.filter(x => x !== '').join('\n'));
}
function illBlock() {
  return '<div class="ill"><strong>Did someone feel ill after taking it?</strong><span>See a doctor or pharmacist now, and bring the pack. Report the reaction in NAFDAC\'s Med Safety app or by email to ' + NAFDAC.pv + '.</span></div>';
}
function nafdacBlock(d) {
  return '<div class="nafdac"><h3>Tell NAFDAC directly</h3><p class="sub">GetCheckAm does not send reports to NAFDAC. Only NAFDAC can investigate and remove fake products. The complaint line is free.</p>' +
    '<div class="actions"><a class="btn" href="tel:' + NAFDAC.tel + '">Call NAFDAC: ' + NAFDAC.phone + '</a>' +
    '<a class="btn soft" href="' + esc(nafdacEmail(d)) + '">Email NAFDAC with these details</a></div>' +
    '<p class="note">NAFDAC\'s address for reports of fake products: ' + NAFDAC.email + '</p></div>';
}
const DONE_SVG = '<svg class="draw" viewBox="0 0 84 84" aria-hidden="true"><circle cx="42" cy="42" r="40" fill="#0b6b45"/><path d="M24 43l12 12 24-26" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
function openReport(e, r) {
  const known = r.product ? { product: r.product, maker: r.maker || '' } : knownProduct(r.g);
  openSheet('<h2 id="sheetH">Report this pack</h2><p class="sub" style="margin-top:6px">Your report warns other GetCheckAm users. It is not sent to NAFDAC; the next screen shows how to tell them.</p>' +
    '<label class="f" for="rProd">Product name, as printed on the pack</label><input class="input" id="rProd" value="' + esc(known.product) + '" placeholder="e.g. Coartem 80/480 tablets">' +
    '<label class="f" for="rMaker">Maker (optional)</label><input class="input" id="rMaker" value="' + esc(known.maker) + '" placeholder="Company name on the pack">' +
    '<p class="f">What looks wrong? Tick all that apply.</p><div class="chips" id="rIssues">' + ISSUES.map(([k, l]) => '<button type="button" class="pick" aria-pressed="false" data-i="' + k + '">' + esc(l) + '</button>').join('') + '</div>' +
    '<label class="f" for="rSeller">Shop or market where you bought it</label><input class="input" id="rSeller" placeholder="e.g. Bridge Head market">' +
    '<label class="f" for="rWhat">Anything else?</label><textarea class="input" id="rWhat" rows="2"></textarea>' +
    '<p class="note" style="margin-top:8px">The shop name and your notes stay private. Other users only see the product, batch, town and what looked wrong.</p>' +
    '<p class="sub" id="rErr" role="alert" style="color:var(--hib-ink);min-height:22px;margin-top:6px"></p>' +
    '<div class="actions"><button class="btn" id="rSend" type="button">Send report</button></div>', () => {
    $('rIssues').querySelectorAll('.pick').forEach(b => b.addEventListener('click', () => b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true'))));
    $('rSend').addEventListener('click', async () => {
      const issues = [...$('rIssues').querySelectorAll('.pick[aria-pressed="true"]')].map(b => b.dataset.i);
      const product = $('rProd').value.trim();
      if (!product && !issues.length) { $('rErr').textContent = 'Add the product name or tick what looks wrong.'; return; }
      const btn = $('rSend'); btn.disabled = true; btn.textContent = 'Sending…';
      const d = { nafdac: r.nafdac || null, gtin: r.g, sn: r.sn, lot: r.lot, exp: r.exp ? r.exp.toISOString().slice(0, 10) : null, product: product.slice(0, 80), maker: $('rMaker').value.trim().slice(0, 80), issues, note: $('rWhat').value.trim().slice(0, 500), seller: $('rSeller').value.trim().slice(0, 100), city: e.opts.city, state: e.opts.state };
      rememberProduct(r.g, d.product, d.maker);
      const body = { p_gtin: d.gtin, p_serial: d.sn, p_lot: d.lot, p_exp: d.exp, p_product: d.product, p_maker: d.maker, p_issues: issues, p_made_ill: issues.includes('ill'), p_note: d.note, p_seller: d.seller, p_city: d.city, p_state: d.state, p_device: device, p_nafdac: d.nafdac };
      let sent = true;
      try { await Api.rpc('add_report_v2', body); }
      catch (err) { sent = false; const q = store.get('reportQueue', []); q.push({ fn: 'add_report_v2', body }); store.set('reportQueue', q.slice(-20)); }
      showReported(d, sent);
    });
  });
}
function showReported(d, sent) {
  $('sheetBody').innerHTML = '<div class="done">' + DONE_SVG + '<h2 id="sheetH">' + (sent ? 'Report saved' : 'Saved on this phone') + '</h2><p class="sub">' + (sent ? 'Other GetCheckAm users will now see a warning for this batch.' : 'It will send when you are back online.') + '</p></div>' +
    (d.issues.includes('ill') ? illBlock() : '') + nafdacBlock(d) +
    '<div class="actions"><button class="btn soft" id="rDone" type="button">Done</button></div>';
  $('rDone').addEventListener('click', closeSheet);
  $('sheet').scrollTop = 0;
}
async function flushReports() {
  if (!Api.on) return; const q = store.get('reportQueue', []); if (!q.length) return;
  const left = [];
  for (const item of q) { const fn = item.fn || 'add_report', body = item.fn ? item.body : item; try { await Api.rpc(fn, body); } catch (e) { left.push(item); } }
  store.set('reportQueue', left);
}


/* ---------- typed entry: one form for everything printed on the pack ----------
   Most packs show a NAFDAC number, a batch and an expiry; some also print the barcode digits
   and, with a square code, a serial number. The check run depends on what is filled in:
   barcode + serial = full pack check; NAFDAC number = NAFDAC check (with any barcode, batch, expiry);
   barcode alone = barcode check, which then asks for the NAFDAC number. */
function openType(prefill) {
  const p = prefill || {};
  openSheet('<h2 id="sheetH">Type the numbers on the pack</h2><p class="sub" style="margin-top:6px">Fill in what you can find. The more you add, the stronger the check.</p>' +
    (p.gtin ? '<p class="note" style="margin-top:8px">Barcode scanned: <b>' + esc(p.gtin.replace(/^0/, '')) + '</b>. Now add the NAFDAC number.</p>' : '') +
    '<label class="f" for="nNo">NAFDAC number <small>often "NAFDAC Reg. No."</small></label><input class="input" id="nNo" autocomplete="off" autocapitalize="characters" placeholder="e.g. A4-1234" value="' + esc(p.no || '') + '">' +
    '<div class="row"><div><label class="f" for="nL">Batch or LOT</label><input class="input" id="nL" autocomplete="off" autocapitalize="characters" value="' + esc(p.lot || '') + '"></div><div><label class="f" for="nE">Expiry or EXP</label><input class="input" id="nE" type="month" value="' + esc(p.exp || '') + '"></div></div>' +
    (p.gtin ? '' :
    '<details class="more-codes"' + (p.more ? ' open' : '') + '><summary>Add the barcode or square-code numbers</summary>' +
      '<label class="f" for="tG">Barcode number <small>digits under the barcode, or GTIN / PC</small></label><input class="input" id="tG" inputmode="numeric" autocomplete="off" placeholder="8 to 14 digits">' +
      '<label class="f" for="tS">Serial number <small>SN, next to a square code</small></label><input class="input" id="tS" autocomplete="off" autocapitalize="characters">' +
    '</details>') +
    '<div class="limit compact"><span>A NAFDAC number can expose a fake, but it can\'t prove a pack is genuine, because fakers copy real numbers. A serial number from a square code gives the strongest check.</span></div>' +
    '<p class="sub" id="nErr" style="color:var(--hib-ink);min-height:24px;margin-top:6px" role="alert"></p>' +
    '<div class="actions"><button class="btn" id="nGo" type="button">Check pack</button></div>', () => {
    if (!p.gtin && !p.no) setTimeout(() => $('nNo').focus(), 60);
    $('nGo').addEventListener('click', () => {
      const no = $('nNo').value.trim(), key = no.toUpperCase().replace(/^\s*NAFDAC\s*(REG(ISTRATION)?\.?\s*)?(NO\.?|NUMBER)?\s*[:.#-]?\s*/, '').replace(/[^A-Z0-9]/g, '');
      const g = p.gtin ? p.gtin.replace(/\D/g, '') : ($('tG') ? $('tG').value.replace(/\D/g, '') : ''), sn = $('tS') ? $('tS').value.trim() : '';
      const lot = $('nL').value.trim().toUpperCase(), exp = $('nE').value;
      if (g && (g.length < 8 || g.length > 14)) { $('nErr').textContent = 'The barcode number has 8 to 14 digits.'; return; }
      if (sn && !g) { $('nErr').textContent = 'Add the barcode number too: the serial number is checked with it.'; return; }
      if (no && key.length < 4) { $('nErr').textContent = 'Type the NAFDAC number as printed, e.g. A4-1234.'; return; }
      if (!no && (!g || p.gtin)) { $('nErr').textContent = p.gtin ? 'Type the NAFDAC number printed near the barcode.' : 'Type the NAFDAC number, or the barcode number.'; return; }
      closeSheet();
      if (g && (sn || !no)) {
        const f = { '01': g.padStart(14, '0'), '21': sn, '10': lot };
        if (exp) { const [y, mo] = exp.split('-'); f['17'] = y.slice(2) + mo + '00'; }
        return runCheck(f);
      }
      runNafdac({ no, lot, exp, gtin: g ? g.padStart(14, '0') : '' });
    });
  });
}
// Kept for older links in results: the NAFDAC check now lives in the same form.
const openNafdac = prefill => openType(prefill);

/* ---------- checking by NAFDAC number ----------
   A NAFDAC number proves a product is registered, not that this pack is real: fakers copy real numbers.
   So this check can find a fake (unknown number, another product's number, unknown batch, changed date)
   but never shows Genuine. */
const NAFDAC_LINKS = { verify: 'https://registration.nafdac.gov.ng/', greenbook: 'https://greenbook.nafdac.gov.ng/' };
const NAF_LIMIT = '<div class="limit" style="--i:6"><strong>What a NAFDAC number can and can\'t tell you</strong><span>It shows that a product is registered with NAFDAC. Fakers often print a real product\'s number, so a matching number does not prove your pack is genuine. It can show that a pack is fake: when the number doesn\'t exist, belongs to another product, or the batch or expiry is wrong. If your pack has a small square code, scan it for a stronger check.</span></div>';
const NAF_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2l8 3v6c0 5-3.4 9.4-8 11-4.6-1.6-8-6-8-11V5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M8.5 12l2.5 2.5 4.5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

async function runNafdac(q, keep) {
  if (!keep) resultFrom = 'home';
  const p = place();
  const e = keep || { kind: 'nafdac', id: Date.now().toString(36), t: Date.now(), fields: {}, q, res: null, match: null, nafAnswer: null, opts: { city: p.city, state: p.state } };
  e.q = q;
  $('s-result').innerHTML = '<div class="carton"><div class="flap">Checking…</div><dl><dt>NAFDAC no.</dt><dd>' + esc(q.no) + '</dd><dt>Asking</dt><dd>NAFDAC\'s Greenbook</dd></dl></div>';
  go('result');
  const exp = q.exp ? q.exp + '-01' : null;
  const [lk, cm] = await Promise.allSettled([
    Api.on ? Api.rpc('lookup_nafdac', { p_no: q.no, p_lot: q.lot || null, p_exp: exp }) : Promise.resolve(null),
    Api.on ? Api.rpc('nafdac_answers_summary', { p_no: q.no }) : Promise.resolve(null)
  ]);
  e.res = lk.status === 'fulfilled' ? lk.value : null;
  e.community = cm.status === 'fulfilled' ? cm.value : null;
  // No answer (offline, or the lookup isn't available): fall back to NAFDAC's own check.
  if (!e.res) e.res = { ok: true, offline: navigator.onLine === false, shown: q.no.toUpperCase(), products: [], reports: 0, report_states: [], format_ok: true };
  const pr = e.res.products && e.res.products[0];
  if (pr && pr.gtin) rememberProduct(pr.gtin, [pr.name, pr.strength].filter(Boolean).join(' '), pr.maker);
  if (!keep) { const h = store.get('history', []); h.unshift(e); store.set('history', h.slice(0, 60)); } else updateHistory(e);
  renderNafdac(e, true);
}

const unent = t => t == null ? t : String(t).replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
function evalNafdac(e) {
  const r = e.res || { products: [] }, items = [], add = (l, t) => items.push([l, t]);
  const prods = r.products || [], one = prods.length === 1 ? prods[0] : null, p = one || prods[0] || null;
  const o = r.official || null, rec0 = o && o.found && o.rows && o.rows.length ? o.rows[0] : null;
  const rec = rec0 ? Object.fromEntries(Object.entries(rec0).map(([k, x]) => [k, unent(x)])) : null;
  const greenbookDown = !o || o.error;
  const today = new Date().toISOString().slice(0, 10);
  const V = (level, stamp, small, title, line) => ({ level, stamp, small, title, line });
  let v = V('warn', 'Check NAFDAC', 'Next step below', 'Check this number on NAFDAC\'s site', 'It takes a minute. Then tell us what it showed.');
  const bad = (stamp, small, title, line) => { v = V('bad', stamp, small, title, line); };

  if (r.offline) add('info', 'You seem to be offline, so GetCheckAm could not look this number up. Use NAFDAC\'s official check below.');
  if (r.format_ok === false) add('warn', 'This doesn\'t look like the usual NAFDAC number format (like A4-1234). Check you typed it exactly as printed.');

  // 1. NAFDAC's own record (Greenbook)
  if (rec) {
    const what = [rec.name, rec.strength, rec.form].filter(Boolean).join(', ');
    add('info', 'NAFDAC\'s Greenbook lists ' + rec.nrn + ' as ' + what + (rec.maker ? ', made by ' + rec.maker + (rec.country ? ' (' + rec.country + ')' : '') : '') + (rec.holder ? ', registered to ' + rec.holder : '') + '.');
    if (o.rows.length > 1) add('info', 'NAFDAC lists ' + o.rows.length + ' products under this number. Compare your pack with each.');
    v = V('warn', 'Compare', 'With NAFDAC\'s record', 'Compare your pack with NAFDAC\'s record', 'The number is registered. Check that your pack shows the same product and maker.');
    if (rec.status === 'Ongoing Renewal') {
      add('warn', 'Registration under renewal: NAFDAC lists this product as "Ongoing Renewal"' + (rec.expires ? '. Its certificate expired on ' + fmtDate(new Date(rec.expires + 'T00:00:00')) : '') + ' and a renewal is being processed. Ask the seller, and be careful with packs made after that date.');
      v = V('warn', 'Renewal', 'Registration expired', 'Registration is under renewal', 'NAFDAC lists this registration as expired and awaiting renewal. Take extra care with this pack.');
    } else if (rec.expires && rec.expires < today) {
      add('warn', 'NAFDAC\'s record shows the certificate expired on ' + fmtDate(new Date(rec.expires + 'T00:00:00')) + '.');
      v = V('warn', 'Expired reg.', 'Check with NAFDAC', 'The registration has expired', 'NAFDAC\'s record shows this certificate has expired. Take extra care with this pack.');
    } else add('ok', 'Status: Active' + (rec.expires ? ', registered until ' + fmtDate(new Date(rec.expires + 'T00:00:00')) : '') + '.');
    if (e.match === 'no') bad("Don't use", 'Number misused', 'This number belongs to a different product', 'Fakers often print a real product\'s number. Don\'t use this pack, and report it.');
    else if (e.match === 'yes' && v.level === 'warn' && v.stamp === 'Compare') v = V('ok', 'Registered', 'Pack not confirmed', 'Registered with NAFDAC', 'Your pack matches NAFDAC\'s record. That does not prove this pack is genuine: check the seal, print and expiry.');
  } else if (o && o.found === false && !p) {
    v = V('warn', 'Check NAFDAC', 'Main register', 'Check this number on NAFDAC\'s main register', 'GetCheckAm can read NAFDAC\'s Greenbook, but this number is in NAFDAC\'s main register, which only you can open. It takes a minute.');
    add('info', 'This number isn\'t in NAFDAC\'s Greenbook. The Greenbook doesn\'t list every registered product: some medicines are missing, and food, drinks, cosmetics and water aren\'t in it at all. So this does not mean the number is fake. NAFDAC\'s main register covers every product: check it below.');
  } else if (greenbookDown && !r.offline && !p) {
    add('info', 'GetCheckAm couldn\'t reach NAFDAC\'s Greenbook just now. Check the number on NAFDAC\'s site below.');
  }

  // 2. Maker's own records on GetCheckAm
  const bc = (e.q && e.q.gtin) ? e.q.gtin.padStart(14, '0') : '';
  if (bc && prods.length && !prods.some(x => x.gtin === bc)) {
    add('bad', 'The barcode on this pack (' + bc.replace(/^0/, '') + ') is not on the maker\'s records for this NAFDAC number. The barcode or the number may have been copied from another product.');
    var barcodeMismatch = true;
  }
  if (p) {
    add('info', 'On GetCheckAm: ' + [p.name, p.strength, p.form].filter(Boolean).join(', ') + ', made by ' + p.maker + ', a verified GetCheckAm partner.');
    if (!rec) { v = V('warn', 'Compare', 'With the record', 'Compare your pack with the record', 'Check that your pack shows the same product and maker.'); if (e.match === 'yes') v = V('ok', 'Registered', 'Pack not confirmed', 'Matches the maker\'s record', 'That does not prove this pack is genuine: check the seal, print and expiry.'); }
    if (e.match === 'no') bad("Don't use", 'Number misused', 'This number belongs to a different product', 'Fakers often print a real product\'s number. Don\'t use this pack, and report it.');
    const b = r.batch;
    if (b && b.checked && e.match !== 'no') {
      if (b.recalled) { bad("Don't use", 'Batch recalled', 'This batch has been recalled', 'Don\'t use it. Take it back to where you bought it.'); add('bad', p.maker + ' has recalled batch ' + b.lot + '.' + (b.recall_note ? ' Note: ' + b.recall_note : '')); }
      else if (!b.found && b.uploaded_any) { bad("Don't use", 'Unknown batch', 'The maker has no record of this batch', 'Check you typed the batch exactly as printed. If it is right, this pack is likely fake.'); add('bad', p.maker + ' has no batch ' + b.lot + ' for this product.'); }
      else if (b.found && b.exp_ok === false) { bad("Don't use", 'Date changed?', 'The expiry date doesn\'t match', 'The maker\'s records show a different expiry for this batch. The date may have been changed.'); add('bad', 'Batch ' + b.lot + ' expires ' + fmtMonth(new Date(b.exp + 'T00:00:00')) + ' on ' + p.maker + '\'s records.'); }
      else if (b.found) { if (v.level !== 'warn' || v.stamp === 'Compare') v = V('ok', 'Batch OK', 'Not proof of this pack', 'Batch confirmed by the maker', 'The batch' + (b.exp_ok ? ' and expiry match' : ' matches') + ' ' + p.maker + '\'s records. A copied pack could carry the same details, so still check the seal and print.'); add('ok', 'Batch ' + b.lot + ' is on ' + p.maker + '\'s records' + (b.exp ? ', expiring ' + fmtMonth(new Date(b.exp + 'T00:00:00')) : '') + '.'); }
      else add('info', p.maker + ' has not uploaded its batches yet, so the batch could not be checked.');
    } else if (e.match !== 'no' && one && one.has_batches && !e.q.lot) add('info', 'Add the batch and expiry from the pack to check them against ' + p.maker + '\'s records.');
  }

  // 3. Nothing automatic: the buyer checks NAFDAC's site and tells us
  if (!rec && !p) {
    const c = e.community, cn = c && c.counts ? c.counts : {}, tot = c ? +c.total || 0 : 0;
    if (tot && !e.nafAnswer) {
      const NAMES = { notfound: 'not found', different: 'a different product', renewal: 'under renewal', same: 'the same product' };
      const parts = Object.entries(cn).sort((a, b) => b[1] - a[1]).map(([k, n]) => n + ' said ' + NAMES[k]);
      items.unshift(['info', plural(tot, 'GetCheckAm user') + ' checked this number on NAFDAC\'s site: ' + parts.join(', ') + '. Latest ' + ago(Date.parse(c.latest)) + '. These are reports from users, not from NAFDAC: confirm it yourself below.']);
      const [topK, topN] = Object.entries(cn).sort((a, b) => b[1] - a[1])[0];
      const enough = (topK === 'renewal' || topK === 'same') ? topN >= 1 : topN >= 2;
      if (enough && topN / tot >= 0.6) {
        const by = ' Reported by ' + plural(topN, 'GetCheckAm user') + ' who checked NAFDAC\'s site. Confirm it yourself below.';
        if (topK === 'notfound') v = V('bad', 'Not found', 'Users report', 'Users report: NAFDAC has no record of this number', 'Don\'t use it until you have confirmed.' + by);
        else if (topK === 'different') v = V('bad', 'Misused no.', 'Users report', 'Users report: this number belongs to a different product', 'Don\'t use it until you have confirmed.' + by);
        else if (topK === 'renewal') v = V('warn', 'Renewal', 'Users report', 'Found on NAFDAC\'s register, under renewal', 'The registration has expired and is awaiting renewal. Take extra care with this pack.' + by);
        else v = V('warn', 'Registered', 'Users report', 'Found on NAFDAC\'s register', 'That does not prove your pack is genuine.' + by);
      }
    }
    const A = e.nafAnswer;
    if (A === 'notfound') { bad("Don't use", 'Not registered', 'NAFDAC has no record of this number', 'A product with an unregistered number should not be on sale. Don\'t use it, and report it.'); add('bad', 'NAFDAC\'s check found no product with this number.'); }
    else if (A === 'different') { bad("Don't use", 'Number misused', 'This number belongs to a different product', 'Fakers often print a real product\'s number. Don\'t use this pack, and report it.'); add('bad', 'NAFDAC lists a different product under this number.'); }
    else if (A === 'renewal') { v = V('warn', 'Renewal', 'Registration expired', 'Found on NAFDAC\'s register, under renewal', 'You checked NAFDAC\'s site: the registration has expired and is awaiting renewal. Take extra care with this pack.'); add('warn', 'NAFDAC shows this product\'s registration as under renewal.'); }
    else if (A === 'same') { v = V('warn', 'Registered', 'Pack not confirmed', 'Registered number, pack not confirmed', 'The number belongs to this product. That does not prove your pack is genuine.'); add('ok', 'NAFDAC lists this product under this number.'); }
  }

  if (+r.reports) add('warn', plural(+r.reports, 'report') + ' about this product from GetCheckAm users in the last 6 months' + (r.report_states && r.report_states.length ? ', in ' + r.report_states.join(', ') : '') + '. See Alerts.');
  if (typeof barcodeMismatch !== 'undefined' && barcodeMismatch && e.match !== 'no') v = V('bad', "Don't use", 'Barcode mismatch', 'The barcode doesn\'t match this NAFDAC number', 'The maker\'s records list a different barcode for this product. Don\'t use this pack, and report it.');
  return Object.assign(v, { items, product: p, official: rec, greenbook: o });
}
function plural(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }

function nafStatus(e, rec) {
  const L = { notfound: 'Not found', different: 'Different product', renewal: 'Under renewal', same: 'Registered' };
  if (rec) return rec.status || 'Listed';
  if (e.nafAnswer) return L[e.nafAnswer] + ' (you checked)';
  const c = e.community && e.community.counts ? Object.entries(e.community.counts).sort((a, b) => b[1] - a[1])[0] : null;
  if (c) return L[c[0]] + ' (user report)';
  return 'Check below';
}
function renderNafdac(e, animate) {
  current = e;
  const r = evalNafdac(e), res = e.res || {}, p = r.product, rec = r.official;
  const needAsk = !rec && !p;
  const shown = res.shown || e.q.no;
  const label = rec ? [rec.name, rec.strength].filter(Boolean).join(' ') : p ? [p.name, p.strength].filter(Boolean).join(' ') : 'NAFDAC number check';
  const maker = rec ? (rec.maker || rec.holder) : p ? p.maker : '';
  const fmtD = s => s ? fmtDate(new Date(s + 'T00:00:00')) : '—';
  $('s-result').innerHTML =
    '<div class="top" style="margin-bottom:10px"><button class="chip" id="backBtn" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>Back</button><span class="sub" style="font-size:14px">' + esc(ago(e.t)) + '</span></div>' +
    '<div class="carton ' + r.level + (animate ? ' enter thunk' : '') + '">' +
      '<div class="flap">' + esc(label) + '</div>' +
      '<dl><dt>NAFDAC no.</dt><dd>' + esc(shown) + '</dd>' + (e.q.gtin ? '<dt>Barcode</dt><dd>' + esc(e.q.gtin.replace(/^0/, '')) + '</dd>' : '') + '<dt>NAFDAC status</dt><dd>' + esc(nafStatus(e, rec)) + '</dd><dt>Maker</dt><dd>' + esc(maker || '—') + '</dd><dt>Batch</dt><dd>' + esc(e.q.lot || '—') + '</dd><dt>Expiry</dt><dd>' + esc(e.q.exp ? fmtMonth(new Date(e.q.exp + '-01T00:00:00')) : '—') + '</dd></dl>' +
      '<div class="stamp ' + r.level + '" aria-hidden="true"><div>' + esc(r.stamp) + '<small>' + esc(r.small) + '</small></div></div>' +
    '</div>' +
    '<div class="' + (animate ? 'reveal' : '') + '">' +
      '<div class="verdict ' + r.level + '" style="--i:0"><h2>' + esc(r.title) + '</h2><p class="sub" style="margin-top:6px">' + esc(r.line) + '</p></div>' +
      (rec ? '<div class="record" style="--i:1"><div class="rhead"><strong>NAFDAC\'s record</strong><span class="tag ' + (rec.status === 'Active' && !(rec.expires && rec.expires < new Date().toISOString().slice(0, 10)) ? 't-ok' : 't-warn') + '">' + esc(rec.status || 'Unknown') + '</span></div>' +
        '<dl class="facts">' +
          '<dt>Product</dt><dd>' + esc(rec.name) + '</dd>' +
          (rec.ingredient ? '<dt>Contains</dt><dd>' + esc(rec.ingredient) + '</dd>' : '') +
          ((rec.strength || rec.form) ? '<dt>Strength, form</dt><dd>' + esc([rec.strength, rec.form].filter(Boolean).join(', ')) + '</dd>' : '') +
          (rec.pack ? '<dt>Pack size</dt><dd>' + esc(rec.pack) + '</dd>' : '') +
          (rec.maker ? '<dt>Made by</dt><dd>' + esc(rec.maker + (rec.country ? ', ' + rec.country : '')) + '</dd>' : '') +
          (rec.holder ? '<dt>Registered to</dt><dd>' + esc(rec.holder) + '</dd>' : '') +
          '<dt>Category</dt><dd>' + esc(rec.category || '—') + '</dd>' +
          '<dt>Approved</dt><dd>' + esc(fmtD(rec.approved)) + '</dd><dt>Valid until</dt><dd>' + esc(fmtD(rec.expires)) + '</dd>' +
        '</dl><p class="note">From NAFDAC\'s Greenbook, checked ' + esc(ago(Date.parse(r.greenbook.checked_at) || e.t)) + '. <a href="' + NAFDAC_LINKS.greenbook + '" target="_blank" rel="noopener">Confirm it on NAFDAC\'s site</a>.</p></div>' : '') +
      ((rec || p) && e.match == null ? '<div class="ask" style="--i:2"><strong>Does your pack say ' + esc(label) + (maker ? ', made by ' + esc(maker) : '') + '?</strong><div class="row"><button type="button" data-m="yes">Yes, same</button><button type="button" data-m="no">No, different</button></div></div>' : '') +
      (needAsk ? '<div class="ask" style="--i:1"><strong>1. Check the number on NAFDAC\'s site</strong><span class="sub">NAFDAC\'s Verify page has an "I\'m not a robot" check, so only you can use it. The button below copies ' + esc(shown) + ' and opens it: paste the number in the Verify box, then come back here.</span>' +
        '<a class="btn" id="nOpen" href="' + NAFDAC_LINKS.verify + '#verify" target="_blank" rel="noopener">Copy number and open NAFDAC</a>' +
        '<div class="row" style="flex-wrap:wrap"><button type="button" id="nCopy">Copy number only</button><a class="btn soft small" href="' + NAFDAC_LINKS.greenbook + '" target="_blank" rel="noopener">Greenbook</a></div>' +
        '<strong style="margin-top:12px">2. What did NAFDAC show?</strong><div class="row" style="flex-wrap:wrap">' +
        [['notfound', 'Not found'], ['different', 'A different product'], ['renewal', 'Under renewal'], ['same', 'Same as my pack']].map(([k, l]) => '<button type="button" data-a="' + k + '"' + (e.nafAnswer === k ? ' aria-pressed="true"' : '') + '>' + l + '</button>').join('') + '</div></div>' : '') +
      (p && !e.q.lot && p.has_batches && e.match !== 'no' ? '<div class="ask" style="--i:3"><strong>Check the batch too</strong><div class="row"><input class="input" id="nL2" placeholder="Batch" autocapitalize="characters"><input class="input" id="nE2" type="month" aria-label="Expiry"></div><div class="row"><button type="button" id="nAgain">Check batch</button></div></div>' : '') +
      '<ul class="checks" style="--i:4">' + r.items.map(([l, t], i) => '<li style="--i:' + (i + 4) + '">' + ICON[l] + '<span>' + esc(t) + '</span></li>').join('') + '</ul>' +
      NAF_LIMIT +
      '<div class="actions" style="--i:7">' +
        '<button class="btn" id="againBtn" type="button">Check another pack</button>' +
        '<div class="row"><button class="btn soft" id="shareBtn" type="button">Share result</button><button class="btn soft" id="reportBtn" type="button">Report this pack</button></div>' +
      '</div>' +
    '</div>';
  $('backBtn').addEventListener('click', goBackFromResult);
  $('againBtn').addEventListener('click', () => openNafdac());
  $('shareBtn').addEventListener('click', () => {
    const txt = 'I checked NAFDAC no. ' + shown + (rec ? ' (' + rec.name + ', ' + rec.status + ')' : '') + ' with GetCheckAm: ' + r.title + '. Check yours free: ' + location.origin + location.pathname;
    if (navigator.share) navigator.share({ title: 'GetCheckAm', text: txt }).catch(() => {}); else { const a = document.createElement('a'); a.href = 'https://wa.me/?text=' + encodeURIComponent(txt); a.target = '_blank'; a.rel = 'noopener'; a.click(); }
  });
  $('reportBtn').addEventListener('click', () => openReport(e, { g: p && p.gtin || '', sn: '', lot: e.q.lot || '', exp: e.q.exp ? new Date(e.q.exp + '-01T00:00:00') : null, nafdac: shown, product: label === 'NAFDAC number check' ? '' : label, maker: maker || '' }));
  $('s-result').querySelectorAll('[data-m]').forEach(b => b.addEventListener('click', () => { e.match = b.dataset.m; updateHistory(e); renderNafdac(e, false); }));
  $('s-result').querySelectorAll('[data-a]').forEach(b => b.addEventListener('click', () => {
    e.nafAnswer = b.dataset.a; updateHistory(e); renderNafdac(e, false);
    if (Api.on) Api.rpc('record_nafdac_answer', { p_no: shown, p_answer: e.nafAnswer, p_device: device, p_state: e.opts.state || null }).catch(() => {});
    toast('Thanks. This helps the next person who checks ' + shown);
  }));
  const op = $('nOpen'); if (op) op.addEventListener('click', ev => {
    try { navigator.clipboard.writeText(shown).then(() => toast('Copied ' + shown + '. Paste it into NAFDAC\'s Verify box')).catch(() => {}); } catch (err) {}
  });
  const cp = $('nCopy'); if (cp) cp.addEventListener('click', async () => { try { await navigator.clipboard.writeText(shown); toast('Copied ' + shown); } catch (err) { toast('Number: ' + shown); } });
  const ag = $('nAgain'); if (ag) ag.addEventListener('click', () => { const lot = $('nL2').value.trim().toUpperCase(); if (!lot) { toast('Type the batch first'); return; } runNafdac(Object.assign({}, e.q, { lot, exp: $('nE2').value }), e); });
}

/* ---------- decoding ---------- */
let zxReader = null, zxHints = null;
function zx() {
  if (!window.ZXing) return null;
  if (!zxReader) {
    zxHints = new Map();
    zxHints.set(ZXing.DecodeHintType.POSSIBLE_FORMATS, [ZXing.BarcodeFormat.DATA_MATRIX, ZXing.BarcodeFormat.QR_CODE, ZXing.BarcodeFormat.EAN_13, ZXing.BarcodeFormat.CODE_128]);
    zxHints.set(ZXing.DecodeHintType.TRY_HARDER, true);
    zxReader = new ZXing.MultiFormatReader(); zxReader.setHints(zxHints);
  }
  return zxReader;
}
function decodeCanvas(c) {
  const r = zx(); if (!r) return null;
  try { const res = r.decode(new ZXing.BinaryBitmap(new ZXing.HybridBinarizer(new ZXing.HTMLCanvasElementLuminanceSource(c))), zxHints); return res ? res.getText() : null; }
  catch (e) { return null; }
}
let detector = null;
try { if ('BarcodeDetector' in window) detector = new BarcodeDetector({ formats: ['data_matrix', 'qr_code', 'ean_13', 'code_128'] }); } catch (e) { detector = null; }

async function decodeFile(file) {
  const img = await createImageBitmap(file);
  if (detector) { try { const r = await detector.detect(img); if (r.length) return r[0].rawValue; } catch (e) {} }
  for (const max of [1600, 1000, 700, 2400]) {
    const sc = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const t = decodeCanvas(c); if (t) return t;
  }
  return null;
}
function pickPhoto() { $('photoIn').value = ''; $('photoIn').click(); }
$('photoIn').addEventListener('change', async ev => {
  const f = ev.target.files && ev.target.files[0]; if (!f) return;
  closeScanner(); toast('Reading the code…');
  try { const t = await decodeFile(f); if (t) runCheck(parseGS1(t)); else toast("Couldn't find a code. Try closer and in good light."); }
  catch (e) { toast("Couldn't open that photo."); }
});

/* ---------- live scanner ---------- */
let stream = null, scanning = false, lastTry = 0;
const frame = document.createElement('canvas');
async function openScanner() {
  closeSheet();
  $('scanner').classList.add('on'); $('vf').classList.remove('got'); $('camErr').style.display = 'none'; $('torchBtn').hidden = true;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
    const v = $('video'); v.srcObject = stream; await v.play();
    const track = stream.getVideoTracks()[0];
    try { if (track.getCapabilities && track.getCapabilities().torch) $('torchBtn').hidden = false; } catch (e) {}
    scanning = true; requestAnimationFrame(loop);
  } catch (e) {
    const err = $('camErr'); err.style.display = 'block';
    err.innerHTML = '<p style="margin-bottom:10px">The camera is not available here. Allow camera access in your browser, or use a photo instead.</p><button class="btn" type="button" id="errPhoto">Use a photo</button>';
    $('errPhoto').addEventListener('click', pickPhoto);
  }
}
async function loop(ts) {
  if (!scanning) return;
  if (ts - lastTry > 220) {
    lastTry = ts;
    const v = $('video');
    if (v.readyState >= 2) {
      let text = null;
      if (detector) { try { const r = await detector.detect(v); if (r.length) text = r[0].rawValue; } catch (e) {} }
      if (!text && window.ZXing) {
        const s = Math.min(v.videoWidth, v.videoHeight) * 0.7, sx = (v.videoWidth - s) / 2, sy = (v.videoHeight - s) / 2;
        const out = Math.min(800, s); frame.width = out; frame.height = out;
        frame.getContext('2d').drawImage(v, sx, sy, s, s, 0, 0, out, out);
        text = decodeCanvas(frame);
      }
      if (text && scanning) {
        scanning = false; $('vf').classList.add('got');
        if (navigator.vibrate) navigator.vibrate(30);
        setTimeout(() => { closeScanner(); runCheck(parseGS1(text)); }, reduceMotion ? 0 : 380);
        return;
      }
    }
  }
  requestAnimationFrame(loop);
}
function closeScanner() {
  scanning = false;
  if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
  $('scanner').classList.remove('on'); $('torchBtn').setAttribute('aria-pressed', 'false');
}
$('torchBtn').addEventListener('click', async () => {
  if (!stream) return; const t = stream.getVideoTracks()[0]; const on = $('torchBtn').getAttribute('aria-pressed') !== 'true';
  try { await t.applyConstraints({ advanced: [{ torch: on }] }); $('torchBtn').setAttribute('aria-pressed', String(on)); } catch (e) { toast('Torch not available'); }
});
$('scanBtn').addEventListener('click', openScanner);
$('scanClose').addEventListener('click', closeScanner);
$('scanPhoto').addEventListener('click', pickPhoto);
$('scanType').addEventListener('click', () => { closeScanner(); openType(); });
$('photoBtn').addEventListener('click', pickPhoto);
$('typeBtn').addEventListener('click', openType);

/* ---------- samples ---------- */
$('samples').innerHTML = SAMPLES.map((s, i) => '<button class="sample" type="button" data-s="' + i + '"><i style="background:' + s.color + '"></i><strong>' + esc(s.name) + '</strong><small>' + esc(s.note) + '</small></button>').join('');
$('samples').querySelectorAll('[data-s]').forEach(b => b.addEventListener('click', () => { const s = SAMPLES[+b.dataset.s]; runCheck(parseGS1(s.raw), { sample: true, name: s.name, printed: s.printed, copy: s.copy, verify: s.verify }); }));

/* ---------- history ---------- */
function renderHistory() {
  const h = store.get('history', []);
  if (!h.length) { $('histList').innerHTML = '<div class="empty"><svg viewBox="0 0 96 96" aria-hidden="true"><rect x="20" y="16" width="56" height="68" rx="8" fill="none" stroke="currentColor" stroke-width="4"/><path d="M32 36h32M32 48h32M32 60h18" stroke="currentColor" stroke-width="4" stroke-linecap="round"/></svg><p>No checks yet. Your scanned packs will be listed here.</p><button class="btn" type="button" id="hScan" style="max-width:240px">Scan a pack</button></div>'; $('hScan').addEventListener('click', openScanner); $('clearHist').hidden = true; return; }
  $('clearHist').hidden = false;
  $('histList').innerHTML = h.map((e, i) => {
    if (e.kind === 'nafdac') { const n = evalNafdac(e); const tint = { ok: 't-ok', warn: 't-warn', bad: 't-bad' }[n.level];
      return '<button class="item" type="button" data-h="' + i + '"><span class="dot ' + tint + '">' + ICON[n.level].replace('class="draw" ', '') + '</span><span><strong>NAFDAC ' + esc((e.res && e.res.shown) || e.q.no) + '</strong><small>' + esc(n.official ? n.official.name : n.product ? n.product.name : 'Number check') + ' · ' + esc(ago(e.t)) + '</small></span><span class="tag ' + tint + '">' + esc(n.stamp) + '</span></button>'; }
    const r = evaluate(e); const tint = { ok: 't-ok', warn: 't-warn', bad: 't-bad' }[r.level];
    return '<button class="item" type="button" data-h="' + i + '"><span class="dot ' + tint + '">' + ICON[r.level].replace('class="draw" ', '') + '</span><span><strong>' + esc(r.g || 'Unknown code') + '</strong><small>Batch ' + esc(r.lot || '—') + ' · ' + esc(ago(e.t)) + '</small></span><span class="tag ' + tint + '">' + esc(LEVEL[r.level].stamp) + '</span></button>'; }).join('');
  $('histList').querySelectorAll('[data-h]').forEach(b => b.addEventListener('click', () => { const e = store.get('history', [])[+b.dataset.h]; if (e) { histScroll = $('s-history').scrollTop; resultFrom = 'history'; if (e.kind === 'nafdac') renderNafdac(e, false); else renderResult(e, false); go('result'); } }));
}
$('clearHist').addEventListener('click', () => {
  openSheet('<h2 id="sheetH">Clear all checks?</h2><p class="sub" style="margin:8px 0 18px">This removes your check history from this phone. Shared community data is not affected.</p><div class="row"><button class="btn soft" id="cNo" type="button">Keep</button><button class="btn" id="cYes" type="button" style="background:var(--hib)">Clear history</button></div>', () => {
    $('cNo').addEventListener('click', closeSheet);
    $('cYes').addEventListener('click', () => { store.set('history', []); closeSheet(); renderHistory(); toast('History cleared'); });
  });
});

/* ---------- alerts ---------- */
const TIPS = [
  ['Buy from licensed shops and pharmacies, and keep the receipt.', 'M6 10h20v16H6zM10 10V6h12v4'],
  ['Compare with a pack you know is genuine: print, colours, spelling, seal.', 'M4 16h10M18 16h10M9 8v16M23 8v16'],
  ['Be wary when the price is far below what you normally pay.', 'M16 4v24M22 9h-8a4 4 0 0 0 0 8h4a4 4 0 0 1 0 8h-9'],
  ['Look for a sticker over the expiry date. Peel back gently and check underneath.', 'M6 6h20v20H6zM18 26l8-8'],
  ['Has a scratch panel? Text the PIN to the number shown to confirm with NAFDAC.', 'M8 4h16v24H8zM12 22h8']
];
$('tips').innerHTML = TIPS.map(([t, d]) => '<div class="tip"><svg viewBox="0 0 32 32" aria-hidden="true"><path d="' + d + '" fill="none" stroke="#0b6b45" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg><span>' + esc(t) + '</span></div>').join('');
function myBatches() { const s = new Map(); store.get('history', []).forEach(h => { if (h.kind === 'nafdac') return; const k = (h.fields['01'] || '') + '|' + (h.fields['10'] || ''); if (!s.has(k)) s.set(k, h); }); return s; }
const AQ = { q: '', state: '', days: 30, offset: 0, items: [], total: 0, seq: 0, ready: false };
const DAYS_LABEL = { 30: 'in the last 30 days', 180: 'in the last 6 months', 0: 'at any time' };
function initAlertFilters() {
  if (AQ.ready) return; AQ.ready = true;
  $('aState').innerHTML = '<option value="">All of Nigeria</option>' + STATES.map(s => '<option>' + s + '</option>').join('');
  AQ.state = place().state || ''; $('aState').value = AQ.state;
  let t;
  $('aQ').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { AQ.q = $('aQ').value.trim().slice(0, 60); loadAlerts(true); }, 350); });
  $('aQ').addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); clearTimeout(t); AQ.q = $('aQ').value.trim().slice(0, 60); $('aQ').blur(); loadAlerts(true); } });
  $('aState').addEventListener('change', () => { AQ.state = $('aState').value; loadAlerts(true); });
  $('aDays').addEventListener('change', () => { AQ.days = +$('aDays').value; loadAlerts(true); });
  $('aMore').addEventListener('click', () => loadAlerts(false));
}
async function renderAlerts() { initAlertFilters(); loadAlerts(true); }
async function loadAlerts(reset) {
  const box = $('flagList');
  if (!Api.on) { box.innerHTML = '<div class="card"><h3>Community alerts</h3><p class="sub" style="margin-top:6px">When people find suspicious packs, they will be listed here so you know what to watch for.</p></div>'; $('aCount').textContent = ''; $('aMore').hidden = true; return; }
  if (reset) { AQ.offset = 0; if (!AQ.items.length) box.innerHTML = '<p class="sub">Loading alerts…</p>'; $('aCount').textContent = 'Searching…'; }
  const my = ++AQ.seq; $('aMore').disabled = true;
  try {
    const r = await Api.rpc('search_alerts', { p_query: AQ.q, p_state: AQ.state, p_days: AQ.days, p_limit: 20, p_offset: AQ.offset });
    if (my !== AQ.seq) return;
    const got = (r && r.items) || [];
    got.forEach(x => { if (x.product) rememberProduct(x.gtin, x.product, x.maker); });
    AQ.items = reset ? got : AQ.items.concat(got); AQ.total = +(r && r.total) || 0; AQ.offset += got.length;
    if (reset && !AQ.q) { store.set('alertsSeen', Date.now()); $('alertBadge').style.display = 'none'; }
    renderAlertList();
  } catch (e) {
    if (my !== AQ.seq) return;
    $('aCount').textContent = '';
    if (!AQ.items.length || reset) box.innerHTML = '<div class="card"><h3>Alerts need internet</h3><p class="sub" style="margin-top:6px">Connect and open this tab again.</p></div>';
  } finally { if (my === AQ.seq) $('aMore').disabled = false; }
}
function renderAlertList() {
  const box = $('flagList'), where = AQ.state ? 'in ' + AQ.state : 'across Nigeria', when = DAYS_LABEL[AQ.days] || '';
  $('aCount').textContent = AQ.total + (AQ.total === 1 ? ' alert ' : ' alerts ') + where + ' ' + when + (AQ.q ? ' matching "' + AQ.q + '"' : '') + '.';
  if (!AQ.items.length) {
    const wider = [];
    if (AQ.state) wider.push('<button class="btn soft" type="button" data-wide="state">Search all of Nigeria</button>');
    if (AQ.days) wider.push('<button class="btn soft" type="button" data-wide="days">Search all time</button>');
    box.innerHTML = '<div class="card empty-a"><h3>' + (AQ.q ? 'No alerts match your search' : 'No alerts here') + '</h3><p class="sub" style="margin-top:6px">' + (AQ.q ? 'Check the spelling, or try the product number or batch printed on the pack.' : 'Nobody has flagged a pack ' + esc(where) + ' ' + esc(when) + '. Keep checking before you buy.') + '</p>' + (wider.length ? '<div class="actions">' + wider.join('') + '</div>' : '') + '</div>';
    box.querySelectorAll('[data-wide]').forEach(b => b.addEventListener('click', () => {
      if (b.dataset.wide === 'state') { AQ.state = ''; $('aState').value = ''; } else { AQ.days = 0; $('aDays').value = '0'; }
      loadAlerts(true);
    }));
    $('aMore').hidden = true; return;
  }
  const mine = myBatches();
  box.innerHTML = AQ.items.map((x, i) => {
    const n = (+x.reports || 0) + (+x.flagged_scans || 0), hit = mine.has(x.gtin + '|' + (x.lot || ''));
    return '<button class="item" type="button" data-a="' + i + '"><span class="dot t-bad">' + ICON.bad.replace('class="draw" ', '') + '</span><span><strong>' + esc(x.product || 'Product name not added yet') + '</strong><small>Batch ' + esc(x.lot || 'not known') + ' · ' + esc((x.places || []).slice(0, 2).join(' · ') || 'Nigeria') + '</small><small>' + esc(ago(Date.parse(x.last_seen))) + (hit ? ' · <b class="mine">You checked this batch</b>' : '') + '</small></span><span class="tag t-bad">' + n + (n > 1 ? ' warnings' : ' warning') + '</span></button>';
  }).join('');
  box.querySelectorAll('[data-a]').forEach(b => b.addEventListener('click', () => openAlert(AQ.items[+b.dataset.a])));
  $('aMore').hidden = AQ.items.length >= AQ.total;
  $('aMore').textContent = 'Show more (' + (AQ.total - AQ.items.length) + ' left)';
}

function openAlert(x) {
  if (!x) return;
  const issues = (x.issues || []).filter(o => ISSUE_LABEL[o.issue]);
  const places = x.places || [];
  const mine = myBatches().get(x.gtin + '|' + (x.lot || ''));
  const exp = x.exp ? fmtDate(new Date(x.exp + 'T00:00:00')) : 'not known';
  const why = [];
  if (+x.reports) why.push('<li>' + x.reports + (x.reports > 1 ? ' people reported' : ' person reported') + ' this batch</li>');
  if (+x.flagged_scans) why.push('<li>' + x.flagged_scans + (x.flagged_scans > 1 ? ' scans' : ' scan') + ' where GetCheckAm found a problem, such as an invented number, a changed date or a copied code</li>');
  if (+x.made_ill) why.push('<li class="bad">' + x.made_ill + (x.made_ill > 1 ? ' reports say' : ' report says') + ' it made someone ill</li>');
  openSheet('<span class="tag t-warn">Not yet confirmed by NAFDAC</span>' +
    '<h2 id="sheetH" style="margin-top:12px">' + esc(x.product || 'Product name not added yet') + '</h2>' +
    (x.maker ? '<p class="sub" style="margin-top:4px">Maker printed on the pack: ' + esc(x.maker) + '</p>' : (!x.product ? '<p class="sub" style="margin-top:4px">Compare the product number and batch below with your pack.</p>' : '')) +
    (mine ? '<div class="mine-box"><strong>You checked a pack from this batch ' + esc(ago(mine.t)) + '.</strong> Don\'t use it until a pharmacist has looked at it.</div>' : '') +
    '<dl class="facts">' + (x.gtin || !x.nafdac_no ? '<dt>Product number</dt><dd>' + esc(x.gtin || 'not known') + '</dd>' : '') + (x.nafdac_no ? '<dt>NAFDAC no.</dt><dd>' + esc(x.nafdac_no) + '</dd>' : '') + '<dt>Batch</dt><dd>' + esc(x.lot || 'not known') + '</dd><dt>Expiry on pack</dt><dd>' + esc(exp) + '</dd><dt>First reported</dt><dd>' + esc(fmtDate(new Date(x.first_seen))) + '</dd><dt>Latest</dt><dd>' + esc(ago(Date.parse(x.last_seen))) + '</dd></dl>' +
    '<h3 class="mini">Where it was found</h3><div class="chips">' + (places.length ? places.map(p => '<span class="chip-i">' + esc(p) + '</span>').join('') : '<span class="sub">Town not given</span>') + '</div>' +
    '<h3 class="mini">Why it is flagged</h3><ul class="why">' + why.join('') + '</ul>' +
    (issues.length ? '<p class="sub" style="margin:10px 0 8px">What people noticed:</p><div class="chips">' + issues.map(o => '<span class="chip-i' + (o.issue === 'ill' ? ' bad' : '') + '">' + esc(ISSUE_LABEL[o.issue]) + (o.n > 1 ? ' (' + o.n + ')' : '') + '</span>').join('') + '</div>' : '') +
    '<h3 class="mini">If you have this product</h3><ol class="todo"><li>Compare the product number and batch with your pack.</li><li>If they match, don\'t use it. Show it to a pharmacist.</li><li>If anyone feels unwell after taking it, see a doctor now.</li><li>Report it to NAFDAC.</li></ol>' +
    (+x.made_ill ? illBlock() : '') +
    nafdacBlock({ gtin: x.gtin, nafdac: x.nafdac_no, lot: x.lot, exp: x.exp, product: x.product, maker: x.maker, places, issues: issues.map(o => o.issue) }) +
    '<div class="row" style="margin-top:14px"><button class="btn soft" id="aShare" type="button">Share warning</button><button class="btn soft" id="aScan" type="button">Check my pack</button></div>' +
    '<p class="note">Based on reports from GetCheckAm users. Shop names are kept private so honest sellers are not wrongly accused.</p>', () => {
    $('aScan').addEventListener('click', openScanner);
    $('aShare').addEventListener('click', async () => {
      const txt = 'GetCheckAm warning: ' + (x.product || 'a product') + (x.lot ? ', batch ' + x.lot : '') + ', ' + (x.gtin ? 'product number ' + x.gtin : 'NAFDAC no. ' + (x.nafdac_no || '?')) + ', was reported as suspicious' + (places.length ? ' in ' + places.join('; ') : '') + '. Not yet confirmed by NAFDAC. Check your pack free: ' + location.origin + location.pathname;
      try { if (navigator.share) { await navigator.share({ title: 'GetCheckAm warning', text: txt }); return; } } catch (e) { return; }
      const a = document.createElement('a'); a.href = 'https://wa.me/?text=' + encodeURIComponent(txt); a.target = '_blank'; a.rel = 'noopener'; a.click();
    });
  });
}
async function checkBadge() {
  if (!Api.on) return;
  try { const r = await Api.rpc('search_alerts', { p_query: '', p_state: '', p_days: 30, p_limit: 5, p_offset: 0 }); const seen = store.get('alertsSeen', 0); if (r && (r.items || []).some(x => Date.parse(x.last_seen) > seen)) $('alertBadge').style.display = 'block'; } catch (e) {}
}

/* ---------- updates / sign-up ---------- */
function normalizePhone(v) {
  const s = String(v || '').replace(/[\s\-().]/g, '');
  if (/^0\d{10}$/.test(s)) return '+234' + s.slice(1);
  if (/^234\d{10}$/.test(s)) return '+' + s;
  if (/^\+\d{10,15}$/.test(s)) return s;
  return null;
}
function renderMe() {
  const p = store.get('profile', null), body = $('meBody');
  if (p) {
    const to = [p.phone ? 'WhatsApp ' + p.phone : '', p.email || '', p.contact || ''].filter(Boolean).join(' and ');
    body.innerHTML = '<div class="card done">' + DONE_SVG + '<h3>You\'re signed up' + (p.name ? ', ' + esc(p.name) : '') + '</h3><p class="sub">We\'ll send alerts for ' + esc(p.state || 'Nigeria') + ' to ' + esc(to) + '.</p>' + (p.pending ? '<p class="note">Saved on this phone. It will be sent when GetCheckAm is online.</p>' : '') + '<button class="btn soft" id="unsub" type="button" style="margin-top:8px">Stop updates</button></div>';
    $('unsub').addEventListener('click', async () => {
      if (p.token) { try { await Api.rpc('unsubscribe', { p_token: p.token }); } catch (e) { toast('Could not reach the server. Try again online.'); return; } }
      store.set('profile', null); renderMe(); toast('Updates stopped');
    });
    return;
  }
  const pl = place();
  body.innerHTML = '<p class="sub" style="margin:-10px 0 4px">GetCheckAm is free to use without an account. Sign up only if you want alerts when fake products are found in your state.</p>' +
    '<form class="card" id="subForm" novalidate>' +
      '<label class="f" for="uName">Your name (optional)</label><input class="input" id="uName" autocomplete="given-name">' +
      '<label class="f" for="uPhone">WhatsApp number</label><input class="input" id="uPhone" type="tel" inputmode="tel" autocomplete="tel" placeholder="e.g. 0803 123 4567">' +
      '<label class="f" for="uEmail">Email</label><input class="input" id="uEmail" type="email" inputmode="email" autocomplete="email" placeholder="e.g. ada@example.com">' +
      '<p class="note" style="margin-top:6px">Fill in at least one. We\'ll send alerts to each one you give.</p>' +
      '<label class="f" for="uState">Your state</label><select class="input" id="uState">' + stateOptions(pl.state) + '</select>' +
      '<label class="check"><input type="checkbox" id="uOk"><span>Send me alerts about fake products. I can stop them any time.</span></label>' +
      '<p class="sub" id="uErr" style="color:var(--hib-ink);min-height:24px;margin-top:10px" role="alert"></p>' +
      '<button class="btn" id="uGo" type="submit">Sign up for alerts</button>' +
    '</form>';
  $('subForm').addEventListener('submit', async ev => {
    ev.preventDefault();
    const name = $('uName').value.trim().slice(0, 60), rawPhone = $('uPhone').value.trim(), email = $('uEmail').value.trim().toLowerCase(), state = $('uState').value;
    const phone = rawPhone ? normalizePhone(rawPhone) : '';
    if (!rawPhone && !email) { $('uErr').textContent = 'Enter a WhatsApp number or an email.'; return; }
    if (rawPhone && !phone) { $('uErr').textContent = 'Check the WhatsApp number. It should have 11 digits, like 0803 123 4567.'; $('uPhone').focus(); return; }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { $('uErr').textContent = 'Check the email address.'; $('uEmail').focus(); return; }
    if (!state) { $('uErr').textContent = 'Choose your state so we send the right alerts.'; return; }
    if (!$('uOk').checked) { $('uErr').textContent = 'Tick the box to agree to receive alerts.'; return; }
    const btn = $('uGo'); btn.disabled = true; btn.textContent = 'Signing up…';
    const profile = { name, phone: phone || '', email, state };
    try { profile.token = await Api.rpc('subscribe_v2', { p_name: name, p_email: email, p_phone: phone || '', p_state: state, p_device: device }); }
    catch (e) { profile.pending = true; }
    store.set('profile', profile); renderMe(); toast('Signed up for alerts');
  });
}
async function flushSignup() {
  const p = store.get('profile', null); if (!p || !p.pending || !Api.on) return;
  try {
    p.token = (p.phone || p.email)
      ? await Api.rpc('subscribe_v2', { p_name: p.name, p_email: p.email || '', p_phone: p.phone || '', p_state: p.state, p_device: device })
      : await Api.rpc('subscribe', { p_name: p.name, p_contact: p.contact, p_state: p.state, p_device: device });
    delete p.pending; store.set('profile', p);
  } catch (e) {}
}


/* ---------- install ---------- */
let installEvt = null;
addEventListener('beforeinstallprompt', ev => { ev.preventDefault(); installEvt = ev; $('installCard').hidden = false; });
$('installBtn').addEventListener('click', async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice.catch(() => {}); installEvt = null; $('installCard').hidden = true; });

/* ---------- guided tour ---------- */
const sleep = ms => new Promise(r => setTimeout(r, reduceMotion ? Math.min(ms, 60) : ms));
const TOUR = [
  { tab: 'home', el: ['#scanBtn'], title: 'Scan a pack', text: 'Tap here, then point your camera at the barcode on the pack, or the small square code if it has one.', tap: true },
  { tab: 'home', el: ['#photoBtn', '#typeBtn'], title: 'No camera?', text: 'Use a photo of the code, or type the numbers printed on the pack: the NAFDAC number, batch and expiry, and the barcode digits if you like.' },
  { tab: 'home', el: ['#placeChip'], title: 'Set your town once', text: 'It helps GetCheckAm notice when the same code turns up in different towns.', tap: true },
  { example: true, el: ['#s-result .carton'], title: 'Your result', text: 'The stamp gives the verdict: No red flags, Check well, or Don\'t use. This example has a changed expiry date.' },
  { el: ['#s-result .checks li:nth-child(1)', '#s-result .checks li:nth-child(2)'], title: 'Why', text: 'Each line explains what was checked. Problems are listed first.' },
  { el: ['#reportBtn'], title: 'Report a bad pack', text: 'Warn other users, then call or email NAFDAC with one tap.', tap: true },
  { tab: 'alerts', el: ['#aForm', '#s-alerts .filters'], title: 'See what others found', text: 'Search by product, batch or number. Look near you, or anywhere in Nigeria.' },
  { tab: 'me', el: ['nav.tabs [data-tab="me"]'], title: 'Alerts by WhatsApp or email', text: 'Sign up here if you want to hear about fakes in your state. You never need an account to scan.', tap: true },
  { tab: 'home', el: ['#scanBtn'], title: 'You\'re ready', text: 'Scan your first pack now. You can watch this guide again from the home screen.', last: true }
];
let tourStep = -1, tourBusy = false;
function unionRect(sels) {
  const rs = sels.map(s => document.querySelector(s)).filter(Boolean).map(e => e.getBoundingClientRect()).filter(r => r.width || r.height);
  if (!rs.length) return null;
  const l = Math.min(...rs.map(r => r.left)), t = Math.min(...rs.map(r => r.top)), rr = Math.max(...rs.map(r => r.right)), b = Math.max(...rs.map(r => r.bottom));
  return { left: l, top: t, width: rr - l, height: b - t, right: rr, bottom: b };
}
function placeTour() {
  const st = TOUR[tourStep]; if (!st) return;
  const r = unionRect(st.el), hole = $('tourHole'), card = $('tourCard'), hand = $('tourHand');
  const vw = innerWidth, vh = innerHeight, pad = 8;
  if (!r) { hole.style.cssText = 'left:50%;top:40%;width:0;height:0'; hand.style.opacity = 0; }
  else {
    hole.style.left = (r.left - pad) + 'px'; hole.style.top = (r.top - pad) + 'px';
    hole.style.width = (r.width + pad * 2) + 'px'; hole.style.height = (r.height + pad * 2) + 'px';
    hole.style.borderRadius = Math.min(28, (r.height + pad * 2) / 2) + 'px';
    hand.style.left = (r.left + r.width / 2 - 6) + 'px'; hand.style.top = (r.top + r.height / 2 + 4) + 'px';
    hand.style.opacity = st.tap ? 1 : 0;
  }
  const cw = Math.min(360, vw - 32); card.style.width = cw + 'px';
  const ch = card.offsetHeight, cx = Math.max(16, Math.min(vw - cw - 16, (r ? r.left + r.width / 2 : vw / 2) - cw / 2));
  let cy;
  if (!r) cy = vh / 2 - ch / 2;
  else if (r.bottom + pad + 18 + ch < vh - 12) cy = r.bottom + pad + 18;
  else if (r.top - pad - 18 - ch > 12) cy = r.top - pad - 18 - ch;
  else cy = Math.max(12, vh - ch - 12);
  card.style.left = cx + 'px'; card.style.top = cy + 'px';
}
async function showTourStep(i) {
  if (tourBusy) return; tourBusy = true;
  const prev = tourStep; tourStep = i; const st = TOUR[i];
  $('tour').classList.add('moving'); $('tourHand').classList.remove('tap');
  if (st.example && !(prev > i && currentScreen === 'result')) {
    const s = SAMPLES.find(x => x.name === 'Changed expiry');
    await runCheck(parseGS1(s.raw), { sample: true, tour: true, name: 'Example pack', printed: s.printed, copy: s.copy });
    await sleep(1700);
  } else if (st.tab && currentScreen !== st.tab) { go(st.tab); await sleep(380); }
  else if (!st.tab && !st.example && currentScreen !== 'result') { go('result'); await sleep(380); }
  const target = document.querySelector(st.el[0]);
  if (target && !target.closest('nav')) { target.scrollIntoView({ block: 'center', behavior: 'instant' }); await sleep(60); }
  $('tourTitle').textContent = st.title; $('tourText').textContent = st.text;
  $('tourCount').textContent = (i + 1) + ' of ' + TOUR.length;
  $('tourBack').hidden = i === 0;
  $('tourNext').textContent = st.last ? 'Scan a pack now' : 'Next';
  $('tourSkip').textContent = st.last ? 'Done' : 'Skip guide';
  $('tourBar').style.width = ((i + 1) / TOUR.length * 100) + '%';
  placeTour();
  $('tour').classList.remove('moving');
  if (st.tap) setTimeout(() => $('tourHand').classList.add('tap'), reduceMotion ? 0 : 500);
  $('tourNext').focus({ preventScroll: true });
  tourBusy = false;
}
function startTour() {
  closeSheet(); store.set('tourDone', true);
  $('tour').classList.add('on'); $('tour').setAttribute('aria-hidden', 'false');
  showTourStep(0);
}
function endTour(scanNow) {
  $('tour').classList.remove('on'); $('tour').setAttribute('aria-hidden', 'true'); tourStep = -1;
  go('home');
  if (scanNow) openScanner(); else toast('Watch the guide again any time from the home screen');
}
$('tourNext').addEventListener('click', () => { if (tourBusy) return; if (TOUR[tourStep].last) endTour(true); else showTourStep(tourStep + 1); });
$('tourBack').addEventListener('click', () => { if (!tourBusy && tourStep > 0) showTourStep(tourStep - 1); });
$('tourSkip').addEventListener('click', () => endTour(false));
addEventListener('resize', () => { if (tourStep >= 0) placeTour(); });
addEventListener('keydown', ev => {
  if (tourStep < 0) return;
  if (ev.key === 'Escape') endTour(false);
  if (ev.key === 'ArrowRight') $('tourNext').click();
  if (ev.key === 'ArrowLeft') $('tourBack').click();
});
document.querySelectorAll('[data-guide]').forEach(b => b.addEventListener('click', startTour));

/* ---------- onboarding ---------- */
function setupOnboarding() {
  if (store.get('onboarded', false)) return;
  const ob = $('onboard'), sl = $('slides'), dots = [...$('dots').children]; ob.classList.add('on');
  const idx = () => Math.round(sl.scrollLeft / sl.clientWidth);
  const last = () => idx() >= dots.length - 1;
  const sync = () => { const i = idx(); dots.forEach((d, k) => d.classList.toggle('on', k === i)); $('obNext').textContent = last() ? 'Show me how it works' : 'Next'; $('obSkip').textContent = last() ? 'Skip the guide' : 'Skip'; ob.classList.toggle('final', last()); };
  sl.addEventListener('scroll', () => requestAnimationFrame(sync), { passive: true });
  const finish = guide => { store.set('onboarded', true); ob.classList.remove('on'); if (guide) setTimeout(startTour, 250); else { $('scanBtn').focus(); toast('Watch the 30-second guide any time from the home screen'); } };
  $('obNext').addEventListener('click', () => { const i = idx(); if (i >= dots.length - 1) finish(true); else sl.scrollTo({ left: (i + 1) * sl.clientWidth, behavior: reduceMotion ? 'auto' : 'smooth' }); });
  $('obSkip').addEventListener('click', () => finish(false));
  addEventListener('keydown', ev => { if (!ob.classList.contains('on')) return; if (ev.key === 'ArrowRight') $('obNext').click(); if (ev.key === 'ArrowLeft') sl.scrollTo({ left: Math.max(0, idx() - 1) * sl.clientWidth }); });
}

/* ---------- start ---------- */
$('nafdacStatic').innerHTML = nafdacBlock({});
renderPlace();
// Coming back from the business pages (partner.html links to ./#biz): open the Business tab directly.
if (location.hash === '#biz') { history.replaceState(null, '', location.pathname); go('biz'); } else setupOnboarding();
if (navigator.onLine) { flushReports(); flushSignup(); checkBadge(); }
addEventListener('online', () => { flushReports(); flushSignup(); });
if ('serviceWorker' in navigator && location.protocol === 'https:') { navigator.serviceWorker.register('sw.js').catch(() => {}); }
window.__checkam = { parseGS1, checkDigitOk, parseYMD, evaluate };
})();
