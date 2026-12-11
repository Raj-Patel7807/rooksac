import os
import shutil
from typing import Annotated, List, Optional

from pydantic import field_validator
from pydantic_settings import BaseSettings, NoDecode


def resolve_engine_binary() -> str:
    env_path = os.getenv("ENGINE_BINARY_PATH")
    if env_path and os.path.exists(env_path):
        return os.path.abspath(env_path)

    # Check standard local and build locations
    candidates = [
        "build/rooksac.exe",
        "build/rooksac",
        "/opt/rooksac/bin/rooksac",
        "out/build/release/engine/apps/rooksac",
        "out/build/debug/engine/apps/rooksac",
    ]
    for c in candidates:
        if os.path.exists(c):
            # Absolute path: Windows cannot spawn relative paths containing '/'.
            return os.path.abspath(c)

    # Fallback to system PATH or default
    which_path = shutil.which("rooksac")
    return which_path if which_path else candidates[0]


class Settings(BaseSettings):
    PROJECT_NAME: str = "RookSac Backend"
    VERSION: str = "1.0.0"
    API_PREFIX: str = "/api/v1"
    ENVIRONMENT: str = os.getenv("ENVIRONMENT", "production")

    # Engine orchestration
    ENGINE_BINARY_PATH: str = resolve_engine_binary()
    MAX_CONCURRENT_WORKERS: int = int(os.getenv("MAX_CONCURRENT_WORKERS", "4"))
    JOB_TIMEOUT_SECONDS: float = float(os.getenv("JOB_TIMEOUT_SECONDS", "30.0"))
    MAX_QUEUE_SIZE: int = int(os.getenv("MAX_QUEUE_SIZE", "100"))

    # Engine evaluation mode & model configuration
    # Modes: Classical, Neural, Hybrid
    ENGINE_EVAL_MODE: str = os.getenv("ENGINE_EVAL_MODE", "Classical")
    # Optional .rks file, set by the operator only; clients can never choose a path.
    ENGINE_MODEL_PATH: str = os.getenv("ENGINE_MODEL_PATH", "")
    ENGINE_USE_POLICY: bool = os.getenv("ENGINE_USE_POLICY", "false").lower() in ("true", "1", "yes")
    ENGINE_NEURAL_WEIGHT: int = int(os.getenv("ENGINE_NEURAL_WEIGHT", "50"))
    ENGINE_HASH_MB: int = int(os.getenv("ENGINE_HASH_MB", "64"))

    # Quotas and Limits
    MAX_PGN_FILE_SIZE_BYTES: int = 2 * 1024 * 1024  # 2MB
    MAX_ANALYSIS_DEPTH: int = 32
    MAX_REQUESTS_PER_MINUTE: int = int(os.getenv("MAX_REQUESTS_PER_MINUTE", "120"))

    # Comma-separated lists. NoDecode stops pydantic-settings from parsing these
    # environment values as JSON, which rejected the documented "a,b" form.
    # Exact proxy IPs whose X-Forwarded-For header is trusted for the client IP.
    TRUSTED_PROXIES: Annotated[List[str], NoDecode] = ["127.0.0.1", "::1"]
    # Origins allowed by CORS and the WebSocket origin check.
    ALLOWED_ORIGINS: Annotated[List[str], NoDecode] = [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ]

    @field_validator("TRUSTED_PROXIES", "ALLOWED_ORIGINS", mode="before")
    @classmethod
    def _split_comma_list(cls, value: object) -> object:
        if isinstance(value, str):
            return [item.strip() for item in value.split(",") if item.strip()]
        return value

settings = Settings()
