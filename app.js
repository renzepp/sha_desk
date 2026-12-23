/* ═══════════════════════════════════════════════
   CONSTANTS
═══════════════════════════════════════════════ */
const E_SUBJECT = ['🧮','📐','📏','🔬','⚗️','🧬','🔭','💻','📊','📈','🌍','⚖️','🏛️','🎵','🩺','📡'];
const E_HW      = ['🎀','🩷','🌸','🪞','💌','🌷','🩰','🧁','💗','🫶','🪄','💐','🦢','🍓','🌺','🪻'];
const E_EXAM    = ['📖','🎯','📋','✏️','📐','🧮','⭐','📝','🔬','💡','🏆','⚡'];
const STATUSES  = [
  {k:'untouched',  l:'Untouched',   d:'#e05555', ac:'a-untouched'},
  {k:'on-progress',l:'On Progress', d:'#f4c23a', ac:'a-on-progress'},
  {k:'done',       l:'Done',        d:'#5a9fe0', ac:'a-done'},
  {k:'submitted',  l:'Submitted',   d:'#5ec47e', ac:'a-submitted'},
];
const EXAM_TYPES = {quiz1:'Quiz 1',quiz2:'Quiz 2',quiz3:'Quiz 3',quiz4:'Quiz 4',quiz5:'Quiz 5',quiz6:'Quiz 6',uts:'UTS',uas:'UAS'};
// SB_URL and SB_KEY are loaded from config.js (the only place to change them)

/* ═══════════════════════════════════════════════
   STATE
═══════════════════════════════════════════════ */
let subjects   = [];
let examEvents = [];
let mode = 'hw';
let activeSid = null, activeAid = null;
let activeESid = null, activeEFid = null;
let _pendingSid = null, _pendingESid = null;
let _selEmojiS = '🧮', _selEmojiHW = '🎀', _selEmojiEF = '📖';
let _saveT = null, _cdInt = null;
let _calMonth = new Date();
let _moveData = null, _moveSel = null;

/* ═══════════════════════════════════════════════
   NORMALIZATION
   All file and link objects are given stable IDs here so the
   snapshot-diff save system can track them individually.
═══════════════════════════════════════════════ */
function _ensureFileId(f) { return f.id ? f : { ...f, id: uid() }; }
function _ensureLinkId(l) {
  if (typeof l === 'string') return { id: uid(), url: l };
  return l.id ? l : { ...l, id: uid() };
}
function _ensurePhotoId(p) {
  if (typeof p === 'string') return { id: uid(), data: p };
  return p.id ? p : { ...p, id: uid() };
}

function _normalizeAssignment(a) {
  return {
    ...a,
    status:            a.status            || 'untouched',
    submitted:         !!a.submitted,
    submitLink:        a.submitLink        || '',
    notes:             a.notes             || '',
    startDate:         a.startDate         || null,
    dueDate:           a.dueDate           || null,
    dueTime:           a.dueTime           || null,
    pinned:            !!a.pinned,
    tasks:             Array.isArray(a.tasks)             ? a.tasks.map(_normalizeTask)                    : [],
    materialFiles:     Array.isArray(a.materialFiles)     ? a.materialFiles.map(_ensureFileId)             : [],
    materialLinks:     Array.isArray(a.materialLinks)     ? a.materialLinks.map(_ensureLinkId)             : [],
    questionFiles:     Array.isArray(a.questionFiles)     ? a.questionFiles.map(_ensureFileId)             : [],
    questionLinks:     Array.isArray(a.questionLinks)     ? a.questionLinks.map(_ensureLinkId)             : [],
    folderAttachments: Array.isArray(a.folderAttachments) ? a.folderAttachments.map(_ensureFileId)        : [],
    folderLinks:       Array.isArray(a.folderLinks)       ? a.folderLinks.map(_ensureLinkId)               : [],
  };
}
function _normalizeTask(t, idx) {
  return {
    ...t,
    id:     t.id     || uid(),
    number: t.number != null ? t.number : idx + 1,
    label:  t.label  || '',
    done:   !!t.done,
    links:  Array.isArray(t.links)  ? t.links.map(_ensureLinkId)  : [],
    photos: Array.isArray(t.photos) ? t.photos.map(_ensurePhotoId) : [],
  };
}
function _normalizeMateri(m) {
  return {
    ...m,
    id:    m.id    || uid(),
    name:  m.name  || '',
    done:  !!m.done,
    links: Array.isArray(m.links) ? m.links.map(_ensureLinkId)  : [],
    files: Array.isArray(m.files) ? m.files.map(_ensureFileId)  : [],
  };
}
function _normalizeExamFolder(f) {
  return {
    ...f,
    examDate:        f.examDate        || null,
    examTime:        f.examTime        || null,
    examRoom:        f.examRoom        || '',
    mainSource:      f.mainSource      || '',
    pptLink:         f.pptLink         || '',
    examCollections: f.examCollections || '',
    notes:           f.notes           || '',
    materiList: Array.isArray(f.materiList) ? f.materiList.map(_normalizeMateri) : [],
  };
}
function _normalizeSubject(s) {
  const openState = _getOpenState();
  return {
    ...s,
    name:        s.name        || 'Untitled',
    icon:        s.icon        || '📚',
    open:        openState[s.id] !== undefined ? openState[s.id] : !!s.open,
    driveLink:   s.driveLink   || null,
    assignments: Array.isArray(s.assignments) ? s.assignments.map(_normalizeAssignment) : [],
    exams:       Array.isArray(s.exams)       ? s.exams.map(_normalizeExamFolder)       : [],
  };
}

/* ═══════════════════════════════════════════════
   SUPABASE — SYNC LAYER

   Three copies of the data are kept as flat "snapshots"
   (table → id → row):
     cur    what is on screen            (_buildSnap())
     _base  what Supabase has confirmed  (only updated after a 2xx)
     cloud  what Supabase returned on this load

   Anything that differs between cur and _base is "pending". cur and
   _base are both written to localStorage on every save(), so pending
   edits survive a reload, a crash or a paused Supabase project, and
   are sent as soon as the project answers again.

   File contents (base64) are too big for localStorage, so they live
   in IndexedDB and are only sent or fetched one file at a time.
═══════════════════════════════════════════════ */

// Parents come before children: upserts run top → bottom, deletes bottom → top.
// cols: column → default ('' / false / 0, or null when the column is nullable)
const TABLES = [
  { k: 'subjects',      t: 'subjects',            cols: { name: '', icon: '📚', drive_link: null, position: 0 } },
  { k: 'assignments',   t: 'assignments',         parent: 'subjects',      fk: 'subject_id',    cols: { subject_id: '', name: '', icon: '🎀', status: 'untouched', start_date: null, due_date: null, due_time: null, submit_link: '', submitted: false, notes: '', pinned: false, position: 0 } },
  { k: 'examFolders',   t: 'exam_folders',        parent: 'subjects',      fk: 'subject_id',    cols: { subject_id: '', exam_type: 'quiz1', name: '', icon: '📖', exam_date: null, exam_time: null, exam_room: '', main_source: '', ppt_link: '', exam_collections: '', notes: '', position: 0 } },
  { k: 'tasks',         t: 'tasks',               parent: 'assignments',   fk: 'assignment_id', cols: { assignment_id: '', label: '', done: false, position: 0 } },
  { k: 'examMaterials', t: 'exam_materials',      parent: 'examFolders',   fk: 'folder_id',     cols: { folder_id: '', name: '', done: false, position: 0 } },
  { k: 'examEvents',    t: 'exam_events',         parent: 'examFolders',   fk: 'folder_id',     cols: { folder_id: '', date: null, time: null, room: '' } },
  { k: 'aLinks',        t: 'assignment_links',    parent: 'assignments',   fk: 'assignment_id', cols: { assignment_id: '', category: '', url: '' } },
  { k: 'tLinks',        t: 'task_links',          parent: 'tasks',         fk: 'task_id',       cols: { task_id: '', url: '' } },
  { k: 'mLinks',        t: 'exam_material_links', parent: 'examMaterials', fk: 'material_id',   cols: { material_id: '', url: '' } },
  { k: 'aFiles',        t: 'assignment_files',    parent: 'assignments',   fk: 'assignment_id', cols: { assignment_id: '', category: '', name: '', type: '' }, file: true },
  { k: 'tPhotos',       t: 'task_photos',         parent: 'tasks',         fk: 'task_id',       cols: { task_id: '' }, file: true },
  { k: 'mFiles',        t: 'exam_material_files', parent: 'examMaterials', fk: 'material_id',   cols: { material_id: '', name: '', type: '' }, file: true },
];
const TBL = Object.fromEntries(TABLES.map(d => [d.k, d]));
const STATE_KEY = 'sha-state-v2', RECOVER_KEY = 'sha-recover', OLD_KEY = 'sha-backup';

const _emptySnap = () => Object.fromEntries(TABLES.map(d => [d.k, {}]));
const _copySnap  = s => Object.fromEntries(TABLES.map(d => [d.k, { ...((s && s[d.k]) || {}) }]));
const _same      = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function _normRow(def, row) {
  const out = {};
  for (const [c, dflt] of Object.entries(def.cols)) out[c] = row[c] == null || row[c] === '' ? dflt : row[c];
  return out;
}

let _base = _emptySnap();
let _connected = false;   // true once this page has merged with the cloud
let _localOk   = true;    // false when the browser refused to store the local copy
let _syncing = false, _syncAgain = false, _retryT = null, _fails = 0, _lastPull = 0;
let _reading = 0;         // files currently being read from disk

