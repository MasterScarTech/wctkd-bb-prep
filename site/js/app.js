/* Black Belt Prep: shell, Dan-tab boards, summary, archive, student detail. */
(function () {
  const { h, todayYMD, ageOn, fmtDay, fmtDateTime, toast, STAGES, DANS, UNIFORM_SIZES } = window.BP_UI;
  const S = window.BP_STORE, A = window.BP_AUTH, D = window.BP_DRAG;
  const root = document.getElementById('app');

  // view: 'board' | 'summary' | 'archive'
  const ui = { view: 'board', dan: S.savedDan(), search: '', drawerId: null, modal: null, pending: {}, otherPartner: {}, summaryDan: null, archiveDan: 'all' };

  const tab = (dan) => S.state.tabs[dan] || { dan, label: dan + ' Dan', entry_rank: 'Initial', form1: 'Form 1', form2: 'Form 2', form3: 'Form 3' };
  const danLabel = (dan) => tab(dan).label;
  function stageLabel(stage, dan) {
    if (stage === 'initial') return tab(dan).entry_rank;
    const s = STAGES.find((x) => x.id === stage);
    return s ? s.label : stage;
  }
  const CHECKS = (dan) => [
    { key: 'form1', label: tab(dan).form1 },
    { key: 'form2', label: tab(dan).form2 },
    { key: 'form3', label: tab(dan).form3 },
    { key: 'board_breaking', label: 'Board Breaking' },
    { key: 'self_defense', label: 'Self-Defense' },
  ];
  const doneCount = (s) => CHECKS(s.dan).filter((c) => s[c.key]).length;
  const formsCount = (s) => ['form1', 'form2', 'form3'].filter((k) => s[k]).length;
  const active = () => S.state.students.filter((s) => !s.archived);
  const matches = (s, q) => !q || s.student_name.toLowerCase().includes(q.toLowerCase());
  function ageText(s) { const a = ageOn(s.birthdate); return a == null ? 'Age —' : 'Age ' + a; }

  function errMsg(e) {
    const m = (e && e.message) || String(e || 'Something went wrong');
    if (/row-level security|42501|permission/i.test(m)) return 'You do not have access to that school.';
    if (/uniform_size|belt_size/i.test(m)) return 'Sizes must be 0–8.';
    return m;
  }

  let busy = false;
  async function save(fn, okMsg) {
    if (busy) return;
    busy = true;
    try { await fn(); if (okMsg) toast(okMsg); } catch (e) { toast(errMsg(e), 'bad'); }
    finally { busy = false; render(); }
  }
  // Autosave one field; no global lock so quick checkbox taps all land.
  async function patch(id, p, okMsg) {
    const st = S.student(id);
    const before = st ? Object.assign({}, st) : null;
    if (st) Object.assign(st, p); // optimistic
    ui.pending[id] = (ui.pending[id] || 0) + 1;
    render();
    try { await S.update(id, p); if (okMsg) toast(okMsg); }
    catch (e) {
      const i = S.state.students.findIndex((x) => x.id === id);
      if (i >= 0 && before) S.state.students[i] = before;
      toast('Not saved: ' + errMsg(e), 'bad');
    } finally {
      ui.pending[id] -= 1; if (!ui.pending[id]) delete ui.pending[id];
      render();
    }
  }

  /* ---------- shell ---------- */
  function topbar() {
    return h('header.topbar',
      h('div.brand', h('img', { src: 'assets/logo.png', alt: '' }),
        h('div', h('strong', 'Black Belt Prep'), h('small', 'World Class Tae Kwon Do'))),
      h('div.top-right',
        h('div.switch#school-switch', { role: 'group', 'aria-label': 'School' },
          S.state.schools.map((sc) => h('button', {
            type: 'button', class: sc === S.state.school ? 'on' : '', 'data-school': sc,
            onclick: () => save(() => S.setSchool(sc)),
          }, sc))),
        h('button.btn.primary.small#add-student-btn', { type: 'button', onclick: openAdd }, 'Add student'),
        h('button.btn.ghost-light.small#signout-btn', { type: 'button', onclick: () => A.signOut() }, 'Sign out')));
  }

  function tabs() {
    const counts = {};
    active().forEach((s) => { counts[s.dan] = (counts[s.dan] || 0) + 1; });
    const t = (id, label, on, onclick, count) => h('button.tab' + (on ? '.on' : ''), { type: 'button', 'data-view': id, onclick },
      label, count != null ? h('span.tab-count', String(count)) : null);
    return h('nav.tabs',
      DANS.map((d) => t('dan' + d, danLabel(d), ui.view === 'board' && ui.dan === d,
        () => { ui.view = 'board'; ui.dan = d; S.rememberDan(d); ui.search = ''; render(); }, counts[d] || 0)),
      t('summary', 'Summary', ui.view === 'summary', () => { ui.view = 'summary'; ui.summaryDan = ui.summaryDan || 'all'; render(); }),
      t('archive', 'Archived', ui.view === 'archive', () => { ui.view = 'archive'; ui.search = ''; render(); }));
  }

  /* ---------- card ---------- */
  function checksEl(s, prefix) {
    return h('div.checks', { 'data-nodrag': '' }, CHECKS(s.dan).map((c) => h('label.check' + (s[c.key] ? '.on' : ''), {
      'data-key': c.key, onclick: (e) => e.stopPropagation(),
    }, h('input', {
      type: 'checkbox', checked: !!s[c.key], id: prefix ? prefix + '-' + c.key : null,
      'aria-label': c.label + ' for ' + s.student_name,
      onchange: (e) => patch(s.id, { [c.key]: e.target.checked }),
    }), h('span', c.label))));
  }

  const sizeOpts = (v) => [h('option', { value: '', selected: v == null }, '—')].concat(UNIFORM_SIZES.map((n) => h('option', { value: String(n), selected: v === n }, String(n))));
  const stop = (e) => e.stopPropagation();
  function miniCheck(s, key, label) {
    return h('label.mini-check' + (s[key] ? '.on' : ''), { 'data-key': key, onclick: stop },
      h('input', { type: 'checkbox', checked: !!s[key], 'aria-label': label + ' for ' + s.student_name, onchange: (e) => patch(s.id, { [key]: e.target.checked }) }),
      h('span', label));
  }
  function miniText(s, key, label, ph) {
    return h('label.mini-field', { 'data-key': key, onclick: stop }, h('span', label),
      h('input', { value: s[key] || '', placeholder: ph || '', 'aria-label': label + ' for ' + s.student_name, onchange: (e) => patch(s.id, { [key]: e.target.value.trim() }) }));
  }
  function miniSize(s, key, label) {
    return h('label.mini-field.sz', { 'data-key': key, onclick: stop }, h('span', label),
      h('select', { 'aria-label': label + ' for ' + s.student_name, onchange: (e) => patch(s.id, { [key]: e.target.value === '' ? null : +e.target.value }) }, sizeOpts(s[key])));
  }
  function itemsEl(s) {
    return h('div.items', { 'data-nodrag': '' },
      h('div.row2', miniCheck(s, 'fee_paid', 'Fee'), miniCheck(s, 'photo_taken', 'Photo')),
      miniText(s, 'cert_name', 'Cert.', 'Name on certificate'),
      miniText(s, 'belt_name', 'Belt', 'Name on belt'),
      miniText(s, 'extras_ordered', 'Extras', 'Extras ordered'),
      h('div.row2', miniSize(s, 'uniform_size', 'Uniform'), miniSize(s, 'belt_size', 'Belt size')));
  }
  function partnerCandidates(s) {
    return active().filter((x) => x.school === s.school && x.dan === s.dan && x.stage === 'prep' && x.id !== s.id)
      .sort((a, b) => a.student_name.localeCompare(b.student_name));
  }
  function partnerEl(s) {
    const cands = partnerCandidates(s);
    const linked = s.partner_student_id ? S.student(s.partner_student_id) : null;
    const linkedOk = linked && cands.some((x) => x.id === linked.id);
    const gone = !!s.partner_student_id && !linkedOk && !!s.partner_name; // partner left Prep or was archived
    const isOther = !gone && (!!ui.otherPartner[s.id] || (!s.partner_student_id && !!s.partner_name));
    const val = gone ? 'gone' : isOther ? 'other' : (linkedOk ? linked.id : '');
    const sel = h('select', { 'aria-label': 'Partner for ' + s.student_name, onchange: (e) => {
      const v = e.target.value;
      if (v === 'gone') return;
      if (v === 'other') { ui.otherPartner[s.id] = true; patch(s.id, { partner_student_id: null, partner_name: '' }); }
      else if (v === '') { delete ui.otherPartner[s.id]; patch(s.id, { partner_student_id: null, partner_name: '' }); }
      else { delete ui.otherPartner[s.id]; const p = S.student(v); patch(s.id, { partner_student_id: v, partner_name: p ? p.student_name : '' }); }
    } },
      h('option', { value: '', selected: val === '' }, 'Pick a partner…'),
      gone ? h('option', { value: 'gone', selected: true }, s.partner_name + ' (not in Prep)') : null,
      cands.map((x) => h('option', { value: x.id, selected: val === x.id }, x.student_name)),
      h('option', { value: 'other', selected: val === 'other' }, 'Other…'));
    return h('div.partner', { 'data-nodrag': '' },
      h('label.mini-field', { 'data-key': 'partner', onclick: stop }, h('span', 'Partner'), sel),
      isOther ? h('label.mini-field', { 'data-key': 'partner_name', onclick: stop }, h('span', 'Name'),
        h('input', { value: s.partner_name || '', placeholder: 'Type partner name', 'aria-label': 'Other partner name for ' + s.student_name,
          onchange: (e) => patch(s.id, { partner_student_id: null, partner_name: e.target.value.trim() }) })) : null);
  }
  function testedEl(s) {
    return h('div.tested-sum',
      h('span', doneCount(s) + '/5 done'),
      s.uniform_size != null ? h('span', 'Uniform ' + s.uniform_size) : null,
      s.belt_size != null ? h('span', 'Belt ' + s.belt_size) : null,
      s.partner_name ? h('span', 'Partner: ' + s.partner_name) : null);
  }

  function cardEl(s) {
    const n = doneCount(s);
    let body;
    if (s.stage === 'candidate') body = itemsEl(s);
    else if (s.stage === 'prep') body = [partnerEl(s), itemsEl(s)];
    else if (s.stage === 'tested') body = testedEl(s);
    else body = checksEl(s);
    const card = h('div.card' + (s.id === ui.drawerId ? '.selected' : '') + (ui.pending[s.id] ? '.pending' : ''), {
      role: 'button', tabindex: '0', 'data-student': s.id, 'data-stage': s.stage,
      title: 'Drag to move · click to open',
      'aria-label': s.student_name + ', ' + stageLabel(s.stage, s.dan) + '. Open for notes and items.',
      onclick: (e) => { if (D.justDropped() || e.target.closest('.checks, .items, .partner')) return; openDrawer(s.id); },
      onkeydown: (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); openDrawer(s.id); } },
    },
      h('div.card-top', h('h3', s.student_name), h('span.age', ageText(s))),
      h('div.meta',
        h('span.tested', 'Tested ' + fmtDay(s.entered_on)),
        s.stage === 'initial' || s.stage === 'maintenance' ? h('span.chip' + (n === 5 ? '.done' : ''), n + '/5') : null,
        s.eligible_test_date ? h('span.chip.elig', 'Elig ' + fmtDay(s.eligible_test_date)) : null,
        s.source === 'spark' ? h('span.chip.source', 'Spark') : null),
      body);
    D.attach(card, s.id, s.stage, { onDrop, onEnd: () => { if (renderDeferred) setTimeout(render, 0); } });
    return card;
  }

  function onDrop(id, stage) {
    const s = S.student(id);
    if (!s || s.archived || stage === s.stage) return;
    patch(id, { stage }, 'Moved ' + s.student_name + ' to ' + stageLabel(stage, s.dan));
  }

  /* ---------- board ---------- */
  function renderBoard() {
    const dan = ui.dan;
    const list = active().filter((s) => s.dan === dan);
    const shown = list.filter((s) => matches(s, ui.search.trim()));
    const cols = STAGES.map((st) => {
      const items = shown.filter((s) => s.stage === st.id);
      const head = h('div.col-head', h('h2', stageLabel(st.id, dan)), h('span.count', String(items.length)));
      const extra = st.id === 'tested' && items.length
        ? h('button.btn.small.quiet.archive-all#archive-all-tested', { type: 'button', 'data-nodrag': '', onclick: () => openArchiveAll(dan) }, 'Archive all in Tested')
        : null;
      return h('section.col' + (st.id === 'tested' ? '.tested' : '') + (st.id === 'initial' ? '.initial' : ''), { 'data-stage': st.id },
        head, st.hint ? h('div.col-hint', st.hint) : null, extra,
        h('div.drop-label', { 'aria-hidden': 'true' }, 'Drop here'),
        items.map(cardEl),
        !items.length ? h('div.col-empty', 'No students') : null);
    });
    const t = tab(dan);
    return h('div#page',
      h('div.toolbar',
        h('div',
          h('h2.board-title', danLabel(dan) + ' · ' + S.state.school),
          h('div.stats',
            h('span', h('b', String(list.length)), ' on the board'),
            h('span', h('b', String(list.filter((s) => s.stage === 'candidate' || s.stage === 'prep').length)), ' candidate or prep'),
            h('span', 'Forms: ' + [t.form1, t.form2, t.form3].join(' · ')),
            S.state.isOwner ? h('button.btn.link.small#edit-forms-btn', { type: 'button', onclick: () => openForms(dan) }, 'Rename forms') : null)),
        h('div.board-tools',
          h('span.drag-hint', 'Grab a card and drop it on any stage'),
          h('input.search#board-search', { type: 'search', placeholder: 'Search students', value: ui.search,
            oninput: (e) => { ui.search = e.target.value; render(); } }))),
      h('div.board-wrap', h('div.board#prep-board', { 'data-dan': String(dan) }, cols)));
  }

  /* ---------- summary ---------- */
  const yes = (v) => v ? h('span.yes', '✓') : h('span.no', '—');
  function renderSummary() {
    const f = ui.summaryDan || 'all';
    const rows = active().filter((s) => s.stage === 'prep' && (f === 'all' || s.dan === +f))
      .sort((a, b) => a.dan - b.dan || a.student_name.localeCompare(b.student_name));
    const missing = {
      fee: rows.filter((s) => !s.fee_paid).length,
      size: rows.filter((s) => s.uniform_size == null).length,
      cert: rows.filter((s) => !s.cert_name).length,
      belt: rows.filter((s) => !s.belt_name).length,
      photo: rows.filter((s) => !s.photo_taken).length,
    };
    const sel = h('select#summary-dan', { onchange: (e) => { ui.summaryDan = e.target.value; render(); } },
      h('option', { value: 'all', selected: f === 'all' }, 'All Dan tabs'),
      DANS.map((d) => h('option', { value: String(d), selected: f === String(d) }, danLabel(d))));
    return h('div#page',
      h('div.page-head',
        h('div', h('h2', 'Summary · ' + S.state.school), h('p', 'Students in the Prep Class phase across the 1st–4th Dan tabs. Click a name to open the card.')),
        h('div.field.inline', h('label', { for: 'summary-dan' }, 'Show'), sel)),
      h('div.missing#summary-missing',
        h('span', h('b', String(rows.length)), ' in Prep Class'),
        h('span', h('b', String(missing.fee)), ' fee not paid'),
        h('span', h('b', String(missing.size)), ' no uniform size'),
        h('span', h('b', String(missing.cert)), ' no certificate name'),
        h('span', h('b', String(missing.belt)), ' no belt name'),
        h('span', h('b', String(missing.photo)), ' photo not taken')),
      rows.length ? h('div.table-wrap', h('table.list.summary#summary-table',
        h('thead', h('tr', ['Student', 'Dan', 'Partner', 'Age', 'Eligible date', 'Forms', 'Breaking', 'Self-def.', 'Fee', 'Uniform', 'Belt size', 'Name on certificate', 'Name on belt', 'Photo', 'Extras ordered'].map((x) => h('th', x)))),
        h('tbody', rows.map((s) => h('tr', { 'data-student': s.id },
          h('td.who', h('button.btn.link', { type: 'button', onclick: () => openDrawer(s.id) }, s.student_name)),
          h('td', danLabel(s.dan)),
          h('td.partner', s.partner_name || '—'),
          h('td', ageOn(s.birthdate) ?? '—'),
          h('td', s.eligible_test_date ? fmtDay(s.eligible_test_date) : '—'),
          h('td', formsCount(s) + '/3'),
          h('td', yes(s.board_breaking)), h('td', yes(s.self_defense)), h('td.fee', yes(s.fee_paid)),
          h('td.size', s.uniform_size == null ? '—' : String(s.uniform_size)),
          h('td.bsize', s.belt_size == null ? '—' : String(s.belt_size)),
          h('td.cert', s.cert_name || '—'), h('td.belt', s.belt_name || '—'),
          h('td.photo', yes(s.photo_taken)), h('td.extras', s.extras_ordered || '—')))))) 
        : h('div.empty-state', 'No students in the Prep Class phase yet.'));
  }

  /* ---------- archive ---------- */
  function renderArchive() {
    const f = ui.archiveDan;
    const q = ui.search.trim();
    const rows = S.state.students.filter((s) => s.archived && (f === 'all' || s.dan === +f) && matches(s, q))
      .sort((a, b) => (b.archived_at || '').localeCompare(a.archived_at || ''));
    return h('div#page',
      h('div.page-head',
        h('div', h('h2', 'Archived · ' + S.state.school), h('p', 'Students who went through the funnel, kept for records. Restore puts a card back on its Dan board in the stage it left.')),
        h('div.board-tools',
          h('select#archive-dan', { onchange: (e) => { ui.archiveDan = e.target.value; render(); } },
            h('option', { value: 'all', selected: f === 'all' }, 'All Dan tabs'),
            DANS.map((d) => h('option', { value: String(d), selected: f === String(d) }, danLabel(d)))),
          h('input.search#archive-search', { type: 'search', placeholder: 'Search archived', value: ui.search,
            oninput: (e) => { ui.search = e.target.value; render(); } }))),
      rows.length ? h('div.table-wrap', h('table.list#archive-table',
        h('thead', h('tr', ['Student', 'Dan', 'Last stage', 'Entered', 'Archived', 'By', ''].map((x) => h('th', x)))),
        h('tbody', rows.map((s) => h('tr', { 'data-student': s.id },
          h('td.who', h('button.btn.link', { type: 'button', onclick: () => openDrawer(s.id) }, s.student_name)),
          h('td', danLabel(s.dan)), h('td', stageLabel(s.stage, s.dan)), h('td', fmtDay(s.entered_on)),
          h('td.muted', s.archived_at ? fmtDateTime(s.archived_at) : '—'), h('td.muted', s.archived_by_name || '—'),
          h('td', h('button.btn.quiet.small.restore-btn', { type: 'button', onclick: () => save(() => S.update(s.id, { archived: false }), 'Restored ' + s.student_name) }, 'Restore')))))))
        : h('div.empty-state', 'No archived students' + (q ? ' match that search.' : ' here yet.')));
  }

  /* ---------- drawer ---------- */
  async function openDrawer(id) {
    ui.drawerId = id;
    render();
    try { await S.loadNotes(id); } catch (e) { toast(errMsg(e), 'bad'); }
    render();
  }
  function closeOverlays() { ui.drawerId = null; ui.modal = null; render(); }

  function field(label, input, cls) { return h('div.field' + (cls ? '.' + cls : ''), h('label', { for: input.id }, label), input); }
  function textAuto(id, s, key, ph) {
    return h('input#' + id, { value: s[key] || '', placeholder: ph || '', onchange: (e) => patch(s.id, { [key]: e.target.value.trim() }, 'Saved') });
  }
  function dateAuto(id, s, key, required) {
    return h('input#' + id, { type: 'date', value: s[key] || '', onchange: (e) => {
      if (required && !e.target.value) { toast('This date is required.', 'bad'); render(); return; }
      patch(s.id, { [key]: e.target.value || null }, 'Saved');
    } });
  }
  function boxAuto(id, s, key, label) {
    return h('label.check.big' + (s[key] ? '.on' : ''), h('input#' + id, { type: 'checkbox', checked: !!s[key], onchange: (e) => patch(s.id, { [key]: e.target.checked }, 'Saved') }), h('span', label));
  }

  function drawer(s) {
    const notes = S.state.notes[s.id];
    const composer = h('textarea.composer#note-text', { placeholder: 'Add a note…', rows: 3 });
    const stageSel = h('select#d-stage', { onchange: (e) => patch(s.id, { stage: e.target.value }, 'Moved to ' + stageLabel(e.target.value, s.dan)) },
      STAGES.map((st) => h('option', { value: st.id, selected: st.id === s.stage }, stageLabel(st.id, s.dan))));
    const danSel = h('select#d-dan', { onchange: (e) => { const d = +e.target.value; patch(s.id, { dan: d }, 'Moved to the ' + danLabel(d) + ' tab'); } },
      DANS.map((d) => h('option', { value: String(d), selected: d === s.dan }, danLabel(d))));
    const size = h('select#d-size', { onchange: (e) => patch(s.id, { uniform_size: e.target.value === '' ? null : +e.target.value }, 'Saved') },
      h('option', { value: '', selected: s.uniform_size == null }, '—'),
      UNIFORM_SIZES.map((n) => h('option', { value: String(n), selected: s.uniform_size === n }, String(n))));
    const beltSize = h('select#d-belt-size', { onchange: (e) => patch(s.id, { belt_size: e.target.value === '' ? null : +e.target.value }, 'Saved') },
      h('option', { value: '', selected: s.belt_size == null }, '—'),
      UNIFORM_SIZES.map((n) => h('option', { value: String(n), selected: s.belt_size === n }, String(n))));
    const age = ageOn(s.birthdate);
    return h('aside.drawer#student-drawer', { 'aria-label': s.student_name },
      h('div.drawer-head',
        h('div.kicker', s.school + ' · ' + danLabel(s.dan) + (s.source === 'spark' ? ' · from Spark' : '')),
        h('h2', s.student_name),
        h('div.sub', (age == null ? 'Age —' : 'Age ' + age) + ' · ' + 'Tested ' + fmtDay(s.entered_on)),
        h('div.stage-pill', stageLabel(s.stage, s.dan)),
        s.archived ? h('div.muted.small', 'Archived ' + fmtDateTime(s.archived_at) + (s.archived_by_name ? ' by ' + s.archived_by_name : '')) : null,
        h('button.close-x', { type: 'button', 'aria-label': 'Close', onclick: closeOverlays }, '×')),
      h('div.drawer-body',
        h('section.sec',
          h('h3', 'Eligible testing date'),
          h('div.fields', field('Eligible to test on', dateAuto('d-eligible', s, 'eligible_test_date'), 'wide'))),
        h('section.sec',
          h('h3', 'Requirements'),
          h('div.checks.drawer-checks', CHECKS(s.dan).map((c) => boxAuto('d-' + c.key, s, c.key, c.label)))),
        h('section.sec#items-needed',
          h('h3', 'Items needed'),
          h('div.fields',
            h('div.field', boxAuto('d-fee', s, 'fee_paid', 'Fee paid')),
            h('div.field', boxAuto('d-photo', s, 'photo_taken', 'Photo taken')),
            field('Uniform size', size),
            field('Belt size', beltSize),
            field('Name on certificate', textAuto('d-cert', s, 'cert_name', 'As it should print')),
            field('Name on belt', textAuto('d-belt', s, 'belt_name', 'Embroidery')),
            field('Extras ordered', textAuto('d-extras', s, 'extras_ordered', 'e.g. extra patch, frame'), 'wide'))),
        h('section.sec.notes#notes',
          h('h3', 'Notes'),
          composer,
          h('div', { style: 'margin:8px 0 12px' }, h('button.btn.small.primary#add-note-btn', { type: 'button', onclick: () => {
            const t = composer.value.trim(); if (!t) return;
            save(async () => { await S.addNote(s.id, t); ui.clearNote = true; }, 'Note saved');
          } }, 'Add note')),
          h('div.history#note-history', notes == null ? h('p.muted', 'Loading notes…')
            : notes.length ? notes.map((n) => h('div.entry' + (n.kind === 'system' ? '.system' : ''),
              h('div.when', fmtDateTime(n.created_at) + (n.created_by_name ? ' · ' + n.created_by_name : '')),
              h('div', n.body)))
            : h('p.muted', 'No notes yet.'))),
        h('section.sec#basic-info',
          h('h3', 'Basic info'),
          h('div.fields',
            field('Name', textAuto('d-name', s, 'student_name'), 'wide'),
            field('Birthdate', dateAuto('d-birth', s, 'birthdate')),
            field('Entered / tested', dateAuto('d-entered', s, 'entered_on', true)),
            field('Stage', stageSel),
            field('Dan tab', danSel)))),
      h('div.actions',
        s.archived
          ? h('button.btn.small#restore-btn', { type: 'button', onclick: () => save(() => S.update(s.id, { archived: false }), 'Restored to the board') }, 'Restore')
          : h('button.btn.quiet.small#archive-btn', { type: 'button', onclick: () => save(async () => { await S.update(s.id, { archived: true }); ui.drawerId = null; }, 'Archived ' + s.student_name) }, 'Archive'),
        h('span.muted.small.autosave', 'Changes save automatically'),
        h('button.btn.ghost.small', { type: 'button', onclick: closeOverlays }, 'Close')));
  }

  /* ---------- modals ---------- */
  function openAdd() { ui.modal = { type: 'add' }; render(); document.getElementById('add-name')?.focus(); }
  function openArchiveAll(dan) { ui.modal = { type: 'archiveAll', dan }; render(); }
  function openForms(dan) { ui.modal = { type: 'forms', dan }; render(); }

  function addModal() {
    const name = h('input#add-name', { required: true, placeholder: 'First and last name' });
    const birth = h('input#add-birth', { type: 'date' });
    const school = h('select#add-school', S.state.schools.map((sc) => h('option', { value: sc, selected: sc === S.state.school }, sc)));
    const dan = h('select#add-dan', DANS.map((d) => h('option', { value: String(d), selected: d === ui.dan }, danLabel(d) + ' (from ' + tab(d).entry_rank + ')')));
    const entered = h('input#add-entered', { type: 'date', value: todayYMD() });
    const note = h('textarea#add-note', { placeholder: 'Optional note' });
    const err = h('p.error#add-error', { role: 'alert' });
    return h('div.modal#add-modal', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'add-title' },
      h('h2#add-title', 'Add student'),
      h('p.hint', 'Starts in the first stage of the Dan tab you pick. Spark adds students automatically once the webhook is set up.'),
      h('div.fields',
        field('Student name', name, 'wide'), field('Birthdate', birth), field('Entered / tested', entered),
        field('School', school), field('Dan tab', dan), field('Notes', note, 'wide')),
      err,
      h('div.actions',
        h('button.btn.ghost.small', { type: 'button', onclick: closeOverlays }, 'Cancel'),
        h('button.btn.primary.small#add-save', { type: 'button', onclick: () => {
          if (!name.value.trim()) { err.textContent = 'Student name is required.'; return; }
          if (!entered.value) { err.textContent = 'Entered / tested date is required.'; return; }
          save(async () => {
            const row = await S.addStudent({ student_name: name.value, birthdate: birth.value, school: school.value, dan: dan.value, entered_on: entered.value, note: note.value });
            ui.modal = null; ui.view = 'board'; ui.dan = row.dan; S.rememberDan(row.dan);
            if (row.school !== S.state.school) await S.setSchool(row.school);
          }, 'Added ' + name.value.trim());
        } }, 'Add student')));
  }

  function archiveAllModal() {
    const dan = ui.modal.dan;
    const n = active().filter((s) => s.dan === dan && s.stage === 'tested').length;
    return h('div.modal#archive-all-modal', { role: 'dialog', 'aria-modal': 'true' },
      h('h2', 'Archive all in Tested?'),
      h('p.hint', 'Moves ' + n + ' ' + (n === 1 ? 'student' : 'students') + ' from ' + danLabel(dan) + ' · Tested at ' + S.state.school + ' to Archived for record keeping. You can restore any of them later.'),
      h('div.actions',
        h('button.btn.ghost.small', { type: 'button', onclick: closeOverlays }, 'Cancel'),
        h('button.btn.primary.small#archive-all-confirm', { type: 'button', onclick: () => save(async () => {
          const k = await S.archiveAllTested(dan); ui.modal = null; toast('Archived ' + k + ' from Tested');
        }) }, 'Archive ' + n)));
  }

  function formsModal() {
    const dan = ui.modal.dan, t = tab(dan);
    const ins = [1, 2, 3].map((i) => h('input#form-name-' + i, { value: t['form' + i] }));
    return h('div.modal#forms-modal', { role: 'dialog', 'aria-modal': 'true' },
      h('h2', 'Form names · ' + danLabel(dan)),
      h('p.hint', 'Renames the three form checkboxes for this Dan tab at both schools. Existing checkmarks stay with their position.'),
      h('div.fields', ins.map((x, i) => field('Form ' + (i + 1), x, 'wide'))),
      h('div.actions',
        h('button.btn.ghost.small', { type: 'button', onclick: closeOverlays }, 'Cancel'),
        h('button.btn.primary.small#forms-save', { type: 'button', onclick: () => {
          const v = ins.map((x) => x.value.trim());
          if (v.some((x) => !x)) { toast('Each form needs a name.', 'bad'); return; }
          save(async () => { await S.saveForms(dan, v); ui.modal = null; }, 'Form names saved');
        } }, 'Save')));
  }

  function modalRoot() {
    if (!ui.modal) return null;
    if (ui.modal.type === 'add') return addModal();
    if (ui.modal.type === 'archiveAll') return archiveAllModal();
    if (ui.modal.type === 'forms') return formsModal();
    return null;
  }

  /* ---------- render ---------- */
  let renderDeferred = false;
  function render() {
    if (D.active()) { renderDeferred = true; return; }
    renderDeferred = false;
    if (!S.state.loaded) { root.replaceChildren(h('main.auth', h('p.muted', 'Loading…'))); return; }
    // keep focus + drawer scroll across re-renders (fields autosave and re-render)
    const fe = document.activeElement;
    const focusId = fe && fe.id;
    const typing = fe && fe.id && (fe.tagName === 'TEXTAREA' || (fe.tagName === 'INPUT' && /^(text|search|)$/.test(fe.type))) ? { v: fe.value, a: fe.selectionStart, b: fe.selectionEnd } : null;
    const oldNote = document.getElementById('note-text');
    const noteDraft = oldNote ? { id: ui.drawerId, v: oldNote.value } : null;
    const bodyEl = document.querySelector('.drawer-body');
    const scroll = bodyEl ? bodyEl.scrollTop : 0;
    const boardWrap = document.querySelector('.board-wrap');
    const bscroll = boardWrap ? boardWrap.scrollLeft : 0;
    const st = ui.drawerId ? S.student(ui.drawerId) : null;
    if (ui.drawerId && !st) ui.drawerId = null;
    const modal = modalRoot();
    const overlay = (st || modal) ? h('div.overlay' + (modal ? '.center' : ''), {
      onclick: (e) => { if (e.target === e.currentTarget) closeOverlays(); },
    }, modal || drawer(st)) : null;
    const page = ui.view === 'summary' ? renderSummary() : ui.view === 'archive' ? renderArchive() : renderBoard();
    document.body.classList.toggle('noscroll', !!overlay);
    root.replaceChildren(...[topbar(), tabs(), page, overlay].filter(Boolean));
    const nb = document.querySelector('.drawer-body'); if (nb) nb.scrollTop = scroll;
    const nw = document.querySelector('.board-wrap'); if (nw) nw.scrollLeft = bscroll;
    const nn = document.getElementById('note-text');
    if (nn && noteDraft && noteDraft.id === ui.drawerId && !ui.clearNote) nn.value = noteDraft.v;
    ui.clearNote = false;
    if (focusId) {
      const el = document.getElementById(focusId);
      if (el && el !== document.activeElement) try { el.focus({ preventScroll: true }); } catch (e) {}
      if (el && typing && focusId !== 'note-text' && el.value !== typing.v) { el.value = typing.v; try { el.setSelectionRange(typing.a, typing.b); } catch (e) {} }
    }
  }

  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && (ui.drawerId || ui.modal) && !D.active()) closeOverlays(); });

  async function boot() {
    root.replaceChildren(h('main.auth', h('p.muted', 'Loading…')));
    try {
      await A.gate(root);
      await S.loadSession();
      await S.loadSchool();
      A.touch();
      render();
    } catch (e) {
      root.replaceChildren(h('main.auth', h('p.error', 'Could not load Black Belt Prep.'),
        h('button.btn.primary', { type: 'button', onclick: () => location.reload() }, 'Try again')));
    }
  }

  window.BP_APP = { render, openDrawer, ui };
  boot();
})();
