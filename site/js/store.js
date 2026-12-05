/* Data layer: one Supabase project; RLS on bbprep_* decides what each login can see and change. */
(function () {
  const C = window.BP_CONFIG;
  const sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY);
  const SCHOOL_KEY = 'wctkd-bbprep-school';
  const DAN_KEY = 'wctkd-bbprep-dan';

  const state = {
    loaded: false,
    schools: [],
    school: null,
    isOwner: false,
    me: { id: null, name: '' },
    tabs: {},      // dan -> { dan, label, entry_rank, form1, form2, form3 }
    students: [],  // every card (active + archived) for the current school, all Dan tabs
    notes: {},     // studentId -> array, newest first
  };

  const allowed = (s) => state.schools.includes(s);

  async function loadSession() {
    const [schoolsRes, nameRes, ownerRes, tabsRes, sessRes] = await Promise.all([
      sb.rpc('bbprep_my_schools'), sb.rpc('bbprep_actor_name'), sb.rpc('bbprep_is_owner'),
      sb.from('bbprep_tabs').select('*').order('dan'), sb.auth.getSession(),
    ]);
    for (const r of [schoolsRes, tabsRes]) if (r.error) throw r.error;
    state.schools = (schoolsRes.data || []).filter((s) => s === 'Inverness' || s === 'Hoover');
    state.me.name = nameRes.data || 'Staff';
    state.me.id = sessRes.data && sessRes.data.session ? sessRes.data.session.user.id : null;
    state.isOwner = !!ownerRes.data;
    state.tabs = Object.fromEntries((tabsRes.data || []).map((t) => [t.dan, t]));
    const saved = localStorage.getItem(SCHOOL_KEY);
    state.school = saved && allowed(saved) ? saved : (allowed('Inverness') ? 'Inverness' : state.schools[0] || null);
    return state.schools;
  }

  function savedDan() { const d = +localStorage.getItem(DAN_KEY); return d >= 1 && d <= 4 ? d : 1; }
  function rememberDan(d) { try { localStorage.setItem(DAN_KEY, String(d)); } catch (e) {} }

  async function loadSchool() {
    if (!state.school) { state.students = []; state.loaded = true; return; }
    const { data, error } = await sb.from('bbprep_students').select('*').eq('school', state.school)
      .order('entered_on', { ascending: false }).order('created_at', { ascending: false });
    if (error) throw error;
    state.students = data || [];
    state.notes = {};
    state.loaded = true;
  }

  async function setSchool(school) {
    if (!allowed(school) || school === state.school) return;
    state.school = school;
    try { localStorage.setItem(SCHOOL_KEY, school); } catch (e) {}
    state.loaded = false;
    await loadSchool();
  }

  const student = (id) => state.students.find((s) => s.id === id) || null;
  function upsertLocal(row) {
    const i = state.students.findIndex((s) => s.id === row.id);
    if (row.school !== state.school) { if (i >= 0) state.students.splice(i, 1); return; }
    if (i >= 0) state.students[i] = row; else state.students.unshift(row);
  }

  async function loadNotes(id, force) {
    if (state.notes[id] && !force) return state.notes[id];
    const { data, error } = await sb.from('bbprep_notes').select('*').eq('student_id', id).order('created_at', { ascending: false });
    if (error) throw error;
    state.notes[id] = data || [];
    return state.notes[id];
  }

  async function addStudent(f) {
    const row = {
      school: f.school, dan: +f.dan, student_name: (f.student_name || '').trim(),
      birthdate: f.birthdate || null, entered_on: f.entered_on || undefined, stage: 'initial', source: 'manual',
    };
    if (!row.student_name) throw new Error('Student name is required.');
    if (!allowed(row.school)) throw new Error('You do not have access to that school.');
    const { data, error } = await sb.from('bbprep_students').insert(row).select('*').single();
    if (error) throw error;
    upsertLocal(data);
    if (f.note && f.note.trim()) await addNote(data.id, f.note.trim());
    return data;
  }

  async function update(id, patch) {
    const { data, error } = await sb.from('bbprep_students').update(patch).eq('id', id).select('*').single();
    if (error) throw error;
    upsertLocal(data);
    if ('stage' in patch || 'archived' in patch || 'dan' in patch) delete state.notes[id]; // server wrote a history note
    return data;
  }

  async function addNote(id, body) {
    const { data, error } = await sb.from('bbprep_notes').insert({ student_id: id, school: state.school, body: body.trim(), kind: 'note' }).select('*').single();
    if (error) throw error;
    state.notes[id] = [data].concat(state.notes[id] || []);
    return data;
  }

  async function archiveAllTested(dan) {
    const { data, error } = await sb.from('bbprep_students').update({ archived: true })
      .eq('school', state.school).eq('dan', dan).eq('stage', 'tested').eq('archived', false).select('*');
    if (error) throw error;
    (data || []).forEach((r) => { upsertLocal(r); delete state.notes[r.id]; });
    return (data || []).length;
  }

  async function saveForms(dan, names) {
    const { data, error } = await sb.from('bbprep_tabs').update({ form1: names[0], form2: names[1], form3: names[2], updated_at: new Date().toISOString() })
      .eq('dan', dan).select('*').single();
    if (error) throw error;
    state.tabs[dan] = data;
    return data;
  }

  window.BP_STORE = {
    sb, state, loadSession, loadSchool, setSchool, allowed, student, loadNotes, addStudent, update, addNote,
    archiveAllTested, saveForms, savedDan, rememberDan,
  };
})();
