# Paneli Haveli

The public website and the seva records software for Paneli Haveli, Moti Paneli. Both run from one Node.js (Express) app with a Postgres database, so they go live together.

- `/` is the public website.
- `/login` is the sign-in page for Admin and Vaishnav logins.
- `/app` is the software. What a user sees depends on their role.

## Who can do what

| Feature | Admin | Vaishnav |
|---|---|---|
| Dashboard with upcoming festivals | Yes, with money totals and a 12-month chart | Yes, counts only (no revenue) |
| Revenue: monthly up or down, by mode, purpose and contributor | Yes | No |
| Donations and history (every entry, searchable) | Yes, with Edit and Delete | Yes, view only, account numbers masked |
| New Entry: receipt, vaishnav, amount, place, full bank details | Yes | Yes |
| Country-wise report (country, then state and city) | Yes | Yes |
| Accounts: add or edit vaishnav accounts | Yes, can also delete | Yes |
| Festivals: add the year's list, responsibility, budget, expenses (who spent how much) | Yes, can also delete | Yes |
| Haveli expenses | Yes | No |
| Monthly PDF statement (bank-statement style) and CSV export | Yes | No |
| Create and manage logins | Yes | No |
| Activity log and Deleted Archive (restore) | Yes | No |

**Delete never destroys data.** A deleted entry is hidden from every list, total and statement, but it stays in the database. An admin can restore it from the Deleted Archive.

## Live updates

When anyone adds, edits, deletes or restores a record, every other open dashboard shows it within about 5 seconds, without a page refresh. An open dashboard asks the server for a small change number every 5 seconds, only while its tab is visible, and reloads its data only when that number has changed. Filters, the page number and the scroll position stay as they were. A page is never reloaded while a drawer is open or while someone is typing in a form; it catches up as soon as they are done.

## Data and data safety

- All data is stored in a Postgres database (Neon when live). The server itself never writes files.
- **Delete never destroys data**: deleted items stay in the database and can be restored from the Deleted Archive.
- **There are no automatic copies made by this software.** An admin can download a full copy from **My Account → Data copy → Download full data**. The file holds every table, deleted items included, plus logins and bank details, so keep it private. Download one regularly (for example at the end of every month) and keep it somewhere safe, such as Google Drive.
- Neon may keep its own restore history depending on your Neon plan. Check your Neon project settings; do not rely on it instead of your own copies.

### Data scripts

All scripts use `DATABASE_URL` from the environment or `.env`.

| Command | What it does |
|---|---|
| `npm run db:setup` | Creates the tables and, if there are no logins yet, the first admin. Safe to run again: it never changes existing data. |
| `npm run db:export -- file.json` | Saves a full data copy to a file on your computer (same format as the download button, no size limit). Never overwrites an existing file. |
| `npm run db:restore -- file.json` | Loads a data copy into an **empty** database. Keeps every id, then checks row counts and money totals. If anything does not match, nothing is saved. |
| `npm run db:restore -- file.json --replace` | Same, but first deletes everything in the target database. Use with care. |
| `npm run db:import-sqlite -- data/paneli-haveli.db` | One-time move from the old SQLite file. Opens the file read-only, keeps ids, checks counts and money totals. |
| `npm run admin:reset-password` | Sets a new password for any login, for example a forgotten admin password. See below. |
| `bash scripts/neon-setup.sh` | First-time Neon setup on a Mac. See "Deploy on Vercel with Neon". |

### Forgot the admin password?

An admin can reset any other login from **Logins → Reset password**. If the only admin password is forgotten, reset it from your computer:

1. Open Terminal and go to the project folder: `cd ~/Desktop/"paneli haveli"`
2. Make sure `.env` has the live `DATABASE_URL` (the Neon setup script puts it there).
3. Run `npm run admin:reset-password`
4. Type the username (for example `admin`), then the new password twice. The password is not shown while you type. It must be at least 8 characters.
5. Sign in on the website with the new password.

Only the password hash is saved, and the reset is written to the Activity Log.

