from typing import Any, Dict, List, Literal, Optional

import chess
from pydantic import BaseModel, Field

# Longest legal FEN is well under 100 characters; anything longer is rejected before parsing.
MAX_FEN_LENGTH = 100

EvalMode = Literal["Classical", "Neural", "Hybrid"]


def normalize_fen(fen: str) -> str:
    """Returns python-chess's canonical FEN for a legal position, or raises ValueError.

    Only this normalized string is ever sent to the engine, so newlines or extra UCI
    commands in client input can never reach the engine's stdin.
    """
    if len(fen) > MAX_FEN_LENGTH:
        raise ValueError("FEN is too long")
    try:
        board = chess.Board(fen)
    except ValueError as exc:
        raise ValueError("Malformed FEN string provided") from exc
    if not board.is_valid():
        raise ValueError("FEN describes an illegal position")
    return board.fen()


class AnalysisRequest(BaseModel):
    fen: str = Field(..., max_length=MAX_FEN_LENGTH, description="Position in Forsyth-Edwards Notation")
    depth: int = Field(default=8, ge=1, le=32, description="Target search depth")
    movetime_ms: Optional[int] = Field(
        default=None, ge=10, le=60000, description="Move time cap in ms; the search stops at depth or time, whichever comes first"
    )
    eval_mode: Optional[EvalMode] = Field(default=None, description="Evaluation mode; the server default when unset")
    neural_weight: Optional[int] = Field(default=None, ge=0, le=100, description="Neural share of a Hybrid evaluation, in percent")
    use_policy: Optional[bool] = Field(default=None, description="Order moves with the policy network")


class AnalysisResponse(BaseModel):
    job_id: str
    status: str
    fen: str
    best_move: Optional[str] = None
    depth: Optional[int] = None
    nodes: Optional[int] = None
    nps: Optional[int] = None
    score_cp: Optional[int] = None
    score_mate: Optional[int] = Field(default=None, description="Moves to mate from the side to move's view")
    time_ms: Optional[int] = None
    pv: List[str] = Field(default_factory=list, description="Principal variation in UCI notation")
    eval_mode: Optional[str] = Field(default=None, description="Evaluation mode the engine actually used")
    neural_weight: Optional[int] = Field(default=None, description="Neural share in percent (Hybrid only)")
    use_policy: Optional[bool] = None
    value_evals: Optional[int] = Field(default=None, description="Network value evaluations the search ran")
    policy_evals: Optional[int] = Field(default=None, description="Network policy evaluations the search ran")


class HealthResponse(BaseModel):
    status: str
    version: str
    engine_ready: bool
    model_ready: bool
    eval_mode: str = Field(description="Mode used by requests that do not choose one")
    configured_eval_mode: str = Field(description="ENGINE_EVAL_MODE as configured")
    available_modes: List[str] = Field(description="Modes a request may choose")
    use_policy: bool = Field(description="Policy ordering default for requests that do not choose")
    neural_weight: int
    fallback_active: bool = Field(description="A configured model-based default is running on Classical")
    model_error: Optional[str] = Field(default=None, description="Why the configured model did not load")
    model_details: Optional[Dict[str, Any]] = None
    active_workers: int
    queue_size: int
    max_workers: int


class PgnImportRequest(BaseModel):
    pgn_text: str


class PgnImportResponse(BaseModel):
    game_id: str
    moves_count: int
    result: str
