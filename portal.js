// Copyright (c) 2026 Dr. Alexander Chukwuemeka Isiani. All rights reserved. GetCheckAm is proprietary; see LICENSE.
/* Shared helpers for the GetCheckAm partner, admin and agency pages. */
(() => {
'use strict';
const CFG = window.CHECKAM_CONFIG || {};
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = v => { if (!v) return '—'; const m = typeof v === 'string' && v.match(/^(\d{4})-(\d{2})-(\d{2})$/); const d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(v); return isNaN(d) ? '—' : d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear(); };
const STATES = ['Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno', 'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'FCT Abuja', 'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi', 'Kwara', 'Lagos', 'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto', 'Taraba', 'Yobe', 'Zamfara'];

// The eight checks, in the order they are shown, with who confirms each and how.
const CHECKS = [
  { kind: 'nafdac', title: 'NAFDAC registration', who: 'Checked against NAFDAC\'s Greenbook and product register', how: 'Every product listed must be registered with NAFDAC under your company name, with an active status.' },
  { kind: 'pcn', title: 'PCN premises licence', medicinesOnly: true, who: 'Medicine makers only. Checked against PCN\'s Verify Premises record', how: 'Your premises must be registered with the Pharmacy Council of Nigeria and the licence current.' },
  { kind: 'cac', title: 'CAC company record', who: 'Checked against the CAC public search', how: 'Your company must be active, with the same name and address as your application.' },
  { kind: 'gs1', title: 'GS1 product numbers', who: 'Checked with Verified by GS1', how: 'The GS1 company prefix must be licensed to your company, so nobody else can register your products.' },
  { kind: 'email', title: 'Official email', who: 'Code sent automatically to your official email', how: 'Enter the code we email to your company address. It proves you control the company\'s email.' },
  { kind: 'courier', title: 'Factory address', who: 'Code sent by courier', how: 'We send a code by courier to the factory address on your public records. Enter it here when it arrives.' }
];
const CHECK = Object.fromEntries(CHECKS.map(c => [c.kind, c]));
const SECTORS = [['medicines', 'Medicines and health products'], ['food', 'Food and drinks'], ['cosmetics', 'Cosmetics and personal care'], ['water', 'Packaged water'], ['other', 'Other NAFDAC-regulated products']];
// PCN's premises licence applies only to medicine makers.
const checksFor = sector => CHECKS.filter(c => !c.medicinesOnly || (sector || 'medicines') === 'medicines');
const DOCS = [
  { kind: 'cac', title: 'CAC certificate of incorporation' },
  { kind: 'nafdac', title: 'NAFDAC certificate(s) of registration', many: true },
  { kind: 'pcn', title: 'PCN premises licence (current year)' },
  { kind: 'gs1', title: 'GS1 Nigeria membership certificate' },
  { kind: 'other', title: 'Other supporting documents (optional)', many: true }
];
const STATUS = {
  draft: ['Draft', 't-info'], pending: ['Being verified', 't-warn'], approved: ['Verified', 't-ok'],
  suspended: ['Suspended', 't-bad'], rejected: ['Needs changes', 't-bad']
};
const statusTag = s => { const v = STATUS[s] || [s, 't-info']; return '<span class="tag ' + v[1] + '">' + esc(v[0]) + '</span>'; };
const icon = st => st === 'passed' ? '✓' : st === 'failed' ? '✕' : '…';

let toastT;
function toast(msg) { const t = $('toast'); if (!t) return; const host = [...document.querySelectorAll('dialog[open]')].pop() || document.body; if (t.parentNode !== host) host.appendChild(t); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 3200); }

const sb = (window.supabase && CFG.SUPABASE_URL) ? window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } }) : null;

// Plain call for public functions (works without signing in).
async function publicRpc(name, body) {
  const r = await fetch(CFG.SUPABASE_URL.replace(/\/$/, '') + '/rest/v1/rpc/' + name, {
    method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CFG.SUPABASE_ANON_KEY }, body: JSON.stringify(body || {})
  });
  const txt = await r.text(); const data = txt ? JSON.parse(txt) : null;
  if (!r.ok) throw new Error((data && (data.message || data.msg)) || ('Error ' + r.status));
  return data;
}
const errText = e => String((e && (e.message || e.error_description || e.msg)) || e || 'Something went wrong').replace(/^.*?ERROR:\s*/, '');

