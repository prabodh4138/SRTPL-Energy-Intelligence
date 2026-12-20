from collections import OrderedDict
from contextlib import asynccontextmanager
import asyncio
import logging
import os
import sys
import threading
import time
from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import Response

logger = logging.getLogger("srtpl.api")

# Add active_app to sys.path so all core components are resolvable
ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
ACTIVE_APP_DIR = os.path.join(ROOT_DIR, "active_app")
if ACTIVE_APP_DIR not in sys.path:
    sys.path.insert(0, ACTIVE_APP_DIR)
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

# Load environment
load_dotenv(os.path.join(ROOT_DIR, ".env"))

# Import routers
from backend.routers.dashboard import router as dashboard_router
from backend.routers.bills import router as bills_router
from backend.routers.bill_analytics import router as bill_analytics_router
from backend.routers.readings import router as readings_router
from backend.routers.validation import router as validation_router
from backend.routers.juno import router as juno_router
from backend.routers.consumers import router as consumers_router
from backend.routers.reports import router as reports_router
from backend.routers.energy_command import router as energy_command_router
from core.supabase_manager import test_database_connection

# In-memory fast cache for database connection state (60s TTL)
_db_cache = {
    "status": "ONLINE",
    "database": "Active",
    "database_message": "Operational in resilient offline/online cache",
    "timestamp": 0.0,
}


def get_cached_db_status(force_refresh: bool = False) -> dict:
    global _db_cache
    now = time.time()
    ttl = 60.0 if _db_cache.get("database") == "CONNECTED" else 10.0
    if not force_refresh and (now - _db_cache["timestamp"] < ttl):
        return _db_cache

    try:
        db_res = test_database_connection()
        is_conn = bool(db_res.get("connected", False))
        status_label = "CONNECTED" if is_conn else db_res.get("status", "LOCAL_OFFLINE")
        safe_msg = (
            "Connected to Supabase PostgreSQL"
            if is_conn
            else f"Database status: {status_label} (check server logs for details)"
        )
        _db_cache = {
            "status": "ONLINE",
            "database": status_label,
            "database_message": safe_msg,
            "connected": is_conn,
            "timestamp": now,
        }
    except Exception:
        logger.exception("Health probe failed")
        _db_cache = {
            "status": "ONLINE",
            "database": "LOCAL_OFFLINE",
            "database_message": "Resilient offline cache active",
            "connected": False,
            "timestamp": now,
        }
    return _db_cache


def _warmup_supabase_background() -> None:
    """Pre-warm Supabase connection pool on server start without blocking startup."""
    try:
        get_cached_db_status(force_refresh=True)
    except Exception:
        pass


@asynccontextmanager
async def lifespan(app: FastAPI):
    if os.getenv("DISABLE_STARTUP_WARMUP", "").lower() != "true":
        t = threading.Thread(target=_warmup_supabase_background, daemon=True)
        t.start()
    yield


app = FastAPI(
    title="SRTPL Energy Intelligence API",
    description="High-performance backend API for SRTPL Power Consumption Analytics and Bill Reconciliation.",
    version="2.0.0",
    lifespan=lifespan,
)

# GZip compress JSON & Excel payloads >= 1 KB to speed up data transfer over network
app.add_middleware(GZipMiddleware, minimum_size=1024)

# CORS configuration with explicit allowed origins (never combine wildcard '*' with credentials=True)
_default_origins = ",".join([
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "https://srtpl-energy-frontend.onrender.com",
])
_raw_origins = os.getenv("ALLOWED_ORIGINS", _default_origins)
_allowed_origins = [o.strip() for o in _raw_origins.split(",") if o.strip()]
_allow_creds = "*" not in _allowed_origins

app.add_middleware(
    CORSMiddleware,
    allow_origins=_allowed_origins or ["http://localhost:5173"],
    allow_credentials=_allow_creds,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization", "X-Admin-Token", "Accept", "Idempotency-Key"],
    expose_headers=["Idempotency-Replayed"],
)

# Read-only API GET endpoints eligible for short private browser/proxy caching.
# Health, mutations, errors, and streaming/download endpoints stay no-store.
_READ_CACHE_PREFIXES = (
    "/api/dashboard/",
    "/api/readings/",
    "/api/validation/",
    "/api/bills/analytics",
    "/api/bills/register",
    "/api/bills/review-queue",
    "/api/bills/rejected-bucket",
    "/api/bills/receipts",
    "/api/bills/allocations",
    "/api/bills/budgets",
    "/api/bills/audit-log",
    "/api/consumers",
    "/api/reports/summary",
    "/api/reports/merged-reconciliation",
    "/api/reports/month-wise-clearance",
    "/api/reports/unbilled-consumers",
)


def _is_cacheable_get(path: str) -> bool:
    if path.startswith(("/api/health", "/api/juno")):
        return False
    if "/download-" in path:
        return False
    return any(path == prefix or path.startswith(prefix + "/") for prefix in _READ_CACHE_PREFIXES)


