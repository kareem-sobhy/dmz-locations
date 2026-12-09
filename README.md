# DMZ Projects

The DMZ project report as a shared app for the whole team:

- **Report**: a spreadsheet like the monthly Excel report. One row per room. Click any cell to change it.
- **Tickets**: maintenance work as numbered tickets (`DMZ-0001`, …) with priority, assignees, due date, a requirements checklist, comments and a full history.
- **Map**: a Google-Maps-style map of every room that has a map point, plus a **route planner** for field visits.
- **Dashboard** *(admins only)*: users, roles, the permissions table and app settings.

Everyone signs in with a **username and password** that an admin creates (Google sign-in still works as a second option). While **Public view** is on, anyone with the link can still look at the report and map without signing in. Tickets, comments and users are never public.

It installs on Android and iPhone home screens like a normal app and opens without signal using the last saved data.

**Light / dark mode:** the sun/moon button (top right) chooses Light, Dark or System.
**Updates:** when a newer version is published, open copies of the app show a pulsing **Update** button (top right) within a few minutes; tapping it reloads onto the new version. Anyone can also use **Check for updates** in the avatar menu or **More**. *Publishing an update:* change the number in `js/version.js` (for example `3.1.0` → `3.1.1`) together with your other changes, then push.
**Area filter:** the areas you pick are shared by the Report, Tickets and Map tabs.

---

## Roles and permissions

