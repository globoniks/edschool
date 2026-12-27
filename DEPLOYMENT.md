# 🚀 Quick Deployment Guide - EdSchool on Hostinger

## Prerequisites
- ✅ Hostinger VPS
- ✅ PostgreSQL already installed and running on port 5432
- ✅ Existing project: edumapping (port 5000) - **No conflicts!**
- ✅ Nginx running on ports 80/443
- ✅ EdSchool will use port **3001**

---

## Step 1: SSH into Your Server

```bash
ssh root@your-server-ip
# or
ssh username@your-server-ip
```

---

## Step 2: Clone Your Repository

```bash
cd /var/www
git clone https://github.com/your-username/edschool.git
cd edschool
```

---

## Step 3: Create PostgreSQL Database

**Option A: Using Command Line (Recommended for VPS)**

```bash
# Switch to postgres user
sudo -u postgres psql

# In PostgreSQL prompt, run:
CREATE DATABASE edschool_db;
CREATE USER edschool_user WITH PASSWORD 'your_strong_password_here';
GRANT ALL PRIVILEGES ON DATABASE edschool_db TO edschool_user;
\q

# Grant schema permissions (IMPORTANT - fixes permission denied error)
sudo -u postgres psql -d edschool_db -c "GRANT ALL ON SCHEMA public TO edschool_user;"
sudo -u postgres psql -d edschool_db -c "ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO edschool_user;"
sudo -u postgres psql -d edschool_db -c "ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO edschool_user;"
```

**Option B: Using hPanel**

1. **Login to hPanel** → **Databases** → **PostgreSQL Databases**
2. Click **Create Database**
3. Fill in:
   - Database name: `edschool_db`
   - Username: `edschool_user`
   - Password: (choose a strong password)
4. **Note down** the connection details

**Test connection:**
```bash
psql -U edschool_user -d edschool_db -h localhost
# Enter password when prompted
# Type \q to exit
```

---

## Step 4: Install Dependencies

```bash
cd /var/www/edschool
npm install
cd backend && npm install; cd ../frontend && npm install
```

---

## Step 5: Setup Environment Variables

### Backend Environment

```bash
cd /var/www/edschool/backend
nano .env
```

Paste this (replace with your actual database credentials):

```env
DATABASE_URL="postgresql://edschool_user:root@localhost:5432/edschool_db?schema=public"
JWT_SECRET=""
JWT_EXPIRES_IN="7d"
PORT=3001
NODE_ENV=production
CORS_ORIGIN="https://your-domain.com"

# Only for the first seed (Step 6). Remove them afterwards.
SEED_ADMIN_EMAIL="you@your-domain.com"
SEED_ADMIN_PASSWORD="at least 12 characters"
SEED_SCHOOL_NAME="Your School"
SEED_SCHOOL_CODE="SCHOOL1"
```

Fill in `JWT_SECRET` with the output of
`node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`.
The server refuses to start in production without a real one.

Optional settings (school time zone, upload folder, push notifications, Razorpay, MSG91) are described in `backend/.env.example`.

Save: `Ctrl+X`, then `Y`, then `Enter`

### Frontend Environment

```bash
cd /var/www/edschool/frontend
nano .env
```

Paste this:

```env
# App at the root of its own domain: leave empty.
# App under https://your-domain.com/edschool (Step 10): use "/edschool/api".
VITE_API_URL="/edschool/api"
```

Save: `Ctrl+X`, then `Y`, then `Enter`

---

## Step 6: Setup Database

**Run these from the backend folder** (Prisma schema is in `backend/prisma/`):

```bash
cd /var/www/edschool/backend
npx prisma generate
npx prisma migrate deploy
npx prisma db seed
```

Or from the project root use the npm scripts:

```bash
cd /var/www/edschool
npm run prisma:generate
npm run prisma:migrate
npm run prisma:seed
```

**Important:** run the seed once, on the first install. With `NODE_ENV=production` it creates one school and one
super admin from the `SEED_*` settings, who must choose a new password at first sign-in. It creates no demo accounts.

---

## Step 7: Build the Application

```bash
# Build backend
cd /var/www/edschool/backend
npm run build

# Build frontend (under /edschool; at the root of a domain leave VITE_BASE_PATH out)
cd /var/www/edschool/frontend
VITE_BASE_PATH=/edschool/ npm run build
```

---

## Step 8: Create Logs Directory

```bash
cd /var/www/edschool
mkdir -p logs
```

---

## Step 9: Start Backend with PM2

```bash
cd /var/www/edschool
pm2 start ecosystem.config.js
pm2 save
pm2 startup
```

Follow the instructions from `pm2 startup` to enable auto-start on reboot.

**Verify it's running:**
```bash
pm2 list
pm2 logs edschool-backend
```

**Test backend:**
```bash
curl http://localhost:3001/health
```

You should see: `{"status":"ok","timestamp":"..."}`

---

## Step 10: Configure Nginx (Subdirectory Method)