// ── File contents: memory → IndexedDB → Supabase ─────────────────
const _fileData = new Map();
let _idbP = null;
function _idb() {
  if (!_idbP) _idbP = new Promise((res, rej) => {
    const rq = indexedDB.open('sha-desk', 1);
    rq.onupgradeneeded = () => rq.result.createObjectStore('files');
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
  return _idbP;
}
async function _idbDo(rw, fn) {
  const db = await _idb();
  return new Promise((res, rej) => {
    const tx = db.transaction('files', rw ? 'readwrite' : 'readonly');
    const rq = fn(tx.objectStore('files'));
    tx.oncomplete = () => res(rq && rq.result);
    tx.onerror = tx.onabort = () => rej(tx.error);
  });
}
const _stored = new Set();
function _keepFile(id, data) {
  if (!data || _stored.has(id)) return Promise.resolve();
  _fileData.set(id, data); _stored.add(id);
  return _idbDo(true, s => s.put(data, id)).catch(e => {
    _stored.delete(id); _localOk = false;
    console.error('could not keep file on this device:', e);
  });
}
async function _localFile(id) {
  if (_fileData.has(id)) return _fileData.get(id);
  const d = await _idbDo(false, s => s.get(id)).catch(() => null);
  if (d) { _fileData.set(id, d); _stored.add(id); }
  return d || null;
}
async function _getFile(def, id) {
  const local = await _localFile(id);
  if (local) return local;
  const rows = await (await _sb(`${def.t}?id=eq.${encodeURIComponent(id)}&select=data`, { timeout: 120000 })).json();
  const d = rows[0] && rows[0].data;
  if (d) _keepFile(id, d);
  return d || null;
}
function _eachFile(list, fn) {
  list.forEach(s => {
    (s.assignments || []).forEach(a => {
      [a.materialFiles, a.questionFiles, a.folderAttachments].forEach(fs => (fs || []).forEach(f => fn(f, TBL.aFiles)));
      (a.tasks || []).forEach(t => (t.photos || []).forEach(p => fn(p, TBL.tPhotos)));
    });
    (s.exams || []).forEach(f => (f.materiList || []).forEach(m => (m.files || []).forEach(fl => fn(fl, TBL.mFiles))));
  });
}
// Run cb with the file's contents, fetching them first when needed.
async function _withFile(f, cb) {
  try {
    if (!f.data) {
      let def = TBL.aFiles; _eachFile(subjects, (x, d) => { if (x.id === f.id) def = d; });
      f.data = await _getFile(def, f.id);
    }
    if (!f.data) throw new Error('file has no contents');
    cb(f);
  } catch (e) { console.error('open file error:', e); alert('Could not load this file right now~ check your connection and try again 🥺'); }
}
async function _loadPhotos() {
  const todo = [];
  _eachFile(subjects, (f, def) => { if (def === TBL.tPhotos && !f.data) todo.push(f); });
  if (!todo.length) return;
  let got = 0;
  await Promise.all([0, 1, 2, 3].map(async () => {
    while (todo.length) {
      const f = todo.shift();
      try { f.data = await _getFile(TBL.tPhotos, f.id); if (f.data) got++; } catch (e) { console.warn('photo not loaded yet:', e); }
    }
  }));
  if (got) _whenIdle(_renderCurrent);
}

// ── HTTP ─────────────────────────────────────────────────────────
async function _sb(path, { method = 'GET', body, prefer, timeout = 30000 } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  const headers = { apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY };
  if (body)   headers['Content-Type'] = 'application/json';
  if (prefer) headers.Prefer = prefer;
  try {
    const r = await fetch(`${SB_URL}/rest/v1/${path}`, {
      method, headers, body, signal: ctl.signal,
      // lets a small last-second save finish after the tab is closed
      keepalive: document.visibilityState === 'hidden' && !!body && body.length < 15000,
    });
    if (!r.ok) {
      const text = await r.text();
      const err = new Error(`${method} ${path.split('?')[0]} → ${r.status}: ${text}`);
      err.status = r.status;
      try { err.code = JSON.parse(text).code; } catch (e) {}
      throw err;
    }
    return r;
  } finally { clearTimeout(timer); }
}

// ── State ⇄ flat snapshot ────────────────────────────────────────
function _buildSnap(subs = subjects, events = examEvents) {
  const snap = _emptySnap();
  const put = (k, id, row) => { if (id) snap[k][id] = _normRow(TBL[k], row); };
  subs.forEach((s, si) => {
    put('subjects', s.id, { name: s.name, icon: s.icon, drive_link: s.driveLink, position: si });
    (s.assignments || []).forEach((a, ai) => {
      put('assignments', a.id, { subject_id: s.id, name: a.name, icon: a.icon, status: a.status, start_date: a.startDate, due_date: a.dueDate, due_time: a.dueTime, submit_link: a.submitLink, submitted: !!a.submitted, notes: a.notes, pinned: !!a.pinned, position: ai });
      [['material', a.materialFiles, a.materialLinks], ['question', a.questionFiles, a.questionLinks], ['folder', a.folderAttachments, a.folderLinks]].forEach(([category, files, links]) => {
        (files || []).forEach(f => put('aFiles', f.id, { assignment_id: a.id, category, name: f.name, type: f.type }));
        (links || []).forEach(l => put('aLinks', l.id, { assignment_id: a.id, category, url: l.url }));
      });
      (a.tasks || []).forEach((t, ti) => {
        put('tasks', t.id, { assignment_id: a.id, label: t.label, done: !!t.done, position: ti });
        (t.links  || []).forEach(l => put('tLinks', l.id, { task_id: t.id, url: l.url }));
        (t.photos || []).forEach(p => put('tPhotos', p.id, { task_id: t.id }));
      });
    });
    (s.exams || []).forEach((f, fi) => {
      put('examFolders', f.id, { subject_id: s.id, exam_type: f.examType, name: f.name, icon: f.icon, exam_date: f.examDate, exam_time: f.examTime, exam_room: f.examRoom, main_source: f.mainSource, ppt_link: f.pptLink, exam_collections: f.examCollections, notes: f.notes, position: fi });
      (f.materiList || []).forEach((m, mi) => {
        put('examMaterials', m.id, { folder_id: f.id, name: m.name, done: !!m.done, position: mi });
        (m.links || []).forEach(l  => put('mLinks', l.id,  { material_id: m.id, url: l.url }));
        (m.files || []).forEach(fl => put('mFiles', fl.id, { material_id: m.id, name: fl.name, type: fl.type }));
      });
    });
  });
  // An event whose exam folder was deleted can never be stored (foreign key)
  events.forEach(ev => { if (snap.examFolders[ev.folderId]) put('examEvents', ev.id, { folder_id: ev.folderId, date: ev.date, time: ev.time, room: ev.room }); });
  return snap;
}

// Rebuild the nested state. Objects that are already on screen are updated
// in place, so open pages keep pointing at live data.
function _applySnap(snap) {
  const old = new Map();
  subjects.forEach(s => {
    old.set(s.id, s);
    (s.assignments || []).forEach(a => { old.set(a.id, a); (a.tasks || []).forEach(t => old.set(t.id, t)); });
    (s.exams || []).forEach(f => { old.set(f.id, f); (f.materiList || []).forEach(m => old.set(m.id, m)); });
  });
  const live = (id, props) => Object.assign(old.get(id) || {}, { id }, props);
  const kids = (k, pid) => {
    const def = TBL[k], rows = Object.entries(snap[k]).filter(([, r]) => r[def.fk] === pid).map(([id, r]) => ({ id, ...r }));
    return 'position' in def.cols ? rows.sort((a, b) => a.position - b.position) : rows;
  };
  const file = f => ({ id: f.id, name: f.name, type: f.type, data: _fileData.get(f.id) || null });
  const link = l => ({ id: l.id, url: l.url });
  const openState = _getOpenState();
  subjects = Object.entries(snap.subjects).map(([id, r]) => ({ id, ...r })).sort((a, b) => a.position - b.position).map(s => live(s.id, {
    name: s.name || 'Untitled', icon: s.icon, driveLink: s.drive_link,
    open: openState[s.id] !== undefined ? openState[s.id] : true,
    assignments: kids('assignments', s.id).map(a => {
      const files = kids('aFiles', a.id), links = kids('aLinks', a.id);
      const F = c => files.filter(f => f.category === c).map(file), L = c => links.filter(l => l.category === c).map(link);
      return live(a.id, {
        name: a.name, icon: a.icon, status: a.status, submitted: a.submitted, submitLink: a.submit_link, notes: a.notes,
        startDate: a.start_date, dueDate: a.due_date, dueTime: a.due_time, pinned: a.pinned,
        materialFiles: F('material'), materialLinks: L('material'), questionFiles: F('question'), questionLinks: L('question'),
        folderAttachments: F('folder'), folderLinks: L('folder'),
        tasks: kids('tasks', a.id).map((t, i) => live(t.id, {
          number: i + 1, label: t.label, done: t.done, links: kids('tLinks', t.id).map(link),
          photos: kids('tPhotos', t.id).map(p => ({ id: p.id, data: _fileData.get(p.id) || null })),
        })),
      });
    }),
    exams: kids('examFolders', s.id).map(f => live(f.id, {
      examType: f.exam_type, name: f.name, icon: f.icon, examDate: f.exam_date, examTime: f.exam_time, examRoom: f.exam_room,
      mainSource: f.main_source, pptLink: f.ppt_link, examCollections: f.exam_collections, notes: f.notes,
      materiList: kids('examMaterials', f.id).map(m => live(m.id, { name: m.name, done: m.done, links: kids('mLinks', m.id).map(link), files: kids('mFiles', m.id).map(file) })),
    })),
  }));
  examEvents = Object.entries(snap.examEvents).map(([id, e]) => ({ id, folderId: e.folder_id, date: e.date, time: e.time, room: e.room }));
}

// Remove rows whose parent is missing (parents are always checked first).
function _dropOrphans(snap) {
  TABLES.forEach(d => { if (d.parent) for (const [id, r] of Object.entries(snap[d.k])) if (!snap[d.parent][r[d.fk]]) delete snap[d.k][id]; });
  return snap;
}
// Copy rows onto snap, bringing back their parents from `from` when needed.
function _overlayRow(snap, from, k, id) {
  const d = TBL[k], row = from[k][id];
  snap[k][id] = row;
  if (d.parent && !snap[d.parent][row[d.fk]] && from[d.parent][row[d.fk]]) _overlayRow(snap, from, d.parent, row[d.fk]);
}
// cloud + whatever was changed on this device since `base`
function _merge(cloud, cur, base) {
  const out = _copySnap(cloud);
  TABLES.forEach(({ k }) => {
    for (const id of Object.keys(base[k])) if (!cur[k][id]) delete out[k][id];
  });
  TABLES.forEach(({ k }) => {
    for (const id of Object.keys(cur[k])) if (!base[k][id] || !_same(cur[k][id], base[k][id])) _overlayRow(out, cur, k, id);
  });
  return _dropOrphans(out);
}
const _hasPending = () => { const cur = _buildSnap(); return TABLES.some(({ k }) => !_same(cur[k], _base[k]) && (Object.keys(_base[k]).some(id => !cur[k][id]) || Object.keys(cur[k]).some(id => !_same(cur[k][id], _base[k][id])))); };

// ── Local copy ───────────────────────────────────────────────────
function _readLocal(key) { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; } }
function _saveLocal() {
  _eachFile(subjects, f => { if (f.data) _keepFile(f.id, f.data); });
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify({ url: SB_URL, cur: _buildSnap(), base: _base }));
    _localOk = true;
  } catch (e) { _localOk = false; console.error('local copy failed:', e); }
}
// Put aside data we must not lose but should not push without asking.
function _stash(snap) {
  const prev = _readLocal(RECOVER_KEY), out = _copySnap(prev);
  TABLES.forEach(({ k }) => Object.assign(out[k], snap[k]));
  localStorage.setItem(RECOVER_KEY, JSON.stringify(out));
}
// The previous version of the app kept everything, files included, under
// `sha-backup`, and could overwrite it. Move it somewhere safe, once.
async function _importOldBackup() {
  const raw = localStorage.getItem(OLD_KEY);
  if (!raw) return;
  try {
    const d = JSON.parse(raw);
    const subs = (d.subjects || []).map(_normalizeSubject);
    const files = []; _eachFile(subs, f => { if (f.data) files.push(f); });
    await _idbDo(true, s => s.put(raw, 'old-backup-raw'));
    for (const f of files) await _idbDo(true, s => s.put(f.data, f.id));
    localStorage.removeItem(OLD_KEY);  // frees the 5 MB quota; full copy is in IndexedDB
    try { _stash(_buildSnap(subs, d.examEvents || [])); }
    catch (e) { localStorage.setItem(OLD_KEY, raw); throw e; }
  } catch (e) { console.error('old backup left untouched:', e); }
}

// ── Pull ─────────────────────────────────────────────────────────
async function _pullTable(def) {
  const rows = {};
  for (let offset = 0; ;) {
    const r = await _sb(`${def.t}?select=id,${Object.keys(def.cols).join(',')}&order=created_at,id&limit=1000&offset=${offset}`, { prefer: 'count=exact' });
    const page = await r.json();
    page.forEach(row => { rows[row.id] = _normRow(def, row); });
    offset += page.length;
    const total = parseInt((r.headers.get('content-range') || '').split('/')[1], 10);
    if (!page.length || (isNaN(total) ? page.length < 1000 : offset >= total)) return rows;
  }
}
async function _pull() {
  const res = await Promise.all(TABLES.map(_pullTable));
  const cloud = _dropOrphans(Object.fromEntries(TABLES.map((d, i) => [d.k, res[i]])));
  // A cloud that is suddenly empty (new project, missing policy) must not wipe this device
  if (!Object.keys(cloud.subjects).length && Object.keys(_base.subjects).length) _stash(_buildSnap());
  const before = _buildSnap();
  const merged = _merge(cloud, before, _base);
  _base = cloud;
  _connected = true; _lastPull = Date.now();
  const changed = !_same(before, merged);
  if (changed) _applySnap(merged);
  _saveLocal();
  return changed;
}

// ── Push ─────────────────────────────────────────────────────────
async function _push() {
  for (let round = 0; round < 20; round++) {
    const cur = _buildSnap();
    const ups  = d => Object.keys(cur[d.k]).filter(id => !_same(cur[d.k][id], _base[d.k][id]));
    const dels = d => Object.keys(_base[d.k]).filter(id => !cur[d.k][id]);
    if (!TABLES.some(d => ups(d).length || dels(d).length)) return;

    let firstErr = null;
    const attempt = async (d, ids, fn) => {
      try { await fn(); }
      catch (e) {
        // Parent was deleted from another device: forget it so it is sent again
        if (e.code === '23503' && d.parent) ids.forEach(id => { if (cur[d.k][id]) delete _base[d.parent][cur[d.k][id][d.fk]]; });
        if (!e.status || e.status >= 500 || e.status === 429) throw e;   // server unreachable: stop, retry later
        firstErr = firstErr || e;                                        // this row was refused: carry on with the rest
      }
    };

    // Upserts first: an item moved out of a deleted subject must leave it
    // before the delete cascades.
    for (const d of TABLES) {
      const ids = ups(d), size = d.file ? 1 : 200;
      for (let i = 0; i < ids.length; i += size) {
        const part = ids.slice(i, i + size);
        await attempt(d, part, async () => {
          let rows = part.map(id => ({ id, ...cur[d.k][id] }));
          if (d.file && !_base[d.k][part[0]]) {
            const data = await _localFile(part[0]);
            if (!data) throw Object.assign(new Error(`contents of file "${rows[0].name || part[0]}" are missing on this device`), { status: 400 });
            rows[0].data = data;
          }
          const partial = d.file && _base[d.k][part[0]];
          if (partial) await _sb(`${d.t}?id=eq.${encodeURIComponent(part[0])}`, { method: 'PATCH', body: JSON.stringify(cur[d.k][part[0]]), prefer: 'return=minimal' });
          else await _sb(d.t, { method: 'POST', body: JSON.stringify(rows), prefer: 'resolution=merge-duplicates,return=minimal', timeout: d.file ? 180000 : 30000 });
          part.forEach(id => { _base[d.k][id] = cur[d.k][id]; });
        });
      }
    }
    if (!firstErr) for (const d of [...TABLES].reverse()) {
      const ids = dels(d);
      for (let i = 0; i < ids.length; i += 100) {
        const part = ids.slice(i, i + 100);
        await attempt(d, [], async () => {
          await _sb(`${d.t}?id=in.(${part.map(id => encodeURIComponent(`"${id}"`)).join(',')})`, { method: 'DELETE' });
          part.forEach(id => { delete _base[d.k][id]; });
        });
      }
    }
    _saveLocal();
    if (firstErr) throw firstErr;
  }
}

// One sync at a time; failures are retried until they succeed.
async function _sync(pull) {
  if (_syncing) { _syncAgain = true; return; }
  _syncing = true; _syncAgain = false;
  clearTimeout(_retryT);
  try {
    if ((!_connected || pull) && !_busy()) {
      if (await _pull()) _whenIdle(_renderCurrent);
      _loadPhotos(); _offerRecovery();
    }
    if (_connected) await _push();
    _fails = 0;
    if (_connected) _setStatus('saved'); else _retryT = setTimeout(_sync, 1500); // user is typing; merge when idle
  } catch (e) {
    console.error('sync error:', e);
    _saveLocal();
    _fails++;
    _retryT = setTimeout(_sync, Math.min(60000, 2000 * 2 ** (_fails - 1)));
    _setStatus('failed', e);
  } finally {
    _syncing = false;
    if (_syncAgain && !_fails) _sync();
  }
}

