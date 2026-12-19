import asyncio
import logging
import os
import re
from dataclasses import dataclass
from typing import Any, Awaitable, Callable, Dict, List, Optional, Set

logger = logging.getLogger(__name__)

EVAL_MODES = ("Classical", "Neural", "Hybrid")
MODEL_MODES = ("Neural", "Hybrid")

_INFO_PATTERNS = {
    "depth": re.compile(r"\bdepth (\d+)"),
    "nodes": re.compile(r"\bnodes (\d+)"),
    "nps": re.compile(r"\bnps (\d+)"),
    "time_ms": re.compile(r"\btime (\d+)"),
}
_SCORE_PATTERN = re.compile(r"\bscore (cp|mate) (-?\d+)")
_EVALSTATS_PATTERN = re.compile(r"evalstats mode (\w+) value_evals (\d+) policy_evals (\d+)")
_MODEL_SHAPE_PATTERN = re.compile(r"\((\d+)b (\d+)c (\d+)a\)")
_VALUE_NETWORK_PATTERN = re.compile(r"\) value network (\d+)$")
# Receives the result so far each time the engine finishes a depth.
ProgressCallback = Callable[[Dict[str, Any]], Awaitable[None]]
# Strong references to background tasks that reap killed engine processes.
_reapers: Set["asyncio.Task[int]"] = set()


@dataclass(frozen=True)
class SearchOptions:
    """Evaluation settings for one search. ``neural_weight`` only matters in Hybrid."""

    eval_mode: str = "Classical"
    neural_weight: int = 50
    use_policy: bool = False

    @property
    def needs_model(self) -> bool:
        return self.eval_mode in MODEL_MODES or self.use_policy