Edit your Nginx config:

```bash
sudo nano /etc/nginx/sites-available/default
```

**Find your existing server block** and add these lines inside it (before the closing `}`):

```nginx
    # EdSchool frontend - subdirectory
    location /edschool {
        alias /var/www/edschool/frontend/dist;
        try_files $uri $uri/ /edschool/index.html;
        index index.html;
    }
    
    # EdSchool API, uploaded files and live bus tracking (websocket)
    location ~ ^/edschool/(api|uploads|socket\.io)/ {
        client_max_body_size 20M;
        rewrite ^/edschool/(.*) /$1 break;
        proxy_pass http://localhost:3001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
    }
```

**Save and test:**
```bash
sudo nginx -t
```

If test passes, reload:
```bash
sudo systemctl reload nginx
```

---

## Step 11: Test Your Application

1. **Open browser:** `http://your-server-ip/edschool`
2. **Or if you have a domain:** `http://your-domain.com/edschool`

You should see the EdSchool login page!

---

## ✅ Quick Verification Checklist

- [ ] Backend running: `pm2 list` shows `edschool-backend` as online
- [ ] Backend health: `curl http://localhost:3001/health` returns OK
- [ ] Frontend accessible: Browser shows EdSchool at `/edschool`
- [ ] No port conflicts: `netstat -tulpn | grep 3001` shows your process

---

## 🔧 Common Commands

```bash
# Restart backend
pm2 restart edschool-backend

# View logs
pm2 logs edschool-backend

# Stop backend
pm2 stop edschool-backend

# Rebuild after code changes
cd /var/www/edschool/backend && npm run build
cd /var/www/edschool/frontend && npm run build
pm2 restart edschool-backend
```

---

## 📌 Update deployment (run after pushing new code)

**Option A – Use the update script (recommended)**

On the VPS, from the project root:

```bash
cd /var/www/edschool
chmod +x scripts/update-vps.sh   # only first time
./scripts/update-vps.sh
```

Or from another directory:

```bash
./scripts/update-vps.sh /var/www/edschool
```

The script pulls the latest code, installs dependencies, builds the backend, stops if the settings are unsafe, saves a database backup in `~/edschool-backups`, runs the migrations, builds the frontend and restarts PM2. It does not back up the uploads folder. Delete backups older than 90 days: the privacy policy promises that.

**Option B – Manual steps**

---

## 📌 After pushing latest update (run these in order)

Run these on the VPS **every time** you deploy a new version (e.g. after `git pull`):

```bash
cd /var/www/edschool

# 1. Install dependencies (if package.json or lockfile changed)
npm install
cd backend && npm install && cd ..
cd frontend && npm install && cd ..

# 2. Backend: Prisma (schema + migrations). Back up the database first: pg_dump edschool_db > backup.sql
cd backend
npx prisma generate
npx prisma migrate deploy
cd ..

# 3. Build backend and frontend
cd backend && npm run build && cd ..
cd frontend && VITE_BASE_PATH=/edschool/ npm run build && cd ..

# 4. Restart the backend
pm2 restart edschool-backend
```

**One-liner** (copy-paste once, runs everything in order):

```bash
cd /var/www/edschool && \
npm install && cd backend && npm install && cd ../frontend && npm install && cd .. && \
cd backend && npx prisma generate && npx prisma migrate deploy && cd .. && \
cd backend && npm run build && cd ../frontend && VITE_BASE_PATH=/edschool/ npm run build && cd .. && \
pm2 restart edschool-backend
```

- Do not run the seed again after the first install.
- **Back up** the database and the uploads folder (`/var/www/edschool/uploads`, or `UPLOAD_DIR`).
- If the app is at the root of a domain, leave out `VITE_BASE_PATH=/edschool/`.
- **Migrations must be in the repo:** The folder `backend/prisma/migrations/` is no longer in `.gitignore`. Commit and push it so the VPS gets migrations and `migrate deploy` can run. If you already had migrations ignored, do a one-time: `git add backend/prisma/migrations/ && git commit -m "Track prisma migrations for deploy" && git push`.
- If **migrate deploy** says "no pending migrations", that’s fine.
- If **seed** still fails with enum error (e.g. migrations weren’t on the server yet), use the one-time SQL fix in the Troubleshooting section below, then run **seed** again.

---

## 🐛 Troubleshooting

### Backend not starting?
```bash
pm2 logs edschool-backend
cd /var/www/edschool/backend
node dist/index.js  # Test directly
```

### Database connection error?
- Check `.env` file has correct `DATABASE_URL`
- Verify database exists: `psql -U edschool_user -d edschool_db -h localhost`
- Check PostgreSQL is running: `sudo systemctl status postgresql`
- Test connection: `psql -U postgres -c "\l"` (list all databases)

### Frontend shows 404?
- Check Nginx config: `sudo nginx -t`
- Check files exist: `ls -la /var/www/edschool/frontend/dist`
- Check Nginx error log: `sudo tail -f /var/log/nginx/error.log`

