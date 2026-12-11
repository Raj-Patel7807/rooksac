import os
import shutil
from typing import Annotated, List, Literal

from pydantic import Field, field_validator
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
    # Values are read from the environment and validated here, so a bad setting stops the
    # server at startup with a clear message instead of misbehaving later.
    MAX_CONCURRENT_WORKERS: int = Field(default=4, ge=1, le=64)
    JOB_TIMEOUT_SECONDS: float = Field(default=30.0, gt=0, le=600)
    MAX_QUEUE_SIZE: int = Field(default=100, ge=0)

    # Default evaluation for requests that do not choose one. Neural and Hybrid need a model;
    # without one, Hybrid falls back to Classical (reported by /health) and Neural is not ready.
    ENGINE_EVAL_MODE: Literal["Classical", "Neural", "Hybrid"] = "Classical"
    # Optional .rks file, set by the operator only; clients can never choose a path.
    ENGINE_MODEL_PATH: str = ""
    ENGINE_USE_POLICY: bool = False
    ENGINE_NEURAL_WEIGHT: int = Field(default=50, ge=0, le=100)
    ENGINE_HASH_MB: int = Field(default=64, ge=1, le=1024)

    # Quotas and Limits
    MAX_PGN_FILE_SIZE_BYTES: int = 2 * 1024 * 1024  # 2MB
    MAX_ANALYSIS_DEPTH: int = 32
    MAX_REQUESTS_PER_MINUTE: int = Field(default=120, ge=1)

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
