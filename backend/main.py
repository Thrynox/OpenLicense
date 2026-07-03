"""
OpenLicense — a free, self-hostable plugin licensing system.

Feature parity with cloud licensing panels:
  * RSA public-key signed validation responses (anti-tamper)
  * Nonce validation (anti-replay)
  * License expiration, max-IP limits, IP blacklists, manual disable
  * Server usage tracking via session heartbeats
  * Validation analytics (success / rejected over time)
  * Full REST management API (plugins, licenses, blacklists)
  * Marketplace webhooks: BuiltByBit, Polymart (Voxel Shop), Tebex

Run:
    pip install -r requirements.txt
    python main.py            # http://localhost:8000  (docs at /docs)

Everything is stored in a local SQLite file (openlicense.db) — zero external services.
"""

import os
import hmac
import json
import base64
import hashlib
import secrets
import sqlite3
import datetime as dt
from contextlib import contextmanager
from typing import Optional, List

from fastapi import FastAPI, HTTPException, Depends, Header, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa, padding

# --------------------------------------------------------------------------- #
#  Configuration
# --------------------------------------------------------------------------- #
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.environ.get("OPENLICENSE_DB", os.path.join(BASE_DIR, "openlicense.db"))
PRIVATE_KEY_PATH = os.path.join(BASE_DIR, "private_key.pem")
PUBLIC_KEY_PATH = os.path.join(BASE_DIR, "public_key.pem")

# Bootstrap admin API key. Change this via env var in production.
ADMIN_API_KEY = os.environ.get("OPENLICENSE_ADMIN_KEY", "ol_dev_admin_key_change_me")

# Marketplace webhook secrets (set your own in production via env vars)
BBB_WEBHOOK_SECRET = os.environ.get("OPENLICENSE_BBB_SECRET", "")
TEBEX_WEBHOOK_SECRET = os.environ.get("OPENLICENSE_TEBEX_SECRET", "")
POLYMART_WEBHOOK_SECRET = os.environ.get("OPENLICENSE_POLYMART_SECRET", "")

# A server is considered "active" if it sent a heartbeat within this many seconds.
ACTIVE_SERVER_WINDOW = 600  # 10 minutes


# --------------------------------------------------------------------------- #
#  RSA key management  (auto-generates a 2048-bit key pair on first run)
# --------------------------------------------------------------------------- #
def ensure_keys():
    if os.path.exists(PRIVATE_KEY_PATH) and os.path.exists(PUBLIC_KEY_PATH):
        return
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    with open(PRIVATE_KEY_PATH, "wb") as f:
        f.write(key.private_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PrivateFormat.PKCS8,
            encryption_algorithm=serialization.NoEncryption(),
        ))
    with open(PUBLIC_KEY_PATH, "wb") as f:
        f.write(key.public_key().public_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PublicFormat.SubjectPublicKeyInfo,
        ))


def load_private_key():
    with open(PRIVATE_KEY_PATH, "rb") as f:
        return serialization.load_pem_private_key(f.read(), password=None)


def public_key_pem() -> str:
    with open(PUBLIC_KEY_PATH, "rb") as f:
        return f.read().decode()


def sign_payload(data: dict) -> str:
    """Sign the deterministic JSON of `data` and return a base64 RSA signature.

    The client rebuilds the same field set, canonicalises it the same way,
    and verifies with the public key. Any tampering breaks the signature.
    """
    message = canonical_json(data).encode()
    signature = load_private_key().sign(
        message,
        padding.PKCS1v15(),
        hashes.SHA256(),
    )
    return base64.b64encode(signature).decode()


def canonical_json(data: dict) -> str:
    """Stable ordering so client & server sign identical bytes."""
    return json.dumps(data, sort_keys=True, separators=(",", ":"))