function save() {
  _saveLocal();
  _setStatus('saving');
  clearTimeout(_saveT);
  _saveT = setTimeout(_sync, 400);
}

// ── Save status (bottom-right) — only says "saved" after Supabase confirmed ──
function _setStatus(st, err) {
  const ind = document.getElementById('save-indicator'); if (!ind) return;
  if (st === 'saved' && ind.dataset.st === undefined) return;   // nothing was being saved
  clearTimeout(ind._t);
  const refused = err && err.status >= 400 && err.status < 500;
  ind.textContent = st === 'saving' ? 'saving~ 🎀' : st === 'saved' ? 'saved ✓ 🎀'
    : !_localOk ? '⚠️ NOT saved — keep this tab open! tap to retry'
    : refused ? '⚠️ cloud refused the save — kept on this device. tap to retry'
    : '☁️ cloud unreachable — kept on this device, retrying. tap to retry';
  ind.title = err ? err.message : '';
  ind.dataset.st = st;
  ind.classList.toggle('failed', st === 'failed');
  ind.classList.add('show');
  if (st === 'saved') ind._t = setTimeout(() => { ind.classList.remove('show'); delete ind.dataset.st; }, 1800);
}
document.getElementById('save-indicator').addEventListener('click', () => { _setStatus('saving'); _sync(); });

// ── Rendering after a merge ──────────────────────────────────────
function _busy() {
  const el = document.activeElement;
  return _reading > 0
    || !!(el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && el.type !== 'file')
    || !!document.querySelector('.modal-overlay:not(.hidden)');
}
function _whenIdle(fn) { _busy() ? setTimeout(() => _whenIdle(fn), 1000) : fn(); }
function _renderCurrent() {
  renderSidebar();
  if (mode === 'hw') getHW(activeSid, activeAid) ? renderHW() : renderEmpty();
  else getEF(activeESid, activeEFid) ? renderExam() : renderEmpty();
}

// ── Offer data that exists only in this browser ──────────────────
function _offerRecovery() {
  const old = _readLocal(RECOVER_KEY);
  if (!old || document.getElementById('recover-bar')) return;
  const cur = _buildSnap(), todo = [];
  TABLES.forEach(({ k }) => Object.keys(old[k] || {}).forEach(id => { if (!_same(old[k][id], cur[k][id])) todo.push([k, id]); }));
  if (!todo.length) { localStorage.removeItem(RECOVER_KEY); return; }
  const bar = document.createElement('div'); bar.id = 'recover-bar';
  bar.innerHTML = `<span>🎀 This browser has <strong>${todo.length}</strong> item(s) that are missing or different in the cloud. Restore them? (this browser's version wins)</span>`;
  const btn = (label, cls, fn) => { const b = document.createElement('button'); b.className = cls; b.textContent = label; b.addEventListener('click', fn); bar.appendChild(b); };
  btn('restore', 'btn-ok', async () => {
    const before = _buildSnap(), next = _copySnap(before);
    await _idbDo(true, s => s.put(JSON.stringify(before), 'before-restore')).catch(() => {});
    todo.forEach(([k, id]) => _overlayRow(next, old, k, id));
    for (const d of TABLES) if (d.file) for (const id of Object.keys(next[d.k])) await _localFile(id);
    _applySnap(_dropOrphans(next)); save();
    localStorage.removeItem(RECOVER_KEY); bar.remove(); _renderCurrent();
  });
  btn('later', 'btn-cancel', () => bar.remove());
  btn('discard', 'btn-cancel', () => { if (confirm('Discard this browser\'s older copy? This cannot be undone.')) { localStorage.removeItem(RECOVER_KEY); bar.remove(); } });
  document.body.appendChild(bar);
}

// ── Load ─────────────────────────────────────────────────────────
async function loadDB() {
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); // ask the browser not to evict our copy
  await _importOldBackup();
  let st = _readLocal(STATE_KEY);
  if (st && st.url !== SB_URL) { localStorage.removeItem(STATE_KEY); _stash(st.cur); st = null; } // Supabase project was switched
  const start = st || (r => r && { cur: r, base: r })(_readLocal(RECOVER_KEY));
  if (start) {
    const cur = _copySnap(start.cur);
    for (const d of TABLES) if (d.file) for (const id of Object.keys(cur[d.k])) await _localFile(id);
    _base = _copySnap(start.base);
    _applySnap(cur);
  }
  // Give the cloud a few seconds, then open with the local copy; the sync keeps retrying
  const first = _sync();
  if (start) await Promise.race([first, new Promise(r => setTimeout(r, 4000))]);
  else await first;
}

// ── Sidebar open state (UI-only, stored in localStorage) ─────────
function _getOpenState() {
  try { return JSON.parse(localStorage.getItem('sha-open') || '{}'); } catch(e) { return {}; }
}
function _saveOpenState() {
  const state = {};
  subjects.forEach(s => { state[s.id] = s.open; });
  try { localStorage.setItem('sha-open', JSON.stringify(state)); } catch(e) {}
}

// ── When to sync, besides save() ─────────────────────────────────
window.addEventListener('online', () => _sync());
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { if (_connected && _hasPending()) { clearTimeout(_saveT); _sync(); } }
  else _sync(Date.now() - _lastPull > 60000);   // pick up edits made on another device
});
// Pending edits are safe on this device, so only warn when even that failed
window.addEventListener('beforeunload', e => { if (!_localOk && _hasPending()) e.preventDefault(); });

/* ═══════════════════════════════════════════════
   HELPERS
═══════════════════════════════════════════════ */
const uid  = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const iso  = () => new Date().toISOString().slice(0, 10);
const esc  = s => String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const getSub  = id => subjects.find(s => s.id === id);
const getHW   = (sid, aid) => { const s = getSub(sid); return s ? s.assignments.find(a => a.id === aid) : null; };
const getEF   = (sid, fid) => { const s = getSub(sid); return s ? s.exams.find(f => f.id === fid) : null; };
const typeClass = t => (t === 'uts' ? 'uts' : t === 'uas' ? 'uas' : 'quiz');
const findEF  = fid => { for (const s of subjects) for (const f of (s.exams || [])) if (f.id === fid) return { s, f }; return null; };

// ── File-upload helper — reads each selected file as a data URL ──
// Usage: readFilesAsDataURL(inputEl, ({id,name,data,type}) => { ... });
function readFilesAsDataURL(inputEl, onFile) {
  Array.from(inputEl.files).forEach(file => {
    const r = new FileReader();
    _reading++;
    r.onload = e => onFile({ id: uid(), name: file.name, data: e.target.result, type: file.type });
    r.onerror = () => alert(`Could not read "${file.name}" 🥺`);
    r.onloadend = () => { _reading--; };
    r.readAsDataURL(file);
  });
  inputEl.value = '';
}

/* ═══════════════════════════════════════════════
   MODE SELECTOR
═══════════════════════════════════════════════ */
function showModeSelector() {
  document.getElementById('mode-selector').classList.remove('hidden');
  _spawnPetals();
}
function _spawnPetals() {
  const ms = document.getElementById('mode-selector');
  ms.querySelectorAll('.ms-petal').forEach(p => p.remove());
  const symbols = ['🌸','🌷','✿','❀','🌹'];
  for (let i = 0; i < 10; i++) {
    const p = document.createElement('div');
    p.className = 'ms-petal';
    p.textContent = symbols[Math.floor(Math.random() * symbols.length)];
    p.style.left = (Math.random() * 96) + '%';
    p.style.animationDuration = (7 + Math.random() * 10) + 's';
    p.style.animationDelay = (Math.random() * 14) + 's';
    p.style.fontSize = (.5 + Math.random() * .65) + 'rem';
    ms.appendChild(p);
  }
}
function selectMode(m) {
  mode = m;
  localStorage.setItem('sha-mode', m);
  document.getElementById('mode-selector').classList.add('hidden');
  applyMode();
}
function applyMode() {
  const isE = mode === 'exam';
  document.body.classList.toggle('exam-mode', isE);
  ['r1','r2','r3','r4'].forEach((id, i) => {
    const emojis = isE ? ['📚','✏️','⭐','📖'] : ['🎀','🌸','💕','🌷'];
    const el = document.getElementById(id); if (el) el.textContent = emojis[i];
  });
  document.getElementById('tagline').textContent = isE ? 'exam preparation mode 📖' : 'your digital study desk ✨';
  document.getElementById('mode-badge-wrap').innerHTML = `<div class="mode-badge ${isE?'exam':'hw'}" onclick="showModeSelector()" title="switch mode">${isE?'📚 exam prep':'📝 homework'} ↕</div>`;
  document.getElementById('sb-label').textContent = isE ? '📖 Exam Subjects' : '📚 Subjects';
  const addBtn = document.getElementById('add-matkul-btn');
  addBtn.textContent = isE ? '✦ add exam subject' : '✦ add subject';
  addBtn.onclick = () => openSubModal(isE ? 'exam' : 'hw');
  const calWrap = document.getElementById('cal-btn-wrap');
  calWrap.innerHTML = isE ? `<button class="cal-sidebar-btn" onclick="openCal()">🗓️ exam schedule</button>` : '';
  renderSidebar();
  renderEmpty();
}
function renderEmpty() {
  const e = mode === 'exam';
  document.getElementById('main-content').innerHTML = `<div class="empty-state"><div class="empty-icon">${e?'📖':'🌸'}</div><div class="empty-text">${e?'pick an exam folder from the sidebar~':'pick an assignment from the sidebar~'}</div></div>`;
}

/* ═══════════════════════════════════════════════
   MODALS CORE
═══════════════════════════════════════════════ */
function closeModal(id) { document.getElementById(id).classList.add('hidden'); }
['modal-subject','modal-hw','modal-confirm','modal-exam-folder','modal-exam-event','modal-move'].forEach(id => {
  document.getElementById(id).addEventListener('click', function(e) { if (e.target === this) closeModal(id); });
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    ['modal-subject','modal-hw','modal-confirm','modal-exam-folder','modal-exam-event','modal-move'].forEach(id => closeModal(id));
    closeLightbox(); closeCtx(); closeCal(); closeCQPicker();
  }
});
function askDelete(title, msg, cb) {
  document.getElementById('confirm-title').textContent = title;
  document.getElementById('confirm-msg').innerHTML = msg;
  document.getElementById('modal-confirm').classList.remove('hidden');
  const old = document.getElementById('btn-confirm-ok'), fresh = old.cloneNode(true);
  old.replaceWith(fresh);
  fresh.addEventListener('click', () => { closeModal('modal-confirm'); cb(); });
}
function openLightbox(s) { document.getElementById('lightbox-img').src = s; document.getElementById('lightbox').classList.remove('hidden'); }
function closeLightbox() { document.getElementById('lightbox').classList.add('hidden'); }
function mkEmojiPicker(rowId, emojis, cur, set) {
  const row = document.getElementById(rowId); if (!row) return; row.innerHTML = '';
  emojis.forEach(e => {
    const b = document.createElement('button');
    b.className = 'emoji-opt' + (e === cur ? ' sel' : '');
    b.textContent = e;
    b.onclick = () => { set(e); mkEmojiPicker(rowId, emojis, e, set); };
    row.appendChild(b);
  });
}

/* ═══════════════════════════════════════════════
   SUBJECT MODAL
═══════════════════════════════════════════════ */
function openSubModal(type) {
  _selEmojiS = '🧮';
  document.getElementById('ms-title').textContent = type === 'exam' ? 'new exam subject 📖' : 'new subject 📚';
  document.getElementById('subject-name-inp').value = '';
  mkEmojiPicker('emoji-subject', E_SUBJECT, _selEmojiS, v => _selEmojiS = v);
  document.getElementById('modal-subject').classList.remove('hidden');
  const btn = document.getElementById('btn-subject-ok');
  const fresh = btn.cloneNode(true); btn.replaceWith(fresh);
  fresh.onclick = () => {
    const name = document.getElementById('subject-name-inp').value.trim();
    if (!name) { document.getElementById('subject-name-inp').focus(); return; }
    subjects.push(_normalizeSubject({ id: uid(), name, icon: _selEmojiS, open: true, assignments: [], exams: [] }));
    save(); closeModal('modal-subject'); renderSidebar();
  };
  setTimeout(() => document.getElementById('subject-name-inp').focus(), 60);
}
document.getElementById('subject-name-inp').addEventListener('keydown', e => { if (e.key === 'Enter') document.getElementById('btn-subject-ok').click(); });

/* ═══════════════════════════════════════════════
   HW ASSIGNMENT MODAL
═══════════════════════════════════════════════ */
function openHWModal(sid) {
  _pendingSid = sid; _selEmojiHW = '🎀';
  const s = getSub(sid);
  document.getElementById('hw-name-inp').value = '';
  document.getElementById('modal-hw-sub').innerHTML = `in: <strong>${esc(s.name)}</strong>`;
  mkEmojiPicker('emoji-hw', E_HW, _selEmojiHW, v => _selEmojiHW = v);
  document.getElementById('modal-hw').classList.remove('hidden');
  setTimeout(() => document.getElementById('hw-name-inp').focus(), 60);
}
document.getElementById('hw-name-inp').addEventListener('keydown', e => { if (e.key === 'Enter') createHW(); });
function createHW() {
  const name = document.getElementById('hw-name-inp').value.trim();
  if (!name) { document.getElementById('hw-name-inp').focus(); return; }
  const s = getSub(_pendingSid); if (!s) return;
  const a = _normalizeAssignment({ id: uid(), name, icon: _selEmojiHW, createdAt: iso() });
  s.assignments.push(a); s.open = true; _saveOpenState();
  save(); closeModal('modal-hw');
  activeSid = _pendingSid; activeAid = a.id;
  renderSidebar(); renderHW();
}

