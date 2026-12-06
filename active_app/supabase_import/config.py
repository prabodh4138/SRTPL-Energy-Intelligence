import os
from dataclasses import dataclass

@dataclass(frozen=True)
class Settings:
    supabase_url: str = ""
    supabase_key: str = ""
    storage_bucket: str = "energy-original-files"
    parser_version: str = "0.1.0"


def load_settings() -> Settings:
    try:
        from core.config import resolve_supabase_credentials
    except ImportError:
        from active_app.core.config import resolve_supabase_credentials

    url, key = resolve_supabase_credentials()
    return Settings(supabase_url=url, supabase_key=key)
