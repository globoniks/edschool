#!/usr/bin/env bash
# Run this on the VPS after pushing new code to update the deployed app.
# Usage: ./scripts/update-vps.sh [project-dir]
# Example: ./scripts/update-vps.sh
#          ./scripts/update-vps.sh /var/www/edschool

set -eo pipefail

PROJECT_DIR="${1:-/var/www/edschool}"
cd "$PROJECT_DIR"

echo "==> Updating EdSchool at $PROJECT_DIR"

echo "==> 1. Pull latest code"
git pull

echo "==> 2. Install dependencies"
npm install
cd backend && npm install && cd ..
cd frontend && npm install && cd ..

echo "==> 3. Build backend and check its settings"
cd backend
npm run build
# The server refuses to start with unsafe settings. Find out now, while the old version still runs.
NODE_ENV=production node --input-type=module -e "
  await import('./dist/utils/loadEnv.js');
  (await import('./dist/utils/validateEnv.js')).validateEnv();"

echo "==> 4. Back up the database, then migrate"
BACKUP_DIR="${BACKUP_DIR:-$HOME/edschool-backups}"
mkdir -p "$BACKUP_DIR" && chmod 700 "$BACKUP_DIR"
# pg_dump does not accept Prisma's ?schema=... ending.
DB_URL=$(node -e 'require("dotenv").config(); process.stdout.write(process.env.DATABASE_URL.split("?")[0])')
BACKUP="$BACKUP_DIR/edschool-$(date +%Y%m%d-%H%M%S).sql.gz"
pg_dump "$DB_URL" | gzip > "$BACKUP"
echo "    Saved $BACKUP"
npx prisma migrate deploy
cd ..

echo "==> 5. Build frontend"
# App under a sub-path: VITE_BASE_PATH=/edschool/ ./scripts/update-vps.sh
cd frontend && npm run build && cd ..

echo "==> 6. Restart backend"
pm2 restart edschool-backend

echo "==> Done. Check: pm2 list && pm2 logs edschool-backend"
