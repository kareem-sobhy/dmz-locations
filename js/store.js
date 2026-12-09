/* Data layer.
 * Two backends with the same API:
 *  - "cloud": Firebase Firestore + Firebase Auth (shared, live updates, works offline)
 *  - "local": this browser only (demo mode: no Firebase config, or ?demo=1 on localhost)
 *
 * Data model (Firestore)
 *   settings/columns     { columns: [{ id, label, type?: text|yesno }], labels: { builtInKey: header }, hidden: [builtInKey] }
 *   settings/permissions { [role]: { [permission]: bool } }            (admin always has every permission)
 *   settings/app         { publicView, depot: {lat,lng,name}|null, avgSpeedKmh, minutesPerStop }
 *   settings/private     { mapsApiKey }                                (signed-in users only)
 *   areas/{id}           { name, color, order }
 *   locations/{id}       one room = one report row
 *     { seq, name, areaId, address, lat, lng, notes, values: { [columnId]: text },
 *       maint, maintLog }   <- old maintenance fields, kept until they are moved into tickets
 *   users/{uid}          { name, username, role, active, phone, title, signature, mustChangePassword,
 *                          lastLoginAt, email?, recoveryEmail?, replacedBy? }
 *   usernames/{username} { uid, email? }      (email only when it is not the hidden default)
 *   counters/tickets     { next }
 *   tickets/{id}         see cleanTicket()
 *   tickets/{id}/events  { by, byName, at, from, to }                 status history, create only
 *   tickets/{id}/comments{ text, authorUid, authorName, authorRole, createdAt, visitAt, status, ticked, gps, editedAt, hidden }
 *   routes/{date}_{uid}  { date, uid, start, returnToStart, priorityFirst, stops: [{ ticketId, roomId, visited }], plannedBy, updatedAt }
 */