class UciEngineProcess:
    """One UCI engine process driven over stdio. Callers serialize access with ``lock``.

    The engine's stderr is discarded: everything the backend needs (including model load
    errors) is reported on stdout, and an undrained pipe would eventually block the engine.
    """

    def __init__(self, binary_path: str, model_path: str = "", hash_mb: int = 64):
        self.binary_path = binary_path
        self.model_path = model_path
        self.hash_mb = hash_mb

        self.process: Optional[asyncio.subprocess.Process] = None
        self.lock = asyncio.Lock()
        self._ready = False
        self.eof = False
        self.model_loaded = False
        self.model_error: Optional[str] = None
        self.model_details: Dict[str, Any] = {}
        # Options last sent to the engine, so unchanged ones are not resent before each search.
        self._options: Optional[SearchOptions] = None

    async def start(self, handshake_timeout: float = 5.0) -> bool:
        """Launches the engine and loads the model if one is configured.

        A model that fails to load leaves the engine usable in Classical mode; the reason
        is kept in ``model_error``.
        """
        if not os.path.exists(self.binary_path):
            return False

        self.eof = False
        self._options = None
        # Argument list without a shell; nothing client-supplied reaches the command line.
        try:
            self.process = await asyncio.create_subprocess_exec(
                self.binary_path,
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.DEVNULL,
            )
        except OSError as exc:
            logger.error("engine launch failed: %s", exc)
            return False

        if not await self._read_until("uciok", handshake_timeout, command="uci"):
            self.kill()
            return False

        await self.send_command(f"setoption name Hash value {self.hash_mb}")
        self.model_loaded = False
        self.model_error = None
        self.model_details = {}
        if self.model_path:
            # Sent even if the file looks missing: the engine reports the exact reason.
            await self.send_command(f"setoption name ModelPath value {os.path.abspath(self.model_path)}")
        await self.send_command("isready")
        deadline = asyncio.get_running_loop().time() + handshake_timeout
        while True:
            line = await self.read_line(deadline - asyncio.get_running_loop().time())
            if line is None:
                self.kill()
                return False
            if line.startswith("info string loaded model"):
                self.model_loaded = True
                shape = _MODEL_SHAPE_PATTERN.search(line)
                if shape:
                    self.model_details = {"blocks": int(shape.group(1)), "channels": int(shape.group(2))}
                value_network = _VALUE_NETWORK_PATTERN.search(line)
                if value_network:
                    self.model_details["value_hidden"] = int(value_network.group(1))
            elif line.startswith("info string model error:"):
                self.model_error = line.split(":", 1)[1].strip() or "unknown error"
            elif line == "readyok":
                break

        self._ready = True
        return True

    def is_alive(self) -> bool:
        return self._ready and self.process is not None and self.process.returncode is None

    async def send_command(self, cmd: str) -> None:
        if self.process and self.process.stdin:
            self.process.stdin.write(f"{cmd}\n".encode())
            await self.process.stdin.drain()

    async def read_line(self, timeout: float = 5.0) -> Optional[str]:
        """Returns the next stdout line, or None on timeout or end of stream."""
        if not self.process or not self.process.stdout or timeout <= 0:
            return None
        try:
            raw = await asyncio.wait_for(self.process.stdout.readline(), timeout=timeout)
        except asyncio.TimeoutError:
            return None
        if not raw:  # EOF: the engine exited.
            self.eof = True
            return None
        return raw.decode(errors="replace").strip()

    async def _read_until(self, token: str, timeout: float, command: str) -> bool:
        await self.send_command(command)
        deadline = asyncio.get_running_loop().time() + timeout
        while True:
            line = await self.read_line(deadline - asyncio.get_running_loop().time())
            if line is None:
                return False
            if line == token:
                return True

    async def _configure(self, options: SearchOptions) -> None:
        previous = self._options
        if previous is None or previous.eval_mode != options.eval_mode:
            await self.send_command(f"setoption name EvalMode value {options.eval_mode}")
        if previous is None or previous.neural_weight != options.neural_weight:
            await self.send_command(f"setoption name NeuralWeight value {options.neural_weight}")
        if previous is None or previous.use_policy != options.use_policy:
            await self.send_command(f"setoption name UsePolicy value {'true' if options.use_policy else 'false'}")
        self._options = options

    async def analyze_position(
        self,
        fen: str,
        depth: int = 8,
        movetime_ms: Optional[int] = None,
        timeout: float = 10.0,
        options: SearchOptions = SearchOptions(),
        on_progress: Optional[ProgressCallback] = None,
    ) -> Dict[str, Any]:
        """Runs one search. Callers must hold ``lock`` and pass an already validated FEN.

        With both ``depth`` and ``movetime_ms`` the search stops at whichever comes first.
        If the caller is cancelled mid-search the process is killed, so no search output
        can leak into the next job that uses this worker.
        """
        try:
            await self._configure(options)
            return await self._analyze(fen, depth, movetime_ms, timeout, on_progress)
        except BaseException:
            self.kill()
            raise

    async def _analyze(
        self,
        fen: str,
        depth: int,
        movetime_ms: Optional[int],
        timeout: float,
        on_progress: Optional[ProgressCallback],
    ) -> Dict[str, Any]:
        await self.send_command("ucinewgame")
        await self.send_command(f"position fen {fen}")
        await self.send_command(f"go depth {depth}" + (f" movetime {movetime_ms}" if movetime_ms else ""))

        result: Dict[str, Any] = {"fen": fen, "best_move": None, "depth": None, "nodes": None,
                                  "nps": None, "time_ms": None, "score_cp": None, "score_mate": None,
                                  "pv": [], "eval_mode": None, "value_evals": None, "policy_evals": None}
        loop = asyncio.get_running_loop()
        deadline = loop.time() + timeout
        stopped = False
        while True:
            remaining = deadline - loop.time()
            if remaining <= 0 and not stopped:
                # Ask for the best move so far, then allow one second for it to arrive.
                await self.send_command("stop")
                stopped = True
                deadline = loop.time() + 1.0
                continue
            line = await self.read_line(remaining)
            if line is None:
                if stopped or self.eof:
                    self.kill()
                    return {"error": "Search timed out before receiving bestmove", "timeout": True}
                continue

            if line.startswith("info string evalstats"):
                stats = _EVALSTATS_PATTERN.search(line)
                if stats:
                    result["eval_mode"] = stats.group(1)
                    result["value_evals"] = int(stats.group(2))
                    result["policy_evals"] = int(stats.group(3))
            elif line.startswith("info string"):
                continue
            elif line.startswith("info"):
                for key, pattern in _INFO_PATTERNS.items():
                    match = pattern.search(line)
                    if match:
                        result[key] = int(match.group(1))
                if " pv " in line:
                    result["pv"] = line.split(" pv ", 1)[1].split()
                score = _SCORE_PATTERN.search(line)
                if score:
                    kind, value = score.group(1), int(score.group(2))
                    result["score_cp"] = value if kind == "cp" else None
                    result["score_mate"] = value if kind == "mate" else None
                if on_progress is not None and result["pv"]:
                    await on_progress({**result, "best_move": result["pv"][0]})
            elif line.startswith("bestmove"):
                tokens = line.split()
                result["best_move"] = tokens[1] if len(tokens) >= 2 else None
                return result

    def kill(self) -> None:
        """Terminates the process immediately; the pool starts a fresh one on next use."""
        self._ready = False
        process, self.process = self.process, None
        if process is None or process.returncode is not None:
            return
        try:
            process.kill()
        except (OSError, ProcessLookupError):
            return
        # Reap in the background so the pipes are closed and no zombie is left.
        try:
            reaper = asyncio.get_running_loop().create_task(process.wait())
        except RuntimeError:  # no running loop
            return
        _reapers.add(reaper)
        reaper.add_done_callback(_reapers.discard)

    async def close(self) -> None:
        self._ready = False
        if self.process is None:
            return
        try:
            await self.send_command("quit")
            await asyncio.wait_for(self.process.wait(), timeout=2.0)
        except Exception:  # noqa: BLE001 - any failure falls through to kill()
            pass
        self.kill()