# --------------------------------------------------------------------------- #
#  Database
# --------------------------------------------------------------------------- #
@contextmanager
def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db():
    with get_db() as db:
        db.executescript("""
        CREATE TABLE IF NOT EXISTS plugins (
            id           TEXT PRIMARY KEY,
            name         TEXT NOT NULL,
            icon         TEXT,
            mp_type      TEXT,           -- Polymart | BuiltByBit | Tebex | NULL
            mp_id        TEXT,
            mp_url       TEXT,
            created_at   TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS licenses (
            key          TEXT PRIMARY KEY,
            plugin_id    TEXT NOT NULL,
            max_ips      INTEGER NOT NULL DEFAULT 1,
            expires_on   TEXT,           -- ISO date or 'Never'
            user         TEXT,
            disabled     INTEGER NOT NULL DEFAULT 0,
            created_at   TEXT NOT NULL,
            FOREIGN KEY (plugin_id) REFERENCES plugins(id)
        );

        CREATE TABLE IF NOT EXISTS license_ips (
            license_key  TEXT NOT NULL,
            ip           TEXT NOT NULL,
            first_seen   TEXT NOT NULL,
            PRIMARY KEY (license_key, ip)
        );

        CREATE TABLE IF NOT EXISTS blacklists (
            id           TEXT PRIMARY KEY,
            ip           TEXT NOT NULL UNIQUE,
            reason       TEXT,
            created_at   TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS validations (
            id           INTEGER PRIMARY KEY AUTOINCREMENT,
            plugin_id    TEXT,
            license_key  TEXT,
            ip           TEXT,
            status       TEXT NOT NULL,
            created_at   TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sessions (
            session_id   TEXT PRIMARY KEY,
            license_key  TEXT NOT NULL,
            plugin_id    TEXT,
            ip           TEXT,
            last_seen    TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_lic_plugin ON licenses(plugin_id);
        CREATE INDEX IF NOT EXISTS idx_val_plugin ON validations(plugin_id);
        CREATE INDEX IF NOT EXISTS idx_val_created ON validations(created_at);
        """)


# --------------------------------------------------------------------------- #
#  Helpers
# --------------------------------------------------------------------------- #
def now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat()


def gen_plugin_id() -> str:
    # 8-char alphanumeric, matching the familiar dashboard-URL style
    alphabet = "abcdefghijklmnopqrstuvwxyz0123456789"
    return "".join(secrets.choice(alphabet) for _ in range(8))


def gen_license_key() -> str:
    # UUID-style key (alphanumeric + hyphens, <= 36 chars)
    import uuid
    return str(uuid.uuid4())