### Port already in use?
```bash
netstat -tulpn | grep 3001
pm2 list  # Check if process is running
```

### Seed fails: "The table `public.HOD` does not exist" (or other missing table)?
- The migrations were baselined (marked as applied) but their SQL was never run, so tables like HOD, Holiday, ClassMoment, AlertRead, Bus, Route, StudentTransport are missing.
- **Fix:** Run the script that creates all missing tables (safe to run even if some already exist):
  ```bash
  cd /var/www/edschool/backend
  psql "postgresql://edschool_user:YOUR_PASSWORD@localhost:5432/edschool_db" -f prisma/create-missing-tables.sql
  ```
  Then run: `npx prisma db seed`

### "invalid input value for enum UserRole: SUPER_ADMIN" when running seed?
- The database enum is out of date (e.g. only `ADMIN`, `TEACHER`, `PARENT`, `STUDENT`). That usually happens because **migrations were not on the VPS** (they used to be in `.gitignore`; that’s now fixed so migrations are committed).
- **Option A – Use migrations (after next deploy):** Ensure `backend/prisma/migrations/` is in the repo (no longer ignored). On VPS after `git pull` run:
  ```bash
  cd /var/www/edschool/backend
  npx prisma migrate deploy
  npx prisma db seed
  ```
- **Option B – One-time SQL fix (right now):** Run the fix script against your DB, then run the seed. **Do not use `?schema=public`** — `psql` does not accept that and will error.
  ```bash
  cd /var/www/edschool/backend
  # Option 1: URL without query string (replace YOUR_PASSWORD with real password)
  psql "postgresql://edschool_user:YOUR_PASSWORD@localhost:5432/edschool_db" -f prisma/fix-user-role-enum.sql
  # Option 2: Separate args (psql will prompt for password)
  psql -h localhost -p 5432 -U edschool_user -d edschool_db -f prisma/fix-user-role-enum.sql
  npx prisma db seed
  ```
  (Use your real DB user/password from backend `.env`. The script is `backend/prisma/fix-user-role-enum.sql`.)

### Migration failed: "type UserRole already exists" (P3018)
- The database already has the schema (e.g. you ran the enum fix script or an earlier deploy), but Prisma is trying to apply the first migration again and it fails because the types/tables already exist.
- **Fix: baseline the database** — tell Prisma that all migrations are already applied. Run these from the **backend** directory, one by one:

```bash
cd /var/www/edschool/backend

npx prisma migrate resolve --applied "20251129123242_edsch"
npx prisma migrate resolve --applied "20251202175542_add_holiday_relation"
npx prisma migrate resolve --applied "20260123120000_add_class_moment"
npx prisma migrate resolve --applied "20260202072602_db2"
npx prisma migrate resolve --applied "20260216082859_add_alert_read"
npx prisma migrate resolve --applied "20260220130000_add_transport_manager_and_transport"
```

- Then **create the missing tables** (baselining didn’t run the migration SQL, so HOD, Holiday, ClassMoment, AlertRead, Bus, Route, StudentTransport are missing). Run once:
  ```bash
  cd /var/www/edschool/backend
  psql "postgresql://edschool_user:YOUR_PASSWORD@localhost:5432/edschool_db" -f prisma/create-missing-tables.sql
  ```
  (No `?schema=public` in the URL.)
- Then run the seed: `npx prisma db seed`
- From now on, `prisma migrate deploy` will only run **new** migrations (if you add any later). Existing schema is left as-is.

### schooladmin@school.com (or any test user) "Invalid credentials" or not working?
- **Seed was not run on the VPS.** The deployment only runs migrations; test users are created by the seed.
- **Fix:** Run the seed from the **backend** directory (Prisma schema lives there). If you see the enum error above, run `npx prisma migrate deploy` first, then:
  ```bash
  cd /var/www/edschool/backend
  npx prisma db seed
  ```
  Or from project root: `npm run prisma:seed`
- **Password:** Use `password123` for all seed-created users (schooladmin@school.com, superadmin@school.com, etc.).
- If you already ran seed once and changed the DB or re-migrated, run the seed again; it uses `upsert` so it will recreate or update test users.

---

## 📁 Final File Structure

```
/var/www/
├── edumapping/          # Your existing project (port 5000)
│   └── ...
└── edschool/            # New EdSchool project (port 3001)
    ├── backend/
    │   ├── .env         # Your database credentials
    │   ├── dist/        # Built backend
    │   └── ...
    ├── frontend/
    │   ├── .env         # API URL config
    │   ├── dist/        # Built frontend
    │   └── ...
    ├── ecosystem.config.js
    └── logs/
```

---

## 🎉 Done!

Your EdSchool application should now be running at:
- **Frontend:** `http://your-server-ip/edschool`
- **Backend API:** `http://your-server-ip/edschool/api`

Both projects can run simultaneously without conflicts! 🚀