/* ═══════════════════════════════════════════════
   EXAM FOLDER MODAL
═══════════════════════════════════════════════ */
function openEFModal(sid) {
  _pendingESid = sid; _selEmojiEF = '📖';
  const s = getSub(sid);
  document.getElementById('ef-name-inp').value = '';
  document.getElementById('modal-ef-sub').innerHTML = `in: <strong>${esc(s.name)}</strong>`;
  document.getElementById('ef-type-sel').value = 'quiz1';
  mkEmojiPicker('emoji-ef', E_EXAM, _selEmojiEF, v => _selEmojiEF = v);
  document.getElementById('modal-exam-folder').classList.remove('hidden');
  setTimeout(() => document.getElementById('ef-name-inp').focus(), 60);
}
document.getElementById('ef-name-inp').addEventListener('keydown', e => { if (e.key === 'Enter') createEF(); });
function createEF() {
  const s = getSub(_pendingESid); if (!s) return;
  const type = document.getElementById('ef-type-sel').value;
  const custom = document.getElementById('ef-name-inp').value.trim();
  const name = custom || EXAM_TYPES[type];
  const f = _normalizeExamFolder({ id: uid(), name, icon: _selEmojiEF, examType: type });
  s.exams.push(f); s.open = true; _saveOpenState();
  save(); closeModal('modal-exam-folder');
  activeESid = _pendingESid; activeEFid = f.id;
  renderSidebar(); renderExam();
}

/* ═══════════════════════════════════════════════
   EXAM EVENT MODAL
═══════════════════════════════════════════════ */
function openEVModal(prefill = null) {
  const sel = document.getElementById('ev-folder-sel'); sel.innerHTML = '';
  subjects.forEach(s => (s.exams || []).forEach(f => {
    const opt = document.createElement('option'); opt.value = f.id;
    opt.textContent = `${s.icon} ${s.name} — ${f.name}`;
    if (f.id === prefill) opt.selected = true;
    sel.appendChild(opt);
  }));
  const selectedFid = prefill || sel.value;
  const prefillData = findEF(selectedFid);
  document.getElementById('ev-date').value = prefillData?.f?.examDate || '';
  document.getElementById('ev-time').value = prefillData?.f?.examTime || '';
  document.getElementById('ev-room').value = prefillData?.f?.examRoom || '';
  sel.onchange = () => {
    const r = findEF(sel.value);
    if (r) {
      document.getElementById('ev-date').value = r.f.examDate || '';
      document.getElementById('ev-time').value = r.f.examTime || '';
      document.getElementById('ev-room').value = r.f.examRoom || '';
    }
  };
  document.getElementById('modal-exam-event').classList.remove('hidden');
}
function createEV() {
  const fid  = document.getElementById('ev-folder-sel').value;
  const date = document.getElementById('ev-date').value;
  const time = document.getElementById('ev-time').value;
  const room = document.getElementById('ev-room').value.trim();
  if (!fid || !date) { alert('Please pick an exam and date~'); return; }
  subjects.forEach(s => (s.exams || []).forEach(f => {
    if (f.id === fid) { f.examDate = date; f.examTime = time || null; f.examRoom = room || ''; }
  }));
  const existing = examEvents.findIndex(ev => ev.folderId === fid);
  const ev = { id: existing >= 0 ? examEvents[existing].id : uid(), folderId: fid, date, time: time || null, room: room || '' };
  if (existing >= 0) examEvents[existing] = ev; else examEvents.push(ev);
  save(); closeModal('modal-exam-event');
  renderCalContent();
  if (activeEFid === fid) renderExam();
}

/* ═══════════════════════════════════════════════
   MOVE MODAL
═══════════════════════════════════════════════ */
function openMoveModal(type, sid, id) {
  _moveData = { type, sid, id }; _moveSel = null;
  const list = document.getElementById('move-list'); list.innerHTML = '';
  subjects.forEach(s => {
    if (s.id === sid) return;
    const item = document.createElement('div'); item.className = 'ssi';
    item.innerHTML = `<span>${s.icon}</span><span>${esc(s.name)}</span>`;
    item.dataset.sid = s.id;
    item.addEventListener('click', () => { list.querySelectorAll('.ssi').forEach(el => el.classList.remove('sel')); item.classList.add('sel'); _moveSel = s.id; });
    list.appendChild(item);
  });
  document.getElementById('modal-move').classList.remove('hidden');
  const btn = document.getElementById('btn-move-ok');
  const fresh = btn.cloneNode(true); btn.replaceWith(fresh);
  fresh.addEventListener('click', () => {
    if (!_moveSel || !_moveData) { closeModal('modal-move'); return; }
    const { type, sid, id } = _moveData;
    const fromS = getSub(sid), toS = getSub(_moveSel); if (!fromS || !toS) return;
    if (type === 'hw') {
      const idx = fromS.assignments.findIndex(a => a.id === id); if (idx < 0) return;
      const [item] = fromS.assignments.splice(idx, 1); toS.assignments.push(item);
      if (activeAid === id) { activeSid = _moveSel; }
    } else {
      const idx = fromS.exams.findIndex(f => f.id === id); if (idx < 0) return;
      const [item] = fromS.exams.splice(idx, 1); toS.exams.push(item);
      if (activeEFid === id) { activeESid = _moveSel; }
    }
    save(); closeModal('modal-move'); renderSidebar();
  });
}

/* ═══════════════════════════════════════════════
   DUPLICATE
═══════════════════════════════════════════════ */
// Every nested task, link and file needs its own id: ids are primary keys in
// Supabase, so a copy that shares them takes them away from the original.
async function _cloneForDup(sub) {
  const files = []; _eachFile([sub], (f, def) => files.push([f, def]));
  for (const [f, def] of files) if (!f.data) f.data = await _getFile(def, f.id);
  return JSON.parse(JSON.stringify(sub), function(k, v) { if (v && typeof v === 'object' && v.id) v.id = uid(); return v; });
}
const _dupFailed = e => { console.error('duplicate error:', e); alert('Could not copy the attached files right now~ try again when you are online 🥺'); };
async function dupHW(sid, aid) {
  const s = getSub(sid); const a = getHW(sid, aid); if (!s || !a) return;
  let c; try { c = await _cloneForDup({ assignments: [a] }); } catch (e) { return _dupFailed(e); }
  const d = _normalizeAssignment(c.assignments[0]);
  d.id = uid(); d.name = 'Copy of ' + d.name; d.createdAt = iso();
  s.assignments.push(d); save(); renderSidebar();
}
async function dupEF(sid, fid) {
  const s = getSub(sid); const f = getEF(sid, fid); if (!s || !f) return;
  let c; try { c = await _cloneForDup({ exams: [f] }); } catch (e) { return _dupFailed(e); }
  const d = _normalizeExamFolder(c.exams[0]);
  d.id = uid(); d.name = 'Copy of ' + d.name;
  s.exams.push(d); save(); renderSidebar();
}

/* ═══════════════════════════════════════════════
   CONTEXT MENU
═══════════════════════════════════════════════ */
function closeCtx() { const m = document.getElementById('ctx-menu'); m.style.display = 'none'; m.innerHTML = ''; }
document.addEventListener('click', () => closeCtx());
function showCtx(e, items) {
  e.preventDefault(); e.stopPropagation(); closeCtx();
  const menu = document.getElementById('ctx-menu');
  items.forEach(item => {
    if (item === 'sep') { const sep = document.createElement('div'); sep.className = 'ctx-sep'; menu.appendChild(sep); return; }
    const el = document.createElement('div'); el.className = 'ctx-item' + (item.danger ? ' danger' : '');
    el.innerHTML = (item.icon || '') + ' ' + esc(item.label);
    el.addEventListener('click', () => { closeCtx(); item.action(); });
    menu.appendChild(el);
  });
  menu.style.display = 'block';
  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  let x = e.clientX, y = e.clientY;
  if (x + mw > window.innerWidth) x = window.innerWidth - mw - 8;
  if (y + mh > window.innerHeight) y = window.innerHeight - mh - 8;
  menu.style.left = x + 'px'; menu.style.top = y + 'px';
}

/* ═══════════════════════════════════════════════
   SIDEBAR
═══════════════════════════════════════════════ */
function renderSidebar() { mode === 'hw' ? renderHWSidebar() : renderExamSidebar(); }
function _buildSubjects(isExam) {
  const list = document.getElementById('matkul-list'); list.innerHTML = '';
  subjects.forEach((s, si) => {
    const row = document.createElement('div'); row.className = 'matkul-row';
    const hdr = document.createElement('button'); hdr.className = 'matkul-hdr' + (s.open ? ' open' : '');
    const count = isExam ? (s.exams || []).length : (s.assignments || []).length;
    hdr.innerHTML = `<span class="matkul-chev">▶</span><span class="matkul-icon">${s.icon}</span><span class="matkul-name">${esc(s.name)}</span><span class="matkul-cnt">${count} ${isExam?'exams':'tasks'}</span>`;
    const acts = document.createElement('div'); acts.className = 'matkul-acts';
    const addA = document.createElement('button'); addA.className = 'matkul-act'; addA.title = 'add'; addA.textContent = '＋';
    addA.addEventListener('click', e => { e.stopPropagation(); isExam ? openEFModal(s.id) : openHWModal(s.id); });
    const delA = document.createElement('button'); delA.className = 'matkul-act'; delA.title = 'delete subject'; delA.textContent = '🗑';
    delA.addEventListener('click', e => {
      e.stopPropagation();
      askDelete('delete this subject? 🥺', `<strong>"${esc(s.name)}"</strong> will be gone forever~`, () => {
        subjects.splice(si, 1);
        if (activeSid === s.id) { activeSid = null; activeAid = null; }
        if (activeESid === s.id) { activeESid = null; activeEFid = null; }
        save(); renderSidebar(); renderEmpty();
      });
    });
    acts.append(addA, delA);
    if (!isExam) {
      const gd = document.createElement('button'); gd.className = 'gdrive-btn' + (s.driveLink ? ' has-link' : ''); gd.title = 'drive folder'; gd.textContent = '📁';
      gd.addEventListener('click', e => {
        e.stopPropagation();
        if (s.driveLink) { const a = document.createElement('a'); a.href = s.driveLink; a.target = '_blank'; a.click(); }
        else { const u = prompt('Drive folder link~'); if (u && u.trim()) { s.driveLink = u.trim(); save(); renderSidebar(); } }
      });
      gd.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); const u = prompt('Update drive link~', s.driveLink || ''); if (u !== null) { s.driveLink = u.trim() || null; save(); renderSidebar(); } });
      hdr.appendChild(gd);
    }
    hdr.appendChild(acts);
    hdr.addEventListener('click', () => { s.open = !s.open; _saveOpenState(); renderSidebar(); });
    row.appendChild(hdr);
    if (s.open) {
      const subL = document.createElement('div'); subL.className = 'subfolder-list';
      const items = isExam ? (s.exams || []) : (s.assignments || []);
      items.forEach((item, ii) => {
        const btn = document.createElement('button'); btn.className = 'sfbtn';
        const isActiveHW   = !isExam && activeSid  === s.id && activeAid  === item.id;
        const isActiveExam =  isExam && activeESid === s.id && activeEFid === item.id;
        if (isActiveHW || isActiveExam) btn.classList.add('active');
        if (!isExam && item.pinned) btn.classList.add('pinned-f');
        btn.innerHTML = `<span class="sf-icon">${item.icon}</span>`;
        const nameEl = document.createElement('span'); nameEl.className = 'sf-name'; nameEl.textContent = item.name; btn.appendChild(nameEl);
        if (item.name.length > 15) { const tip = document.createElement('span'); tip.className = 'sf-tooltip'; tip.textContent = item.name; btn.appendChild(tip); }
        if (isExam) {
          const tc = typeClass(item.examType);
          const badge = document.createElement('span'); badge.className = `exam-type-mini ${tc}`; badge.textContent = EXAM_TYPES[item.examType] || item.examType; btn.appendChild(badge);
        } else {
          const dot = document.createElement('span'); dot.className = 'sb-status-dot ' + (item.status || 'untouched'); btn.appendChild(dot);
        }
        if (!isExam && item.pinned) { const pb = document.createElement('span'); pb.className = 'sf-icon'; pb.textContent = '📌'; btn.insertBefore(pb, btn.querySelector('.sf-icon').nextSibling); }
        const del = document.createElement('button'); del.className = 'sf-del'; del.textContent = '🗑';
        del.addEventListener('click', e => {
          e.stopPropagation();
          askDelete(`delete? 🥺`, `<strong>"${esc(item.name)}"</strong> will be gone~`, () => {
            items.splice(ii, 1);
            if (!isExam && activeAid === item.id) { activeAid = null; renderEmpty(); }
            if (isExam && activeEFid === item.id) { activeEFid = null; renderEmpty(); }
            save(); renderSidebar();
          });
        });
        btn.appendChild(del);
        btn.addEventListener('click', () => {
          if (isExam) { activeESid = s.id; activeEFid = item.id; renderSidebar(); renderExam(); }
          else { activeSid = s.id; activeAid = item.id; renderSidebar(); renderHW(); }
        });
        if (isExam) {
          btn.addEventListener('contextmenu', e => { showCtx(e, [
            {icon:'📋', label:'Duplicate', action:() => dupEF(s.id, item.id)},
            {icon:'📂', label:'Move to...', action:() => openMoveModal('exam', s.id, item.id)},
            {icon:'🗓️', label:'Add to schedule', action:() => openEVModal(item.id)},
            'sep',
            {icon:'🗑', label:'Delete', danger:true, action:() => askDelete('delete? 🥺', `<strong>"${esc(item.name)}"</strong>`, () => { items.splice(ii,1); if(activeEFid===item.id){activeEFid=null;renderEmpty();} save(); renderSidebar(); })}
          ]); });
        } else {
          btn.addEventListener('contextmenu', e => { showCtx(e, [
            {icon:'📋', label:'Duplicate', action:() => dupHW(s.id, item.id)},
            {icon:'📂', label:'Move to...', action:() => openMoveModal('hw', s.id, item.id)},
            {icon:'📌', label:item.pinned?'Unpin':'Pin to top', action:() => { item.pinned = !item.pinned; save(); renderSidebar(); }},
            'sep',
            {icon:'🗑', label:'Delete', danger:true, action:() => askDelete('delete? 🥺', `<strong>"${esc(item.name)}"</strong>`, () => { items.splice(ii,1); if(activeAid===item.id){activeAid=null;renderEmpty();} save(); renderSidebar(); })}
          ]); });
        }
        subL.appendChild(btn);
      });
      const addSub = document.createElement('button'); addSub.className = 'add-sf-btn';
      addSub.textContent = isExam ? '＋ new exam folder' : '＋ new assignment';
      addSub.addEventListener('click', () => isExam ? openEFModal(s.id) : openHWModal(s.id));
      subL.appendChild(addSub);
      row.appendChild(subL);
    }
    list.appendChild(row);
  });
}
function renderHWSidebar() {
  const pw = document.getElementById('pinned-wrap');
  const pinned = [];
  subjects.forEach(s => (s.assignments || []).forEach(a => { if (a.pinned) pinned.push({ s, a }); }));
  if (pinned.length) {
    pw.innerHTML = `<div class="pinned-strip"><div class="pinned-strip-label">📌 pinned</div>${
      pinned.map(({s,a}) => `<button class="pinned-item" onclick="jumpHW('${s.id}','${a.id}')"><span>📌</span><span class="pinned-item-name">${esc(a.icon)} ${esc(a.name)}</span><span class="pinned-item-sub">${esc(s.name)}</span></button>`).join('')
    }</div>`;
  } else pw.innerHTML = '';
  _buildSubjects(false);
}
function renderExamSidebar() {
  document.getElementById('pinned-wrap').innerHTML = '';
  _buildSubjects(true);
}
function jumpHW(sid, aid) {
  mode = 'hw'; activeSid = sid; activeAid = aid; applyMode();
  const s = getSub(sid); if (s) { s.open = true; _saveOpenState(); }
  renderSidebar(); renderHW();
}

