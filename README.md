# Paneli Haveli

The public website and the seva records software for Paneli Haveli, Moti Paneli. Both run from one Node.js server, so they go live together.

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

## Data safety

- All data is stored in one SQLite database file (`data/paneli-haveli.db`). Every save is flushed to disk before it is confirmed.
- A full backup is made automatically every day in `backups/`. Daily backups are kept for 60 days, and the first backup of every month is kept forever.
- Admins can download a full backup from **My Account**. Keep a regular copy off the server as well, for example in Google Drive.

## Run locally

Requires Node.js 22.13 or newer (Node 24 LTS recommended).

```bash
npm install
cp .env.example .env      # then edit .env
npm start                 # http://localhost:3000
```

For local testing, set `NODE_ENV=development` in your local `.env`. With `production`, login cookies are marked secure, and some browsers (Safari) refuse them on `http://localhost`, so signing in fails. The live server must stay on `NODE_ENV=production`.

On the first start (empty database) the server creates the first admin from `ADMIN_USERNAME` and `ADMIN_PASSWORD` in `.env`. If no password is set, it generates a random one and prints it once in the server log. Change it after the first login.

## Deploy on a VPS (Ubuntu)

```bash
# 1. Install Node 24 LTS, PM2 and Nginx
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs nginx
sudo npm install -g pm2

# 2. Copy the project to /opt/paneli-haveli, then:
cd /opt/paneli-haveli
npm install --omit=dev
cp .env.example .env
nano .env    # set ADMIN_PASSWORD, JWT_SECRET (openssl rand -hex 48), DATA_DIR, BACKUP_DIR
sudo mkdir -p /var/lib/paneli-haveli && sudo chown $USER /var/lib/paneli-haveli

# 3. Start it and keep it running across reboots
pm2 start ecosystem.config.cjs
pm2 save && pm2 startup
```

Nginx site (`/etc/nginx/sites-available/paneli-haveli`):

```nginx
server {
    server_name your-domain.com;
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Enable the site and check the Nginx configuration:

```bash
sudo ln -s /etc/nginx/sites-available/paneli-haveli /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
```

Enable HTTPS with `sudo apt install certbot python3-certbot-nginx && sudo certbot --nginx`. HTTPS is required in production, because login cookies are marked secure.

To update the code later, replace the files and run `pm2 restart paneli-haveli`. The data in `DATA_DIR` is not touched.

## 3D haveli model

The 3D haveli in the hero is built in Blender by a script. To change the model, edit `blender/build_haveli.py`, then rebuild it:

```bash
blender --background --python blender/build_haveli.py -- public/models/haveli.glb blender/fonts/Anton-Regular.ttf
```

The website loads `public/models/haveli.glb` with Three.js (stored in `public/vendor/three/`). If a browser cannot show 3D, the flat illustration is shown instead.

## Project layout

```
server/index.js    API, login, roles, static hosting
server/db.js       database schema, backups
server/pdf.js      monthly statement PDF
public/            website (index.html, login.html, css, js)
public/app/        the admin and vaishnav software
```