(function () {
  const listeners = new Set();
  const authListeners = new Set();

  /* ---------------- constants shared with the UI ---------------- */
  const ROLES = ['admin', 'supervisor', 'technician', 'viewer'];
  const ROLE_LABEL = { admin: 'Admin', supervisor: 'Supervisor', technician: 'Technician', viewer: 'Viewer', public: 'Guest' };
  const PERMS = [
    ['viewReport', 'View report'], ['editReport', 'Edit report'], ['editColumns', 'Edit columns'], ['manageAreas', 'Manage areas'],
    ['createTicket', 'Create ticket'], ['assignTicket', 'Assign ticket'], ['closeTicket', 'Close ticket'], ['comment', 'Comment'],
    ['viewAllTickets', 'See all tickets'], ['planRoutes', 'Plan routes'], ['export', 'Export'], ['manageUsers', 'Manage users'],
  ];
  const PERM_KEYS = PERMS.map((p) => p[0]);
  const on = (...keys) => Object.fromEntries(PERM_KEYS.map((k) => [k, keys.includes(k)]));
  const DEFAULT_PERMS = {
    admin: on(...PERM_KEYS),
    supervisor: on('viewReport', 'editReport', 'createTicket', 'assignTicket', 'closeTicket', 'comment', 'viewAllTickets', 'planRoutes', 'export'),
    technician: on('viewReport', 'comment', 'planRoutes'),
    viewer: on('viewReport', 'viewAllTickets'),
  };
  const STATUSES = [['open', 'Open'], ['assigned', 'Assigned'], ['progress', 'In progress'], ['waiting', 'Waiting parts'], ['done', 'Done'], ['closed', 'Closed'], ['cancelled', 'Cancelled']];
  const STATUS_KEYS = STATUSES.map((s) => s[0]);
  const ACTIVE_STATUSES = ['open', 'assigned', 'progress', 'waiting']; // "open tickets": the room still needs work
  const TECH_STATUSES = ['progress', 'waiting', 'done'];
  const CLOSED_STATUSES = ['closed', 'cancelled'];
  const CATEGORIES = [['router', 'Router'], ['power', 'Power'], ['pipe', 'Pipe'], ['meter', 'Meter'], ['civil', 'Civil'], ['other', 'Other']];
  const APP_DEFAULTS = { publicView: true, depot: null, avgSpeedKmh: 25, minutesPerStop: 20 };
  const USERNAME_RE = /^[a-z0-9._-]{3,30}$/;
  const EMAIL_DOMAIN = 'dmz-locations.app';
  const COMMENT_EDIT_MS = 15 * 60 * 1000;

  const state = {
    areas: [], locations: [], columns: [], labels: {}, hiddenCols: [],
    user: null, profile: null, users: [], perms: null, app: { ...APP_DEFAULTS }, priv: {},
    tickets: [], ticketsReady: false,
    ready: false, error: null, locked: false,
  };
  // Built-in report columns. Their headers can be renamed; all but # and Room name can be hidden.
  const BUILTIN = ['_seq', '_name', '_area', '_maint', '_map', '_address', '_notes'];
  const HIDEABLE = ['_area', '_maint', '_map', '_address', '_notes'];

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const sortAreas = (a) => a.sort((x, y) => (x.order ?? 0) - (y.order ?? 0) || x.name.localeCompare(y.name));
  const sortLocs = (l) => l.sort((x, y) => (x.seq ?? 1e9) - (y.seq ?? 1e9) || x.name.localeCompare(y.name, undefined, { numeric: true }));
  const sortTickets = (t) => t.sort((x, y) => (y.createdAt || 0) - (x.createdAt || 0));
  const sortUsers = (u) => u.sort((x, y) => String(x.name || x.username).localeCompare(String(y.name || y.username)));
  const emit = () => listeners.forEach((fn) => fn(state));
  const emitAuth = () => authListeners.forEach((fn) => fn(state.user));
  const err = (code, message) => Object.assign(new Error(message || code), { code });

  /* ---------------- cleaning (every write goes through these) ---------------- */
  const str = (x, n) => String(x == null ? '' : x).trim().slice(0, n);
  const coord = (x) => (x === null || x === undefined || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));
  const day = (x) => (/^\d{4}-\d{2}-\d{2}$/.test(String(x || '')) ? String(x) : '');
  const PRI = ['high', 'medium', 'low'];
  const num = (x, lo, hi, d) => (Number.isFinite(Number(x)) && x !== '' && x !== null ? Math.min(hi, Math.max(lo, Number(x))) : d);
  // Firestore timestamps (or numbers) -> milliseconds
  const ms = (x) => (x == null ? null : typeof x === 'number' ? x : typeof x.toMillis === 'function' ? x.toMillis() : x instanceof Date ? x.getTime() : null);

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
    // type: 'text' or 'yesno' (✔ / ❌ dropdown). Missing = not decided yet: the app detects ✔/❌ columns.
    return list.slice(0, 120).map((c) => {
      const out = { id: str(c && c.id, 40), label: str(c && c.label, 80) };
      if (c && (c.type === 'yesno' || c.type === 'text')) out.type = c.type;
      return out;
    })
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

  function cleanPerms(p) {
    const out = {};
    ROLES.filter((r) => r !== 'admin').forEach((r) => {
      out[r] = {};
      PERM_KEYS.forEach((k) => { const v = p && p[r] && p[r][k]; out[r][k] = typeof v === 'boolean' ? v : DEFAULT_PERMS[r][k]; });
    });
    return out;
  }
  function cleanApp(d) {
    d = d || {};
    const dep = d.depot && Number.isFinite(Number(d.depot.lat)) && Number.isFinite(Number(d.depot.lng))
      ? { lat: Number(d.depot.lat), lng: Number(d.depot.lng), name: str(d.depot.name, 80) || 'Depot' } : null;
    return {
      publicView: d.publicView !== false,
      depot: dep,
      avgSpeedKmh: num(d.avgSpeedKmh, 5, 120, APP_DEFAULTS.avgSpeedKmh),
      minutesPerStop: num(d.minutesPerStop, 0, 240, APP_DEFAULTS.minutesPerStop),
    };
  }
  const cleanSignature = (s) => (typeof s === 'string' && s.length <= 30000 && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(s) ? s : '');
  function cleanProfile(d) { // fields a user may change on their own profile
    const o = {};
    if ('name' in d) o.name = str(d.name, 80);
    if ('phone' in d) o.phone = str(d.phone, 40);
    if ('title' in d) o.title = str(d.title, 80);
    if ('signature' in d) o.signature = cleanSignature(d.signature);
    return o;
  }
  function cleanUser(d) {
    return {
      name: str(d.name, 80),
      username: USERNAME_RE.test(d.username || '') ? d.username : '',
      role: ROLES.includes(d.role) ? d.role : 'viewer',
      active: d.active === true,
      phone: str(d.phone, 40),
      title: str(d.title, 80),
      signature: cleanSignature(d.signature),
      mustChangePassword: d.mustChangePassword === true,
      recoveryEmail: str(d.recoveryEmail, 120),
    };
  }
  function cleanReqs(list) {
    if (!Array.isArray(list)) return [];
    return list.slice(0, 50).map((r) => ({ text: str(r && r.text, 200), qty: num(r && r.qty, 0, 9999, null), done: !!(r && r.done) })).filter((r) => r.text);
  }
  function cleanTicket(d) {
    return {
      number: str(d.number, 20),
      roomId: str(d.roomId, 60),
      areaId: str(d.areaId, 60),
      title: str(d.title, 120),
      description: str(d.description, 4000),
      category: CATEGORIES.some((c) => c[0] === d.category) ? d.category : 'other',
      priority: PRI.includes(d.priority) ? d.priority : 'medium',
      status: STATUS_KEYS.includes(d.status) ? d.status : 'open',
      assignees: Array.isArray(d.assignees) ? [...new Set(d.assignees.map((x) => str(x, 128)).filter(Boolean))].slice(0, 10) : [],
      dueDate: day(d.dueDate),
      plannedVisitDate: day(d.plannedVisitDate),
      reportedOn: day(d.reportedOn),
      requirements: cleanReqs(d.requirements),
      createdBy: str(d.createdBy, 128),
      closedBy: str(d.closedBy, 128),
      updatedBy: str(d.updatedBy, 128),
      migratedFrom: str(d.migratedFrom, 20),
    };
  }
  function cleanRoute(d) {
    const s = d.start || {};
    return {
      date: day(d.date),
      uid: str(d.uid, 128),
      start: { type: ['gps', 'depot', 'room'].includes(s.type) ? s.type : 'gps', lat: coord(s.lat), lng: coord(s.lng), name: str(s.name, 80), roomId: str(s.roomId, 60) },
      returnToStart: !!d.returnToStart,
      priorityFirst: !!d.priorityFirst,
      stops: (Array.isArray(d.stops) ? d.stops : []).slice(0, 60).map((x) => ({ ticketId: str(x && x.ticketId, 60), roomId: str(x && x.roomId, 60), visited: !!(x && x.visited) })).filter((x) => x.roomId),
      plannedBy: str(d.plannedBy, 128),
    };
  }
  const normTicket = (id, d) => ({ id, ...cleanTicket(d), createdAt: ms(d.createdAt), updatedAt: ms(d.updatedAt), closedAt: ms(d.closedAt) });
  const normComment = (id, d) => ({
    id, text: str(d.text, 4000), authorUid: d.authorUid || '', authorName: d.authorName || '', authorRole: d.authorRole || '',
    createdAt: ms(d.createdAt), editedAt: ms(d.editedAt), visitAt: ms(d.visitAt), status: d.status && d.status.to ? { from: d.status.from || '', to: d.status.to } : null,
    ticked: Array.isArray(d.ticked) ? d.ticked.slice(0, 50).map((x) => str(x, 200)) : [],
    gps: d.gps && Number.isFinite(d.gps.lat) ? { lat: d.gps.lat, lng: d.gps.lng, acc: d.gps.acc || null } : null,
    hidden: !!d.hidden,
  });
  const normEvent = (id, d) => ({ id, by: d.by || '', byName: d.byName || '', at: ms(d.at), from: d.from || '', to: d.to || '' });
  const normUser = (id, d) => ({ uid: id, ...cleanUser(d), email: d.email || '', replacedBy: d.replacedBy || '', lastLoginAt: ms(d.lastLoginAt), createdAt: ms(d.createdAt) });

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
      if (!mine) { mine = { id: columns.some((x) => x.id === c.id) ? 'c' + uid() : c.id, label: c.label, ...(c.type ? { type: c.type } : {}) }; columns.push(mine); byLabel.set(c.label.toLowerCase(), mine); }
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

  /* ---------------- roles and permissions (same logic as firestore.rules) ---------------- */
  function role() {
    const p = state.profile;
    if (!state.user || !p || !p.active) return 'public';
    return ROLES.includes(p.role) ? p.role : 'viewer';
  }
  function can(perm) {
    const r = role();
    if (r === 'admin') return true;
    if (r === 'public') return perm === 'viewReport' && state.app.publicView !== false;
    const m = (state.perms && state.perms[r]) || DEFAULT_PERMS[r];
    return typeof m[perm] === 'boolean' ? m[perm] : !!DEFAULT_PERMS[r][perm];
  }
  const me = () => (state.user ? state.user.uid : '');
  const myName = () => (state.profile && (state.profile.name || state.profile.username)) || (state.user && (state.user.name || state.user.email)) || '';
  const canSeeTicket = (t) => can('viewAllTickets') || (t.assignees || []).includes(me());
  // What a user may change on one ticket. The UI shows only these buttons; the rules enforce the same.
  function ticketRights(t) {
    const manager = can('createTicket') || can('assignTicket') || can('closeTicket');
    const assignee = (t.assignees || []).includes(me()) && can('comment');
    return {
      edit: manager && !CLOSED_STATUSES.includes(t.status),
      assign: can('assignTicket') && !CLOSED_STATUSES.includes(t.status),
      close: can('closeTicket'),
      comment: can('comment') && canSeeTicket(t),
      statuses: STATUS_KEYS.filter((s) => {
        if (s === t.status) return false;
        if (CLOSED_STATUSES.includes(s) || CLOSED_STATUSES.includes(t.status)) return can('closeTicket');
        if (manager) return true;
        return assignee && TECH_STATUSES.includes(s);
      }),
      requirements: manager || assignee,
    };
  }
  const emailFor = (username) => `${username}@${EMAIL_DOMAIN}`;
  const isBootstrapEmail = (email) => !!email && (window.ADMIN_EMAILS || []).map((e) => e.toLowerCase()).includes(email.toLowerCase());

  /* ------------------------------------------------------------------ */
  /*  Local backend (demo)                                               */
  /* ------------------------------------------------------------------ */
  const LS_KEY = 'dmz-locations-v1';
  const LS_TEAM = 'dmz-team-v1';
  const local = {
    mode: 'local',
    team: null,
    watchers: new Map(),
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
      let t = null;
      try { t = JSON.parse(localStorage.getItem(LS_TEAM) || 'null'); } catch (e) {}
      t = t || {};
      t.users = Array.isArray(t.users) && t.users.length ? t.users : [{ uid: 'demo-admin', name: 'Demo admin', username: 'admin', role: 'admin', active: true, createdAt: Date.now() }];
      t.tickets = t.tickets || []; t.events = t.events || {}; t.comments = t.comments || {}; t.routes = t.routes || {};
      t.counter = t.counter || 1; t.perms = t.perms || null; t.app = t.app || {}; t.priv = t.priv || {};
      if (!('session' in t)) t.session = 'demo-admin';
      this.team = t;
    },
    persist() {
      try { localStorage.setItem(LS_KEY, JSON.stringify({ columns: state.columns, labels: state.labels, hidden: state.hiddenCols, areas: state.areas, locations: state.locations })); }
      catch (e) { console.warn('Could not save locally', e); }
    },
    persistTeam() { try { localStorage.setItem(LS_TEAM, JSON.stringify(this.team)); } catch (e) { console.warn('Could not save locally', e); } },
    // Re-derives what the signed-in demo user may see, like the rules do online.
    syncTeam() {
      const t = this.team;
      state.perms = t.perms ? cleanPerms(t.perms) : null;
      state.app = cleanApp(t.app);
      const u = t.users.find((x) => x.uid === t.session) || null;
      state.user = u ? { uid: u.uid, email: u.email || '', name: u.name, provider: 'password' } : null;
      state.profile = u ? normUser(u.uid, u) : null;
      const active = role() !== 'public';
      state.users = active ? sortUsers(t.users.map((x) => normUser(x.uid, x))) : (u ? [normUser(u.uid, u)] : []);
      state.priv = active ? { ...t.priv } : {};
      state.tickets = active ? sortTickets(t.tickets.filter(canSeeTicket).map((x) => ({ ...x }))) : [];
      state.ticketsReady = true;
      state.locked = !active && state.app.publicView === false;
      this.watchers.forEach((cb, id) => cb(this.ticketDetail(id)));
    },
    save() { this.persist(); sortAreas(state.areas); sortLocs(state.locations); emit(); },
    saveTeam() { this.persistTeam(); this.syncTeam(); emit(); },
    init() { this.load(); this.syncTeam(); state.ready = true; emit(); emitAuth(); },
    deny() { throw err('permission-denied', 'Missing or insufficient permissions.'); },
    need(perm) { if (!can(perm)) this.deny(); },

    /* auth (demo: passwords are never checked or stored) */
    async signInGoogle() { this.team.session = 'demo-admin'; this.saveTeam(); emitAuth(); },
    async signInUsername(username) {
      const u = this.team.users.find((x) => x.username === String(username || '').trim().toLowerCase() && !x.replacedBy);
      if (!u) throw err('auth/invalid-credential');
      if (!u.active) throw err('app/disabled');
      this.team.session = u.uid; u.lastLoginAt = Date.now(); this.saveTeam(); emitAuth();
    },
    async signOut() { this.team.session = null; this.saveTeam(); emitAuth(); },
    async changePassword() { const u = this.team.users.find((x) => x.uid === me()); if (u) u.mustChangePassword = false; this.saveTeam(); },
    async updateMyProfile(d) { const u = this.team.users.find((x) => x.uid === me()); if (!u) this.deny(); Object.assign(u, cleanProfile(d)); this.saveTeam(); },

    /* users (admin) */
    async createUser(d) {
      this.need('manageUsers');
      if (this.team.users.some((x) => x.username === d.username && !x.replacedBy)) throw err('app/username-taken');
      const u = { uid: 'u' + uid(), ...cleanUser({ ...d, active: true, mustChangePassword: true }), createdAt: Date.now() };
      this.team.users.push(u); this.saveTeam(); return u.uid;
    },
    async updateUser(id, d) {
      this.need('manageUsers');
      const u = this.team.users.find((x) => x.uid === id); if (!u) return;
      if ('name' in d) u.name = str(d.name, 80);
      if ('role' in d && ROLES.includes(d.role)) u.role = d.role;
      if ('active' in d) u.active = !!d.active;
      if ('signature' in d) u.signature = cleanSignature(d.signature);
      if ('phone' in d) u.phone = str(d.phone, 40);
      if ('title' in d) u.title = str(d.title, 80);
      this.saveTeam();
    },
    async resetUserPassword(id) { this.need('manageUsers'); const u = this.team.users.find((x) => x.uid === id); if (u) u.mustChangePassword = true; this.saveTeam(); return id; },
    async sendResetEmail() { throw err('app/demo', 'Reset emails are not sent in demo mode.'); },
    async setPermissions(p) { this.need('manageUsers'); this.team.perms = cleanPerms(p); this.saveTeam(); },
    async setAppSettings(p) { this.need('manageUsers'); this.team.app = cleanApp({ ...state.app, ...p }); this.saveTeam(); },
    async setPrivateSettings(p) { this.need('manageUsers'); this.team.priv = { mapsApiKey: str(p.mapsApiKey, 100) }; this.saveTeam(); },

    /* tickets */
    findTicket(id) { return this.team.tickets.find((x) => x.id === id); },
    async createTicket(d) {
      this.need('createTicket');
      const now = Date.now();
      const n = this.team.counter++;
      const t = { id: 't' + uid(), ...cleanTicket({ ...d, createdBy: me(), updatedBy: me() }), number: 'DMZ-' + String(n).padStart(4, '0'), createdAt: now, updatedAt: now, closedAt: null };
      if (t.assignees.length && !can('assignTicket')) t.assignees = [];
      this.team.tickets.push(t);
      this.team.events[t.id] = [{ id: uid(), by: me(), byName: myName(), at: now, from: '', to: t.status }];
      this.saveTeam(); return t.id;
    },
    async updateTicket(id, patch) {
      const t = this.findTicket(id); if (!t) return;
      const r = ticketRights(t);
      const next = cleanTicket({ ...t, ...patch, updatedBy: me() });
      const keys = Object.keys(patch);
      const manager = can('createTicket') || can('assignTicket') || can('closeTicket');
      if (!manager && !(r.requirements && keys.every((k) => ['status', 'requirements'].includes(k)))) this.deny();
      if (next.status !== t.status && !r.statuses.includes(next.status)) this.deny();
      if ('assignees' in patch && JSON.stringify(next.assignees) !== JSON.stringify(t.assignees) && !can('assignTicket')) this.deny();
      const from = t.status;
      Object.assign(t, next, { updatedAt: Date.now() });
      if (from !== t.status) {
        if (CLOSED_STATUSES.includes(t.status)) { t.closedBy = me(); t.closedAt = Date.now(); }
        else if (CLOSED_STATUSES.includes(from)) { t.closedBy = ''; t.closedAt = null; }
        (this.team.events[id] = this.team.events[id] || []).push({ id: uid(), by: me(), byName: myName(), at: Date.now(), from, to: t.status });
      }
      this.saveTeam();
    },
    ticketDetail(id) {
      const t = this.findTicket(id);
      if (!t || !canSeeTicket(t)) return { comments: [], events: [] };
      return { comments: (this.team.comments[id] || []).map((c) => ({ ...c })), events: (this.team.events[id] || []).map((e) => ({ ...e })) };
    },
    watchTicket(id, cb) { this.watchers.set(id, cb); cb(this.ticketDetail(id)); return () => this.watchers.delete(id); },
    async addComment(id, d) {
      const t = this.findTicket(id); if (!t || !ticketRights(t).comment) this.deny();
      const now = Date.now();
      const c = { id: 'c' + uid(), text: str(d.text, 4000), authorUid: me(), authorName: myName(), authorRole: role(), createdAt: now, editedAt: null, visitAt: ms(d.visitAt) || now, status: null, ticked: (d.ticked || []).map((x) => str(x, 200)), gps: d.gps || null, hidden: false };
      const from = t.status;
      const patch = {};
      if (d.status && d.status !== from) patch.status = d.status;
      if (d.requirements) patch.requirements = d.requirements;
      if (Object.keys(patch).length) await this.updateTicket(id, patch);
      if (patch.status) c.status = { from, to: patch.status };
      (this.team.comments[id] = this.team.comments[id] || []).push(c);
      this.saveTeam(); return c.id;
    },
    async editComment(id, cid, text) {
      const c = (this.team.comments[id] || []).find((x) => x.id === cid);
      if (!c || c.authorUid !== me() || Date.now() - c.createdAt > COMMENT_EDIT_MS) this.deny();
      c.text = str(text, 4000); c.editedAt = Date.now(); this.saveTeam();
    },
    async hideComment(id, cid) {
      if (role() !== 'admin') this.deny();
      const c = (this.team.comments[id] || []).find((x) => x.id === cid); if (!c) return;
      c.hidden = true; c.text = ''; this.saveTeam();
    },
    async commentsForTickets(ids) { const out = {}; ids.forEach((id) => { out[id] = this.ticketDetail(id).comments; }); return out; },

    /* routes */
    async getRoute(date, u) {
      if (role() === 'public' || (u !== me() && !can('assignTicket'))) this.deny();
      const r = this.team.routes[`${date}_${u}`];
      return r ? { ...r, stops: r.stops.map((s) => ({ ...s })) } : null;
    },
    async saveRoute(d) {
      const r = cleanRoute(d);
      if (!can('planRoutes') || (r.uid !== me() && !can('assignTicket'))) this.deny();
      this.team.routes[`${r.date}_${r.uid}`] = { ...r, plannedBy: me(), updatedAt: Date.now() };
      this.saveTeam();
    },

    /* report */
    async setColumnSettings(s) { this.need('editColumns'); applySettings(mergeSettings(s)); this.save(); },
    async bulkUpdate(pairs) {
      this.need('editReport');
      const L = new Map(state.locations.map((x) => [x.id, x]));
      pairs.forEach(([id, d]) => { const l = L.get(id); if (l) Object.assign(l, cleanLocation({ ...l, ...d }), { updatedAt: Date.now() }); });
      this.save();
    },
    async bulkDelete(ids) { this.need('editReport'); const s = new Set(ids); state.locations = state.locations.filter((x) => !s.has(x.id)); this.save(); },
    async addArea(d) { this.need('manageAreas'); const a = { id: uid(), ...cleanArea(d) }; state.areas.push(a); this.save(); return a.id; },
    async updateArea(id, d) { this.need('manageAreas'); const a = state.areas.find((x) => x.id === id); if (a) Object.assign(a, cleanArea({ ...a, ...d })); this.save(); },
    async deleteArea(id) {
      this.need('manageAreas');
      state.areas = state.areas.filter((x) => x.id !== id);
      state.locations = state.locations.filter((x) => x.areaId !== id);
      this.save();
    },
    async addLocation(d) { this.need('editReport'); const l = { id: uid(), ...cleanLocation(d), createdAt: Date.now(), updatedAt: Date.now() }; state.locations.push(l); this.save(); return l.id; },
    async updateLocation(id, d) { this.need('editReport'); const l = state.locations.find((x) => x.id === id); if (l) Object.assign(l, cleanLocation({ ...l, ...d }), { updatedAt: Date.now() }); this.save(); },
    async deleteLocation(id) { this.need('editReport'); state.locations = state.locations.filter((x) => x.id !== id); this.save(); },
    async importData(data) {
      this.need('editReport');
      const { columns, labels, areas, rooms } = normalizeImport(data);
      applySettings(mergeSettings({ columns, labels }));
      const A = new Map(state.areas.map((x) => [x.id, x])), L = new Map(state.locations.map((x) => [x.id, x]));
      areas.forEach((a) => A.set(a.id, { id: a.id, ...cleanArea(a) }));
      rooms.forEach((l) => L.set(l.id, { id: l.id, ...cleanLocation(l), createdAt: l.createdAt || Date.now(), updatedAt: Date.now() }));
      state.areas = [...A.values()]; state.locations = [...L.values()];
      this.save();
    },
    /* old maint/maintLog -> tickets (+ a comment for each fix) */
    async migrateMaint(plan) {
      for (const p of plan) {
        const n = this.team.counter++;
        const now = Date.now();
        const t = { id: 't' + uid(), ...cleanTicket({ ...p.ticket, createdBy: me(), updatedBy: me(), closedBy: p.closed ? me() : '' }), number: 'DMZ-' + String(n).padStart(4, '0'), createdAt: now, updatedAt: now, closedAt: p.closed ? now : null };
        this.team.tickets.push(t);
        this.team.events[t.id] = [{ id: uid(), by: me(), byName: myName(), at: now, from: '', to: t.status }];
        if (p.comment) (this.team.comments[t.id] = []).push({ id: 'c' + uid(), text: p.comment.text, authorUid: me(), authorName: myName(), authorRole: role(), createdAt: now, editedAt: null, visitAt: p.comment.visitAt || now, status: { from: 'open', to: 'closed' }, ticked: [], gps: null, hidden: false });
      }
      this.persistTeam();
      const ids = new Set(plan.map((p) => p.ticket.roomId));
      state.locations.forEach((l) => { if (ids.has(l.id)) { l.maint = null; l.maintLog = []; } });
      this.persist(); this.syncTeam(); emit();
    },
  };

  /* ------------------------------------------------------------------ */
  /*  Cloud backend (Firebase)                                           */
  /* ------------------------------------------------------------------ */
  const cloud = {
    mode: 'cloud',
    db: null, auth: null,
    dataSubs: [], teamSubs: [], profileSub: null, teamKey: '', loginStamped: '',
    init() {
      firebase.initializeApp(window.FIREBASE_CONFIG);
      this.db = firebase.firestore();
      this.auth = firebase.auth();
      // Keep a copy on the phone so the app opens without signal in the field.
      this.db.enablePersistence({ synchronizeTabs: true }).catch(() => {});

      // Public settings: needed before sign-in (public view on/off, permissions matrix).
      this.db.collection('settings').doc('app').onSnapshot((d) => {
        const was = state.app.publicView;
        state.app = cleanApp(d.data());
        if (was !== state.app.publicView && role() === 'public') this.listenData();
        emit();
      }, (e) => console.warn(e));
      this.db.collection('settings').doc('permissions').onSnapshot((d) => {
        state.perms = d.exists ? cleanPerms(d.data()) : null;
        this.listenTeam(); emit();
      }, (e) => console.warn(e));

      this.auth.onAuthStateChanged((u) => this.onUser(u));
      this.auth.getRedirectResult().catch((e) => console.warn(e));
    },
    snapData: (d) => d.data({ serverTimestamps: 'estimate' }),
    // Report data. Re-attached when who is signed in changes (a denied listener stops for good).
    listenData() {
      this.dataSubs.forEach((u) => u()); this.dataSubs = [];
      const got = { a: false, l: false, c: false };
      const done = (k) => { got[k] = true; if (got.a && got.l && got.c) { state.ready = true; state.locked = false; state.error = null; } emit(); };
      const fail = (e) => {
        if (e && e.code === 'permission-denied') { state.locked = true; state.areas = []; state.locations = []; }
        else { console.error(e); state.error = e; }
        state.ready = true; emit();
      };
      this.dataSubs.push(
        this.db.collection('areas').onSnapshot((snap) => { state.areas = sortAreas(snap.docs.map((d) => ({ id: d.id, ...d.data() }))); done('a'); }, fail),
        this.db.collection('locations').onSnapshot((snap) => { state.locations = sortLocs(snap.docs.map((d) => ({ id: d.id, ...d.data() }))); done('l'); }, fail),
        this.db.collection('settings').doc('columns').onSnapshot((d) => { applySettings(d.data() || {}); done('c'); }, fail),
      );
    },
    onUser(u) {
      if (this.profileSub) { this.profileSub(); this.profileSub = null; }
      state.user = u ? { uid: u.uid, email: u.email || '', name: u.displayName || '', photo: u.photoURL || '', provider: ((u.providerData || [])[0] || {}).providerId || 'password' } : null;
      state.profile = null;
      this.listenTeam(); this.listenData();
      emitAuth(); emit();
      if (!u) return;
      const ref = this.db.collection('users').doc(u.uid);
      this.profileSub = ref.onSnapshot({ includeMetadataChanges: true }, (snap) => {
        if (!snap.exists) { if (snap.metadata.fromCache || this.booting === u.uid) return; this.booting = u.uid; this.bootstrapProfile(u).catch((e) => { this.booting = ''; console.warn('Could not create profile', e); }); return; }
        // A profile that is still only in this browser (first sign-in) is not yet visible to the rules:
        // wait for the server copy before opening listeners that depend on it.
        if (snap.metadata.hasPendingWrites && !state.profile) return;
        const was = role();
        state.profile = normUser(u.uid, this.snapData(snap));
        if (state.profile.active && this.loginStamped !== u.uid) {
          this.loginStamped = u.uid;
          ref.update({ lastLoginAt: this.stamp() }).catch(() => {});
        }
        this.listenTeam();
        if (was !== role()) this.listenData();
        emitAuth(); emit();
      }, (e) => console.warn(e));
    },
    // First sign-in with Google: editors listed in ADMIN_EMAILS become admin; anyone else waits for an admin.
    async bootstrapProfile(u) {
      const boot = isBootstrapEmail(u.email);
      await this.db.collection('users').doc(u.uid).set({
        ...cleanUser({ name: u.displayName || (u.email || '').split('@')[0], role: boot ? 'admin' : 'viewer', active: boot }),
        email: str(u.email, 120), createdAt: this.stamp(), lastLoginAt: this.stamp(),
      });
    },
    // Users list, tickets and private settings: only for active accounts, shaped by what the role may read.
    listenTeam() {
      const r = role();
      const key = [me(), r, can('viewAllTickets'), can('planRoutes')].join('|');
      if (key === this.teamKey) return;
      this.teamKey = key;
      this.teamSubs.forEach((u) => u()); this.teamSubs = [];
      state.tickets = []; state.users = []; state.priv = {}; state.ticketsReady = r === 'public';
      if (r === 'public') { if (state.profile) state.users = [state.profile]; return; }
      this.teamSubs.push(this.db.collection('users').onSnapshot((snap) => {
        state.users = sortUsers(snap.docs.map((d) => normUser(d.id, this.snapData(d)))); emit();
      }, (e) => console.warn(e)));
      const q = can('viewAllTickets') ? this.db.collection('tickets') : this.db.collection('tickets').where('assignees', 'array-contains', me());
      this.teamSubs.push(q.onSnapshot((snap) => {
        state.tickets = sortTickets(snap.docs.map((d) => normTicket(d.id, this.snapData(d)))); state.ticketsReady = true; emit();
      }, (e) => { console.warn(e); state.ticketsReady = true; emit(); }));
      if (can('planRoutes') || r === 'admin') {
        this.teamSubs.push(this.db.collection('settings').doc('private').onSnapshot((d) => { state.priv = d.data() || {}; emit(); }, () => {}));
      }
    },

    /* auth */
    async signInGoogle() {
      const provider = new firebase.auth.GoogleAuthProvider();
      try { await this.auth.signInWithPopup(provider); }
      catch (e) {
        if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment', 'auth/cancelled-popup-request'].includes(e.code)) {
          await this.auth.signInWithRedirect(provider);
        } else if (e.code !== 'auth/popup-closed-by-user') { throw e; }
      }
    },
    async loginEmail(username) {
      try {
        const d = await this.db.collection('usernames').doc(username).get();
        if (d.exists && d.data().email) return d.data().email;
      } catch (e) { /* offline or not found: use the default hidden address */ }
      return emailFor(username);
    },
    async signInUsername(username, password, remember) {
      const name = String(username || '').trim().toLowerCase();
      if (!USERNAME_RE.test(name)) throw err('auth/invalid-credential');
      const P = firebase.auth.Auth.Persistence;
      await this.auth.setPersistence(remember ? P.LOCAL : P.SESSION);
      const cred = await this.auth.signInWithEmailAndPassword(await this.loginEmail(name), password);
      const snap = await this.db.collection('users').doc(cred.user.uid).get().catch(() => null);
      if (snap && snap.exists && snap.data().active !== true) { await this.auth.signOut(); throw err('app/disabled'); }
    },
    async signOut() { await this.auth.signOut(); },
    // Own password: re-authenticate first. forced=true right after a fresh login (temporary password).
    async changePassword(current, next, forced) {
      const u = this.auth.currentUser; if (!u) throw err('auth/no-user');
      if (!forced) await u.reauthenticateWithCredential(firebase.auth.EmailAuthProvider.credential(u.email, current));
      await u.updatePassword(next);
      if (state.profile && state.profile.mustChangePassword) await this.db.collection('users').doc(u.uid).update({ mustChangePassword: false });
    },
    async updateMyProfile(d) { await this.db.collection('users').doc(me()).update(cleanProfile(d)); },

    /* users (admin). A second Firebase app creates accounts so the admin stays signed in. */
    secondary() {
      const app = firebase.apps.find((a) => a.name === 'admin-create') || firebase.initializeApp(window.FIREBASE_CONFIG, 'admin-create');
      return app.auth();
    },
    async newAuthAccount(email, password) {
      const a = this.secondary();
      await a.setPersistence(firebase.auth.Auth.Persistence.NONE);
      try { const c = await a.createUserWithEmailAndPassword(email, password); return c.user.uid; }
      finally { a.signOut().catch(() => {}); }
    },
    async createUser(d) {
      const username = String(d.username || '').toLowerCase();
      if (!USERNAME_RE.test(username)) throw err('app/bad-username');
      const taken = await this.db.collection('usernames').doc(username).get();
      if (taken.exists) throw err('app/username-taken');
      const real = str(d.recoveryEmail, 120);
      let id;
      try { id = await this.newAuthAccount(real || emailFor(username), d.password); }
      catch (e) { if (e.code === 'auth/email-already-in-use') throw err('app/username-taken'); throw e; }
      const b = this.db.batch();
      b.set(this.db.collection('users').doc(id), { ...cleanUser({ ...d, username, active: true, mustChangePassword: true, recoveryEmail: real }), createdAt: this.stamp() });
      b.set(this.db.collection('usernames').doc(username), real ? { uid: id, email: real } : { uid: id });
      await b.commit();
      return id;
    },
    async updateUser(id, d) {
      const o = {};
      if ('name' in d) o.name = str(d.name, 80);
      if ('role' in d && ROLES.includes(d.role)) o.role = d.role;
      if ('active' in d) o.active = !!d.active;
      if ('signature' in d) o.signature = cleanSignature(d.signature);
      if ('phone' in d) o.phone = str(d.phone, 40);
      if ('title' in d) o.title = str(d.title, 80);
      await this.db.collection('users').doc(id).update(o);
    },
    // Spark plan has no Admin SDK, so an admin cannot set someone else's password. Instead the old
    // account is switched off and a new one is created under the same username, with the same tickets.
    async resetUserPassword(id, password) {
      const old = state.users.find((u) => u.uid === id);
      if (!old || !old.username) throw err('app/no-username', 'Only username accounts can be reset here.');
      const email = `${old.username}.r${Date.now().toString(36)}@${EMAIL_DOMAIN}`;
      const nid = await this.newAuthAccount(email, password);
      const b = this.db.batch();
      b.set(this.db.collection('users').doc(nid), {
        ...cleanUser({ ...old, active: old.active, mustChangePassword: true }), createdAt: this.stamp(),
      });
      b.update(this.db.collection('users').doc(id), { active: false, replacedBy: nid });
      b.set(this.db.collection('usernames').doc(old.username), { uid: nid, email });
      await b.commit();
      const mine = await this.db.collection('tickets').where('assignees', 'array-contains', id).get();
      for (let i = 0; i < mine.docs.length; i += 400) {
        const bb = this.db.batch();
        mine.docs.slice(i, i + 400).forEach((d) => bb.update(d.ref, { assignees: d.data().assignees.map((x) => (x === id ? nid : x)), updatedAt: this.stamp(), updatedBy: me() }));
        await bb.commit();
      }
      return nid;
    },
    async sendResetEmail(id) {
      const u = state.users.find((x) => x.uid === id);
      if (!u || !u.recoveryEmail) throw err('app/no-email', 'This user has no recovery email.');
      await this.auth.sendPasswordResetEmail(u.recoveryEmail);
    },
    async setPermissions(p) { await this.db.collection('settings').doc('permissions').set(cleanPerms(p)); },
    async setAppSettings(p) { await this.db.collection('settings').doc('app').set(cleanApp({ ...state.app, ...p })); },
    async setPrivateSettings(p) { await this.db.collection('settings').doc('private').set({ mapsApiKey: str(p.mapsApiKey, 100) }); },

    /* tickets */
    async createTicket(d) {
      const ref = this.db.collection('tickets').doc();
      const counter = this.db.collection('counters').doc('tickets');
      const data = cleanTicket({ ...d, createdBy: me(), updatedBy: me(), closedBy: '' });
      if (!can('assignTicket')) data.assignees = [];
      await this.db.runTransaction(async (tx) => {
        const c = await tx.get(counter);
        const n = c.exists ? c.data().next : 1;
        tx.set(counter, { next: n + 1 });
        tx.set(ref, { ...data, number: 'DMZ-' + String(n).padStart(4, '0'), createdAt: this.stamp(), updatedAt: this.stamp(), closedAt: null });
        tx.set(ref.collection('events').doc(), { by: me(), byName: myName(), at: this.stamp(), from: '', to: data.status });
      });
      return ref.id;
    },
    ticketWrite(b, t, patch) {
      const ref = this.db.collection('tickets').doc(t.id);
      const next = cleanTicket({ ...t, ...patch, updatedBy: me() });
      const upd = { updatedAt: this.stamp(), updatedBy: me() };
      Object.keys(patch).forEach((k) => { upd[k] = next[k]; });
      if (next.status !== t.status) {
        if (CLOSED_STATUSES.includes(next.status)) { upd.closedBy = me(); upd.closedAt = this.stamp(); }
        else if (CLOSED_STATUSES.includes(t.status)) { upd.closedBy = ''; upd.closedAt = null; }
        b.set(ref.collection('events').doc(), { by: me(), byName: myName(), at: this.stamp(), from: t.status, to: next.status });
      }
      b.update(ref, upd);
    },
    async updateTicket(id, patch) {
      const t = state.tickets.find((x) => x.id === id); if (!t) throw err('not-found');
      const b = this.db.batch();
      this.ticketWrite(b, t, patch);
      await b.commit();
    },
    watchTicket(id, cb) {
      const ref = this.db.collection('tickets').doc(id);
      const cur = { comments: [], events: [] };
      const subs = [
        ref.collection('comments').orderBy('createdAt').onSnapshot((s) => { cur.comments = s.docs.map((d) => normComment(d.id, this.snapData(d))); cb({ ...cur }); }, (e) => console.warn(e)),
        ref.collection('events').orderBy('at').onSnapshot((s) => { cur.events = s.docs.map((d) => normEvent(d.id, this.snapData(d))); cb({ ...cur }); }, (e) => console.warn(e)),
      ];
      return () => subs.forEach((u) => u());
    },
    async addComment(id, d) {
      const t = state.tickets.find((x) => x.id === id); if (!t) throw err('not-found');
      const b = this.db.batch();
      const patch = {};
      if (d.status && d.status !== t.status) patch.status = d.status;
      if (d.requirements) patch.requirements = d.requirements;
      if (Object.keys(patch).length) this.ticketWrite(b, t, patch);
      const ref = this.db.collection('tickets').doc(id).collection('comments').doc();
      const c = { text: str(d.text, 4000), authorUid: me(), authorName: myName(), authorRole: role(), createdAt: this.stamp(), ticked: (d.ticked || []).map((x) => str(x, 200)).slice(0, 50), hidden: false };
      if (d.visitAt) c.visitAt = firebase.firestore.Timestamp.fromMillis(ms(d.visitAt));
      if (patch.status) c.status = { from: t.status, to: patch.status };
      if (d.gps) c.gps = { lat: d.gps.lat, lng: d.gps.lng, acc: d.gps.acc || null };
      b.set(ref, c);
      await b.commit();
      return ref.id;
    },
    async editComment(id, cid, text) {
      await this.db.collection('tickets').doc(id).collection('comments').doc(cid).update({ text: str(text, 4000), editedAt: this.stamp() });
    },
    async hideComment(id, cid) {
      await this.db.collection('tickets').doc(id).collection('comments').doc(cid).update({ hidden: true, text: '', hiddenBy: me(), hiddenAt: this.stamp() });
    },
    async commentsForTickets(ids) {
      const out = {};
      await Promise.all(ids.map(async (id) => {
        const s = await this.db.collection('tickets').doc(id).collection('comments').orderBy('createdAt').get();
        out[id] = s.docs.map((d) => normComment(d.id, this.snapData(d)));
      }));
      return out;
    },

    /* routes */
    async getRoute(date, u) {
      const d = await this.db.collection('routes').doc(`${date}_${u}`).get();
      return d.exists ? { ...cleanRoute(d.data()), updatedAt: ms(d.data().updatedAt) } : null;
    },
    async saveRoute(d) {
      const r = cleanRoute(d);
      await this.db.collection('routes').doc(`${r.date}_${r.uid}`).set({ ...r, plannedBy: me(), updatedAt: this.stamp() });
    },

    /* report */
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
    // Tickets first (numbers reserved in one transaction), then the fix comments, and only when
    // all of that worked are the old fields cleared from the rooms.
    async migrateMaint(plan) {
      const counter = this.db.collection('counters').doc('tickets');
      let first = 1;
      await this.db.runTransaction(async (tx) => {
        const c = await tx.get(counter);
        first = c.exists ? c.data().next : 1;
        tx.set(counter, { next: first + plan.length });
      });
      const refs = plan.map(() => this.db.collection('tickets').doc());
      for (let i = 0; i < plan.length; i += 200) {
        const b = this.db.batch();
        plan.slice(i, i + 200).forEach((p, j) => {
          const k = i + j, ref = refs[k];
          const data = cleanTicket({ ...p.ticket, createdBy: me(), updatedBy: me(), closedBy: p.closed ? me() : '' });
          b.set(ref, { ...data, number: 'DMZ-' + String(first + k).padStart(4, '0'), createdAt: this.stamp(), updatedAt: this.stamp(), closedAt: p.closed ? this.stamp() : null });
          b.set(ref.collection('events').doc(), { by: me(), byName: myName(), at: this.stamp(), from: '', to: data.status });
        });
        await b.commit();
      }
      const withComments = plan.map((p, k) => [p, refs[k]]).filter(([p]) => p.comment);
      for (let i = 0; i < withComments.length; i += 400) {
        const b = this.db.batch();
        withComments.slice(i, i + 400).forEach(([p, ref]) => b.set(ref.collection('comments').doc(), {
          text: str(p.comment.text, 4000), authorUid: me(), authorName: myName(), authorRole: role(), createdAt: this.stamp(),
          visitAt: firebase.firestore.Timestamp.fromMillis(p.comment.visitAt || Date.now()), status: { from: 'open', to: 'closed' }, ticked: [], hidden: false,
        }));
        await b.commit();
      }
      const rooms = [...new Set(plan.map((p) => p.ticket.roomId))];
      for (let i = 0; i < rooms.length; i += 400) {
        const b = this.db.batch();
        rooms.slice(i, i + 400).forEach((id) => {
          const l = state.locations.find((x) => x.id === id); if (!l) return;
          b.set(this.db.collection('locations').doc(id), { ...cleanLocation({ ...l, maint: null, maintLog: [] }), createdAt: l.createdAt || this.stamp(), updatedAt: this.stamp() });
        });
        await b.commit();
      }
    },
  };

  // ?demo=1 on this computer forces demo mode (handy for trying roles without touching real data).
  const forceDemo = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && /[?&]demo=1\b/.test(location.search);
  const useCloud = !!(window.FIREBASE_CONFIG && window.firebase) && !forceDemo;
  const backend = useCloud ? cloud : local;
  const call = (name) => (...a) => Promise.resolve().then(() => backend[name](...a));

  window.Store = {
    get mode() { return backend.mode; },
    get state() { return state; },
    init() { try { backend.init(); } catch (e) { console.error(e); state.error = e; state.ready = true; emit(); } },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    onAuth(fn) { authListeners.add(fn); return () => authListeners.delete(fn); },
    // roles
    ROLES, ROLE_LABEL, PERMS, DEFAULT_PERMS, STATUSES, ACTIVE_STATUSES, CLOSED_STATUSES, TECH_STATUSES, CATEGORIES, USERNAME_RE, COMMENT_EDIT_MS,
    role, can, me, myName, ticketRights,
    canEdit: () => can('editReport'),
    // auth and users
    signIn: call('signInGoogle'),
    signInGoogle: call('signInGoogle'),
    signInUsername: call('signInUsername'),
    signOut: call('signOut'),
    changePassword: call('changePassword'),
    updateMyProfile: call('updateMyProfile'),
    createUser: call('createUser'),
    updateUser: call('updateUser'),
    resetUserPassword: call('resetUserPassword'),
    sendResetEmail: call('sendResetEmail'),
    setPermissions: call('setPermissions'),
    setAppSettings: call('setAppSettings'),
    setPrivateSettings: call('setPrivateSettings'),
    // tickets and routes
    createTicket: call('createTicket'),
    updateTicket: call('updateTicket'),
    watchTicket: (id, cb) => backend.watchTicket(id, cb),
    addComment: call('addComment'),
    editComment: call('editComment'),
    hideComment: call('hideComment'),
    commentsForTickets: call('commentsForTickets'),
    getRoute: call('getRoute'),
    saveRoute: call('saveRoute'),
    migrateMaint: call('migrateMaint'),
    // report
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
