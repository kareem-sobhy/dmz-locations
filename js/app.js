/* DMZ Projects — UI core
 * Views:
 *   Report       the main spreadsheet: one row per room, every cell editable in place
 *   Maintenance  tickets (js/tickets.js)
 *   Map          Google-Maps-style map of the rooms that have a map point (created the first time it opens)
 *   Dashboard    users, roles, permissions and app settings, admins only (js/team.js)
 * One area filter is shared by all views. What a user can do comes from Store.can(permission).
 * The other modules plug in through window.App (helpers) and App.ext (hooks); boot waits for them.
 */
(function () {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const mq = (q) => window.matchMedia(q);
  const isDesktop = () => mq('(min-width: 900px)').matches;
  const isPhone = () => mq('(max-width: 719px)').matches;
  const COLORS = ['#1a73e8', '#ea4335', '#34a853', '#fbbc04', '#a142f4', '#e8710a', '#00897b', '#d01884', '#12b5cb', '#5f6368', '#795548', '#3949ab', '#7cb342', '#f06292', '#0b8043', '#9575cd', '#ff7043', '#546e7a'];
  const safeColor = (c) => (/^#[0-9a-f]{6}$/i.test(c) ? c : '#5f6368');
  const fmt = (n) => Number(n).toFixed(6);
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const PRI = { high: { label: 'High', rank: 0 }, medium: { label: 'Medium', rank: 1 }, low: { label: 'Low', rank: 2 } };
  const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const daysSince = (s) => { if (!s) return null; const n = Math.round((new Date(today()) - new Date(s)) / 86400000); return Number.isFinite(n) ? Math.max(0, n) : null; };
  const ageText = (s) => { const n = daysSince(s); return n == null ? '' : n === 0 ? 'today' : n === 1 ? '1 day' : n + ' days'; };
  const isNum = (v) => /^[-+]?\d+(?:[.,]\d+)*%?$/.test(v);

  // Tiny DOM builder — all user text goes in via textContent, never as HTML.
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'html') el.innerHTML = v; // only for our own static SVG
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'style') el.style.cssText = v;
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
    return el;
  }
  // replaceChildren() would print null as the text "null", so drop empty items first.
  const fill = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false));
  const svg = (paths, cls) => `<svg viewBox="0 0 24 24" aria-hidden="true"${cls ? ` class="${cls}"` : ''}>${paths}</svg>`;
  const ICON = {
    edit: svg('<path d="M4 20h4L19 9l-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/>'),
    eye: svg('<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.8"/>'),
    eyeOff: svg('<path d="M3 3l18 18"/><path d="M10.6 6.1c.5-.1.9-.1 1.4-.1 6 0 9.5 6 9.5 6a17 17 0 0 1-3 3.7M6.6 6.9C4 8.6 2.5 12 2.5 12S6 18.5 12 18.5c1.8 0 3.3-.5 4.6-1.3"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>'),
    chev: svg('<path d="m9 6 6 6-6 6"/>', 'chev'),
    close: svg('<path d="M6 6l12 12M18 6 6 18"/>'),
    pin: svg('<path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11Z"/><circle cx="12" cy="10" r="2.4"/>'),
    area: svg('<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 13 9 5 9-5"/>'),
    room: svg('<path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16"/><path d="M2.5 21h19"/><path d="M16 9h3a1 1 0 0 1 1 1v11"/><circle cx="12.5" cy="12.5" r=".8" class="fill"/>'),
    notes: svg('<path d="M5 4h14v16H5z"/><path d="M8.5 9h7M8.5 13h7M8.5 17h4"/>'),
    directions: svg('<path d="M12 2.8 21.2 12 12 21.2 2.8 12 12 2.8Z"/><path d="M9 14v-2.5a1 1 0 0 1 1-1h5"/><path d="m13 8.5 2 2-2 2"/>'),
    share: svg('<circle cx="18" cy="5.5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="18.5" r="2.5"/><path d="m8.2 10.8 7.6-4.1M8.2 13.2l7.6 4.1"/>'),
    copy: svg('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>'),
    gmaps: svg('<path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>'),
    wrench: svg('<path d="M14.7 6.3a4 4 0 0 0-5.4 5.1L4 16.7 7.3 20l5.3-5.3a4 4 0 0 0 5.1-5.4l-2.4 2.4-2.6-.7-.7-2.6 2.7-2.1Z"/>'),
    table: svg('<rect x="3.5" y="4" width="17" height="16" rx="2"/><path d="M3.5 9.5h17M3.5 14.5h17M9.5 9.5V20"/>'),
    more: svg('<circle cx="12" cy="5.5" r="1.6" class="fill"/><circle cx="12" cy="12" r="1.6" class="fill"/><circle cx="12" cy="18.5" r="1.6" class="fill"/>'),
    check: svg('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
    sun: svg('<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>'),
    moon: svg('<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/>'),
    auto: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17a8.5 8.5 0 0 0 0-17Z" class="fill"/>'),
    up: svg('<path d="m6 15 6-6 6 6"/>'),
    down: svg('<path d="m6 9 6 6 6-6"/>'),
    trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
    route: svg('<circle cx="6" cy="18" r="2.4"/><circle cx="18" cy="6" r="2.4"/><path d="M8.4 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.6"/>'),
    ticket: svg('<path d="M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2.5a2.5 2.5 0 0 0 0 5V17a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2.5a2.5 2.5 0 0 0 0-5Z"/><path d="M14 5v14" stroke-dasharray="2 2"/>'),
    print: svg('<path d="M7 9V4h10v5"/><rect x="4" y="9" width="16" height="7" rx="1.5"/><path d="M7 14h10v6H7z"/>'),
    user: svg('<circle cx="12" cy="9" r="3.6"/><path d="M5.5 19.5c1.3-3.4 3.7-5 6.5-5s5.2 1.6 6.5 5"/>'),
    logout: svg('<path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4"/><path d="M10 16l-4-4 4-4M6 12h10"/>'),
    lock: svg('<rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>'),
    drag: svg('<circle cx="9" cy="7" r="1.3" class="fill"/><circle cx="15" cy="7" r="1.3" class="fill"/><circle cx="9" cy="12" r="1.3" class="fill"/><circle cx="15" cy="12" r="1.3" class="fill"/><circle cx="9" cy="17" r="1.3" class="fill"/><circle cx="15" cy="17" r="1.3" class="fill"/>'),
    gps: svg('<circle cx="12" cy="12" r="3.2" class="fill"/><circle cx="12" cy="12" r="7.5"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22"/>'),
    search: svg('<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>'),
    filter: svg('<path d="M4 6h16M7 12h10M10 18h4"/>'),
    flag: svg('<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>'),
    clock: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
    update: svg('<path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v4.5h-4.5"/>'),
  };
  const ILLUS_TABLE = '<svg class="illus" viewBox="0 0 140 104" aria-hidden="true"><rect class="soft" x="8" y="10" width="104" height="80" rx="8"/><rect x="8" y="10" width="104" height="80" rx="8"/><path d="M8 30h104M8 50h104M8 70h104M40 10v80"/><circle class="soft" cx="104" cy="74" r="16"/><circle class="accent" cx="104" cy="74" r="16"/><path class="accent" d="m116 86 12 12" stroke-width="3"/></svg>';
  const ILLUS_OK = '<svg class="illus" viewBox="0 0 140 104" aria-hidden="true"><circle class="soft" cx="70" cy="52" r="40"/><circle cx="70" cy="52" r="40"/><path d="m52 53 12 12 24-26" stroke-width="4"/></svg>';
  const ico = (name, style) => h('span', { html: ICON[name], style: 'display:contents' + (style ? ';' + style : '') });
  const illus = (s) => h('span', { html: s, style: 'display:contents' });

  /* ------------------------------------------------------------------ */
  /*  Preferences (per device) and UI state                              */
  /* ------------------------------------------------------------------ */
  const prefs = (() => {
    let p = {};
    try { p = JSON.parse(localStorage.getItem('dmz-prefs') || '{}'); } catch (e) {}
    return {
      get: (k, d) => (k in p ? p[k] : d),
      set: (k, v) => { p[k] = v; try { localStorage.setItem('dmz-prefs', JSON.stringify(p)); } catch (e) {} },
    };
  })();

  const savedAreas = prefs.get('areas', null);
  const ui = {
    view: 'report',
    areas: Array.isArray(savedAreas) ? new Set(savedAreas) : null, // shared area filter: null = all areas
    // map
    hidden: new Set(prefs.get('hidden', [])),
    expanded: new Set(prefs.get('expanded', [])),
    mapMaint: false,
    selected: null,
    fittedOnce: false,
    booted: false,
    // report
    q: '', onlyMaint: false, onlyNoPoint: false,
    sort: prefs.get('sort', null),
    colW: prefs.get('colW', {}) || {},
    rowIds: [], colKeys: [], flash: null,
    active: null,          // { id, key } of the selected cell
    sel: new Set(),        // checked rows
  };

  // Hooks filled in by tickets.js, team.js and route.js (safe defaults until they load).
  const ext = {
    openTickets: () => [],          // (roomId) -> active tickets of that room the user can see
    ticketSig: () => '',            // (roomId) -> changes when that room's tickets change
    renderMaint: () => {},          // draws the Maintenance tab
    roomTicketsMenu: () => {},      // (loc, anchor) -> menu for the Maintenance cell
    newTicket: () => {},            // (loc) -> new ticket form
    placeSection: () => null,       // (loc) -> tickets block for the map room card
    accountClick: () => {},         // avatar button
    onState: () => {},              // after every data change
    onView: () => {},               // (view) after switching views
  };
  const can = (p) => Store.can(p);
  const areaById = (id) => Store.state.areas.find((a) => a.id === id);
  const locById = (id) => Store.state.locations.find((l) => l.id === id);
  // A room "needs maintenance" while it has an open ticket (or an old maintenance item not yet moved to tickets).
  const hasOpen = (l) => !!l && (ext.openTickets(l.id).length > 0 || !!l.maint);
  const topPriority = (l) => {
    const ranks = ext.openTickets(l.id).map((t) => PRI[t.priority].rank);
    if (l.maint) ranks.push(PRI[l.maint.priority].rank);
    return ranks.length ? Math.min(...ranks) : 9;
  };
  const hasPoint = (l) => !!l && typeof l.lat === 'number' && typeof l.lng === 'number' && Number.isFinite(l.lat) && Number.isFinite(l.lng);
  const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ًͯ-ٟ]/g, '');
  const codeColumn = () => Store.state.columns.find((c) => /\bcode\b|كود/i.test(c.label));
  // The room's code from the report's "Code" column ('' when it has none).
  const roomCode = (l) => { const c = l && codeColumn(); return c ? String((l.values || {})[c.id] || '').trim() : ''; };
  // "CODE · name" for pickers and labels; just the name when there is no code.
  const roomLabel = (l) => (l ? (roomCode(l) ? `${roomCode(l)} · ${l.name}` : l.name) : 'Deleted room');
  // A ticket is named by its room code and its problem: "HSH-FP01 · Router not working".
  const ticketRoom = (t) => { const l = t && locById(t.roomId); return l ? roomCode(l) || l.name : 'Deleted room'; };
  const ticketLabel = (t) => `${ticketRoom(t)} · ${t.title}`;

  /* ✔ / ❌ columns. yesNo(v): '✔', '❌' or '' for a yes/no value (also ✓ ✅ ✗ ✖, "yes"/"no",
     and a repeated mark such as ✔️✔️); null when the text is something else. */
  const YES = '✔', NO = '❌';
  function yesNo(v) {
    const s = String(v == null ? '' : v).replace(/[️\s]/g, '').toLowerCase();
    if (!s) return '';
    if (/^(?:[✔✓✅☑]|yes|نعم)+$/.test(s)) return YES;
    if (/^(?:[❌✗✖✘❎]|no|لا)+$/.test(s)) return NO;
    return null;
  }
  const markCount = (v) => (String(v || '').match(/[✔✓✅☑❌✗✖✘❎]/g) || []).length;
  // A column's type: what was chosen in the column editor, else detected from its values.
  function colType(c) {
    if (c.type === 'yesno' || c.type === 'text') return c.type;
    let any = false;
    for (const l of Store.state.locations) {
      const r = yesNo((l.values || {})[c.id]);
      if (r === null) return 'text';
      if (r) any = true;
    }
    return any ? 'yesno' : 'text';
  }
  const yesNoBadge = (v) => {
    const r = yesNo(v), n = markCount(v);
    if (r === YES) return h('span', { class: 'yn yes' }, h('b', { text: '✔' }), n > 1 ? `Yes ×${n}` : 'Yes');
    if (r === NO) return h('span', { class: 'yn no' }, h('b', { text: '✕' }), n > 1 ? `No ×${n}` : 'No');
    if (r === '') return h('span', { class: 'yn none', text: '—' });
    return h('span', { text: String(v), dir: 'auto' });
  };
  // The ✔ / ❌ dropdown for one report cell.
  function yesNoMenu(loc, col, cell) {
    if (!Store.canEdit()) return;
    const cur = yesNo(col.get(loc));
    const put = (v) => { if (v !== (col.get(loc) || '')) Store.updateLocation(loc.id, col.set(loc, v)).catch((e) => toast(writeError(e))); };
    openMenu(cell, [
      { title: col.label },
      { label: '✔  Yes', checked: cur === YES, onclick: () => put(YES) },
      { label: '❌  No', checked: cur === NO, onclick: () => put(NO) },
      { label: '—  Empty', checked: cur === '', onclick: () => put('') },
    ]);
  }
  // <select> with the same three choices, for the room form.
  const yesNoSelect = (id, colId, v) => {
    const r = yesNo(v);
    const s = h('select', { id, 'data-col': colId },
      h('option', { value: '', text: '— Empty' }), h('option', { value: YES, text: '✔ Yes' }), h('option', { value: NO, text: '❌ No' }),
      r === null && v ? h('option', { value: v, text: v }) : null);
    // Keep "✔️✔️" as it was unless the user changes it.
    s.value = r === null ? v : r;
    if (r && markCount(v) > 1) { s.prepend(h('option', { value: v, text: `${r} ×${markCount(v)} (as it is)` })); s.value = v; }
    return s;
  };

  /* Reads a map point from a Google Maps link or plain "lat, lng".
     Returns { lat, lng }, { short: true } for maps.app.goo.gl links, { bad: true } for out-of-range numbers, or null. */
  function parseMapLink(text) {
    let s = String(text || '').trim();
    if (!s) return null;
    try { s = decodeURIComponent(s.replace(/\+/g, ' ')); } catch (e) { /* keep as typed */ }
    if (/^(https?:\/\/)?(maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/kgs)\b/i.test(s)) return { short: true };
    const N = '(-?\\d{1,3}(?:\\.\\d+)?)';
    const ok = (a, b) => {
      const lat = parseFloat(a), lng = parseFloat(b);
      return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180 ? { lat, lng } : { bad: true };
    };
    const tries = [
      new RegExp('!3d' + N + '!4d' + N), // the place itself, inside /place/ links
      new RegExp('[?&](?:q|query|ll|sll|destination|center|daddr)=(?:loc:)?\\s*' + N + '\\s*,\\s*' + N),
      new RegExp('/search/\\s*' + N + '\\s*,\\s*' + N),
      new RegExp('/place/\\s*' + N + '\\s*,\\s*' + N),
      new RegExp('@' + N + ',' + N), // the map view centre
      new RegExp('^' + N + '\\s*[,\\s]\\s*' + N + '$'), // plain coordinates
    ];
    for (const re of tries) { const m = s.match(re); if (m) return ok(m[1], m[2]); }
    return null;
  }
  const mapLinkError = (r) => (r && r.short
    ? 'Short links (maps.app.goo.gl) can’t be read here. Open the link, then copy the full link from the address bar (or the coordinates) and paste it here.'
    : r && r.bad ? 'Those numbers are not a valid map point. Latitude must be -90 to 90 and longitude -180 to 180.'
      : 'No location found in that text. Paste a Google Maps link or coordinates like 30.0444, 31.2357.');
  const roomText = (l) => {
    const a = areaById(l.areaId);
    return [l.name, l.address, l.notes, a && a.name, l.seq, l.maint && l.maint.issue, ...ext.openTickets(l.id).map((t) => `${t.number} ${ticketLabel(t)}`), ...Object.values(l.values || {})].join(' ');
  };

  /* ------------------------------------------------------------------ */
  /*  Theme: Light · Dark · System                                       */
  /* ------------------------------------------------------------------ */
  const mqDark = mq('(prefers-color-scheme: dark)');
  const THEMES = { light: 'Light', dark: 'Dark', system: 'System' };
  function applyTheme() {
    let t = prefs.get('theme', 'system'); if (!THEMES[t]) t = 'system';
    document.documentElement.setAttribute('data-theme', t);
    const dark = t === 'dark' || (t === 'system' && mqDark.matches);
    document.querySelector('meta[name="theme-color"]').setAttribute('content', dark ? '#1f2023' : '#ffffff');
    const b = $('#btnTheme');
    b.innerHTML = ICON[t === 'light' ? 'sun' : t === 'dark' ? 'moon' : 'auto'];
    b.title = `Theme: ${THEMES[t]}`; b.setAttribute('aria-label', `Theme: ${THEMES[t]}. Change theme`);
  }
  if (mqDark.addEventListener) mqDark.addEventListener('change', applyTheme);
  $('#btnTheme').addEventListener('click', (e) => {
    const cur = prefs.get('theme', 'system');
    openMenu(e.currentTarget, [{ title: 'Theme' }, ...Object.entries(THEMES).map(([k, v]) => ({
      label: k === 'system' ? 'System (match this device)' : v, checked: cur === k, onclick: () => { prefs.set('theme', k); applyTheme(); },
    }))]);
  });
  applyTheme();

  /* ------------------------------------------------------------------ */
  /*  Shared area filter                                                 */
  /* ------------------------------------------------------------------ */
  const areaOk = (l) => !ui.areas || ui.areas.has(l.areaId);
  function setAreas(ids) {
    let s = ids == null ? null : new Set([...ids].filter((id) => areaById(id)));
    if (s && Store.state.areas.length && s.size === Store.state.areas.length) s = null;
    ui.areas = s; prefs.set('areas', s ? [...s] : null);
    renderGrid(); ext.renderMaint(); refreshMap();
  }
  function toggleAreaChip(id) {
    if (!ui.areas) { setAreas([id]); return; }
    const s = new Set(ui.areas); if (s.has(id)) s.delete(id); else s.add(id);
    setAreas(s.size ? s : null);
  }
  function areaFilterText() {
    if (!ui.areas) return 'All areas';
    const ids = [...ui.areas].filter(areaById);
    if (!ids.length) return 'No areas';
    return ids.length === 1 ? areaById(ids[0]).name : `${ids.length} areas`;
  }
  function areaFilterPopover(anchor) {
    const { areas, locations } = Store.state;
    const counts = new Map(); locations.forEach((l) => counts.set(l.areaId, (counts.get(l.areaId) || 0) + 1));
    const search = areas.length > 8 ? h('input', { type: 'search', class: 'pop-search', placeholder: 'Find an area', 'aria-label': 'Find an area', dir: 'auto' }) : null;
    const list = h('div', { class: 'pop-list', role: 'group', 'aria-label': 'Areas' });
    const draw = () => {
      const q = norm(search ? search.value.trim() : '');
      const shown = areas.filter((a) => !q || norm(a.name).includes(q));
      fill(list, shown.length ? shown.map((a) => h('label', { class: 'pop-item' },
        h('input', {
          type: 'checkbox', checked: !ui.areas || ui.areas.has(a.id),
          onchange: (e) => { const cur = ui.areas ? new Set(ui.areas) : new Set(areas.map((x) => x.id)); if (e.target.checked) cur.add(a.id); else cur.delete(a.id); setAreas(cur); },
        }),
        h('i', { class: 'dot', style: `background:${safeColor(a.color)}` }),
        h('span', { class: 'n', text: a.name, dir: 'auto' }),
        h('span', { class: 'c', text: String(counts.get(a.id) || 0), 'aria-label': plural(counts.get(a.id) || 0, 'room') }))) : h('div', { class: 'pop-empty', text: areas.length ? 'No area matches.' : 'No areas yet.' }));
    };
    draw();
    if (search) search.addEventListener('input', draw);
    openPopover(anchor, [
      h('div', { class: 'pop-head' }, h('b', { text: 'Areas' }),
        btn('Select all', 'small ghost', () => { setAreas(null); draw(); }),
        btn('Clear', 'small ghost', () => { setAreas(new Set()); draw(); })),
      search, list,
    ], 'pop');
  }
  $('#btnAreaFilter').addEventListener('click', (e) => areaFilterPopover(e.currentTarget));

  /* ------------------------------------------------------------------ */
  /*  Views and routing                                                  */
  /* ------------------------------------------------------------------ */
  const VIEWS = { report: '#reportView', maintenance: '#maintenanceView', map: '#mapView', dashboard: '#dashboardView' };
  const mapView = $('#mapView');
  function setView(v, { hash = true } = {}) {
    if (!VIEWS[v]) v = 'report';
    if (v === 'dashboard' && Store.role() !== 'admin') v = 'report';
    commitEdit();
    const was = ui.view;
    ui.view = v; prefs.set('view', v);
    document.querySelectorAll('.tab').forEach((t) => { const on = t.dataset.view === v; t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1; });
    Object.entries(VIEWS).forEach(([k, sel]) => { $(sel).hidden = k !== v; });
    document.body.classList.toggle('on-map', v === 'map');
    closeMenu(); hideResults(); setLayersOpen(false);
    if (v === 'map') {
      initMap();
      map.invalidateSize();
      refreshMap();
      if (!ui.fittedOnce && Store.state.ready && !ui.selected) { ui.fittedOnce = true; fitAll(false); }
      requestAnimationFrame(syncSheetHeight);
    }
    if (v === 'maintenance') ext.renderMaint();
    if (v === 'report' && was !== 'report') renderGrid();
    ext.onView(v);
    if (hash) setHash(v === 'map' && ui.selected ? '#loc-' + ui.selected : '#' + v);
  }
  const setHash = (hsh) => { try { history.replaceState(null, '', location.pathname + location.search + hsh); } catch (e) {} };
  const tabs = [...document.querySelectorAll('.tab')];
  tabs.forEach((t) => {
    t.addEventListener('click', () => setView(t.dataset.view));
    t.addEventListener('keydown', (e) => {
      const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (!d) return;
      const shown = tabs.filter((x) => !x.hidden), i = shown.indexOf(t);
      e.preventDefault(); const n = shown[(i + d + shown.length) % shown.length]; n.focus(); setView(n.dataset.view);
    });
  });
  window.addEventListener('hashchange', () => routeFromHash());
  function routeFromHash() {
    const hs = location.hash;
    const m = hs.match(/^#loc-(.+)$/);
    if (m && locById(m[1])) { setView('map', { hash: false }); selectLocation(m[1]); return true; }
    const v = hs.replace('#', '');
    if (VIEWS[v]) { setView(v, { hash: false }); return true; }
    return false;
  }

  /* ------------------------------------------------------------------ */
  /*  Popover menu                                                       */
  /* ------------------------------------------------------------------ */
  const menu = $('#menu');
  let menuAnchor = null;
  function openPopover(anchor, nodes, cls) {
    if (!menu.hidden && menuAnchor === anchor) { closeMenu(); return false; }
    closeMenu();
    menu.className = 'menu' + (cls ? ' ' + cls : '');
    const isPop = String(cls || '').split(' ').includes('pop');
    menu.setAttribute('role', isPop ? 'dialog' : 'menu');
    menu.setAttribute('aria-label', isPop ? (String(cls).includes('mf-pop') ? 'More filters' : 'Filter by area') : 'Menu');
    fill(menu, nodes);
    menu.hidden = false; menuAnchor = anchor;
    if (anchor.hasAttribute('aria-haspopup')) anchor.setAttribute('aria-expanded', 'true');
    const r = anchor.getBoundingClientRect(), mw = menu.offsetWidth, mh = menu.offsetHeight;
    const x = Math.max(8, Math.min(r.left, window.innerWidth - mw - 8));
    let y = r.bottom + 4; if (y + mh > window.innerHeight - 8) y = Math.max(8, r.top - mh - 4);
    menu.style.left = x + 'px'; menu.style.top = y + 'px';
    const first = menu.querySelector('input[type=search], button:not([disabled]), input');
    if (first) first.focus({ preventScroll: true });
    return true;
  }
  function openMenu(anchor, items) {
    return openPopover(anchor, items.filter(Boolean).map((it) => {
      if (it === '-') return h('hr');
      if (it.title) return h('div', { class: 'menu-title', text: it.title, dir: 'auto' });
      const radio = it.checked != null;
      return h('button', {
        type: 'button', role: radio ? 'menuitemradio' : 'menuitem', 'aria-checked': radio ? String(!!it.checked) : null,
        class: it.danger ? 'danger' : null, disabled: it.disabled,
        onclick: () => { closeMenu(true); it.onclick(); },
      }, radio ? h('span', { class: 'chk', html: it.checked ? ICON.check : '' }) : null, it.label);
    }));
  }
  function closeMenu(restoreFocus) {
    if (menu.hidden) return;
    const a = menuAnchor;
    menu.hidden = true; menuAnchor = null;
    if (a && a.hasAttribute && a.hasAttribute('aria-haspopup')) a.setAttribute('aria-expanded', 'false');
    if (restoreFocus === 'anchor' && a && a.isConnected) a.focus({ preventScroll: true });
  }
  menu.addEventListener('keydown', (e) => {
    if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || e.target.tagName === 'SELECT') return;
    const items = [...menu.querySelectorAll('button:not([disabled]), input')];
    const i = items.indexOf(document.activeElement);
    const n = items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length];
    if (n) { e.preventDefault(); n.focus(); }
  });
  document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !menu.contains(e.target) && !(menuAnchor && menuAnchor.contains(e.target))) closeMenu(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { closeMenu('anchor'); e.stopPropagation(); } }, true);
  window.addEventListener('resize', () => closeMenu());

  /* ================================================================== */
  /*  REPORT                                                             */
  /* ================================================================== */
  const DEF_LABEL = { _seq: '#', _name: 'Room name', _area: 'Area', _maint: 'Maintenance', _map: 'Map point', _address: 'Written location', _notes: 'Notes' };
  const DEF_W = { _seq: 96, _name: 220, _area: 150, _maint: 150, _map: 116, _address: 200, _notes: 240 };
  const VIRTUAL_AT = 300;
  const colLabel = (k) => (Store.state.labels || {})[k] || DEF_LABEL[k];
  const PHONE_W = { _seq: 84, _name: 150 }; // narrower sticky columns on phones leave room to scroll the rest
  const colWidth = (k) => Math.round(clamp(ui.colW[k] || (isPhone() && PHONE_W[k]) || DEF_W[k] || 160, 56, 800));

  const grid = $('#grid'), gridWrap = $('#gridWrap');
  const colgroup = h('colgroup'), thead = h('thead'), tbody = h('tbody');
  const padRow = () => h('tr', { class: 'spacer-row', 'aria-hidden': 'true' }, h('td'));
  const topPad = padRow(), botPad = padRow();
  grid.append(colgroup, thead, tbody);

  let colMap = new Map(), rowIndex = new Map(), rowCache = new Map();
  let lastColSig = '', rowH = 37, rowHMeasured = false, tabTd = null, gridFocused = false;
  let editing = null, headerEditing = false, gridDirty = false;

  grid.addEventListener('focusin', () => { gridFocused = true; });
  grid.addEventListener('focusout', (e) => { if (!e.relatedTarget || !grid.contains(e.relatedTarget)) gridFocused = false; });

  function gridColumns() {
    const hidden = new Set(Store.state.hiddenCols || []);
    const all = [
      { key: '_seq', sort: (l) => (l.seq == null ? '' : l.seq), get: (l) => (l.seq == null ? '' : String(l.seq)) },
      { key: '_name', edit: 'text', required: true, get: (l) => l.name, set: (l, v) => ({ name: v }) },
      { key: '_area', act: true, click: areaCellMenu, get: (l) => (areaById(l.areaId) || {}).name || '' },
      { key: '_maint', act: true, click: maintCellClick, sort: (l) => topPriority(l) * 100 - ext.openTickets(l.id).length, get: (l) => [...ext.openTickets(l.id).map((t) => `${ticketLabel(t)} (${t.number})`), l.maint ? l.maint.issue : ''].filter(Boolean).join('; ') },
      { key: '_map', act: true, click: mapCellClick, sort: (l) => (hasPoint(l) ? 0 : 1), get: (l) => (hasPoint(l) ? `${fmt(l.lat)}, ${fmt(l.lng)}` : '') },
      { key: '_address', edit: 'text', get: (l) => l.address, set: (l, v) => ({ address: v }) },
      ...Store.state.columns.map((c) => {
        const col = {
          key: c.id, label: c.label, custom: true, edit: 'text',
          get: (l) => (l.values || {})[c.id] || '',
          set: (l, v) => ({ values: { ...(l.values || {}), [c.id]: v } }),
        };
        if (colType(c) === 'yesno') Object.assign(col, { edit: null, yesno: true, act: true, click: (l, td) => yesNoMenu(l, col, td), sort: (l) => ({ [YES]: 1, [NO]: 2 })[yesNo(col.get(l))] || '' });
        return col;
      }),
      { key: '_notes', edit: 'long', get: (l) => l.notes, set: (l, v) => ({ notes: v }) },
    ];
    all.forEach((c) => { if (!c.custom) { c.builtin = true; c.label = colLabel(c.key); } });
    return all.filter((c) => !hidden.has(c.key));
  }

  function filteredRows() {
    const q = norm(ui.q.trim());
    return Store.state.locations.filter((l) => areaOk(l)
      && (!ui.onlyMaint || hasOpen(l))
      && (!ui.onlyNoPoint || !hasPoint(l))
      && (!q || norm(roomText(l)).includes(q)));
  }
  function sortRows(rows) {
    const s = ui.sort, col = s && colMap.get(s.key);
    if (!col) return rows;
    const val = col.sort || col.get, dir = s.dir === 'desc' ? -1 : 1;
    return rows.slice().sort((a, b) => {
      const x = val(a), y = val(b);
      const ex = x === '' || x == null, ey = y === '' || y == null;
      if (ex || ey) return ex === ey ? 0 : ex ? 1 : -1; // blanks always last
      if (typeof x === 'number' && typeof y === 'number') return (x - y) * dir;
      return String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' }) * dir;
    });
  }

  /* ---------- Rows: built once, reused until their data changes ---------- */
  function rowSig(l) {
    const a = areaById(l.areaId);
    return JSON.stringify([l.name, l.seq, l.areaId, l.address, l.notes, l.lat, l.lng, l.values, l.maint, a && a.name, a && a.color, ui.sel.has(l.id), ext.ticketSig(l.id)]);
  }
  function buildRow(l, cols, edit) {
    const tr = h('tr', { 'data-id': l.id, class: [hasOpen(l) ? 'maint' : '', ui.sel.has(l.id) ? 'selected' : ''].join(' ').trim() || null });
    for (const c of cols) {
      const td = document.createElement('td');
      td.dataset.k = c.key; td.tabIndex = -1;
      const cls = [];
      if (c.key === '_seq') cls.push('c-seq');
      if (c.key === '_name') cls.push('c-name');
      if (c.edit && edit) cls.push('ed');
      if (c.act) cls.push('act-cell');
      if (c.key === '_seq') {
        td.append(h('div', { class: 'seq-in' },
          edit ? h('input', { type: 'checkbox', class: 'row-check', checked: ui.sel.has(l.id), tabindex: '-1', 'aria-label': `Select ${l.name}` }) : null,
          h('span', { class: 'n', text: l.seq == null ? '' : String(l.seq) }),
          h('button', { class: 'row-menu', type: 'button', tabindex: '-1', 'aria-label': `Actions for ${l.name}`, 'aria-haspopup': 'menu', title: 'Row actions', html: ICON.more })));
      } else if (c.key === '_area') {
        const a = areaById(l.areaId);
        if (a) td.append(h('span', { class: 'area-tag' }, h('i', { style: `background:${safeColor(a.color)}` }), h('span', { text: a.name, dir: 'auto' })));
        else { td.textContent = 'No area'; cls.push('empty'); }
        if (a) td.title = edit ? `${a.name} · click to change the area` : a.name;
        cls.push('area-cell');
      } else if (c.key === '_maint') {
        const open = ext.openTickets(l.id);
        const n = open.length + (l.maint ? 1 : 0);
        if (n) {
          const p = ['high', 'medium', 'low'][topPriority(l)];
          td.append(h('span', { class: 'pill ' + p }, ico('ticket'), `${n} open · ${PRI[p].label}`));
          td.title = [...open.map((t) => `${ticketLabel(t)} (${t.number})`), l.maint ? `Old item: ${l.maint.issue}` : ''].filter(Boolean).join('\n');
        } else { td.append(h('span', { class: 'pill ok', text: '—' })); if (can('createTicket')) td.title = 'New ticket'; }
        td.setAttribute('aria-label', n ? `${plural(n, 'open ticket')}: ${td.title}` : 'No open tickets');
      } else if (c.key === '_map') {
        const p = hasPoint(l);
        td.append(p ? h('span', { class: 'pill low' }, ico('pin'), 'On map') : h('span', { class: 'pill nopoint', text: 'No point' }));
        td.title = p ? `${fmt(l.lat)}, ${fmt(l.lng)}` : 'No map point yet';
      } else if (c.yesno) {
        const v = c.get(l);
        td.append(yesNoBadge(v)); cls.push('yn-cell');
        if (edit) td.title = 'Click to choose ✔ / ❌';
        td.setAttribute('aria-label', `${c.label}: ${({ [YES]: 'Yes', [NO]: 'No' })[yesNo(v)] || (v || 'empty')}`);
      } else {
        const v = c.get(l) || '';
        td.textContent = v; td.dir = 'auto';
        if (!v) cls.push('empty'); else if (isNum(v)) cls.push('num');
        if (v.length > 24) td.title = v;
      }
      if (cls.length) td.className = cls.join(' ');
      tr.append(td);
    }
    return tr;
  }
  const cellEl = (id, key) => { const c = rowCache.get(id); return c && c.tr.isConnected ? c.tr.querySelector(`td[data-k="${CSS.escape(key)}"]`) : null; };

  function buildHead(cols, edit) {
    fill(thead, h('tr', { 'aria-rowindex': '1' }, cols.map((c) => {
      const sorted = ui.sort && ui.sort.key === c.key;
      const th = h('th', {
        class: c.key === '_seq' ? 'c-seq' : c.key === '_name' ? 'c-name' : null, 'data-k': c.key, scope: 'col',
        'aria-sort': sorted ? (ui.sort.dir === 'desc' ? 'descending' : 'ascending') : null,
      });
      const b = h('button', { class: 'th-btn', type: 'button', 'aria-haspopup': 'menu', title: can('editColumns') ? `${c.label} · click for options, double-click to rename` : `${c.label} · click to sort` },
        h('span', { class: 'lbl', text: c.label, dir: 'auto' }),
        sorted ? h('span', { class: 'arrow', 'aria-hidden': 'true', text: ui.sort.dir === 'desc' ? '▼' : '▲' }) : null);
      th.append(h('div', { class: 'th-in' + (c.key === '_seq' ? ' th-seq' : '') },
        c.key === '_seq' && edit ? h('input', { type: 'checkbox', id: 'checkAll', 'aria-label': 'Select all shown rows' }) : null, b),
      h('span', { class: 'col-resize', 'data-k': c.key, 'aria-hidden': 'true', title: 'Drag to resize · double-click to reset' }));
      return th;
    })));
    fill(colgroup, cols.map((c) => h('col', { 'data-k': c.key })));
  }
  function applyWidths() {
    let total = 0;
    for (const col of colgroup.children) { const w = colWidth(col.dataset.k); col.style.width = w + 'px'; total += w; }
    grid.style.width = total + 'px';
    grid.style.setProperty('--seq-w', colWidth('_seq') + 'px');
  }

  function renderGrid() {
    if (editing || headerEditing) { gridDirty = true; return; }
    gridDirty = false;
    const { ready, areas, locations } = Store.state;
    const edit = Store.canEdit();
    const cols = gridColumns();
    colMap = new Map(cols.map((c) => [c.key, c]));
    ui.colKeys = cols.map((c) => c.key);
    const rows = sortRows(filteredRows());
    ui.rowIds = rows.map((l) => l.id);
    rowIndex = new Map(ui.rowIds.map((id, i) => [id, i]));

    renderReportChrome(rows.length);
    if (!ready) { grid.hidden = true; return; }

    const colSig = JSON.stringify([cols.map((c) => [c.key, c.label, !!c.yesno]), edit, can('editColumns'), ui.sort]);
    if (colSig !== lastColSig) { lastColSig = colSig; buildHead(cols, edit); rowCache.clear(); }
    applyWidths();
    if (rowCache.size > locations.length) { const ids = new Set(locations.map((l) => l.id)); for (const k of rowCache.keys()) if (!ids.has(k)) rowCache.delete(k); }

    // Only the rows near the visible part of the table are in the page once the report gets big.
    let start = 0, end = rows.length;
    if (rows.length > VIRTUAL_AT) {
      const top = Math.max(0, gridWrap.scrollTop - (thead.offsetHeight || 41));
      start = Math.max(0, Math.floor(top / rowH) - 15);
      end = Math.min(rows.length, start + Math.ceil(gridWrap.clientHeight / rowH) + 30);
    }
    const hadFocus = gridFocused;
    const want = [];
    if (start > 0) { topPad.firstChild.colSpan = cols.length; topPad.firstChild.style.height = start * rowH + 'px'; want.push(topPad); }
    for (let i = start; i < end; i++) {
      const l = rows[i], sig = rowSig(l);
      let c = rowCache.get(l.id);
      if (!c || c.sig !== sig) { c = { tr: buildRow(l, cols, edit), sig }; rowCache.set(l.id, c); }
      c.tr.setAttribute('aria-rowindex', String(i + 2));
      c.tr.classList.toggle('flash', ui.flash === l.id);
      want.push(c.tr);
    }
    if (end < rows.length) { botPad.firstChild.colSpan = cols.length; botPad.firstChild.style.height = (rows.length - end) * rowH + 'px'; want.push(botPad); }
    const kids = tbody.children;
    for (let i = 0; i < want.length; i++) if (kids[i] !== want[i]) tbody.insertBefore(want[i], kids[i] || null);
    while (kids.length > want.length) tbody.lastElementChild.remove();

    grid.setAttribute('aria-rowcount', String(rows.length + 1));
    grid.setAttribute('aria-colcount', String(cols.length));
    grid.classList.toggle('editable', edit);
    grid.hidden = !rows.length;
    if (!rowHMeasured) { const r = tbody.querySelector('tr[data-id]'); if (r && r.offsetHeight) { rowH = r.offsetHeight; rowHMeasured = true; } }

    const cb = $('#checkAll');
    if (cb) { const n = ui.rowIds.filter((id) => ui.sel.has(id)).length; cb.checked = n > 0 && n === ui.rowIds.length; cb.indeterminate = n > 0 && n < ui.rowIds.length; }

    const empty = $('#gridEmpty');
    empty.hidden = !!rows.length;
    if (!rows.length) {
      const filtered = ui.q || ui.areas || ui.onlyMaint || ui.onlyNoPoint;
      fill(empty, illus(ILLUS_TABLE),
        h('h3', { text: filtered ? 'No rooms match' : !areas.length ? 'The report is empty' : 'No rooms yet' }),
        h('p', { text: filtered ? 'Change the search or filters to see more rooms.' : Store.state.locked ? 'Sign in to see the report.' : edit ? (!areas.length ? 'Add an area first, then add its rooms. Or use More ▸ Import backup.' : 'Add the first room with "+ Room".') : 'The project owner has not added any rooms yet.' }),
        filtered ? h('button', { class: 'btn tonal', type: 'button', onclick: clearFilters }, 'Clear filters') : null);
    }
    applyActive(hadFocus && menu.hidden && $('#sheet').hidden);
  }

  // Roving focus: only one cell is in the Tab order (the selected one, or the first cell).
  function applyActive(focus) {
    if (tabTd) { tabTd.classList.remove('active'); tabTd.tabIndex = -1; }
    tabTd = null;
    const a = ui.active;
    let td = a && rowIndex.has(a.id) && colMap.has(a.key) ? cellEl(a.id, a.key) : null;
    const isActive = !!td;
    if (!td) td = tbody.querySelector('tr[data-id] td');
    if (!td) return;
    td.tabIndex = 0; tabTd = td;
    if (isActive) { td.classList.add('active'); if (focus) td.focus({ preventScroll: true }); }
  }
  function setActive(id, key, { focus = true, scroll = true } = {}) {
    if (!rowIndex.has(id) || !colMap.has(key)) return;
    ui.active = { id, key };
    if (!cellEl(id, key)) { gridWrap.scrollTop = rowIndex.get(id) * rowH; renderGrid(); }
    applyActive(focus);
    if (scroll && tabTd && tabTd.classList.contains('active')) scrollCellIntoView(tabTd);
  }
  function scrollCellIntoView(td) {
    const r = td.getBoundingClientRect(), w = gridWrap.getBoundingClientRect();
    const headH = thead.offsetHeight;
    const sticky = td.classList.contains('c-seq') || td.classList.contains('c-name') ? 0 : colWidth('_seq') + (colMap.has('_name') ? colWidth('_name') : 0);
    const bottom = w.top + gridWrap.clientHeight, right = w.left + gridWrap.clientWidth;
    if (r.top < w.top + headH) gridWrap.scrollTop -= w.top + headH - r.top;
    else if (r.bottom > bottom) gridWrap.scrollTop += r.bottom - bottom;
    if (r.left < w.left + sticky) gridWrap.scrollLeft -= w.left + sticky - r.left;
    else if (r.right > right) gridWrap.scrollLeft += r.right - right;
  }

  function renderReportChrome(shown) {
    const { areas, locations, ready, error } = Store.state;
    const edit = Store.canEdit();
    $('#btnNewRoom').hidden = !edit; $('#btnAdd').hidden = !edit;
    $('#btnNewColumn').hidden = !can('editColumns');
    $('#btnAreas').hidden = !can('manageAreas');

    $('#areaFilterLabel').textContent = areaFilterText();
    $('#btnAreaFilter').classList.toggle('on', !!ui.areas);
    $('#fltMaint').setAttribute('aria-pressed', String(ui.onlyMaint));
    $('#fltNoPoint').setAttribute('aria-pressed', String(ui.onlyNoPoint));
    const nf = (ui.areas ? 1 : 0) + (ui.onlyMaint ? 1 : 0) + (ui.onlyNoPoint ? 1 : 0);
    $('#filterCount').hidden = !nf; $('#filterCount').textContent = String(nf);

    const nMaint = locations.filter(hasOpen).length;
    const nPoint = locations.filter(hasPoint).length;
    fill($('#reportSummary'), !ready ? h('span', { text: 'Loading…' }) : [
      h('span', {}, h('b', { text: String(locations.length) }), ' rooms'),
      h('span', {}, h('b', { text: String(areas.length) }), ' areas'),
      h('span', {}, h('b', { text: String(nPoint) }), ' on the map'),
      h('span', { class: nMaint ? 'warn' : null }, h('b', { text: String(nMaint) }), ' with open tickets'),
      shown !== locations.length ? h('span', {}, 'Showing ', h('b', { text: String(shown) })) : null,
    ]);

    const note = $('#modeNote');
    const { user, profile } = Store.state;
    const who = profile ? (profile.name || profile.username) : user ? (user.name || user.email) : '';
    const text = error ? 'Could not load the report. Check your internet connection and the Firebase settings, then reload.'
      : user && profile && !profile.active ? (profile.replacedBy ? 'This account was replaced. Sign out and sign in again with your username.' : `Signed in as ${who}. This account is waiting for an admin to activate it.`)
      : Store.state.locked ? 'Sign in to see the report.'
      : !edit && user ? `Signed in as ${who} (${Store.ROLE_LABEL[Store.role()]}). This account can view the report but not edit it.`
      : !edit ? 'View only. Sign in (top right) to work on the report.'
      : Store.mode === 'local' ? `Demo mode, signed in as ${who} (${Store.ROLE_LABEL[Store.role()]}): everything is saved on this device only.`
      : '';
    note.hidden = !text; note.textContent = text;

    for (const id of [...ui.sel]) if (!locById(id)) ui.sel.delete(id);
    $('#bulkBar').hidden = !(edit && ui.sel.size);
    $('#bulkCount').textContent = `${plural(ui.sel.size, 'row')} selected`;
  }

  function clearFilters() {
    ui.q = ''; ui.onlyMaint = false; ui.onlyNoPoint = false;
    $('#reportSearch').value = '';
    setAreas(null);
  }
  $('#reportSearch').addEventListener('input', debounce(() => { ui.q = $('#reportSearch').value; renderGrid(); }, 150));
  $('#fltMaint').addEventListener('click', () => { ui.onlyMaint = !ui.onlyMaint; renderGrid(); });
  $('#fltNoPoint').addEventListener('click', () => { ui.onlyNoPoint = !ui.onlyNoPoint; renderGrid(); });
  $('#btnFilters').addEventListener('click', () => {
    const open = $('#toolbar').classList.toggle('filters-open');
    $('#btnFilters').setAttribute('aria-expanded', String(open));
  });

  let scrollRaf = 0;
  gridWrap.addEventListener('scroll', () => {
    if (menuAnchor && gridWrap.contains(menuAnchor)) closeMenu();
    gridWrap.classList.toggle('scrolled', gridWrap.scrollTop > 0);
    if (ui.rowIds.length > VIRTUAL_AT && !scrollRaf) scrollRaf = requestAnimationFrame(() => { scrollRaf = 0; renderGrid(); });
  }, { passive: true });

  // Show one room's row in the report (clears filters that would hide it).
  function showInReport(id) {
    if (!locById(id)) return;
    setView('report');
    if (!rowIndex.has(id)) clearFilters();
    ui.flash = id;
    renderGrid();
    setActive(id, '_name');
    const tr = rowCache.get(id); if (tr) tr.tr.scrollIntoView({ block: 'center' });
    setTimeout(() => { if (ui.flash === id) { ui.flash = null; const c = rowCache.get(id); if (c) c.tr.classList.remove('flash'); } }, 2400);
  }

  /* ---------- Mouse, touch and keyboard in the grid ---------- */
  grid.addEventListener('click', (e) => {
    if (e.target.closest('.col-resize')) return;
    const thBtn = e.target.closest('.th-btn');
    if (thBtn) { headerMenu(thBtn, thBtn.closest('th').dataset.k); return; }
    if (e.target.closest('thead')) return;
    const td = e.target.closest('td'); if (!td || !td.parentNode.dataset.id) return;
    if (e.target.matches('input')) return; // checkboxes: see "change" below
    const id = td.parentNode.dataset.id, key = td.dataset.k, loc = locById(id);
    if (!loc) return;
    const was = ui.active && ui.active.id === id && ui.active.key === key;
    setActive(id, key, { scroll: false });
    const rm = e.target.closest('.row-menu');
    if (rm) { rowMenu(rm, loc); return; }
    const col = colMap.get(key); if (!col) return;
    if (col.click) { col.click(loc, td); return; }
    // First tap selects the cell, a second tap (or double-click, Enter, typing) edits it.
    if (was && col.edit && Store.canEdit()) startEdit(td);
  });
  grid.addEventListener('dblclick', (e) => {
    const rz = e.target.closest('.col-resize');
    if (rz) { delete ui.colW[rz.dataset.k]; prefs.set('colW', ui.colW); applyWidths(); return; }
    const th = e.target.closest('th');
    if (th) { if (can('editColumns')) renameInline(th); return; }
    const td = e.target.closest('td'); if (!td || !td.parentNode.dataset.id || e.target.matches('input, button')) return;
    const col = colMap.get(td.dataset.k);
    if (col && col.edit && Store.canEdit() && !editing) startEdit(td);
  });
  grid.addEventListener('change', (e) => {
    if (e.target.id === 'checkAll') {
      if (e.target.checked) ui.rowIds.forEach((id) => ui.sel.add(id)); else ui.rowIds.forEach((id) => ui.sel.delete(id));
      renderGrid(); return;
    }
    if (e.target.classList.contains('row-check')) toggleSel(e.target.closest('tr').dataset.id);
  });
  function toggleSel(id) { if (ui.sel.has(id)) ui.sel.delete(id); else ui.sel.add(id); renderGrid(); }

  grid.addEventListener('keydown', (e) => {
    if (editing || headerEditing) return;
    const td = e.target.closest && e.target.closest('td');
    if (!td || e.target !== td || !td.parentNode.dataset.id) return;
    const id = td.parentNode.dataset.id, key = td.dataset.k;
    const ri = rowIndex.get(id), ci = ui.colKeys.indexOf(key);
    const lastR = ui.rowIds.length - 1, lastC = ui.colKeys.length - 1;
    let nr = ri, nc = ci;
    switch (e.key) {
      case 'ArrowDown': nr++; break;
      case 'ArrowUp': nr--; break;
      case 'ArrowRight': nc++; break;
      case 'ArrowLeft': nc--; break;
      case 'Home': nc = 0; if (e.ctrlKey) nr = 0; break;
      case 'End': nc = lastC; if (e.ctrlKey) nr = lastR; break;
      case 'PageDown': nr += 10; break;
      case 'PageUp': nr -= 10; break;
      case 'Enter': case 'F2': e.preventDefault(); activateCell(td); return;
      case ' ':
        if (key === '_seq' && Store.canEdit()) { e.preventDefault(); toggleSel(id); }
        else { e.preventDefault(); activateCell(td); }
        return;
      default: {
        const col = colMap.get(key);
        if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && col && col.edit && col.edit !== 'area' && Store.canEdit()) { e.preventDefault(); startEdit(td, e.key); }
        return;
      }
    }
    e.preventDefault();
    setActive(ui.rowIds[clamp(nr, 0, lastR)], ui.colKeys[clamp(nc, 0, lastC)]);
  });
  function activateCell(td) {
    const loc = locById(td.parentNode.dataset.id), col = colMap.get(td.dataset.k);
    if (!loc || !col) return;
    if (col.key === '_seq') { const rm = td.querySelector('.row-menu'); if (rm) rowMenu(rm, loc); return; }
    if (col.click) { col.click(loc, td); return; }
    if (col.edit && Store.canEdit()) startEdit(td);
  }

  /* ---------- Editing one cell ---------- */
  function startEdit(td, initial) {
    const id = td.parentNode.dataset.id, key = td.dataset.k;
    const loc = locById(id), col = colMap.get(key);
    if (!loc || !col || !col.edit || !Store.canEdit() || editing) return;
    closeMenu();
    ui.active = { id, key };
    const old = col.get(loc) || '';
    let input;
    if (col.edit === 'area') {
      input = h('select', { class: 'cell-editor', 'aria-label': col.label }, Store.state.areas.map((a) => h('option', { value: a.id, text: a.name, selected: a.id === loc.areaId })));
    } else if (col.edit === 'long') {
      input = h('textarea', { class: 'cell-editor', dir: 'auto', 'aria-label': col.label, maxlength: '2000' });
    } else {
      input = h('input', { class: 'cell-editor', type: 'text', dir: 'auto', 'aria-label': col.label, maxlength: col.key === '_name' ? '160' : '2000' });
    }
    if (col.edit !== 'area') input.value = initial != null ? initial : old;
    td.classList.add('editing');
    td.replaceChildren(input);
    input.focus();
    if (col.edit !== 'area') { if (initial == null) input.select(); else { const n = input.value.length; input.setSelectionRange(n, n); } }

    let finished = false;
    const finish = (save, move, refocus) => {
      if (finished) return; finished = true;
      let target = null;
      if (move) {
        const ri = rowIndex.get(id), ci = ui.colKeys.indexOf(key);
        if (move === 'down' && ri < ui.rowIds.length - 1) target = [ui.rowIds[ri + 1], key];
        if (move === 'up' && ri > 0) target = [ui.rowIds[ri - 1], key];
        if (move === 'right' && ci < ui.colKeys.length - 1) target = [id, ui.colKeys[ci + 1]];
        if (move === 'left' && ci > 0) target = [id, ui.colKeys[ci - 1]];
      }
      editing = null;
      rowCache.delete(id); // this cell's DOM was replaced by the editor: rebuild the row
      if (save) {
        if (col.edit === 'area') {
          if (input.value && input.value !== loc.areaId) Store.updateLocation(id, { areaId: input.value }).catch((er) => toast(writeError(er)));
        } else {
          const v = input.value.trim();
          if (v !== old) {
            if (col.required && !v) toast('The room name cannot be empty.');
            else Store.updateLocation(id, col.set(loc, v)).catch((er) => toast(writeError(er)));
          }
        }
      }
      if (target) ui.active = { id: target[0], key: target[1] };
      if (!gridFocused && refocus) gridFocused = true;
      renderGrid();
      if (refocus && ui.active) setActive(ui.active.id, ui.active.key);
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' && !(col.edit === 'long' && e.shiftKey)) { e.preventDefault(); finish(true, e.shiftKey ? 'up' : 'down', true); }
      else if (e.key === 'Tab') { e.preventDefault(); finish(true, e.shiftKey ? 'left' : 'right', true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false, null, true); }
    });
    if (col.edit === 'area') input.addEventListener('change', () => finish(true, null, true));
    input.addEventListener('blur', () => finish(true, null, false));
    editing = { id, key, input, finish };
  }
  // Clicking anywhere else (or switching views) always saves an open cell, even if blur never fired.
  function commitEdit() { if (editing && editing.finish) editing.finish(true, null, false); }
  document.addEventListener('pointerdown', (e) => { if (editing && editing.input && e.target !== editing.input) commitEdit(); }, true);

  /* ---------- Column headers: menu, inline rename, resize ---------- */
  function headerMenu(anchor, key) {
    const col = colMap.get(key); if (!col) return;
    const edit = can('editColumns');
    const setSort = (dir) => { ui.sort = dir ? { key, dir } : null; prefs.set('sort', ui.sort); renderGrid(); };
    const cols = Store.state.columns, idx = cols.findIndex((c) => c.id === key);
    const move = (d) => { const list = cols.map((c) => ({ ...c })); const [c] = list.splice(idx, 1); list.splice(idx + d, 0, c); Store.setColumnSettings({ columns: list }).catch((e) => toast(writeError(e))); };
    const hiddenNow = Store.state.hiddenCols || [];
    openMenu(anchor, [
      { title: col.label },
      { label: 'Sort A → Z  /  1 → 9', onclick: () => setSort('asc') },
      { label: 'Sort Z → A  /  9 → 1', onclick: () => setSort('desc') },
      ui.sort ? { label: 'Back to report order (#)', onclick: () => setSort(null) } : null,
      edit ? '-' : null,
      edit ? { label: col.custom ? 'Edit column (name, type)…' : 'Rename column…', onclick: () => columnForm({ key, label: col.label, custom: !!col.custom }) } : null,
      edit && Store.HIDEABLE.includes(key) ? { label: 'Hide column', onclick: () => setHidden(key, true) } : null,
      edit ? { label: 'Insert column after', onclick: () => columnForm(null, { after: col.custom ? key : key === '_notes' ? null : '__start' }) } : null,
      edit && col.custom ? { label: 'Move left', disabled: idx <= 0, onclick: () => move(-1) } : null,
      edit && col.custom ? { label: 'Move right', disabled: idx >= cols.length - 1, onclick: () => move(1) } : null,
      edit && col.custom ? { label: 'Delete column', danger: true, onclick: () => deleteColumn(cols[idx]) } : null,
      edit ? '-' : null,
      edit && hiddenNow.length ? { label: `Show hidden columns (${hiddenNow.length})`, onclick: () => Store.setColumnSettings({ hidden: [] }).then(() => toast('All columns shown')) } : null,
      edit ? { label: 'Manage columns…', onclick: columnManager } : null,
    ]);
  }
  function setHidden(key, hide) {
    const s = new Set(Store.state.hiddenCols || []);
    if (hide) s.add(key); else s.delete(key);
    if (hide && ui.sort && ui.sort.key === key) { ui.sort = null; prefs.set('sort', null); }
    Store.setColumnSettings({ hidden: [...s] })
      .then(() => toast(hide ? `"${colLabel(key)}" hidden. Show it again from any column's menu.` : 'Column shown'))
      .catch((e) => toast(writeError(e)));
  }
  function renameInline(th) {
    const key = th.dataset.k, col = colMap.get(key), b = th.querySelector('.th-btn');
    if (!col || !b) return;
    closeMenu();
    const input = h('input', { class: 'th-input', type: 'text', maxlength: '80', dir: 'auto', 'aria-label': `Rename column ${col.label}` });
    input.value = col.label;
    b.replaceWith(input); input.focus(); input.select();
    headerEditing = true;
    let done = false;
    const finish = (save) => {
      if (done) return; done = true; headerEditing = false;
      const v = input.value.trim();
      lastColSig = ''; // rebuild the header
      if (save && v && v !== col.label) renameColumn(key, v); else renderGrid();
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('click', (e) => e.stopPropagation());
  }
  async function renameColumn(key, v) {
    try {
      if (Store.state.columns.some((c) => c.id === key)) {
        if (Store.state.columns.some((c) => c.id !== key && c.label.toLowerCase() === v.toLowerCase())) { toast('A column with this name already exists.'); renderGrid(); return; }
        await Store.setColumnSettings({ columns: Store.state.columns.map((c) => (c.id === key ? { ...c, label: v } : { ...c })) });
      } else {
        const labels = { ...Store.state.labels };
        if (v === DEF_LABEL[key]) delete labels[key]; else labels[key] = v;
        await Store.setColumnSettings({ labels });
      }
      toast('Column renamed');
    } catch (e) { toast(writeError(e)); }
  }
  grid.addEventListener('pointerdown', (e) => {
    const handle = e.target.closest('.col-resize'); if (!handle) return;
    e.preventDefault(); e.stopPropagation();
    const key = handle.dataset.k, x0 = e.clientX, w0 = colWidth(key);
    handle.classList.add('dragging');
    try { handle.setPointerCapture(e.pointerId); } catch (er) {}
    const move = (ev) => { ui.colW[key] = Math.round(clamp(w0 + ev.clientX - x0, 56, 800)); applyWidths(); };
    const up = () => {
      handle.classList.remove('dragging');
      handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); handle.removeEventListener('pointercancel', up);
      prefs.set('colW', ui.colW);
    };
    handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', up); handle.addEventListener('pointercancel', up);
  });

  /* ---------- Column forms ---------- */
  // column: null (new) or { key, label, custom }
  function columnForm(column, { after } = {}) {
    const isNew = !column;
    const stored = column && column.custom ? Store.state.columns.find((c) => c.id === column.key) : null;
    const label = h('input', { type: 'text', id: 'colLabel', value: column ? column.label : '', maxlength: '80', placeholder: 'e.g. Router model, Last visit, Status', dir: 'auto' });
    const type = isNew || stored ? h('select', { id: 'colType' },
      h('option', { value: 'text', text: 'Text' }), h('option', { value: 'yesno', text: '✔ / ❌ dropdown' })) : null;
    if (type) type.value = stored ? colType(stored) : 'text';
    const err = errorBox();
    const save = async () => {
      const n = label.value.trim();
      if (!n) return showError(err, 'Give the column a name.');
      if (!isNew) {
        if (stored && type.value !== colType(stored) || stored && !stored.type) {
          if (Store.state.columns.some((c) => c.id !== stored.id && c.label.toLowerCase() === n.toLowerCase())) return showError(err, 'A column with this name already exists.');
          try { await Store.setColumnSettings({ columns: Store.state.columns.map((c) => (c.id === stored.id ? { ...c, label: n, type: type.value } : { ...c })) }); closeSheet(); toast('Column saved'); }
          catch (e) { showError(err, writeError(e)); }
          return;
        }
        closeSheet(); if (n !== column.label) renameColumn(column.key, n); return;
      }
      const cols = Store.state.columns.map((c) => ({ ...c }));
      if (cols.some((c) => c.label.toLowerCase() === n.toLowerCase())) return showError(err, 'A column with this name already exists.');
      const c = { id: Store.newColumnId(), label: n, type: type.value };
      if (after === '__start') cols.unshift(c);
      else { const i = after ? cols.findIndex((x) => x.id === after) : -1; if (i >= 0) cols.splice(i + 1, 0, c); else cols.push(c); }
      try { await Store.setColumnSettings({ columns: cols }); closeSheet(); toast(`Column "${n}" added`); }
      catch (e) { showError(err, writeError(e)); }
    };
    openSheet({
      title: isNew ? 'New column' : stored ? 'Edit column' : 'Rename column',
      body: [field('Column name', label),
        type ? field('Type', type) : null,
        type ? h('p', { class: 'hint', text: '✔ / ❌ dropdown: each cell shows a green ✔ or red ❌ and you pick the value from a short list.' }) : null,
        isNew ? h('p', { text: 'The column is added to every room. Select a cell in it and type to fill it in.' })
          : (column.custom ? null : h('p', { text: `This is a built-in column. Only its header changes; the data stays the same. The original name is "${DEF_LABEL[column.key]}".` })),
        err],
      actions: [btn('Cancel', 'ghost', closeSheet), btn(isNew ? 'Add column' : 'Save', 'primary', null, 'submit')],
      onSubmit: save,
    });
  }
  async function deleteColumn(column) {
    const filled = Store.state.locations.filter((l) => (l.values || {})[column.id]).length;
    const ok = await confirmSheet({
      title: `Delete column "${column.label}"?`,
      message: filled ? `${plural(filled, 'room')} ${filled === 1 ? 'has' : 'have'} a value in this column. The column and its values disappear from the report.` : 'This column is empty. It will be removed from the report.',
      confirmLabel: 'Delete column',
    });
    if (!ok) return;
    if (ui.sort && ui.sort.key === column.id) { ui.sort = null; prefs.set('sort', null); }
    try { await Store.setColumnSettings({ columns: Store.state.columns.filter((c) => c.id !== column.id) }); toast('Column deleted'); } catch (e) { toast(writeError(e)); }
  }
  function columnManager() {
    const st = Store.state, hidden = new Set(st.hiddenCols || []);
    const items = ['_seq', '_name', '_area', '_maint', '_map', '_address'].map((k) => ({ builtin: true, key: k, label: colLabel(k), visible: !hidden.has(k) }));
    st.columns.forEach((c) => items.push({ key: c.id, label: c.label, type: c.type }));
    items.push({ builtin: true, key: '_notes', label: colLabel('_notes'), visible: !hidden.has('_notes') });
    const list = h('div', { class: 'cm-list', role: 'list', 'aria-label': 'Columns' });
    const err = errorBox();
    const draw = () => {
      const customs = items.filter((x) => !x.builtin && !x.removed);
      fill(list, items.filter((it) => !it.removed).map((it) => {
        const ci = customs.indexOf(it);
        const swap = (d) => { const a = items.indexOf(it), b = items.indexOf(customs[ci + d]); [items[a], items[b]] = [items[b], items[a]]; draw(); };
        const canHide = Store.HIDEABLE.includes(it.key);
        return h('div', { class: 'cm-row' + (it.builtin ? ' builtin' : ''), role: 'listitem' },
          h('span', { class: 'vis' }, it.builtin ? h('input', {
            type: 'checkbox', checked: it.visible, disabled: !canHide, title: canHide ? 'Show this column' : 'Always shown',
            'aria-label': `Show ${it.label || 'column'}`, onchange: (e) => { it.visible = e.target.checked; },
          }) : null),
          h('input', { type: 'text', value: it.label, maxlength: '80', dir: 'auto', placeholder: 'Column name', 'aria-label': it.builtin ? `Header for ${DEF_LABEL[it.key]}` : 'Column name', oninput: (e) => { it.label = e.target.value; } }),
          it.builtin ? h('span', { class: 'tag', text: 'built-in' }) : [
            h('button', { class: 'mini-btn', type: 'button', html: ICON.up, disabled: ci <= 0, 'aria-label': `Move ${it.label} up`, title: 'Move up', onclick: () => swap(-1) }),
            h('button', { class: 'mini-btn', type: 'button', html: ICON.down, disabled: ci >= customs.length - 1, 'aria-label': `Move ${it.label} down`, title: 'Move down', onclick: () => swap(1) }),
            h('button', { class: 'mini-btn', type: 'button', html: ICON.trash, 'aria-label': `Delete ${it.label}`, title: 'Delete column', style: 'color:var(--danger)', onclick: () => { it.removed = true; draw(); } }),
          ]);
      }));
    };
    draw();
    const save = async () => {
      const live = items.filter((it) => !it.removed);
      if (live.some((it) => !it.label.trim())) return showError(err, 'Every column needs a name.');
      const customs = live.filter((it) => !it.builtin);
      const names = customs.map((c) => c.label.trim().toLowerCase());
      if (new Set(names).size !== names.length) return showError(err, 'Two of your columns have the same name.');
      const settings = { columns: customs.map((c) => ({ id: c.key, label: c.label.trim(), ...(c.type ? { type: c.type } : {}) })), labels: {}, hidden: live.filter((it) => it.builtin && !it.visible && Store.HIDEABLE.includes(it.key)).map((it) => it.key) };
      live.filter((it) => it.builtin).forEach((it) => { const v = it.label.trim(); if (v !== DEF_LABEL[it.key]) settings.labels[it.key] = v; });
      const filled = items.filter((it) => it.removed && !it.isNew && st.locations.some((l) => (l.values || {})[it.key]));
      if (filled.length) {
        const ok = await confirmSheet({ title: 'Delete columns that have data?', message: `${filled.map((f) => `"${f.label}"`).join(', ')} still ${filled.length === 1 ? 'has' : 'have'} values. Saving removes ${filled.length === 1 ? 'it' : 'them'} from the report.`, confirmLabel: 'Delete and save' });
        if (!ok) return;
      }
      if (ui.sort && !live.some((it) => it.key === ui.sort.key && (it.builtin ? it.visible : true))) { ui.sort = null; prefs.set('sort', null); }
      try { await Store.setColumnSettings(settings); closeSheet(); toast('Columns saved'); } catch (e) { showError(err, writeError(e)); }
    };
    openSheet({
      title: 'Columns',
      body: [
        h('p', { text: 'Rename any header, untick built-in columns to hide them, and add, reorder or delete your own columns. # and Room name are always shown.' }),
        list,
        h('div', { style: 'margin-bottom:var(--sp-4)' }, btn('+ Add column', 'small tonal', () => {
          items.splice(items.length - 1, 0, { key: Store.newColumnId(), label: '', isNew: true }); draw();
          const ins = list.querySelectorAll('input[type=text]'); ins[ins.length - 2].focus();
        })),
        err,
      ],
      actions: [btn('Cancel', 'ghost', closeSheet), btn('Save', 'primary', null, 'submit')],
      onSubmit: save,
    });
  }

  /* ---------- Rows: menus, insert, duplicate, delete ---------- */
  function rowMenu(anchor, loc) {
    const edit = Store.canEdit();
    openMenu(anchor, [
      { title: loc.name },
      hasPoint(loc) ? { label: 'Show on map', onclick: () => showOnMap(loc.id) } : null,
      edit ? { label: 'Edit room…', onclick: () => locationForm(loc) } : null,
      edit && !hasPoint(loc) ? { label: 'Set map point…', onclick: () => pickPointFor(loc) } : null,
      edit ? '-' : null,
      edit ? { label: 'Insert row below', onclick: () => insertRowBelow(loc, false) } : null,
      edit ? { label: 'Duplicate row', onclick: () => insertRowBelow(loc, true) } : null,
      '-',
      can('createTicket') ? { label: 'New ticket…', onclick: () => ext.newTicket(loc) } : null,
      ext.openTickets(loc.id).length || loc.maint ? { label: `Open tickets (${ext.openTickets(loc.id).length + (loc.maint ? 1 : 0)})…`, onclick: () => ext.roomTicketsMenu(loc, anchor) } : null,
      edit ? '-' : null,
      edit ? { label: 'Delete row', danger: true, onclick: () => deleteRoom(loc) } : null,
      !edit && !hasPoint(loc) ? { label: 'No map point yet', disabled: true, onclick: () => {} } : null,
    ]);
  }
  async function insertRowBelow(loc, copy) {
    const locs = Store.state.locations;
    const base = loc.seq != null ? loc.seq : Math.max(0, ...locs.map((l) => Number(l.seq) || 0));
    const seq = Math.floor(base) + 1;
    // Make room: every row numbered seq or higher moves down by one.
    const shift = locs.filter((l) => l.seq != null && l.seq >= seq).map((l) => [l.id, { seq: l.seq + 1 }]);
    try {
      await Store.bulkUpdate(shift);
      const d = copy
        ? { name: `${loc.name} (copy)`, areaId: loc.areaId, address: loc.address, lat: loc.lat, lng: loc.lng, notes: loc.notes, values: { ...(loc.values || {}) }, seq }
        : { name: 'New room', areaId: loc.areaId, seq, lat: null, lng: null };
      const id = await Store.addLocation(d);
      await new Promise((r) => setTimeout(r, 30));
      renderGrid();
      if (!rowIndex.has(id)) clearFilters();
      gridFocused = true;
      setActive(id, '_name');
      if (!copy) { const td = cellEl(id, '_name'); if (td) startEdit(td); }
      toast(copy ? 'Row duplicated' : 'Row inserted. Type the room name, then press Enter.');
    } catch (e) { toast(writeError(e)); }
  }
  function maintCellClick(loc, cell) { ext.roomTicketsMenu(loc, cell); }
  // Area cell: a dropdown of every area (with its colour) to move the room to another area.
  function areaCellMenu(loc, cell) {
    if (!Store.canEdit()) return;
    const put = (id) => {
      if (!id || id === loc.areaId) return;
      const a = areaById(id);
      Store.updateLocation(loc.id, { areaId: id }).then(() => toast(`Moved to ${a ? a.name : 'the new area'}`)).catch((e) => toast(writeError(e)));
    };
    openMenu(cell, [
      { title: colLabel('_area') },
      ...Store.state.areas.map((a) => ({
        label: h('span', { class: 'area-tag' }, h('i', { style: `background:${safeColor(a.color)}` }), h('span', { text: a.name, dir: 'auto' })),
        checked: a.id === loc.areaId, onclick: () => put(a.id),
      })),
      can('manageAreas') ? '-' : null,
      can('manageAreas') ? { label: '+ New area…', onclick: () => areaForm(null, { onSaved: (id) => put(id) }) } : null,
    ]);
  }
  function mapCellClick(loc, cell) {
    const edit = Store.canEdit(), p = hasPoint(loc);
    if (!p && !edit) return;
    openMenu(cell, [
      p ? { label: 'Show on map', onclick: () => showOnMap(loc.id) } : null,
      p ? { label: 'Open in Google Maps', onclick: () => window.open(`https://www.google.com/maps/search/?api=1&query=${loc.lat},${loc.lng}`, '_blank', 'noopener') } : null,
      p ? { label: 'Copy coordinates', onclick: () => copy(`${fmt(loc.lat)}, ${fmt(loc.lng)}`, 'Coordinates copied') } : null,
      edit ? { label: p ? 'Move map point…' : 'Set map point…', onclick: () => pickPointFor(loc) } : null,
      edit && p ? { label: 'Remove map point', danger: true, onclick: () => Store.updateLocation(loc.id, { lat: null, lng: null }).then(() => toast('Map point removed')).catch((e) => toast(writeError(e))) } : null,
    ]);
  }
  // Set map point: paste a Google Maps link (checked on a small map) or pick the spot on the big map.
  function pickPointFor(loc) {
    const had = hasPoint(loc);
    const input = h('input', { type: 'text', id: 'mapLink', dir: 'ltr', autocomplete: 'off', spellcheck: 'false', placeholder: 'https://www.google.com/maps/… or 30.0444, 31.2357' });
    const status = h('div', { class: 'link-status', 'aria-live': 'polite' });
    const box = h('div', { class: 'mini-map', 'aria-label': 'Preview of the map point' });
    let point = had ? { lat: loc.lat, lng: loc.lng } : null, mini = null, marker = null;
    const show = () => {
      if (!mini || !point) return;
      if (marker) marker.setLatLng([point.lat, point.lng]);
      else marker = L.marker([point.lat, point.lng], { icon: pinIcon((areaById(loc.areaId) || {}).color || '#1a73e8', true, false) }).addTo(mini);
      mini.setView([point.lat, point.lng], 17);
    };
    const read = () => {
      const r = parseMapLink(input.value);
      status.className = 'link-status';
      if (!input.value.trim()) { status.textContent = ''; point = had ? { lat: loc.lat, lng: loc.lng } : null; show(); return; }
      if (r && Number.isFinite(r.lat)) {
        point = r; status.classList.add('ok');
        status.textContent = `Found ${fmt(r.lat)}, ${fmt(r.lng)}. Check the pin, then tap Save.`;
        show();
      } else { point = null; status.classList.add('bad'); status.textContent = mapLinkError(r); }
    };
    input.addEventListener('input', read);
    input.addEventListener('paste', () => setTimeout(read, 0));
    const err = errorBox();
    openSheet({
      title: `${had ? 'Move' : 'Set'} map point · ${loc.name}`,
      body: [
        h('div', { class: 'field' }, h('label', { for: 'mapLink', text: 'Paste a Google Maps link' }), input,
          h('span', { class: 'hint', text: 'In Google Maps, open the place, tap Share ▸ Copy link (or copy the address bar) and paste it here.' })),
        status, box,
        h('div', { class: 'coord-row' }, btn('Pick on the map instead', 'small tonal', async () => {
          closeSheet();
          const ll = await startPick({ title: `Set the map point for "${loc.name}"`, initial: point ? [point.lat, point.lng] : null });
          if (!ll) return;
          try { await Store.updateLocation(loc.id, { lat: ll.lat, lng: ll.lng }); toast('Map point saved'); } catch (e) { toast(writeError(e)); }
        })),
        err,
      ],
      actions: [btn('Cancel', 'ghost', closeSheet), btn('Save', 'primary', null, 'submit')],
      onSubmit: async () => {
        if (input.value.trim() && !(point && Number.isFinite(point.lat))) return showError(err, mapLinkError(parseMapLink(input.value)));
        if (!point) return showError(err, 'Paste a Google Maps link first, or pick the spot on the map.');
        if (had && point.lat === loc.lat && point.lng === loc.lng) { closeSheet(); return; }
        try { await Store.updateLocation(loc.id, { lat: point.lat, lng: point.lng }); closeSheet(); toast('Map point saved'); } catch (e) { showError(err, writeError(e)); }
      },
    });
    setTimeout(() => {
      if (!box.isConnected || !window.L) return;
      mini = L.map(box, { zoomControl: true, attributionControl: false }).setView(point ? [point.lat, point.lng] : [30.0444, 31.2357], point ? 17 : 10);
      BASES.default.layer().addTo(mini);
      show();
      input.focus();
    }, 60);
  }
  async function deleteRoom(loc) {
    const ok = await confirmSheet({ title: `Delete "${loc.name}"?`, message: 'This removes the room and its row for everyone. This cannot be undone.', confirmLabel: 'Delete row' });
    if (!ok) return;
    try { if (ui.selected === loc.id) closePlace(false); await Store.deleteLocation(loc.id); toast('Row deleted'); } catch (e) { toast(writeError(e)); }
  }
  async function deleteSelected() {
    const ids = [...ui.sel].filter(locById);
    if (!ids.length) return;
    const ok = await confirmSheet({
      title: `Delete ${plural(ids.length, 'row')}?`,
      message: 'These rooms are removed for everyone, (their tickets stay in the Tickets tab). This cannot be undone.',
      confirmLabel: `Delete ${plural(ids.length, 'row')}`,
    });
    if (!ok) return;
    try {
      if (ui.selected && ids.includes(ui.selected)) closePlace(false);
      await Store.bulkDelete(ids);
      ui.sel.clear(); renderGrid();
      toast(`${plural(ids.length, 'row')} deleted`);
    } catch (e) { toast(writeError(e)); }
  }
  $('#bulkDelete').addEventListener('click', deleteSelected);
  $('#bulkClear').addEventListener('click', () => { ui.sel.clear(); renderGrid(); });

  /* ---------- Toolbar ---------- */
  $('#btnNewRoom').addEventListener('click', () => newRoom());
  $('#btnNewColumn').addEventListener('click', (e) => openMenu(e.currentTarget, [
    { label: 'New column…', onclick: () => columnForm(null) },
    { label: 'Rename, show or hide columns…', onclick: columnManager },
  ]));
  $('#btnAreas').addEventListener('click', () => areasManager());
  $('#btnMore').addEventListener('click', (e) => {
    const edit = Store.canEdit(), phone = isPhone(), cols = can('editColumns'), areasOk = can('manageAreas'), exp = can('export');
    openMenu(e.currentTarget, [
      cols && phone ? { label: 'New column…', onclick: () => columnForm(null) } : null,
      cols && phone ? { label: 'Manage columns…', onclick: columnManager } : null,
      areasOk && phone ? { label: 'Areas…', onclick: areasManager } : null,
      (cols || areasOk) && phone ? '-' : null,
      exp ? { label: `Export to Excel (${plural(ui.rowIds.length, 'row')})`, onclick: exportCsv } : null,
      { label: 'Print report', onclick: () => { setView('report'); setTimeout(() => window.print(), 100); } },
      edit ? '-' : null,
      edit ? { label: 'Import backup…', onclick: () => $('#importFile').click() } : null,
      '-',
      { label: 'Share app link', onclick: () => shareUrl(appUrl(), 'DMZ Projects') },
      { label: `Check for updates (version ${RUNNING})`, onclick: () => checkForUpdate(true) },
    ]);
  });

  function newRoom(areaId) {
    if (!Store.state.areas.length) { if (can('manageAreas')) areaForm(null, { onSaved: (id) => newRoom(id) }); else toast('Ask an admin to add an area first.'); return; }
    const areas = Store.state.areas, last = prefs.get('lastArea', '');
    const only = ui.areas && ui.areas.size === 1 ? [...ui.areas][0] : '';
    const def = areaId || only || (areas.some((a) => a.id === last) ? last : areas.length === 1 ? areas[0].id : '');
    const maxSeq = Math.max(0, ...Store.state.locations.map((l) => Number(l.seq) || 0));
    locationForm({ areaId: def, seq: maxSeq + 1, lat: null, lng: null });
  }

  function areasManager() {
    const { areas, locations } = Store.state;
    openSheet({
      title: 'Areas',
      body: [
        areas.length ? h('div', { class: 'areas-list' }, areas.map((a) => h('div', { class: 'areas-row' },
          h('i', { style: `background:${safeColor(a.color)}` }),
          h('span', { class: 'n', text: a.name, dir: 'auto' }),
          h('span', { class: 'c', text: plural(locations.filter((l) => l.areaId === a.id).length, 'room') }),
          h('button', { class: 'mini-btn', type: 'button', html: ICON.edit, 'aria-label': `Edit ${a.name}`, title: 'Rename, recolor or delete', onclick: () => areaForm(a, { onSaved: areasManager, onCancel: areasManager }) }))))
          : h('p', { text: 'No areas yet. Add the first one.' }),
      ],
      actions: [btn('+ New area', 'tonal', () => areaForm(null, { onSaved: areasManager, onCancel: areasManager })), h('span', { class: 'spacer' }), btn('Done', 'primary', closeSheet)],
    });
  }

  /* ---------- Export ---------- */
  function download(name, blob) {
    const a = h('a', { href: URL.createObjectURL(blob), download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  function exportCsv() {
    const cols = gridColumns();
    const rows = ui.rowIds.map(locById).filter(Boolean);
    // Cells that start like a formula are prefixed so Excel shows them as text.
    const safe = (v) => { const s = String(v == null ? '' : v); return /^[=+@\t\r]/.test(s) || /^-[^\d.]/.test(s) ? "'" + s : s; };
    const esc = (v) => { const s = safe(v); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const head = [], getters = [];
    for (const c of cols) {
      if (c.key === '_maint') {
        head.push(c.label, 'Top priority', 'Open tickets', 'Ticket titles');
        const ot = (l) => ext.openTickets(l.id);
        getters.push((l) => (hasOpen(l) ? ot(l).length + ' open' : 'OK'), (l) => { const r = topPriority(l); return r < 9 ? (Object.values(PRI).find((p) => p.rank === r) || {}).label || '' : ''; }, (l) => ot(l).map((t) => t.number).join(' '), (l) => ot(l).map((t) => t.title).join(' | ') || (l.maint ? l.maint.issue : ''));
      } else if (c.key === '_map') {
        head.push('Latitude', 'Longitude', 'Google Maps');
        getters.push((l) => (hasPoint(l) ? fmt(l.lat) : ''), (l) => (hasPoint(l) ? fmt(l.lng) : ''), (l) => (hasPoint(l) ? `https://www.google.com/maps/search/?api=1&query=${l.lat},${l.lng}` : ''));
      } else { head.push(c.label); getters.push(c.get); }
    }
    const lines = [head.map(esc).join(',')].concat(rows.map((l) => getters.map((g) => esc(g(l))).join(',')));
    download(`DMZ report ${today()}.csv`, new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    toast(`Exported ${plural(rows.length, 'row')}. Open the file with Excel.`);
  }
  $('#importFile').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!Array.isArray(data.areas) || !Array.isArray(data.locations)) throw new Error('bad');
      const ok = await confirmSheet({ title: 'Import backup?', message: `Adds ${plural(data.areas.length, 'area')} and ${plural(data.locations.length, 'room')}. Rooms with the same ID are replaced; nothing else is removed.`, confirmLabel: 'Import', danger: false });
      if (!ok) return;
      await Store.importData(data); toast('Import complete');
    } catch (er) { toast(er.message === 'bad' ? 'That file is not a DMZ Projects backup.' : writeError(er)); }
  });

  /* ================================================================== */
  /*  MAINTENANCE: see js/tickets.js                                     */
  /* ================================================================== */
  function roomHead(loc, sub) {
    const a = areaById(loc.areaId);
    return h('div', { class: 'room-head' }, h('b', { text: loc.name, dir: 'auto' }), h('span', { text: sub || (a ? a.name : ''), dir: 'auto' }));
  }

  /* ================================================================== */
  /*  MAP (Leaflet is set up the first time the Map tab opens)           */
  /* ================================================================== */
  const BASES = {
    default: {
      label: 'Default',
      thumb: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/5/13/18',
      layer: () => L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', {
        maxZoom: 20, maxNativeZoom: 19,
        attribution: 'Map &copy; Esri, HERE, Garmin, &copy; OpenStreetMap contributors',
      }),
    },
    satellite: {
      label: 'Satellite',
      thumb: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/5/13/18',
      layer: () => L.layerGroup([
        L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
          maxZoom: 20, maxNativeZoom: 19, attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics',
        }),
        L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { maxZoom: 20, maxNativeZoom: 19 }),
      ]),
    },
    terrain: {
      label: 'Terrain',
      thumb: 'https://a.tile.opentopomap.org/5/18/13.png',
      layer: () => L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
        maxZoom: 20, maxNativeZoom: 17, subdomains: 'abc',
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, SRTM | &copy; <a href="https://opentopomap.org">OpenTopoMap</a>',
      }),
    },
  };
  let map = null, baseLayer = null, markerLayer = null, markerSig = '';
  let baseName = BASES[prefs.get('base')] ? prefs.get('base') : 'default';
  const markers = new Map();
  const mapEl = $('#map');

  function initMap() {
    if (map) return;
    map = L.map('map', { zoomControl: false, attributionControl: true, maxZoom: 20 }).setView([30.06, 31.25], 11);
    baseLayer = BASES[baseName].layer().addTo(map);
    mapEl.classList.add('base-' + baseName);
    renderLayers();
    const updateLabels = () => mapEl.classList.toggle('show-labels', map.getZoom() >= 16);
    map.on('zoomend', updateLabels); updateLabels();
    markerLayer = L.layerGroup().addTo(map);
    map.on('click', () => {
      hideResults(); setLayersOpen(false);
      if (mapView.classList.contains('picking')) return;
      if (ui.selected) closePlace();
      else if (!isDesktop() && panelIsOpen()) setPanelOpen(false);
    });
  }
  function setBase(name) {
    if (name === baseName || !map) return;
    map.removeLayer(baseLayer); mapEl.classList.remove('base-' + baseName);
    baseName = name; baseLayer = BASES[name].layer().addTo(map); if (baseLayer.bringToBack) baseLayer.bringToBack();
    mapEl.classList.add('base-' + name);
    prefs.set('base', name); renderLayers();
  }
  function renderLayers() {
    fill($('#layersGrid'), Object.entries(BASES).map(([k, b]) => h('button', {
      class: 'layer-opt' + (k === baseName ? ' active' : ''), type: 'button', 'aria-pressed': String(k === baseName), onclick: () => { setBase(k); },
    }, h('span', { class: 'thumb', style: `background-image:url("${b.thumb}")` }), b.label)));
  }
  const layersPop = $('#layersPop'), btnLayers = $('#btnLayers');
  function setLayersOpen(o) { layersPop.hidden = !o; btnLayers.setAttribute('aria-expanded', String(o)); }
  btnLayers.addEventListener('click', (e) => { e.stopPropagation(); setLayersOpen(layersPop.hidden); });
  document.addEventListener('click', (e) => { if (!layersPop.hidden && !e.target.closest('.map-tools')) setLayersOpen(false); });

  const pinSvg = (c, maint) => `<svg viewBox="0 0 30 40"><path d="M15 0C6.7 0 0 6.6 0 14.8 0 25.6 15 40 15 40s15-14.4 15-25.2C30 6.6 23.3 0 15 0Z" fill="${safeColor(c)}"/><circle cx="15" cy="14.5" r="5.2" fill="rgba(0,0,0,.28)"/>${maint ? '<circle cx="26" cy="5" r="6" fill="#d93025" stroke="#fff" stroke-width="2"/><path d="M26 2v3.6" stroke="#fff" stroke-width="2" stroke-linecap="round"/><circle cx="26" cy="8" r="1.1" fill="#fff"/>' : ''}</svg>`;
  const pinIcon = (c, sel, maint) => L.divIcon({
    className: 'pin' + (sel ? ' selected' : ''), html: pinSvg(c, maint),
    iconSize: sel ? [36, 50] : [27, 38], iconAnchor: sel ? [18, 50] : [13.5, 38],
  });

  const isShown = (l) => areaById(l.areaId) && hasPoint(l) && areaOk(l) && !ui.hidden.has(l.areaId) && (!ui.mapMaint || hasOpen(l));
  const visibleLocs = () => Store.state.locations.filter(isShown);

  // Pins are rebuilt only when what they show changed (position, name, color, maintenance, filters).
  function syncMarkers() {
    const sig = JSON.stringify([visibleLocs().map((l) => [l.id, l.lat, l.lng, l.name, l.areaId, hasOpen(l)]), Store.state.areas.map((a) => [a.id, a.color])]);
    if (sig === markerSig) return;
    markerSig = sig;
    markerLayer.clearLayers(); markers.clear();
    for (const loc of visibleLocs()) {
      const area = areaById(loc.areaId);
      const sel = loc.id === ui.selected;
      const m = L.marker([loc.lat, loc.lng], { icon: pinIcon(area.color, sel, hasOpen(loc)), title: loc.name, alt: loc.name, riseOnHover: true, zIndexOffset: sel ? 1000 : hasOpen(loc) ? 500 : 0 });
      m.bindTooltip(h('span', { text: loc.name, dir: 'auto', style: `color:${hasOpen(loc) ? '#d93025' : safeColor(area.color)}` }), { permanent: true, direction: 'right', offset: [10, -20], className: 'pin-label' });
      m.on('click', (e) => { L.DomEvent.stop(e); selectLocation(loc.id, { fly: false }); });
      m.addTo(markerLayer);
      markers.set(loc.id, m);
    }
  }
  function setMarkerSel(id, sel) {
    const m = markers.get(id), l = locById(id); if (!m || !l) return;
    const a = areaById(l.areaId);
    m.setIcon(pinIcon(a ? a.color : '#5f6368', sel, hasOpen(l)));
    m.setZIndexOffset(sel ? 1000 : hasOpen(l) ? 500 : 0);
  }
  function refreshMap() {
    if (!map || ui.view !== 'map') return;
    syncMarkers(); renderChips(); renderList();
    if (ui.selected) { if (locById(ui.selected)) renderPlace(); else closePlace(false); }
  }

  /* ---------- Map chips (share the area filter) ---------- */
  function renderChips() {
    const chips = $('#chips');
    const nMaint = Store.state.locations.filter((l) => hasOpen(l) && hasPoint(l) && areaOk(l)).length;
    const xIcon = () => h('span', { html: ICON.close.replace('<svg ', '<svg class="x" '), style: 'display:contents' });
    fill(chips,
      nMaint || ui.mapMaint ? h('button', {
        class: 'chip maint-chip' + (ui.mapMaint ? ' active' : ''), type: 'button', 'aria-pressed': String(ui.mapMaint),
        onclick: () => { ui.mapMaint = !ui.mapMaint; if (ui.selected && !isShown(locById(ui.selected) || {})) closePlace(false); refreshMap(); if (ui.mapMaint) fitAll(); },
      }, h('span', { class: 'dot-c' }), `Open tickets (${nMaint})`, ui.mapMaint ? xIcon() : null) : null,
      h('button', { class: 'chip' + (!ui.areas ? ' active' : ''), type: 'button', 'aria-pressed': String(!ui.areas), onclick: () => { setAreas(null); fitAll(); } }, 'All areas'),
      Store.state.areas.map((a) => {
        const active = !!(ui.areas && ui.areas.has(a.id));
        return h('button', {
          class: 'chip' + (active ? ' active' : ''), type: 'button', 'aria-pressed': String(active),
          onclick: () => {
            if (!active) { ui.hidden.delete(a.id); prefs.set('hidden', [...ui.hidden]); ui.expanded.add(a.id); prefs.set('expanded', [...ui.expanded]); }
            toggleAreaChip(a.id);
            if (ui.selected && !isShown(locById(ui.selected) || {})) closePlace(false);
            fitAll();
          },
        }, h('span', { class: 'dot-c', style: `background:${safeColor(a.color)}` }), h('span', { text: a.name, dir: 'auto' }), active ? xIcon() : null);
      }));
    chips.hidden = !Store.state.areas.length;
  }

  /* ---------- Panel: area list  <->  room card ---------- */
  const panel = $('#panel');
  function syncSheetHeight() {
    if (isDesktop() || ui.view !== 'map') return;
    const place = panel.classList.contains('place-mode');
    const ph = Math.round(panel.getBoundingClientRect().height);
    document.documentElement.style.setProperty('--sheet-h', place ? ph + 'px' : 'calc(150px + var(--sab))');
    // A tall room card leaves no room for the floating buttons: hide them until it closes.
    mapView.classList.toggle('tall-sheet', place && ph > mapView.clientHeight * 0.55);
  }
  new ResizeObserver(syncSheetHeight).observe(panel);

  const setPanelOpen = (open) => {
    if (isDesktop()) {
      panel.classList.toggle('collapsed', !open);
      mapView.classList.toggle('panel-collapsed', !open);
      setTimeout(() => map && map.invalidateSize(), 300);
    } else panel.classList.toggle('open', open);
  };
  const panelIsOpen = () => (isDesktop() ? !panel.classList.contains('collapsed') : panel.classList.contains('open'));
  $('#btnPanel').addEventListener('click', () => {
    if (panel.classList.contains('place-mode')) { closePlace(); setPanelOpen(true); return; }
    setPanelOpen(!panelIsOpen());
  });
  (() => { // drag / tap the grip
    const grip = $('#panelGrip'); let y0 = null;
    grip.addEventListener('pointerdown', (e) => { y0 = e.clientY; });
    grip.addEventListener('pointerup', (e) => {
      if (y0 == null) return;
      const dy = e.clientY - y0; y0 = null;
      if (panel.classList.contains('place-mode')) { closePlace(); return; }
      if (dy < -30) setPanelOpen(true); else if (dy > 30) setPanelOpen(false); else setPanelOpen(!panelIsOpen());
    });
    panel.querySelector('.panel-head').addEventListener('click', (e) => { if (!isDesktop() && !panelIsOpen() && !e.target.closest('button')) setPanelOpen(true); });
  })();

  function renderList() {
    const { areas, locations, ready } = Store.state;
    const list = $('#areaList');
    const edit = Store.canEdit();
    const nPoint = locations.filter(hasPoint).length;
    $('#statsLine').textContent = !ready ? 'Loading…' : `${plural(areas.length, 'area')} · ${plural(nPoint, 'room')} on the map`;
    if (!ready) { fill(list); return; }
    if (!areas.length) {
      fill(list, h('div', { class: 'empty-state' },
        h('h3', { text: 'No areas yet' }),
        h('p', { text: edit ? 'Add an area first, such as "Building A" or "North Zone". Then add its rooms.' : 'The project owner has not added any areas yet.' }),
        edit ? h('button', { class: 'btn primary', type: 'button', onclick: () => areaForm() }, '+ Add first area') : null));
      return;
    }
    const out = [];
    for (const area of areas) {
      if (ui.areas && !ui.areas.has(area.id)) continue;
      const locs = locations.filter((l) => l.areaId === area.id && (!ui.mapMaint || hasOpen(l)));
      if (ui.mapMaint && !locs.length) continue;
      const hidden = ui.hidden.has(area.id);
      const expanded = ui.expanded.has(area.id);
      const nm = locs.filter(hasOpen).length;
      const wrap = h('section', { class: 'area' + (expanded ? ' expanded' : '') });
      wrap.append(h('div', { class: 'area-head' },
        h('button', { class: 'area-toggle', type: 'button', 'aria-expanded': String(expanded), onclick: () => { toggleSet(ui.expanded, area.id, 'expanded'); renderList(); } },
          h('span', { class: 'area-ico', style: `background:${safeColor(area.color)}`, html: ICON.area }),
          h('span', { class: 'area-text' }, h('span', { class: 'area-name', text: area.name, dir: 'auto' }),
            h('span', { class: 'area-count' }, plural(locs.length, 'room'), nm ? h('span', { class: 'loc-maint', text: ` · ${nm} with open tickets` }) : null)),
          h('span', { html: ICON.chev, style: 'display:contents' })),
        h('button', {
          class: 'mini-btn' + (hidden ? ' off' : ''), type: 'button', html: hidden ? ICON.eyeOff : ICON.eye,
          'aria-label': hidden ? `Show ${area.name} on map` : `Hide ${area.name} on map`, title: hidden ? 'Show on map' : 'Hide on map',
          onclick: () => { toggleSet(ui.hidden, area.id, 'hidden'); syncMarkers(); renderList(); },
        }),
        edit ? h('button', { class: 'mini-btn', type: 'button', html: ICON.edit, 'aria-label': `Edit ${area.name}`, title: 'Edit area', onclick: () => areaForm(area) }) : null));
      const ul = h('ul', { class: 'loc-list' });
      if (!locs.length) ul.append(h('li', { class: 'loc-empty', text: 'No rooms in this area yet.' }));
      for (const loc of locs) {
        ul.append(h('li', {}, h('button', { class: 'loc' + (ui.selected === loc.id ? ' selected' : ''), type: 'button', onclick: () => selectLocation(loc.id) },
          h('span', { style: `color:${hasOpen(loc) ? '#d93025' : safeColor(area.color)};display:contents`, html: hasOpen(loc) ? ICON.ticket : ICON.pin }),
          h('span', { class: 'loc-name' }, h('span', { text: loc.name, dir: 'auto' }),
            hasOpen(loc) ? h('span', { class: 'loc-addr loc-maint', text: 'Open: ' + (ext.openTickets(loc.id).map((t) => t.title).join(' · ') || (loc.maint ? loc.maint.issue : '')), dir: 'auto' }) : null,
            loc.address ? h('span', { class: 'loc-addr', text: loc.address, dir: 'auto' }) : null,
            !hasPoint(loc) ? h('span', { class: 'loc-addr no-point', text: 'No map point yet' }) : null))));
      }
      if (edit && !ui.mapMaint) ul.append(h('li', {}, h('button', { class: 'loc add', type: 'button', onclick: () => startAddOnMap(area.id) }, '+ Add room here')));
      wrap.append(ul);
      out.push(wrap);
    }
    fill(list, out.length ? out : h('div', { class: 'empty-state' }, h('h3', { text: 'No areas selected' }), h('p', { text: 'Pick areas with the chips above, or show all.' }), btn('Show all areas', 'tonal', () => setAreas(null))));
  }
  function toggleSet(set, id, key) { if (set.has(id)) set.delete(id); else set.add(id); prefs.set(key, [...set]); }

  /* ---------- Room card ---------- */
  function renderPlace() {
    const view = $('#placeView');
    const loc = locById(ui.selected);
    if (!loc) { closePlace(false); return; }
    const edit = Store.canEdit();
    const area = areaById(loc.areaId) || { name: '—', color: '#5f6368' };
    const point = hasPoint(loc);
    const coords = point ? `${fmt(loc.lat)}, ${fmt(loc.lng)}` : '';
    const nav = `https://www.google.com/maps/dir/?api=1&destination=${loc.lat},${loc.lng}`;
    const gmap = `https://www.google.com/maps/search/?api=1&query=${loc.lat},${loc.lng}`;
    const act = (label, icon, onclick, cls) => h('button', { class: 'act' + (cls ? ' ' + cls : ''), type: 'button', onclick }, ico(icon), label);
    const detail = (icon, label, value, onclick, mono) => h(onclick ? 'button' : 'div', { class: 'detail', type: onclick ? 'button' : null, onclick, title: onclick ? 'Copy' : null },
      ico(icon),
      h('span', { class: 'd-text' }, h('span', { class: 'd-label', text: label }), h('span', { class: 'd-value' + (mono ? ' mono' : ''), text: value, dir: 'auto' })));
    const reportRows = [];
    if (loc.seq != null) reportRows.push([colLabel('_seq'), String(loc.seq)]);
    Store.state.columns.forEach((c) => { const v = (loc.values || {})[c.id]; if (v) reportRows.push([c.label, v]); });

    fill(view,
      h('div', { class: 'place-top' },
        h('div', { class: 'titles' },
          h('h2', { class: 'place-name', text: loc.name, dir: 'auto' }),
          h('div', { class: 'place-sub' }, h('span', { class: 'dot-c', style: `background:${safeColor(area.color)}` }), h('span', { text: area.name + (loc.address ? ' · ' + loc.address : ''), dir: 'auto' }))),
        h('button', { class: 'close-btn', type: 'button', 'aria-label': 'Close', html: ICON.close, onclick: () => closePlace() })),
      ext.placeSection(loc),
      h('div', { class: 'actions-row' },
        point ? h('a', { class: 'act primary', href: nav, target: '_blank', rel: 'noopener' }, ico('directions'), 'Directions') : null,
        act('Report', 'table', () => showInReport(loc.id)),
        can('createTicket') ? act('New ticket', 'ticket', () => ext.newTicket(loc), 'danger') : null,
        point ? act('Share', 'share', () => shareLocation(loc)) : null,
        point ? act('Copy coordinates', 'copy', () => copy(coords, 'Coordinates copied')) : null,
        edit ? act(point ? 'Edit' : 'Add map point', 'edit', () => (point ? locationForm(loc) : pickPointFor(loc)), point ? '' : 'primary') : null),
      h('div', { class: 'place-details' },
        detail('room', colLabel('_name'), loc.name),
        loc.address ? detail('pin', colLabel('_address'), loc.address, () => copy(loc.address, 'Written location copied')) : null,
        point ? detail(loc.address ? 'directions' : 'pin', 'Map coordinates', coords, () => copy(coords, 'Coordinates copied'), true)
          : detail('pin', colLabel('_map'), 'Not set yet.'),
        detail('area', colLabel('_area'), area.name),
        loc.notes ? detail('notes', colLabel('_notes'), loc.notes) : null,
        point ? h('a', { class: 'detail', href: gmap, target: '_blank', rel: 'noopener', style: 'text-decoration:none' },
          ico('gmaps'), h('span', { class: 'd-text' }, h('span', { class: 'd-value', text: 'Open in Google Maps', style: 'color:var(--accent-text)' }))) : null,
        reportRows.length ? h('div', { class: 'report' },
          h('div', { class: 'report-title', text: 'Report details' }),
          h('dl', { class: 'report-list' }, reportRows.map(([k, v]) => [h('dt', { text: k, dir: 'auto' }), h('dd', { text: v, dir: 'auto' })]))) : null));
  }

  function showOnMap(id) {
    setView('map', { hash: false });
    selectLocation(id);
  }
  function selectLocation(id, { fly = true } = {}) {
    const loc = locById(id); if (!loc) return;
    initMap();
    if (ui.hidden.has(loc.areaId)) { ui.hidden.delete(loc.areaId); prefs.set('hidden', [...ui.hidden]); }
    if (ui.mapMaint && !hasOpen(loc)) ui.mapMaint = false;
    if (!ui.expanded.has(loc.areaId)) { ui.expanded.add(loc.areaId); prefs.set('expanded', [...ui.expanded]); }
    const prev = ui.selected;
    ui.selected = id;
    if (!areaOk(loc)) setAreas([...ui.areas, loc.areaId]); // its area was filtered out: add it back
    syncMarkers();
    if (prev && prev !== id) setMarkerSel(prev, false);
    setMarkerSel(id, true);
    renderChips(); renderList(); renderPlace();
    hideResults(); setLayersOpen(false);

    $('#homeView').hidden = true; $('#placeView').hidden = false;
    panel.classList.remove('open', 'collapsed'); panel.classList.add('place-mode');
    mapView.classList.remove('panel-collapsed');
    if (isDesktop()) setTimeout(() => map.invalidateSize(), 50);
    requestAnimationFrame(() => {
      syncSheetHeight();
      if (!hasPoint(loc)) return;
      // Center the pin in the open map space above the room card (phone) or beside the panel (computer).
      const target = L.latLng(loc.lat, loc.lng);
      const zoom = fly ? Math.max(map.getZoom(), 17) : map.getZoom();
      const sheetH = isDesktop() ? 0 : panel.getBoundingClientRect().height;
      const topUI = isDesktop() ? 0 : 110;
      const center = map.unproject(map.project(target, zoom).add([0, (sheetH - topUI) / 2]), zoom);
      const size = map.getSize(), pt = map.latLngToContainerPoint(target);
      const covered = pt.y > size.y - sheetH - 40 || pt.y < topUI + 40 || pt.x < 30 || pt.x > size.x - 60;
      if (fly) map.flyTo(center, zoom, { duration: 0.8 });
      else if (covered) map.panTo(center);
    });
    if (ui.view === 'map') setHash('#loc-' + id);
  }
  function closePlace(rerender = true) {
    const prev = ui.selected;
    ui.selected = null;
    if (prev && map) setMarkerSel(prev, false);
    panel.classList.remove('place-mode');
    $('#placeView').hidden = true; $('#homeView').hidden = false;
    if (rerender && map) renderList();
    requestAnimationFrame(syncSheetHeight);
    if (ui.view === 'map') setHash('#map');
  }

  function fitAll(animate = true) {
    if (!map) return;
    const pts = visibleLocs().map((l) => [l.lat, l.lng]);
    if (!pts.length) { if (ui.view === 'map' && Store.state.ready && Store.state.locations.length) toast('No rooms with a map point to show'); return; }
    const pad = isDesktop() ? { paddingTopLeft: [40, 110], paddingBottomRight: [80, 40] } : { paddingTopLeft: [30, 130], paddingBottomRight: [70, 190] };
    if (pts.length === 1) map.setView(pts[0], 17, { animate });
    else map.fitBounds(pts, { ...pad, maxZoom: 18, animate });
  }
  $('#btnFit').addEventListener('click', () => fitAll());

  /* ---------- My location ---------- */
  let meMarker = null, meCircle = null;
  function getPosition() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error('This device does not share its location.'));
      navigator.geolocation.getCurrentPosition(
        (p) => resolve(p.coords),
        (e) => reject(new Error(e.code === 1 ? 'Location permission is off. Allow location for this site in your browser settings.' : 'Could not get your location. Try again outdoors or with GPS on.')),
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 });
    });
  }
  function showMe(c) {
    const ll = [c.latitude, c.longitude];
    if (!map) return ll;
    if (!meMarker) {
      meMarker = L.marker(ll, { icon: L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }), interactive: false, zIndexOffset: -100 }).addTo(map);
      meCircle = L.circle(ll, { radius: c.accuracy, color: '#1a73e8', weight: 1, fillOpacity: 0.1, interactive: false }).addTo(map);
    } else { meMarker.setLatLng(ll); meCircle.setLatLng(ll).setRadius(c.accuracy); }
    return ll;
  }
  $('#btnLocate').addEventListener('click', async () => {
    const b = $('#btnLocate'); b.classList.add('active');
    try { const c = await getPosition(); map.flyTo(showMe(c), Math.max(map.getZoom(), 17), { duration: 0.8 }); }
    catch (e) { toast(e.message); b.classList.remove('active'); }
  });

  /* ---------- Map search ---------- */
  const sInput = $('#searchInput'), sResults = $('#searchResults');
  function runSearch() {
    const raw = sInput.value.trim(), q = norm(raw);
    $('#searchClear').hidden = !sInput.value;
    if (!q) return hideResults();
    const hits = [];
    for (const l of Store.state.locations) {
      const a = areaById(l.areaId); if (!a) continue;
      const n = norm(l.name);
      if (norm(roomText(l)).includes(q)) hits.push({ l, a, score: n.startsWith(q) ? 0 : n.includes(q) ? 1 : 2 });
    }
    hits.sort((x, y) => x.score - y.score || x.l.name.localeCompare(y.l.name));
    const areaHits = Store.state.areas.filter((a) => norm(a.name).includes(q));
    const out = [];
    areaHits.slice(0, 5).forEach((a) => out.push(h('button', { class: 'result', type: 'button', onclick: () => { sInput.value = ''; runSearch(); setAreas([a.id]); fitAll(); } },
      h('span', { class: 'result-ico', style: `background:${safeColor(a.color)};color:#fff`, html: ICON.area }),
      h('span', { class: 'meta' }, h('div', { class: 'name', text: a.name, dir: 'auto' }), h('div', { class: 'area', text: 'Area · ' + plural(Store.state.locations.filter((l) => l.areaId === a.id).length, 'room') })))));
    hits.slice(0, 50).forEach(({ l, a }) => out.push(h('button', { class: 'result', type: 'button', onclick: () => { sInput.blur(); selectLocation(l.id); } },
      h('span', { class: 'result-ico', style: `color:${hasOpen(l) ? '#d93025' : safeColor(a.color)}`, html: hasOpen(l) ? ICON.ticket : ICON.pin }),
      h('span', { class: 'meta' }, h('div', { class: 'name', text: l.name, dir: 'auto' }),
        h('div', { class: 'area', text: a.name + (l.address ? ' · ' + l.address : '') + (hasPoint(l) ? '' : ' · no map point'), dir: 'auto' })))));
    if (!out.length) out.push(h('div', { class: 'empty-results', text: `No room or area matches "${raw}".` }));
    fill(sResults, out);
    sResults.hidden = false;
  }
  function hideResults() { sResults.hidden = true; }
  sInput.addEventListener('input', debounce(runSearch, 150));
  sInput.addEventListener('focus', () => { setLayersOpen(false); if (sInput.value) runSearch(); });
  sInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { runSearch(); const first = sResults.querySelector('.result'); if (first) first.click(); }
    if (e.key === 'Escape') { sInput.value = ''; runSearch(); sInput.blur(); }
  });
  $('#searchClear').addEventListener('click', () => { sInput.value = ''; runSearch(); sInput.focus(); });

  function startAddOnMap(areaId) {
    if (!Store.state.areas.length) { areaForm(null, { onSaved: (id) => startAddOnMap(id) }); return; }
    if (!isDesktop()) setPanelOpen(false);
    const areas = Store.state.areas, last = prefs.get('lastArea', '');
    const only = ui.areas && ui.areas.size === 1 ? [...ui.areas][0] : '';
    const def = areaId || only || (areas.some((a) => a.id === last) ? last : areas.length === 1 ? areas[0].id : '');
    const maxSeq = Math.max(0, ...Store.state.locations.map((l) => Number(l.seq) || 0));
    startPick({ title: "Choose the room's location" }).then((ll) => { if (ll) locationForm({ areaId: def, seq: maxSeq + 1, lat: ll.lat, lng: ll.lng }); });
  }
  $('#btnAdd').addEventListener('click', () => startAddOnMap());

  /* ---------- Pick on map (works from any view; comes back afterwards) ---------- */
  function startPick({ title, initial }) {
    return new Promise((resolve) => {
      const back = ui.view;
      if (ui.selected) closePlace();
      setView('map', { hash: false });
      if (initial) map.setView(initial, Math.max(map.getZoom(), 18));
      $('#pickTitle').textContent = title;
      $('#pickBanner').hidden = false;
      mapView.classList.add('picking');
      const finish = (ll) => {
        $('#pickBanner').hidden = true; mapView.classList.remove('picking');
        map.off('click', onMapClick);
        $('#pickCancel').onclick = $('#pickConfirm').onclick = $('#pickGps').onclick = null;
        if (back !== 'map') setView(back);
        resolve(ll);
      };
      const onMapClick = (e) => { map.panTo(e.latlng); setTimeout(() => finish(e.latlng), 250); };
      setTimeout(() => map.on('click', onMapClick), 0);
      $('#pickCancel').onclick = () => finish(null);
      $('#pickConfirm').onclick = () => finish(map.getCenter());
      $('#pickGps').onclick = async () => {
        try { const c = await getPosition(); map.setView(showMe(c), 19); toast(`GPS accuracy about ${Math.round(c.accuracy)} m. Adjust, then tap Done.`); }
        catch (e) { toast(e.message); }
      };
    });
  }

  /* ================================================================== */
  /*  Sheets and forms                                                   */
  /* ================================================================== */
  let sheetSubmit = null, sheetReturn = null;
  function openSheet({ title, body, actions, onSubmit }) {
    closeMenu();
    if ($('#sheet').hidden) sheetReturn = document.activeElement;
    $('#sheetTitle').textContent = title;
    fill($('#sheetBody'), body);
    fill($('#sheetActions'), actions);
    sheetSubmit = onSubmit || null;
    $('#scrim').hidden = false; $('#sheet').hidden = false;
    $('#sheet').setAttribute('aria-labelledby', 'sheetTitle');
    $('#sheet').scrollTop = 0;
    const first = $('#sheetBody').querySelector('input[type=text], select, textarea') || $('#sheetActions').querySelector('button:last-child');
    if (first) setTimeout(() => { if (isDesktop() || first.tagName === 'BUTTON') first.focus(); }, 50);
  }
  function closeSheet() {
    $('#scrim').hidden = true; $('#sheet').hidden = true; sheetSubmit = null;
    const r = sheetReturn; sheetReturn = null;
    if (r && r.isConnected && r !== document.body) r.focus({ preventScroll: true });
  }
  $('#scrim').addEventListener('click', closeSheet);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#sheet').hidden) closeSheet(); });
  $('#sheetForm').addEventListener('submit', (e) => { e.preventDefault(); if (sheetSubmit) sheetSubmit(); });

  const btn = (label, cls, onclick, type = 'button') => h('button', { class: 'btn ' + (cls || ''), type, onclick }, label);
  const field = (label, input) => h('div', { class: 'field' }, h('label', { for: input.id, text: label }), input);
  const errorBox = () => h('div', { class: 'field', hidden: true, role: 'alert' }, h('div', { class: 'error' }));
  const showError = (box, msg) => { box.hidden = false; box.firstChild.textContent = msg; box.scrollIntoView({ block: 'nearest' }); };
  const section = (num, text) => h('div', { class: 'section-label' }, h('span', { class: 'num', text: String(num) }), text);

  function confirmSheet({ title, message, confirmLabel, danger = true }) {
    return new Promise((resolve) => {
      openSheet({
        title, body: h('p', { text: message }),
        actions: [btn('Cancel', 'ghost', () => { closeSheet(); resolve(false); }), btn(confirmLabel, danger ? 'danger solid' : 'primary', () => { closeSheet(); resolve(true); })],
      });
    });
  }

  /* ---------- Area form ---------- */
  function areaForm(area, { onSaved, onCancel } = {}) {
    const isNew = !area;
    const used = new Set(Store.state.areas.map((a) => a.color));
    const defColor = area ? area.color : (COLORS.find((c) => !used.has(c)) || COLORS[Store.state.areas.length % COLORS.length]);
    const name = h('input', { type: 'text', id: 'areaName', value: area ? area.name : '', maxlength: '80', placeholder: 'e.g. Building A, North Zone', dir: 'auto' });
    const colors = h('div', { class: 'colors', role: 'radiogroup', 'aria-label': 'Area color' },
      COLORS.map((c, i) => h('label', { class: 'color-opt', title: c },
        h('input', { type: 'radio', name: 'areaColor', id: 'areaColor' + i, value: c, checked: safeColor(defColor).toLowerCase() === c, 'aria-label': `Color ${i + 1}` }),
        h('span', { style: `background:${c}` }))));
    const err = errorBox();
    const save = async () => {
      const n = name.value.trim();
      if (!n) return showError(err, 'Give the area a name.');
      if (Store.state.areas.some((a) => a.id !== (area && area.id) && a.name.toLowerCase() === n.toLowerCase())) return showError(err, 'An area with this name already exists.');
      const color = (colors.querySelector('input:checked') || {}).value || defColor;
      try {
        let id;
        if (isNew) {
          const maxOrder = Math.max(0, ...Store.state.areas.map((a) => a.order || 0));
          id = await Store.addArea({ name: n, color, order: maxOrder + 1 });
          ui.expanded.add(id); prefs.set('expanded', [...ui.expanded]);
          if (ui.areas) setAreas([...ui.areas, id]); // keep a new area visible under the current filter
        } else { id = area.id; await Store.updateArea(id, { name: n, color }); }
        closeSheet(); toast(isNew ? `Area "${n}" added` : 'Area saved');
        if (onSaved) onSaved(id);
      } catch (e) { showError(err, writeError(e)); }
    };
    const actions = [];
    if (!isNew) {
      actions.push(btn('Delete', 'danger', async () => {
        const count = Store.state.locations.filter((l) => l.areaId === area.id).length;
        const ok = await confirmSheet({
          title: `Delete "${area.name}"?`,
          message: count ? `This also deletes its ${plural(count, 'room')} from the report. This cannot be undone.` : 'This area has no rooms. This cannot be undone.',
          confirmLabel: 'Delete area',
        });
        if (!ok) return;
        try { await Store.deleteArea(area.id); toast('Area deleted'); } catch (e) { toast(writeError(e)); }
      }));
      actions.push(h('span', { class: 'spacer' }));
    }
    actions.push(btn('Cancel', 'ghost', () => { closeSheet(); if (onCancel) onCancel(); }), btn(isNew ? 'Add area' : 'Save', 'primary', null, 'submit'));
    openSheet({ title: isNew ? 'New area' : 'Edit area', body: [field('Area name', name), h('div', { class: 'field' }, h('span', { class: 'label', text: 'Pin color' }), colors), err], actions, onSubmit: save });
  }

  /* ---------- Room form: 1 Room name · 2 Location · 3 Area · report columns ---------- */
  function locationForm(loc) {
    const isNew = !loc.id;
    const areas = Store.state.areas;
    const cols = Store.state.columns;
    const name = h('input', { type: 'text', id: 'locName', value: loc.name || '', maxlength: '160', placeholder: 'e.g. Server Room 2, Office 105', dir: 'auto', 'aria-label': colLabel('_name') });
    const seq = h('input', { type: 'text', id: 'locSeq', inputmode: 'decimal', value: loc.seq == null ? '' : String(loc.seq), placeholder: 'Row number' });
    const address = h('input', { type: 'text', id: 'locAddress', value: loc.address || '', maxlength: '200', placeholder: 'e.g. Building B, 2nd floor, next to Gate 3', dir: 'auto' });
    const lat = h('input', { type: 'text', id: 'locLat', inputmode: 'decimal', value: hasPoint(loc) ? fmt(loc.lat) : '', placeholder: '30.044420' });
    const lng = h('input', { type: 'text', id: 'locLng', inputmode: 'decimal', value: hasPoint(loc) ? fmt(loc.lng) : '', placeholder: '31.235712' });
    const area = h('select', { id: 'locArea', 'aria-label': colLabel('_area') },
      h('option', { value: '', text: 'Choose an area…' }),
      areas.map((a) => h('option', { value: a.id, text: a.name, selected: a.id === loc.areaId })),
      h('option', { value: '__new', text: '+ New area…' }));
    const notes = h('textarea', { id: 'locNotes', maxlength: '2000', placeholder: 'Floor, access, contact…', dir: 'auto' });
    notes.value = loc.notes || '';
    const colInputs = cols.map((c, i) => (colType(c) === 'yesno'
      ? yesNoSelect('locCol' + i, c.id, (loc.values || {})[c.id] || '')
      : h('input', { type: 'text', id: 'locCol' + i, 'data-col': c.id, maxlength: '2000', dir: 'auto', value: (loc.values || {})[c.id] || '' })));
    const err = errorBox();
    const readValues = () => { const v = { ...(loc.values || {}) }; colInputs.forEach((inp) => { v[inp.dataset.col] = inp.value.trim(); }); return v; };
    const draft = () => ({
      ...loc, name: name.value, address: address.value, areaId: area.value === '__new' ? '' : area.value,
      seq: seq.value.trim() === '' ? null : parseFloat(seq.value),
      lat: lat.value.trim() === '' ? null : parseFloat(lat.value), lng: lng.value.trim() === '' ? null : parseFloat(lng.value),
      notes: notes.value, values: readValues(),
    });

    // Pasting "30.1, 31.2" (copied from Google Maps) into either box fills both.
    const splitPaste = (e) => {
      const t = (e.clipboardData || window.clipboardData).getData('text');
      const mm = t.match(/(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)/);
      if (mm) { e.preventDefault(); lat.value = mm[1]; lng.value = mm[2]; }
    };
    lat.addEventListener('paste', splitPaste); lng.addEventListener('paste', splitPaste);

    // Google Maps link: fills latitude and longitude as soon as a readable link is pasted.
    const link = h('input', { type: 'text', id: 'locLink', dir: 'ltr', autocomplete: 'off', spellcheck: 'false', placeholder: 'Paste a Google Maps link' });
    const linkStatus = h('div', { class: 'link-status', 'aria-live': 'polite' });
    const readLink = () => {
      const r = parseMapLink(link.value);
      linkStatus.className = 'link-status';
      if (!link.value.trim()) { linkStatus.textContent = ''; return; }
      if (r && Number.isFinite(r.lat)) { lat.value = fmt(r.lat); lng.value = fmt(r.lng); linkStatus.classList.add('ok'); linkStatus.textContent = `Map point set to ${fmt(r.lat)}, ${fmt(r.lng)}.`; }
      else { linkStatus.classList.add('bad'); linkStatus.textContent = mapLinkError(r); }
    };
    link.addEventListener('input', readLink);

    area.addEventListener('change', () => {
      if (area.value !== '__new') return;
      const d = draft();
      areaForm(null, { onSaved: (id) => locationForm({ ...d, areaId: id }), onCancel: () => locationForm(d) });
    });

    const coordBtns = h('div', { class: 'coord-row' },
      btn('Pick on map', 'small tonal', async () => {
        const d = draft(); closeSheet();
        const ll = await startPick({ title: isNew ? "Choose the room's location" : `Move "${d.name || 'room'}"`, initial: hasPoint(d) ? [d.lat, d.lng] : null });
        locationForm(ll ? { ...d, lat: ll.lat, lng: ll.lng } : d);
      }),
      btn('Use my GPS', 'small tonal', async (e) => {
        const b = e.currentTarget; b.disabled = true; b.textContent = 'Locating…';
        try { const c = await getPosition(); showMe(c); lat.value = fmt(c.latitude); lng.value = fmt(c.longitude); toast(`GPS accuracy about ${Math.round(c.accuracy)} m`); }
        catch (er) { showError(err, er.message); }
        b.disabled = false; b.textContent = 'Use my GPS';
      }));

    const save = async () => {
      const d = draft();
      if (!d.name.trim()) return showError(err, `1 · Enter the ${colLabel('_name').toLowerCase()}.`);
      const blank = d.lat == null && d.lng == null;
      if (!blank && (!(d.lat >= -90 && d.lat <= 90) || !(d.lng >= -180 && d.lng <= 180))) return showError(err, '2 · The map point is not valid. Type latitude (-90 to 90) and longitude (-180 to 180), pick it on the map, or leave both empty.');
      if (!d.areaId) return showError(err, '3 · Choose the area this room belongs to.');
      if (d.seq != null && !Number.isFinite(d.seq)) return showError(err, 'The # must be a number.');
      try {
        let id;
        if (isNew) id = await Store.addLocation(d); else { id = loc.id; await Store.updateLocation(id, d); }
        prefs.set('lastArea', d.areaId);
        closeSheet(); toast(isNew ? `"${d.name.trim()}" added` : 'Room saved');
        setTimeout(() => { if (ui.view === 'map' && hasPoint(d)) selectLocation(id); else if (ui.view === 'report') showInReport(id); }, 50);
      } catch (e) { showError(err, writeError(e)); }
    };

    const actions = [];
    if (!isNew) actions.push(btn('Delete', 'danger', () => deleteRoom(loc)), h('span', { class: 'spacer' }));
    actions.push(btn('Cancel', 'ghost', closeSheet), btn(isNew ? 'Add room' : 'Save', 'primary', null, 'submit'));

    openSheet({
      title: isNew ? 'New room' : 'Edit room',
      body: [
        section(1, colLabel('_name')), h('div', { class: 'field' }, name),
        section(2, 'Location'),
        h('div', { class: 'loc-box' },
          field(colLabel('_address'), address),
          h('div', { class: 'field' }, h('label', { for: 'locLink', text: 'Google Maps link' }), link, linkStatus),
          h('div', { class: 'two' }, field('Latitude', lat), field('Longitude', lng)),
          h('div', { class: 'field', style: 'margin-bottom:8px' }, h('span', { class: 'hint', text: 'Map point is optional. Leave both empty if you do not have it yet.' })),
          coordBtns),
        section(3, colLabel('_area')), h('div', { class: 'field' }, area),
        h('div', { class: 'two' }, field(colLabel('_seq'), seq), h('div')),
        field(`${colLabel('_notes')} (optional)`, notes),
        cols.length ? h('details', { class: 'cols-box', open: isNew ? null : true },
          h('summary', { text: `Report columns (${cols.length})` }),
          h('div', { class: 'cols-grid' }, cols.map((c, i) => field(c.label, colInputs[i])))) : null,
        err,
      ],
      actions, onSubmit: save,
    });
  }

  /* ================================================================== */
  /*  Account, share                                                     */
  /* ================================================================== */
  $('#btnAccount').addEventListener('click', (e) => ext.accountClick(e.currentTarget));

  const appUrl = () => location.origin + location.pathname;
  async function shareUrl(url, title, text) {
    if (navigator.share) { try { await navigator.share({ title, text, url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
    copy(text ? `${text}\n${url}` : url, 'Link copied');
  }
  function shareLocation(loc) {
    const area = areaById(loc.areaId);
    const text = `${loc.name} · ${area ? area.name : ''}`;
    if (Store.mode === 'local') { shareUrl(`https://www.google.com/maps/search/?api=1&query=${loc.lat},${loc.lng}`, loc.name, text); return; }
    shareUrl(appUrl() + '#loc-' + loc.id, loc.name, text);
  }

  /* ---------- Helpers ---------- */
  let toastTimer;
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3000);
  }
  async function copy(text, okMsg) {
    try { await navigator.clipboard.writeText(text); toast(okMsg); }
    catch (e) {
      const ta = h('textarea', { style: 'position:fixed;opacity:0' }, text); document.body.append(ta); ta.select();
      try { document.execCommand('copy'); toast(okMsg); } catch (er) { toast(text); }
      ta.remove();
    }
  }
  function writeError(e) {
    if (e && e.code === 'permission-denied') return 'Your role is not allowed to do that.';
    return 'Could not save: ' + ((e && e.message) || 'unknown error');
  }
  Store.onError = (e) => toast(writeError(e));

  /* ================================================================== */
  /*  Boot                                                               */
  /* ================================================================== */
  window.addEventListener('resize', debounce(() => {
    if (ui.view === 'map' && map) { map.invalidateSize(); syncSheetHeight(); }
    if (ui.view === 'report') applyWidths();
  }, 100));

  const avatarIcon = $('#btnAccount').innerHTML;
  let avatarSig = null;
  function paintAvatar() {
    const u = Store.state.user, b = $('#btnAccount');
    const name = Store.myName ? Store.myName() : (u && (u.name || u.email)) || '';
    const sig = [!!u, name, Store.role(), Store.mode].join('|');
    if (sig === avatarSig) return;
    avatarSig = sig;
    b.classList.toggle('signed-in', !!u);
    const ini = String(name).trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join('');
    if (u && ini) b.textContent = ini; else b.innerHTML = avatarIcon;
    b.title = u ? `${name} · ${Store.ROLE_LABEL[Store.role()] || Store.role()}${Store.mode === 'local' ? ' (demo)' : ''}` : 'Sign in';
    b.setAttribute('aria-label', 'Account: ' + b.title);
  }
  Store.onAuth(paintAvatar);

  // One-time import link: ?import=data/<file>.json loads a backup file from this site's own data folder.
  // Only editors can use it, and only files under data/ on the same site.
  function importFromLink() {
    let file = null;
    try { file = new URLSearchParams(location.search).get('import'); } catch (e) {}
    if (!file) return false;
    try { history.replaceState(null, '', location.pathname + location.hash); } catch (e) {}
    if (!/^data\/[\w.\-]+\.json$/.test(file)) { toast('That import link is not valid.'); return false; }
    if (!Store.canEdit()) { toast('Sign in with an editor account, then open the import link again.'); return false; }
    toast('Importing rooms…');
    fetch(file, { cache: 'no-store' })
      .then((r) => { if (!r.ok) throw new Error('File not found: ' + file); return r.json(); })
      .then(async (data) => {
        if (!Array.isArray(data.areas) || !Array.isArray(data.locations)) throw new Error('bad');
        await Store.importData(data);
        toast(`Imported ${plural(data.areas.length, 'area')} and ${plural(data.locations.length, 'room')}`);
      })
      .catch((e) => toast(e.message === 'bad' ? 'That file is not a DMZ Projects backup.' : 'Import failed: ' + e.message));
    return true;
  }

  // Shared with js/team.js, js/tickets.js and js/route.js.
  window.App = {
    h, fill, ico, illus, ICON, svg, btn, field, errorBox, showError, section, openSheet, closeSheet, confirmSheet,
    openMenu, openPopover, closeMenu, toast, copy, writeError, download, prefs, ui, ext, can,
    areaById, locById, hasPoint, hasOpen, topPriority, safeColor, plural, today, ageText, fmt, norm, PRI, colLabel,
    setAreas, areaOk, toggleAreaChip, areaFilterPopover, areaFilterText, setView, showInReport, showOnMap, selectLocation, getPosition, showMe, startPick,
    roomHead, codeColumn, roomCode, roomLabel, ticketRoom, ticketLabel, parseMapLink, yesNo, colType, isPhone, isDesktop, debounce, clamp, initMap, refreshMap, renderGrid, paintAvatar,
    ILLUS_OK, ILLUS_TABLE, shareUrl, appUrl, VIEWS, checkForUpdate, get version() { return RUNNING; },
    get map() { return map; },
  };

  // Boot after every script (team, tickets, route) has loaded and registered its hooks.
  function boot() {
    // Open on the view from the link (#report, #maintenance, #map, #dashboard) or the last one used.
    const startView = location.hash.replace('#', '');
    setView(VIEWS[startView] ? startView : (location.hash.startsWith('#loc-') ? 'map' : prefs.get('view', 'report')), { hash: false });

    Store.subscribe((s) => {
      if (s.ready && ui.areas) { // drop deleted areas from the filter
        const valid = [...ui.areas].filter(areaById);
        if (valid.length !== ui.areas.size) { ui.areas = valid.length ? new Set(valid) : null; prefs.set('areas', ui.areas ? [...ui.areas] : null); }
      }
      paintAvatar();
      if (ui.view === 'dashboard' && Store.role() !== 'admin' && s.ready) setView('report');
      renderGrid();
      ext.renderMaint(); ext.onState();
      refreshMap();
      if (s.ready && !ui.booted) {
        ui.booted = true;
        importFromLink();
        routeFromHash();
        if (ui.view === 'map' && !ui.fittedOnce && !ui.selected) { ui.fittedOnce = true; fitAll(false); }
        if (ui.view !== 'map') setHash('#' + ui.view);
      }
      if (sInput.value && map) runSearch();
    });
    Store.init();

    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
    // Look for a new version soon after opening, whenever the app comes back to the screen, and every 10 minutes.
    setTimeout(() => checkForUpdate(false), 5000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkForUpdate(false); });
    setInterval(() => checkForUpdate(false), 10 * 60 * 1000);
  }

  /* ================================================================== */
  /*  Updates: js/version.js holds the version; a newer one on the site   */
  /*  shows the "Update" button, which reloads every device onto it.      */
  /* ================================================================== */
  const RUNNING = String(window.APP_VERSION || '0');
  let latest = null, checking = null;
  function checkForUpdate(manual) {
    if (checking) return checking;
    if (!navigator.onLine) { if (manual) toast('You are offline. Connect to the internet to check for updates.'); return Promise.resolve(false); }
    checking = fetch('js/version.js?t=' + Date.now(), { cache: 'no-store' })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error('HTTP ' + r.status))))
      .then((txt) => {
        const m = txt.match(/APP_VERSION\s*=\s*['"]([^'"]+)['"]/);
        latest = m ? m[1] : null;
        const newer = !!latest && latest !== RUNNING;
        $('#btnUpdate').hidden = !newer;
        if (newer) $('#btnUpdate').title = `Version ${latest} is ready (you have ${RUNNING}). Tap to update.`;
        if (manual) {
          if (newer) applyUpdate();
          else toast(`You have the latest version (${RUNNING}).`);
        }
        return newer;
      })
      .catch(() => { if (manual) toast('Could not check for updates. Try again in a moment.'); return false; })
      .finally(() => { checking = null; });
    return checking;
  }
  async function applyUpdate() {
    if (!$('#sheet').hidden && !(await confirmSheet({ title: 'Update now?', message: 'The app reloads to the new version. Anything you have not saved in the open form is lost.', confirmLabel: 'Update', danger: false }))) return;
    const b = $('#btnUpdate'); b.disabled = true; b.classList.add('busy');
    toast('Updating to the latest version…');
    commitEdit();
    try {
      // Fetch the new service worker, throw away the saved copies of the old files, then reload.
      const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
      if (reg) {
        await reg.update().catch(() => {});
        const waiting = reg.installing || reg.waiting;
        if (waiting) await new Promise((res) => { const t = setTimeout(res, 4000); waiting.addEventListener('statechange', () => { if (waiting.state === 'activated') { clearTimeout(t); res(); } }); });
      }
      if (window.caches) { const keys = await caches.keys(); await Promise.all(keys.filter((k) => k.startsWith('dmz-app-')).map((k) => caches.delete(k))); }
    } catch (e) { /* reload anyway */ }
    location.reload();
  }
  $('#btnUpdate').addEventListener('click', applyUpdate);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else setTimeout(boot, 0);
})();
