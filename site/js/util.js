/* DOM, Chicago dates, and shared constants for the Black Belt Prep app. */
(function () {
  const TZ = () => window.BP_CONFIG.TIMEZONE;

  function h(sel, attrs, ...kids) {
    const m = sel.match(/^([a-z0-9]*)((?:[.#][\w-]+)*)$/i);
    const el = document.createElement(m[1] || 'div');
    (m[2].match(/[.#][\w-]+/g) || []).forEach((t) => { if (t[0] === '.') el.classList.add(t.slice(1)); else el.id = t.slice(1); });
    if (attrs && (typeof attrs !== 'object' || attrs.nodeType || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k === 'class') v.split(' ').filter(Boolean).forEach((c) => el.classList.add(c));
      else if (k === 'value') el.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'hidden') { if (v) el[k] = true; }
      else el.setAttribute(k, v === true ? '' : v);
    }
    const add = (k) => { if (k == null || k === false) return; if (Array.isArray(k)) k.forEach(add); else el.append(k.nodeType ? k : document.createTextNode(String(k))); };
    kids.forEach(add);
    return el;
  }

  function chicagoParts(date) {
    const f = new Intl.DateTimeFormat('en-US', {
      timeZone: TZ(), year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    });
    const p = {};
    for (const { type, value } of f.formatToParts(date)) p[type] = value;
    return p;
  }
  function todayYMD() { const p = chicagoParts(new Date()); return `${p.year}-${p.month}-${p.day}`; }

  // Whole years between a YYYY-MM-DD birthdate and today in Chicago (exact birthday, no rounding).
  function ageOn(birth, today) {
    if (!birth) return null;
    const [by, bm, bd] = birth.split('-').map(Number);
    const [ty, tm, td] = (today || todayYMD()).split('-').map(Number);
    let a = ty - by;
    if (tm < bm || (tm === bm && td < bd)) a -= 1;
    return a >= 0 ? a : null;
  }

  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmtDay(d, withYear = true) {
    if (!d) return '';
    const [y, m, dd] = d.split('-').map(Number);
    return MON[m - 1] + ' ' + dd + (withYear ? ', ' + y : '');
  }
  function fmtDateTime(iso) {
    if (!iso) return '';
    return new Intl.DateTimeFormat('en-US', {
      timeZone: TZ(), month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
    }).format(new Date(iso)) + ' CT';
  }

  function toast(msg, kind) {
    let box = document.getElementById('toasts');
    if (!box) { box = h('div#toasts', { role: 'status', 'aria-live': 'polite' }); document.body.append(box); }
    const t = h('div.toast' + (kind ? '.' + kind : ''), msg); box.append(t);
    setTimeout(() => t.remove(), kind === 'bad' ? 7000 : 3000);
  }

  const STAGES = [
    { id: 'initial', label: null },               // label comes from the Dan tab (entry rank)
    { id: 'maintenance', label: 'Eligible for Maintenance Testing', hint: 'Practice test to move from their rank to candidate' },
    { id: 'candidate', label: 'Candidate' },
    { id: 'prep', label: 'Prep Class' },
    { id: 'tested', label: 'Tested' },
  ];
  const DANS = [1, 2, 3, 4];
  const SCHOOLS = ['Inverness', 'Hoover'];
  const UNIFORM_SIZES = [0, 1, 2, 3, 4, 5, 6, 7, 8];

  window.BP_UI = { h, chicagoParts, todayYMD, ageOn, fmtDay, fmtDateTime, toast, STAGES, DANS, SCHOOLS, UNIFORM_SIZES };
})();
