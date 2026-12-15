#!/bin/bash
# Paneli Haveli — Neon setup (run on your own computer):   bash scripts/neon-setup.sh
# 1. asks for the Neon connection string (hidden while you paste)
# 2. makes a JWT_SECRET and writes both into .env (never uploaded to GitHub)
# 3. checks the connection, then moves the old data in (or creates the first admin)
# 4. shows the 3 values to put in Vercel
set -euo pipefail
cd "$(dirname "$0")/.."

say()  { printf '\n\033[1m%s\033[0m\n' "$1"; }
fail() { printf '\n\033[31m✗ %s\033[0m\n\n' "$1"; exit 1; }

say "Paneli Haveli — Neon setup"

# ---- 1. connection string
echo "Neon → Connect → 'Connection pooling' ON → string copy karo."
read -rs -p "Neon connection string yahan paste karke Enter dabao (screen par nahi dikhegi): " URL; echo
URL="$(printf '%s' "$URL" | tr -d '[:space:]')"
URL="${URL#psql}"; URL="${URL//\'/}"; URL="${URL//\"/}"          # if the whole "psql '...'" line was copied
[[ "$URL" == postgres://* || "$URL" == postgresql://* ]] || fail "Yeh Neon string nahi lagti. 'postgresql://' se shuru honi chahiye."
[[ "$URL" == *-pooler* ]] || echo "⚠️  String mein '-pooler' nahi hai. Neon mein 'Connection pooling' ON karke copy karo to behtar hai (abhi chala raha hoon)."

# ---- 2. .env
if [ -f .env ]; then
  B=".env.backup-$(date +%Y%m%d-%H%M%S)"; mv .env "$B"; chmod 600 "$B"
  echo "Purani .env ko $B naam se sambhal diya."
fi
JWT="$(openssl rand -hex 48)"
umask 077
cat > .env <<EOF
DATABASE_URL='$URL'
JWT_SECRET='$JWT'
NODE_ENV=development
PORT=3000
EOF
chmod 600 .env
echo "✓ .env bana di (sirf is computer par rahegi)."

# ---- 3. packages + connection check
[ -d node_modules/pg ] || { say "Packages install ho rahe hain…"; npm install --no-fund --no-audit; }
say "Neon se connection check…"
node -e "
require('dotenv').config({ quiet: true });
const { pool } = require('./server/db');
pool.query('select 1').then(() => { console.log('✓ Neon se jud gaya.'); return pool.end(); })
  .catch(e => { console.error('✗ Connect nahi hua: ' + (e.message || e.code || (e.errors && e.errors[0] && e.errors[0].message) || String(e))); process.exit(1); });
" || fail "Connection string dobara Neon se copy karke script phir chalao."

# ---- data
if [ -f data/paneli-haveli.db ]; then
  say "Purana data Neon mein daal raha hoon… (asli file ki copy se; asli file ko haath nahi lagta)"
  COPY_DIR="$(mktemp -d)"; trap 'rm -rf "$COPY_DIR"' EXIT
  cp -p data/paneli-haveli.db "$COPY_DIR/paneli-haveli.db"
  npm run -s db:import-sqlite -- "$COPY_DIR/paneli-haveli.db" || fail "Import ruk gaya (upar wajah likhi hai). Neon mein kuch nahi badla."
else
  say "Purana data nahi mila — naya database aur pehla admin bana raha hoon."
  read -rp "Admin username [admin]: " AU; AU="${AU:-admin}"
  read -rs -p "Admin password (kam se kam 8 akshar, dikhega nahi): " AP; echo
  [ ${#AP} -ge 8 ] || fail "Password kam se kam 8 akshar ka hona chahiye."
  ADMIN_USERNAME="$AU" ADMIN_PASSWORD="$AP" npm run -s db:setup || fail "Setup nahi hua (upar wajah likhi hai)."
fi

# ---- 4. Vercel values
say "✓ Neon taiyaar. Ab Vercel → Project → Settings → Environment Variables mein yeh 3 daalo:"
echo "   1) DATABASE_URL  = wahi Neon string jo aapne abhi paste ki"
echo "   2) JWT_SECRET    = (neeche Enter dabane par copy ho jaayegi)"
echo "   3) NODE_ENV      = production"
echo
read -rp "Enter dabao → DATABASE_URL clipboard mein copy hogi (Vercel mein paste karo)… " _
printf '%s' "$URL" | pbcopy; echo "   ✓ DATABASE_URL copy ho gayi."
read -rp "Vercel mein paste karke Enter dabao → JWT_SECRET copy hogi… " _
printf '%s' "$JWT" | pbcopy; echo "   ✓ JWT_SECRET copy ho gayi."
read -rp "Vercel mein paste karke Enter dabao (clipboard saaf ho jaayega)… " _
printf '' | pbcopy
say "Ho gaya! Ab Vercel par Production Branch = vercel-neon karke Redeploy dabao. 🙏"