class BoundedEnginePool:
    """Fixed number of persistent engine processes behind a bounded wait queue.

    Each job holds one worker exclusively, and every analysis starts with ``ucinewgame``.
    ``eval_mode``, ``use_policy`` and ``neural_weight`` are the defaults for requests that
    do not choose their own. A request that needs the model while none is loaded is
    refused; the server-wide default falls back to Classical and reports it.
    """

    def __init__(
        self,
        binary_path: str,
        max_workers: int = 4,
        max_queue_size: int = 100,
        eval_mode: str = "Classical",
        model_path: str = "",
        use_policy: bool = False,
        neural_weight: int = 50,
        hash_mb: int = 64,
    ):
        if eval_mode not in EVAL_MODES:
            raise ValueError(f"eval_mode must be one of {EVAL_MODES}, got {eval_mode!r}")
        self.binary_path = binary_path
        self.max_workers = max(1, max_workers)
        self.max_queue_size = max(0, max_queue_size)
        self.eval_mode = eval_mode
        self.model_path = model_path
        self.use_policy = use_policy
        self.neural_weight = neural_weight
        self.hash_mb = hash_mb

        self.active_count = 0
        self.waiting_count = 0
        # Model error from the most recent worker start, kept even when that start failed.
        self.model_error: Optional[str] = None
        self._workers: List[Optional[UciEngineProcess]] = [None] * self.max_workers
        self._available: asyncio.Queue  # type: ignore[type-arg]
        self._initialised = False
        self._init_lock = asyncio.Lock()

    async def _ensure_initialised(self) -> None:
        """Lazily creates the slot queue on first use, inside the running event loop."""
        if self._initialised:
            return
        async with self._init_lock:
            if self._initialised:
                return
            self._available = asyncio.Queue(maxsize=self.max_workers)
            for i in range(self.max_workers):
                self._available.put_nowait(i)
            self._initialised = True

    def default_options(self, model_loaded: bool) -> SearchOptions:
        """Server defaults; model-based defaults fall back to Classical without a model."""
        mode = self.eval_mode if model_loaded or self.eval_mode not in MODEL_MODES else "Classical"
        return SearchOptions(mode, self.neural_weight, self.use_policy and model_loaded)

    async def _worker_for(self, slot: int) -> Optional[UciEngineProcess]:
        worker = self._workers[slot]
        if worker is not None and worker.is_alive():
            return worker
        if worker is not None:
            await worker.close()
        worker = UciEngineProcess(self.binary_path, model_path=self.model_path, hash_mb=self.hash_mb)
        started = await worker.start()
        self.model_error = worker.model_error
        # A server configured for Neural evaluation without a usable model is not ready:
        # there is no honest default to fall back to.
        if started and self.eval_mode == "Neural" and not worker.model_loaded:
            self.model_error = self.model_error or "No model path configured"
            await worker.close()
            started = False
        if not started:
            self._workers[slot] = None
            logger.warning("engine worker %d failed to start", slot)
            return None
        self._workers[slot] = worker
        return worker

    def _status(self, worker: Optional[UciEngineProcess]) -> Dict[str, Any]:
        if worker is None:
            return {"engine_ready": False, "model_ready": False, "fallback_active": False,
                    "model_error": self.model_error, "model_details": {},
                    "default_options": self.default_options(False)}
        defaults = self.default_options(worker.model_loaded)
        fallback = self.eval_mode != defaults.eval_mode or self.use_policy != defaults.use_policy
        return {"engine_ready": True, "model_ready": worker.model_loaded, "fallback_active": fallback,
                "model_error": worker.model_error, "model_details": worker.model_details,
                "default_options": defaults}

    async def ping_readiness(self) -> Dict[str, Any]:
        """Engine and model status: engine_ready, model_ready, fallback_active, model_error,
        model_details and default_options.

        Uses a free worker if there is one. When every worker is busy it reports the
        state of the running workers instead of waiting behind analysis jobs.
        """
        await self._ensure_initialised()
        try:
            slot = self._available.get_nowait()
        except asyncio.QueueEmpty:
            alive = [w for w in self._workers if w is not None and w.is_alive()]
            return self._status(alive[0] if alive else None)
        try:
            return self._status(await self._worker_for(slot))
        finally:
            self._available.put_nowait(slot)

    async def execute_analysis(
        self,
        fen: str,
        depth: int,
        movetime_ms: Optional[int] = None,
        timeout: float = 10.0,
        eval_mode: Optional[str] = None,
        neural_weight: Optional[int] = None,
        use_policy: Optional[bool] = None,
        on_progress: Optional[ProgressCallback] = None,
    ) -> Dict[str, Any]:
        """Runs one analysis. ``fen`` must already be validated and normalized.

        Unset evaluation options take the server defaults.
        """
        await self._ensure_initialised()
        if eval_mode is not None and eval_mode not in EVAL_MODES:
            raise ValueError(f"eval_mode must be one of {EVAL_MODES}, got {eval_mode!r}")

        if self._available.empty() and self.waiting_count >= self.max_queue_size:
            return {"error": "Server busy: maximum analysis queue size reached", "queue_full": True}

        self.waiting_count += 1
        try:
            slot = await self._available.get()
        finally:
            self.waiting_count -= 1

        self.active_count += 1
        try:
            worker = await self._worker_for(slot)
            if worker is None:
                return {"error": "Engine binary not available or failed to start with requested model"}
            defaults = self.default_options(worker.model_loaded)
            options = SearchOptions(
                eval_mode if eval_mode is not None else defaults.eval_mode,
                neural_weight if neural_weight is not None else defaults.neural_weight,
                use_policy if use_policy is not None else defaults.use_policy,
            )
            if options.needs_model and not worker.model_loaded:
                return {"error": "No neural model is loaded", "model_unavailable": True}
            result = await worker.analyze_position(
                fen, depth=depth, movetime_ms=movetime_ms, timeout=timeout, options=options, on_progress=on_progress
            )
            if "error" not in result:
                result["use_policy"] = options.use_policy
                result["neural_weight"] = options.neural_weight if result.get("eval_mode") == "Hybrid" else None
            return result
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001 - reported as a generic engine failure
            logger.exception("engine worker %d failed", slot)
            worker = self._workers[slot]
            if worker is not None:
                worker.kill()
                self._workers[slot] = None
            return {"error": type(exc).__name__}
        finally:
            self.active_count -= 1
            self._available.put_nowait(slot)

    async def shutdown(self) -> None:
        """Stops every worker process."""
        for i, worker in enumerate(self._workers):
            if worker is not None:
                await worker.close()
                self._workers[i] = None
