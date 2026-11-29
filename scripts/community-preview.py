"""Serve the built community acceptance workspace at http://127.0.0.1:4197."""
import os
import sys
from pathlib import Path
from uuid import UUID, uuid4, uuid5
from flask import abort, send_file

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "artifacts" / "community-preview"
if os.getenv("VERCEL"):
    raise SystemExit("Run this preview on your local computer.")
if not (DATA / "dist" / "index.html").is_file():
    raise SystemExit("Build frontend with POSTERFLOW_LOCAL_OWN_KEY=1 and --outDir ../artifacts/community-preview/dist first.")

# The fixture accounts may only write to the explicitly selected test project.
# Credentials are scoped to the community adapters, not to the other workspaces.
for key in list(os.environ):
    if key.startswith(("PLATFORM_", "SUPABASE_", "VITE_", "APIMART_", "BUYTOKEN_", "PAYMENT_", "BLOB_", "IMAGE_API_", "OPENROUTER_", "ADMIN_", "COMMUNITY_")):
        del os.environ[key]


def read_settings(env_path, names):
    settings = {}
    if not env_path.exists():
        return settings
    for line in env_path.read_text(encoding="utf-8-sig").splitlines():
        key, delimiter, value = line.strip().partition("=")
        clean_value = value.strip().strip("'\"")
        if delimiter and clean_value and key.strip() in names:
            settings[key.strip()] = clean_value
    return settings


target = read_settings(ROOT / ".env.community.local", {"COMMUNITY_PREVIEW_PROJECT_REF"}).get("COMMUNITY_PREVIEW_PROJECT_REF")
if target:
    # This is the PosterFlow-AI-2.0 project in the TEST organization.
    if target != "eiwwokxkbrowosahfaxv":
        raise SystemExit("Use the separate PosterFlow TEST project for the local fixture accounts.")
    settings = read_settings(ROOT / ".env", {"SUPABASE_URL", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY"})
    url = settings.get("SUPABASE_URL", "").rstrip("/")
    secret = settings.get("SUPABASE_SECRET_KEY") or settings.get("SUPABASE_SERVICE_ROLE_KEY")
    if url != f"https://{target}.supabase.co" or not secret:
        raise SystemExit("The local Supabase configuration does not match the selected test project.")
    os.environ.update(COMMUNITY_DB_BACKEND="supabase", COMMUNITY_STORAGE_URL=url,
                      COMMUNITY_STORAGE_SECRET_KEY=secret, COMMUNITY_STORAGE_BUCKET="posterflow-community-preview")

os.environ.update(POSTERFLOW_COMMUNITY_PREVIEW="1", COMMUNITY_LOCAL_DEMO="1", DATA_DIR=str(DATA),
                  COMMUNITY_DB_PATH=str(DATA / "community.sqlite3"), IMAGE_STORAGE_BACKEND="local")
sys.path.insert(0, str(ROOT))
from backend.server import app
from backend.community_routes import local_request

if target:
    from backend.community_store import CommunityStore
    from backend.community_supabase import SupabaseCommunityStore
    from backend.supabase_service import SupabaseGateway

    owner_file = DATA / "demo-identity"
    try:
        with owner_file.open("x", encoding="ascii") as f:
            f.write(str(uuid4()))
    except FileExistsError:
        pass
    namespace = UUID(owner_file.read_text(encoding="ascii").strip())
    app.extensions["community_preview"] = {
        "store": SupabaseCommunityStore(SupabaseGateway(base_url=url, service_key=secret)),
        "sessions": CommunityStore(DATA / "community.sqlite3"),
        "accounts": {role: str(uuid5(namespace, role)) for role in ("creator", "reader", "admin")},
    }

@app.get("/_vercel/insights/script.js")
def local_analytics():
    return "", 204, {"Content-Type": "application/javascript"}

@app.get("/_preview/community-accounts")
def preview_accounts():
    if not local_request():
        abort(404)
    response = send_file(ROOT / "scripts" / "community-preview-assets" / "accounts.html")
    response.headers.update({"Cache-Control": "no-store", "X-Frame-Options": "DENY"})
    return response

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=int(os.getenv("POSTERFLOW_PREVIEW_PORT", "4197")), threaded=True, use_reloader=False, debug=False)