function renderChecks(checks, opts = {}) {
  const by = Object.fromEntries((checks || []).map(c => [c.kind, c]));
  return '<div class="checks">' + checksFor(opts.sector).map(c => {
    const x = by[c.kind] || { status: 'pending' };
    const st = x.status || 'pending';
    return '<div class="check"><span class="ic ' + st + '" aria-hidden="true">' + icon(st) + '</span><div><h3>' + esc(c.title) + '</h3><p class="who">' + esc(c.who) + '</p>' +
      (opts.how && st !== 'passed' ? '<p class="note" style="margin-top:4px">' + esc(c.how) + '</p>' : '') +
      (x.note ? '<p style="margin-top:6px;font-size:15px">' + (st === 'failed' ? '<b>Reason: </b>' : '') + esc(x.note) + '</p>' : '') +
      (opts.extra ? opts.extra(c.kind, x) : '') +
      '</div><span class="tag ' + (st === 'passed' ? 't-ok' : st === 'failed' ? 't-bad' : 't-info') + '">' + (st === 'passed' ? 'Passed' : st === 'failed' ? 'Needs attention' : 'Waiting') + '</span></div>';
  }).join('') + '</div>';
}
function progress(checks, sector) {
  const req = checksFor(sector), kinds = req.map(c => c.kind);
  const n = (checks || []).filter(c => c.status === 'passed' && kinds.includes(c.kind)).length, t = req.length;
  return '<div class="row" style="justify-content:space-between;margin-bottom:6px"><b>' + n + ' of ' + t + ' checks passed</b><span class="note">' + (n === t ? 'Complete' : 'Approval is automatic when all ' + t + ' pass') + '</span></div><div class="progress"><i style="width:' + (n / t * 100) + '%"></i></div>';
}

function parseGS1(text) {
  let t = String(text).trim(); const out = {};
  if (/^\(\d{2,4}\)/.test(t)) { const re = /\((\d{2,4})\)([^(]*)/g; let m; while ((m = re.exec(t))) out[m[1]] = m[2].trim(); return out; }
  t = t.replace(/^\]d2|^\]C1/, '').replace(/^\u001d/, '');
  const fixed = { '01': 14, '11': 6, '17': 6 }; let i = 0, guard = 0;
  while (i < t.length && guard++ < 12) {
    const two = t.slice(i, i + 2);
    if (fixed[two]) { out[two] = t.slice(i + 2, i + 2 + fixed[two]); i += 2 + fixed[two]; continue; }
    if (two === '10' || two === '21') { let j = t.indexOf('\u001d', i + 2); if (j < 0) j = t.length; out[two] = t.slice(i + 2, j); i = j + 1; continue; }
    break;
  }
  return out;
}

/* ---------- pop-ups: close button, Escape, tap outside and the phone's Back button all close them ---------- */
const X_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';
const modalStack = [];
function modal(title, opts = {}) {
  const d = document.createElement('dialog');
  d.className = 'modal pop' + (opts.wide ? ' wide' : '');
  d.innerHTML = '<button class="modal-x" type="button" aria-label="Close">' + X_SVG + '</button><header class="m-head"><h2 class="m-title"></h2><p class="sub m-sub"></p></header><div class="m-body"></div>';
  document.body.appendChild(d);
  const api = {
    el: d, body: d.querySelector('.m-body'),
    title(t, sub) { d.querySelector('.m-title').textContent = t; const s = d.querySelector('.m-sub'); s.textContent = sub || ''; s.hidden = !sub; return api; },
    close(then) { if (!d.isConnected || d._closing) return; d._closing = true; d._then = then; history.back(); },
    onClose: opts.onClose || null
  };
  d._api = api;
  api.title(title, opts.sub);
  d.querySelector('.modal-x').addEventListener('click', () => api.close());
  d.addEventListener('cancel', e => { e.preventDefault(); api.close(); });
  d.addEventListener('mousedown', e => { if (e.target !== d) return; const r = d.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) api.close(); });
  modalStack.push(d); history.pushState({ ckModal: modalStack.length }, '');
  d.showModal(); d.scrollTop = 0;
  return api;
}
addEventListener('popstate', () => {
  const d = modalStack.pop(); if (!d) return;
  d.close(); d.remove();
  const api = d._api; if (api.onClose) api.onClose();
  if (d._then) setTimeout(d._then, 30);
});

window.CK = { SECTORS, checksFor, modal, X_SVG, CFG, $, esc, fmtDate, STATES, CHECKS, CHECK, DOCS, STATUS, statusTag, toast, sb, publicRpc, errText, renderChecks, progress, parseGS1 };
})();

// Show a friendly message when an email link has expired or was already used.
(function () {
  const h = new URLSearchParams(location.hash.slice(1));
  if (!h.get('error')) return;
  const msg = h.get('error_code') === 'otp_expired' ? 'That email link has expired or was already used. Sign in, or create the account again to get a new link.' : (h.get('error_description') || 'That link did not work.');
  history.replaceState(null, '', location.pathname + location.search);
  window.addEventListener('load', () => setTimeout(() => (window.CK && CK.toast ? CK.toast(msg) : alert(msg)), 400));
})();