@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    if request.url.path.startswith("/api/"):
        if (
            request.method in ("GET", "HEAD")
            and response.status_code < 400
            and _is_cacheable_get(request.url.path)
        ):
            response.headers.setdefault("Cache-Control", "private, max-age=10, stale-while-revalidate=20")
        else:
            response.headers.setdefault("Cache-Control", "no-store")
    return response


# ---------------------------------------------------------------------------
# Idempotency-Key middleware for safe mutation retries / double-submit guard
# ---------------------------------------------------------------------------
_IDEMPOTENCY_TTL_SECONDS = float(os.getenv("IDEMPOTENCY_TTL_SECONDS", "600"))
_IDEMPOTENCY_MAX_ENTRIES = max(0, int(os.getenv("IDEMPOTENCY_MAX_ENTRIES", "512")))
_IDEMPOTENCY_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})
_idempotency_cache: "OrderedDict[str, dict]" = OrderedDict()
_idempotency_inflight: dict[str, "asyncio.Future"] = {}


def _replay_idempotent_response(entry: dict) -> Response:
    headers = dict(entry["headers"])
    headers["idempotency-replayed"] = "true"
    return Response(
        content=entry["body"],
        status_code=entry["status_code"],
        headers=headers,
        media_type=entry.get("media_type"),
    )


def _purge_expired_idempotency(now: float) -> None:
    while _idempotency_cache:
        oldest_key = next(iter(_idempotency_cache))
        if _idempotency_cache[oldest_key]["expires_at"] > now:
            break
        _idempotency_cache.pop(oldest_key, None)


@app.middleware("http")
async def idempotency_middleware(request: Request, call_next):
    method = request.method.upper()
    raw_key = request.headers.get("idempotency-key", "")
    idem_key = raw_key.strip()[:200]
    if method not in _IDEMPOTENCY_METHODS or not idem_key:
        return await call_next(request)

    full_key = f"{method}:{request.url.path}:{idem_key}"
    now = time.time()
    _purge_expired_idempotency(now)

    cached = _idempotency_cache.get(full_key)
    if cached:
        _idempotency_cache.move_to_end(full_key)
        return _replay_idempotent_response(cached)

    pending = _idempotency_inflight.get(full_key)
    if pending is not None:
        try:
            await asyncio.wait_for(asyncio.shield(pending), timeout=30.0)
        except Exception:
            pass
        cached = _idempotency_cache.get(full_key)
        if cached:
            _idempotency_cache.move_to_end(full_key)
            return _replay_idempotent_response(cached)

    try:
        loop = asyncio.get_running_loop()
        own_future = loop.create_future()
        _idempotency_inflight[full_key] = own_future
    except Exception:
        own_future = None

    try:
        response = await call_next(request)
        content_type = response.headers.get("content-type", "")
        if (
            own_future is None
            or response.status_code < 200
            or response.status_code >= 300
            or not content_type.startswith("application/json")
            or _IDEMPOTENCY_MAX_ENTRIES <= 0
        ):
            return response

        body = b""
        async for chunk in response.body_iterator:
            body += chunk

        stored_headers = {
            k: v for k, v in response.headers.items() if k.lower() not in ("content-length",)
        }
        replayed = Response(
            content=body,
            status_code=response.status_code,
            headers=stored_headers,
            media_type=response.media_type,
            background=response.background,
        )
        _idempotency_cache[full_key] = {
            "status_code": response.status_code,
            "body": body,
            "headers": stored_headers,
            "media_type": response.media_type,
            "expires_at": time.time() + _IDEMPOTENCY_TTL_SECONDS,
        }
        _idempotency_cache.move_to_end(full_key)
        while len(_idempotency_cache) > _IDEMPOTENCY_MAX_ENTRIES:
            _idempotency_cache.popitem(last=False)
        return replayed
    finally:
        if own_future is not None:
            if not own_future.done():
                own_future.set_result(True)
            _idempotency_inflight.pop(full_key, None)

# Include all 6 module routers
app.include_router(dashboard_router)
app.include_router(readings_router)
app.include_router(validation_router)
app.include_router(juno_router)
app.include_router(bills_router)
app.include_router(bill_analytics_router)
app.include_router(consumers_router)
app.include_router(reports_router)
app.include_router(energy_command_router)


@app.get("/")
@app.get("/health")
@app.get("/api/health")
def health_check(refresh: bool = False):
    """Ultra-fast, sub-millisecond health endpoint for Render and React UI."""
    db_info = get_cached_db_status(force_refresh=refresh)
    return {
        "status": "ONLINE",
        "service": "SRTPL Energy Intelligence FastAPI",
        "version": "2.0.0",
        "database": db_info.get("database", "Active"),
        "database_message": db_info.get("database_message", "Operational in resilient cache"),
        "connected": bool(db_info.get("connected", db_info.get("database") == "CONNECTED")),
        "cached": not refresh,
    }


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("backend.main:app", host="0.0.0.0", port=8000, reload=True)