/* ═══════════════════════════════════════════════
   HW PAGE
═══════════════════════════════════════════════ */
function renderHW() {
  const main = document.getElementById('main-content');
  const subj = getSub(activeSid), asgn = subj ? getHW(activeSid, activeAid) : null;
  if (!asgn) { renderEmpty(); return; }
  if (!Array.isArray(asgn.tasks)) asgn.tasks = [];
  if (!Array.isArray(asgn.materialFiles)) asgn.materialFiles = [];
  if (!Array.isArray(asgn.materialLinks)) asgn.materialLinks = [];
  if (!Array.isArray(asgn.questionFiles)) asgn.questionFiles = [];
  if (!Array.isArray(asgn.questionLinks)) asgn.questionLinks = [];
  if (!Array.isArray(asgn.folderAttachments)) asgn.folderAttachments = [];
  if (!Array.isArray(asgn.folderLinks)) asgn.folderLinks = [];
  if (!asgn.status) asgn.status = 'untouched';

  const done = asgn.tasks.filter(t => t.done).length, total = asgn.tasks.length;
  const pct = total ? Math.round(done / total * 100) : 0;
  const overdue = asgn.dueDate && new Date(asgn.dueDate + 'T' + (asgn.dueTime || '23:59')) < new Date();
  const sbHtml = STATUSES.map(st => `<button class="sbtn ${asgn.status===st.k?st.ac:''}" data-status="${st.k}"><span class="sdot" style="background:${st.d}"></span>${st.l}</button>`).join('');
  const isSubmitted = !!asgn.submitted;

  const page = document.createElement('div'); page.className = 'memo-page';
  page.innerHTML = `
  <div class="crumb"><span class="cs">${esc(subj.icon)} ${esc(subj.name)}</span><span class="sep">›</span><span class="ct">${esc(asgn.icon)} ${esc(asgn.name)}</span></div>
  <div class="memo-hdr">
    <span class="memo-icon">${asgn.icon}</span>
    <div class="memo-fields">
      <input class="memo-title" value="${esc(asgn.name)}" placeholder="assignment title..." id="hw-title-inp"/>
      <div class="status-strip"><span class="sl">status :</span>${sbHtml}</div>
      <div class="date-row">
        <div class="df">
          <span class="dfl">start :</span>
          <div class="start-pill">
            <button type="button" class="date-trigger-btn" id="hw-start-btn">
              <span class="cal-icon">📅</span>
              <span id="hw-start-lbl">${asgn.startDate || 'pick date'}</span>
            </button>
            <button class="today-btn" id="hw-today">today</button>
          </div>
        </div>
        <div class="df">
          <span class="dfl dead">DEADLINE !</span>
          <div class="deadline-pill ${overdue?'overdue':''}">
            <button type="button" class="date-trigger-btn" id="hw-dl-btn" style="border:none;padding:.2rem .5rem;background:transparent;">
              <span class="cal-icon">🗓️</span>
              <span id="hw-dl-lbl" style="color:#c0392b;font-weight:700;">${asgn.dueDate||'pick date'}${asgn.dueTime?' '+asgn.dueTime:''}</span>
            </button>
            ${(asgn.dueDate||asgn.dueTime)?'<button class="dl-clear" id="hw-dl-clear">✕</button>':''}
          </div>
        </div>
      </div>
    </div>
  </div>
  <div class="card" style="margin-bottom:1.3rem">
    <div class="card-hdr">
      <span class="card-label">📬 submission</span>
      <button class="submit-toggle ${isSubmitted?'on':''}" id="hw-submit-btn"><span>${isSubmitted?'✅':'⬜'}</span>${isSubmitted?'Submitted!':'Mark as Submitted'}</button>
    </div>
    <div class="link-row">
      <span class="link-label">🔗 submit to :</span>
      <div class="link-wrap"><input type="url" class="link-inp" id="hw-submit-link" placeholder="paste submission link..." value="${esc(asgn.submitLink||'')}"/><button class="open-btn" id="hw-submit-open">open ↗</button></div>
    </div>
  </div>
  <div class="card" style="margin-bottom:1.3rem">
    <div class="two-col">
      <div>
        <div class="col-hdr"><span class="card-label">📎 materials</span><div class="col-btns"><button class="add-chip-btn" id="mat-file-btn">＋ file</button><button class="add-chip-btn blue" id="mat-link-btn">＋ link</button></div></div>
        <div class="chips-wrap" id="mat-chips"></div>
        <div id="mat-link-row" style="display:none" class="add-link-row"><input class="add-link-inp" id="mat-link-inp" type="url" placeholder="paste url..."/><button class="add-link-ok" id="mat-link-ok">add</button></div>
        <input type="file" id="mat-file-inp" style="display:none" multiple accept="image/*,.pdf,.doc,.docx,.pptx,.xlsx,.txt"/>
      </div>
      <div class="col-div"></div>
      <div>
        <div class="col-hdr"><span class="card-label">📋 question files</span><div class="col-btns"><button class="add-chip-btn" id="qf-file-btn">＋ file</button><button class="add-chip-btn blue" id="qf-link-btn">＋ link</button></div></div>
        <div class="chips-wrap" id="qf-chips"></div>
        <div id="qf-link-row" style="display:none" class="add-link-row"><input class="add-link-inp" id="qf-link-inp" type="url" placeholder="paste url..."/><button class="add-link-ok" id="qf-link-ok">add</button></div>
        <input type="file" id="qf-file-inp" style="display:none" multiple accept="image/*,.pdf,.doc,.docx,.pptx,.xlsx,.txt"/>
      </div>
    </div>
  </div>
  <div class="card" style="margin-bottom:1.3rem">
    <span class="card-label">🗒️ notes</span>
    <textarea class="notes-ta" id="hw-notes" placeholder="write notes for this assignment...">${esc(asgn.notes||'')}</textarea>
  </div>
  <div class="task-lbl">✦ task checklist</div>
  <div class="task-list" id="task-list"></div>
  <div class="add-task-row" id="add-task-row"><span>＋</span> add task</div>
  <div class="progress-section">
    <div class="progress-row"><span class="progress-text">progress</span><span class="progress-pct">${done}/${total} (${pct}%)</span></div>
    <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
  </div>
  <div class="card" style="margin-bottom:1.3rem;margin-top:1.3rem">
    <div class="card-hdr">
      <span class="card-label">🗂️ assignment files</span>
      <div class="folder-attach-btns">
        <button class="add-chip-btn" id="fa-file-btn">📁 upload</button>
        <button class="add-chip-btn" id="fa-photo-btn">🖼️ photo</button>
        <button class="add-chip-btn blue" id="fa-link-btn">🔗 link</button>
      </div>
    </div>
    <div class="chips-wrap" id="fa-chips"></div>
    <div id="fa-link-row" style="display:none" class="add-link-row"><input class="add-link-inp" id="fa-link-inp" type="url" placeholder="paste url..."/><button class="add-link-ok" id="fa-link-ok">add</button></div>
    <input type="file" id="fa-file-inp" style="display:none" multiple accept=".pdf,.doc,.docx,.pptx,.xlsx,.txt,.zip"/>
    <input type="file" id="fa-photo-inp" style="display:none" multiple accept="image/*"/>
  </div>`;

  _bindHW(page, subj, asgn);
  main.innerHTML = ''; main.appendChild(page);
  _renderChips('mat-chips', asgn.materialFiles, asgn.materialLinks,
    i => { asgn.materialFiles.splice(i,1); save(); _renderChips('mat-chips',asgn.materialFiles,asgn.materialLinks,null,null); },
    i => { asgn.materialLinks.splice(i,1); save(); _renderChips('mat-chips',asgn.materialFiles,asgn.materialLinks,null,null); });
  _renderChips('qf-chips', asgn.questionFiles, asgn.questionLinks,
    i => { asgn.questionFiles.splice(i,1); save(); _renderChips('qf-chips',asgn.questionFiles,asgn.questionLinks,null,null); },
    i => { asgn.questionLinks.splice(i,1); save(); _renderChips('qf-chips',asgn.questionFiles,asgn.questionLinks,null,null); });
  _renderFAChips(asgn);
  renderTasks(asgn);
}

function _bindHW(page, subj, asgn) {
  page.querySelector('#hw-title-inp').addEventListener('change', function() { asgn.name = this.value; save(); renderSidebar(); });
  page.querySelectorAll('.sbtn').forEach(b => b.addEventListener('click', () => { asgn.status = b.dataset.status; save(); renderSidebar(); renderHW(); }));
  page.querySelector('#hw-submit-btn').addEventListener('click', () => { asgn.submitted = !asgn.submitted; if (asgn.submitted) asgn.status = 'submitted'; save(); renderSidebar(); renderHW(); });
  page.querySelector('#hw-submit-link').addEventListener('change', function() { asgn.submitLink = this.value.trim(); save(); });
  page.querySelector('#hw-submit-open').addEventListener('click', () => { const u = page.querySelector('#hw-submit-link').value.trim(); if (u) open(u, '_blank'); });
  page.querySelector('#hw-start-btn').addEventListener('click', () => {
    openCQPicker({ date: asgn.startDate, showTime: false, title: '🌸 start date', callback: (d) => {
      asgn.startDate = d; save();
      const lbl = page.querySelector('#hw-start-lbl'); if (lbl) lbl.textContent = d;
    }});
  });
  page.querySelector('#hw-today').addEventListener('click', () => {
    asgn.startDate = iso(); save();
    const lbl = page.querySelector('#hw-start-lbl'); if (lbl) lbl.textContent = iso();
  });
  page.querySelector('#hw-dl-btn').addEventListener('click', () => {
    openCQPicker({ date: asgn.dueDate, time: asgn.dueTime, showTime: true, title: '🗓️ deadline', callback: (d, t) => {
      asgn.dueDate = d; asgn.dueTime = t || null; save(); renderHW();
    }});
  });
  const dlc = page.querySelector('#hw-dl-clear');
  if (dlc) dlc.addEventListener('click', () => askDelete('clear deadline? 🥺', '', () => { asgn.dueDate = null; asgn.dueTime = null; save(); renderHW(); }));
  _bindFileChip(page,'#mat-file-btn','#mat-file-inp','#mat-link-btn','#mat-link-row','#mat-link-inp','#mat-link-ok',asgn,'materialFiles','materialLinks','mat-chips');
  _bindFileChip(page,'#qf-file-btn','#qf-file-inp','#qf-link-btn','#qf-link-row','#qf-link-inp','#qf-link-ok',asgn,'questionFiles','questionLinks','qf-chips');
  const fafi = page.querySelector('#fa-file-inp'), fapi = page.querySelector('#fa-photo-inp');
  page.querySelector('#fa-file-btn').addEventListener('click', () => fafi.click());
  page.querySelector('#fa-photo-btn').addEventListener('click', () => fapi.click());
  [fafi, fapi].forEach(inp => inp.addEventListener('change', function() {
    readFilesAsDataURL(this, file => { asgn.folderAttachments.push(file); save(); _renderFAChips(asgn); });
  }));
  const falr = page.querySelector('#fa-link-row'), fali = page.querySelector('#fa-link-inp');
  page.querySelector('#fa-link-btn').addEventListener('click', () => { falr.style.display = falr.style.display === 'none' ? 'flex' : 'none'; if (falr.style.display === 'flex') setTimeout(() => fali.focus(), 40); });
  const commitFA = () => { const u = fali.value.trim(); if (!u) return; asgn.folderLinks.push({ id: uid(), url: u }); save(); _renderFAChips(asgn); fali.value = ''; falr.style.display = 'none'; };
  page.querySelector('#fa-link-ok').addEventListener('click', commitFA);
  fali.addEventListener('keydown', e => { if (e.key === 'Enter') commitFA(); });
  page.querySelector('#add-task-row').addEventListener('click', addTask);
  page.querySelector('#hw-notes').addEventListener('input', function() { asgn.notes = this.value; save(); });
}