To restore after a problem: create a new empty Neon database (or branch), run `npm run db:restore -- your-copy.json` with `DATABASE_URL` pointing at it, check the app against it, then point the Vercel `DATABASE_URL` at it.

## Run locally

Requires Node.js 22.13 or newer (Node 24 LTS recommended) and a Postgres database. Use a local or separate test database, never the live one.

```bash
npm install
cp .env.example .env      # then set DATABASE_URL to your test database
npm run db:setup          # once
npm start                 # http://localhost:3000
```

Keep `NODE_ENV=development` in your local `.env`. With `production`, login cookies are marked secure, and some browsers (Safari) refuse them on `http://localhost`. Without `JWT_SECRET` locally, a temporary secret is used and sign-ins end when the server restarts.

`db:setup` creates the first admin from `ADMIN_USERNAME` and `ADMIN_PASSWORD`. If no password is set, it generates a random one and prints it once. Change it after the first login.

## Deploy on Vercel with Neon

One Vercel project serves the website, the software and the API. `server.js` is the entry file; Vercel runs the Express app as one function and serves `public/` from its CDN. `vercel.json` adds the PDF fonts and the 404 page to the function.

1. **Neon**: create a project and a database. Copy the **pooled** connection string (Dashboard → Connect → "Pooled connection"; the host contains `-pooler`).
2. **Tables and data**, from your computer. Easiest on a Mac: run `bash scripts/neon-setup.sh`. It asks for the Neon string (hidden while you paste), keeps a copy of any existing `.env` before writing a new one, makes a `JWT_SECRET`, checks the connection, moves the old data in from a copy of the SQLite file, and copies `DATABASE_URL` and `JWT_SECRET` to the clipboard one by one for Vercel. `.env` is never committed. Or do it by hand, with `DATABASE_URL` set to the Neon string:
   - Moving the old data: `npm run db:import-sqlite -- path/to/paneli-haveli.db` (this also creates the tables and brings the old logins).
   - Or starting fresh: `npm run db:setup` with `ADMIN_USERNAME` and `ADMIN_PASSWORD` set.
3. **Vercel**: import the GitHub repository as a new project (framework preset: Express or Other). Under **Settings → Environment Variables** add:

   | Name | Value |
   |---|---|
   | `DATABASE_URL` | the Neon pooled connection string |
   | `JWT_SECRET` | a long random string (`openssl rand -hex 48`) |
   | `NODE_ENV` | `production` |

   The app refuses to start on Vercel if `DATABASE_URL` or `JWT_SECRET` is missing, and says which one.
4. Deploy, then check `/`, `/login`, `/app`, a wrong address (404 page) and a statement PDF.

Large downloads: a Vercel function reply is limited in size. If the full data download or an all-time CSV ever becomes too large, use `npm run db:export` from your computer instead.

### Own server instead of Vercel

The same code also runs on any server with Node 24: set the same variables in `.env`, run `npm run db:setup` once, then `pm2 start ecosystem.config.cjs` behind Nginx with HTTPS (login cookies are secure in production).

## 3D haveli model

The 3D haveli in the hero is built in Blender by a script. To change the model, edit `blender/build_haveli.py`, then rebuild it:

```bash
blender --background --python blender/build_haveli.py -- public/models/haveli.glb blender/fonts/Anton-Regular.ttf
```

The website loads `public/models/haveli.glb` with Three.js (stored in `public/vendor/three/`). If a browser cannot show 3D, the flat illustration is shown instead.

## Project layout

```
server.js          Vercel entry (exports the app)
server/app.js      API, login, roles, live-update counter, data download
server/index.js    local / own-server start (npm start)
server/db.js       Postgres connection pool, transactions
server/schema.js   tables (used by db:setup and restore)
server/dump.js     full data copy and restore checks
server/pdf.js      monthly statement PDF (Gujarati fonts in server/fonts)
scripts/           db:setup, db:export, db:restore, db:import-sqlite
public/            website (index.html, login.html, 404.html, css, js)
public/app/        the admin and vaishnav software
vercel.json        Vercel settings
```
