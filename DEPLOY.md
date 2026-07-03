# Deploying OpenLicense

OpenLicense has two deployable pieces:

* **Dashboard** — a static site (`dashboard/`). Vercel is a perfect, free fit.
* **Backend API** — a FastAPI app that needs a **persistent disk** for its
  SQLite database and RSA key files.

> **Why not the backend on Vercel too?** Vercel's serverless functions run on a
> read-only, ephemeral filesystem. SQLite writes and the auto-generated
> `private_key.pem` would be lost between requests, breaking validation. The
> recommended setup below puts the dashboard on Vercel and the API on a host
> with a real disk (Render or Railway) — both have free tiers. An all-Vercel
> path (with an external database) is documented at the end.

---

## Recommended: Dashboard on Vercel + API on Render (100% free)

### Part A — Deploy the API on Render

1. Push the project to a GitHub repo.
2. Go to **render.com → New → Web Service** and select your repo.
3. Configure:
   * **Root Directory:** `backend`
   * **Runtime:** Python 3
   * **Build Command:** `pip install -r requirements.txt`
   * **Start Command:** `uvicorn main:app --host 0.0.0.0 --port $PORT`
4. Under **Environment**, add:
   * `OPENLICENSE_ADMIN_KEY` = a long random string (your dashboard password)
   * (optional) `OPENLICENSE_BBB_SECRET`, `OPENLICENSE_POLYMART_SECRET`,
     `OPENLICENSE_TEBEX_SECRET` for marketplace webhooks
5. Add a **Disk** (Render → your service → Disks): mount path `/data`,
   size 1 GB. Then set `OPENLICENSE_DB=/data/openlicense.db` so the database
   persists. (Also move the key files there — see "Persisting the RSA key".)
6. Deploy. Your API is now at `https://your-service.onrender.com`.

Test it: open `https://your-service.onrender.com/docs`.

### Part B — Deploy the dashboard on Vercel

1. Go to **vercel.com → Add New → Project** and import the same repo.
2. Configure:
   * **Root Directory:** `dashboard`
   * **Framework Preset:** Other (it's plain static files)
   * No build command needed.
3. Deploy. Your dashboard is at `https://your-project.vercel.app`.
4. Open it → **Settings** tab → enter:
   * **API base URL:** `https://your-service.onrender.com`
   * **Admin API key:** the `OPENLICENSE_ADMIN_KEY` you set on Render
5. Save. The dashboard is now live against your backend.

### Deploy the dashboard with the Vercel CLI (alternative)

```bash
npm i -g vercel
cd dashboard
vercel            # follow prompts; accept defaults
vercel --prod     # promote to production
```

---

## Persisting the RSA key

`private_key.pem` signs every validation response. If it changes, all clients
that cached the old public key will reject responses until they refetch.

On a host with a mounted disk (Render/Railway), keep the keys on the disk:

```bash
# one-time, in a shell on the host (or bake into a start script)
export KEY_DIR=/data
```

Or generate the key once locally and load it from an environment variable.
Generate a pair:

```bash
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out private_key.pem
openssl rsa -in private_key.pem -pubout -out public_key.pem
```

Keep `private_key.pem` secret; never commit it to git.

---

## Railway (instead of Render)

1. **railway.app → New Project → Deploy from GitHub repo.**
2. Set the service root to `backend`, start command
   `uvicorn main:app --host 0.0.0.0 --port $PORT`.
3. Add a **Volume** mounted at `/data`, set `OPENLICENSE_DB=/data/openlicense.db`.
4. Add the same environment variables as the Render steps.

---

## All-Vercel option (advanced)

If you want the API on Vercel too, you must swap SQLite for a hosted database
and load the RSA key from an env var. The repo already includes
`backend/vercel.json` and `backend/api/index.py` so the app boots as a Vercel
Python function. To make it production-ready on Vercel you'd:

1. Create a free Postgres database (Neon, Supabase, or Vercel Postgres) and
   port the SQLite queries in `main.py` to it (or use an ORM).
2. Store the RSA private key in a Vercel environment variable and load it in
   `ensure_keys()` instead of writing a file.
3. Import the project into Vercel with **Root Directory:** `backend`.

For personal use, the Render/Railway path above is simpler and stays free —
recommend starting there. Ask if you'd like the Postgres version wired up.

---

## Custom domain

Both Vercel and Render let you attach a custom domain for free. Point the
dashboard at e.g. `panel.yoursite.com` and the API at `api.yoursite.com`, then
update the API URL in the dashboard's Settings.