function _bindFileChip(page, fileBtnSel, fileInpSel, linkBtnSel, linkRowSel, linkInpSel, linkOkSel, asgn, fileKey, linkKey, chipsId) {
  const fi = page.querySelector(fileInpSel);
  page.querySelector(fileBtnSel).addEventListener('click', () => fi.click());
  fi.addEventListener('change', function() {
    readFilesAsDataURL(this, file => {
      if (!Array.isArray(asgn[fileKey])) asgn[fileKey] = [];
      asgn[fileKey].push(file);
      save();
      _renderChips(chipsId, asgn[fileKey], asgn[linkKey] || [],
        i => { asgn[fileKey].splice(i,1); save(); _renderChips(chipsId,asgn[fileKey],asgn[linkKey]||[],null,null); },
        i => { asgn[linkKey].splice(i,1); save(); _renderChips(chipsId,asgn[fileKey]||[],asgn[linkKey],null,null); });
    });
  });
  const lr = page.querySelector(linkRowSel), li = page.querySelector(linkInpSel);
  page.querySelector(linkBtnSel).addEventListener('click', () => { lr.style.display = lr.style.display === 'none' ? 'flex' : 'none'; if (lr.style.display === 'flex') setTimeout(() => li.focus(), 40); });
  const commit = () => {
    const u = li.value.trim(); if (!u) return;
    if (!Array.isArray(asgn[linkKey])) asgn[linkKey] = [];
    asgn[linkKey].push({ id: uid(), url: u }); save();
    _renderChips(chipsId, asgn[fileKey] || [], asgn[linkKey],
      i => { asgn[fileKey].splice(i,1); save(); _renderChips(chipsId,asgn[fileKey],asgn[linkKey]||[],null,null); },
      i => { asgn[linkKey].splice(i,1); save(); _renderChips(chipsId,asgn[fileKey]||[],asgn[linkKey],null,null); });
    li.value = ''; lr.style.display = 'none';
  };
  page.querySelector(linkOkSel).addEventListener('click', commit);
  li.addEventListener('keydown', e => { if (e.key === 'Enter') commit(); });
}

function _renderChips(cid, files, links, onFileDel, onLinkDel) {
  const c = document.getElementById(cid); if (!c) return; c.innerHTML = '';
  const safeFiles = Array.isArray(files) ? files : [];
  const safeLinks = Array.isArray(links) ? links : [];
  if (!safeFiles.length && !safeLinks.length) { c.innerHTML = '<span class="chip-empty">nothing yet~</span>'; return; }
  safeFiles.forEach((f, i) => {
    const img = f.type && f.type.startsWith('image/');
    const chip = document.createElement('div'); chip.className = 'file-chip'; chip.title = 'click to open';
    chip.innerHTML = `<span>${img?'🖼️':fileIcon(f.name)}</span><span class="chip-name">${esc(f.name)}</span><button class="chip-del">✕</button>`;
    chip.addEventListener('click', e => { if (e.target.classList.contains('chip-del')) return; _withFile(f, () => img ? openLightbox(f.data) : dlFile(f)); });
    chip.querySelector('.chip-del').addEventListener('click', e => { e.stopPropagation(); if (onFileDel) askDelete('delete file?', `<strong>"${esc(f.name)}"</strong>`, () => onFileDel(i)); });
    c.appendChild(chip);
  });
  safeLinks.forEach((l, i) => {
    const url = typeof l === 'string' ? l : (l.url || '');
    const label = url.replace(/^https?:\/\//, '').split('/')[0] || url;
    const chip = document.createElement('div'); chip.className = 'link-chip'; chip.title = url;
    chip.innerHTML = `<span>🔗</span><span class="link-chip-name">${esc(label)}</span><button class="link-chip-del">✕</button>`;
    chip.querySelector('.link-chip-name').addEventListener('click', () => { if (url) window.open(url, '_blank'); });
    chip.querySelector('.link-chip-del').addEventListener('click', e => { e.stopPropagation(); if (onLinkDel) askDelete('delete link?', '', () => onLinkDel(i)); });
    c.appendChild(chip);
  });
}
function _renderFAChips(asgn) {
  _renderChips('fa-chips', asgn.folderAttachments || [], asgn.folderLinks || [],
    i => { asgn.folderAttachments.splice(i,1); save(); _renderFAChips(asgn); },
    i => { asgn.folderLinks.splice(i,1); save(); _renderFAChips(asgn); });
}
function dlFile(f) { const a = document.createElement('a'); a.href = f.data; a.download = f.name; a.click(); }
function fileIcon(n) { const e = n.split('.').pop().toLowerCase(); return {pdf:'📄',doc:'📝',docx:'📝',pptx:'📊',ppt:'📊',xlsx:'📋',xls:'📋'}[e] || '📎'; }

/* ── Tasks ── */
function renderTasks(asgn) {
  const list = document.getElementById('task-list'); if (!list) return; list.innerHTML = '';
  (asgn.tasks || []).forEach((t, i) => {
    const card = document.createElement('div'); card.className = 'task-card';
    const mainRow = document.createElement('div'); mainRow.className = 'task-main';
    const chk = document.createElement('div'); chk.className = 'task-chk' + (t.done ? ' done' : ''); chk.innerHTML = t.done ? '✓' : '';
    chk.addEventListener('click', () => { t.done = !t.done; save(); renderHW(); renderSidebar(); });
    const num = document.createElement('span'); num.className = 'task-num'; num.textContent = t.number + '.';
    const inp = document.createElement('input'); inp.className = 'task-inp' + (t.done ? ' done' : ''); inp.value = t.label || ''; inp.placeholder = `task no. ${t.number}...`;
    inp.addEventListener('change', function() { t.label = this.value; save(); renderSidebar(); });
    const hasA = (t.links && t.links.length) || (t.photos && t.photos.length);
    const exp = document.createElement('button'); exp.className = 'task-exp'; exp.textContent = hasA ? '🔗📎' : '+ answers';
    exp.addEventListener('click', () => { const p = card.querySelector('.task-attach'); p.classList.toggle('open'); exp.textContent = p.classList.contains('open') ? '▲ close' : (hasA ? '🔗📎' : '+ answers'); });
    const del = document.createElement('button'); del.className = 'task-del'; del.textContent = '🗑';
    del.addEventListener('click', () => {
      const lbl = t.label || 'no.' + t.number;
      askDelete('delete task? 🥺', `<strong>"${esc(lbl)}"</strong>`, () => {
        asgn.tasks.splice(i, 1);
        asgn.tasks.forEach((tt, idx) => tt.number = idx + 1);
        save(); renderHW(); renderSidebar();
      });
    });
    mainRow.append(chk, num, inp, exp, del);
    const panel = document.createElement('div'); panel.className = 'task-attach'; panel.innerHTML = _buildAttach(t, i); _bindAttach(panel, i, asgn);
    card.append(mainRow, panel); list.appendChild(card);
  });
}

function addTask() {
  const asgn = getHW(activeSid, activeAid); if (!asgn) return;
  if (!Array.isArray(asgn.tasks)) asgn.tasks = [];
  const maxN = asgn.tasks.length > 0 ? Math.max(...asgn.tasks.map(t => t.number || 0)) : 0;
  asgn.tasks.push(_normalizeTask({ number: maxN + 1, label: '', done: false, links: [], photos: [] }, maxN));
  save(); renderHW(); renderSidebar();
  setTimeout(() => { const ins = document.querySelectorAll('.task-inp'); if (ins.length) ins[ins.length - 1].focus(); }, 60);
}

function _buildAttach(t, i) {
  const links = t.links || [];
  let h = links.map((l, li) => { const url = typeof l === 'string' ? l : (l.url || ''); return `<div class="attach-row"><span class="attach-lbl">🔗 link</span><div class="link-inp-wrap"><input class="ta-inp" type="url" value="${esc(url)}" data-li="${li}"/><button class="ta-open" data-lo="${li}">open ↗</button><button class="chip-del" data-ld="${li}">✕</button></div></div>`; }).join('');
  h += `<div class="attach-row"><span class="attach-lbl"></span><button class="add-chip-btn" data-al="${i}" style="margin:0">＋ add link</button></div>`;
  const photos = t.photos || [];
  h += `<div class="attach-row" style="align-items:flex-start"><span class="attach-lbl" style="padding-top:6px">📸 photo</span><div class="photo-chips" id="pchips-${i}">`;
  photos.forEach((p, pi) => { const src = typeof p === 'string' ? p : (p.data || ''); h += `<div class="photo-chip"><img src="${src}" alt=""/><button class="photo-chip-del" data-pd="${pi}">✕</button></div>`; });
  h += `<label class="photo-add"><span style="pointer-events:none">📷</span><input type="file" accept="image/*" multiple data-pu="${i}"/></label></div></div>`;
  return h;
}
function _bindAttach(panel, i, asgn) {
  panel.querySelectorAll('.ta-inp').forEach(inp => inp.addEventListener('change', function() {
    if (!Array.isArray(asgn.tasks[i].links)) asgn.tasks[i].links = [];
    const li2 = parseInt(this.dataset.li);
    const existing = asgn.tasks[i].links[li2];
    asgn.tasks[i].links[li2] = existing && existing.id ? { ...existing, url: this.value.trim() } : { id: uid(), url: this.value.trim() };
    save();
  }));
  panel.querySelectorAll('[data-lo]').forEach(b => b.addEventListener('click', () => { const l = (asgn.tasks[i].links || [])[parseInt(b.dataset.lo)]; const u = typeof l === 'string' ? l : (l && l.url); if (u) window.open(u, '_blank'); }));
  panel.querySelectorAll('[data-ld]').forEach(b => b.addEventListener('click', () => askDelete('delete link?', '', () => { asgn.tasks[i].links.splice(parseInt(b.dataset.ld), 1); save(); renderHW(); })));
  panel.querySelectorAll('[data-al]').forEach(b => b.addEventListener('click', () => {
    if (!Array.isArray(asgn.tasks[i].links)) asgn.tasks[i].links = [];
    asgn.tasks[i].links.push({ id: uid(), url: '' }); save(); renderHW();
    setTimeout(() => { const cards = document.querySelectorAll('.task-card'); if (cards[i]) { const p = cards[i].querySelector('.task-attach'); if (p) p.classList.add('open'); } }, 60);
  }));
  panel.querySelectorAll('.photo-chip img').forEach(img => img.addEventListener('click', () => { if (img.src) openLightbox(img.src); }));
  panel.querySelectorAll('[data-pd]').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); askDelete('delete photo?', '', () => { asgn.tasks[i].photos.splice(parseInt(b.dataset.pd), 1); save(); renderHW(); }); }));
  panel.querySelectorAll('[data-pu]').forEach(inp => inp.addEventListener('change', function() {
    readFilesAsDataURL(this, file => {
      if (!Array.isArray(asgn.tasks[i].photos)) asgn.tasks[i].photos = [];
      asgn.tasks[i].photos.push({ id: file.id, data: file.data });
      save(); renderHW();
    });
  }));
}