| Permission | Admin | Supervisor | Technician | Viewer |
|---|:-:|:-:|:-:|:-:|
| View report | ✓ | ✓ | ✓ | ✓ |
| Edit report (cells, rooms) | ✓ | ✓ | | |
| Edit columns | ✓ | | | |
| Manage areas | ✓ | | | |
| Create ticket | ✓ | ✓ | | |
| Assign ticket | ✓ | ✓ | | |
| Close / cancel / reopen ticket | ✓ | ✓ | | |
| Comment | ✓ | ✓ | ✓ (own tickets) | |
| See all tickets | ✓ | ✓ | only assigned to them | ✓ |
| Plan routes | ✓ | ✓ (anyone's) | ✓ (own) | |
| Export (Excel / CSV) | ✓ | ✓ | | |
| Manage users | ✓ | | | |

These are the defaults. An admin can change any tick in **Dashboard ▸ Permissions** (except *Manage users*, which stays admin-only). The database rules (`firestore.rules`) read the same table, so a hidden button is never the only protection: a viewer cannot write anything even with a modified app.

An assigned technician can move their ticket to **In progress**, **Waiting parts** or **Done**, tick requirements and comment. A supervisor checks **Done** tickets and **closes** them.

---

## Report tab

| Feature | How |
|---|---|
| Edit a cell *(Edit report)* | Click a cell, then click again (or double-click, **Enter**/**F2**, or start typing). **Enter** saves and moves down, **Tab** moves right, **Esc** cancels |
| Keyboard | Arrow keys, **Home**/**End**, **Ctrl+Home**/**Ctrl+End**, **Page Up**/**Page Down** |
| Sort | Click a column header ▸ **Sort A → Z** / **Z → A** |
| Columns *(Edit columns)* | Double-click a header to rename. Header menu: edit (name and **type**), hide, show hidden, insert, move, delete, manage |
| ✔ / ❌ columns | A column of type **✔ / ❌ dropdown** shows a green ✔ or red ❌ badge. Click it (or press **Enter**) and pick **Yes**, **No** or **Empty**. Columns that only hold ✔ / ❌ are detected automatically |
| Map point from Google Maps | Click the **Map point** cell ▸ **Set map point…** and paste a Google Maps link (or 30.0444, 31.2357). The pin is shown on a small map before you save. Short maps.app.goo.gl links cant be read: open them and copy the full link |
| Rooms *(Edit report)* | **+ Room**; row **⋮** menu: insert below, duplicate, delete; tick rows ▸ **Delete selected** |
| Tickets for a room | Row **⋮** ▸ **New ticket…** / **Open tickets (n)…**, or click the **Maintenance** cell (shows `2 open · High`) |
| Filters | Search, the areas filter, **Open tickets**, **No map point** |
| Excel / Print / Import backup | **More** menu |

Rooms with open tickets show a red line on their row and a red badge on their map pin.

## Tickets tab

| Feature | How |
|---|---|
| New ticket *(Create ticket)* | **+ New ticket**, a room's **⋮** menu, or **New ticket** on the map card. Room, title, description, category (Router, Power, Pipe, Meter, Civil, Other), priority, due date, planned visit, assignees and a requirements list (parts / tools with quantities) |
| Sections | **Open** (open, assigned, in progress, waiting parts), **Done** (waiting to be closed), **Closed**, **Cancelled**, each with a count |
| Find tickets | Search (room code, room or problem), **Areas**, *Assigned to me*, **Priority**. **More filters**: category, assignee, only overdue, group by and sort by |
| Ticket names | Each ticket leads with the room **Code** and the problem, e.g. HSH-FP01 · Router not working; the ticket number (DMZ-0001) is shown small |
| Overdue | Past the due date and still open: red **Overdue** badge |
| Ticket details | Tap a ticket: fields, requirements checklist, status buttons for what your role may do, and the **timeline** (status history + comments, Cairo time, 24 h) |
| Comment | Write what you found or did, the **visit time**, an optional status change, tick finished requirements, and optionally **I was here (GPS)**. You can edit your comment for 15 minutes ("edited" is shown). Admins can hide a comment; a note stays in the timeline |
| Print | **Print** in the ticket: details, requirements, comments, and the technicians' / closer's **signatures** on done and closed tickets |
| CSV | **Export CSV** saves the tickets you see *(Export)* |
| Today's route | The banner at the top opens or plans today's route |

**Old maintenance items:** points marked before tickets existed are moved once with **Move into tickets** (admins see the banner). Open items become open tickets; fixed items become closed tickets with the fix as a comment. The old fields are cleared only after everything is saved.

## Map tab

| Feature | How |
|---|---|
| Map type, areas, search | Layers button, area chips, top search bar |
| Room card | Tap a pin: Directions, Report, **New ticket**, Share, Copy coordinates, Edit; open tickets are listed on the card |
| Add / move rooms *(Edit report)* | **+** button, or room card ▸ **Edit** ▸ **Pick on map** |
| **Plan route** *(Plan routes)* | The route button under the layers button |

### Route planning

1. Pick the **day** and the **technician** (technicians plan their own; supervisors and admins can plan anyone's).
2. **+ Add stops**: the person's open tickets, with a shortcut for the ones planned for that day. Rooms without a map point are flagged **can't route**.
3. **Start** from your GPS, the **depot** (set by an admin), or a room. Optionally **return to start**, and **High priority and overdue first**.
4. **Optimise order** (nearest neighbour, then 2-opt, on straight-line distance × 1.3; up to 50 stops). Or drag the ⋮⋮ handle (keyboard: focus it and use ↑/↓).
5. The summary card shows stops, distance, total time and start → finish. Each stop shows its number, room code, area colour, and the distance and time from the previous stop. Click a stop to highlight its pin (and a pin to highlight its stop). Average speed and minutes per stop are set in **Dashboard ▸ Settings**.
6. **Google Maps** opens the whole route. Long routes are split into parts of at most 9 stops between start and end (Google's limit); with a GPS start, Google uses the phone's live location.
7. **Save** (top of the panel). Technicians see it as **Today's route** on the Tickets tab. Tapping **Visited** on a stop saves it and opens that ticket's comment box with the visit time filled in.
8. **Print / share**: the visit report prints the day's stops, what was done, and the technician's signature.

**Optional: real road distances.** An admin can paste a **Google Maps API key** in **Dashboard ▸ Settings**. Then **Road distances (Google)** asks the Directions API for real driving legs. This needs a Google Cloud project with **billing turned on** (Google gives a monthly free allowance, but a card is required). Restrict the key to your site address (`https://kareem-sobhy.github.io/*`) and to the *Maps JavaScript API* and *Directions API*. Without a key everything still works with estimates.

---

## Accounts

### Sign in

The login screen asks for **username** and **password** (with **Show** to check what you typed and **Remember me** to stay signed in on that device). **Sign in with Google** is the second option. The avatar (top right) shows your name, role and signature, and has **My profile and signature**, **Change password** and **Sign out**.

**My profile:** display name, phone, job title, and a **signature** drawn with a finger or mouse (saved as a small picture, under 30 KB). It is printed on closed tickets and visit reports. Redraw or **Clear** it any time; an admin can clear anyone's.

### Turn on username sign-in (once)

Usernames work through Firebase's **Email/Password** sign-in (each username becomes a hidden address like `ahmed.t@dmz-locations.app`; nobody needs a real email).

1. Firebase console ▸ **Build ▸ Authentication ▸ Sign-in method**.
2. Click **Add new provider ▸ Email/Password**, switch **Email/Password** on (leave *Email link* off), **Save**.
3. Keep **Google** switched on as well.

### Create the first users

1. Sign in once with Google using an address listed in `ADMIN_EMAILS` (`js/firebase-config.js`) and in `bootstrapAdmin()` (`firestore.rules`). That account becomes **admin** automatically.
2. Open **Dashboard ▸ Users ▸ + Add user**: name, username, role, optional phone / job title, and a **temporary password** (a random one is suggested). An optional **recovery email** lets that person receive password-reset emails.
3. Give them the username and temporary password in person or by phone. The app shows the password only once and never stores it; only Firebase Auth keeps passwords.
4. At first sign-in they must choose their own password.

Anyone who signs in with Google without being invited shows up as **Pending**; approve them from **Actions ▸ Approve and set role**.

### Forgotten passwords (free Spark plan limits)

The free Firebase plan has no server code, so **an admin cannot type a new password for someone else**. The app offers two ways instead:

- **Actions ▸ Set a temporary password:** the old sign-in is switched off and a **new account** is created under the **same username**, with the same name, role, profile and **open tickets** (reassigned automatically). The user signs in with the temporary password and picks a new one. Their old comments stay under their name. Replaced accounts are hidden in the Users list (**Show replaced accounts** shows them).
- **Actions ▸ Send password-reset email:** only for users who were given a **recovery email**. Google emails them a reset link. (The sign-in screen has to look up a username before anyone is signed in, so someone who knows a username can find the recovery email linked to it. Leave it empty if that matters.)

Users can always change their own password from the avatar menu (they type the current one first).

**Disable** an account from **Actions ▸ Disable account**: it can no longer sign in to anything, and its tickets and comments stay.

### Public view

**Dashboard ▸ Settings ▸ Public view** (on by default): anyone with the link can see the report and map without signing in. Turn it off to show the login screen to everyone who is not signed in.

---

## Step 1: Try it on your computer (demo mode)

Without a Firebase config the app runs in **demo mode**: everything is saved in that one browser, and every feature (tickets, users, routes) works with a local copy. On this computer you can also force demo mode on top of the real config by adding `?demo=1`: <http://localhost:8080/?demo=1>. In demo mode passwords are never checked or stored; sign in as `admin` or any username created in the Dashboard to try each role.

```powershell
powershell -ExecutionPolicy Bypass -File serve.ps1
```

## Step 2: Firebase (free)

1. <https://console.firebase.google.com> ▸ **Create a project**.
2. **Build ▸ Firestore Database ▸ Create database** (production mode).
3. **Build ▸ Authentication**: turn on **Google** and **Email/Password** (see *Turn on username sign-in*).
4. **Project settings ▸ Your apps ▸ `</>`**: register the web app and paste its config into `js/firebase-config.js`. Put your Gmail in `ADMIN_EMAILS`.
5. Put the same Gmail in `bootstrapAdmin()` in `firestore.rules`, then publish the rules (below).

> The Firebase "apiKey" is not a secret. The **rules** decide who may read and write.

### Publishing `firestore.rules` (do this after every change to the file)

Firebase console ▸ **Firestore Database ▸ Rules** ▸ select everything ▸ paste the whole `firestore.rules` file ▸ **Publish**. If the editor shows an error, nothing is changed; fix the line it points to.

**v2 needs the new rules.** Until they are published, tickets, users, comments and routes cannot be saved online.

### Rules test checklist

Check these after publishing (Firebase console ▸ Firestore ▸ Rules ▸ **Rules Playground**, or with test accounts in the app):

- [ ] Signed out, Public view on: can read `locations`, `areas`, `settings/columns`; cannot write them; cannot read `tickets`, `users`.
- [ ] Signed out, Public view off: cannot read `locations`.
- [ ] Viewer: can read the report and all tickets; every write (location, ticket, comment, column, route, own role) is **denied**.
- [ ] Technician: reads only tickets where they are in `assignees`; can set *In progress / Waiting parts / Done* and tick requirements on them; cannot close, reassign, or edit the title; can comment only on their tickets; can save only their own `routes/{date}_{uid}`.
- [ ] Supervisor: can create, assign and close tickets and edit the report; cannot edit columns, areas, users or settings.
- [ ] A user can change their own name, phone, title and signature but not their `role` or `active`.
- [ ] Comments: the author can edit only within 15 minutes; nobody can delete; only an admin can hide.
- [ ] Ticket `events`: cannot be edited or deleted.
- [ ] Admin: everything.

## Step 3: Publish the app (GitHub Pages)

The app lives at <https://kareem-sobhy.github.io/dmz-locations/> (repository `kareem-sobhy/dmz-locations`, branch `main`, root folder). `kareem-sobhy.github.io` is in Firebase **Authentication ▸ Settings ▸ Authorized domains**.

**Never upload the `data` folder** (it is in `.gitignore`): it holds report details such as serial numbers and contracts.

**Loading the monthly report:** `data/dmz-rooms-nov-2026.json` holds the 104 rooms in 13 areas (Router IP left out on purpose). Sign in as admin, then **More ▸ Import backup**. Import only once.

## Step 4: Install on phones

- **Android (Chrome):** ⋮ ▸ **Add to Home screen** / **Install app**.
- **iPhone (Safari):** Share ▸ **Add to Home Screen**.

## Updating the app later

- Rooms, areas, tickets and users need no update: do it in the app.
- **Code changes:** commit and push. Raise the number in `sw.js` (`dmz-app-v7` → `v8`, …) so phones pick up the new version.
- **Rules changes:** publish `firestore.rules` again (see above).
- **Another bootstrap admin:** add the Gmail to `ADMIN_EMAILS` *and* `bootstrapAdmin()`; or simply create them as a user with the Admin role.

## Files

```
index.html             app page
css/style.css          design
js/app.js              report grid, map, shared helpers
js/tickets.js          tickets view, ticket details, comments, print, CSV, moving old items
js/team.js             login, password change, profile + signature, Dashboard
js/route.js            route planner and optimiser
js/store.js            data (Firebase online, or this browser in demo mode) and permission checks
js/firebase-config.js  Firebase settings and bootstrap admin emails
firestore.rules        security rules to publish in Firebase
sw.js                  offline support
manifest.webmanifest   home screen install info
icons/                 app icons
```

Street map and satellite imagery © Esri · Terrain © OpenTopoMap · Map data © OpenStreetMap contributors.
