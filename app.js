/* Public intake: page 1 = all information on one page, page 2 = document uploads. */
(function () {
  'use strict';
  const SECTIONS = window.INTAKE_SCHEMA.sections;
  const DOCS = window.INTAKE_SCHEMA.docs;
  const COUNTRIES = window.INTAKE_SCHEMA.countries || [];
  const COUNTRY_BY_CODE = Object.fromEntries(COUNTRIES.map((c) => [c.v, c]));
  const COUNTRY_ALIASES = { US: ['أمريكا', 'امريكا', 'USA', 'America'], GB: ['بريطانيا', 'انكلترا', 'إنجلترا', 'UK', 'Britain', 'England'], AE: ['الامارات', 'UAE', 'Emirates'], NL: ['Holland'], CZ: ['Czech Republic'], KR: ['Korea'], SY: ['Syria'], IR: ['Persia'], TR: ['Turkey'] };
  const normName = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f\u064B-\u0652\u0670\u0640]/g, '').toLowerCase()
    .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim();
  const COUNTRY_KEYS = COUNTRIES.map((c) => {
    const names = [c.ar, c.en].concat(COUNTRY_ALIASES[c.v] || []).map(normName);
    const keys = new Set(names);
    names.forEach((n) => { if (n.startsWith('ال')) keys.add(n.slice(2)); n.split(' ').forEach((w) => { if (w.length > 2) keys.add(w.startsWith('ال') ? w.slice(2) : w); }); });
    return { c, names, keys: [...keys] };
  });
  function findCountries(q) {
    const n = normName(q); if (!n) return [];
    const nn = n.startsWith('ال') && n.length > 2 ? n.slice(2) : n;
    const hits = COUNTRY_KEYS.filter((k) => k.keys.some((key) => key.startsWith(n) || key.startsWith(nn)));
    const lang = state.lang;
    const first = (k) => (normName(k.c[lang]).startsWith(n) || normName(k.c[lang]).replace(/^ال/, '').startsWith(nn) ? 0 : 1);
    return hits.sort((a, b) => first(a) - first(b) || a.c[lang].localeCompare(b.c[lang], lang)).slice(0, 8).map((k) => k.c);
  }
  const exactCountry = (q) => { const n = normName(q); if (!n) return null; const k = COUNTRY_KEYS.find((x) => x.names.includes(n)); return k ? k.c : null; };
  const countryName = (v) => (COUNTRY_BY_CODE[v] ? COUNTRY_BY_CODE[v][state.lang] || COUNTRY_BY_CODE[v].ar : String(v || ''));
  const OFFICE = window.INTAKE_OFFICE;
  const UI = window.INTAKE_UI;
  const DEMO = !!window.INTAKE_DEMO;
  const STATIC = !!window.INTAKE_STATIC; // no server: answers are sent by WhatsApp or email
  // accounts (Supabase): on when the page carries a config
  const SBCFG = window.INTAKE_SUPABASE || null;
  const ACCT = !!(STATIC && SBCFG && SBCFG.url && SBCFG.anonKey && window.supabase && window.supabase.createClient);
  const sb = ACCT ? window.supabase.createClient(SBCFG.url, SBCFG.anonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }) : null;
  const BUCKET = 'client-files';
  const MAX_ATTACH = 50 * 1024 * 1024;
  let me = null; // { user, profile, admin }
  let myFiles = [];
  let authMode = 'signin';
  let authEmail = '';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const SEND_KEY = 'iq-intake-send';
  const URL_MAX = 7000;
  const MAX_FILE = 15 * 1024 * 1024;
  const BATCH_BYTES = 40 * 1024 * 1024;
  const BATCH_FILES = 20;
  const ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,.heic,.heif,application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif';
  const OK_EXT = /\.(pdf|jpe?g|png|webp|heic|heif)$/i;
  const DRAFT_KEY = 'iq-intake-draft-v2';
  const LINK_RE = /^#u-(IQ-\d{8}-[A-Z2-9]{6,8})-([a-f0-9]{48})$/;

  const state = {
    lang: 'ar', view: 'info', v: {}, r: {}, errors: {},
    ref: null, token: null, pending: {}, uploaded: [], busy: false,
  };
  let conds = [];
  let observer = null;

  // ---------- helpers ----------
  const $ = (id) => document.getElementById(id);
  const tx = (o) => (o ? (o[state.lang] != null ? o[state.lang] : o.ar) : '');
  function t(k, vars) {
    let s = tx(UI[k]) || k;
    if (vars) for (const [a, b] of Object.entries(vars)) s = s.split('{' + a + '}').join(b);
    return s;
  }
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }
  const toLatinDigits = (x) => x.replace(/[\u0660-\u0669]/g, (d) => d.charCodeAt(0) - 0x0660).replace(/[\u06F0-\u06F9]/g, (d) => d.charCodeAt(0) - 0x06F0).replace(/[\u066B\u066C]/g, (d) => (d === '\u066B' ? '.' : ','));
  const safeId = (key) => 'f-' + key.replace(/[^a-zA-Z0-9_-]/g, '-');
  const isEmpty = (v) => v == null || v === '' || v === false || (Array.isArray(v) && v.length === 0);
  function test(scope, c) {
    const val = scope[c.f];
    if (c.in) return c.in.includes(val);
    if (c.not) return !c.not.includes(val);
    if (c.any) return Array.isArray(val) ? val.some((x) => x !== 'none') : !!val;
    return true;
  }
  const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad2 = (n) => String(n).padStart(2, '0');
  const DATE_VAL = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/;
  function parseDateVal(v) {
    const m = DATE_VAL.exec(String(v || ''));
    return m ? { y: m[1], m: m[2] ? String(+m[2]) : '', d: m[3] ? String(+m[3]) : '' } : null;
  }
  function yearRange(f) {
    const now = new Date().getFullYear();
    if (f.yrs === 'future') return [now + 20, 1960];
    if (f.yrs === 'near') return [now + 6, 1940];
    return [now, 1900];
  }
  const daysIn = (y, m) => (m ? new Date(+(y || 2000), +m, 0).getDate() : 31);
  const fmtSize = (n) => (n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1048576).toFixed(1) + ' MB');
  const optLabel = (opts, v) => { const o = (opts || []).find((x) => x.v === v); return o ? o[state.lang] || o.ar : ''; };
  const reduceMotion = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const store = {
    get(k, s) { try { return JSON.parse((s || localStorage).getItem(k) || 'null'); } catch (e) { return null; } },
    set(k, v, s) { try { (s || localStorage).setItem(k, JSON.stringify(v)); } catch (e) { /* unavailable */ } },
    del(k, s) { try { (s || localStorage).removeItem(k); } catch (e) { /* unavailable */ } },
  };
  function icon(svg) { const s = h('span', { class: 'ico', 'aria-hidden': 'true' }); s.innerHTML = svg; return s; }
  const SAVE_SVG = '<svg viewBox="0 0 24 24" width="20" height="20"><path d="M5 4h11l3 3v13H5z M8 4v5h7V4 M8 20v-6h8v6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>';
  function backupBox() {
    const msg = h('p', { class: 'form-msg', role: 'status', hidden: true });
    const fileIn = h('input', { type: 'file', accept: '.json,application/json,text/plain', hidden: true });
    fileIn.addEventListener('change', () => { openBackup(fileIn.files && fileIn.files[0], msg); fileIn.value = ''; });
    return h('details', { class: 'backup' },
      h('summary', null, t('otherPhone')),
      h('p', { class: 'intro' }, t('otherPhoneSteps')),
      h('div', { class: 'backup-actions' },
        h('button', { type: 'button', class: 'btn ghost small', onclick: () => saveBackup(msg) }, t('backupSave')),
        h('button', { type: 'button', class: 'btn ghost small', onclick: () => fileIn.click() }, t('backupOpen')), fileIn),
      msg);
  }
  const UPLOAD_SVG = '<svg viewBox="0 0 24 24" width="22" height="22"><path d="M12 16V4m0 0-4 4m4-4 4 4M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  // ---------- draft ----------
  function draftKey() { return me ? DRAFT_KEY + ':' + me.user.id : DRAFT_KEY; }
  let saveTimer = null;
  function saveDraftNow(now) {
    clearTimeout(saveTimer); saveTimer = null;
    if (state.view === 'info' || state.view === 'send') {
      store.set(draftKey(), { v: state.v, r: state.r, lang: state.lang, at: Date.now() });
      if (ACCT && me) { if (now) cloudNow(); else cloudSoon(); }
    }
    showSaved();
  }
  let cloudTimer = null; let cloudBusy = false;
  function cloudSoon() { if (!ACCT || !me) return; clearTimeout(cloudTimer); cloudTimer = setTimeout(() => cloudNow(), 1200); }
  async function cloudNow(extra) {
    if (!ACCT || !me) return true;
    clearTimeout(cloudTimer); cloudTimer = null;
    while (cloudBusy) await sleep(80);
    cloudBusy = true;
    const row = Object.assign({ user_id: me.user.id, answers: state.v, repeats: state.r, lang: state.lang, updated_at: new Date().toISOString() }, extra || {});
    let ok = true;
    try { const { error } = await sb.from('intake').upsert(row); if (error) throw error; } catch (e) { ok = false; }
    cloudBusy = false;
    showSaved(ok ? 'cloud' : 'fail');
    return ok;
  }
  function showSaved(kind) {
    const el = document.getElementById('save-status'); if (!el) return;
    if (kind === 'fail') { el.textContent = t('saveFailed'); el.className = 'save-status bad'; return; }
    if (ACCT && kind !== 'cloud') return;
    if (!ACCT && !storageWorks()) { el.textContent = t('noSave'); el.className = 'save-status bad'; return; }
    const d = new Date();
    el.textContent = t(ACCT ? 'savedCloud' : 'savedNow', { t: pad2(d.getHours()) + ':' + pad2(d.getMinutes()) });
    el.className = 'save-status good';
  }
  function saveDraftSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveDraftNow, 150);
  }
  // phones may freeze or close the page as soon as the person switches apps: save at once
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveDraftNow(); });
  window.addEventListener('pagehide', saveDraftNow);
  window.addEventListener('blur', () => { if (saveTimer) saveDraftNow(); });
  document.addEventListener('freeze', saveDraftNow);
  function storageWorks() {
    try { localStorage.setItem('iq-test', '1'); const ok = localStorage.getItem('iq-test') === '1'; localStorage.removeItem('iq-test'); return ok; } catch (e) { return false; }
  }
  const IN_APP = /FBAN|FBAV|FB_IAB|FBIOS|Instagram|Snapchat|TikTok|musical_ly|BytedanceWebview|Line\/|MicroMessenger|Messenger/i.test(navigator.userAgent || '');
  const IS_ANDROID = /Android/i.test(navigator.userAgent || '');
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch (e) { /* not supported */ }
  function loadDraft() {
    const d = store.get(draftKey());
    if (d && (Object.keys(d.v || {}).length || Object.keys(d.r || {}).length)) {
      state.v = d.v || {}; state.r = d.r || {}; state.lang = d.lang === 'en' ? 'en' : 'ar';
      return true;
    }
    return false;
  }

  // ---------- field rendering ----------
  function setVal(scope, id, key, val) {
    scope[id] = val;
    if (state.errors[key]) {
      delete state.errors[key];
      const wrap = document.querySelector('[data-key="' + CSS.escape(key) + '"]');
      if (wrap) {
        wrap.classList.remove('invalid');
        const err = wrap.querySelector('.err'); if (err) { err.textContent = ''; err.hidden = true; }
        wrap.querySelectorAll('[aria-invalid]').forEach((n) => n.removeAttribute('aria-invalid'));
      }
      paintNavErrors();
    }
    updateConds();
    saveDraftSoon();
  }

  function labelParts(f) {
    return [tx(f.label), f.req ? h('span', { class: 'req', 'aria-hidden': 'true' }, ' *') : null, f.opt ? h('span', { class: 'opt' }, ' (' + t('optional') + ')') : null];
  }
  function wrapField(f, key, control, legend) {
    const id = safeId(key);
    const err = state.errors[key];
    const label = legend ? h('legend', { class: 'lbl' }, labelParts(f)) : h('label', { class: 'lbl', for: id }, labelParts(f));
    const help = f.help ? h('p', { class: 'help', id: id + '-help' }, tx(f.help)) : null;
    const errEl = h('p', { class: 'err', id: id + '-err', role: 'alert', hidden: !err }, err || '');
    return h(legend ? 'fieldset' : 'div', { class: 'field span-' + (f.w || 6) + (err ? ' invalid' : ''), 'data-key': key }, label, help, control, errEl);
  }

  function renderField(f, scope, prefix) {
    const key = prefix ? prefix + '.' + f.id : f.id;
    const id = safeId(key);
    const described = [f.help ? id + '-help' : null, id + '-err'].filter(Boolean).join(' ');
    const invalid = state.errors[key] ? 'true' : null;
    let el;
    switch (f.type) {
      case 'heading':
        el = h('div', { class: 'span-6 subhead' }, h('h3', null, tx(f.label)), f.help ? h('p', { class: 'help' }, tx(f.help)) : null);
        break;
      case 'note':
        el = h('p', { class: 'span-6 note' }, tx(f.label));
        break;
      case 'repeat':
        el = buildRepeat(f);
        break;
      case 'checkbox': {
        const input = h('input', { type: 'checkbox', id, 'aria-describedby': id + '-err', 'aria-invalid': invalid });
        input.checked = !!scope[f.id];
        input.addEventListener('change', () => setVal(scope, f.id, key, input.checked));
        el = h('div', { class: 'field span-6 consent' + (state.errors[key] ? ' invalid' : ''), 'data-key': key },
          h('label', { class: 'check', for: id }, input, h('span', null, labelParts(f))),
          h('p', { class: 'err', id: id + '-err', role: 'alert', hidden: !state.errors[key] }, state.errors[key] || ''));
        break;
      }
      case 'radio':
      case 'checks': {
        const multi = f.type === 'checks';
        const group = h('div', { class: 'pills' });
        (f.opts || []).forEach((o, i) => {
          const oid = id + '-' + i;
          const input = h('input', { type: multi ? 'checkbox' : 'radio', id: oid, name: id, value: o.v, 'aria-describedby': described });
          input.checked = multi ? (Array.isArray(scope[f.id]) && scope[f.id].includes(o.v)) : scope[f.id] === o.v;
          input.addEventListener('change', () => {
            if (multi) {
              const cur = new Set(Array.isArray(scope[f.id]) ? scope[f.id] : []);
              input.checked ? cur.add(o.v) : cur.delete(o.v);
              setVal(scope, f.id, key, [...cur]);
            } else setVal(scope, f.id, key, o.v);
            if (prefix) refreshItemTitle(input);
          });
          group.append(h('label', { class: 'pill', for: oid }, input, h('span', null, o[state.lang] || o.ar)));
        });
        el = wrapField(f, key, group, true);
        break;
      }
      case 'select': {
        const sel = h('select', { id, 'aria-describedby': described, 'aria-invalid': invalid }, h('option', { value: '' }, t('choose')),
          (f.opts || []).map((o) => h('option', { value: o.v }, o[state.lang] || o.ar)));
        sel.value = scope[f.id] || '';
        sel.addEventListener('change', () => { setVal(scope, f.id, key, sel.value); if (prefix) refreshItemTitle(sel); });
        el = wrapField(f, key, sel);
        break;
      }
      case 'textarea': {
        const ta = h('textarea', { id, rows: f.rows || 3, 'aria-describedby': described, 'aria-invalid': invalid, dir: f.dir || 'auto' });
        ta.value = scope[f.id] || '';
        ta.addEventListener('input', () => setVal(scope, f.id, key, ta.value));
        el = wrapField(f, key, ta);
        break;
      }
      case 'date':
      case 'month': {
        // dropdowns only: Month / Day / Year (no typing). Partial dates are allowed: year, or year + month.
        const full = f.type === 'date';
        const pk = f.id + '$';
        if (!scope[pk] && scope[f.id] && !parseDateVal(scope[f.id])) scope[f.id] = '';
        const parts = Object.assign({ y: '', m: '', d: '' }, scope[pk] || parseDateVal(scope[f.id]) || {});
        const [hi, lo] = yearRange(f);
        const years = []; for (let y = hi; y >= lo; y--) years.push(String(y));
        if (parts.y && !years.includes(parts.y)) years.unshift(parts.y);
        const mk = (part, ph, opts, extraId) => {
          const sel = h('select', { id: extraId, class: 'dp dp-' + part, dir: 'ltr', 'aria-label': tx(f.label) + ': ' + ph, 'aria-describedby': described, 'aria-invalid': invalid },
            h('option', { value: '' }, ph), opts.map(([v, l]) => h('option', { value: v }, l)));
          sel.value = parts[part];
          return sel;
        };
        const mSel = mk('m', t('month'), MONTHS_EN.map((n, i) => [String(i + 1), (i + 1) + ' · ' + n]), id);
        const dSel = full ? mk('d', t('day'), [], id + '-d') : null;
        const ySel = mk('y', t('year'), years.map((y) => [y, y]), id + '-y');
        const fillDays = () => {
          if (!dSel) return;
          const max = daysIn(parts.y, parts.m);
          dSel.replaceChildren(h('option', { value: '' }, t('day')), ...Array.from({ length: max }, (_, i) => h('option', { value: String(i + 1) }, String(i + 1))));
          if (parts.d && +parts.d > max) parts.d = '';
          dSel.value = parts.d;
        };
        fillDays();
        const compose = () => (parts.y ? parts.y + (parts.m ? '-' + pad2(parts.m) + (full && parts.d ? '-' + pad2(parts.d) : '') : '') : '');
        [[mSel, 'm'], [dSel, 'd'], [ySel, 'y']].forEach(([sel, part]) => sel && sel.addEventListener('change', () => {
          parts[part] = sel.value;
          if (part !== 'd') fillDays();
          if (parts.y || parts.m || parts.d) scope[pk] = Object.assign({}, parts); else delete scope[pk];
          setVal(scope, f.id, key, compose());
          if (prefix) refreshItemTitle(sel);
        }));
        const group = h('div', { class: 'datesel' + (full ? '' : ' two') }, mSel, dSel, ySel);
        el = wrapField(full ? Object.assign({}, f, { w: Math.max(f.w || 6, 3) }) : f, key, group, true);
        break;
      }
      case 'attach': {
        el = wrapField(f, key, attachBox(), true);
        break;
      }
      case 'country': {
        // type-to-search: typing "i" lists countries starting with i (Arabic or English names)
        const listId = id + '-list';
        const input = h('input', { id, type: 'text', role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': listId,
          autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', placeholder: t('countryPh'), 'aria-describedby': described, 'aria-invalid': invalid, dir: 'auto' });
        input.value = countryName(scope[f.id]);
        const list = h('ul', { id: listId, role: 'listbox', class: 'cbox-list', hidden: true });
        let matches = []; let active = -1;
        const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); active = -1; };
        const choose = (c) => { input.value = c[state.lang] || c.ar; setVal(scope, f.id, key, c.v); close(); if (prefix) refreshItemTitle(input); };
        const paint = () => {
          const q = input.value.trim();
          matches = q ? findCountries(q) : [];
          list.replaceChildren(...(matches.length
            ? matches.map((c, i) => h('li', { id: listId + '-' + i, role: 'option', class: 'cbox-opt' + (i === active ? ' active' : ''), 'aria-selected': i === active ? 'true' : 'false',
              onmousedown: (e) => e.preventDefault(), onclick: () => choose(c) }, h('span', null, c[state.lang] || c.ar), state.lang === 'ar' && c.v !== 'SCHENGEN' ? h('span', { class: 'cbox-alt', dir: 'ltr' }, c.en) : null))
            : (q ? [h('li', { class: 'cbox-none', role: 'presentation' }, t('countryNone'))] : [])));
          list.hidden = !q; input.setAttribute('aria-expanded', String(!!q));
          if (active >= 0) input.setAttribute('aria-activedescendant', listId + '-' + active); else input.removeAttribute('aria-activedescendant');
        };
        input.addEventListener('input', () => {
          active = 0; paint(); if (!matches.length) active = -1;
          const exact = exactCountry(input.value);
          setVal(scope, f.id, key, exact ? exact.v : input.value.trim() ? input.value : '');
          if (prefix) refreshItemTitle(input);
        });
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') { close(); return; }
          if (list.hidden || !matches.length) return;
          if (e.key === 'ArrowDown') { e.preventDefault(); active = (active + 1) % matches.length; paint(); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); active = (active - 1 + matches.length) % matches.length; paint(); }
          else if (e.key === 'Enter' && (active >= 0 || matches.length === 1)) { e.preventDefault(); choose(matches[Math.max(active, 0)]); }
        });
        input.addEventListener('blur', () => setTimeout(() => {
          if (list.hidden) return;
          // leaving the box: if what was typed starts only one country name, take that country
          const q = input.value.trim();
          if (q && !COUNTRY_BY_CODE[scope[f.id]]) {
            const n = normName(q); const nn = n.replace(/^ال/, '');
            const starts = COUNTRIES.filter((c) => [c.ar, c.en].some((x) => { const m = normName(x); return m.startsWith(n) || m.replace(/^ال/, '').startsWith(nn); }));
            if (starts.length === 1) { choose(starts[0]); return; }
          }
          close();
        }, 150));
        el = wrapField(f, key, h('div', { class: 'cbox' }, input, list));
        break;
      }
      default: {
        const type = { tel: 'tel', email: 'email' }[f.type] || 'text';
        const attrs = { id, type, 'aria-describedby': described, 'aria-invalid': invalid, dir: f.dir || 'auto', placeholder: f.ph || null };
        if (f.type === 'number') { attrs.inputmode = 'decimal'; attrs.dir = 'ltr'; }
        if (f.type === 'tel') { attrs.inputmode = 'tel'; attrs.autocomplete = key === 'phone' ? 'tel' : null; }
        if (f.type === 'email') attrs.autocomplete = 'email';
        const input = h('input', attrs);
        input.value = scope[f.id] || '';
        input.addEventListener('input', () => {
          if (f.type === 'tel' || f.type === 'number') {
            const norm = toLatinDigits(input.value);
            if (norm !== input.value) { const pos = input.selectionStart; input.value = norm; try { input.setSelectionRange(pos, pos); } catch (e) { /* not supported for this type */ } }
          }
          setVal(scope, f.id, key, input.value);
          if (prefix) refreshItemTitle(input);
        });
        el = wrapField(f, key, input);
      }
    }
    if (f.show && el) conds.push({ el, scope, cond: f.show });
    return el;
  }

  function itemTitle(f, item, i) {
    const parts = (f.titleFrom || []).map((k) => {
      const sub = f.fields.find((x) => x.id === k);
      const val = item[k];
      if (isEmpty(val)) return '';
      if (sub && sub.type === 'country') return countryName(val);
      return sub && sub.opts ? optLabel(sub.opts, val) : String(val);
    }).filter(Boolean);
    return parts.length ? parts.join(' · ') : tx(f.itemLabel) + ' ' + (i + 1);
  }
  function refreshItemTitle(node) {
    const card = node.closest('.item');
    if (card && card._f) card.querySelector('.item-title').textContent = itemTitle(card._f, card._item, card._i);
  }

  function buildRepeat(f) {
    const list = state.r[f.id] || (state.r[f.id] = []);
    const wrap = h('div', { class: 'span-6 repeat', id: 'rep-' + f.id });
    const head = f.label ? h('div', { class: 'subhead' }, h('h3', null, tx(f.label)), f.help ? h('p', { class: 'help' }, tx(f.help)) : null) : null;
    const items = h('div', { class: 'items' });
    const adds = h('div', { class: 'adds' });
    function paint(focusLast) {
      conds = conds.filter((c) => !items.contains(c.el));
      items.replaceChildren();
      if (!list.length) items.append(h('p', { class: 'empty' }, t('noneYet')));
      list.forEach((item, i) => {
        const prefix = f.id + '.' + i;
        const card = h('div', { class: 'item' },
          h('div', { class: 'item-head' },
            h('span', { class: 'item-num' }, String(i + 1)),
            h('span', { class: 'item-title' }, itemTitle(f, item, i)),
            h('button', {
              type: 'button', class: 'btn link danger',
              onclick: () => {
                list.splice(i, 1);
                for (const k of Object.keys(state.errors)) if (k.startsWith(f.id + '.')) delete state.errors[k];
                saveDraftSoon(); paint(); paintNavErrors();
              },
            }, t('remove'))),
          h('div', { class: 'grid' }, f.fields.map((sf) => renderField(sf, item, prefix))));
        card._f = f; card._item = item; card._i = i;
        items.append(card);
      });
      updateConds();
      if (focusLast) {
        const cards = items.querySelectorAll('.item');
        const last = cards[cards.length - 1];
        if (last) {
          last.scrollIntoView({ block: 'nearest', behavior: reduceMotion() ? 'auto' : 'smooth' });
          const ctrls = last.querySelectorAll('input, select, textarea');
          const target = focusLast === 'preset' ? ctrls[1] || ctrls[0] : ctrls[0];
          if (target) target.focus({ preventScroll: true });
        }
      }
    }
    const quick = (f.quick || []).concat(f.add || !f.quick ? [{ preset: {}, label: { ar: '+ ' + (f.add ? f.add.ar : ''), en: '+ ' + (f.add ? f.add.en : '') } }] : []);
    quick.forEach((q) => adds.append(h('button', {
      type: 'button', class: 'btn chip',
      onclick: () => { list.push(Object.assign({}, q.preset)); saveDraftSoon(); paint(Object.keys(q.preset).length ? 'preset' : 'first'); },
    }, tx(q.label))));
    wrap.append(...[head, items, adds].filter(Boolean));
    paint();
    if (f.show) conds.push({ el: wrap, scope: state.v, cond: f.show });
    return wrap;
  }

  function updateConds() { for (const c of conds) c.el.hidden = !test(c.scope, c.cond); }

  // ---------- validation & collection ----------
  function walkFields(fields, scope, prefix, fn) {
    for (const f of fields) {
      if (f.show && !test(scope, f.show)) continue;
      const key = prefix ? prefix + '.' + f.id : f.id;
      if (f.type === 'repeat') { (state.r[f.id] || []).forEach((item, j) => walkFields(f.fields, item, f.id + '.' + j, fn)); continue; }
      if (['heading', 'note', 'file'].includes(f.type)) continue;
      fn(f, scope, key);
    }
  }
  function validateAll() {
    const errs = {};
    for (const s of SECTIONS) walkFields(s.fields, state.v, '', (f, scope, key) => {
      const val = scope[f.id];
      if (f.type === 'date' || f.type === 'month') {
        const p = scope[f.id + '$'] || parseDateVal(val) || {};
        if (!p.y && !p.m && !p.d) { if (f.req) errs[key] = t('required'); return; }
        if (!p.y) errs[key] = t('chooseYear');
        else if (p.d && !p.m) errs[key] = t('chooseMonth');
        else if (f.req && f.type === 'date' && !(p.m && p.d)) errs[key] = t('fullDate');
        return;
      }
      if (f.req && isEmpty(val)) { errs[key] = t(f.type === 'checkbox' ? 'mustAgree' : 'required'); return; }
      if (isEmpty(val)) return;
      if (f.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(val).trim())) errs[key] = t('invalidEmail');
      if (f.type === 'tel' && !/^\+?[\d\s\-()]{7,20}$/.test(String(val).trim())) errs[key] = t('invalidPhone');
    });
    return errs;
  }
  const sectionOfKey = (key) => { const top = key.split('.')[0]; return SECTIONS.findIndex((s) => s.fields.some((f) => f.id === top)); };
  function collect() {
    const out = {};
    const pick = (fields, scope, target) => {
      for (const f of fields) {
        if (f.show && !test(scope, f.show)) continue;
        if (['heading', 'note', 'file'].includes(f.type)) continue;
        if (f.type === 'repeat') {
          const items = (state.r[f.id] || []).map((item) => { const o = {}; pick(f.fields, item, o); return o; }).filter((o) => Object.keys(o).length);
          if (items.length) target[f.id] = items;
          continue;
        }
        const val = scope[f.id];
        if (!isEmpty(val)) target[f.id] = typeof val === 'string' ? val.trim() : val;
      }
    };
    for (const s of SECTIONS) pick(s.fields, state.v, out);
    return out;
  }

  // ---------- chrome ----------
  function renderChrome() {
    document.documentElement.lang = state.lang;
    document.documentElement.dir = state.lang === 'ar' ? 'rtl' : 'ltr';
    document.title = tx(OFFICE.title) + ' · ' + tx(OFFICE.name);
    $('office-name').textContent = tx(OFFICE.name);
    $('form-title').textContent = tx(OFFICE.title);
    $('lang-btn').textContent = t('langBtn');
    $('lang-btn').setAttribute('lang', state.lang === 'ar' ? 'en' : 'ar');
    $('privacy').textContent = t(ACCT ? 'privacyAcct' : STATIC ? 'privacyStatic' : 'privacy');
    const lock = document.querySelector('.foot .lock');
    if (lock && ACCT && !lock._wired) { lock._wired = true; lock.classList.add('lock-link'); lock.addEventListener('click', () => openAdmin()); }
    const aa = $('acct-actions');
    if (aa) aa.replaceChildren(...(ACCT && me && state.view !== 'deactivated' ? [
      h('button', { type: 'button', class: 'btn ghost small', onclick: () => go('account') }, t('myAccount')),
    ].filter(Boolean) : []));
    const cc = $('contact-cards');
    if (cc) cc.replaceChildren(...contactCards());
    const demo = $('demo-banner'); demo.hidden = !DEMO; demo.textContent = t('demo');
  }

  // ---------- page 1: information ----------
  function navButton(s, i) {
    return h('li', null, h('button', {
      type: 'button', class: 'step-link', 'data-sec': s.id,
      onclick: () => { const el = $('sec-' + s.id); if (el) { el.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' }); el.querySelector('h2').focus({ preventScroll: true }); } },
    }, h('span', { class: 'num' }, String(i + 1)), h('span', { class: 'name' }, tx(s.title))));
  }
  function paintNavErrors() {
    const counts = {};
    for (const k of Object.keys(state.errors)) { const i = sectionOfKey(k); counts[i] = (counts[i] || 0) + 1; }
    document.querySelectorAll('#steps .step-link').forEach((b, i) => b.classList.toggle('has-err', !!counts[i]));
  }

  const BACKUP_APP = 'atlanticway-intake';
  async function saveBackup(msg) {
    saveDraftNow();
    const d = new Date();
    const name = 'Atlantic-Way-backup-' + d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + '.json';
    const blob = new Blob([JSON.stringify({ app: BACKUP_APP, version: 1, savedAt: d.toISOString(), lang: state.lang, v: state.v, r: state.r })], { type: 'application/json' });
    try {
      const file = new File([blob], name, { type: 'application/json' });
      if (isMobile() && navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: name, hidden: true }); document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  function openBackup(file, msg) {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { msg.textContent = t('backupBad'); msg.className = 'form-msg bad'; msg.hidden = false; return; }
    const rd = new FileReader();
    rd.onload = () => {
      let d = null; try { d = JSON.parse(rd.result); } catch (e) { d = null; }
      if (!d || d.app !== BACKUP_APP || !d.v || typeof d.v !== 'object' || Array.isArray(d.v)) { msg.textContent = t('backupBad'); msg.className = 'form-msg bad'; msg.hidden = false; return; }
      state.v = d.v; state.r = d.r && typeof d.r === 'object' ? d.r : {}; state.errors = {};
      if (d.lang === 'en' || d.lang === 'ar') state.lang = d.lang;
      state.flash = 'backupLoaded';
      saveDraftNow(); render(false); window.scrollTo({ top: 0 });
    };
    rd.readAsText(file);
  }

  function renderInfo(restored) {
    conds = [];
    if (observer) observer.disconnect();
    $('steps').hidden = false;
    $('steps').setAttribute('aria-label', t('sections'));
    $('steps').replaceChildren(h('p', { class: 'nav-step' }, t('stepInfo')), h('ol', null, SECTIONS.map(navButton)));

    const banner = restored ? h('div', { class: 'banner-inline info' }, h('span', null, t('draftRestored')), h('button', {
      type: 'button', class: 'btn link', onclick: () => { store.del(draftKey()); state.v = {}; state.r = {}; state.errors = {}; renderInfo(false); window.scrollTo({ top: 0 }); },
    }, t('clearDraft'))) : null;
    const flash = state.flash ? h('div', { class: 'banner-inline info', role: 'status' }, h('span', null, t(state.flash))) : null;
    state.flash = null;
    const sentBanner = ACCT && state.submittedAt ? h('div', { class: 'banner-inline info' }, h('span', null, t('sentTitle'))) : null;
    const noSave = !ACCT && !storageWorks() ? h('div', { class: 'banner-inline warn', role: 'alert' }, h('span', null, t('noSave'))) : null;
    const inApp = IN_APP ? h('div', { class: 'banner-inline warn' }, h('span', null, t('inApp') + ' ' + (IS_ANDROID ? '' : t('iosHint'))),
      IS_ANDROID ? h('a', { class: 'btn link', href: 'intent://' + location.host + location.pathname + '#Intent;scheme=https;package=com.android.chrome;end' }, t('openChrome')) : null) : null;

    const secs = SECTIONS.map((s, i) => h('section', { class: 'sec-card', id: 'sec-' + s.id, 'aria-labelledby': 'h-' + s.id },
      h('div', { class: 'sec-head' },
        h('span', { class: 'sec-num', 'aria-hidden': 'true' }, String(i + 1)),
        h('div', null, h('h2', { id: 'h-' + s.id, tabindex: '-1' }, tx(s.title)), s.intro ? h('p', { class: 'intro' }, tx(s.intro)) : null)),
      h('div', { class: 'grid' }, s.fields.map((f) => renderField(f, state.v, '')))));

    const submitBtn = h('button', { type: 'submit', class: 'btn primary big', id: 'submit-btn' }, t(ACCT ? 'submitAcct' : STATIC ? 'continueSend' : 'saveContinue'));
    const form = h('form', { id: 'info-form', novalidate: true },
      h('div', { class: 'page-head' }, h('p', { class: 'eyebrow' }, t('stepInfo')), h('p', { class: 'intro lead' }, t('formIntro'))),
      noSave, inApp, flash, sentBanner, ACCT ? null : banner, ACCT ? null : backupBox(), secs,
      h('div', { class: 'submit-area' }, h('p', { id: 'form-msg', class: 'form-msg bad', role: 'alert', hidden: true }), submitBtn, h('p', { class: 'autosave' }, t(ACCT ? 'autosaveAcct' : 'autosave'))),
      h('div', { class: 'savebar' },
        h('button', { type: 'button', class: 'btn primary', id: 'save-btn', onclick: () => { saveDraftNow(true); const b = $('save-btn'); b.classList.add('pulse'); setTimeout(() => b.classList.remove('pulse'), 600); } }, icon(SAVE_SVG), t('save')),
        h('span', { id: 'save-status', class: 'save-status', role: 'status' }, ACCT ? '' : t('notSavedYet'))));
    form.addEventListener('submit', (e) => { e.preventDefault(); submitInfo(); });
    $('main').replaceChildren(form);
    updateConds();
    paintNavErrors();

    if ('IntersectionObserver' in window) {
      observer = new IntersectionObserver((entries) => {
        for (const en of entries) if (en.isIntersecting) {
          const id = en.target.id.slice(4);
          document.querySelectorAll('#steps .step-link').forEach((b) => b.classList.toggle('current', b.dataset.sec === id));
          const cur = document.querySelector('#steps .step-link.current');
          const nav = $('steps');
          if (cur && nav.scrollWidth > nav.clientWidth + 4) cur.scrollIntoView({ block: 'nearest', inline: 'center' });
        }
      }, { rootMargin: '-35% 0px -60% 0px' });
      document.querySelectorAll('.sec-card').forEach((s) => observer.observe(s));
    }
  }

  async function submitInfo() {
    if (state.busy) return;
    state.errors = validateAll();
    if (Object.keys(state.errors).length) {
      const y = window.scrollY;
      renderInfo(false);
      window.scrollTo({ top: y });
      const m = $('form-msg'); m.textContent = t('fixErrors'); m.hidden = false;
      const bad = document.querySelector('.field.invalid input, .field.invalid select, .field.invalid textarea');
      if (bad) { bad.scrollIntoView({ block: 'center' }); bad.focus({ preventScroll: true }); }
      return;
    }
    if (ACCT) {
      const btn = $('submit-btn'); const m = $('form-msg');
      if (!state.ref) state.ref = newRef();
      btn.disabled = true; btn.textContent = t('working');
      const when = new Date().toISOString();
      const ok = await cloudNow({ ref: state.ref, submitted_at: when });
      btn.disabled = false; btn.textContent = t('submitAcct');
      if (!ok) { m.textContent = t('errNet'); m.hidden = false; return; }
      state.submittedAt = when;
      state.view = 'send'; render(); window.scrollTo({ top: 0 });
      return;
    }
    if (STATIC) {
      store.set(draftKey(), { lang: state.lang, v: state.v, r: state.r });
      const prev = store.get(SEND_KEY, sessionStorage) || store.get(SEND_KEY);
      state.ref = (prev && prev.ref) || newRef();
      store.set(SEND_KEY, { ref: state.ref }, sessionStorage);
      store.set(SEND_KEY, { ref: state.ref });
      state.view = 'send';
      render(); window.scrollTo({ top: 0 });
      return;
    }
    const btn = $('submit-btn'); const msg = $('form-msg');
    state.busy = true; btn.disabled = true; btn.textContent = t('saving'); msg.hidden = true;
    try {
      let res;
      if (DEMO) {
        await new Promise((r) => setTimeout(r, 700));
        res = { ok: true, ref: 'IQ-00000000-DEMO22', token: 'd'.repeat(48) };
      } else {
        const r = await fetch('api/submit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lang: state.lang, values: collect() }) });
        res = await r.json().catch(() => null);
        if (!r.ok || !res || !res.ok) throw new Error(res && res.error || 'fail');
      }
      store.del(draftKey());
      state.ref = res.ref; state.token = res.token; state.uploaded = []; state.pending = {};
      store.set('iq-intake-session', { ref: state.ref, token: state.token }, sessionStorage);
      if (!DEMO) { try { history.replaceState(null, '', '#u-' + state.ref + '-' + state.token); } catch (e) { /* ignore */ } }
      state.view = 'docs';
      render(); window.scrollTo({ top: 0 });
    } catch (e) {
      msg.textContent = e.message === 'rate_limited' ? t('rateLimited') : t('sendFail'); msg.hidden = false;
      btn.disabled = false; btn.textContent = t('saveContinue');
    } finally { state.busy = false; }
  }

  // ---------- page 2: documents ----------
  function privateLink() {
    if (DEMO) return 'https://atlanticway.org/#u-' + state.ref + '-…';
    return location.origin + location.pathname + '#u-' + state.ref + '-' + state.token;
  }
  function copyButton(text) {
    const b = h('button', { type: 'button', class: 'btn ghost small' }, t('copyLink'));
    b.addEventListener('click', async () => { try { await navigator.clipboard.writeText(text); b.textContent = t('copied'); } catch (e) { /* ignore */ } });
    return b;
  }

  function renderFileField(f) {
    const pending = state.pending[f.id] || (state.pending[f.id] = []);
    const id = safeId(f.id);
    const input = h('input', { type: 'file', id, multiple: true, accept: ACCEPT, class: 'sr-only', 'aria-describedby': (f.help ? id + '-help ' : '') + id + '-err' });
    const drop = h('label', { class: 'drop', for: id }, icon(UPLOAD_SVG), h('span', { class: 'drop-main' }, t('chooseFiles')), h('span', { class: 'drop-sub' }, t('dropHint')));
    const ul = h('ul', { class: 'files' });
    const field = wrapField(f, f.id, h('div', { class: 'file-box' }, input, drop, ul));
    const errEl = field.querySelector('.err');
    function paint() {
      const done = state.uploaded.filter((u) => u.field === f.id);
      ul.replaceChildren(
        ...done.map((u) => h('li', { class: 'done' }, h('span', { class: 'tick', 'aria-label': t('uploadedLabel') }, '✓'), h('span', { class: 'fname', dir: 'auto' }, u.name), h('span', { class: 'fsize' }, fmtSize(u.size)))),
        ...pending.map((file, i) => h('li', null,
          h('span', { class: 'fname', dir: 'auto' }, file.name), h('span', { class: 'fsize' }, fmtSize(file.size)),
          h('button', { type: 'button', class: 'btn icon', 'aria-label': t('remove') + ' ' + file.name, onclick: () => { pending.splice(i, 1); paint(); } }, '×'))));
    }
    function addFiles(files) {
      const msgs = [];
      for (const file of files) {
        if (!OK_EXT.test(file.name)) { msgs.push(t('fileType', { name: file.name })); continue; }
        if (file.size > MAX_FILE) { msgs.push(t('fileTooBig', { name: file.name })); continue; }
        if (pending.some((x) => x.name === file.name && x.size === file.size)) continue;
        pending.push(file);
      }
      errEl.textContent = msgs.join(' · '); errEl.hidden = !msgs.length;
      field.classList.toggle('invalid', !!msgs.length);
      paint();
    }
    input.addEventListener('change', () => { addFiles(input.files); input.value = ''; });
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer) addFiles(e.dataTransfer.files); });
    paint();
    field.classList.add('filefield');
    return field;
  }

  function renderDocs() {
    if (observer) observer.disconnect();
    $('steps').hidden = false;
    $('steps').setAttribute('aria-label', t('sections'));
    $('steps').replaceChildren(h('p', { class: 'nav-step' }, t('stepDocs')), h('ol', null, DOCS.map((g, i) => h('li', null, h('button', {
      type: 'button', class: 'step-link', onclick: () => { const el = $('grp-' + g.id); if (el) el.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth' }); },
    }, h('span', { class: 'num' }, String(i + 1)), h('span', { class: 'name' }, tx(g.title)))))));
    const link = privateLink();
    const uploadBtn = h('button', { type: 'button', class: 'btn primary big', id: 'upload-btn', onclick: uploadPending }, t('uploadBtn'));
    $('main').replaceChildren(h('div', { class: 'docs-page' },
      h('div', { class: 'page-head' }, h('p', { class: 'eyebrow' }, t('stepDocs')), h('h2', { id: 'docs-title', tabindex: '-1' }, t('docsTitle')), h('p', { class: 'intro' }, t('docsIntro')), h('p', { class: 'intro lead tip' }, t('docsTip'))),
      h('div', { class: 'refbox' },
        h('div', null, h('p', { class: 'eyebrow' }, t('refLabel')), h('p', { class: 'ref', dir: 'ltr' }, state.ref)),
        h('div', { class: 'linkline' }, h('p', { class: 'help' }, t('laterLink')), h('code', { class: 'link', dir: 'ltr' }, link), copyButton(link))),
      h('p', { class: 'note' }, t('fileRules')),
      DOCS.map((g) => h('section', { class: 'sec-card', id: 'grp-' + g.id }, h('div', { class: 'sec-head' }, h('h2', null, tx(g.title))), h('div', { class: 'grid' }, g.fields.map(renderFileField)))),
      h('div', { class: 'submit-area' },
        h('p', { id: 'upload-msg', class: 'form-msg', role: 'status', hidden: true }),
        h('div', { class: 'actions' }, uploadBtn, h('button', { type: 'button', class: 'btn ghost', onclick: () => { state.view = 'done'; render(); window.scrollTo({ top: 0 }); } }, t('finish'))))));
  }

  function postBatch(batch, onProgress) {
    return new Promise((resolve, reject) => {
      const fd = new FormData();
      for (const { field, file } of batch) fd.append('file__' + field, file, file.name);
      const xhr = new XMLHttpRequest();
      xhr.open('POST', 'api/upload/' + encodeURIComponent(state.ref));
      xhr.setRequestHeader('X-Upload-Token', state.token);
      xhr.upload.addEventListener('progress', (e) => { if (e.lengthComputable) onProgress(e.loaded); });
      xhr.addEventListener('load', () => {
        let res = null; try { res = JSON.parse(xhr.responseText); } catch (e) { /* ignore */ }
        if (xhr.status === 200 && res && res.ok) resolve(res.files || []); else reject(new Error((res && res.error) || 'fail'));
      });
      xhr.addEventListener('error', () => reject(new Error('network')));
      xhr.send(fd);
    });
  }

  async function uploadPending() {
    if (state.busy) return;
    const all = [];
    for (const [field, list] of Object.entries(state.pending)) for (const file of list) all.push({ field, file });
    const msg = $('upload-msg'); const btn = $('upload-btn');
    if (!all.length) { msg.textContent = t('nothingSelected'); msg.className = 'form-msg bad'; msg.hidden = false; return; }
    const batches = []; let cur = []; let size = 0;
    for (const item of all) {
      if (cur.length && (size + item.file.size > BATCH_BYTES || cur.length >= BATCH_FILES)) { batches.push(cur); cur = []; size = 0; }
      cur.push(item); size += item.file.size;
    }
    if (cur.length) batches.push(cur);
    const total = all.reduce((a, x) => a + x.file.size, 0) || 1;
    let sent = 0; let count = 0;
    state.busy = true; btn.disabled = true; msg.hidden = true;
    const progress = (n) => { btn.textContent = t('uploading', { p: Math.min(100, Math.round((n / total) * 100)) }); };
    progress(0);
    try {
      for (const batch of batches) {
        const bytes = batch.reduce((a, x) => a + x.file.size, 0);
        let saved;
        if (DEMO) {
          await new Promise((r) => setTimeout(r, 400));
          saved = batch.map(({ field, file }) => ({ field, name: file.name, size: file.size }));
        } else {
          saved = await postBatch(batch, (loaded) => progress(sent + loaded));
        }
        sent += bytes; count += saved.length;
        state.uploaded.push(...saved);
        for (const { field, file } of batch) { const l = state.pending[field]; const i = l.indexOf(file); if (i >= 0) l.splice(i, 1); }
      }
      state.busy = false;
      renderDocs();
      const m = $('upload-msg'); m.textContent = t('uploadedOk', { n: count }); m.className = 'form-msg good'; m.hidden = false;
      m.scrollIntoView({ block: 'center' });
    } catch (e) {
      state.busy = false;
      renderDocs();
      const m = $('upload-msg'); m.textContent = t('uploadFail'); m.className = 'form-msg bad'; m.hidden = false;
      m.scrollIntoView({ block: 'center' });
    }
  }

  // ---------- page 2 (no server): send by WhatsApp or email ----------
  function newRef() {
    const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const b = new Uint8Array(8);
    (window.crypto || window.msCrypto).getRandomValues(b);
    const d = new Date();
    return 'IQ-' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '-' + Array.from(b, (x) => A[x % A.length]).join('');
  }
  function fmtVal(f, val) {
    if (f.type === 'checkbox') return val ? '✓' : '';
    if (f.type === 'country') return countryName(val);
    if (f.type === 'checks') return (Array.isArray(val) ? val : [val]).map((v) => optLabel(f.opts, v) || v).join(state.lang === 'ar' ? '، ' : ', ');
    if ((f.type === 'select' || f.type === 'radio') && f.opts) return optLabel(f.opts, val) || String(val);
    return String(val).trim();
  }
  function answerLines(fields, scope, out, R) {
    R = R || state.r;
    for (const f of fields) {
      if (f.show && !test(scope, f.show)) continue;
      if (['heading', 'note', 'file', 'attach'].includes(f.type)) continue;
      if (f.type === 'repeat') {
        (R[f.id] || []).forEach((item, i) => {
          const sub = []; answerLines(f.fields, item, sub, R);
          if (sub.length) { out.push('— ' + (f.label ? tx(f.label) + ': ' : '') + itemTitle(f, item, i) + ' —'); out.push(...sub); }
        });
        continue;
      }
      const val = scope[f.id];
      if (isEmpty(val)) continue;
      const v = fmtVal(f, val);
      if (v) out.push(tx(f.label) + ': ' + v);
    }
  }
  function buildText() {
    const out = ['*' + tx(OFFICE.name) + ' — ' + tx(OFFICE.title) + '*', t('refLabel') + ': ' + state.ref];
    SECTIONS.forEach((s, i) => {
      const lines = []; answerLines(s.fields, state.v, lines);
      if (lines.length) out.push('', '*' + (i + 1) + '. ' + tx(s.title) + '*', ...lines);
    });
    return out.join('\n');
  }
  const isMobile = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
  function copyText(text) {
    try { if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text).then(() => true, () => legacyCopy(text)); } catch (e) { /* fall through */ }
    return Promise.resolve(legacyCopy(text));
  }
  function legacyCopy(text) {
    const ta = h('textarea', { 'aria-hidden': 'true', style: 'position:fixed;top:-1000px;opacity:0' }); ta.value = text;
    document.body.append(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove(); return ok;
  }
  function waLink(text) {
    const enc = encodeURIComponent(text);
    if (('https://wa.me/' + OFFICE.wa + '?text=' + enc).length <= URL_MAX) return 'https://wa.me/' + OFFICE.wa + '?text=' + enc;
    if (isMobile()) return 'whatsapp://send?phone=' + OFFICE.wa + '&text=' + enc;
    return 'https://wa.me/' + OFFICE.wa + '?text=' + encodeURIComponent(t('waShort', { ref: state.ref }));
  }
  function mailLink(text) {
    const head = 'mailto:' + OFFICE.email + '?subject=' + encodeURIComponent(t('emailSubject', { ref: state.ref })) + '&body=';
    const body = text.replace(/\*/g, '');
    if (isMobile() || (head + encodeURIComponent(body)).length <= URL_MAX) return head + encodeURIComponent(body);
    return head + encodeURIComponent(t('waShort', { ref: state.ref }));
  }
  const WA_SVG = '<svg viewBox="0 0 24 24" width="22" height="22"><path fill="currentColor" d="M12 2.2A9.8 9.8 0 0 0 3.6 17l-1.3 4.8 4.9-1.3A9.8 9.8 0 1 0 12 2.2Zm0 17.9c-1.5 0-3-.4-4.2-1.2l-.3-.2-2.9.8.8-2.8-.2-.3A8.1 8.1 0 1 1 12 20.1Zm4.5-6c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.6 6.6 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z"/></svg>';
  const MAIL_SVG = '<svg viewBox="0 0 24 24" width="22" height="22"><rect x="3" y="5" width="18" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m4 7 8 6 8-6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function contactCards() {
    return [
      h('a', { class: 'ccard', href: 'mailto:' + OFFICE.email }, h('span', { class: 'cl' }, t('emailLabel')), h('span', { class: 'cv', dir: 'ltr' }, OFFICE.email)),
      h('a', { class: 'ccard', href: 'https://wa.me/' + OFFICE.wa + '?text=' + encodeURIComponent(t('waHello')), target: '_blank', rel: 'noopener' }, h('span', { class: 'cl' }, t('whatsappLabel')), h('span', { class: 'cv', dir: 'ltr' }, OFFICE.whatsapp)),
    ];
  }
  function renderSend() {
    if (observer) observer.disconnect();
    $('steps').hidden = true;
    if (ACCT) { renderSentAcct(); return; }
    const text = buildText();
    const msg = h('p', { id: 'send-msg', class: 'form-msg good', role: 'status', hidden: true });
    const say = (k) => { msg.textContent = t(k); msg.hidden = false; };
    const wa = h('a', { class: 'btn big wa', href: waLink(text), target: '_blank', rel: 'noopener', id: 'send-wa' }, icon(WA_SVG), t('sendWa'));
    wa.addEventListener('click', () => { copyText(text); say('pasteHint'); });
    const em = h('a', { class: 'btn big primary', href: mailLink(text), id: 'send-email' }, icon(MAIL_SVG), t('sendEmail'));
    em.addEventListener('click', () => { copyText(text); say('emailHint'); });
    const copyBtn = h('button', { type: 'button', class: 'btn ghost small' }, t('copyAnswers'));
    copyBtn.addEventListener('click', () => copyText(text).then((ok) => { if (ok) say('answersCopied'); }));
    let fileUrl = null;
    try { fileUrl = URL.createObjectURL(new Blob(['﻿' + text.replace(/\*/g, '')], { type: 'text/plain;charset=utf-8' })); } catch (e) { fileUrl = null; }
    const dl = fileUrl ? h('a', { class: 'btn ghost small', href: fileUrl, download: 'Atlantic-Way-' + state.ref + '.txt' }, t('downloadAnswers')) : null;
    const edit = h('button', { type: 'button', class: 'btn link', onclick: () => { store.del(SEND_KEY, sessionStorage); state.view = 'info'; render(false); window.scrollTo({ top: 0 }); } }, t('editAnswers'));
    const clear = h('button', { type: 'button', class: 'btn link danger' }, t('clearMine'));
    clear.addEventListener('click', () => {
      if (!clear.dataset.armed) { clear.dataset.armed = '1'; clear.textContent = t('clearConfirm'); return; }
      store.del(draftKey()); store.del(SEND_KEY, sessionStorage); store.del(SEND_KEY);
      state.v = {}; state.r = {}; state.errors = {}; state.ref = null;
      $('main').replaceChildren(h('section', { class: 'done' }, h('h2', { tabindex: '-1', id: 'done-title' }, t('cleared')),
        h('button', { type: 'button', class: 'btn primary', onclick: () => { state.view = 'info'; render(false); window.scrollTo({ top: 0 }); } }, t('startNew'))));
      $('done-title').focus();
    });
    $('main').replaceChildren(h('div', { class: 'send-page' },
      h('div', { class: 'page-head' }, h('p', { class: 'eyebrow' }, t('stepSend')), h('h2', { id: 'send-title', tabindex: '-1' }, t('sendTitle')), h('p', { class: 'intro' }, t('sendIntro'))),
      h('div', { class: 'refbox' }, h('div', null, h('p', { class: 'eyebrow' }, t('refLabel')), h('p', { class: 'ref', dir: 'ltr' }, state.ref))),
      h('div', { class: 'send-actions' }, wa, em),
      msg,
      h('div', { class: 'send-extra' }, copyBtn, dl),
      h('section', { class: 'docs-list', 'aria-labelledby': 'docs-send-title' },
        h('h3', { id: 'docs-send-title' }, t('docsSendTitle')),
        h('p', { class: 'intro' }, t('docsSendIntro')),
        h('p', { class: 'intro lead tip' }, t('docsTipSend')),
        h('div', { class: 'doc-groups' }, DOCS.map((g) => h('div', { class: 'doc-group' }, h('h4', null, tx(g.title)), h('ul', null, g.fields.map((f) => h('li', null, tx(f.label)))))))),
      h('div', { class: 'send-foot' }, edit, clear)));
    $('send-title').focus();
  }

  function renderDone() {
    if (observer) observer.disconnect();
    $('steps').hidden = true;
    const link = privateLink();
    $('main').replaceChildren(h('section', { class: 'done', 'aria-live': 'polite' },
      h('div', { class: 'done-mark', 'aria-hidden': 'true' }, '✓'),
      h('h2', { tabindex: '-1', id: 'done-title' }, t('doneTitle')),
      h('p', { class: 'eyebrow' }, t('refLabel')),
      h('p', { class: 'ref', dir: 'ltr' }, state.ref),
      h('p', { class: 'intro' }, t('doneNote')),
      h('div', { class: 'linkline' }, h('code', { class: 'link', dir: 'ltr' }, link), copyButton(link))));
    $('done-title').focus();
  }

  function render(restored) {
    renderChrome();
    document.querySelector('.shell').classList.toggle('finished', ['done', 'send', 'auth', 'account', 'deactivated', 'loading'].includes(state.view));
    document.querySelector('.shell').classList.toggle('wide', ['admin', 'admin-client'].includes(state.view));
    if (state.view === 'auth') renderAuth();
    else if (state.view === 'account') renderAccount();
    else if (state.view === 'deactivated') renderDeactivated();
    else if (state.view === 'admin') renderAdmin();
    else if (state.view === 'admin-client') renderAdminClient(state.adminUid);
    else if (state.view === 'loading') renderLoading();
    else if (state.view === 'info') renderInfo(restored);
    else if (state.view === 'send') renderSend();
    else if (state.view === 'docs') renderDocs();
    else renderDone();
  }

  // ---------- accounts (Supabase) ----------
  function clearAdminHash() { if (location.hash === '#admin') history.replaceState(null, '', location.pathname + location.search); }
  function go(view) {
    if (state.view === 'info' || state.view === 'send') saveDraftNow(true);
    if (view === 'admin' || view === 'admin-client') { if (location.hash !== '#admin') history.replaceState(null, '', '#admin'); } else clearAdminHash();
    state.view = view; render(false); window.scrollTo({ top: 0 });
  }
  function renderLoading(text) {
    $('steps').hidden = true;
    $('main').replaceChildren(h('p', { class: 'loading', role: 'status' }, text || t('loadingL')));
  }
  function authErr(e) {
    const m = String((e && (e.message || e.error_description || e.msg)) || '').toLowerCase() + ' ' + String((e && (e.code || e.status)) || '').toLowerCase();
    if (/invalid login|invalid_credentials|invalid_grant/.test(m)) return 'errBadLogin';
    if (/not confirmed|email_not_confirmed/.test(m)) return 'errNotConfirmed';
    if (/already registered|already been registered|user_already_exists|email_exists/.test(m)) return 'errExists';
    if (/weak_password|password should|at least/.test(m)) return 'errWeakPw';
    if (/rate|too many|429/.test(m)) return 'errRate';
    if (/fetch|network|load failed|timeout/.test(m)) return 'errNet';
    return 'errGeneric';
  }
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const siteUrl = () => location.origin + location.pathname;

  let wantAdmin = false;
  function openAdmin() {
    if (me && me.admin) { go('admin'); return; }
    if (!me) { wantAdmin = true; authMode = 'lawyer'; if (location.hash !== '#admin') history.replaceState(null, '', '#admin'); state.view = 'auth'; render(false); window.scrollTo({ top: 0 }); }
  }
  async function bootAccount() {
    window.addEventListener('hashchange', () => { if (location.hash === '#admin') openAdmin(); });
    const pref = store.get('iq-lang'); if (pref === 'en' || pref === 'ar') state.lang = pref;
    const recovery = /type=recovery/.test(location.hash) || /type=recovery/.test(location.search);
    state.view = 'loading'; render();
    sb.auth.onAuthStateChange((ev) => {
      if (ev === 'PASSWORD_RECOVERY') { authMode = 'newpw'; state.view = 'auth'; render(); }
    });
    let session = null;
    try { const r = await sb.auth.getSession(); session = r.data && r.data.session; } catch (e) { session = null; }
    if (recovery) { authMode = 'newpw'; state.view = 'auth'; render(); return; }
    if (session && session.user) { await afterSignIn(session.user); return; }
    if (location.hash === '#admin') { wantAdmin = true; authMode = 'lawyer'; } else authMode = /signup/.test(location.hash) ? 'signup' : 'signin';
    state.view = 'auth'; render();
  }

  async function afterSignIn(user) {
    me = { user, profile: null, admin: false };
    state.view = 'loading'; render();
    try {
      let r = await sb.from('profiles').select('*').eq('id', user.id).maybeSingle();
      if (r.error) throw r.error;
      let prof = r.data;
      if (!prof) {
        r = await sb.from('profiles').upsert({ id: user.id, email: user.email }).select().maybeSingle();
        prof = r.data || { id: user.id, email: user.email, status: 'active' };
      }
      me.profile = prof;
      const a = await sb.from('admins').select('user_id').eq('user_id', user.id).maybeSingle();
      me.admin = !!(a && a.data);
      if (prof.status === 'deactivated') { state.view = 'deactivated'; render(); return; }
      const ir = await sb.from('intake').select('*').eq('user_id', user.id).maybeSingle();
      if (ir.error) throw ir.error;
      const row = ir.data;
      const local = store.get(draftKey());
      const cloudAt = row && row.updated_at ? Date.parse(row.updated_at) : 0;
      const localAt = (local && local.at) || 0;
      let push = false;
      if (local && localAt > cloudAt && Object.keys(local.v || {}).length) { state.v = local.v; state.r = local.r || {}; if (local.lang) state.lang = local.lang; push = true; }
      else if (row) { state.v = row.answers || {}; state.r = row.repeats || {}; if (row.lang === 'en' || row.lang === 'ar') state.lang = row.lang; }
      else {
        // answers typed on this phone before accounts existed go into the new account
        const anon = store.get(DRAFT_KEY);
        if (anon && Object.keys(anon.v || {}).length) { state.v = anon.v; state.r = anon.r || {}; store.del(DRAFT_KEY); push = true; }
        else { state.v = {}; state.r = {}; }
      }
      state.errors = {};
      state.ref = (row && row.ref) || null;
      state.submittedAt = (row && row.submitted_at) || null;
      await loadMyFiles();
      state.view = (wantAdmin || location.hash === '#admin') && me.admin ? 'admin' : 'info';
      wantAdmin = false;
      render(false);
      if (push) cloudNow();
    } catch (e) {
      $('steps').hidden = true;
      const retry = h('button', { type: 'button', class: 'btn primary', onclick: () => afterSignIn(user) }, t('errGeneric').replace(/\.$/, ''));
      $('main').replaceChildren(h('div', { class: 'auth' }, h('p', { class: 'form-msg bad', role: 'alert' }, t(authErr(e) === 'errNet' ? 'errNet' : 'errGeneric')), retry,
        h('button', { type: 'button', class: 'btn link', onclick: () => signOutNow() }, t('signOut'))));
    }
  }

  const EYE_SVG = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF_SVG = EYE_SVG.replace('</svg>', '<path d="M4 4l16 16"/></svg>');
  function pwBox(id, label, attrs) {
    const input = h('input', Object.assign({ id, type: 'password', dir: 'ltr', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false' }, attrs));
    const eye = h('button', { type: 'button', class: 'eye' });
    const paint = () => {
      const shown = input.type === 'text';
      eye.replaceChildren(icon(shown ? EYE_OFF_SVG : EYE_SVG));
      const name = t(shown ? 'hidePw' : 'showPw'); eye.setAttribute('aria-label', name + ': ' + label); eye.title = name;
    };
    eye.addEventListener('click', () => { input.type = input.type === 'password' ? 'text' : 'password'; paint(); });
    paint();
    return h('div', { class: 'pw-box' }, input, eye);
  }

  function renderAuth() {
    if (observer) observer.disconnect();
    $('steps').hidden = true;
    const msg = h('p', { class: 'form-msg bad', role: 'alert', hidden: true });
    const say = (k, good, vars) => { msg.textContent = t(k, vars); msg.className = 'form-msg ' + (good ? 'good' : 'bad'); msg.hidden = false; };
    const inp = (id, label, type, extra) => h('div', { class: 'field' }, h('label', { class: 'lbl', for: id }, label),
      extra && extra.hint ? h('p', { class: 'help' }, extra.hint) : null,
      type === 'password' ? pwBox(id, label, extra && extra.attrs) : h('input', Object.assign({ id, type, dir: 'ltr' }, extra && extra.attrs)));
    const link = (k, mode) => h('button', { type: 'button', class: 'btn link', onclick: () => { authMode = mode; render(false); } }, t(k));
    const busy = (btn, on, k) => { btn.disabled = on; btn.textContent = on ? t('working') : t(k); };
    let title = 'signInTitle'; let body = [];
    const flash = state.flash ? h('div', { class: 'banner-inline info', role: 'status' }, h('span', null, t(state.flash))) : null;
    state.flash = null;

    if (authMode === 'signin' || authMode === 'signup' || authMode === 'lawyer') {
      const up = authMode === 'signup';
      title = up ? 'signUpTitle' : authMode === 'lawyer' ? 'lawyerTitle' : 'signInTitle';
      const btn = h('button', { type: 'submit', class: 'btn primary big' }, t(up ? 'signUpBtn' : 'signInBtn'));
      const form = h('form', { novalidate: true, class: 'auth-form' },
        inp('a-email', t('emailL'), 'email', { attrs: { autocomplete: up ? 'email' : 'username', inputmode: 'email', value: authEmail } }),
        inp('a-pw', t('passwordL'), 'password', { hint: up ? t('pwHint') : null, attrs: { autocomplete: up ? 'new-password' : 'current-password', minlength: up ? '8' : null } }),
        up ? inp('a-pw2', t('password2L'), 'password', { attrs: { autocomplete: 'new-password' } }) : null,
        msg, btn);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = $('a-email').value.trim().toLowerCase(); const pw = $('a-pw').value;
        authEmail = email;
        if (!EMAIL_RE.test(email)) { say('errEmail'); return; }
        if (up && pw.length < 8) { say('errWeakPw'); return; }
        if (up && pw !== $('a-pw2').value) { say('errPwMismatch'); return; }
        if (!pw) { say('errBadLogin'); return; }
        busy(btn, true, up ? 'signUpBtn' : 'signInBtn');
        try {
          if (up) {
            const { data, error } = await sb.auth.signUp({ email, password: pw, options: { emailRedirectTo: siteUrl() } });
            if (error) throw error;
            if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) { busy(btn, false, 'signUpBtn'); say('errExists'); return; }
            if (data.session && data.user) { await afterSignIn(data.user); return; }
            authMode = 'check'; render(false); return;
          }
          const { data, error } = await sb.auth.signInWithPassword({ email, password: pw });
          if (error) throw error;
          await afterSignIn(data.user);
        } catch (err) { busy(btn, false, up ? 'signUpBtn' : 'signInBtn'); say(authErr(err)); }
      });
      body = [form, authMode === 'lawyer'
        ? h('div', { class: 'auth-links' }, h('button', { type: 'button', class: 'btn link', onclick: () => { wantAdmin = false; clearAdminHash(); authMode = 'signin'; render(false); } }, t('backToSignIn')), link('forgot', 'forgot'))
        : h('div', { class: 'auth-links' }, up ? link('haveAccount', 'signin') : link('noAccount', 'signup'), up ? null : link('forgot', 'forgot'))];
    } else if (authMode === 'forgot') {
      title = 'forgotTitle';
      const btn = h('button', { type: 'submit', class: 'btn primary big' }, t('sendLink'));
      const form = h('form', { novalidate: true, class: 'auth-form' }, h('p', { class: 'intro' }, t('forgotIntro')),
        inp('a-email', t('emailL'), 'email', { attrs: { autocomplete: 'email', inputmode: 'email', value: authEmail } }), msg, btn);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = $('a-email').value.trim().toLowerCase(); authEmail = email;
        if (!EMAIL_RE.test(email)) { say('errEmail'); return; }
        busy(btn, true, 'sendLink');
        try { const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: siteUrl() }); if (error) throw error; authMode = 'sentlink'; render(false); }
        catch (err) { busy(btn, false, 'sendLink'); say(authErr(err)); }
      });
      body = [form, h('div', { class: 'auth-links' }, link('backToSignIn', 'signin'))];
    } else if (authMode === 'newpw') {
      title = 'newPwTitle';
      const btn = h('button', { type: 'submit', class: 'btn primary big' }, t('setPwBtn'));
      const form = h('form', { novalidate: true, class: 'auth-form' },
        inp('a-pw', t('passwordL'), 'password', { hint: t('pwHint'), attrs: { autocomplete: 'new-password' } }),
        inp('a-pw2', t('password2L'), 'password', { attrs: { autocomplete: 'new-password' } }), msg, btn);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const pw = $('a-pw').value;
        if (pw.length < 8) { say('errWeakPw'); return; }
        if (pw !== $('a-pw2').value) { say('errPwMismatch'); return; }
        busy(btn, true, 'setPwBtn');
        try {
          const { data, error } = await sb.auth.updateUser({ password: pw }); if (error) throw error;
          history.replaceState(null, '', siteUrl());
          state.flash = 'pwChanged'; await afterSignIn(data.user);
        } catch (err) { busy(btn, false, 'setPwBtn'); say(authErr(err)); }
      });
      body = [form];
    } else if (authMode === 'check') {
      title = 'signUpTitle';
      body = [h('p', { class: 'form-msg good', role: 'status' }, t('checkEmail', { email: authEmail })), h('div', { class: 'auth-links' }, link('backToSignIn', 'signin'))];
    } else if (authMode === 'sentlink') {
      title = 'forgotTitle';
      body = [h('p', { class: 'form-msg good', role: 'status' }, t('linkSent')), h('div', { class: 'auth-links' }, link('backToSignIn', 'signin'))];
    }
    $('main').replaceChildren(h('section', { class: 'auth' },
      h('h2', { id: 'auth-title', tabindex: '-1' }, t(title)),
      authMode === 'lawyer' ? h('p', { class: 'intro' }, t('lawyerIntro')) : authMode === 'signin' || authMode === 'signup' ? h('p', { class: 'intro' }, t('authIntro')) : null,
      flash, ...body));
    const first = document.querySelector('.auth input'); if (first && !first.value) first.focus({ preventScroll: true });
  }

  async function signOutNow(flashKey) {
    try { await cloudNow(); } catch (e) { /* keep going */ }
    if (me) store.del(draftKey());
    try { await sb.auth.signOut({ scope: 'local' }); } catch (e) { /* already out */ }
    me = null; myFiles = []; state.v = {}; state.r = {}; state.errors = {}; state.ref = null; state.submittedAt = null;
    authMode = 'signin'; state.flash = flashKey || null; state.view = 'auth'; render(false); window.scrollTo({ top: 0 });
  }

  function twoStep(label, run) {
    const b = h('button', { type: 'button', class: 'btn danger' }, label);
    b.addEventListener('click', async () => {
      if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = t('confirmAgain'); setTimeout(() => { if (b.isConnected && !b.disabled) { delete b.dataset.armed; b.textContent = label; } }, 6000); return; }
      b.disabled = true; b.textContent = t('working'); await run(b, label);
    });
    return b;
  }

  async function deleteAccount(msg, btn, label) {
    try {
      const paths = new Set(myFiles.map((f) => f.path));
      const ls = await sb.storage.from(BUCKET).list(me.user.id, { limit: 1000 });
      (ls.data || []).forEach((o) => paths.add(me.user.id + '/' + o.name));
      const all = [...paths];
      for (let i = 0; i < all.length; i += 100) { const rm = await sb.storage.from(BUCKET).remove(all.slice(i, i + 100)); if (rm.error) throw rm.error; }
      const { error } = await sb.rpc('delete_my_account'); if (error) throw error;
      await signOutNow('deletedTitle');
    } catch (e) {
      btn.disabled = false; delete btn.dataset.armed; btn.textContent = label;
      msg.textContent = t(authErr(e)); msg.className = 'form-msg bad'; msg.hidden = false;
    }
  }
  async function setStatus(status) {
    const { error } = await sb.from('profiles').update({ status, updated_at: new Date().toISOString() }).eq('id', me.user.id);
    if (error) throw error;
    me.profile.status = status;
  }

  function renderAccount() {
    if (observer) observer.disconnect();
    $('steps').hidden = true;
    const msg = h('p', { class: 'form-msg', role: 'status', hidden: true });
    const deact = twoStep(t('deactivate'), async (b, label) => {
      try { await setStatus('deactivated'); await signOutNow('deactivatedDone'); }
      catch (e) { b.disabled = false; delete b.dataset.armed; b.textContent = label; msg.textContent = t(authErr(e)); msg.className = 'form-msg bad'; msg.hidden = false; }
    });
    const del = twoStep(t('deleteAcct'), (b, label) => deleteAccount(msg, b, label));
    $('main').replaceChildren(h('section', { class: 'account' },
      h('h2', { id: 'acct-title', tabindex: '-1' }, t('myAccount')),
      h('p', { class: 'intro' }, h('bdi', null, t('signedInAs', { email: me.user.email }))),
      h('div', { class: 'acct-actions' },
        h('button', { type: 'button', class: 'btn primary', onclick: () => go('info') }, t('backToForm')),
        h('button', { type: 'button', class: 'btn ghost', onclick: () => signOutNow() }, t('signOut'))),
      h('div', { class: 'danger-zone' },
        h('div', null, deact, h('p', { class: 'help' }, t('deactivateNote'))),
        h('div', null, del, h('p', { class: 'help' }, t('deleteNote')))),
      msg));
    $('acct-title').focus({ preventScroll: true });
  }

  function renderDeactivated() {
    $('steps').hidden = true;
    const msg = h('p', { class: 'form-msg', role: 'status', hidden: true });
    const react = h('button', { type: 'button', class: 'btn primary' }, t('reactivate'));
    react.addEventListener('click', async () => {
      react.disabled = true; react.textContent = t('working');
      try { await setStatus('active'); await afterSignIn(me.user); }
      catch (e) { react.disabled = false; react.textContent = t('reactivate'); msg.textContent = t(authErr(e)); msg.className = 'form-msg bad'; msg.hidden = false; }
    });
    const del = twoStep(t('deleteAcct'), async (b, label) => { await loadMyFiles(); return deleteAccount(msg, b, label); });
    $('main').replaceChildren(h('section', { class: 'account' },
      h('h2', null, t('deactivatedTitle')), h('p', { class: 'intro' }, t('deactivatedNote')),
      h('div', { class: 'acct-actions' }, react, h('button', { type: 'button', class: 'btn ghost', onclick: () => signOutNow() }, t('signOut'))),
      h('div', { class: 'danger-zone' }, h('div', null, del, h('p', { class: 'help' }, t('deleteNote')))), msg));
  }

  // ----- attachments -----
  async function loadMyFiles() {
    if (!ACCT || !me) { myFiles = []; return; }
    const { data } = await sb.from('files').select('*').eq('user_id', me.user.id).order('created_at', { ascending: false });
    myFiles = data || [];
  }
  const fmtBytes = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round((n || 0) / 1024)) + ' KB');
  async function openStored(path) {
    const w = window.open('', '_blank');
    const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(path, 600);
    if (error || !data) { if (w) w.close(); return; }
    if (w) w.location.href = data.signedUrl; else location.href = data.signedUrl;
  }
  async function uploadOne(file) {
    const safe = ((file.name || 'file').normalize('NFKD').replace(/[^\w.\-]+/g, '_').replace(/_+/g, '_').slice(-80)) || 'file';
    const path = me.user.id + '/' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '-' + safe;
    try {
      const up = await sb.storage.from(BUCKET).upload(path, file, { contentType: file.type || 'application/octet-stream', upsert: false });
      if (up.error) throw up.error;
      const ins = await sb.from('files').insert({ user_id: me.user.id, path, name: file.name || safe, mime: file.type || null, size: file.size }).select().single();
      if (ins.error) { await sb.storage.from(BUCKET).remove([path]); throw ins.error; }
      myFiles.unshift(ins.data);
      return true;
    } catch (e) { return false; }
  }
  function paintAttach() { document.querySelectorAll('.attach').forEach((b) => b._paint && b._paint()); }
  function fileRow(f) {
    const del = h('button', { type: 'button', class: 'btn link danger' }, t('removeFile'));
    del.addEventListener('click', async () => {
      if (!del.dataset.armed) { del.dataset.armed = '1'; del.textContent = t('confirmAgain'); return; }
      del.disabled = true;
      const rm = await sb.storage.from(BUCKET).remove([f.path]);
      if (!rm.error) { await sb.from('files').delete().eq('id', f.id); myFiles = myFiles.filter((x) => x.id !== f.id); }
      paintAttach();
    });
    return h('li', null, h('span', { class: 'fname' }, h('bdi', null, f.name)), h('span', { class: 'fsize', dir: 'ltr' }, fmtBytes(f.size)),
      h('button', { type: 'button', class: 'btn link', onclick: () => openStored(f.path) }, t('openFile')), del);
  }
  function attachBox() {
    if (!ACCT || !me) return h('p', { class: 'help' }, t('attachNoAcct'));
    const list = h('ul', { class: 'files attach-list' });
    const msg = h('p', { class: 'form-msg', role: 'status', hidden: true });
    const input = h('input', { type: 'file', multiple: true, hidden: true });
    const btn = h('button', { type: 'button', class: 'btn primary' }, icon(UPLOAD_SVG), t('attachBtn'));
    btn.addEventListener('click', () => input.click());
    input.addEventListener('change', async () => {
      const files = Array.from(input.files || []); input.value = '';
      if (!files.length) return;
      const errs = []; btn.disabled = true;
      for (let i = 0; i < files.length; i++) {
        msg.hidden = false; msg.className = 'form-msg'; msg.textContent = t('uploading', { i: i + 1, n: files.length });
        if (files[i].size > MAX_ATTACH) { errs.push(t('tooBig', { name: files[i].name })); continue; }
        if (!(await uploadOne(files[i]))) errs.push(t('uploadFail', { name: files[i].name }));
        paintAttach();
      }
      btn.disabled = false;
      msg.className = errs.length ? 'form-msg bad' : 'form-msg good';
      msg.textContent = errs.length ? errs.join(' ') : t('uploadedOk', { n: files.length });
    });
    const box = h('div', { class: 'attach' }, h('p', { class: 'help' }, t('attachHelp')), h('div', { class: 'attach-actions' }, btn, input), msg, list);
    box._paint = () => list.replaceChildren(...(myFiles.length ? myFiles.map(fileRow) : [h('li', { class: 'empty' }, t('noFiles'))]));
    box._paint();
    return box;
  }

  // ----- after sending (account mode) -----
  function renderSentAcct() {
    const wa = h('a', { class: 'btn wa', href: 'https://wa.me/' + OFFICE.wa + '?text=' + encodeURIComponent(t('waSent', { ref: state.ref || '' })), target: '_blank', rel: 'noopener' }, icon(WA_SVG), t('sendWa'));
    const em = h('a', { class: 'btn ghost', href: 'mailto:' + OFFICE.email + '?subject=' + encodeURIComponent(t('emailSubject', { ref: state.ref || '' })) + '&body=' + encodeURIComponent(t('waSent', { ref: state.ref || '' })) }, icon(MAIL_SVG), t('sendEmail'));
    $('main').replaceChildren(h('div', { class: 'send-page' },
      h('div', { class: 'page-head' }, h('h2', { id: 'send-title', tabindex: '-1' }, t('sentTitle')), h('p', { class: 'intro' }, t('sentIntro'))),
      state.ref ? h('div', { class: 'refbox' }, h('div', null, h('p', { class: 'eyebrow' }, t('refLabel')), h('p', { class: 'ref', dir: 'ltr' }, state.ref))) : null,
      h('section', { class: 'docs-list', 'aria-labelledby': 'docs-up-title' },
        h('h3', { id: 'docs-up-title' }, t('docsUploadTitle')),
        h('p', { class: 'intro' }, t('docsUploadIntro')),
        h('p', { class: 'intro lead tip' }, t('docsTip')),
        attachBox(),
        h('div', { class: 'doc-groups' }, DOCS.map((g) => h('div', { class: 'doc-group' }, h('h4', null, tx(g.title)), h('ul', null, g.fields.map((f) => h('li', null, tx(f.label)))))))),
      h('p', { class: 'intro notify' }, t('alsoNotify')),
      h('div', { class: 'send-extra' }, wa, em),
      h('div', { class: 'send-foot' }, h('button', { type: 'button', class: 'btn link', onclick: () => go('info') }, t('editAnswers')))));
    $('send-title').focus({ preventScroll: true });
  }

  // ----- lawyer dashboard -----
  const clientName = (v, email) => (v && (v.fullNameAr || v.fullNameEn)) || email || '—';
  const fmtWhen = (iso) => { if (!iso) return ''; const d = new Date(iso); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()); };
  let adminQuery = '';
  async function renderAdmin() {
    if (observer) observer.disconnect();
    $('steps').hidden = true;
    if (!me || !me.admin) { go('info'); return; }
    renderLoading();
    const [pr, ir, fr, ar] = await Promise.all([sb.from('profiles').select('*'), sb.from('intake').select('*'), sb.from('files').select('user_id'), sb.from('admins').select('user_id')]);
    const lawyers = new Set([me.user.id, ...((ar && ar.data) || []).map((x) => x.user_id)]);
    if (pr.error || ir.error) { $('main').replaceChildren(h('p', { class: 'form-msg bad' }, t('errNet'))); return; }
    const intake = Object.fromEntries((ir.data || []).map((x) => [x.user_id, x]));
    const nfiles = {}; (fr.data || []).forEach((x) => { nfiles[x.user_id] = (nfiles[x.user_id] || 0) + 1; });
    const rows = (pr.data || []).filter((p) => !lawyers.has(p.id)).map((p) => {
      const it = intake[p.id] || {}; const v = it.answers || {};
      return { id: p.id, email: p.email, status: p.status, name: clientName(v, p.email), phone: v.phone || '', ref: it.ref || '', submitted: it.submitted_at, updated: it.updated_at || p.created_at, files: nfiles[p.id] || 0 };
    }).sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || '')));
    const search = h('input', { type: 'search', class: 'admin-search', placeholder: t('adminSearch'), value: adminQuery, dir: 'auto' });
    const list = h('div', { class: 'client-list' });
    const paint = () => {
      const q = normName(search.value); adminQuery = search.value;
      const shown = rows.filter((r) => !q || normName([r.name, r.email, r.phone, r.ref].join(' ')).includes(q));
      list.replaceChildren(...(shown.length ? shown.map((r) => {
        const badge = r.status === 'deactivated' ? ['off', 'stDeactivated'] : r.submitted ? (Date.parse(r.updated) > Date.parse(r.submitted) + 60000 ? ['upd', 'stUpdatedAfter'] : ['ok', 'stSubmitted']) : ['draft', 'stDraft'];
        return h('button', { type: 'button', class: 'client', onclick: () => { state.adminUid = r.id; go('admin-client'); } },
          h('span', { class: 'cname' }, h('bdi', null, r.name)),
          h('span', { class: 'badge ' + badge[0] }, t(badge[1])),
          h('span', { class: 'cmeta', dir: 'ltr' }, [r.email, r.phone, r.ref].filter(Boolean).join(' · ')),
          h('span', { class: 'cmeta' }, t('updatedL') + ': ', h('bdi', { dir: 'ltr' }, fmtWhen(r.updated)), ' · ' + t('filesL') + ': ' + r.files));
      }) : [h('p', { class: 'help' }, t('noClients'))]));
    };
    search.addEventListener('input', paint);
    $('main').replaceChildren(h('section', { class: 'admin' }, h('h2', { id: 'admin-title', tabindex: '-1' }, t('adminTitle') + ' (' + rows.length + ')'), search, list));
    paint();
  }
  async function renderAdminClient(uid) {
    if (observer) observer.disconnect();
    $('steps').hidden = true;
    if (!me || !me.admin || !uid) { go('admin'); return; }
    renderLoading();
    const [pr, ir, fr] = await Promise.all([
      sb.from('profiles').select('*').eq('id', uid).maybeSingle(),
      sb.from('intake').select('*').eq('user_id', uid).maybeSingle(),
      sb.from('files').select('*').eq('user_id', uid).order('created_at', { ascending: false }),
    ]);
    const p = pr.data || {}; const it = ir.data || {}; const v = it.answers || {}; const R = it.repeats || {};
    const secs = SECTIONS.map((s) => { const lines = []; answerLines(s.fields, v, lines, R); return lines.length ? h('section', { class: 'ans-sec' }, h('h3', null, tx(s.title)), h('ul', null, lines.map((l) => h('li', null, h('bdi', null, l))))) : null; }).filter(Boolean);
    const files = fr.data || [];
    $('main').replaceChildren(h('section', { class: 'admin client-view' },
      h('div', { class: 'acct-actions no-print' }, h('button', { type: 'button', class: 'btn ghost small', onclick: () => go('admin') }, t('backL')), h('button', { type: 'button', class: 'btn ghost small', onclick: () => window.print() }, t('printL'))),
      h('h2', { tabindex: '-1', id: 'client-title' }, h('bdi', null, clientName(v, p.email))),
      h('p', { class: 'cmeta', dir: 'ltr' }, [p.email, v.phone, it.ref].filter(Boolean).join(' · ')),
      h('p', { class: 'cmeta' }, (p.status === 'deactivated' ? t('stDeactivated') + ' · ' : '') + (it.submitted_at ? t('stSubmitted') + ': ' + fmtWhen(it.submitted_at) + ' · ' : t('stDraft') + ' · ') + t('updatedL') + ': ' + fmtWhen(it.updated_at)),
      v.notes ? h('section', { class: 'ans-sec notes' }, h('h3', null, t('notesL')), h('p', { class: 'prewrap', dir: 'auto' }, v.notes)) : null,
      h('section', { class: 'ans-sec' }, h('h3', null, t('filesL') + ' (' + files.length + ')'),
        files.length ? h('ul', { class: 'files' }, files.map((f) => h('li', null, h('span', { class: 'fname' }, h('bdi', null, f.name)), h('span', { class: 'fsize', dir: 'ltr' }, fmtBytes(f.size) + ' · ' + fmtWhen(f.created_at)),
          h('button', { type: 'button', class: 'btn link', onclick: () => openStored(f.path) }, t('openFile'))))) : h('p', { class: 'help' }, t('noFiles'))),
      h('h3', { class: 'ans-head' }, t('answersL')), ...secs));
  }

  // ---------- boot ----------
  async function boot() {
    if (ACCT) { await bootAccount(); bindLang(); return; }
    const m = STATIC ? null : LINK_RE.exec(location.hash || '');
    const sess = STATIC ? null : store.get('iq-intake-session', sessionStorage);
    const sent = STATIC ? store.get(SEND_KEY, sessionStorage) : null;
    if (sent && sent.ref && loadDraft()) {
      state.ref = sent.ref; state.view = 'send'; render();
    } else if (m || (sess && sess.ref && !DEMO)) {
      state.ref = m ? m[1] : sess.ref; state.token = m ? m[2] : sess.token; state.view = 'docs';
      const d = store.get(draftKey()); if (d && d.lang === 'en') state.lang = 'en';
      try {
        const r = await fetch('api/upload/' + encodeURIComponent(state.ref), { headers: { 'X-Upload-Token': state.token } });
        const res = await r.json();
        if (!r.ok || !res.ok) throw new Error('bad');
        state.uploaded = res.files || [];
        store.set('iq-intake-session', { ref: state.ref, token: state.token }, sessionStorage);
      } catch (e) {
        store.del('iq-intake-session', sessionStorage);
        renderChrome();
        $('steps').hidden = true;
        $('main').replaceChildren(h('p', { class: 'form-msg bad' }, t('linkInvalid')));
        return;
      }
      render();
    } else {
      render(loadDraft());
    }
    bindLang();
  }
  function bindLang() {
    $('lang-btn').addEventListener('click', () => {
      state.lang = state.lang === 'ar' ? 'en' : 'ar';
      store.set('iq-lang', state.lang);
      if (Object.keys(state.errors).length) state.errors = validateAll();
      const y = window.scrollY;
      render(false); window.scrollTo({ top: y });
      if (state.view === 'info') saveDraftSoon();
    });
  }
  boot();
})();
