/* DMZ Projects — route planning (Map ▸ Route)
 * Pick a day and a technician, add ticket stops, optimise the order (nearest neighbour + 2-opt on
 * straight-line distance × 1.3), see numbered pins and a line on the map, open the route in
 * Google Maps (legs of at most 9 waypoints), save it to routes/{date}_{uid}, and mark stops visited.
 * With an admin-entered Google Maps key, "Road distances" asks the Directions API for real legs.
 */
(function () {
  'use strict';
  const A = window.App, S = window.Store;
  const { h, fill, ico, btn, openSheet, closeSheet, confirmSheet, toast, writeError, ui, ext } = A;
  const $ = (s) => document.querySelector(s);
  const MAX_STOPS = 50, ROAD_FACTOR = 1.3, GMAPS_WAYPOINTS = 9;
  const ACTIVE = S.ACTIVE_STATUSES;

  const R = { open: false, date: '', uid: '', start: { type: 'gps', roomId: '' }, returnToStart: false, priorityFirst: true, stops: [], dirty: false, loaded: '', gps: null, road: null, layer: null, loading: false };

  /* ---------------- geometry ---------------- */
  const rad = (d) => (d * Math.PI) / 180;
  function haversine(a, b) {
    const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(x)));
  }
  const dist = (a, b) => haversine(a, b) * ROAD_FACTOR;

  // Order points after a fixed start. closed = come back to the start at the end.
  function optimiseOrder(start, pts, closed) {
    if (pts.length < 2) return pts.slice();
    // nearest neighbour
    const left = pts.slice(), path = [];
    let cur = start || left.shift();
    if (!start) path.push(cur);
    while (left.length) {
      let bi = 0, bd = Infinity;
      left.forEach((p, i) => { const d = dist(cur, p); if (d < bd) { bd = d; bi = i; } });
      cur = left.splice(bi, 1)[0]; path.push(cur);
    }
    // 2-opt on [start?, ...path, start?]
    const full = start ? [start, ...path] : path.slice();
    const end = closed && start ? start : null;
    const at = (i) => (i === full.length ? end : full[i]);
    const lenEdge = (i, j) => { const a = at(i), b = at(j); return a && b ? dist(a, b) : 0; };
    const first = start ? 1 : 0;
    let improved = true, guard = 0;
    while (improved && guard++ < 200) {
      improved = false;
      for (let i = first; i < full.length - 1; i++) {
        for (let k = i + 1; k < full.length; k++) {
          const before = (i > 0 ? lenEdge(i - 1, i) : 0) + lenEdge(k, k + 1);
          const after = (i > 0 ? dist(full[i - 1], full[k]) : 0) + (at(k + 1) ? dist(full[i], at(k + 1)) : 0);
          if (after + 1e-9 < before) {
            const seg = full.slice(i, k + 1).reverse();
            full.splice(i, seg.length, ...seg);
            improved = true;
          }
        }
      }
    }
    return start ? full.slice(1) : full;
  }

  /* ---------------- data helpers ---------------- */
  const ticketById = (id) => S.state.tickets.find((t) => t.id === id);
  const people = () => (S.can('assignTicket') ? S.state.users.filter((u) => u.active && !u.replacedBy && u.role !== 'viewer') : S.state.users.filter((u) => u.uid === S.me()));
  const pointOf = (roomId) => { const l = A.locById(roomId); return A.hasPoint(l) ? { lat: l.lat, lng: l.lng } : null; };
  const isUrgent = (t) => !!t && (t.priority === 'high' || (A.isOverdue && A.isOverdue(t)));
  function startPoint() {
    const s = R.start;
    if (s.type === 'depot') { const d = S.state.app.depot; return d ? { lat: d.lat, lng: d.lng, name: d.name } : null; }
    if (s.type === 'room') { const p = pointOf(s.roomId); const l = A.locById(s.roomId); return p ? { ...p, name: l.name } : null; }
    return R.gps ? { lat: R.gps.lat, lng: R.gps.lng, name: 'My location' } : null;
  }
  const routable = () => R.stops.filter((s) => pointOf(s.roomId));
  // Legs between consecutive routable points (km), with the start first and the return last.
  function legs() {
    const st = startPoint();
    const pts = routable().map((s) => pointOf(s.roomId));
    const seq = [...(st ? [st] : []), ...pts, ...(R.returnToStart && st && pts.length ? [st] : [])];
    const out = [];
    for (let i = 1; i < seq.length; i++) out.push(dist(seq[i - 1], seq[i]));
    return { seq, km: out, fromStart: !!st };
  }
  function totals() {
    const L = legs();
    const roadKm = R.road && R.road.sig === routeSig() ? R.road.km : null;
    const km = roadKm != null ? roadKm : L.km.reduce((a, b) => a + b, 0);
    const driveMin = R.road && R.road.sig === routeSig() ? R.road.min : (km / (S.state.app.avgSpeedKmh || 25)) * 60;
    const stopMin = routable().length * (S.state.app.minutesPerStop || 0);
    return { km, driveMin, stopMin, total: driveMin + stopMin, road: roadKm != null };
  }
  const routeSig = () => JSON.stringify([R.start, R.returnToStart, R.stops.map((s) => s.roomId), R.gps && R.start.type === 'gps' ? [R.gps.lat.toFixed(4), R.gps.lng.toFixed(4)] : 0]);
  const fmtKm = (k) => (k < 1 ? Math.round(k * 1000) + ' m' : k.toFixed(k < 10 ? 1 : 0) + ' km');
  const fmtMin = (m) => { m = Math.round(m); return m < 60 ? m + ' min' : `${Math.floor(m / 60)} h ${m % 60} min`; };

  /* ---------------- load / save ---------------- */
  async function load() {
    const key = R.date + '_' + R.uid;
    R.loading = true; paint();
    try {
      const r = await S.getRoute(R.date, R.uid);
      if (r) {
        R.start = { type: r.start.type, roomId: r.start.roomId || '' };
        R.returnToStart = r.returnToStart; R.priorityFirst = r.priorityFirst;
        R.stops = r.stops.map((s) => ({ ...s }));
      } else {
        R.stops = []; R.start = { type: S.state.app.depot ? 'depot' : 'gps', roomId: '' };
      }
      R.loaded = key; R.dirty = false; R.road = null;
    } catch (e) { toast(e.code === 'permission-denied' ? 'You cannot open that person’s route.' : 'Could not load the route: ' + (e.message || e.code)); R.stops = []; R.loaded = key; }
    R.loading = false;
    if (R.start.type === 'gps') locate(true);
    paint();
  }
  async function save(quiet) {
    if (!S.can('planRoutes')) return toast('Your role cannot plan routes.');
    try {
      await S.saveRoute({ date: R.date, uid: R.uid, start: { type: R.start.type, roomId: R.start.roomId, ...(R.start.type !== 'gps' ? startPoint() || {} : {}) }, returnToStart: R.returnToStart, priorityFirst: R.priorityFirst, stops: R.stops });
      R.dirty = false; todayCache.key = ''; if (!quiet) toast('Route saved'); paint();
    } catch (e) { toast(writeError(e)); }
  }
  async function locate(quiet) {
    try { const c = await A.getPosition(); R.gps = { lat: c.latitude, lng: c.longitude }; paint(); }
    catch (e) { if (!quiet) toast(e.message); }
  }

  /* ---------------- actions ---------------- */
  function change() { R.dirty = true; R.road = null; paint(); }
  function optimise() {
    const st = startPoint();
    if (!st && R.start.type === 'gps') toast('No GPS fix yet: the route starts at the first stop.');
    const ok = routable(), bad = R.stops.filter((s) => !pointOf(s.roomId));
    const tiers = R.priorityFirst ? [ok.filter((s) => isUrgent(ticketById(s.ticketId))), ok.filter((s) => !isUrgent(ticketById(s.ticketId)))] : [ok];
    const out = [];
    let from = st;
    tiers.forEach((tier, i) => {
      if (!tier.length) return;
      const pts = tier.map((s) => ({ ...pointOf(s.roomId), s }));
      const last = i === tiers.length - 1 || !tiers.slice(i + 1).some((t) => t.length);
      const ordered = optimiseOrder(from, pts, R.returnToStart && last);
      ordered.forEach((p) => out.push(p.s));
      from = ordered[ordered.length - 1];
    });
    R.stops = [...out, ...bad];
    change();
    toast(bad.length ? `Order optimised. ${bad.length} stop${bad.length === 1 ? '' : 's'} without a map point left at the end.` : 'Order optimised');
  }
  function move(i, d) {
    const j = i + d; if (j < 0 || j >= R.stops.length) return;
    const [s] = R.stops.splice(i, 1); R.stops.splice(j, 0, s); change();
    setTimeout(() => { const el = document.querySelector(`#routeStops [data-i="${j}"] .r-drag`); if (el) el.focus(); }, 0);
  }
  async function markVisited(i) {
    const s = R.stops[i]; if (!s) return;
    s.visited = !s.visited; R.dirty = true; paint();
    await save(true);
    if (s.visited && s.ticketId && ticketById(s.ticketId)) A.openTicket(s.ticketId, { focusComment: true, visitAt: Date.now() });
  }

  function addStopsSheet() {
    const mine = R.uid;
    let all = false;
    const chosen = new Set(R.stops.map((s) => s.ticketId).filter(Boolean));
    const body = h('div', {});
    const paintList = () => {
      const list = S.state.tickets.filter((t) => ACTIVE.includes(t.status) && (all || t.assignees.includes(mine)))
        .sort((a, b) => (isUrgent(b) - isUrgent(a)) || String(a.plannedVisitDate || '9').localeCompare(String(b.plannedVisitDate || '9')));
      fill(body,
        S.can('assignTicket') ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: all, onchange: (e) => { all = e.target.checked; paintList(); } }), h('span', { text: 'Show every open ticket, not only this person’s' })) : null,
        list.some((t) => t.plannedVisitDate === R.date) ? btn(`Add the ${list.filter((t) => t.plannedVisitDate === R.date).length} planned for this day`, 'small tonal', () => { list.filter((t) => t.plannedVisitDate === R.date && pointOf(t.roomId)).forEach((t) => chosen.add(t.id)); paintList(); }) : null,
        list.length ? h('div', { class: 'check-list stop-pick' }, list.map((t) => {
          const l = A.locById(t.roomId), ok = !!pointOf(t.roomId);
          return h('label', { class: 'check' + (ok ? '' : ' disabled') },
            h('input', { type: 'checkbox', checked: chosen.has(t.id), disabled: ok ? null : true, onchange: (e) => (e.target.checked ? chosen.add(t.id) : chosen.delete(t.id)) }),
            h('span', { class: 'sp-t' },
              h('span', {}, h('b', { text: A.ticketRoom(t) + ' · ', dir: 'auto' }), h('span', { text: t.title, dir: 'auto' })),
              h('span', { class: 'muted small', text: [t.number, (l ? l.name : 'Deleted room'), t.plannedVisitDate ? 'visit ' + A.fmtDay(t.plannedVisitDate) : '', ok ? '' : 'no map point: can’t route'].filter(Boolean).join(' · '), dir: 'auto' })),
            A.priPill(t.priority), A.isOverdue(t) ? h('span', { class: 'st st-overdue', text: 'Overdue' }) : null);
        })) : h('p', { class: 'muted', text: all ? 'There are no open tickets.' : 'No open tickets are assigned to this person.' }));
    };
    paintList();
    openSheet({
      title: 'Add stops',
      body,
      actions: [btn('Cancel', 'ghost', closeSheet), btn('Add', 'primary', null, 'submit')],
      onSubmit: () => {
        const keep = R.stops.filter((s) => !s.ticketId || chosen.has(s.ticketId));
        const have = new Set(keep.map((s) => s.ticketId));
        const add = [...chosen].filter((id) => !have.has(id)).map((id) => ({ ticketId: id, roomId: ticketById(id).roomId, visited: false }));
        const next = [...keep, ...add];
        if (next.length > MAX_STOPS) { toast(`A route can have at most ${MAX_STOPS} stops.`); return; }
        R.stops = next; closeSheet(); change();
      },
    });
  }

  /* ---------------- Google Maps links ---------------- */
  function gmapsLinks() {
    const st = startPoint();
    const pts = routable().filter((s) => !s.visited).map((s) => pointOf(s.roomId));
    if (!pts.length) return [];
    const ll = (p) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;
    // With a GPS start, leave the first origin out so Google uses the phone's live location.
    const seq = R.start.type === 'gps' ? [null, ...pts] : st ? [st, ...pts] : pts.slice();
    if (R.returnToStart && st) seq.push(st);
    const links = [];
    for (let i = 0; i < seq.length - 1; i += GMAPS_WAYPOINTS + 1) {
      const part = seq.slice(i, i + GMAPS_WAYPOINTS + 2);
      if (part.length < 2) break;
      const o = part[0], d = part[part.length - 1], w = part.slice(1, -1);
      const q = new URLSearchParams({ api: '1', destination: ll(d), travelmode: 'driving' });
      if (o) q.set('origin', ll(o));
      if (w.length) q.set('waypoints', w.map(ll).join('|'));
      links.push({ url: 'https://www.google.com/maps/dir/?' + q.toString(), from: i, n: part.length - (o ? 1 : 0) });
    }
    return links;
  }

  /* ---------------- optional Directions API (needs a key with billing) ---------------- */
  let gmLoad = null;
  function loadGoogle(key) {
    if (window.google && window.google.maps && window.google.maps.DirectionsService) return Promise.resolve();
    if (gmLoad) return gmLoad;
    gmLoad = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'https://maps.googleapis.com/maps/api/js?key=' + encodeURIComponent(key) + '&v=weekly';
      s.async = true; s.onload = () => res(); s.onerror = () => { gmLoad = null; rej(new Error('Could not load Google Maps.')); };
      document.head.append(s);
    });
    return gmLoad;
  }
  async function roadDistances() {
    const key = S.state.priv && S.state.priv.mapsApiKey;
    if (!key) return;
    const L = legs();
    if (L.seq.length < 2) return toast('Add at least one stop with a map point.');
    if (L.seq.length > 27) return toast('Road distances work for up to 25 stops at a time.');
    try {
      await loadGoogle(key);
      const g = window.google.maps;
      const res = await new g.DirectionsService().route({
        origin: L.seq[0], destination: L.seq[L.seq.length - 1],
        waypoints: L.seq.slice(1, -1).map((p) => ({ location: p, stopover: true })),
        travelMode: g.TravelMode.DRIVING, optimizeWaypoints: false,
      });
      const lg = res.routes[0].legs;
      R.road = { sig: routeSig(), km: lg.reduce((a, l) => a + l.distance.value, 0) / 1000, min: lg.reduce((a, l) => a + l.duration.value, 0) / 60, legs: lg.map((l) => l.distance.value / 1000) };
      paint(); toast('Road distances from Google');
    } catch (e) { toast('Google directions failed: ' + ((e && (e.message || e.code)) || 'check the key and billing')); }
  }

  /* ---------------- map layer ---------------- */
  // R.hl: index (in R.stops) of the highlighted stop, shared by the list and the map markers.
  R.hl = -1;
  const markers = new Map();
  const pinHtml = (n, cls, hl) => `<div class="rpin${cls}${hl ? ' rpin-hl' : ''}"><span>${n}</span></div>`;
  function drawMap() {
    const map = A.map;
    if (!map || !window.L) return;
    if (!R.layer) R.layer = L.layerGroup();
    R.layer.clearLayers(); markers.clear();
    if (!R.open) { R.layer.remove(); return; }
    R.layer.addTo(map);
    const L2 = legs();
    if (L2.seq.length > 1) {
      const pts = L2.seq.map((p) => [p.lat, p.lng]);
      // A white casing under a thick coloured line reads well on both the street and satellite maps.
      L.polyline(pts, { color: '#ffffff', weight: 10, opacity: 0.9, lineJoin: 'round', lineCap: 'round', interactive: false }).addTo(R.layer);
      L.polyline(pts, { color: '#4f46e5', weight: 6, opacity: 0.95, lineJoin: 'round', lineCap: 'round', dashArray: R.road ? null : '1 0', interactive: false }).addTo(R.layer);
    }
    const st = startPoint();
    if (st) L.marker([st.lat, st.lng], { icon: L.divIcon({ className: '', html: '<div class="rpin rpin-start"><span>S</span></div>', iconSize: [32, 32], iconAnchor: [16, 16] }), zIndexOffset: 2000, title: 'Start: ' + (st.name || '') }).addTo(R.layer);
    let n = 0;
    R.stops.forEach((s, i) => {
      const p = pointOf(s.roomId); if (!p) return;
      n++;
      const t = ticketById(s.ticketId), l = A.locById(s.roomId);
      const cls = (s.visited ? ' rpin-done' : '') + (isUrgent(t) ? ' rpin-urgent' : '');
      const m = L.marker([p.lat, p.lng], { icon: L.divIcon({ className: '', html: pinHtml(n, cls, R.hl === i), iconSize: [32, 32], iconAnchor: [16, 16] }), zIndexOffset: R.hl === i ? 3000 : 2100, title: `${n}. ${l ? A.roomLabel(l) : ''}` });
      m.on('click', () => highlight(i, { from: 'map' }));
      m.addTo(R.layer);
      markers.set(i, { m, n, cls });
    });
  }
  // Highlight one stop in the list and on the map. from: 'map' scrolls the list, 'list' pans the map.
  function highlight(i, { from } = {}) {
    const prev = R.hl;
    R.hl = prev === i && from === 'list' ? -1 : i;
    [prev, R.hl].forEach((k) => {
      const mk = markers.get(k);
      if (mk) { mk.m.setIcon(L.divIcon({ className: '', html: pinHtml(mk.n, mk.cls, R.hl === k), iconSize: [32, 32], iconAnchor: [16, 16] })); mk.m.setZIndexOffset(R.hl === k ? 3000 : 2100); }
    });
    document.querySelectorAll('#routeStops .r-stop').forEach((li) => li.classList.toggle('hl', Number(li.dataset.i) === R.hl));
    if (R.hl < 0) return;
    const p = pointOf((R.stops[R.hl] || {}).roomId);
    if (from === 'list' && p && A.map) A.map.panTo([p.lat, p.lng], { animate: true });
    if (from === 'map') { const li = document.querySelector(`#routeStops [data-i="${R.hl}"]`); if (li) li.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  }
  function fitRoute() {
    const map = A.map; const L2 = legs();
    if (map && L2.seq.length) map.fitBounds(L.latLngBounds(L2.seq.map((p) => [p.lat, p.lng])).pad(0.2), { maxZoom: 17 });
  }

  /* ---------------- panel ---------------- */
  function openPanel({ date, uid } = {}) {
    if (!S.can('planRoutes')) return toast(S.role() === 'public' ? 'Sign in to plan routes.' : 'Your role cannot plan routes.');
    R.open = true;
    R.date = date || R.date || A.today();
    R.uid = uid || R.uid || S.me();
    if (!people().some((u) => u.uid === R.uid)) R.uid = S.me();
    A.setView('map');
    $('#mapView').classList.add('routing');
    $('#routePanel').hidden = false;
    if (R.loaded !== R.date + '_' + R.uid) load(); else paint();
    setTimeout(fitRoute, 300);
  }
  async function closePanel() {
    if (R.dirty && !(await confirmSheet({ title: 'Leave without saving?', message: 'Your changes to this route are not saved.', confirmLabel: 'Leave', danger: true }))) return;
    if (R.dirty) { R.dirty = false; R.loaded = ''; }
    R.open = false;
    $('#routePanel').hidden = true;
    $('#mapView').classList.remove('routing');
    drawMap();
  }

  let dragFrom = -1;
  function paint() {
    const panel = $('#routePanel');
    if (!R.open || !panel) return;
    const canOthers = S.can('assignTicket');
    const date = h('input', { type: 'date', id: 'rtDate', value: R.date, onchange: async (e) => {
      if (R.dirty && !(await confirmSheet({ title: 'Switch day without saving?', message: 'Your changes to this route are not saved.', confirmLabel: 'Switch' }))) { e.target.value = R.date; return; }
      R.date = e.target.value || A.today(); load();
    } });
    const who = h('select', { id: 'rtWho', disabled: canOthers ? null : true, onchange: async (e) => {
      if (R.dirty && !(await confirmSheet({ title: 'Switch person without saving?', message: 'Your changes to this route are not saved.', confirmLabel: 'Switch' }))) { e.target.value = R.uid; return; }
      R.uid = e.target.value; load();
    } }, people().map((u) => h('option', { value: u.uid, text: (u.name || u.username) + (u.uid === S.me() ? ' (me)' : '') })));
    who.value = R.uid;
    const startSel = h('select', { id: 'rtStart', onchange: (e) => { R.start = { type: e.target.value, roomId: e.target.value === 'room' ? (R.start.roomId || (R.stops[0] && R.stops[0].roomId) || '') : '' }; if (R.start.type === 'gps') locate(); change(); } },
      h('option', { value: 'gps', text: 'My GPS location' }),
      S.state.app.depot ? h('option', { value: 'depot', text: 'Depot: ' + S.state.app.depot.name }) : null,
      h('option', { value: 'room', text: 'A room…' }));
    startSel.value = R.start.type === 'depot' && !S.state.app.depot ? 'gps' : R.start.type;
    const roomSel = R.start.type === 'room' ? h('select', { id: 'rtStartRoom', 'aria-label': 'Start room', onchange: (e) => { R.start.roomId = e.target.value; change(); } },
      h('option', { value: '', text: 'Choose…' }),
      S.state.locations.filter(A.hasPoint).map((l) => h('option', { value: l.id, text: l.name }))) : null;
    if (roomSel) roomSel.value = R.start.roomId;
    const L2 = legs(), T = totals();
    const links = gmapsLinks();
    const road = R.road && R.road.sig === routeSig();
    const speed = S.state.app.avgSpeedKmh || 25;
    let leg = 0, n = 0;
    const stopItems = R.stops.map((s, i) => {
      const t = ticketById(s.ticketId), l = A.locById(s.roomId), p = pointOf(s.roomId);
      const a = l && A.areaById(l.areaId);
      let km = null;
      if (p) { n++; const idx = L2.fromStart ? leg : leg - 1; km = idx >= 0 ? (road ? R.road.legs[idx] : L2.km[idx]) : null; leg++; }
      const code = l ? A.roomCode(l) : '';
      return h('li', { class: 'r-stop' + (s.visited ? ' visited' : '') + (p ? '' : ' no-route') + (R.hl === i ? ' hl' : ''), 'data-i': String(i), style: a ? `--area:${A.safeColor(a.color)}` : null },
        // Distance and time from the previous stop, drawn on the line between the two.
        p && km != null ? h('div', { class: 'r-leg', 'aria-label': `${fmtKm(km)}, about ${fmtMin((km / speed) * 60)} from the previous stop` },
          h('span', { text: fmtKm(km) }), h('span', { text: '·' }), h('span', { text: fmtMin((km / speed) * 60) })) : null,
        h('div', { class: 'r-card' },
          h('button', { type: 'button', class: 'r-drag', 'aria-label': `Move stop ${i + 1}. Use arrow keys.`, title: 'Drag to reorder, or use the arrow keys', html: A.ICON.drag || '⋮⋮',
            onkeydown: (e) => { if (e.key === 'ArrowUp') { e.preventDefault(); move(i, -1); } else if (e.key === 'ArrowDown') { e.preventDefault(); move(i, 1); } },
            onpointerdown: (e) => startDrag(e, i) }),
          h('button', { type: 'button', class: 'r-n' + (p ? '' : ' x') + (s.visited ? ' done' : '') + (isUrgent(t) ? ' urgent' : ''), text: p ? String(n) : '!', 'aria-label': p ? `Show stop ${n} on the map` : 'No map point', onclick: () => p && highlight(i, { from: 'list' }) }),
          h('div', { class: 'r-main', onclick: (e) => { if (!e.target.closest('button')) highlight(i, { from: 'list' }); } },
            h('div', { class: 'r-line1' },
              code ? h('span', { class: 'room-code', text: code, dir: 'auto' }) : null,
              h('button', { type: 'button', class: 'r-title', onclick: () => (t ? A.openTicket(t.id) : A.selectLocation(s.roomId)), title: t ? 'Open the ticket' : 'Show the room' },
                h('span', { text: l ? l.name : 'Deleted room', dir: 'auto' }))),
            h('div', { class: 'r-line2' },
              a ? h('span', { class: 'area-tag' }, h('i', { style: `background:${A.safeColor(a.color)}` }), h('span', { text: a.name, dir: 'auto' })) : null,
              t ? h('span', { class: 'r-prob', text: t.title, dir: 'auto' }) : null,
              !p ? h('span', { class: 'warn-t', text: 'No map point: can’t route' }) : null)),
          h('div', { class: 'r-side' },
            t && A.priPill ? A.priPill(t.priority) : null,
            h('div', { class: 'r-acts' },
              h('button', { type: 'button', class: 'r-visit' + (s.visited ? ' on' : ''), 'aria-pressed': String(s.visited), title: s.visited ? 'Visited' : 'Mark visited', 'aria-label': s.visited ? 'Visited' : 'Mark visited', html: A.ICON.check, onclick: () => markVisited(i) }),
              h('button', { type: 'button', class: 'r-del', 'aria-label': 'Remove stop', title: 'Remove stop', html: A.ICON.close, onclick: () => { R.stops.splice(i, 1); if (R.hl === i) R.hl = -1; else if (R.hl > i) R.hl--; change(); } })))));
    });
    const st = startPoint();
    const lastStop = [...R.stops].reverse().find((s) => pointOf(s.roomId));
    const lastRoom = lastStop && A.locById(lastStop.roomId);
    const finish = R.returnToStart && st ? st.name : lastRoom ? (A.roomCode(lastRoom) || lastRoom.name) : '—';
    const visited = R.stops.filter((s) => s.visited).length;
    const stat = (k, v, sub) => h('div', { class: 'rs-stat' }, h('b', { text: v }), h('span', { text: k }), sub ? h('small', { text: sub }) : null);
    const summary = h('section', { class: 'r-summary', 'aria-label': 'Route summary' },
      h('div', { class: 'rs-stats' },
        stat('stops', String(R.stops.length), visited ? `${visited} visited` : ''),
        stat(T.road ? 'road distance' : 'distance', R.stops.length ? fmtKm(T.km) : '0 km'),
        stat('total time', R.stops.length ? fmtMin(T.total) : '0 min', R.stops.length ? `${fmtMin(T.driveMin)} driving` : '')),
      h('div', { class: 'rs-ends' },
        h('span', { class: 'rs-end' }, h('i', { class: 'rs-dot start' }), h('span', { text: st ? st.name : R.start.type === 'gps' ? 'Waiting for GPS…' : 'Choose a start', dir: 'auto' })),
        h('span', { class: 'rs-arrow', 'aria-hidden': 'true', text: '→' }),
        h('span', { class: 'rs-end' }, h('i', { class: 'rs-dot finish' }), h('span', { text: finish, dir: 'auto' }))),
      R.stops.length && !T.road ? h('p', { class: 'rs-note', text: `Estimated: straight line × ${ROAD_FACTOR} at ${speed} km/h, ${S.state.app.minutesPerStop || 0} min per stop.` }) : null);
    const gmaps = links.length ? (links.length === 1
      ? h('a', { class: 'btn small primary', href: links[0].url, target: '_blank', rel: 'noopener' }, ico('directions'), 'Google Maps')
      : h('button', { type: 'button', class: 'btn small primary', 'aria-haspopup': 'menu', onclick: (e) => A.openMenu(e.currentTarget, [{ title: `Google Maps allows ${GMAPS_WAYPOINTS} stops per link` }, ...links.map((lk, k) => ({ label: `Part ${k + 1} (${lk.n} stops)`, onclick: () => window.open(lk.url, '_blank', 'noopener') }))]) }, ico('directions'), `Google Maps (${links.length} parts)`)) : null;
    fill(panel,
      h('div', { class: 'rp-head' },
        h('span', { class: 'rp-ico', html: A.ICON.route }),
        h('div', { class: 'rp-titles' }, h('h2', { text: 'Route planner' }), h('span', { class: 'muted small', text: [A.fmtDay ? A.fmtDay(R.date) : R.date, (people().find((u) => u.uid === R.uid) || {}).name].filter(Boolean).join(' · ') })),
        R.dirty ? btn('Save', 'small primary', () => save(false)) : h('span', { class: 'st st-done', text: 'Saved ✓' }),
        h('button', { type: 'button', class: 'close-btn', 'aria-label': 'Close route planner', html: A.ICON.close, onclick: closePanel })),
      h('div', { class: 'rp-body' },
        summary,
        h('details', { class: 'rp-settings', open: !R.stops.length ? true : null },
          h('summary', {}, h('span', { text: 'Day, technician and start' })),
          h('div', { class: 'field-row' }, h('div', { class: 'field' }, h('label', { for: 'rtDate', text: 'Day' }), date), h('div', { class: 'field' }, h('label', { for: 'rtWho', text: 'Technician' }), who)),
          h('div', { class: 'field-row' }, h('div', { class: 'field' }, h('label', { for: 'rtStart', text: 'Start from' }), startSel), roomSel ? h('div', { class: 'field' }, h('label', { for: 'rtStartRoom', text: 'Start room' }), roomSel) : null),
          R.start.type === 'gps' && !R.gps ? h('p', { class: 'muted small' }, 'Waiting for GPS… ', h('button', { type: 'button', class: 'link', text: 'Try again', onclick: () => locate() })) : null,
          h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: R.returnToStart, onchange: (e) => { R.returnToStart = e.target.checked; change(); } }), h('span', { text: 'Return to start at the end' })),
          h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: R.priorityFirst, onchange: (e) => { R.priorityFirst = e.target.checked; change(); } }), h('span', { text: 'High priority and overdue first' }))),
        h('div', { class: 'rp-listhead' },
          h('h3', { text: 'Stops' }),
          h('span', { class: 'grow' }),
          R.stops.length > 1 ? h('button', { type: 'button', class: 'btn small tonal', onclick: optimise }, ico('route'), 'Optimise order') : null,
          btn('+ Add stops', 'small tonal', addStopsSheet)),
        R.loading ? h('p', { class: 'muted', text: 'Loading route…' }) : R.stops.length
          ? h('ol', { class: 'r-stops', id: 'routeStops' },
            h('li', { class: 'r-start', 'aria-label': 'Start' }, h('span', { class: 'r-n start', text: 'S' }), h('span', { class: 'r-start-t', text: st ? st.name : 'Start: ' + (R.start.type === 'gps' ? 'my location (waiting for GPS)' : 'not set'), dir: 'auto' })),
            stopItems)
          : h('div', { class: 'r-empty' }, A.illus(A.ILLUS_OK), h('b', { text: 'No stops yet' }), h('p', { class: 'muted small', text: 'Add the tickets to visit on this day, then optimise the order.' }), btn('+ Add stops', 'small primary', addStopsSheet)),
        S.state.priv && S.state.priv.mapsApiKey && routable().length ? btn('Road distances (Google)', 'small ghost', roadDistances) : null),
      h('div', { class: 'rp-foot' },
        gmaps,
        R.stops.length ? h('button', { type: 'button', class: 'btn small ghost', onclick: (e) => shareMenu(e.currentTarget) , 'aria-haspopup': 'menu' }, ico('print'), 'Print / share') : null,
        h('span', { class: 'grow' }),
        R.stops.length ? h('button', { type: 'button', class: 'btn small ghost', title: 'Show the whole route', 'aria-label': 'Show the whole route on the map', onclick: fitRoute }, ico('area'), h('span', { class: 'fit-lbl', text: 'Fit route' })) : null));
    drawMap();
  }

  function shareMenu(anchor) {
    const links = gmapsLinks();
    const text = () => {
      let n = 0;
      const lines = R.stops.map((s) => { const l = A.locById(s.roomId), t = ticketById(s.ticketId); return `${pointOf(s.roomId) ? ++n : '–'}. ${l ? A.roomLabel(l) : 'Deleted room'}${t ? ' — ' + t.title : ''}`; });
      return [`Route ${R.date}`, ...lines, ...links.map((lk, i) => (links.length > 1 ? `Part ${i + 1}: ` : 'Google Maps: ') + lk.url)].join('\n');
    };
    A.openMenu(anchor, [
      { label: 'Print visit report', onclick: printVisitReport },
      { label: 'Share the route…', onclick: () => A.shareUrl(links[0] ? links[0].url : A.appUrl(), 'Route ' + R.date, text()) },
      { label: 'Copy stop list', onclick: () => A.copy(text(), 'Stop list copied') },
    ]);
  }

  // Pointer drag on the handle: the stop follows the finger and drops where released.
  function startDrag(e, i) {
    if (e.button && e.button !== 0) return;
    const list = $('#routeStops'); if (!list) return;
    e.preventDefault();
    dragFrom = i;
    const stopsIn = () => [...list.querySelectorAll(':scope > .r-stop')];
    const item = stopsIn()[i]; if (!item) return;
    item.classList.add('dragging');
    const onMove = (ev) => {
      const over = document.elementFromPoint(ev.clientX, ev.clientY);
      const li = over && over.closest && over.closest('.r-stop');
      if (!li || li === item || li.parentNode !== list) return;
      const r = li.getBoundingClientRect();
      list.insertBefore(item, ev.clientY < r.top + r.height / 2 ? li : li.nextSibling);
    };
    const onUp = () => {
      document.removeEventListener('pointermove', onMove); document.removeEventListener('pointerup', onUp); document.removeEventListener('pointercancel', onUp);
      item.classList.remove('dragging');
      const to = stopsIn().indexOf(item);
      if (to !== dragFrom && to >= 0) { const [s] = R.stops.splice(dragFrom, 1); R.stops.splice(to, 0, s); R.hl = -1; change(); }
      dragFrom = -1;
    };
    document.addEventListener('pointermove', onMove); document.addEventListener('pointerup', onUp); document.addEventListener('pointercancel', onUp);
  }

  /* ---------------- visit report (print) ---------------- */
  async function printVisitReport() {
    const u = S.state.users.find((x) => x.uid === R.uid);
    const T = totals();
    const ids = R.stops.map((s) => s.ticketId).filter((id) => ticketById(id));
    let comments = {};
    try { comments = await S.commentsForTickets(ids); } catch (e) { /* print without comments */ }
    const sameDay = (ms) => ms && A.fmtDay && A.fmtDay(R.date) === new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(ms));
    let n = 0;
    A.printNodes('Visit report ' + R.date, [
      h('h1', { text: `Visit report · ${A.fmtDay ? A.fmtDay(R.date) : R.date}` }),
      h('p', { text: `Technician: ${u ? u.name || u.username : ''} · ${R.stops.length} stops · ${fmtKm(T.km)} · about ${fmtMin(T.total)}` }),
      h('table', { class: 'p-table' },
        h('thead', {}, h('tr', {}, ['#', 'Room', 'Ticket', 'Priority', 'Visited', 'Notes that day'].map((c) => h('th', { text: c })))),
        h('tbody', {}, R.stops.map((s) => {
          const t = ticketById(s.ticketId), l = A.locById(s.roomId), p = pointOf(s.roomId);
          const notes = ((t && comments[t.id]) || []).filter((c) => !c.hidden && (sameDay(c.visitAt) || sameDay(c.createdAt))).map((c) => `${A.fmtTime(c.visitAt || c.createdAt).split(', ').pop()} ${c.text}`).join('\n');
          return h('tr', {},
            h('td', { text: p ? String(++n) : '–' }),
            h('td', { text: (l ? l.name : 'Deleted room') + (l && l.address ? '\n' + l.address : ''), dir: 'auto' }),
            h('td', { text: t ? `${t.number}\n${t.title}` : '', dir: 'auto' }),
            h('td', { text: t ? A.PRI[t.priority].label : '' }),
            h('td', { text: s.visited ? '✓' : '' }),
            h('td', { class: 'p-notes', text: notes, dir: 'auto' }));
        }))),
      h('div', { class: 'p-sigs' }, A.sigBlock(R.uid, 'Technician'), S.me() !== R.uid ? A.sigBlock(S.me(), 'Planned by') : null),
    ]);
  }

  /* ---------------- hooks ---------------- */
  // Banner at the top of the Maintenance tab: today's route for whoever is signed in.
  const todayCache = { key: '', route: null, busy: false };
  ext.routeBanner = () => {
    if (!S.can('planRoutes') || S.role() === 'public') return null;
    const key = A.today() + '_' + S.me();
    if (todayCache.key !== key && !todayCache.busy) {
      todayCache.busy = true;
      S.getRoute(A.today(), S.me()).then((r) => { todayCache.route = r; }).catch(() => { todayCache.route = null; })
        .finally(() => { todayCache.key = key; todayCache.busy = false; ext.renderMaint(); const b = $('#routeToday'); if (b) fill(b, ext.routeBanner()); });
      return null;
    }
    const r = todayCache.route;
    const done = r ? r.stops.filter((s) => s.visited).length : 0;
    return h('div', { class: 'info-banner route-banner' },
      ico('route'),
      h('div', {}, h('b', { text: "Today's route" }), h('div', { class: 'muted small', text: r && r.stops.length ? `${r.stops.length} stops · ${done} visited` : 'Nothing planned for today yet.' })),
      btn(r && r.stops.length ? 'Open route' : 'Plan today', 'small primary', () => openPanel({ date: A.today(), uid: S.me() })));
  };
  ext.onStateRoute = () => {
    const b = $('#btnRoute');
    if (b) b.hidden = !S.can('planRoutes');
    if (R.open && !S.can('planRoutes')) { R.dirty = false; closePanel(); }
    // A saved route changes elsewhere only through this panel, so just refresh what is shown.
    if (R.open && !R.loading && !document.activeElement.closest('#routePanel select, #routePanel input')) paint();
    if (todayCache.key && todayCache.key !== A.today() + '_' + S.me()) todayCache.key = '';
  };
  const prevView = ext.onView;
  ext.onView = (v) => { prevView(v); if (v !== 'map' && R.open) { R.open = false; $('#routePanel').hidden = true; $('#mapView').classList.remove('routing'); drawMap(); } };
  document.addEventListener('DOMContentLoaded', () => {
    const b = $('#btnRoute');
    if (b) b.addEventListener('click', () => (R.open ? closePanel() : openPanel()));
  });
  A.openRoute = openPanel;
  A.optimiseOrder = optimiseOrder; // exposed for testing
})();
