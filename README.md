# DMZ Locations

The DMZ project report as a shared app, with three tabs:

- **Report**: a spreadsheet like the monthly Excel report. One row per room. Click any cell to change it.
- **Maintenance**: every point marked as needing maintenance, grouped by priority, until you mark it fixed.
- **Map**: a Google-Maps-style map of every room that has a map point.

Every room has a **Room name**, a **Location** (a written location plus an optional map point), an **Area**, and the report columns.

- **You** (signed in with Google) can edit everything: cells, columns, areas, rooms and maintenance.
- **Anyone with the link** can view the report, the maintenance list and the map. No sign-in needed.
- It installs on Android and iPhone home screens like a normal app, and opens without signal using the last saved data.

**Light / dark mode:** the sun/moon button at the top right chooses **Light**, **Dark** or **System** (follows the phone or computer setting). The map dims to match in dark mode.

**Area filter:** the areas you pick are remembered and shared by all three tabs. The report, the maintenance list and the map pins all show the same areas.

---

## Report tab

| Feature | How |
|---|---|
| Edit a cell *(editors)* | Click a cell to select it, then click it again (or double-click, press **Enter**/**F2**, or just start typing). **Enter** saves and moves down, **Tab** moves right, **Esc** cancels. Clicking elsewhere also saves |
| Move around with the keyboard | Arrow keys, **Home**/**End**, **Ctrl+Home**/**Ctrl+End**, **Page Up**/**Page Down** |
| Change a room's area *(editors)* | Click its **Area** cell and choose from the list |
| Sort | Click a column header, then **Sort A → Z** or **Z → A** |
| Rename any column *(editors)* | Double-click its header, type, **Enter** saves (**Esc** cancels). Or header menu ▸ **Rename**. Built-in columns (Room name, Area, Written location…) can be renamed too |
| Hide or show a column *(editors)* | Header menu ▸ **Hide column**. Bring it back with header menu ▸ **Show hidden columns**, or header menu ▸ **Manage columns**. Room name is always shown |
| Add, move or delete a column *(editors)* | **+ Column**, or the header menu: **Insert column after**, **Move left/right**, **Delete column** (added columns only; built-in ones can be hidden instead) |
| Column width | Drag the right edge of a header. Double-click the edge to reset. Widths are remembered on this device |
| Add a room *(editors)* | **+ Room**. The map point is optional |
| Room actions | **⋮** at the start of the row: show on map, edit, mark for maintenance, **Insert row below**, **Duplicate row**, **Delete row** |
| Delete several rooms *(editors)* | Tick the boxes at the start of the rows (or the box in the header for all shown rows), then **Delete selected** |
| Set a map point *(editors)* | Click the **Map point** cell, then **Set map point** |
| Areas *(editors)* | **Areas** button: add, rename, recolor or delete areas |
| Search and filters | Search box, the **areas** filter (tick one or more areas; **Select all** / **Clear**), **Needs maintenance**, **No map point**. On phones they fold into the **Filters** button |
| Excel | **More ▸ Export to Excel** saves the rows you see as a file Excel opens (Arabic included) |
| Print | **More ▸ Print report** |
| Backup *(editors)* | **More ▸ Download backup** saves everything as `.json`. **More ▸ Import backup** loads it back |

## Maintenance tab

| Feature | How |
|---|---|
| Mark a point *(editors)* | **+ Mark a point**, the **Maintenance** cell in the report, the row's **⋮** menu, or **Mark maintenance** on the map card. Write what needs fixing, the priority (High, Medium, Low) and the date |
| See all maintenance points | The **Maintenance** tab (the red number shows how many are open). Filter by area with the chips |
| Finish it *(editors)* | **Mark as fixed**, then write what was done. The point goes back to normal |
| History | **Fixed points** at the bottom keeps each issue and its fix |

Maintenance points show a red badge on their map pin and a red line on their report row.

## Map tab

| Feature | How |
|---|---|
| Map type: Default, Satellite, Terrain | Layers button (top right) |
| Show only some areas | Tap area chips under the search bar to add or remove them. **All areas** shows every area again |
| Areas list with room counts | Swipe up the bottom panel (phone) / left side panel (computer), or tap ☰ |
| Show or hide an area on the map | Eye icon next to the area |
| Search | Top bar. Finds room names, written locations, area names and notes |
| Room card | Tap a pin. Shows Room name, Location and Area, with **Directions**, **Share**, **Copy location** and **Edit** |
| Directions | **Directions** on the room card opens Google Maps navigation |
| Share one room | **Share** on the room card. The link opens the app on that room |
| Add a room *(editors)* | **+** button: drag the map so the red pin is on the room (or tap the spot, or use **Use my GPS**), tap **Done**, then fill in 1 Room name, 2 Location, 3 Area |
| Paste coordinates | Paste `30.0444, 31.2357` (copied from Google Maps) into Latitude. Both boxes fill |
| Move or rename a room *(editors)* | Room card, then **Edit**, then **Pick on map** |
| Edit an area *(editors)* | The pencil icon next to an area |
| Show only maintenance points | The red **Needs maintenance** chip |

---

## Step 1: Try it on your computer (demo mode)

Until you finish Step 2, the app runs in **demo mode**: everything is saved in that one browser only.

Open PowerShell in this folder and run:

```powershell
powershell -ExecutionPolicy Bypass -File serve.ps1
```

Then open <http://localhost:8080> in your browser.

---

## Step 2: Put the data online (Firebase, free)

1. Go to <https://console.firebase.google.com> and sign in with your Google account.
2. Click **Create a project**. Name it `dmz-locations`. You can turn Google Analytics off.
3. **Create the database:** in the left menu choose **Build → Firestore Database → Create database**.
   Pick the location closest to you and choose **Start in production mode**.
4. **Turn on Google sign-in:** go to **Build → Authentication → Get started → Google**, switch it **on**, choose your support email, then **Save**.
5. **Register the web app:** go to **Project settings** (gear icon) → **Your apps** → click the **`</>`** (Web) icon.
   Name it `DMZ Locations` and click **Register**. Firebase shows a `firebaseConfig = { ... }` block.
6. Open `js/firebase-config.js` in this folder:
   - Replace `window.FIREBASE_CONFIG = null;` with the values Firebase showed you.
   - Put your Gmail address in `ADMIN_EMAILS`.
7. **Set who can edit:** open `firestore.rules` and replace `your.email@gmail.com` with your Gmail address (add teammates' addresses if they should edit too).
   In Firebase go to **Firestore Database → Rules**, paste in the whole file, and click **Publish**.

> The Firebase "apiKey" is not a secret. It only identifies your project. The **rules** are what stop other people from editing.

---

## Step 3: Publish the app (GitHub Pages, free)

1. Create a free account at <https://github.com> and click **New repository**. Name it `dmz-locations`, set it to **Public**, and click **Create**.
2. On the new repository page click **uploading an existing file** and drag in `index.html`, `manifest.webmanifest`, `sw.js`, and the `css`, `js` and `icons` folders. Click **Commit changes**.
   **Do not upload the `data` folder.** It holds the report details (serial numbers, contracts), and a public GitHub repository lets anyone read it.
3. Go to **Settings → Pages**. Under *Branch* choose `main` and `/ (root)`, then click **Save**.
   After about a minute your app is live at `https://<your-github-name>.github.io/dmz-locations/`.
4. **Allow sign-in from that address:** in Firebase go to **Authentication → Settings → Authorized domains → Add domain** and enter `<your-github-name>.github.io`.

Open the link, tap the person icon (top right), sign in with Google, and start adding areas and rooms.

**Loading the monthly report:** `data/dmz-rooms-nov-2026.json` holds all 104 rooms from *Monthly report - Nov 2026.xlsx*, in 13 areas (one per Zone). Each room keeps every report column except **Router IP** (left out on purpose); they become the Report tab's columns. Sign in, then **More ▸ Import backup** and choose that file. Import it only once: importing it again puts those rooms back to the report's version, undoing changes made in the app (such as map points you added). 23 rooms had no Google Maps link in the report, so they show **No map point yet**: open one and tap **Add map point**.

**Moving your demo rooms online:** before Step 2, click **More ▸ Download backup** in demo mode. After going online and signing in, click **More ▸ Import backup** and choose that file.

---

## Step 4: Install it on phones

Send the link to anyone. On their phone:

- **Android (Chrome):** open the link, tap **⋮**, then **Add to Home screen** (or **Install app**).
- **iPhone (Safari):** open the link, tap **Share**, then **Add to Home Screen**.

It then opens full-screen from its own icon, like a regular app.

---

## Updating the app later

- **Adding areas or rooms** needs no update. Do it inside the app. Everyone sees changes within seconds.
- **Changing the app's code or design:** edit the files and upload them to GitHub again. In `sw.js`, raise the number in `dmz-app-v6` (to `v7`, `v8`, …) so phones pick up the new version.
- **This version changed `firestore.rules`** (column names and hidden columns are now saved). If you already published the rules, paste the new file into **Firestore Database → Rules** and click **Publish** again, or renaming/hiding columns will fail online.
- **Adding an editor:** add their Gmail address to `ADMIN_EMAILS` (upload again) **and** to `firestore.rules` (publish the rules in Firebase again).
## Files

```
index.html             app page
css/style.css          design
js/app.js              map, list, search and forms
js/store.js            saving data (Firebase online, or this browser in demo mode)
js/firebase-config.js  your Firebase settings and editor emails
firestore.rules        security rules to paste into Firebase
sw.js                  offline support
manifest.webmanifest   home screen install info
icons/                 app icons
```

Street map and satellite imagery © Esri · Terrain © OpenTopoMap · Map data © OpenStreetMap contributors.
