# OpenLicense

A free, self-hostable plugin licensing system. Issue and validate license keys
for Minecraft plugins (or any software that can make an HTTP request), with
RSA-signed responses, replay protection, expiration, IP limits, blacklists,
usage analytics, and marketplace auto-delivery — all running on infrastructure
you control at zero cost.

```
openlicense/
├── backend/       FastAPI + SQLite API (validation, management, webhooks)
│   ├── main.py
│   └── requirements.txt
├── dashboard/     Web panel (works in demo mode, connects to your backend)
│   ├── index.html
│   ├── styles.css
│   └── app.js
└── client/
    └── OpenLicense.java   Drop-in client for Bukkit/Spigot/Paper plugins
```

---

## 1. Run the backend

```bash
cd backend
pip install -r requirements.txt
python main.py
```

The server starts on `http://localhost:8000`. On first run it:

* generates an RSA key pair (`private_key.pem` / `public_key.pem`)
* creates a SQLite database (`openlicense.db`)

Interactive API docs live at `http://localhost:8000/docs`.

**Set your admin key** (used by the dashboard and management API):

```bash
export OPENLICENSE_ADMIN_KEY="pick-a-long-random-string"
```

---

## 2. Open the dashboard

Open `dashboard/index.html` in a browser. It starts in **demo mode** with
sample data so you can explore every screen offline.

To connect it to your backend, go to **Settings** and enter:

* **API base URL** — e.g. `http://localhost:8000`
* **Admin API key** — the value of `OPENLICENSE_ADMIN_KEY`

Every screen (overview, plugins, licenses, blacklist, checker) then switches to
live data from your server.

---

## 3. Protect a plugin

1. In the dashboard, create a **plugin** and copy its 8-character Plugin ID.
2. Copy `client/OpenLicense.java` into your project and set `API_BASE` to your host.
3. Validate on startup:

```java
if (!OpenLicense.validateKey(this, "yourPluginId")) {
    getServer().getPluginManager().disablePlugin(this);
    return;
}
```

4. Generate a **license** in the dashboard and give the key to your customer.
   They paste it into `openlicense.txt` in the plugin's data folder.

**How it's secured:** each check sends a random nonce; the server signs the
response with its private key; the client verifies with the public key and
confirms the nonce matches. Tampered or replayed responses are rejected.

---

## 4. Non-Minecraft software

Any app that can make an HTTP GET can use OpenLicense:

```
GET /validate/{pluginId}/{key}?nonce={uuid}&sessionId={uuid}
```

The response is RSA-signed JSON with a `status` field
(`valid`, `expired`, `max_ips`, `blacklisted`, `disabled`, `not_found`,
`invalid_format`, `server_error`). Fetch the public key from `/publickey` to
verify the signature.

---

## 5. Marketplace auto-delivery

Set a plugin's marketplace type + resource ID in its dashboard settings, then
point the marketplace's webhook at your backend. A license key is issued
automatically on each purchase.

| Marketplace | Webhook URL              | Secret env var                |
|-------------|--------------------------|-------------------------------|
| BuiltByBit  | `POST /builtbybit`       | `OPENLICENSE_BBB_SECRET`      |
| Polymart    | `POST /polymart`         | `OPENLICENSE_POLYMART_SECRET`|
| Tebex       | `POST /tebex`            | `OPENLICENSE_TEBEX_SECRET`   |

For BuiltByBit, add an **External license key** placeholder
`%%__BBB_LICENSE__%%` with URL `https://your-host/builtbybit` and your secret;
the returned key is embedded into the delivered jar.

---

## 6. Free hosting options

The backend is a single FastAPI app with a SQLite file — it runs on any free tier:

* **Render / Railway / Fly.io** — deploy the `backend/` folder; start command
  `uvicorn main:app --host 0.0.0.0 --port $PORT`.
* **A free VPS / your own machine** — `python main.py`.
* **Dashboard** — it's static; host on GitHub Pages, Cloudflare Pages, Netlify,
  or open the file directly.

Keep `private_key.pem` safe and persistent — it's what signs every validation.
On platforms with ephemeral disks, mount a volume for `openlicense.db` and the
key files, or store the key in an environment variable and load it at startup.

---

## Environment variables

| Variable                       | Purpose                              | Default                        |
|--------------------------------|--------------------------------------|--------------------------------|
| `OPENLICENSE_ADMIN_KEY`        | Management API / dashboard key       | `ol_dev_admin_key_change_me`   |
| `OPENLICENSE_DB`               | SQLite path                          | `backend/openlicense.db`       |
| `PORT`                         | HTTP port                            | `8000`                         |
| `OPENLICENSE_BBB_SECRET`       | BuiltByBit webhook secret            | (unset = no check)             |
| `OPENLICENSE_POLYMART_SECRET`  | Polymart webhook secret              | (unset = no check)             |
| `OPENLICENSE_TEBEX_SECRET`     | Tebex webhook secret                 | (unset = no check)             |

---

*Built as an independent, original implementation. Not affiliated with any
commercial licensing service.*
