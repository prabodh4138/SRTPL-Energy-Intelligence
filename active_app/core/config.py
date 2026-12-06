import base64
import json
import os
import threading
from dataclasses import dataclass
from pathlib import Path
from dotenv import dotenv_values, load_dotenv

ROOT = Path(__file__).resolve().parents[2]
ENV_PATH = ROOT / ".env"
if ENV_PATH.exists():
    load_dotenv(ENV_PATH)
else:
    load_dotenv()

_DOTENV_LOCK = threading.Lock()
_DOTENV_CACHE: dict[str, tuple[int, dict[str, str]]] = {}


def _read_dotenv_cached(env_file: Path) -> dict[str, str]:
    """Read .env values with mtime_ns caching to avoid repeated disk I/O per DB call."""
    if not env_file.exists():
        return {}
    try:
        mtime_ns = env_file.stat().st_mtime_ns
    except OSError:
        mtime_ns = -1
    key = str(env_file)
    with _DOTENV_LOCK:
        cached = _DOTENV_CACHE.get(key)
        if cached and cached[0] == mtime_ns and mtime_ns >= 0:
            return cached[1]
    raw_vals = dotenv_values(env_file)
    parsed = {k: str(v).strip() for k, v in raw_vals.items() if v}
    if mtime_ns >= 0:
        with _DOTENV_LOCK:
            _DOTENV_CACHE[key] = (mtime_ns, parsed)
    return parsed


def extract_jwt_ref(token: str) -> str | None:
    """Return the Supabase project `ref` claim if `token` is a 3-part JWT, else None."""
    if not token or token.count(".") != 2:
        return None
    try:
        payload_b64 = token.split(".")[1]
        padded = payload_b64 + "=" * ((4 - len(payload_b64) % 4) % 4)
        payload = json.loads(base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8"))
        ref = payload.get("ref")
        return str(ref).strip() if ref else None
    except Exception:
        return None


def extract_url_ref(url: str) -> str | None:
    """Extract the project reference subdomain from a https://<ref>.supabase.co URL."""
    if not url:
        return None
    clean = url.strip().lower()
    if clean.startswith("https://") or clean.startswith("http://"):
        host = clean.split("://", 1)[1].split("/", 1)[0]
        if host.endswith(".supabase.co"):
            return host.split(".", 1)[0] or None
    return None


def _read_st_secrets() -> dict[str, str]:
    try:
        import streamlit as st
        if hasattr(st, "secrets"):
            return {
                k: str(st.secrets[k]).strip()
                for k in ("SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_KEY", "SUPABASE_ANON_KEY", "DATABASE_URL")
                if k in st.secrets and st.secrets[k]
            }
    except Exception:
        pass
    return {}


def resolve_supabase_credentials(root_dir: Path | None = None) -> tuple[str, str]:
    """
    Resolve `(supabase_url, supabase_key)` cleanly across OS env, Streamlit secrets, and `.env`.
    Prevents unrelated OS-level JWT keys (different project `ref`) from shadowing matching project credentials.
    """
    env_file = (root_dir or ROOT) / ".env"
    dotenv_vals = _read_dotenv_cached(env_file)

    st_vals = _read_st_secrets()

    url = (
        os.getenv("SUPABASE_URL", "").strip()
        or st_vals.get("SUPABASE_URL", "")
        or dotenv_vals.get("SUPABASE_URL", "")
    )
    target_ref = extract_url_ref(url)

    key_names = ("SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_KEY", "SUPABASE_ANON_KEY")
    candidates: list[str] = []
    for source in (
        {k: os.getenv(k, "").strip() for k in key_names},
        st_vals,
        dotenv_vals,
    ):
        for k in key_names:
            val = source.get(k, "")
            if val and val not in candidates:
                candidates.append(val)

    selected_key = ""
    if target_ref:
        # Prefer first candidate that is non-JWT or matches the target project's ref
        for cand in candidates:
            jwt_ref = extract_jwt_ref(cand)
            if jwt_ref is None or jwt_ref == target_ref:
                selected_key = cand
                break
    if not selected_key and candidates:
        selected_key = candidates[0]

    if not url and selected_key:
        jwt_ref = extract_jwt_ref(selected_key)
        if jwt_ref:
            url = f"https://{jwt_ref}.supabase.co"
        else:
            url = "https://jorbbbimkjbpatgkayda.supabase.co"

    return url, selected_key


def _get_secret(key: str, default: str = "") -> str:
    val = os.getenv(key, "")
    if val:
        return val.strip()
    st_vals = _read_st_secrets()
    if key in st_vals:
        return st_vals[key]
    return default


_RESOLVED_URL, _RESOLVED_KEY = resolve_supabase_credentials()


@dataclass(frozen=True)
class Settings:
    app_name: str = os.getenv("APP_NAME", "SRTPL Power Consumption Analytics")
    app_env: str = os.getenv("APP_ENV", "production")
    supabase_key: str = _RESOLVED_KEY
    supabase_url: str = _RESOLVED_URL


settings = Settings()
