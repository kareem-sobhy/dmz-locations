/* DMZ Projects — tickets
 * The Maintenance tab: ticket list (filters, grouping, overdue), ticket form, ticket detail
 * (requirements, status buttons, comments timeline), print with signatures, CSV export,
 * and the one-time move of old maint/maintLog items into tickets.
 * Plugs into app.js through App.ext. All user text goes in through textContent (h() 'text').
 */
(function () {
  'use strict';
  const A = window.App, S = window.Store;
  const { h, fill, ico, btn, field, errorBox, showError, openSheet, closeSheet, confirmSheet, openMenu, toast, writeError, prefs, ui, ext } = A;
  const $ = (s) => document.querySelector(s);

  const STATUS = Object.fromEntries(S.STATUSES);
  const CAT = Object.fromEntries(S.CATEGORIES);
  const ACTIVE = S.ACTIVE_STATUSES, CLOSED = S.CLOSED_STATUSES;
  const isActive = (t) => ACTIVE.includes(t.status);
  const isOverdue = (t) => isActive(t) && !!t.dueDate && t.dueDate < A.today();
  const priRank = (p) => (A.PRI[p] || A.PRI.medium).rank;
  const tickets = () => S.state.tickets;
  const ticketById = (id) => tickets().find((t) => t.id === id);
  const userById = (uid) => S.state.users.find((u) => u.uid === uid);
  const userName = (uid) => { const u = userById(uid); return u ? u.name || u.username || 'User' : uid === S.me() ? S.myName() : 'Former user'; };
  const roomOf = (t) => A.locById(t.roomId);
  const areaOf = (t) => { const r = roomOf(t); return A.areaById((r && r.areaId) || t.areaId); };
  const assignable = () => S.state.users.filter((u) => u.active && !u.replacedBy && u.role !== 'viewer');

  // Times are shown in Cairo time, 24 h.
  const CAIRO = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  const CAIRO_DAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', day: '2-digit', month: 'short', year: 'numeric' });
  const fmtTime = (ms) => (ms ? CAIRO.format(new Date(ms)) : '');
  const fmtDay = (d) => (d ? CAIRO_DAY.format(new Date(d + 'T12:00:00Z')) : '');
  // datetime-local value for "now" in this browser's time
  const localInput = (ms) => { const d = new Date(ms || Date.now()); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };

  const statusChip = (s) => h('span', { class: 'st st-' + s, text: STATUS[s] || s });
  const priPill = (p) => h('span', { class: 'pill ' + p, text: (A.PRI[p] || A.PRI.medium).label });
  const overdueBadge = () => h('span', { class: 'st st-overdue', text: 'Overdue' });
  const roleChip = (r) => h('span', { class: 'role-chip role-' + r, text: S.ROLE_LABEL[r] || r });

  /* ------------------------------------------------------------------ */
  /*  Hooks used by app.js                                               */
  /* ------------------------------------------------------------------ */
  ext.openTickets = (roomId) => tickets().filter((t) => t.roomId === roomId && isActive(t));
  ext.ticketSig = (roomId) => ext.openTickets(roomId).map((t) => t.id + t.status + t.priority + t.title).join(',');

  /* ------------------------------------------------------------------ */
  /*  Tickets view                                                       */
  /* ------------------------------------------------------------------ */
  // Sub-sections of the Tickets tab, each a set of statuses.
  const SECTIONS = [
    { key: 'open', label: 'Open', test: isActive },
    { key: 'done', label: 'Done', test: (t) => t.status === 'done' },
    { key: 'closed', label: 'Closed', test: (t) => t.status === 'closed' },
    { key: 'cancelled', label: 'Cancelled', test: (t) => t.status === 'cancelled' },
  ];
  const secOf = (k) => SECTIONS.find((s) => s.key === k) || SECTIONS[0];
  const savedF = prefs.get('tk', {}) || {};
  // Older saved prefs used "show": active / done / closed / all.
  if (!savedF.sec && savedF.show) savedF.sec = { active: 'open', done: 'done', closed: 'closed' }[savedF.show] || 'open';
  const F = Object.assign({ sec: 'open', mine: false, cat: '', pri: '', who: '', overdue: false, q: '', group: 'area', sort: 'priority' }, savedF);
  delete F.show;
  F.sec = secOf(F.sec).key;
  const saveF = () => prefs.set('tk', { sec: F.sec, mine: F.mine, cat: F.cat, pri: F.pri, who: F.who, overdue: F.overdue, group: F.group, sort: F.sort });
  // Filters tucked into "More filters"; the button shows how many differ from the defaults.
  const moreCount = () => [F.cat, F.who, F.overdue, F.group !== 'area', F.sort !== 'priority'].filter(Boolean).length;

  // Everything except the sub-section: used for the list and for the counts on each sub-section tab.
  function matchesFilters(t) {
    if (F.mine && !t.assignees.includes(S.me())) return false;
    if (F.cat && t.category !== F.cat) return false;
    if (F.pri && t.priority !== F.pri) return false;
    if (F.who === '-' ? t.assignees.length : F.who && !t.assignees.includes(F.who)) return false;
    if (F.overdue && !isOverdue(t)) return false;
    const r = roomOf(t);
    if (!A.areaOk({ areaId: (r && r.areaId) || t.areaId })) return false;
    if (F.q) {
      const hay = A.norm([t.number, t.title, t.description, r && A.roomCode(r), r && r.name, r && r.address, CAT[t.category], t.assignees.map(userName).join(' ')].join(' '));
      if (!A.norm(F.q).split(/\s+/).every((w) => hay.includes(w))) return false;
    }
    return true;
  }
  const matches = (t) => secOf(F.sec).test(t) && matchesFilters(t);
  const SORTS = {
    priority: (a, b) => priRank(a.priority) - priRank(b.priority) || (isOverdue(b) - isOverdue(a)) || String(a.dueDate || '9').localeCompare(String(b.dueDate || '9')) || (b.createdAt || 0) - (a.createdAt || 0),
    due: (a, b) => String(a.dueDate || '9').localeCompare(String(b.dueDate || '9')) || priRank(a.priority) - priRank(b.priority),
    newest: (a, b) => (b.createdAt || 0) - (a.createdAt || 0),
    updated: (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0),
    room: (a, b) => A.ticketRoom(a).localeCompare(A.ticketRoom(b), undefined, { numeric: true }),
  };
  const GROUPS = {
    none: () => '',
    area: (t) => (areaOf(t) || { name: 'No area' }).name,
    status: (t) => STATUS[t.status],
    assignee: (t) => (t.assignees.length ? t.assignees.map(userName).join(', ') : 'Unassigned'),
    category: (t) => CAT[t.category],
    room: (t) => A.roomLabel(roomOf(t)),
  };
  const legacyItems = () => S.state.locations.filter((l) => l.maint || (l.maintLog && l.maintLog.length));
  const visible = () => tickets().filter(matches).sort(SORTS[F.sort] || SORTS.priority);

  function badgeCount() {
    const mine = !S.can('viewAllTickets');
    return tickets().filter((t) => isActive(t) && (!mine || t.assignees.includes(S.me()))).length + S.state.locations.filter((l) => l.maint).length;
  }

  let viewSig = '';
  ext.renderMaint = function renderMaint() {
    const n = badgeCount();
    const badge = $('#maintBadge');
    badge.hidden = !n; badge.textContent = String(n);
    if (ui.view !== 'maintenance') { viewSig = ''; return; }
    const list = visible();
    const sig = JSON.stringify([F, [...(ui.areas || [])], S.role(), S.state.ticketsReady, list.map((t) => t.id + t.updatedAt + t.status), tickets().map((t) => t.status + t.roomId).join(), S.state.columns.length, S.state.areas.length, S.state.users.length, legacyItems().length, A.today(), S.state.locked]);
    if (sig === viewSig) return;
    viewSig = sig;
    renderHead(list);
    renderFilters();
    renderChips();
    renderList(list);
  };

  function renderHead(list) {
    const all = tickets().filter(isActive);
    const od = all.filter(isOverdue).length;
    $('#maintSub').textContent = S.role() === 'public'
      ? (S.state.locked ? 'Sign in to see tickets.' : 'Sign in to see and work on tickets.')
      : `${A.plural(all.length, 'open ticket')}${od ? ` · ${od} overdue` : ''} · showing ${list.length}`;
    fill($('#ticketActions'),
      S.can('export') && list.length ? btn('Export CSV', 'small ghost', () => exportCsv(list)) : null,
      S.can('createTicket') ? btn('+ New ticket', 'small primary', () => ticketForm(null, null)) : null);
    fill($('#routeToday'), ext.routeBanner ? ext.routeBanner() : null);
    // Old maintenance items waiting to be moved into tickets
    const legacy = legacyItems();
    const open = legacy.filter((l) => l.maint).length, fixed = legacy.reduce((n, l) => n + (l.maintLog || []).length, 0);
    fill($('#migrateBox'), legacy.length && S.role() === 'admin'
      ? h('div', { class: 'info-banner' },
        h('div', {}, h('b', { text: 'Old maintenance items' }), h('div', { text: `${A.plural(open, 'open item')} and ${A.plural(fixed, 'fixed item')} were saved before tickets existed. Move them into tickets so they get numbers, comments and history.` })),
        btn('Move into tickets', 'small primary', () => migrate()))
      : null);
  }

  function select(id, label, value, options, onchange) {
    const s = h('select', { id, 'aria-label': label, onchange: (e) => onchange(e.target.value) },
      options.map(([v, l]) => h('option', { value: v, text: l, selected: v === value ? true : null })));
    s.value = value;
    return s;
  }
  function renderFilters() {
    const box = $('#ticketFilters');
    if (S.role() === 'public') { fill(box); return; }
    const set = (k) => (v) => { F[k] = v; saveF(); ext.renderMaint(); };
    const search = h('input', { type: 'search', id: 'tkSearch', placeholder: 'Search code, room or problem', value: F.q, 'aria-label': 'Search tickets', dir: 'auto' });
    search.addEventListener('input', A.debounce(() => { F.q = search.value.trim(); ext.renderMaint(); }, 200));
    const keep = document.activeElement && document.activeElement.id;
    const base = tickets().filter(matchesFilters);
    const n = moreCount();
    fill(box,
      h('div', { class: 'tk-secs', role: 'tablist', 'aria-label': 'Ticket status' }, SECTIONS.map((s) => {
        const on = F.sec === s.key, c = base.filter(s.test).length;
        return h('button', { type: 'button', role: 'tab', id: 'tkSec-' + s.key, class: 'tk-sec sec-' + s.key + (on ? ' on' : ''), 'aria-selected': String(on), onclick: () => set('sec')(s.key) },
          h('span', { text: s.label }), h('span', { class: 'tk-sec-n', text: String(c) }));
      })),
      h('div', { class: 'tk-tools' },
        h('div', { class: 'tb-search tk-search' }, h('span', { html: A.ICON.search || '', style: 'display:contents' }), search),
        S.can('viewAllTickets') ? h('button', { type: 'button', class: 'chip-toggle', 'aria-pressed': String(F.mine), text: 'Assigned to me', onclick: () => set('mine')(!F.mine) }) : null,
        select('tkPri', 'Priority', F.pri, [['', 'Any priority'], ...Object.entries(A.PRI).map(([k, p]) => [k, p.label])], set('pri')),
        h('button', { type: 'button', id: 'tkMore', class: 'chip-toggle' + (n ? ' on' : ''), 'aria-haspopup': 'dialog', onclick: (e) => moreFilters(e.currentTarget) },
          A.ico('filter'), 'More filters', n ? h('span', { class: 'count-badge', text: String(n) }) : null)));
    if (keep) { const el = document.getElementById(keep); if (el && box.contains(el)) { el.focus(); if (el.type === 'search') el.setSelectionRange(el.value.length, el.value.length); } }
  }

  // The less-used filters live in one small panel.
  function moreFilters(anchor) {
    const set = (k) => (v) => { F[k] = v; saveF(); ext.renderMaint(); };
    const people = S.can('viewAllTickets') ? [['', 'Anyone'], ['-', 'Unassigned'], ...assignable().map((u) => [u.uid, u.name || u.username])] : null;
    const row = (label, el) => h('label', { class: 'mf-row' }, h('span', { text: label }), el);
    const od = h('input', { type: 'checkbox', checked: F.overdue, onchange: (e) => set('overdue')(e.target.checked) });
    A.openPopover(anchor, [
      h('div', { class: 'pop-head' }, h('b', { text: 'More filters' }),
        h('button', { type: 'button', class: 'link', text: 'Clear', onclick: () => { Object.assign(F, { cat: '', who: '', overdue: false, group: 'area', sort: 'priority' }); saveF(); A.closeMenu(true); ext.renderMaint(); } })),
      h('div', { class: 'mf-body' },
        row('Category', select('tkCat', 'Category', F.cat, [['', 'All categories'], ...S.CATEGORIES], set('cat'))),
        people ? row('Assignee', select('tkWho', 'Assignee', F.who, people, set('who'))) : null,
        row('Group by', select('tkGroup', 'Group by', F.group, [['area', 'Area'], ['status', 'Status'], ['assignee', 'Assignee'], ['category', 'Category'], ['room', 'Room'], ['none', 'No groups']], set('group'))),
        row('Sort by', select('tkSort', 'Sort by', F.sort, [['priority', 'Priority'], ['due', 'Due date'], ['newest', 'Newest'], ['updated', 'Last update'], ['room', 'Room code']], set('sort'))),
        h('label', { class: 'check' }, od, h('span', { text: 'Only overdue' }))),
    ], 'pop mf-pop');
  }

  function renderChips() {
    const nav = $('#maintChips');
    const count = (aid) => tickets().filter((t) => isActive(t) && ((roomOf(t) || {}).areaId || t.areaId) === aid).length;
    fill(nav,
      h('button', { type: 'button', class: 'chip' + (!ui.areas ? ' active' : ''), 'aria-pressed': String(!ui.areas), onclick: () => A.setAreas(null) }, 'All areas'),
      S.state.areas.map((a) => {
        const on = !!ui.areas && ui.areas.has(a.id), n = count(a.id);
        return h('button', { type: 'button', class: 'chip' + (on ? ' active' : ''), 'aria-pressed': String(on), onclick: () => A.toggleAreaChip(a.id) },
          h('span', { class: 'dot-c', style: `background:${A.safeColor(a.color)}` }), h('span', { text: a.name, dir: 'auto' }), n ? h('span', { class: 'chip-n', text: String(n) }) : null);
      }));
  }

  function card(t) {
    const r = roomOf(t), a = areaOf(t);
    const od = isOverdue(t);
    const code = r ? A.roomCode(r) : '';
    return h('button', { type: 'button', class: `mcard tcard ${t.priority}${od ? ' overdue' : ''}${isActive(t) ? '' : ' fixed'}`, onclick: () => openDetail(t.id), 'aria-label': `${A.ticketLabel(t)}, ${STATUS[t.status]}, ${t.number}` },
      h('div', { class: 'mcard-top' },
        h('div', { class: 't' },
          h('div', { class: 'tk-headline' },
            h('span', { class: 'room-code' + (code ? '' : ' no-code'), text: A.ticketRoom(t), dir: 'auto' }),
            h('span', { class: 'mcard-name', text: t.title, dir: 'auto' }))),
        h('div', { class: 'tchips' }, statusChip(t.status), priPill(t.priority), od ? overdueBadge() : null)),
      h('div', { class: 'mcard-sub' },
        h('span', { class: 'area-tag' }, a ? h('i', { style: `background:${A.safeColor(a.color)}` }) : null, h('span', { text: [code && r ? r.name : '', a ? a.name : ''].filter(Boolean).join(' · ') || (r ? '' : 'Deleted room'), dir: 'auto' })),
        h('span', { text: CAT[t.category] }),
        h('span', { text: t.assignees.length ? '→ ' + t.assignees.map(userName).join(', ') : 'Unassigned', dir: 'auto' })),
      h('div', { class: 'mcard-meta' },
        h('span', { class: 'tnum', text: t.number }),
        h('span', { text: [t.dueDate ? 'Due ' + fmtDay(t.dueDate) : '', t.plannedVisitDate ? 'Visit ' + fmtDay(t.plannedVisitDate) : '', t.requirements.length ? `${t.requirements.filter((x) => x.done).length}/${t.requirements.length} items` : '', 'Updated ' + fmtTime(t.updatedAt || t.createdAt)].filter(Boolean).join(' · ') })));
  }

  function renderList(list) {
    const box = $('#maintList');
    if (S.role() === 'public' || !S.state.ticketsReady) {
      fill(box, h('div', { class: 'maint-empty' }, h('h3', { text: S.state.ticketsReady ? 'Tickets are for team members' : 'Loading tickets…' }),
        S.state.ticketsReady ? h('p', { text: S.state.user ? 'Your account is waiting for an admin to give it a role.' : 'Sign in with your username to see and work on tickets.' }) : null,
        S.state.ticketsReady && !S.state.user ? btn('Sign in', 'primary', () => ext.accountClick()) : null));
      return;
    }
    if (!list.length) {
      const none = !tickets().length;
      const filtered = F.q || F.mine || F.pri || moreCount() || ui.areas;
      const sec = secOf(F.sec).label.toLowerCase();
      fill(box, h('div', { class: 'maint-empty' }, A.illus(A.ILLUS_OK),
        h('h3', { text: none ? 'No tickets yet' : filtered ? 'Nothing matches' : `No ${sec} tickets` }),
        h('p', { text: none ? (S.can('createTicket') ? 'Create a ticket from here, from a room’s menu in the Report, or from the map card.' : S.can('viewAllTickets') ? 'When someone reports a problem it will show up here.' : 'Tickets assigned to you will show up here.') : filtered ? 'Try another filter or area.' : 'Tickets show up here when they reach this status.' }),
        !none && filtered ? btn('Clear filters', 'tonal', () => { Object.assign(F, { mine: false, cat: '', pri: '', who: '', overdue: false, q: '', group: 'area', sort: 'priority' }); saveF(); A.setAreas(null); ext.renderMaint(); }) : null));
      return;
    }
    const groups = new Map();
    const key = GROUPS[F.group] || GROUPS.none;
    list.forEach((t) => { const k = key(t); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(t); });
    const keys = [...groups.keys()].sort((x, y) => x.localeCompare(y, undefined, { numeric: true }));
    fill(box, keys.map((k) => h('div', { class: 'tgroup' },
      k ? h('h2', { class: 'tgroup-h' }, h('span', { text: k, dir: 'auto' }), h('span', { class: 'n', text: String(groups.get(k).length) })) : null,
      groups.get(k).map(card))));
  }

  /* ------------------------------------------------------------------ */
  /*  Ticket form (new / edit)                                           */
  /* ------------------------------------------------------------------ */
  function reqEditor(list) {
    const rows = h('div', { class: 'req-edit' });
    const add = (r) => {
      const text = h('input', { type: 'text', value: r ? r.text : '', maxlength: '200', placeholder: 'e.g. Router 4G', 'aria-label': 'Item', dir: 'auto' });
      const qty = h('input', { type: 'number', value: r && r.qty != null ? String(r.qty) : '', min: '0', max: '9999', placeholder: 'Qty', 'aria-label': 'Quantity', class: 'qty' });
      const row = h('div', { class: 'req-row' }, text, qty, h('button', { type: 'button', class: 'icon-btn small', 'aria-label': 'Remove item', html: A.ICON.close, onclick: () => row.remove() }));
      row._done = !!(r && r.done);
      rows.append(row);
      return text;
    };
    (list || []).forEach(add);
    const wrap = h('div', { class: 'field' }, h('span', { class: 'label', text: 'Requirements (parts, tools)' }), rows,
      btn('+ Add item', 'small ghost', () => add(null).focus()));
    wrap.value = () => [...rows.children].map((row) => {
      const [t, q] = row.querySelectorAll('input');
      return { text: t.value.trim(), qty: q.value === '' ? null : Number(q.value), done: row._done };
    }).filter((r) => r.text);
    return wrap;
  }

  function roomSelect(current) {
    const s = h('select', { id: 'tkRoom', required: true },
      h('option', { value: '', text: 'Choose a room…' }),
      S.state.areas.map((a) => h('optgroup', { label: a.name },
        S.state.locations.filter((l) => l.areaId === a.id).map((l) => h('option', { value: l.id, text: A.roomLabel(l), selected: l.id === current ? true : null })))));
    s.value = current || '';
    return s;
  }

  function ticketForm(t, loc) {
    const isNew = !t;
    if (isNew && !S.can('createTicket')) return toast('Your role cannot create tickets.');
    const room = roomSelect(t ? t.roomId : loc ? loc.id : '');
    const title = h('input', { type: 'text', id: 'tkTitle', value: t ? t.title : '', maxlength: '120', placeholder: 'e.g. Router offline', dir: 'auto', required: true });
    const desc = h('textarea', { id: 'tkDesc', rows: '3', maxlength: '4000', placeholder: 'What is wrong, what is needed', dir: 'auto' }, t ? t.description : '');
    const cat = select('tkCatF', 'Category', t ? t.category : 'router', S.CATEGORIES, () => {});
    const pri = select('tkPriF', 'Priority', t ? t.priority : 'medium', Object.entries(A.PRI).map(([k, p]) => [k, p.label]), () => {});
    const due = h('input', { type: 'date', id: 'tkDue', value: t ? t.dueDate : '' });
    const visit = h('input', { type: 'date', id: 'tkVisit', value: t ? t.plannedVisitDate : '' });
    const canAssign = S.can('assignTicket');
    const chosen = new Set(t ? t.assignees : []);
    const people = h('div', { class: 'check-list', role: 'group', 'aria-label': 'Assignees' },
      assignable().length ? assignable().map((u) => h('label', { class: 'check' },
        h('input', { type: 'checkbox', value: u.uid, checked: chosen.has(u.uid), onchange: (e) => (e.target.checked ? chosen.add(u.uid) : chosen.delete(u.uid)) }),
        h('span', { text: u.name || u.username, dir: 'auto' }), roleChip(u.role)))
        : h('p', { class: 'muted', text: 'No technicians yet. An admin can add them in the Dashboard.' }));
    const reqs = reqEditor(t ? t.requirements : []);
    const err = errorBox();
    const save = async () => {
      if (!room.value) return showError(err, 'Choose the room.');
      if (!title.value.trim()) return showError(err, 'Give the ticket a short title.');
      if (due.value && visit.value && visit.value > due.value) return showError(err, 'The planned visit is after the due date.');
      const l = A.locById(room.value);
      const d = { roomId: room.value, areaId: l ? l.areaId : '', title: title.value, description: desc.value, category: cat.value, priority: pri.value, dueDate: due.value, plannedVisitDate: visit.value, requirements: reqs.value() };
      if (canAssign) d.assignees = [...chosen];
      try {
        if (isNew) {
          d.status = d.assignees && d.assignees.length ? 'assigned' : 'open';
          d.reportedOn = A.today();
          const id = await S.createTicket(d);
          closeSheet(); toast('Ticket created');
          // The new ticket reaches the list a moment after the server confirms it.
          let tries = 0;
          const waitOpen = () => { if (ticketById(id)) openDetail(id); else if (++tries < 20) setTimeout(waitOpen, 150); };
          if (id) waitOpen();
        } else {
          if (canAssign && t.status === 'open' && d.assignees.length) d.status = 'assigned';
          await S.updateTicket(t.id, d);
          closeSheet(); toast('Ticket saved'); openDetail(t.id);
        }
      } catch (e) { showError(err, writeError(e)); }
    };
    openSheet({
      title: isNew ? 'New ticket' : 'Edit ' + t.number,
      body: [field('Room', room), field('Title', title), field('Description', desc),
        h('div', { class: 'field-row' }, field('Category', cat), field('Priority', pri)),
        h('div', { class: 'field-row' }, field('Due date', due), field('Planned visit', visit)),
        canAssign ? h('div', { class: 'field' }, h('span', { class: 'label', text: 'Assign to' }), people) : null,
        reqs, err],
      actions: [btn('Cancel', 'ghost', () => (isNew ? closeSheet() : openDetail(t.id))), btn(isNew ? 'Create ticket' : 'Save', 'primary', null, 'submit')],
      onSubmit: save,
    });
    if (!isNew || loc) setTimeout(() => title.focus(), 60);
  }

  /* ------------------------------------------------------------------ */
  /*  Ticket detail                                                      */
  /* ------------------------------------------------------------------ */
  const D = { id: null, unsub: null, detail: { comments: [], events: [] }, boxes: null, sig: '' };
  function stopWatch() { if (D.unsub) D.unsub(); D.unsub = null; D.id = null; D.boxes = null; }

  function openDetail(id, { focusComment = false, visitAt = null } = {}) {
    const t = ticketById(id);
    if (!t) return toast('That ticket is not available to you.');
    stopWatch();
    D.id = id; D.sig = '';
    const boxes = { info: h('div', { class: 'tk-info' }), reqs: h('div', { class: 'tk-reqs' }), status: h('div', { class: 'tk-status' }), timeline: h('ol', { class: 'timeline', 'aria-label': 'History and comments' }), form: h('div', { class: 'tk-form' }) };
    D.boxes = boxes;
    openSheet({
      title: A.ticketLabel(t),
      body: [boxes.info, boxes.reqs, boxes.status, h('h3', { class: 'tk-h', text: 'Timeline' }), boxes.timeline, boxes.form],
      actions: [
        h('button', { type: 'button', class: 'btn ghost', onclick: () => printTicket(D.id) }, ico('print'), 'Print'),
        S.ticketRights(t).edit ? btn('Edit', 'ghost', () => ticketForm(ticketById(D.id), null)) : null,
        btn('Close', 'primary', () => { stopWatch(); closeSheet(); })],
    });
    paintDetail();
    boxes.form.append(commentForm(t, visitAt));
    D.unsub = S.watchTicket(id, (d) => {
      if (!D.boxes || D.id !== id || !D.boxes.timeline.isConnected || $('#sheet').hidden) { stopWatch(); return; }
      D.detail = d; paintTimeline();
    });
    if (focusComment) setTimeout(() => { const ta = boxes.form.querySelector('textarea'); if (ta) { ta.scrollIntoView({ block: 'center' }); ta.focus(); } }, 120);
  }

  function paintDetail() {
    const t = ticketById(D.id);
    if (!t || !D.boxes) return;
    const sig = JSON.stringify([t, S.role(), S.state.users.length]);
    if (sig === D.sig) return;
    D.sig = sig;
    const r = roomOf(t), a = areaOf(t), rights = S.ticketRights(t);
    const row = (label, value, node) => (value || node ? h('div', { class: 'kv' }, h('span', { class: 'k', text: label }), node || h('span', { class: 'v', text: value, dir: 'auto' })) : null);
    fill(D.boxes.info,
      h('div', { class: 'tchips' }, h('span', { class: 'tnum', text: t.number }), statusChip(t.status), priPill(t.priority), isOverdue(t) ? overdueBadge() : null, h('span', { class: 'st', text: CAT[t.category] })),
      r ? h('div', { class: 'tk-room' },
        h('button', { type: 'button', class: 'link', text: A.roomLabel(r) + (a ? ' · ' + a.name : ''), onclick: () => { stopWatch(); closeSheet(); A.hasPoint(r) ? A.showOnMap(r.id) : A.showInReport(r.id); } }),
        r.address ? h('span', { class: 'muted', text: r.address, dir: 'auto' }) : null) : h('div', { class: 'muted', text: 'Room deleted' }),
      t.description ? h('p', { class: 'tk-desc', text: t.description, dir: 'auto' }) : null,
      h('div', { class: 'kvs' },
        row('Assigned to', t.assignees.length ? t.assignees.map(userName).join(', ') : 'Nobody yet'),
        row('Due', t.dueDate ? fmtDay(t.dueDate) + (isOverdue(t) ? ' (overdue)' : '') : ''),
        row('Planned visit', fmtDay(t.plannedVisitDate)),
        row('Reported', t.reportedOn ? fmtDay(t.reportedOn) : fmtTime(t.createdAt)),
        row('Created by', t.createdBy ? userName(t.createdBy) : ''),
        row('Closed', t.closedAt ? fmtTime(t.closedAt) + (t.closedBy ? ' by ' + userName(t.closedBy) : '') : ''),
        t.migratedFrom ? row('Note', 'Moved from the old maintenance list') : null));
    // Requirements checklist
    fill(D.boxes.reqs, t.requirements.length ? [h('h3', { class: 'tk-h', text: `Requirements · ${t.requirements.filter((x) => x.done).length}/${t.requirements.length}` }),
      h('div', { class: 'check-list' }, t.requirements.map((q, i) => h('label', { class: 'check' + (q.done ? ' done' : '') },
        h('input', { type: 'checkbox', checked: q.done, disabled: !rights.requirements || CLOSED.includes(t.status) ? true : null, onchange: (e) => toggleReq(t.id, i, e.target.checked) }),
        h('span', { text: q.text + (q.qty != null ? ` × ${q.qty}` : ''), dir: 'auto' }))))] : null);
    // Status buttons for what this role may do
    fill(D.boxes.status, rights.statuses.length ? [h('h3', { class: 'tk-h', text: 'Change status' }),
      h('div', { class: 'status-btns' }, rights.statuses.map((s) => h('button', { type: 'button', class: 'btn small st-btn st-' + s, onclick: () => changeStatus(t.id, s) }, STATUS[s])))] : null);
  }

  async function toggleReq(id, i, done) {
    const t = ticketById(id); if (!t) return;
    const reqs = t.requirements.map((q, j) => (j === i ? { ...q, done } : q));
    try { await S.updateTicket(id, { requirements: reqs }); } catch (e) { toast(writeError(e)); D.sig = ''; paintDetail(); }
  }

  async function changeStatus(id, to) {
    const t = ticketById(id); if (!t) return;
    if (CLOSED.includes(to) || to === 'done') {
      const ok = await confirmSheet({ title: `Mark ${t.number} as ${STATUS[to]}?`, message: to === 'done' ? 'A supervisor will check it and close it.' : to === 'closed' ? 'The room no longer counts as needing work.' : 'The ticket is cancelled and no longer counts as open.', confirmLabel: STATUS[to], danger: to === 'cancelled' });
      if (!ok) { openDetail(id); return; }
    }
    try { await S.updateTicket(id, { status: to }); toast(`${t.number}: ${STATUS[to]}`); }
    catch (e) { toast(writeError(e)); }
    if ($('#sheet').hidden || D.id !== id) openDetail(id); else { D.sig = ''; paintDetail(); }
  }

  function paintTimeline() {
    if (!D.boxes) return;
    const t = ticketById(D.id);
    const items = [
      ...D.detail.events.map((e) => ({ kind: 'event', at: e.at || 0, e })),
      ...D.detail.comments.map((c) => ({ kind: 'comment', at: c.createdAt || Date.now(), c })),
    ].sort((x, y) => (Math.abs(x.at - y.at) < 2000 && x.kind !== y.kind ? (x.kind === 'event' ? -1 : 1) : x.at - y.at));
    if (!items.length) { fill(D.boxes.timeline, h('li', { class: 'tl-empty', text: 'No history yet.' })); return; }
    fill(D.boxes.timeline, items.map((it) => (it.kind === 'event' ? eventItem(it.e) : commentItem(t, it.c))));
  }
  function eventItem(e) {
    return h('li', { class: 'tl-event' },
      h('span', { class: 'tl-dot' }),
      h('span', { text: e.from ? `${e.byName || userName(e.by)} changed status ` : `${e.byName || userName(e.by)} created the ticket as ` }),
      e.from ? statusChip(e.from) : null, e.from ? h('span', { text: ' → ' }) : null, statusChip(e.to),
      h('time', { class: 'tl-time', text: fmtTime(e.at) }));
  }
  function commentItem(t, c) {
    if (c.hidden) return h('li', { class: 'tl-comment hidden-c' }, h('span', { class: 'muted', text: `Comment by ${c.authorName || 'a user'} was hidden by an admin.` }), h('time', { class: 'tl-time', text: fmtTime(c.createdAt) }));
    const mine = c.authorUid === S.me();
    const canEditC = mine && c.createdAt && Date.now() - c.createdAt < S.COMMENT_EDIT_MS;
    const body = h('div', { class: 'tl-text', text: c.text, dir: 'auto' });
    const li = h('li', { class: 'tl-comment' },
      h('div', { class: 'tl-head' },
        h('b', { text: c.authorName || userName(c.authorUid), dir: 'auto' }), c.authorRole ? roleChip(c.authorRole) : null,
        h('time', { class: 'tl-time', text: fmtTime(c.createdAt) + (c.editedAt ? ' · edited' : '') })),
      c.visitAt && Math.abs(c.visitAt - (c.createdAt || 0)) > 5 * 60 * 1000 ? h('div', { class: 'tl-visit', text: 'Visit: ' + fmtTime(c.visitAt) }) : null,
      c.status ? h('div', { class: 'tl-st' }, h('span', { text: 'Status ' }), statusChip(c.status.from), h('span', { text: ' → ' }), statusChip(c.status.to)) : null,
      c.text ? body : null,
      c.ticked.length ? h('ul', { class: 'tl-ticks' }, c.ticked.map((x) => h('li', { text: '✓ ' + x, dir: 'auto' }))) : null,
      c.gps ? h('a', { class: 'tl-gps', href: `https://www.google.com/maps/search/?api=1&query=${c.gps.lat},${c.gps.lng}`, target: '_blank', rel: 'noopener' }, ico('gps'), `I was here${c.gps.acc ? ` (±${Math.round(c.gps.acc)} m)` : ''}`) : null,
      canEditC || S.role() === 'admin' ? h('div', { class: 'tl-actions' },
        canEditC ? btn('Edit', 'small ghost', () => editComment(t, c, li)) : null,
        S.role() === 'admin' ? btn('Hide', 'small ghost danger', () => hideComment(t, c)) : null) : null);
    return li;
  }
  function editComment(t, c, li) {
    const ta = h('textarea', { rows: '3', maxlength: '4000', dir: 'auto', 'aria-label': 'Edit comment' }, c.text);
    const box = h('div', { class: 'tl-editbox' }, ta, h('div', { class: 'row' },
      btn('Cancel', 'small ghost', () => paintTimeline()),
      btn('Save', 'small primary', async () => {
        if (!ta.value.trim()) return toast('A comment cannot be empty.');
        try { await S.editComment(t.id, c.id, ta.value); toast('Comment edited'); }
        catch (e) { toast(e.code === 'permission-denied' ? 'Comments can only be edited by their author within 15 minutes.' : writeError(e)); paintTimeline(); }
      })));
    li.replaceChildren(box); ta.focus();
  }
  async function hideComment(t, c) {
    const ok = await confirmSheet({ title: 'Hide this comment?', message: 'Its text is removed for everyone. A note stays in the timeline saying an admin hid it.', confirmLabel: 'Hide comment' });
    if (ok) { try { await S.hideComment(t.id, c.id); toast('Comment hidden'); } catch (e) { toast(writeError(e)); } }
    openDetail(t.id);
  }

  function commentForm(t, visitAt) {
    const rights = S.ticketRights(t);
    if (!rights.comment) return h('p', { class: 'muted', text: S.role() === 'public' ? 'Sign in to comment.' : 'Your role cannot comment on this ticket.' });
    const text = h('textarea', { id: 'cText', rows: '3', maxlength: '4000', placeholder: 'What did you find or do?', dir: 'auto' });
    const when = h('input', { type: 'datetime-local', id: 'cVisit', value: localInput(visitAt), max: localInput(Date.now() + 3600e3) });
    const status = select('cStatus', 'Status after this visit', '', [['', `Keep (${STATUS[t.status]})`], ...rights.statuses.map((s) => [s, STATUS[s]])], () => {});
    const open = t.requirements.map((q, i) => ({ q, i })).filter((x) => !x.q.done);
    const ticks = new Set();
    const tickBox = open.length && rights.requirements ? h('div', { class: 'field' }, h('span', { class: 'label', text: 'Work done (tick what you fitted or finished)' }),
      h('div', { class: 'check-list' }, open.map(({ q, i }) => h('label', { class: 'check' },
        h('input', { type: 'checkbox', onchange: (e) => (e.target.checked ? ticks.add(i) : ticks.delete(i)) }),
        h('span', { text: q.text + (q.qty != null ? ` × ${q.qty}` : ''), dir: 'auto' }))))) : null;
    let gps = null;
    const gpsBtn = h('button', { type: 'button', class: 'btn small ghost', onclick: async () => {
      gpsBtn.disabled = true; gpsBtn.lastChild.textContent = 'Getting location…';
      try {
        const p = await new Promise((res, rej) => navigator.geolocation ? navigator.geolocation.getCurrentPosition(res, rej, { enableHighAccuracy: true, timeout: 15000 }) : rej(new Error('no gps')));
        gps = { lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6), acc: Math.round(p.coords.accuracy) };
        gpsBtn.lastChild.textContent = `Location added (±${gps.acc} m)`; gpsBtn.classList.add('on');
      } catch (e) { gpsBtn.lastChild.textContent = 'I was here (GPS)'; toast('Could not get your location.'); }
      gpsBtn.disabled = false;
    } }, ico('gps'), h('span', { text: 'I was here (GPS)' }));
    const err = errorBox();
    const send = btn('Add comment', 'primary', async () => {
      const cur = ticketById(t.id) || t;
      if (!text.value.trim() && !status.value && !ticks.size) return showError(err, 'Write a comment, tick an item or pick a status.');
      const v = when.value ? new Date(when.value).getTime() : Date.now();
      if (v > Date.now() + 3600e3) return showError(err, 'The visit time is in the future.');
      const reqs = ticks.size ? cur.requirements.map((q, i) => (ticks.has(i) ? { ...q, done: true } : q)) : null;
      send.disabled = true;
      try {
        await S.addComment(t.id, { text: text.value.trim(), visitAt: v, status: status.value || null, requirements: reqs, ticked: [...ticks].map((i) => cur.requirements[i].text), gps });
        toast('Comment added');
        openDetail(t.id);
      } catch (e) { showError(err, writeError(e)); send.disabled = false; }
    });
    return h('div', { class: 'comment-form' },
      h('h3', { class: 'tk-h', text: 'Add a comment' }),
      field('Comment', text),
      h('div', { class: 'field-row' }, field('Visit time', when), rights.statuses.length ? field('Status', status) : null),
      tickBox, h('div', { class: 'row' }, gpsBtn), err, h('div', { class: 'row end' }, send));
  }

  ext.onState = function onState() {
    if (D.id && D.boxes && !$('#sheet').hidden && D.boxes.info.isConnected) {
      if (!ticketById(D.id)) { stopWatch(); closeSheet(); toast('That ticket is no longer available to you.'); return; }
      paintDetail();
    } else if (D.id && $('#sheet').hidden) stopWatch();
    if (ext.onStateRoute) ext.onStateRoute();
    if (ext.onStateTeam) ext.onStateTeam();
  };

  /* ------------------------------------------------------------------ */
  /*  Room links: report row menu, maintenance cell, map card            */
  /* ------------------------------------------------------------------ */
  ext.newTicket = (loc) => ticketForm(null, loc);
  ext.roomTicketsMenu = (loc, anchor) => {
    const open = ext.openTickets(loc.id);
    const closed = tickets().filter((t) => t.roomId === loc.id && !isActive(t)).length;
    openMenu(anchor, [
      { title: A.roomLabel(loc) },
      ...open.map((t) => ({ label: `${A.ticketLabel(t)} (${STATUS[t.status]})`, onclick: () => openDetail(t.id) })),
      loc.maint ? { label: 'Old item: ' + loc.maint.issue, disabled: true, onclick: () => {} } : null,
      !open.length && !loc.maint ? { label: 'No open tickets', disabled: true, onclick: () => {} } : null,
      '-',
      S.can('createTicket') ? { label: 'New ticket…', onclick: () => ticketForm(null, loc) } : null,
      open.length + closed ? { label: `All tickets for this room (${open.length + closed})`, onclick: () => { F.q = A.roomCode(loc) || loc.name; F.sec = open.length ? 'open' : (SECTIONS.find((s) => tickets().some((t) => t.roomId === loc.id && s.test(t))) || SECTIONS[0]).key; saveF(); A.setView('maintenance'); ext.renderMaint(); } } : null,
    ]);
  };
  ext.placeSection = (loc) => {
    const open = ext.openTickets(loc.id).sort(SORTS.priority);
    if (!open.length && !loc.maint) return null;
    return h('div', { class: 'maint-banner', role: 'status' },
      h('div', { class: 'mb-top' }, ico('ticket', 'width:18px'), `Open tickets (${open.length + (loc.maint ? 1 : 0)})`),
      open.map((t) => h('button', { type: 'button', class: 'mb-ticket', onclick: () => openDetail(t.id) },
        h('span', { class: 'room-code', text: A.ticketRoom(t), dir: 'auto' }), h('span', { class: 'mb-title', text: t.title, dir: 'auto' }), h('span', { class: 'tnum', text: t.number }), statusChip(t.status), priPill(t.priority), isOverdue(t) ? overdueBadge() : null)),
      loc.maint ? h('div', { class: 'mb-issue', text: 'Old item (not yet moved into tickets): ' + loc.maint.issue, dir: 'auto' }) : null);
  };

  /* ------------------------------------------------------------------ */
  /*  Print (ticket, and the visit report from route.js)                 */
  /* ------------------------------------------------------------------ */
  function sigBlock(uid, label) {
    const u = userById(uid);
    return h('div', { class: 'p-sig' },
      u && u.signature ? h('img', { src: u.signature, alt: 'Signature of ' + (u.name || u.username) }) : h('div', { class: 'p-sig-line' }),
      h('div', { text: `${label}: ${u ? u.name || u.username : userName(uid)}${u && u.title ? ' · ' + u.title : ''}` }));
  }
  function printNodes(title, nodes) {
    const area = $('#printArea');
    fill(area, h('header', { class: 'p-head' }, h('b', { text: 'DMZ Projects' }), h('span', { text: title }), h('span', { text: 'Printed ' + fmtTime(Date.now()) })), nodes);
    document.body.classList.add('printing');
    const done = () => { document.body.classList.remove('printing'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    setTimeout(() => { window.print(); setTimeout(done, 1000); }, 50);
  }
  A.printNodes = printNodes;
  A.sigBlock = sigBlock;
  async function printTicket(id) {
    const t = ticketById(id); if (!t) return;
    const r = roomOf(t), a = areaOf(t);
    const comments = D.id === id ? D.detail.comments : ((await S.commentsForTickets([id]))[id] || []);
    const kv = (k, v) => (v ? h('tr', {}, h('th', { text: k }), h('td', { text: v, dir: 'auto' })) : null);
    const signers = [...new Set([...t.assignees, ...(t.closedBy ? [t.closedBy] : [])])];
    printNodes(t.number, [
      h('h1', { text: A.ticketLabel(t), dir: 'auto' }),
      h('table', { class: 'p-kv' },
        kv('Ticket', t.number), kv('Room code', r && A.roomCode(r)), kv('Room', r ? r.name : 'Deleted room'), kv('Area', a ? a.name : ''), kv('Written location', r && r.address),
        kv('Coordinates', r && A.hasPoint(r) ? `${A.fmt(r.lat)}, ${A.fmt(r.lng)}` : ''),
        kv('Category', CAT[t.category]), kv('Priority', A.PRI[t.priority].label), kv('Status', STATUS[t.status]),
        kv('Assigned to', t.assignees.map(userName).join(', ')), kv('Due', fmtDay(t.dueDate)), kv('Planned visit', fmtDay(t.plannedVisitDate)),
        kv('Created', fmtTime(t.createdAt)), kv('Closed', t.closedAt ? fmtTime(t.closedAt) + (t.closedBy ? ' by ' + userName(t.closedBy) : '') : '')),
      t.description ? h('p', { class: 'p-desc', text: t.description, dir: 'auto' }) : null,
      t.requirements.length ? [h('h2', { text: 'Requirements' }), h('ul', { class: 'p-reqs' }, t.requirements.map((q) => h('li', { text: `${q.done ? '☑' : '☐'} ${q.text}${q.qty != null ? ' × ' + q.qty : ''}`, dir: 'auto' })))] : null,
      h('h2', { text: 'Comments' }),
      comments.filter((c) => !c.hidden).length ? h('ol', { class: 'p-comments' }, comments.filter((c) => !c.hidden).map((c) => h('li', {},
        h('div', { class: 'p-c-head', text: `${c.authorName} · ${fmtTime(c.visitAt || c.createdAt)}${c.status ? ` · ${STATUS[c.status.from] || ''} → ${STATUS[c.status.to]}` : ''}` }),
        c.text ? h('div', { text: c.text, dir: 'auto' }) : null,
        c.ticked.length ? h('div', { text: 'Done: ' + c.ticked.join(', '), dir: 'auto' }) : null))) : h('p', { text: 'No comments.' }),
      CLOSED.includes(t.status) || t.status === 'done' ? h('div', { class: 'p-sigs' }, signers.map((u) => sigBlock(u, u === t.closedBy ? 'Closed by' : 'Technician'))) : null,
    ]);
  }

  /* ------------------------------------------------------------------ */
  /*  CSV export                                                         */
  /* ------------------------------------------------------------------ */
  function exportCsv(list) {
    if (!S.can('export')) return toast('Your role cannot export.');
    const safe = (v) => { const s = String(v == null ? '' : v); return /^[=+@\t\r]/.test(s) || /^-[^\d.]/.test(s) ? "'" + s : s; };
    const esc = (v) => { const s = safe(v); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const head = ['Room code', 'Problem', 'Ticket', 'Room', 'Area', 'Category', 'Priority', 'Status', 'Overdue', 'Assigned to', 'Due date', 'Planned visit', 'Requirements', 'Created', 'Updated', 'Closed', 'Description'];
    const rows = list.map((t) => { const r = roomOf(t), a = areaOf(t); return [r ? A.roomCode(r) : '', t.title, t.number, r ? r.name : '', a ? a.name : '', CAT[t.category], A.PRI[t.priority].label, STATUS[t.status], isOverdue(t) ? 'yes' : '', t.assignees.map(userName).join('; '), t.dueDate, t.plannedVisitDate, t.requirements.map((q) => `${q.done ? '[x]' : '[ ]'} ${q.text}${q.qty != null ? ' x' + q.qty : ''}`).join('; '), fmtTime(t.createdAt), fmtTime(t.updatedAt), fmtTime(t.closedAt), t.description]; });
    const csv = '﻿' + [head, ...rows].map((r) => r.map(esc).join(',')).join('\r\n');
    A.download(`dmz-tickets-${A.today()}.csv`, new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  }

  /* ------------------------------------------------------------------ */
  /*  One-time move of old maint / maintLog into tickets                 */
  /* ------------------------------------------------------------------ */
  async function migrate() {
    const legacy = legacyItems();
    const plan = [];
    for (const l of legacy) {
      const base = { roomId: l.id, areaId: l.areaId, category: 'other' };
      if (l.maint) plan.push({ ticket: { ...base, title: l.maint.issue.split('\n')[0].slice(0, 120), description: [l.maint.issue, l.maint.notes].filter(Boolean).join('\n\n'), priority: l.maint.priority, status: 'open', reportedOn: l.maint.since, migratedFrom: 'maint' }, closed: false });
      for (const e of l.maintLog || []) {
        plan.push({
          ticket: { ...base, title: String(e.issue || 'Maintenance').split('\n')[0].slice(0, 120), description: [e.issue, e.notes].filter(Boolean).join('\n\n'), priority: e.priority, status: 'closed', reportedOn: e.since, migratedFrom: 'maintLog' },
          closed: true,
          comment: { text: e.fix || 'Fixed (moved from the old maintenance list).', visitAt: e.fixedOn ? new Date(e.fixedOn + 'T12:00:00').getTime() : Date.now() },
        });
      }
    }
    if (!plan.length) return;
    const open = plan.filter((p) => !p.closed).length;
    const ok = await confirmSheet({
      title: 'Move old maintenance into tickets?',
      message: `This creates ${A.plural(plan.length, 'ticket')} (${open} open, ${plan.length - open} closed with the fix as a comment) for ${A.plural(legacy.length, 'room')}. The old fields are cleared only after every ticket is saved.`,
      confirmLabel: 'Move into tickets', danger: false,
    });
    if (!ok) return;
    toast('Moving items into tickets…');
    try { await S.migrateMaint(plan); toast(`Moved ${A.plural(plan.length, 'item')} into tickets`); }
    catch (e) { toast('Move stopped: ' + writeError(e) + ' Nothing old was deleted.'); }
  }

  A.openTicket = openDetail;
  A.ticketForm = ticketForm;
  A.isOverdue = isOverdue;
  A.fmtTime = fmtTime;
  A.fmtDay = fmtDay;
  A.userName = userName;
  A.statusChip = statusChip;
  A.priPill = priPill;
  A.roleChip = roleChip;
  A.localInput = localInput;
})();