/* ═══════════════════════════════════════════════
   EXAM PAGE
   CHANGES:
   - All Indonesian text → English
   - Sources & Collections: input field + proper link button
     that shows title/label when link is set
═══════════════════════════════════════════════ */
function renderExam() {
  clearInterval(_cdInt);
  const main = document.getElementById('main-content');
  const s = getSub(activeESid), f = s ? getEF(activeESid, activeEFid) : null;
  if (!f) { renderEmpty(); return; }
  if (!Array.isArray(f.materiList)) f.materiList = [];
  f.materiList = f.materiList.map(_normalizeMateri);

  const tc = typeClass(f.examType), tn = EXAM_TYPES[f.examType] || f.examType;
  const done = f.materiList.filter(m => m.done).length, total = f.materiList.length;
  const pct = total ? Math.round(done / total * 100) : 0;
  const calEv = examEvents.find(ev => ev.folderId === f.id);
  const displayDate = f.examDate || calEv?.date || null;
  const displayTime = f.examTime || calEv?.time || null;
  const displayRoom = f.examRoom || calEv?.room || '';

  const cdHtml = displayDate ? `
    <div class="cd-timer">
      <div class="cd-unit"><span class="cd-num" id="cd-d">--</span><span class="cd-unit-lbl">days</span></div>
      <span class="cd-sep">:</span>
      <div class="cd-unit"><span class="cd-num" id="cd-h">--</span><span class="cd-unit-lbl">hrs</span></div>
      <span class="cd-sep">:</span>
      <div class="cd-unit"><span class="cd-num" id="cd-m">--</span><span class="cd-unit-lbl">min</span></div>
      <span class="cd-sep">:</span>
      <div class="cd-unit"><span class="cd-num" id="cd-s">--</span><span class="cd-unit-lbl">sec</span></div>
    </div>` : `<div style="font-size:.83rem;opacity:.7;margin:.3rem 0">set exam date to start countdown~</div>`;

  const matHtml = f.materiList.map((m, i) => `
    <div class="materi-item" id="mi-${i}">
      <div class="materi-main">
        <div class="materi-chk ${m.done?'done':''}" data-mi="${i}">${m.done?'✓':''}</div>
        <input class="materi-name-inp ${m.done?'done':''}" value="${esc(m.name||'')}" placeholder="material name..." data-mn="${i}"/>
        <div class="materi-btns">
          ${(m.links&&m.links.length)||(m.files&&m.files.length)?'<span style="font-size:.65rem;color:#b899e0">📎</span>':''}
          <button class="materi-att-btn" data-mlink="${i}">🔗 link</button>
          <label class="materi-att-btn" style="cursor:pointer;display:flex;align-items:center">📁 file<input type="file" data-mfile="${i}" style="display:none" accept="image/*,.pdf,.doc,.docx,.pptx"/></label>
          <button class="materi-del" data-mdel="${i}">🗑</button>
        </div>
      </div>
      <div class="materi-attachments ${(m.links&&m.links.length)||(m.files&&m.files.length)?'open':''}" id="ma-${i}">
        ${(m.links||[]).map((l,li)=>{ const u=typeof l==='string'?l:(l.url||''); return `<div class="link-chip"><span>🔗</span><span class="link-chip-name" data-open="${esc(u)}">${esc(u.replace(/^https?:\/\//,'').split('/')[0]||u)}</span><button class="link-chip-del" data-dml="${i}-${li}">✕</button></div>`; }).join('')}
        ${(m.files||[]).map((fl,fi)=>`<div class="file-chip" style="background:linear-gradient(135deg,#f3eeff,#e8dcf8)"><span>${fileIcon(fl.name)}</span><span class="chip-name">${esc(fl.name)}</span><button class="chip-del" data-dmf="${i}-${fi}">✕</button></div>`).join('')}
      </div>
    </div>`).join('');

  // Helper: build a source item with URL input + link button
  function srcItem(label, key, val, btnId, inpId) {
    const hasLink = !!val;
    const btnLabel = hasLink ? _sourceLinkTitle(val, label) : `open ${label} ↗`;
    return `
      <div class="source-item">
        <span class="source-lbl">${label}</span>
        <input class="source-url-inp" type="url" id="${inpId}" placeholder="paste link here..." value="${esc(val||'')}"/>
        <button class="source-link-btn ${hasLink?'has-link':'no-link'}" id="${btnId}" title="${esc(val||'')}">
          <span class="source-link-btn-text">${esc(btnLabel)}</span>
        </button>
      </div>`;
  }

  const page = document.createElement('div'); page.className = 'exam-page';
  page.innerHTML = `
  <div class="crumb exam-crumb"><span class="cs">${esc(s.icon)} ${esc(s.name)}</span><span class="sep">›</span><span class="ct">${f.icon} ${esc(f.name)}</span></div>
  <div class="exam-hdr">
    <div class="exam-hdr-left">
      <div class="exam-title-row">
        <span class="exam-type-badge ${tc}">${tn}</span>
        <input class="exam-title-inp" value="${esc(f.name)}" placeholder="exam name..." id="ef-title"/>
      </div>
      ${displayRoom?`<div style="font-size:.75rem;color:#9a7ac8;font-weight:600;margin-top:.2rem">📍 ${esc(displayRoom)}</div>`:''}
    </div>
    <div class="countdown-box ${displayDate?'':'no-date'}">
      <div class="cd-label">⏳ exam countdown</div>
      ${cdHtml}
      <div class="exam-when-row">
        <span class="exam-when-lbl">📅</span>
        <button type="button" class="exam-inp" id="ef-date-btn" style="cursor:pointer;font-size:.73rem;font-weight:700;">${displayDate||'pick date'}</button>
        <span class="exam-when-lbl">⏰</span>
        <button type="button" class="exam-inp" id="ef-time-btn" style="cursor:pointer;font-size:.73rem;font-weight:700;">${displayTime||'pick time'}</button>
        <span class="exam-when-lbl">📍</span><input class="exam-room-inp" id="ef-room" placeholder="room..." value="${esc(displayRoom)}"/>
      </div>
    </div>
  </div>
  <div class="exam-card">
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:.8rem">
      <span class="exam-card-label">📌 sources & collections</span>
    </div>
    <div class="sources-grid">
      ${srcItem('📗 Main Source (Book)', 'mainSource', f.mainSource, 'src-main-btn', 'src-main-inp')}
      ${srcItem('📊 PPT Slides', 'pptLink', f.pptLink, 'src-ppt-btn', 'src-ppt-inp')}
      ${srcItem('📁 Exam Collections', 'examCollections', f.examCollections, 'src-ec-btn', 'src-ec-inp')}
    </div>
  </div>
  <div class="exam-card">
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:.75rem">
      <span class="exam-card-label">📝 study materials checklist</span>
      <span style="font-size:.73rem;font-weight:700;color:#9b6fd4" id="materi-pct">${done}/${total} (${pct}%)</span>
    </div>
    <div class="materi-list" id="materi-list">${matHtml}</div>
    <div class="materi-progress"><div class="materi-pbar"><div class="materi-pfill" id="materi-fill" style="width:${pct}%"></div></div></div>
    <div class="add-materi-btn" id="add-materi"><span>＋</span> add material</div>
  </div>
  <div class="exam-card">
    <span class="exam-card-label">🗒️ notes</span>
    <textarea class="notes-ta exam-notes-ta" id="ef-notes" placeholder="write notes for this exam...">${esc(f.notes||'')}</textarea>
  </div>`;

  _bindExam(page, s, f);
  main.innerHTML = ''; main.appendChild(page);
  if (displayDate) _startCD({ ...f, examDate: displayDate, examTime: displayTime });
}

/* Helper: extract a readable title from a URL for the button label */
function _sourceLinkTitle(url, fallback) {
  try {
    const u = new URL(url);
    // Google Drive: try to extract folder/file name hint from path
    const host = u.hostname.replace(/^www\./, '');
    if (host === 'drive.google.com') return '📂 Open Google Drive';
    if (host === 'docs.google.com') return '📄 Open Google Docs';
    if (host.includes('youtube')) return '▶ Open YouTube';
    // Generic: show host without www
    return `↗ Open ${host}`;
  } catch {
    return fallback || 'open link ↗';
  }
}

function _bindExam(page, s, f) {
  page.querySelector('#ef-title').addEventListener('change', function() { f.name = this.value; save(); renderSidebar(); });
  page.querySelector('#ef-date-btn').addEventListener('click', () => {
    openCQPicker({ date: f.examDate, showTime: false, title: '📅 exam date', callback: (d) => {
      f.examDate = d; _syncFolderToCalEvent(f); save();
      const btn = page.querySelector('#ef-date-btn'); if (btn) btn.textContent = d;
      _startCD(f);
    }});
  });
  page.querySelector('#ef-time-btn').addEventListener('click', () => {
    openCQPicker({ date: f.examDate || iso(), time: f.examTime, showTime: true, title: '⏰ exam time', callback: (d, t) => {
      f.examTime = t || null; _syncFolderToCalEvent(f); save();
      const btn = page.querySelector('#ef-time-btn'); if (btn) btn.textContent = t || 'pick time';
      _startCD(f);
    }});
  });
  page.querySelector('#ef-room').addEventListener('change', function() { f.examRoom = this.value.trim(); _syncFolderToCalEvent(f); save(); });

  // Source & Collections bindings: input saves value, button opens link
  [
    ['#src-main-inp', '#src-main-btn', 'mainSource'],
    ['#src-ppt-inp',  '#src-ppt-btn',  'pptLink'],
    ['#src-ec-inp',   '#src-ec-btn',   'examCollections'],
  ].forEach(([inpSel, btnSel, key]) => {
    const inp = page.querySelector(inpSel);
    const btn = page.querySelector(btnSel);
    const updateBtn = () => {
      const val = f[key];
      if (val) {
        btn.className = 'source-link-btn has-link';
        btn.title = val;
        btn.querySelector('.source-link-btn-text').textContent = _sourceLinkTitle(val, 'open link ↗');
      } else {
        btn.className = 'source-link-btn no-link';
        btn.title = '';
        btn.querySelector('.source-link-btn-text').textContent = 'open link ↗';
      }
    };
    inp.addEventListener('change', function() {
      f[key] = this.value.trim(); save(); updateBtn();
    });
    inp.addEventListener('input', function() {
      // live update button state while typing
      f[key] = this.value.trim(); updateBtn();
    });
    btn.addEventListener('click', () => {
      if (f[key]) window.open(f[key], '_blank');
    });
  });

  page.querySelectorAll('[data-mi]').forEach(el => el.addEventListener('click', () => {
    const i = parseInt(el.dataset.mi); f.materiList[i].done = !f.materiList[i].done; save();
    el.innerHTML = f.materiList[i].done ? '✓' : ''; el.classList.toggle('done', f.materiList[i].done);
    const ni = page.querySelector(`[data-mn="${i}"]`); if (ni) ni.classList.toggle('done', f.materiList[i].done);
    _updMatPct(f);
  }));
  page.querySelectorAll('[data-mn]').forEach(inp => inp.addEventListener('change', function() { f.materiList[parseInt(this.dataset.mn)].name = this.value; save(); }));
  page.querySelectorAll('[data-mlink]').forEach(btn => btn.addEventListener('click', () => {
    const i = parseInt(btn.dataset.mlink); const u = prompt('Paste link for this material~');
    if (u && u.trim()) { if (!Array.isArray(f.materiList[i].links)) f.materiList[i].links = []; f.materiList[i].links.push({ id: uid(), url: u.trim() }); save(); renderExam(); }
  }));
  page.querySelectorAll('[data-mfile]').forEach(inp => inp.addEventListener('change', function() {
    const i = parseInt(this.dataset.mfile);
    readFilesAsDataURL(this, file => {
      if (!Array.isArray(f.materiList[i].files)) f.materiList[i].files = [];
      f.materiList[i].files.push(file);
      save(); renderExam();
    });
  }));
  page.querySelectorAll('[data-mdel]').forEach(btn => btn.addEventListener('click', () => askDelete('delete material?', '', () => { f.materiList.splice(parseInt(btn.dataset.mdel), 1); save(); renderExam(); })));
  page.querySelectorAll('[data-open]').forEach(el => el.addEventListener('click', () => window.open(el.dataset.open, '_blank')));
  page.querySelectorAll('[data-dml]').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); const [mi, li] = b.dataset.dml.split('-').map(Number); askDelete('remove link?', '', () => { f.materiList[mi].links.splice(li, 1); save(); renderExam(); }); }));
  page.querySelectorAll('[data-dmf]').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); const [mi, fi] = b.dataset.dmf.split('-').map(Number); askDelete('remove file?', '', () => { f.materiList[mi].files.splice(fi, 1); save(); renderExam(); }); }));
  page.querySelector('#add-materi').addEventListener('click', () => {
    f.materiList.push(_normalizeMateri({ name: '', done: false, links: [], files: [] }));
    save(); renderExam();
    setTimeout(() => { const ins = document.querySelectorAll('.materi-name-inp'); if (ins.length) ins[ins.length - 1].focus(); }, 60);
  });
  page.querySelector('#ef-notes').addEventListener('input', function() { f.notes = this.value; save(); });
}

function _syncFolderToCalEvent(f) {
  if (!f.examDate) return;
  const existing = examEvents.findIndex(ev => ev.folderId === f.id);
  const ev = { id: existing >= 0 ? examEvents[existing].id : uid(), folderId: f.id, date: f.examDate, time: f.examTime || null, room: f.examRoom || '' };
  if (existing >= 0) examEvents[existing] = ev; else examEvents.push(ev);
}

function _updMatPct(f) {
  const done = (f.materiList || []).filter(m => m.done).length, total = (f.materiList || []).length;
  const pct = total ? Math.round(done / total * 100) : 0;
  const fill = document.getElementById('materi-fill'); if (fill) fill.style.width = pct + '%';
  const lbl = document.getElementById('materi-pct'); if (lbl) lbl.textContent = `${done}/${total} (${pct}%)`;
}

function _startCD(f) { clearInterval(_cdInt); _updCD(f); _cdInt = setInterval(() => _updCD(f), 1000); }
function _updCD(f) {
  if (!f || !f.examDate) return;
  const timeStr = f.examTime || '09:00';
  const [yr, mo, dy] = f.examDate.split('-').map(Number);
  const [hr, mn] = timeStr.split(':').map(Number);
  const target = new Date(yr, mo - 1, dy, hr, mn, 0);
  const now = new Date(), diff = target - now;
  const dd = document.getElementById('cd-d'), dh = document.getElementById('cd-h'), dm = document.getElementById('cd-m'), ds = document.getElementById('cd-s');
  if (!dd) { clearInterval(_cdInt); return; }
  if (diff <= 0) { [dd, dh, dm, ds].forEach(el => { if (el) el.textContent = '00'; }); return; }
  const d = Math.floor(diff / 86400000), h = Math.floor((diff % 86400000) / 3600000), m = Math.floor((diff % 3600000) / 60000), sec = Math.floor((diff % 60000) / 1000);
  dd.textContent = String(d).padStart(2, '0');
  dh.textContent = String(h).padStart(2, '0');
  dm.textContent = String(m).padStart(2, '0');
  ds.textContent = String(sec).padStart(2, '0');
}

/* ═══════════════════════════════════════════════
   CALENDAR MODAL
═══════════════════════════════════════════════ */
function openCal() { document.getElementById('cal-modal-overlay').classList.remove('hidden'); renderCalContent(); }
function closeCal() { document.getElementById('cal-modal-overlay').classList.add('hidden'); }
document.getElementById('cal-modal-overlay').addEventListener('click', function(e) { if (e.target === this) closeCal(); });
document.getElementById('cal-prev').addEventListener('click', () => { _calMonth = new Date(_calMonth.getFullYear(), _calMonth.getMonth() - 1, 1); renderCalContent(); });
document.getElementById('cal-next').addEventListener('click', () => { _calMonth = new Date(_calMonth.getFullYear(), _calMonth.getMonth() + 1, 1); renderCalContent(); });
document.getElementById('add-ev-btn').addEventListener('click', () => openEVModal());
document.getElementById('cal-today-btn').addEventListener('click', () => { _calMonth = new Date(); renderCalContent(); });

function renderCalContent() {
  const yr = _calMonth.getFullYear(), mo = _calMonth.getMonth();
  const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  const DOWS = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  const todayStr = iso();
  document.getElementById('cal-month-lbl').textContent = MONTHS[mo] + ' ' + yr;
  const grid = document.getElementById('cal-grid'); grid.innerHTML = '';
  DOWS.forEach(d => { const el = document.createElement('div'); el.className = 'cal-dow'; el.textContent = d; grid.appendChild(el); });
  const firstDay = new Date(yr, mo, 1).getDay(), dIM = new Date(yr, mo + 1, 0).getDate();
  for (let i = 0; i < firstDay; i++) { const prev = new Date(yr, mo, -(firstDay - 1 - i)); const el = document.createElement('div'); el.className = 'cal-cell other-m'; el.innerHTML = `<div class="cal-date-num">${prev.getDate()}</div>`; grid.appendChild(el); }
  for (let d = 1; d <= dIM; d++) {
    const ds = `${yr}-${String(mo+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
    const dayEvs = examEvents.filter(ev => ev.date === ds);
    const isToday = ds === todayStr;
    const el = document.createElement('div'); el.className = 'cal-cell' + (isToday?' today-c':'') + (dayEvs.length?' has-ev':'');
    el.dataset.date = ds;
    el.innerHTML = `<div class="cal-date-num">${d}</div>${dayEvs.map(ev => { const r = findEF(ev.folderId); if (!r) return ''; const tc = typeClass(r.f.examType); return `<div class="cal-ev ${tc}-ev" title="${esc(r.s.name)} — ${esc(r.f.name)}">${esc(r.f.name)}</div>`; }).join('')}`;
    el.addEventListener('click', e => { if (e.target.classList.contains('cal-ev')) return; document.getElementById('ev-date').value = ds; openEVModal(); });
    el.querySelectorAll('.cal-ev').forEach((evEl, eidx) => { evEl.addEventListener('click', e => { e.stopPropagation(); const ev = dayEvs[eidx]; if (!ev) return; const r = findEF(ev.folderId); if (!r) return; closeCal(); activeESid = r.s.id; activeEFid = r.f.id; r.s.open = true; _saveOpenState(); renderSidebar(); renderExam(); }); });
    grid.appendChild(el);
  }
  const filled = firstDay + dIM, rem = (7 - filled % 7) % 7;
  for (let i = 1; i <= rem; i++) { const el = document.createElement('div'); el.className = 'cal-cell other-m'; el.innerHTML = `<div class="cal-date-num">${i}</div>`; grid.appendChild(el); }

  const now = new Date();
  const upcoming = examEvents.filter(ev => {
    if (!ev.date) return false;
    const [ey, em, ed] = ev.date.split('-').map(Number);
    const [eh, emn] = (ev.time || '23:59').split(':').map(Number);
    return new Date(ey, em - 1, ed, eh, emn) >= now;
  }).sort((a, b) => a.date.localeCompare(b.date));

  const upList = document.getElementById('upcoming-list'); upList.innerHTML = '';
  if (!upcoming.length) { upList.innerHTML = '<div class="no-upcoming">no upcoming exams~</div>'; return; }
  upcoming.forEach((ev, idx) => {
    const r = findEF(ev.folderId); if (!r) return;
    const [ey, em, ed] = ev.date.split('-').map(Number);
    const dt = new Date(ey, em - 1, ed);
    const dLeft = Math.ceil((dt - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
    const MONS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    const tc = typeClass(r.f.examType);
    const item = document.createElement('div'); item.className = 'upcoming-item';
    item.innerHTML = `
      <div class="upcoming-date-box"><div class="udb-day">${String(dt.getDate()).padStart(2,'0')}</div><div class="udb-mon">${MONS[dt.getMonth()]}</div></div>
      <div class="upcoming-info">
        <div class="upcoming-name">${esc(r.s.icon)} ${esc(r.s.name)} — ${esc(r.f.name)}</div>
        <div class="upcoming-meta">
          <span class="exam-type-badge ${tc}" style="font-size:.58rem;padding:.04rem .45rem">${EXAM_TYPES[r.f.examType]||r.f.examType}</span>
          ${ev.time?`⏰ ${ev.time}`:''}
          ${ev.room?`📍 ${esc(ev.room)}`:''}
        </div>
      </div>
      <div class="upcoming-right"><div class="upcoming-days">${dLeft}</div><div class="upcoming-dl">days left</div></div>
      <button class="upcoming-del" data-idx="${idx}">🗑</button>`;
    item.addEventListener('click', e => { if (e.target.classList.contains('upcoming-del') || e.target.closest('.upcoming-del')) return; closeCal(); activeESid = r.s.id; activeEFid = r.f.id; r.s.open = true; _saveOpenState(); renderSidebar(); renderExam(); });
    item.querySelector('.upcoming-del').addEventListener('click', e => { e.stopPropagation(); askDelete('delete schedule?', '', () => { const gi = examEvents.findIndex(ev2 => ev2.id === ev.id); if (gi >= 0) examEvents.splice(gi, 1); save(); renderCalContent(); }); });
    upList.appendChild(item);
  });
}

/* ═══════════════════════════════════════════════
   COQUETTE DATE/TIME PICKER
═══════════════════════════════════════════════ */
let _cqPickerMonth = new Date();
let _cqSelDate = null;
let _cqShowTime = false;
let _cqCallback = null;

function openCQPicker(opts) {
  _cqSelDate = opts.date || null;
  _cqShowTime = !!opts.showTime;
  _cqCallback = opts.callback;
  document.querySelector('.cq-picker-title').textContent = opts.title || '🎀 pick a date';
  document.getElementById('cq-time-row').style.display = _cqShowTime ? 'flex' : 'none';
  if (_cqShowTime && opts.time) {
    const parts = opts.time.split(':');
    document.getElementById('cq-hr').value = parts[0] || '';
    document.getElementById('cq-mn').value = parts[1] || '';
  } else {
    document.getElementById('cq-hr').value = '';
    document.getElementById('cq-mn').value = '';
  }
  if (opts.date) {
    const parts = opts.date.split('-').map(Number);
    _cqPickerMonth = new Date(parts[0], parts[1] - 1, 1);
  } else {
    _cqPickerMonth = new Date();
    _cqPickerMonth.setDate(1);
  }
  _renderCQCal();
  document.getElementById('cq-picker-overlay').classList.remove('hidden');
}

function closeCQPicker() { document.getElementById('cq-picker-overlay').classList.add('hidden'); }

function _renderCQCal() {
  const yr = _cqPickerMonth.getFullYear(), mo = _cqPickerMonth.getMonth();
  const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  const DOWS = ['Su','Mo','Tu','We','Th','Fr','Sa'];
  const todayStr = iso();
  document.getElementById('cq-month-lbl').textContent = MONTHS[mo] + ' ' + yr;
  const grid = document.getElementById('cq-cal-grid'); grid.innerHTML = '';
  DOWS.forEach(d => { const el = document.createElement('div'); el.className = 'cq-dow'; el.textContent = d; grid.appendChild(el); });
  const firstDay = new Date(yr, mo, 1).getDay(), dIM = new Date(yr, mo + 1, 0).getDate();
  for (let i = 0; i < firstDay; i++) {
    const prev = new Date(yr, mo, -(firstDay - 1 - i));
    const el = document.createElement('button'); el.className = 'cq-day other-m'; el.textContent = prev.getDate(); el.type = 'button';
    grid.appendChild(el);
  }
  for (let d = 1; d <= dIM; d++) {
    const ds = `${yr}-${String(mo+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
    const el = document.createElement('button'); el.type = 'button';
    el.className = 'cq-day' + (ds === todayStr ? ' today' : '') + (ds === _cqSelDate ? ' selected' : '');
    el.textContent = d;
    el.addEventListener('click', () => { _cqSelDate = ds; _renderCQCal(); });
    grid.appendChild(el);
  }
  const filled = firstDay + dIM, rem = (7 - filled % 7) % 7;
  for (let i = 1; i <= rem; i++) { const el = document.createElement('button'); el.className = 'cq-day other-m'; el.textContent = i; el.type = 'button'; grid.appendChild(el); }
}

document.getElementById('cq-prev').addEventListener('click', () => { _cqPickerMonth = new Date(_cqPickerMonth.getFullYear(), _cqPickerMonth.getMonth() - 1, 1); _renderCQCal(); });
document.getElementById('cq-next').addEventListener('click', () => { _cqPickerMonth = new Date(_cqPickerMonth.getFullYear(), _cqPickerMonth.getMonth() + 1, 1); _renderCQCal(); });
document.getElementById('cq-cancel').addEventListener('click', closeCQPicker);
document.getElementById('cq-picker-overlay').addEventListener('click', function(e) { if (e.target === this) closeCQPicker(); });
document.getElementById('cq-ok').addEventListener('click', () => {
  if (!_cqSelDate) { alert('please pick a date first~'); return; }
  let timeStr = null;
  if (_cqShowTime) {
    const hr = document.getElementById('cq-hr').value;
    const mn = document.getElementById('cq-mn').value;
    if (hr !== '' && mn !== '') {
      const h = Math.min(23, Math.max(0, parseInt(hr) || 0));
      const m = Math.min(59, Math.max(0, parseInt(mn) || 0));
      timeStr = String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
    }
  }
  closeCQPicker();
  if (_cqCallback) _cqCallback(_cqSelDate, timeStr);
});

/* ═══════════════════════════════════════════════
   HEADER CONTROLS
═══════════════════════════════════════════════ */
document.getElementById('sb-toggle').addEventListener('click', () => document.getElementById('sidebar').classList.toggle('collapsed'));
const nightBtn = document.getElementById('night-btn');
if (localStorage.getItem('sha-night') === '1') { document.body.classList.add('night'); nightBtn.textContent = '☀️'; }
nightBtn.addEventListener('click', () => { const on = document.body.classList.toggle('night'); nightBtn.textContent = on ? '☀️' : '🌙'; localStorage.setItem('sha-night', on ? '1' : '0'); });

setInterval(() => {
  localStorage.setItem('sha-mode', mode);
  if (mode === 'hw' && activeSid && activeAid) localStorage.setItem('sha-last-hw', activeSid + '|' + activeAid);
  if (mode === 'exam' && activeESid && activeEFid) localStorage.setItem('sha-last-exam', activeESid + '|' + activeEFid);
}, 2000);

/* ═══════════════════════════════════════════════
   EVENT DELEGATION
   Handles all data-action attributes from HTML elements,
   replacing scattered inline onclick handlers.
═══════════════════════════════════════════════ */
document.addEventListener('click', e => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const { action, modal, mode: dMode } = el.dataset;
  if (action === 'close-modal')    { closeModal(modal); return; }
  if (action === 'select-mode')    { selectMode(dMode); return; }
  if (action === 'close-cal')      { closeCal(); return; }
  if (action === 'create-hw')      { createHW(); return; }
  if (action === 'create-ef')      { createEF(); return; }
  if (action === 'create-ev')      { createEV(); return; }
  if (action === 'close-lightbox') { closeLightbox(); return; }
});

/* ═══════════════════════════════════════════════
   INIT
═══════════════════════════════════════════════ */
(async function init() {
  await loadDB();
  const ls = document.getElementById('loading-screen');
  ls.classList.add('fade-out');
  setTimeout(() => ls.style.display = 'none', 520);
  const savedMode = localStorage.getItem('sha-mode');
  if (savedMode) {
    mode = savedMode; applyMode();
    if (savedMode === 'hw') {
      const last = localStorage.getItem('sha-last-hw');
      if (last) {
        const [sid, aid] = last.split('|');
        if (sid && aid && getHW(sid, aid)) {
          activeSid = sid; activeAid = aid;
          const s = getSub(sid); if (s) { s.open = true; _saveOpenState(); }
          renderSidebar(); renderHW(); return;
        }
      }
    } else {
      const last = localStorage.getItem('sha-last-exam');
      if (last) {
        const [sid, fid] = last.split('|');
        if (sid && fid && getEF(sid, fid)) {
          activeESid = sid; activeEFid = fid;
          const s = getSub(sid); if (s) { s.open = true; _saveOpenState(); }
          renderSidebar(); renderExam(); return;
        }
      }
    }
    renderSidebar(); renderEmpty();
  } else {
    mode = 'hw'; applyMode(); showModeSelector();
  }
})();
