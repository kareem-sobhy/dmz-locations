/* Data layer.
 * Two backends with the same API:
 *  - "cloud": Firebase Firestore (shared with everyone, live updates, works offline)
 *  - "local": this browser only (demo mode, used until Firebase is configured)
 *
 * Data model
 *   settings/columns { columns: [{ id, label }],          custom report columns, in order
 *                      labels: { [builtInKey]: header },   renamed built-in headers (optional)
 *                      hidden: [builtInKey] }              hidden built-in columns (optional)
 *   areas/{id}       { name, color, order }
 *   locations/{id}   one room = one report row
 *     { seq, name, areaId, address, lat, lng, notes,
 *       values:   { [columnId]: text },                   report cells
 *       maint:    { issue, priority, since, notes } | null   open maintenance
 *       maintLog: [{ issue, priority, since, notes, fixedOn, fix }] }   fixed history
 *   lat/lng may be null when the room has no map point yet.
 */
(function () {
  const listeners = new Set();
  const authListeners = new Set();
  const state = { areas: [], locations: [], columns: [], labels: {}, hiddenCols: [], user: null, ready: false, error: null };
  // Built-in report columns. Their headers can be renamed; all but # and Room name can be hidden.
  const BUILTIN = ['_seq', '_name', '_area', '_maint', '_map', '_address', '_notes'];
  const HIDEABLE = ['_area', '_maint', '_map', '_address', '_notes'];

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const sortAreas = (a) => a.sort((x, y) => (x.order ?? 0) - (y.order ?? 0) || x.name.localeCompare(y.name));
  const sortLocs = (l) => l.sort((x, y) => (x.seq ?? 1e9) - (y.seq ?? 1e9) || x.name.localeCompare(y.name, undefined, { numeric: true }));
  const emit = () => listeners.forEach((fn) => fn(state));
  const emitAuth = () => authListeners.forEach((fn) => fn(state.user));

  /* ---------------- cleaning (every write goes through these) ---------------- */
  const str = (x, n) => String(x == null ? '' : x).trim().slice(0, n);
  const coord = (x) => (x === null || x === undefined || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));
  const day = (x) => (/^\d{4}-\d{2}-\d{2}$/.test(String(x || '')) ? String(x) : '');
  const PRI = ['high', 'medium', 'low'];

  function cleanValues(v) {
    const out = {};
    if (!v || typeof v !== 'object') return out;
    Object.keys(v).slice(0, 200).forEach((k) => {
      if (!/^[A-Za-z0-9_-]{1,40}$/.test(k)) return;
      const s = str(v[k], 2000);
      if (s) out[k] = s;
    });
    return out;
  }
  function cleanMaint(m) {
    if (!m || typeof m !== 'object' || !str(m.issue, 1000)) return null;
    return { issue: str(m.issue, 1000), priority: PRI.includes(m.priority) ? m.priority : 'medium', since: day(m.since), notes: str(m.notes, 1000) };
  }
  function cleanLog(list) {
    if (!Array.isArray(list)) return [];
    return list.slice(0, 50).map((e) => ({ ...(cleanMaint(e) || { issue: '—', priority: 'medium', since: '', notes: '' }), fixedOn: day(e && e.fixedOn), fix: str(e && e.fix, 1000) }));
  }
  function cleanLocation(d) {
    return {
      seq: Number.isFinite(Number(d.seq)) && d.seq !== null && d.seq !== '' ? Number(d.seq) : null,
      areaId: str(d.areaId, 60),
      name: str(d.name, 160),
      address: str(d.address, 200),
      lat: coord(d.lat),
      lng: coord(d.lng),
      notes: str(d.notes, 2000),
      values: cleanValues(d.values),
      maint: cleanMaint(d.maint),
      maintLog: cleanLog(d.maintLog),
    };
  }
  function cleanArea(d) {
    return {
      name: str(d.name, 80),
      color: /^#[0-9a-f]{6}$/i.test(d.color) ? d.color : '#5f6368',
      order: Number.isFinite(+d.order) ? +d.order : 0,
    };
  }
  function cleanColumns(list) {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    return list.slice(0, 120).map((c) => ({ id: str(c && c.id, 40), label: str(c && c.label, 80) }))
      .filter((c) => /^[A-Za-z0-9_-]{1,40}$/.test(c.id) && c.label && !seen.has(c.id) && seen.add(c.id));
  }

  function cleanLabels(o) {
    const out = {};
    if (!o || typeof o !== 'object') return out;
    BUILTIN.forEach((k) => { const s = str(o[k], 80); if (s) out[k] = s; });
    return out;
  }
  function cleanHidden(a) {
    return Array.isArray(a) ? HIDEABLE.filter((k) => a.includes(k)) : [];
  }
  // Applies a partial column-settings change on top of the current settings.
  function mergeSettings(s) {
    return {
      columns: cleanColumns('columns' in s ? s.columns : state.columns),
      labels: cleanLabels('labels' in s ? s.labels : state.labels),
      hidden: cleanHidden('hidden' in s ? s.hidden : state.hiddenCols),
    };
  }
  function applySettings(doc) {
    state.columns = cleanColumns(doc.columns);
    state.labels = cleanLabels(doc.labels);
    state.hiddenCols = cleanHidden(doc.hidden);
  }

  /* ---------------- old format -> columns + values ---------------- */
  // Older files keep report cells as details: [{ k: label, v: value }]. Convert them,
  // creating columns by label (in first-seen order). "#No" becomes the row number.
  function migrateRooms(rooms, columns) {
    const byLabel = new Map(columns.map((c) => [c.label.toLowerCase(), c]));
    let changed = false;
    for (const r of rooms) {
      if (!Array.isArray(r.details)) continue;
      changed = true;
      r.values = { ...(r.values || {}) };
      for (const d of r.details) {
        const k = str(d && d.k, 80), v = str(d && d.v, 2000);
        if (!k || !v) continue;
        if (k === '#No' || k === '#') { if (r.seq == null && Number.isFinite(parseFloat(v))) r.seq = parseFloat(v); continue; }
        let col = byLabel.get(k.toLowerCase());
        if (!col) { col = { id: 'c' + uid(), label: k }; columns.push(col); byLabel.set(k.toLowerCase(), col); }
        r.values[col.id] = v;
      }
      delete r.details;
    }
    return changed;
  }
  // Brings an imported file's columns into this report: same label = same column.
  function normalizeImport(data) {
    const columns = state.columns.map((c) => ({ ...c }));
    const byLabel = new Map(columns.map((c) => [c.label.toLowerCase(), c]));
    const remap = {};
    cleanColumns(data.columns).forEach((c) => {
      let mine = byLabel.get(c.label.toLowerCase());
      if (!mine) { mine = { id: columns.some((x) => x.id === c.id) ? 'c' + uid() : c.id, label: c.label }; columns.push(mine); byLabel.set(c.label.toLowerCase(), mine); }
      remap[c.id] = mine.id;
    });
    const rooms = (data.locations || []).filter((l) => l && l.id).map((l) => {
      const r = { ...l };
      if (r.values) { const v = {}; Object.keys(r.values).forEach((k) => { v[remap[k] || k] = r.values[k]; }); r.values = v; }
      return r;
    });
    migrateRooms(rooms, columns);
    // Renamed headers in this report win; the file only fills in ones not renamed here.
    const labels = { ...cleanLabels(data.labels), ...state.labels };
    return { columns, labels, areas: (data.areas || []).filter((a) => a && a.id), rooms };
  }

  /* ------------------------------------------------------------------ */
  /*  Local backend (demo)                                               */
  /* ------------------------------------------------------------------ */
  const LS_KEY = 'dmz-locations-v1';
  const local = {
    mode: 'local',
    load() {
      try {
        const raw = localStorage.getItem(LS_KEY);
        const data = raw ? JSON.parse(raw) : {};
        applySettings(data);
        state.areas = sortAreas(data.areas || []);
        const rooms = data.locations || [];
        const migrated = migrateRooms(rooms, state.columns);
        state.locations = sortLocs(rooms.map((l) => ({ id: l.id, ...cleanLocation(l), createdAt: l.createdAt, updatedAt: l.updatedAt })));
        if (migrated) this.persist();
      } catch (e) { console.warn(e); state.areas = []; state.locations = []; state.columns = []; }
    },
    persist() {
      try { localStorage.setItem(LS_KEY, JSON.stringify({ columns: state.columns, labels: state.labels, hidden: state.hiddenCols, areas: state.areas, locations: state.locations })); }
      catch (e) { console.warn('Could not save locally', e); }
    },
    save() { this.persist(); sortAreas(state.areas); sortLocs(state.locations); emit(); },
    init() { this.load(); state.ready = true; emit(); emitAuth(); },
    canEdit() { return true; },
    async signIn() {}, async signOut() {},
    async setColumnSettings(s) { applySettings(mergeSettings(s)); this.save(); },
    async bulkUpdate(pairs) {
      const L = new Map(state.locations.map((x) => [x.id, x]));
      pairs.forEach(([id, d]) => { const l = L.get(id); if (l) Object.assign(l, cleanLocation({ ...l, ...d }), { updatedAt: Date.now() }); });
      this.save();
    },
    async bulkDelete(ids) { const s = new Set(ids); state.locations = state.locations.filter((x) => !s.has(x.id)); this.save(); },
    async addArea(d) { const a = { id: uid(), ...cleanArea(d) }; state.areas.push(a); this.save(); return a.id; },
    async updateArea(id, d) { const a = state.areas.find((x) => x.id === id); if (a) Object.assign(a, cleanArea({ ...a, ...d })); this.save(); },
    async deleteArea(id) {
      state.areas = state.areas.filter((x) => x.id !== id);
      state.locations = state.locations.filter((x) => x.areaId !== id);
      this.save();
    },
    async addLocation(d) { const l = { id: uid(), ...cleanLocation(d), createdAt: Date.now(), updatedAt: Date.now() }; state.locations.push(l); this.save(); return l.id; },
    async updateLocation(id, d) { const l = state.locations.find((x) => x.id === id); if (l) Object.assign(l, cleanLocation({ ...l, ...d }), { updatedAt: Date.now() }); this.save(); },
    async deleteLocation(id) { state.locations = state.locations.filter((x) => x.id !== id); this.save(); },
    async importData(data) {
      const { columns, labels, areas, rooms } = normalizeImport(data);
      applySettings(mergeSettings({ columns, labels }));
      const A = new Map(state.areas.map((x) => [x.id, x])), L = new Map(state.locations.map((x) => [x.id, x]));
      areas.forEach((a) => A.set(a.id, { id: a.id, ...cleanArea(a) }));
      rooms.forEach((l) => L.set(l.id, { id: l.id, ...cleanLocation(l), createdAt: l.createdAt || Date.now(), updatedAt: Date.now() }));
      state.areas = [...A.values()]; state.locations = [...L.values()];
      this.save();
    },
  };

  /* ------------------------------------------------------------------ */
  /*  Cloud backend (Firebase)                                           */
  /* ------------------------------------------------------------------ */
  const cloud = {
    mode: 'cloud',
    db: null, auth: null,
    init() {
      firebase.initializeApp(window.FIREBASE_CONFIG);
      this.db = firebase.firestore();
      this.auth = firebase.auth();
      // Keep a copy on the phone so the app opens without signal in the field.
      this.db.enablePersistence({ synchronizeTabs: true }).catch(() => {});

      const got = { a: false, l: false, c: false };
      const done = (k) => { got[k] = true; if (got.a && got.l && got.c) state.ready = true; emit(); };
      const fail = (e) => { console.error(e); state.error = e; state.ready = true; emit(); };

      this.db.collection('areas').onSnapshot((snap) => { state.areas = sortAreas(snap.docs.map((d) => ({ id: d.id, ...d.data() }))); done('a'); }, fail);
      this.db.collection('locations').onSnapshot((snap) => { state.locations = sortLocs(snap.docs.map((d) => ({ id: d.id, ...d.data() }))); done('l'); }, fail);
      this.db.collection('settings').doc('columns').onSnapshot((d) => { applySettings(d.data() || {}); done('c'); }, fail);

      this.auth.onAuthStateChanged((u) => {
        state.user = u ? { email: u.email, name: u.displayName, photo: u.photoURL } : null;
        emitAuth(); emit();
      });
      this.auth.getRedirectResult().catch((e) => console.warn(e));
    },
    canEdit() {
      const email = state.user && state.user.email && state.user.email.toLowerCase();
      return !!email && (window.ADMIN_EMAILS || []).map((e) => e.toLowerCase()).includes(email);
    },
    async signIn() {
      const provider = new firebase.auth.GoogleAuthProvider();
      try { await this.auth.signInWithPopup(provider); }
      catch (e) {
        if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment', 'auth/cancelled-popup-request'].includes(e.code)) {
          await this.auth.signInWithRedirect(provider);
        } else if (e.code !== 'auth/popup-closed-by-user') { throw e; }
      }
    },
    async signOut() { await this.auth.signOut(); },
    stamp() { return firebase.firestore.FieldValue.serverTimestamp(); },
    // Writes apply to the local cache at once; the server confirms in the background,
    // so saving works with weak or no signal.
    bg(p) { p.catch((e) => { console.error(e); if (window.Store.onError) window.Store.onError(e); }); },
    async setColumnSettings(s) { this.bg(this.db.collection('settings').doc('columns').set(mergeSettings(s))); },
    async bulkUpdate(pairs) {
      for (let i = 0; i < pairs.length; i += 400) {
        const b = this.db.batch();
        pairs.slice(i, i + 400).forEach(([id, d]) => {
          const l = state.locations.find((x) => x.id === id); if (!l) return;
          b.set(this.db.collection('locations').doc(id), { ...cleanLocation({ ...l, ...d }), createdAt: l.createdAt || this.stamp(), updatedAt: this.stamp() });
        });
        this.bg(b.commit());
      }
    },
    async bulkDelete(ids) {
      for (let i = 0; i < ids.length; i += 400) {
        const b = this.db.batch();
        ids.slice(i, i + 400).forEach((id) => b.delete(this.db.collection('locations').doc(id)));
        this.bg(b.commit());
      }
    },
    async addArea(d) { const r = this.db.collection('areas').doc(); this.bg(r.set(cleanArea(d))); return r.id; },
    async updateArea(id, d) { const a = state.areas.find((x) => x.id === id) || {}; this.bg(this.db.collection('areas').doc(id).update(cleanArea({ ...a, ...d }))); },
    async deleteArea(id) {
      const ids = state.locations.filter((l) => l.areaId === id).map((l) => l.id);
      for (let i = 0; i < ids.length; i += 400) {
        const b = this.db.batch();
        ids.slice(i, i + 400).forEach((lid) => b.delete(this.db.collection('locations').doc(lid)));
        this.bg(b.commit());
      }
      this.bg(this.db.collection('areas').doc(id).delete());
    },
    async addLocation(d) { const r = this.db.collection('locations').doc(); this.bg(r.set({ ...cleanLocation(d), createdAt: this.stamp(), updatedAt: this.stamp() })); return r.id; },
    async updateLocation(id, d) {
      const l = state.locations.find((x) => x.id === id) || {};
      // set() without merge replaces the whole row, so removed cells really disappear.
      this.bg(this.db.collection('locations').doc(id).set({ ...cleanLocation({ ...l, ...d }), createdAt: l.createdAt || this.stamp(), updatedAt: this.stamp() }));
    },
    async deleteLocation(id) { this.bg(this.db.collection('locations').doc(id).delete()); },
    async importData(data) {
      const { columns, labels, areas, rooms } = normalizeImport(data);
      await this.db.collection('settings').doc('columns').set(mergeSettings({ columns, labels }));
      const ops = [];
      areas.forEach((a) => ops.push(['areas', a.id, cleanArea(a)]));
      rooms.forEach((l) => ops.push(['locations', l.id, { ...cleanLocation(l), updatedAt: this.stamp() }]));
      for (let i = 0; i < ops.length; i += 400) {
        const b = this.db.batch();
        ops.slice(i, i + 400).forEach(([c, id, v]) => b.set(this.db.collection(c).doc(id), v));
        await b.commit();
      }
    },
  };

  const useCloud = !!(window.FIREBASE_CONFIG && window.firebase);
  const backend = useCloud ? cloud : local;

  window.Store = {
    get mode() { return backend.mode; },
    get state() { return state; },
    init() { try { backend.init(); } catch (e) { console.error(e); state.error = e; state.ready = true; emit(); } },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    onAuth(fn) { authListeners.add(fn); return () => authListeners.delete(fn); },
    canEdit: () => backend.canEdit(),
    signIn: () => backend.signIn(),
    signOut: () => backend.signOut(),
    newColumnId: () => 'c' + uid(),
    HIDEABLE,
    setColumnSettings: (s) => backend.setColumnSettings(s),
    setColumns: (list) => backend.setColumnSettings({ columns: list }),
    bulkUpdate: (pairs) => (pairs.length ? backend.bulkUpdate(pairs) : Promise.resolve()),
    bulkDelete: (ids) => (ids.length ? backend.bulkDelete(ids) : Promise.resolve()),
    addArea: (d) => backend.addArea(d),
    updateArea: (id, d) => backend.updateArea(id, d),
    deleteArea: (id) => backend.deleteArea(id),
    addLocation: (d) => backend.addLocation(d),
    updateLocation: (id, d) => backend.updateLocation(id, d),
    deleteLocation: (id) => backend.deleteLocation(id),
    importData: (d) => backend.importData(d),
    exportData() {
      const strip = (o) => { const c = { ...o }; delete c.createdAt; delete c.updatedAt; return c; };
      return { app: 'dmz-locations', version: 2, exportedAt: new Date().toISOString(), columns: state.columns, labels: state.labels, hidden: state.hiddenCols, areas: state.areas.map(strip), locations: state.locations.map(strip) };
    },
  };
})();
