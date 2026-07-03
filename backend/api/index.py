# Vercel serverless entrypoint.
# Vercel looks for an ASGI/WSGI `app` in files under /api.
# NOTE: Vercel's filesystem is read-only + ephemeral, so SQLite and the
# generated .pem key files do NOT persist between invocations. To run the
# backend on Vercel you must use an external database and load the RSA keys
# from environment variables. See DEPLOY.md ("All-Vercel option").
import sys, os
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from main import app  # noqa: E402
