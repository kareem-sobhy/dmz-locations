/* DMZ Projects — people
 * Login screen (username + password, Google as a second option), forced password change,
 * avatar menu, My profile with a signature pad, and the admin Dashboard
 * (users, permissions matrix, app settings). Passwords only ever go to Firebase Auth.
 */
(function () {
  'use strict';
  const A = window.App, S = window.Store;
  const { h, fill, ico, btn, field, errorBox, showError, openSheet, closeSheet, confirmSheet, openMenu, openPopover, closeMenu, toast, writeError, prefs, ui, ext } = A;
  const $ = (s) => document.querySelector(s);
  const roleChip = (r) => h('span', { class: 'role-chip role-' + r, text: S.ROLE_LABEL[r] || r });
  const fmtTime = (ms) => (A.fmtTime ? A.fmtTime(ms) : ms ? new Date(ms).toLocaleString() : '');
  const isPasswordUser = () => !!S.state.user && S.state.user.provider === 'password';

  const AUTH_MSG = {
    'auth/invalid-credential': 'Wrong username or password.',
    'auth/invalid-login-credentials': 'Wrong username or password.',
    'auth/wrong-password': 'Wrong username or password.',
    'auth/user-not-found': 'Wrong username or password.',
    'auth/invalid-email': 'Wrong username or password.',
    'auth/missing-password': 'Enter your password.',
    'auth/too-many-requests': 'Too many tries. Wait a few minutes, then try again.',
    'auth/network-request-failed': 'No connection. Check your signal and try again.',
    'auth/user-disabled': 'This account is switched off. Ask an admin.',
    'app/disabled': 'This account is switched off. Ask an admin.',
    'auth/operation-not-allowed': 'Username sign-in is not turned on yet. An admin must enable Email/Password in Firebase (see README).',
    'auth/weak-password': 'Choose a stronger password: at least 8 characters.',
    'auth/requires-recent-login': 'For safety, sign out and sign in again, then change the password.',
    'auth/popup-blocked': 'The browser blocked the Google window. Allow pop-ups and try again.',
    'auth/unauthorized-domain': 'Google sign-in is not allowed on this web address yet.',
    'app/username-taken': 'That username is already used.',
    'app/bad-username': 'Usernames use 3–30 lowercase letters, numbers, dots, dashes or underscores.',
  };
  const authMsg = (e) => AUTH_MSG[e && e.code] || (e && e.code === 'permission-denied' ? 'Your role is not allowed to do that.' : 'Something went wrong: ' + ((e && (e.message || e.code)) || 'unknown error'));

  function pwInput(id, placeholder, autocomplete) {
    const inp = h('input', { type: 'password', id, placeholder: placeholder || '', autocomplete: autocomplete || 'current-password', maxlength: '128', spellcheck: 'false' });
    const eye = h('button', { type: 'button', class: 'pw-eye', 'aria-label': 'Show password', 'aria-pressed': 'false', text: 'Show', onclick: () => {
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      eye.textContent = show ? 'Hide' : 'Show';
      eye.setAttribute('aria-pressed', String(show)); eye.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      inp.focus();
    } });
    const wrap = h('div', { class: 'pw-wrap' }, inp, eye);
    wrap.input = inp; wrap.id = id + 'Wrap';
    return wrap;
  }
  const pwField = (label, w) => h('div', { class: 'field' }, h('label', { for: w.input.id, text: label }), w);
  // Readable temporary password: no look-alike characters.
  function genPassword() {
    const c = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const a = new Uint32Array(10); crypto.getRandomValues(a);
    return [...a].map((x) => c[x % c.length]).join('');
  }

  /* ------------------------------------------------------------------ */
  /*  Login overlay and gate                                             */
  /* ------------------------------------------------------------------ */
  const overlay = () => $('#loginOverlay');
  let loginOpen = false, gateMode = '';
  function showLogin({ required = false } = {}) {
    closeMenu(); if (!$('#sheet').hidden) closeSheet();
    loginOpen = true; gateMode = 'login';
    const user = h('input', { type: 'text', id: 'loginUser', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', maxlength: '30', placeholder: 'e.g. ahmed.t', value: prefs.get('lastUser', '') || '' });
    const pw = pwInput('loginPw', '', 'current-password');
    const remember = h('input', { type: 'checkbox', id: 'loginRemember', checked: prefs.get('remember', true) !== false });
    const err = h('div', { class: 'login-err', role: 'alert', hidden: true });
    const go = h('button', { type: 'submit', class: 'btn primary block' }, 'Sign in');
    const fail = (e) => { err.hidden = false; err.textContent = authMsg(e); go.disabled = false; go.textContent = 'Sign in'; };
    const form = h('form', { class: 'login-card', novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      const u = user.value.trim().toLowerCase();
      if (!u) { fail({ message: 'Enter your username.' }); err.textContent = 'Enter your username.'; return user.focus(); }
      if (!pw.input.value && S.mode !== 'local') { err.hidden = false; err.textContent = 'Enter your password.'; return pw.input.focus(); }
      err.hidden = true; go.disabled = true; go.textContent = 'Signing in…';
      try {
        await S.signInUsername(u, pw.input.value, remember.checked);
        prefs.set('lastUser', remember.checked ? u : ''); prefs.set('remember', remember.checked);
        pw.input.value = '';
        if (gateMode === 'login') hideLogin(); gate();
      } catch (ex) { fail(ex); pw.input.select(); }
    } },
    h('div', { class: 'login-brand' }, h('img', { src: 'icons/icon.svg', alt: '', width: '44', height: '44' }), h('div', {}, h('h1', { text: 'DMZ Projects' }), h('p', { class: 'muted', text: 'Sign in with the username your admin gave you.' }))),
    S.mode === 'local' ? h('p', { class: 'demo-note', text: 'Demo mode: any password works. Try the username “admin”, or one you created in the Dashboard.' }) : null,
    field('Username', user), pwField('Password', pw),
    h('label', { class: 'check' }, remember, h('span', { text: 'Remember me on this device' })),
    err, go,
    h('div', { class: 'login-or' }, h('span', { text: 'or' })),
    h('button', { type: 'button', class: 'btn block', onclick: async () => {
      err.hidden = true;
      try { await S.signInGoogle(); if (gateMode === 'login' && S.state.user) hideLogin(); gate(); } catch (ex) { fail(ex); }
    } }, h('span', { class: 'g-logo', 'aria-hidden': 'true', text: 'G' }), 'Sign in with Google'),
    !required ? h('button', { type: 'button', class: 'btn ghost block', text: S.state.app.publicView !== false ? 'Continue without signing in' : 'Cancel', onclick: () => hideLogin() }) : null,
    h('p', { class: 'muted small', text: 'Forgot your password? Ask an admin to set a temporary one.' }));
    fill(overlay(), form);
    overlay().hidden = false;
    document.body.classList.add('gated');
    setTimeout(() => (user.value ? pw.input : user).focus(), 50);
  }
  function hideLogin() {
    loginOpen = false; gateMode = '';
    overlay().hidden = true; fill(overlay());
    document.body.classList.remove('gated');
  }

  // Shown right after signing in with a temporary password; nothing else is usable until it is changed.
  function showForcedChange() {
    gateMode = 'force'; loginOpen = true;
    const a = pwInput('fpNew', 'At least 8 characters', 'new-password');
    const b = pwInput('fpAgain', '', 'new-password');
    const err = h('div', { class: 'login-err', role: 'alert', hidden: true });
    const go = h('button', { type: 'submit', class: 'btn primary block' }, 'Save new password');
    const form = h('form', { class: 'login-card', novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      const p = a.input.value;
      const bad = p.length < 8 ? 'Use at least 8 characters.' : p !== b.input.value ? 'The two passwords are different.' : '';
      if (bad) { err.hidden = false; err.textContent = bad; return; }
      go.disabled = true; err.hidden = true;
      try { await S.changePassword('', p, true); a.input.value = b.input.value = ''; hideLogin(); toast('Password changed'); }
      catch (ex) {
        go.disabled = false; err.hidden = false; err.textContent = authMsg(ex);
        if (ex.code === 'auth/requires-recent-login') { await S.signOut(); showLogin({ required: true }); }
      }
    } },
    h('div', { class: 'login-brand' }, h('img', { src: 'icons/icon.svg', alt: '', width: '44', height: '44' }), h('div', {}, h('h1', { text: 'Choose your password' }), h('p', { class: 'muted', text: `Hi ${S.myName()}. You signed in with a temporary password. Pick your own to continue.` }))),
    pwField('New password', a), pwField('New password again', b), err, go,
    h('button', { type: 'button', class: 'btn ghost block', text: 'Sign out', onclick: async () => { hideLogin(); await S.signOut(); gate(); } }));
    fill(overlay(), form); overlay().hidden = false; document.body.classList.add('gated');
    setTimeout(() => a.input.focus(), 50);
  }

  function gate() {
    const st = S.state;
    if (!st.ready) return;
    const mustChange = !!st.user && st.profile && st.profile.mustChangePassword && st.profile.active;
    if (mustChange) { if (gateMode !== 'force') showForcedChange(); return; }
    if (gateMode === 'force') hideLogin();
    const needLogin = !st.user && st.app.publicView === false;
    if (needLogin && gateMode !== 'login') showLogin({ required: true });
    if (st.user && gateMode === 'login') hideLogin();
  }

  /* ------------------------------------------------------------------ */
  /*  Avatar menu                                                        */
  /* ------------------------------------------------------------------ */
  ext.accountClick = (anchor) => {
    anchor = anchor || $('#btnAccount');
    const u = S.state.user, p = S.state.profile;
    if (!u) { showLogin(); return; }
    const r = S.role();
    const status = !p ? 'Loading your profile…' : p.replacedBy ? 'This account was replaced. Sign in with your username again.' : !p.active ? 'Waiting for an admin to give you a role.' : '';
    openPopover(anchor, [
      h('div', { class: 'acct-head' },
        h('div', { class: 'acct-av', text: (S.myName() || '?').trim().charAt(0).toUpperCase() }),
        h('div', { class: 'acct-t' },
          h('b', { text: S.myName(), dir: 'auto' }),
          h('span', { class: 'muted', text: p && p.username ? '@' + p.username : u.email || '' }),
          h('span', {}, roleChip(r), S.mode === 'local' ? h('span', { class: 'role-chip', text: 'Demo' }) : null))),
      status ? h('p', { class: 'acct-note', text: status }) : null,
      p && p.signature ? h('div', { class: 'acct-sig' }, h('img', { src: p.signature, alt: 'Your signature' })) : null,
      h('hr'),
      menuBtn('user', 'My profile and signature', () => profileSheet()),
      isPasswordUser() || S.mode === 'local' ? menuBtn('lock', 'Change password', () => changePasswordSheet()) : null,
      r === 'admin' ? menuBtn('user', 'Dashboard', () => A.setView('dashboard')) : null,
      S.mode === 'local' ? menuBtn('user', 'Sign in as another demo user', () => showLogin()) : null,
      menuBtn('update', `Check for updates (version ${A.version})`, () => A.checkForUpdate(true)),
      h('hr'),
      menuBtn('logout', 'Sign out', async () => { await S.signOut(); toast('Signed out'); if (ui.view === 'dashboard') A.setView('report'); gate(); }),
    ], 'acct-pop');
  };
  const menuBtn = (icon, label, onclick) => h('button', { type: 'button', role: 'menuitem', onclick: () => { closeMenu(); onclick(); } }, ico(icon), label);

  function changePasswordSheet() {
    const cur = pwInput('cpCur', '', 'current-password');
    const a = pwInput('cpNew', 'At least 8 characters', 'new-password');
    const b = pwInput('cpAgain', '', 'new-password');
    const err = errorBox();
    openSheet({
      title: 'Change password',
      body: [S.mode === 'local' ? h('p', { class: 'demo-note', text: 'Demo mode does not check or keep passwords.' }) : null,
        pwField('Current password', cur), pwField('New password', a), pwField('New password again', b), err],
      actions: [btn('Cancel', 'ghost', closeSheet), btn('Change password', 'primary', null, 'submit')],
      onSubmit: async () => {
        const p = a.input.value;
        if (!cur.input.value && S.mode !== 'local') return showError(err, 'Enter your current password.');
        if (p.length < 8) return showError(err, 'Use at least 8 characters.');
        if (p !== b.input.value) return showError(err, 'The two new passwords are different.');
        try { await S.changePassword(cur.input.value, p, false); closeSheet(); toast('Password changed'); }
        catch (e) { showError(err, authMsg(e)); }
      },
    });
  }

  /* ------------------------------------------------------------------ */
  /*  Signature pad (PNG data URL, kept under 30 KB)                     */
  /* ------------------------------------------------------------------ */
  function signaturePad(initial) {
    const W = 600, H = 200;
    const cv = h('canvas', { width: String(W), height: String(H), class: 'sig-canvas', 'aria-label': 'Draw your signature here' });
    const ctx = cv.getContext('2d');
    let drawn = false, cleared = false, last = null;
    const setup = () => { ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111'; };
    setup();
    if (initial) { const img = new Image(); img.onload = () => ctx.drawImage(img, 0, 0, W, H); img.src = initial; }
    const pos = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * (W / r.width), (e.clientY - r.top) * (H / r.height)]; };
    cv.addEventListener('pointerdown', (e) => { e.preventDefault(); cv.setPointerCapture(e.pointerId); last = pos(e); ctx.beginPath(); ctx.arc(last[0], last[1], 1.4, 0, 7); ctx.fillStyle = '#111'; ctx.fill(); drawn = true; });
    cv.addEventListener('pointermove', (e) => { if (!last) return; const p = pos(e); ctx.beginPath(); ctx.moveTo(last[0], last[1]); ctx.lineTo(p[0], p[1]); ctx.stroke(); last = p; });
    const up = () => { last = null; };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    const clear = () => { ctx.clearRect(0, 0, W, H); setup(); drawn = false; cleared = true; };
    const wrap = h('div', { class: 'sig-pad' }, cv, h('div', { class: 'row' }, h('span', { class: 'muted small', text: 'Sign with your finger or mouse.' }), btn('Clear', 'small ghost', clear)));
    // Returns undefined when unchanged, '' when cleared, or the new PNG.
    wrap.value = () => {
      if (!drawn) return cleared ? '' : undefined;
      let url = cv.toDataURL('image/png');
      for (const s of [0.66, 0.5, 0.35]) {
        if (url.length <= 30000) break;
        const c2 = h('canvas', { width: String(Math.round(W * s)), height: String(Math.round(H * s)) });
        c2.getContext('2d').drawImage(cv, 0, 0, c2.width, c2.height);
        url = c2.toDataURL('image/png');
      }
      return url.length <= 30000 ? url : null;
    };
    return wrap;
  }

  function profileSheet() {
    const p = S.state.profile;
    if (!p) return toast('Your profile is still loading.');
    const name = h('input', { type: 'text', id: 'pfName', value: p.name || '', maxlength: '80', dir: 'auto' });
    const phone = h('input', { type: 'tel', id: 'pfPhone', value: p.phone || '', maxlength: '40' });
    const title = h('input', { type: 'text', id: 'pfTitle', value: p.title || '', maxlength: '80', placeholder: 'e.g. Field technician', dir: 'auto' });
    const pad = signaturePad(p.signature);
    const err = errorBox();
    openSheet({
      title: 'My profile',
      body: [h('div', { class: 'kv' }, h('span', { class: 'k', text: 'Username' }), h('span', { class: 'v', text: p.username ? '@' + p.username : (S.state.user.email || '—') })),
        h('div', { class: 'kv' }, h('span', { class: 'k', text: 'Role' }), roleChip(S.role())),
        field('Display name', name), h('div', { class: 'field-row' }, field('Phone', phone), field('Job title', title)),
        h('div', { class: 'field' }, h('span', { class: 'label', text: 'Signature (printed on closed tickets and visit reports)' }), pad), err],
      actions: [btn('Cancel', 'ghost', closeSheet), btn('Save', 'primary', null, 'submit')],
      onSubmit: async () => {
        if (!name.value.trim()) return showError(err, 'Enter your name.');
        const d = { name: name.value, phone: phone.value, title: title.value };
        const sig = pad.value();
        if (sig === null) return showError(err, 'That signature is too detailed to save. Clear it and sign a little simpler.');
        if (sig !== undefined) d.signature = sig;
        try { await S.updateMyProfile(d); closeSheet(); toast('Profile saved'); } catch (e) { showError(err, writeError(e)); }
      },
    });
  }

  /* ------------------------------------------------------------------ */
  /*  Dashboard (admin)                                                  */
  /* ------------------------------------------------------------------ */
  const DB = { tab: prefs.get('dbTab', 'users'), q: '', role: '', replaced: false, sig: '' };
  const openCount = (uid) => S.state.tickets.filter((t) => S.ACTIVE_STATUSES.includes(t.status) && t.assignees.includes(uid)).length;
  const userStatus = (u) => (u.replacedBy ? ['replaced', 'Replaced'] : !u.active && !u.username && !u.lastLoginAt ? ['pending', 'Pending'] : !u.active && !u.username && u.email ? ['pending', 'Pending'] : u.active ? ['active', 'Active'] : ['off', 'Disabled']);

  function renderDashboard(force) {
    const view = $('#dashboardView');
    if (ui.view !== 'dashboard') return;
    if (S.role() !== 'admin') { A.setView('report'); return; }
    const sig = JSON.stringify([DB, S.state.users, S.state.perms, S.state.app, S.state.priv, S.state.tickets.map((t) => t.status + t.assignees)]);
    if (!force && sig === DB.sig) return;
    // Don't redraw under someone typing in the settings or matrix.
    if (!force && DB.tab !== 'users' && view.contains(document.activeElement) && /INPUT|SELECT/.test(document.activeElement.tagName) && DB.sig) return;
    DB.sig = sig;
    const tabsNav = h('div', { class: 'seg db-tabs', role: 'tablist', 'aria-label': 'Dashboard sections' },
      [['users', 'Users'], ['perms', 'Permissions'], ['settings', 'Settings']].map(([k, l]) => h('button', { type: 'button', role: 'tab', class: 'seg-b' + (DB.tab === k ? ' on' : ''), 'aria-selected': String(DB.tab === k), text: l, onclick: () => { DB.tab = k; prefs.set('dbTab', k); renderDashboard(true); } })));
    const keep = document.activeElement && document.activeElement.id;
    fill(view, h('div', { class: 'maint-inner db-inner' },
      h('div', { class: 'maint-head' }, h('div', {}, h('h1', { text: 'Dashboard' }), h('p', { class: 'sub', text: `${A.plural(S.state.users.filter((u) => u.active && !u.replacedBy).length, 'active user')} · admin only` })),
        DB.tab === 'users' ? btn('+ Add user', 'small primary', () => userForm(null)) : null),
      tabsNav,
      DB.tab === 'users' ? usersPanel() : DB.tab === 'perms' ? permsPanel() : settingsPanel()));
    if (keep) { const el = document.getElementById(keep); if (el && view.contains(el)) { el.focus(); if (el.type === 'search') el.setSelectionRange(el.value.length, el.value.length); } }
  }

  function usersPanel() {
    const q = A.norm(DB.q);
    const list = S.state.users.filter((u) => (DB.replaced || !u.replacedBy) && (!DB.role || u.role === DB.role)
      && (!q || A.norm([u.name, u.username, u.email, u.title, u.phone].join(' ')).includes(q)));
    const search = h('input', { type: 'search', id: 'dbSearch', placeholder: 'Search users', value: DB.q, 'aria-label': 'Search users' });
    search.addEventListener('input', A.debounce(() => { DB.q = search.value; renderDashboard(true); }, 200));
    const roleSel = h('select', { id: 'dbRole', 'aria-label': 'Filter by role', onchange: (e) => { DB.role = e.target.value; renderDashboard(true); } },
      h('option', { value: '', text: 'All roles' }), S.ROLES.map((r) => h('option', { value: r, text: S.ROLE_LABEL[r] })));
    roleSel.value = DB.role;
    const pending = S.state.users.filter((u) => userStatus(u)[0] === 'pending');
    return [
      pending.length ? h('div', { class: 'info-banner' }, h('div', { text: `${A.plural(pending.length, 'person')} signed in with Google and ${pending.length === 1 ? 'is' : 'are'} waiting for a role.` })) : null,
      h('div', { class: 'tk-filters' }, search, roleSel,
        h('button', { type: 'button', class: 'chip-toggle', 'aria-pressed': String(DB.replaced), text: 'Show replaced accounts', onclick: () => { DB.replaced = !DB.replaced; renderDashboard(true); } })),
      list.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'db-table' },
        h('thead', {}, h('tr', {}, ['Name', 'Username', 'Role', 'Status', 'Last sign-in', 'Open tickets', ''].map((c) => h('th', { scope: 'col', text: c })))),
        h('tbody', {}, list.map((u) => {
          const [sk, sl] = userStatus(u);
          const n = openCount(u.uid);
          return h('tr', { class: 'st-row-' + sk },
            h('td', { 'data-label': 'Name' }, h('b', { text: u.name || '—', dir: 'auto' }), u.title ? h('span', { class: 'muted small', text: ' · ' + u.title, dir: 'auto' }) : null, u.signature ? h('span', { class: 'sig-dot', title: 'Has a signature', text: ' ✍' }) : null, u.uid === S.me() ? h('span', { class: 'muted small', text: ' (you)' }) : null),
            h('td', { 'data-label': 'Username', text: u.username ? '@' + u.username : (u.email || '—') }),
            h('td', { 'data-label': 'Role' }, roleChip(u.role)),
            h('td', { 'data-label': 'Status' }, h('span', { class: 'ustat ustat-' + sk, text: sl })),
            h('td', { 'data-label': 'Last sign-in', text: u.lastLoginAt ? fmtTime(u.lastLoginAt) : 'Never' }),
            h('td', { 'data-label': 'Open tickets' }, n ? h('button', { type: 'button', class: 'link', text: String(n), onclick: () => showUserTickets(u) }) : h('span', { class: 'muted', text: '0' })),
            h('td', { class: 'td-act' }, u.replacedBy ? null : h('button', { type: 'button', class: 'btn small ghost', 'aria-haspopup': 'menu', 'aria-label': 'Actions for ' + (u.name || u.username), onclick: (e) => userMenu(u, e.currentTarget) }, 'Actions ▾')));
        })))) : h('div', { class: 'maint-empty' }, h('h3', { text: 'No users match' })),
    ];
  }
  function showUserTickets() { toast('Use the Assignee filter in the Maintenance tab to see them.'); A.setView('maintenance'); }

  function userMenu(u, anchor) {
    const self = u.uid === S.me();
    const [sk] = userStatus(u);
    openMenu(anchor, [
      { title: u.name || u.username || u.email },
      { label: sk === 'pending' ? 'Approve and set role…' : 'Edit name, role, details…', onclick: () => userForm(u) },
      !self ? { label: u.active ? 'Disable account' : 'Enable account', danger: u.active, onclick: () => toggleActive(u) } : null,
      u.username && !self ? { label: 'Set a temporary password…', onclick: () => resetForm(u) } : null,
      u.recoveryEmail ? { label: 'Send password-reset email', onclick: async () => { try { await S.sendResetEmail(u.uid); toast('Reset email sent'); } catch (e) { toast(authMsg(e)); } } } : null,
      u.signature ? { label: 'Clear signature', danger: true, onclick: async () => { if (await confirmSheet({ title: 'Clear signature?', message: `${u.name || u.username} will need to draw it again in My profile.`, confirmLabel: 'Clear signature' })) { try { await S.updateUser(u.uid, { signature: '' }); toast('Signature cleared'); } catch (e) { toast(writeError(e)); } } } } : null,
    ]);
  }
  async function toggleActive(u) {
    if (u.active && !(await confirmSheet({ title: `Disable ${u.name || u.username}?`, message: 'They are signed out of everything they could edit and cannot sign in again until you enable the account. Their tickets and comments stay.', confirmLabel: 'Disable' }))) return;
    try { await S.updateUser(u.uid, { active: !u.active }); toast(u.active ? 'Account disabled' : 'Account enabled'); } catch (e) { toast(writeError(e)); }
  }

  function roleSelect(id, value) {
    const s = h('select', { id }, S.ROLES.map((r) => h('option', { value: r, text: S.ROLE_LABEL[r] })));
    s.value = value || 'technician';
    return s;
  }
  function userForm(u) {
    const isNew = !u;
    const self = u && u.uid === S.me();
    const name = h('input', { type: 'text', id: 'ufName', value: u ? u.name : '', maxlength: '80', dir: 'auto', placeholder: 'e.g. Ahmed Tarek' });
    const uname = h('input', { type: 'text', id: 'ufUser', value: u ? u.username : '', maxlength: '30', autocapitalize: 'none', spellcheck: 'false', placeholder: 'e.g. ahmed.t', disabled: !isNew ? true : null });
    const role = roleSelect('ufRole', u ? u.role : 'technician');
    if (self) role.disabled = true;
    const phone = h('input', { type: 'tel', id: 'ufPhone', value: u ? u.phone : '', maxlength: '40' });
    const title = h('input', { type: 'text', id: 'ufTitle', value: u ? u.title : '', maxlength: '80', dir: 'auto' });
    const pw = pwInput('ufPw', '', 'new-password');
    if (isNew) { pw.input.value = genPassword(); pw.lastChild.click(); }
    const recovery = h('input', { type: 'email', id: 'ufMail', maxlength: '120', placeholder: 'Optional: their real email' });
    const active = h('input', { type: 'checkbox', id: 'ufActive', checked: u ? u.active : true, disabled: self ? true : null });
    const err = errorBox();
    if (isNew) name.addEventListener('input', () => { if (!uname.dataset.touched) uname.value = name.value.trim().toLowerCase().normalize('NFKD').replace(/[^\w\s.-]/g, '').replace(/\s+/g, '.').replace(/[^a-z0-9._-]/g, '').slice(0, 30); });
    uname.addEventListener('input', () => { uname.dataset.touched = '1'; });
    openSheet({
      title: isNew ? 'Add user' : 'Edit ' + (u.name || u.username || u.email),
      body: [field('Name', name), field('Username (used to sign in)', uname),
        field('Role', role), self ? h('p', { class: 'muted small', text: 'You cannot change your own role or switch yourself off.' }) : null,
        h('div', { class: 'field-row' }, field('Phone', phone), field('Job title', title)),
        isNew ? [h('div', { class: 'field' }, h('label', { for: 'ufPw', text: 'Temporary password' }), pw, btn('New random password', 'small ghost', () => { pw.input.value = genPassword(); })),
          h('p', { class: 'muted small', text: 'They must change it the first time they sign in. It is not saved anywhere in the app.' }),
          field('Recovery email (optional)', recovery),
          h('p', { class: 'muted small', text: 'With a real email they can get password-reset emails; it also becomes their sign-in address behind the username.' })] : null,
        !isNew ? h('label', { class: 'check' }, active, h('span', { text: 'Account is active' })) : null,
        err],
      actions: [btn('Cancel', 'ghost', closeSheet), btn(isNew ? 'Create user' : 'Save', 'primary', null, 'submit')],
      onSubmit: async () => {
        if (!name.value.trim()) return showError(err, 'Enter a name.');
        try {
          if (isNew) {
            const un = uname.value.trim().toLowerCase();
            if (!S.USERNAME_RE.test(un)) return showError(err, AUTH_MSG['app/bad-username']);
            if (pw.input.value.length < 8) return showError(err, 'The temporary password needs at least 8 characters.');
            const mail = recovery.value.trim();
            if (mail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) return showError(err, 'That recovery email does not look right.');
            const temp = pw.input.value;
            await S.createUser({ name: name.value, username: un, role: role.value, password: temp, recoveryEmail: mail, phone: phone.value, title: title.value });
            pw.input.value = '';
            if (phone.value || title.value) { /* phone/title saved with the user */ }
            openSheet({
              title: 'User created',
              body: [h('p', { text: `Give ${name.value.trim()} these sign-in details in person or by phone:` }),
                h('div', { class: 'cred-box' }, h('div', {}, h('span', { class: 'k', text: 'Username' }), h('b', { text: un })), h('div', {}, h('span', { class: 'k', text: 'Temporary password' }), h('b', { class: 'mono', text: temp }))),
                h('p', { class: 'muted small', text: 'This is the only time the password is shown. They will be asked to choose their own when they first sign in.' })],
              actions: [btn('Copy', 'ghost', () => A.copy(`Username: ${un}\nTemporary password: ${temp}\n${A.appUrl()}`, 'Copied')), btn('Done', 'primary', closeSheet)],
            });
          } else {
            const d = { name: name.value, phone: phone.value, title: title.value };
            if (!self) { d.role = role.value; d.active = active.checked; }
            if (userStatus(u)[0] === 'pending' && !self) d.active = true;
            await S.updateUser(u.uid, d);
            closeSheet(); toast('User saved');
          }
        } catch (e) { showError(err, authMsg(e)); }
      },
    });
  }

  function resetForm(u) {
    const pw = pwInput('rsPw', '', 'new-password');
    pw.input.value = genPassword(); pw.lastChild.click();
    const err = errorBox();
    openSheet({
      title: 'Temporary password for ' + (u.name || u.username),
      body: [h('p', { text: 'On the free Firebase plan an admin cannot change someone else’s password. Instead the app switches off the old sign-in and makes a new one with the same username, role, profile and open tickets. They then choose their own password at first sign-in.' }),
        h('div', { class: 'field' }, h('label', { for: 'rsPw', text: 'Temporary password' }), pw, btn('New random password', 'small ghost', () => { pw.input.value = genPassword(); })),
        u.recoveryEmail ? h('p', { class: 'muted small', text: 'This user has a recovery email, so “Send password-reset email” in the Actions menu is the simpler option.' }) : null, err],
      actions: [btn('Cancel', 'ghost', closeSheet), btn('Set password', 'primary', null, 'submit')],
      onSubmit: async () => {
        const temp = pw.input.value;
        if (temp.length < 8) return showError(err, 'Use at least 8 characters.');
        try {
          await S.resetUserPassword(u.uid, temp);
          pw.input.value = '';
          openSheet({
            title: 'Password set',
            body: [h('div', { class: 'cred-box' }, h('div', {}, h('span', { class: 'k', text: 'Username' }), h('b', { text: u.username })), h('div', {}, h('span', { class: 'k', text: 'Temporary password' }), h('b', { class: 'mono', text: temp }))),
              h('p', { class: 'muted small', text: 'Shown only now. Their old password no longer works.' })],
            actions: [btn('Copy', 'ghost', () => A.copy(`Username: ${u.username}\nTemporary password: ${temp}`, 'Copied')), btn('Done', 'primary', closeSheet)],
          });
        } catch (e) { showError(err, authMsg(e)); }
      },
    });
  }

  function permsPanel() {
    const roles = ['supervisor', 'technician', 'viewer'];
    const cur = JSON.parse(JSON.stringify(S.state.perms || S.DEFAULT_PERMS));
    roles.forEach((r) => { cur[r] = { ...S.DEFAULT_PERMS[r], ...(cur[r] || {}) }; });
    const save = btn('Save permissions', 'primary', async () => {
      try { await S.setPermissions(cur); toast('Permissions saved'); DB.sig = ''; } catch (e) { toast(writeError(e)); }
    });
    return [
      h('p', { class: 'muted', text: 'What each role may do. Admins can always do everything. The database rules check the same table, so hiding a button is never the only protection.' }),
      h('div', { class: 'table-wrap' }, h('table', { class: 'db-table matrix' },
        h('thead', {}, h('tr', {}, h('th', { scope: 'col', text: 'Permission' }), h('th', { scope: 'col', text: 'Admin' }), roles.map((r) => h('th', { scope: 'col', text: S.ROLE_LABEL[r] })))),
        h('tbody', {}, S.PERMS.map(([k, label]) => h('tr', {},
          h('th', { scope: 'row', text: label }),
          h('td', { 'data-label': 'Admin' }, h('input', { type: 'checkbox', checked: true, disabled: true, 'aria-label': `Admin: ${label}` })),
          roles.map((r) => h('td', { 'data-label': S.ROLE_LABEL[r] }, h('input', { type: 'checkbox', id: `pm-${r}-${k}`, checked: !!cur[r][k], disabled: k === 'manageUsers' ? true : null, 'aria-label': `${S.ROLE_LABEL[r]}: ${label}`, onchange: (e) => { cur[r][k] = e.target.checked; } })))))))),
      h('p', { class: 'muted small', text: 'Manage users stays admin-only. Technicians always see the tickets assigned to them; “See all tickets” shows every ticket.' }),
      h('div', { class: 'row end' }, btn('Reset to defaults', 'ghost', async () => {
        if (await confirmSheet({ title: 'Reset permissions?', message: 'Every role goes back to the default table.', confirmLabel: 'Reset', danger: false })) { try { await S.setPermissions(S.DEFAULT_PERMS); toast('Permissions reset'); DB.sig = ''; renderDashboard(true); } catch (e) { toast(writeError(e)); } }
      }), save),
    ];
  }

  function settingsPanel() {
    const app = S.state.app;
    const pub = h('input', { type: 'checkbox', id: 'stPublic', checked: app.publicView !== false });
    let depot = app.depot ? { ...app.depot } : null;
    const depotName = h('input', { type: 'text', id: 'stDepotName', value: depot ? depot.name : 'Depot', maxlength: '80', dir: 'auto' });
    const depotLine = h('span', { class: 'muted', text: depot ? `${A.fmt(depot.lat)}, ${A.fmt(depot.lng)}` : 'Not set' });
    const speed = h('input', { type: 'number', id: 'stSpeed', value: String(app.avgSpeedKmh), min: '5', max: '120' });
    const stopMin = h('input', { type: 'number', id: 'stStop', value: String(app.minutesPerStop), min: '0', max: '240' });
    const key = h('input', { type: 'text', id: 'stKey', value: (S.state.priv && S.state.priv.mapsApiKey) || '', maxlength: '100', placeholder: 'Optional', spellcheck: 'false', autocomplete: 'off' });
    const err = errorBox();
    const pick = async () => {
      const ll = await A.startPick({ title: 'Put the pin on the depot', initial: depot ? [depot.lat, depot.lng] : null });
      A.setView('dashboard');
      if (ll) { depot = { lat: +ll.lat.toFixed(6), lng: +ll.lng.toFixed(6), name: depotName.value.trim() || 'Depot' }; await saveAll(true); }
    };
    const saveAll = async (quiet) => {
      const sp = Number(speed.value), sm = Number(stopMin.value);
      if (!(sp >= 5 && sp <= 120)) return showError(err, 'Average speed must be between 5 and 120 km/h.');
      if (!(sm >= 0 && sm <= 240)) return showError(err, 'Minutes per stop must be between 0 and 240.');
      try {
        await S.setAppSettings({ publicView: pub.checked, depot: depot ? { ...depot, name: depotName.value.trim() || 'Depot' } : null, avgSpeedKmh: sp, minutesPerStop: sm });
        if (key.value.trim() !== ((S.state.priv && S.state.priv.mapsApiKey) || '')) await S.setPrivateSettings({ mapsApiKey: key.value.trim() });
        DB.sig = ''; if (!quiet) toast('Settings saved'); else toast('Depot saved');
        renderDashboard(true);
      } catch (e) { showError(err, writeError(e)); }
    };
    return [
      h('div', { class: 'card-sec' }, h('h2', { text: 'Who can see the report' }),
        h('label', { class: 'check' }, pub, h('span', { text: 'Public view: anyone with the link can see the report and map without signing in' })),
        h('p', { class: 'muted small', text: 'Turn it off to require sign-in for everything. Tickets, comments and users are never public.' })),
      h('div', { class: 'card-sec' }, h('h2', { text: 'Route planning' }),
        h('div', { class: 'field' }, h('span', { class: 'label', text: 'Depot (start point for routes)' }),
          h('div', { class: 'row wrap' }, depotLine, btn(depot ? 'Move on map' : 'Pick on map', 'small tonal', pick), depot ? btn('Remove', 'small ghost danger', () => { depot = null; saveAll(true); }) : null)),
        field('Depot name', depotName),
        h('div', { class: 'field-row' }, field('Average speed (km/h)', speed), field('Minutes per stop', stopMin)),
        field('Google Maps API key (optional)', key),
        h('p', { class: 'muted small', text: 'Only needed for real road distances (Directions API). It needs a Google Cloud project with billing turned on; without it, routes use straight-line distance × 1.3. Restrict the key to this site’s address. Only signed-in team members can read it.' })),
      err,
      h('div', { class: 'row end' }, btn('Save settings', 'primary', () => saveAll(false))),
    ];
  }

  /* ------------------------------------------------------------------ */
  /*  Hooks                                                              */
  /* ------------------------------------------------------------------ */
  function syncTab() {
    const t = $('#tab-dashboard');
    if (t) t.hidden = S.role() !== 'admin';
  }
  const prevView = ext.onView;
  ext.onView = (v) => { prevView(v); if (v === 'dashboard') renderDashboard(true); };
  ext.onStateTeam = () => { syncTab(); gate(); renderDashboard(false); };
  S.onAuth(() => { syncTab(); });
  A.showLogin = showLogin;
  A.profileSheet = profileSheet;
})();