def client_ip(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for")
    if fwd:
        return fwd.split(",")[0].strip()
    return request.client.host if request.client else "0.0.0.0"


def require_api_key(x_api_key: Optional[str] = Header(None)):
    if x_api_key != ADMIN_API_KEY:
        raise HTTPException(status_code=401, detail="Invalid or missing API key")
    return x_api_key


# --------------------------------------------------------------------------- #
#  Pydantic models
# --------------------------------------------------------------------------- #
class PluginCreate(BaseModel):
    name: str
    icon: Optional[str] = None
    marketplace_type: Optional[str] = None      # Polymart | BuiltByBit | Tebex
    marketplace_id: Optional[str] = None
    marketplace_url: Optional[str] = None


class PluginUpdate(BaseModel):
    name: Optional[str] = None
    icon: Optional[str] = None
    marketplace_type: Optional[str] = None
    marketplace_id: Optional[str] = None
    marketplace_url: Optional[str] = None


class LicenseCreate(BaseModel):
    max_ips: int = Field(1, ge=1)
    expires_on: str = "Never"                    # ISO date or 'Never'
    user: Optional[str] = None
    key: Optional[str] = None                    # optional pre-set key


class LicenseUpdate(BaseModel):
    max_ips: Optional[int] = None
    expires_on: Optional[str] = None
    user: Optional[str] = None
    disabled: Optional[bool] = None


class BlacklistCreate(BaseModel):
    ip: str
    reason: Optional[str] = None


class BlacklistUpdate(BaseModel):
    ip: Optional[str] = None
    reason: Optional[str] = None


# --------------------------------------------------------------------------- #
#  App
# --------------------------------------------------------------------------- #
app = FastAPI(
    title="OpenLicense API",
    description="Free, self-hostable plugin licensing with RSA-signed validation.",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def _startup():
    ensure_keys()
    init_db()


# --------------------------------------------------------------------------- #
#  Public: RSA public key + validation endpoint
# --------------------------------------------------------------------------- #
@app.get("/publickey")
def get_public_key():
    """Return the PEM public key clients use to verify signatures."""
    return {"publicKey": public_key_pem()}


def record_validation(db, plugin_id, key, ip, status):
    db.execute(
        "INSERT INTO validations (plugin_id, license_key, ip, status, created_at) VALUES (?,?,?,?,?)",
        (plugin_id, key, ip, status, now_iso()),
    )


LICENSE_MSG = {
    "valid": "License is valid",
    "invalid_format": "License key has an invalid format",
    "not_found": "No license found for this key and plugin",
    "expired": "License has expired",
    "max_ips": "License has reached its maximum IP count",
    "blacklisted": "This IP address is blacklisted",
    "disabled": "This license has been disabled",
    "invalid_polymart": "Polymart ownership verification failed",
    "server_error": "An internal error occurred during validation",
}


def build_signed_response(plugin_id, key, status, nonce):
    payload = {
        "pluginId": plugin_id,
        "message": LICENSE_MSG.get(status, ""),
        "key": key,
        "status": status,
        "nonce": nonce,
    }
    payload["signature"] = sign_payload(payload)
    return payload


@app.get("/validate/{plugin_id}/{key}")
def validate_license(
    plugin_id: str,
    key: str,
    request: Request,
    nonce: str,
    sessionId: Optional[str] = None,
):
    """Validate a license key. Returns an RSA-signed, nonce-bound response."""
    ip = client_ip(request)

    # format check: alphanumeric + hyphens, max 36 chars
    if not key or len(key) > 36 or not all(c.isalnum() or c == "-" for c in key):
        with get_db() as db:
            record_validation(db, plugin_id, key, ip, "invalid_format")
        return build_signed_response(plugin_id, key, "invalid_format", nonce)

    with get_db() as db:
        # blacklist check
        row = db.execute("SELECT 1 FROM blacklists WHERE ip = ?", (ip,)).fetchone()
        if row:
            record_validation(db, plugin_id, key, ip, "blacklisted")
            return build_signed_response(plugin_id, key, "blacklisted", nonce)

        lic = db.execute(
            "SELECT * FROM licenses WHERE key = ? AND plugin_id = ?", (key, plugin_id)
        ).fetchone()
        if not lic:
            record_validation(db, plugin_id, key, ip, "not_found")
            return build_signed_response(plugin_id, key, "not_found", nonce)

        if lic["disabled"]:
            record_validation(db, plugin_id, key, ip, "disabled")
            return build_signed_response(plugin_id, key, "disabled", nonce)

        # expiration
        if lic["expires_on"] and lic["expires_on"] != "Never":
            try:
                exp = dt.datetime.fromisoformat(lic["expires_on"])
                if exp.tzinfo is None:
                    exp = exp.replace(tzinfo=dt.timezone.utc)
                if dt.datetime.now(dt.timezone.utc) > exp:
                    record_validation(db, plugin_id, key, ip, "expired")
                    return build_signed_response(plugin_id, key, "expired", nonce)
            except ValueError:
                pass

        # IP limit
        known = db.execute(
            "SELECT ip FROM license_ips WHERE license_key = ?", (key,)
        ).fetchall()
        known_ips = {r["ip"] for r in known}
        if ip not in known_ips:
            if len(known_ips) >= lic["max_ips"]:
                record_validation(db, plugin_id, key, ip, "max_ips")
                return build_signed_response(plugin_id, key, "max_ips", nonce)
            db.execute(
                "INSERT OR IGNORE INTO license_ips (license_key, ip, first_seen) VALUES (?,?,?)",
                (key, ip, now_iso()),
            )

        # session heartbeat (server tracking)
        if sessionId:
            db.execute(
                """INSERT INTO sessions (session_id, license_key, plugin_id, ip, last_seen)
                   VALUES (?,?,?,?,?)
                   ON CONFLICT(session_id) DO UPDATE SET last_seen=excluded.last_seen, ip=excluded.ip""",
                (sessionId, key, plugin_id, ip, now_iso()),
            )

        record_validation(db, plugin_id, key, ip, "valid")
        return build_signed_response(plugin_id, key, "valid", nonce)


# --------------------------------------------------------------------------- #
#  Public: end-user license checker (limited fields, no auth)
# --------------------------------------------------------------------------- #
@app.get("/check/{plugin_id}/{key}")
def end_user_check(plugin_id: str, key: str):
    """Public lookup for buyers. Exposes only safe fields."""
    with get_db() as db:
        lic = db.execute(
            "SELECT * FROM licenses WHERE key = ? AND plugin_id = ?", (key, plugin_id)
        ).fetchone()
        if not lic:
            return {"found": False, "status": "not_found"}

        cutoff = (dt.datetime.now(dt.timezone.utc)
                  - dt.timedelta(seconds=ACTIVE_SERVER_WINDOW)).isoformat()
        active = db.execute(
            "SELECT COUNT(*) c FROM sessions WHERE license_key = ? AND last_seen > ?",
            (key, cutoff),
        ).fetchone()["c"]

        status = "valid"
        if lic["disabled"]:
            status = "disabled"
        elif lic["expires_on"] and lic["expires_on"] != "Never":
            try:
                exp = dt.datetime.fromisoformat(lic["expires_on"])
                if exp.tzinfo is None:
                    exp = exp.replace(tzinfo=dt.timezone.utc)
                if dt.datetime.now(dt.timezone.utc) > exp:
                    status = "expired"
            except ValueError:
                pass

        return {
            "found": True,
            "status": status,
            "expiresOn": lic["expires_on"] or "Never",
            "activeServers": active,
        }


# --------------------------------------------------------------------------- #
#  Management API: plugins  (API-key protected)
# --------------------------------------------------------------------------- #
def plugin_to_dict(row):
    mp = None
    if row["mp_type"]:
        mp = {"type": row["mp_type"], "id": row["mp_id"], "url": row["mp_url"]}
    return {
        "id": row["id"],
        "name": row["name"],
        "icon": row["icon"],
        "marketplace": mp,
        "createdAt": row["created_at"],
    }


@app.get("/plugins")
def list_plugins(_=Depends(require_api_key)):
    with get_db() as db:
        rows = db.execute("SELECT * FROM plugins ORDER BY created_at DESC").fetchall()
        return [plugin_to_dict(r) for r in rows]


@app.post("/plugins")
def create_plugin(body: PluginCreate, _=Depends(require_api_key)):
    pid = gen_plugin_id()
    with get_db() as db:
        db.execute(
            """INSERT INTO plugins (id, name, icon, mp_type, mp_id, mp_url, created_at)
               VALUES (?,?,?,?,?,?,?)""",
            (pid, body.name, body.icon, body.marketplace_type,
             body.marketplace_id, body.marketplace_url, now_iso()),
        )
        row = db.execute("SELECT * FROM plugins WHERE id = ?", (pid,)).fetchone()
        return plugin_to_dict(row)


@app.get("/plugins/{plugin_id}")
def get_plugin(plugin_id: str, _=Depends(require_api_key)):
    with get_db() as db:
        row = db.execute("SELECT * FROM plugins WHERE id = ?", (plugin_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Plugin not found")
        return plugin_to_dict(row)


@app.patch("/plugins/{plugin_id}")
def update_plugin(plugin_id: str, body: PluginUpdate, _=Depends(require_api_key)):
    with get_db() as db:
        row = db.execute("SELECT * FROM plugins WHERE id = ?", (plugin_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Plugin not found")
        fields, vals = [], []
        mapping = {
            "name": body.name, "icon": body.icon,
            "mp_type": body.marketplace_type, "mp_id": body.marketplace_id,
            "mp_url": body.marketplace_url,
        }
        for col, val in mapping.items():
            if val is not None:
                fields.append(f"{col} = ?")
                vals.append(val)
        if fields:
            vals.append(plugin_id)
            db.execute(f"UPDATE plugins SET {', '.join(fields)} WHERE id = ?", vals)
        row = db.execute("SELECT * FROM plugins WHERE id = ?", (plugin_id,)).fetchone()
        return plugin_to_dict(row)


@app.delete("/plugins/{plugin_id}")
def delete_plugin(plugin_id: str, _=Depends(require_api_key)):
    with get_db() as db:
        db.execute("DELETE FROM licenses WHERE plugin_id = ?", (plugin_id,))
        db.execute("DELETE FROM plugins WHERE id = ?", (plugin_id,))
        return {"message": "Plugin and associated licenses deleted"}


# --------------------------------------------------------------------------- #
#  Management API: licenses
# --------------------------------------------------------------------------- #
def license_to_dict(db, row):
    ips = db.execute(
        "SELECT ip FROM license_ips WHERE license_key = ?", (row["key"],)
    ).fetchall()
    cutoff = (dt.datetime.now(dt.timezone.utc)
              - dt.timedelta(seconds=ACTIVE_SERVER_WINDOW)).isoformat()
    active = db.execute(
        "SELECT COUNT(*) c FROM sessions WHERE license_key = ? AND last_seen > ?",
        (row["key"], cutoff),
    ).fetchone()["c"]
    return {
        "key": row["key"],
        "pluginId": row["plugin_id"],
        "maxIps": row["max_ips"],
        "expiresOn": row["expires_on"] or "Never",
        "user": row["user"],
        "disabled": bool(row["disabled"]),
        "usedIps": [r["ip"] for r in ips],
        "activeServers": active,
        "createdAt": row["created_at"],
    }


@app.get("/plugins/{plugin_id}/licenses")
def list_licenses(plugin_id: str, _=Depends(require_api_key)):
    with get_db() as db:
        rows = db.execute(
            "SELECT * FROM licenses WHERE plugin_id = ? ORDER BY created_at DESC",
            (plugin_id,),
        ).fetchall()
        return [license_to_dict(db, r) for r in rows]


@app.post("/plugins/{plugin_id}/licenses")
def create_license(plugin_id: str, body: LicenseCreate, _=Depends(require_api_key)):
    with get_db() as db:
        plugin = db.execute("SELECT 1 FROM plugins WHERE id = ?", (plugin_id,)).fetchone()
        if not plugin:
            raise HTTPException(404, "Plugin not found")
        key = body.key or gen_license_key()
        db.execute(
            """INSERT INTO licenses (key, plugin_id, max_ips, expires_on, user, disabled, created_at)
               VALUES (?,?,?,?,?,0,?)""",
            (key, plugin_id, body.max_ips, body.expires_on, body.user, now_iso()),
        )
        row = db.execute("SELECT * FROM licenses WHERE key = ?", (key,)).fetchone()
        return license_to_dict(db, row)


@app.get("/licenses/{license_key}")
def get_license(license_key: str, _=Depends(require_api_key)):
    with get_db() as db:
        row = db.execute("SELECT * FROM licenses WHERE key = ?", (license_key,)).fetchone()
        if not row:
            raise HTTPException(404, "License not found")
        return license_to_dict(db, row)


@app.patch("/licenses/{license_key}")
def update_license(license_key: str, body: LicenseUpdate, _=Depends(require_api_key)):
    with get_db() as db:
        row = db.execute("SELECT * FROM licenses WHERE key = ?", (license_key,)).fetchone()
        if not row:
            raise HTTPException(404, "License not found")
        fields, vals = [], []
        if body.max_ips is not None:
            fields.append("max_ips = ?"); vals.append(body.max_ips)
        if body.expires_on is not None:
            fields.append("expires_on = ?"); vals.append(body.expires_on)
        if body.user is not None:
            fields.append("user = ?"); vals.append(body.user)
        if body.disabled is not None:
            fields.append("disabled = ?"); vals.append(1 if body.disabled else 0)
        if fields:
            vals.append(license_key)
            db.execute(f"UPDATE licenses SET {', '.join(fields)} WHERE key = ?", vals)
        row = db.execute("SELECT * FROM licenses WHERE key = ?", (license_key,)).fetchone()
        return license_to_dict(db, row)


@app.delete("/licenses/{license_key}")
def delete_license(license_key: str, _=Depends(require_api_key)):
    with get_db() as db:
        db.execute("DELETE FROM license_ips WHERE license_key = ?", (license_key,))
        db.execute("DELETE FROM licenses WHERE key = ?", (license_key,))
        return {"message": "License deleted"}


@app.post("/licenses/{license_key}/reset-ips")
def reset_license_ips(license_key: str, _=Depends(require_api_key)):
    """Clear the recorded IPs for a license (customer changed servers)."""
    with get_db() as db:
        db.execute("DELETE FROM license_ips WHERE license_key = ?", (license_key,))
        return {"message": "IP list reset"}


# --------------------------------------------------------------------------- #
#  Management API: blacklists
# --------------------------------------------------------------------------- #
def blacklist_to_dict(row):
    return {"id": row["id"], "ip": row["ip"], "reason": row["reason"],
            "createdAt": row["created_at"]}


@app.get("/blacklists")
def list_blacklists(_=Depends(require_api_key)):
    with get_db() as db:
        rows = db.execute("SELECT * FROM blacklists ORDER BY created_at DESC").fetchall()
        return [blacklist_to_dict(r) for r in rows]


@app.post("/blacklists")
def create_blacklist(body: BlacklistCreate, _=Depends(require_api_key)):
    bid = secrets.token_hex(8)
    with get_db() as db:
        try:
            db.execute(
                "INSERT INTO blacklists (id, ip, reason, created_at) VALUES (?,?,?,?)",
                (bid, body.ip, body.reason, now_iso()),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(409, "IP already blacklisted")
        row = db.execute("SELECT * FROM blacklists WHERE id = ?", (bid,)).fetchone()
        return blacklist_to_dict(row)


@app.get("/blacklists/{bid}")
def get_blacklist(bid: str, _=Depends(require_api_key)):
    with get_db() as db:
        row = db.execute("SELECT * FROM blacklists WHERE id = ?", (bid,)).fetchone()
        if not row:
            raise HTTPException(404, "Blacklist entry not found")
        return blacklist_to_dict(row)


@app.patch("/blacklists/{bid}")
def update_blacklist(bid: str, body: BlacklistUpdate, _=Depends(require_api_key)):
    with get_db() as db:
        row = db.execute("SELECT * FROM blacklists WHERE id = ?", (bid,)).fetchone()
        if not row:
            raise HTTPException(404, "Blacklist entry not found")
        fields, vals = [], []
        if body.ip is not None:
            fields.append("ip = ?"); vals.append(body.ip)
        if body.reason is not None:
            fields.append("reason = ?"); vals.append(body.reason)
        if fields:
            vals.append(bid)
            db.execute(f"UPDATE blacklists SET {', '.join(fields)} WHERE id = ?", vals)
        row = db.execute("SELECT * FROM blacklists WHERE id = ?", (bid,)).fetchone()
        return blacklist_to_dict(row)


@app.delete("/blacklists/{bid}")
def delete_blacklist(bid: str, _=Depends(require_api_key)):
    with get_db() as db:
        db.execute("DELETE FROM blacklists WHERE id = ?", (bid,))
        return {"message": "Blacklist entry removed"}


# --------------------------------------------------------------------------- #
#  Analytics + active servers
# --------------------------------------------------------------------------- #
@app.get("/analytics/summary")
def analytics_summary(_=Depends(require_api_key)):
    with get_db() as db:
        plugins = db.execute("SELECT COUNT(*) c FROM plugins").fetchone()["c"]
        licenses = db.execute("SELECT COUNT(*) c FROM licenses").fetchone()["c"]
        checks = db.execute("SELECT COUNT(*) c FROM validations").fetchone()["c"]
        cutoff = (dt.datetime.now(dt.timezone.utc)
                  - dt.timedelta(seconds=ACTIVE_SERVER_WINDOW)).isoformat()
        active = db.execute(
            "SELECT COUNT(DISTINCT session_id) c FROM sessions WHERE last_seen > ?",
            (cutoff,),
        ).fetchone()["c"]
        return {
            "pluginsProtected": plugins,
            "licensesGenerated": licenses,
            "licenseChecks": checks,
            "activeServers": active,
        }


@app.get("/analytics/validations")
def analytics_validations(days: int = 14, _=Depends(require_api_key)):
    """Daily successful vs rejected validation counts for charting."""
    with get_db() as db:
        start = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=days)).isoformat()
        rows = db.execute(
            """SELECT substr(created_at,1,10) d,
                      SUM(CASE WHEN status='valid' THEN 1 ELSE 0 END) valid,
                      SUM(CASE WHEN status!='valid' THEN 1 ELSE 0 END) rejected
               FROM validations WHERE created_at > ?
               GROUP BY d ORDER BY d""",
            (start,),
        ).fetchall()
        return [{"date": r["d"], "valid": r["valid"], "rejected": r["rejected"]} for r in rows]


# --------------------------------------------------------------------------- #
#  Marketplace webhooks
# --------------------------------------------------------------------------- #
def issue_license_for_marketplace(plugin_id: str, user: str, max_ips: int = 3,
                                  expires_on: str = "Never") -> str:
    with get_db() as db:
        plugin = db.execute("SELECT 1 FROM plugins WHERE id = ?", (plugin_id,)).fetchone()
        if not plugin:
            raise HTTPException(404, "Plugin not found for this marketplace resource")
        key = gen_license_key()
        db.execute(
            """INSERT INTO licenses (key, plugin_id, max_ips, expires_on, user, disabled, created_at)
               VALUES (?,?,?,?,?,0,?)""",
            (key, plugin_id, max_ips, expires_on, user, now_iso()),
        )
        return key


@app.post("/builtbybit")
async def builtbybit_webhook(request: Request):
    """BuiltByBit external-license-key webhook.

    Configure on BuiltByBit:
        Placeholder: %%__BBB_LICENSE__%%
        Type:        External license key
        URL:         https://your-host/builtbybit
        Secret:      <OPENLICENSE_BBB_SECRET>
    Returns a plain license key string that BBB embeds into the delivered jar.
    """
    body = await request.body()
    provided = request.headers.get("secret") or request.query_params.get("secret")
    if BBB_WEBHOOK_SECRET and not hmac.compare_digest(provided or "", BBB_WEBHOOK_SECRET):
        raise HTTPException(401, "Invalid webhook secret")
    try:
        data = json.loads(body or "{}")
    except json.JSONDecodeError:
        data = dict(request.query_params)
    resource_id = str(data.get("resource_id") or data.get("resourceId") or "")
    user = str(data.get("user_id") or data.get("username") or "bbb-user")
    with get_db() as db:
        plugin = db.execute(
            "SELECT id FROM plugins WHERE mp_type='BuiltByBit' AND mp_id=?", (resource_id,)
        ).fetchone()
    if not plugin:
        raise HTTPException(404, "No plugin mapped to this BuiltByBit resource")
    key = issue_license_for_marketplace(plugin["id"], user)
    return JSONResponse(content=key)  # BBB stores the returned string as the license


@app.post("/polymart")
async def polymart_webhook(request: Request):
    """Polymart (Voxel Shop) purchase webhook -> issues a license key."""
    data = dict((await request.form())) if request.headers.get("content-type","").startswith("application/x-www-form") else {}
    if not data:
        try:
            data = json.loads(await request.body() or "{}")
        except json.JSONDecodeError:
            data = dict(request.query_params)
    provided = data.get("secret") or request.headers.get("secret")
    if POLYMART_WEBHOOK_SECRET and not hmac.compare_digest(str(provided or ""), POLYMART_WEBHOOK_SECRET):
        raise HTTPException(401, "Invalid webhook secret")
    resource_id = str(data.get("product_id") or data.get("resource_id") or "")
    user = str(data.get("user") or data.get("username") or "polymart-user")
    with get_db() as db:
        plugin = db.execute(
            "SELECT id FROM plugins WHERE mp_type='Polymart' AND mp_id=?", (resource_id,)
        ).fetchone()
    if not plugin:
        raise HTTPException(404, "No plugin mapped to this Polymart resource")
    key = issue_license_for_marketplace(plugin["id"], user)
    return {"success": True, "license": key}


@app.post("/tebex")
async def tebex_webhook(request: Request):
    """Tebex purchase/webhook -> issues a license key (email it to the buyer)."""
    raw = await request.body()
    signature = request.headers.get("x-signature", "")
    if TEBEX_WEBHOOK_SECRET:
        expected = hmac.new(TEBEX_WEBHOOK_SECRET.encode(),
                            raw + TEBEX_WEBHOOK_SECRET.encode(),
                            hashlib.sha256).hexdigest()
        if not hmac.compare_digest(signature, expected):
            raise HTTPException(401, "Invalid Tebex signature")
    try:
        data = json.loads(raw or "{}")
    except json.JSONDecodeError:
        data = {}
    # Tebex sends a validation ping on setup
    if data.get("type") == "validation.webhook":
        return {"id": data.get("id")}
    package_id = str(
        (data.get("subject", {}).get("products", [{}]) or [{}])[0].get("id")
        or data.get("package_id") or ""
    )
    user = str(data.get("subject", {}).get("customer", {}).get("email")
               or data.get("email") or "tebex-user")
    with get_db() as db:
        plugin = db.execute(
            "SELECT id FROM plugins WHERE mp_type='Tebex' AND mp_id=?", (package_id,)
        ).fetchone()
    if not plugin:
        raise HTTPException(404, "No plugin mapped to this Tebex package")
    key = issue_license_for_marketplace(plugin["id"], user)
    return {"success": True, "license": key, "user": user}


# --------------------------------------------------------------------------- #
#  Entrypoint
# --------------------------------------------------------------------------- #
if __name__ == "__main__":
    import uvicorn
    ensure_keys()
    init_db()
    uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("PORT", 8000)))
