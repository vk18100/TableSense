"""All backend settings come from environment variables (see .env.example)."""
import os
from pathlib import Path
from urllib.parse import urlsplit

BASE_DIR = Path(__file__).resolve().parent


def _load_dotenv():
    """Read <project>/.env if it exists (local runs). In Docker the variables come from env_file instead."""
    f = BASE_DIR.parents[1] / ".env"
    if not f.exists():
        return
    for line in f.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            v = v.split(" #")[0].strip().strip('"').strip("'")
            if v:
                os.environ.setdefault(k.strip(), v)


def browser_origins():
    """Trust exact HTTP(S) origins only. Same-origin traffic needs no CORS grant."""
    origins = set()
    for raw in [os.getenv("APP_ORIGIN", ""), *os.getenv("CORS_ORIGINS", "").split(",")]:
        origin = raw.strip().rstrip("/")
        if not origin or "*" in origin or any(c.isspace() for c in origin):
            continue
        try:
            url = urlsplit(origin)
            if (url.scheme in {"http", "https"} and url.hostname and "@" not in url.netloc
                    and not url.path and not url.query and not url.fragment and "\\" not in origin):
                port = url.port
                host = f"[{url.hostname}]" if ":" in url.hostname else url.hostname
                default_port = 443 if url.scheme == "https" else 80
                suffix = f":{port}" if port is not None and port != default_port else ""
                origins.add(f"{url.scheme}://{host}{suffix}")
        except ValueError:
            continue
    return sorted(origins)


_load_dotenv()
BROWSER_ORIGINS = browser_origins()
DATABASE_URL = os.getenv("DATABASE_URL", f"sqlite:///{BASE_DIR.parent / 'data' / 'tablesense.db'}")
PLATFORM_ADMIN_ACCOUNT = os.getenv("PLATFORM_ADMIN_ACCOUNT", "").strip()
AUTH_ENABLED = os.getenv("AUTH_ENABLED", "false").lower() == "true"
JWT_SECRET = os.getenv("JWT_SECRET", "change-me-in-production")
INGEST_API_KEY = os.getenv("INGEST_API_KEY", "")            # empty = no key required
VAPID_PRIVATE_KEY = os.getenv("VAPID_PRIVATE_KEY", "")      # run tools/gen_vapid.py
VAPID_PUBLIC_KEY = os.getenv("VAPID_PUBLIC_KEY", "")
VAPID_SUBJECT = os.getenv("VAPID_SUBJECT", "mailto:admin@example.com")
LOCAL_UTC_OFFSET_MIN = int(os.getenv("LOCAL_UTC_OFFSET_MIN", "0"))  # India = 330, used to bucket hours
LAYOUT_FILE = Path(os.getenv("LAYOUT_FILE", str(BASE_DIR / "layout.json")))
FORECAST_FILE = Path(os.getenv("FORECAST_FILE", str(BASE_DIR.parent / "data" / "forecast.json")))
ALERT_CHECK_SECONDS = int(os.getenv("ALERT_CHECK_SECONDS", "5"))
SEED_USERS = os.getenv("SEED_USERS", "true").lower() == "true"
MANAGER_PASSWORD = os.getenv("MANAGER_PASSWORD", "manager123")
WAITER_PASSWORD = os.getenv("WAITER_PASSWORD", "waiter123")

PASSWORD_RESET_SECRET = os.getenv("PASSWORD_RESET_SECRET", "")
EMAIL_PROVIDER = os.getenv("EMAIL_PROVIDER", "resend").strip().lower()
RESEND_API_KEY = os.getenv("RESEND_API_KEY", "")
BREVO_API_KEY = os.getenv("BREVO_API_KEY", "")
RESET_EMAIL_FROM = os.getenv("RESET_EMAIL_FROM", "")
MANAGER_RECOVERY_EMAIL = os.getenv("MANAGER_RECOVERY_EMAIL", "")
WAITER_RECOVERY_EMAIL = os.getenv("WAITER_RECOVERY_EMAIL", "")

DEFAULT_SETTINGS = {
    "service_due_minutes": 5,     # seated this long with no 'served' tap -> red alert
    "clearing_alert_minutes": 2,   # guests left, table still dirty this long -> alert
    "escalate_minutes": 3,         # service alert unanswered this long -> manager escalation
    "tables_per_waiter": 4,
    "open_hour": 11,
    "close_hour": 22,
}
