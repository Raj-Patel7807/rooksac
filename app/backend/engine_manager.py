import asyncio
import logging
import os
import re
from typing import Any, Dict, List, Optional, Set, Tuple

logger = logging.getLogger(__name__)

EVAL_MODES = ("Classical", "Neural", "Hybrid")

_INFO_PATTERNS = {
    "depth": re.compile(r"\bdepth (\d+)"),
    "nodes": re.compile(r"\bnodes (\d+)"),
    "nps": re.compile(r"\bnps (\d+)"),
    "time_ms": re.compile(r"\btime (\d+)"),
}
_SCORE_PATTERN = re.compile(r"\bscore (cp|mate) (-?\d+)")
# Strong references to background tasks that reap killed engine processes.
_reapers: Set["asyncio.Task[int]"] = set()


class UciEngineProcess:
    """One UCI engine process driven over stdio. Callers serialize access with ``lock``.

    The engine's stderr is discarded: it carries diagnostics only, and an undrained
    pipe would eventually block the engine.
    """

    def __init__(
        self,
        binary_path: str,
        eval_mode: str = "Classical",
        model_path: str = "",
        use_policy: bool = False,
        neural_weight: int = 50,
        hash_mb: int = 64,
    ):
        self.binary_path = binary_path
        self.eval_mode = eval_mode
        self.model_path = model_path
        self.use_policy = use_policy
        self.neural_weight = neural_weight
        self.hash_mb = hash_mb

        self.process: Optional[asyncio.subprocess.Process] = None
        self.lock = asyncio.Lock()
        self._ready = False
        self.eof = False
        self.model_loaded = False
        self.fallback_active = False
        self.model_details: Dict[str, Any] = {}

    async def start(self, handshake_timeout: float = 5.0) -> bool:
        if not os.path.exists(self.binary_path):
            return False

        self.eof = False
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
        # ModelPath is set before EvalMode so the mode change finds the model loaded.
        if self.model_path and os.path.exists(self.model_path):
            await self.send_command(f"setoption name ModelPath value {os.path.abspath(self.model_path)}")
        await self.send_command(f"setoption name EvalMode value {self.eval_mode}")
        await self.send_command(f"setoption name UsePolicy value {'true' if self.use_policy else 'false'}")
        await self.send_command(f"setoption name NeuralWeight value {self.neural_weight}")

        self.model_loaded = False
        self.fallback_active = False
        self.model_details = {}
        await self.send_command("isready")
        deadline = asyncio.get_running_loop().time() + handshake_timeout
        while True:
            line = await self.read_line(deadline - asyncio.get_running_loop().time())
            if line is None:
                self.kill()
                return False
            if "model loaded:" in line or "loaded model" in line:
                self.model_loaded = True
                self.model_details["raw"] = line
            elif "fallback active" in line or "no valid model" in line:
                self.fallback_active = True
            elif line == "readyok":
                break

        # Neural mode without a model is not a usable engine: report it as not ready.
        if self.eval_mode == "Neural" and not self.model_loaded:
            self.kill()
            return False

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

    async def analyze_position(
        self, fen: str, depth: int = 8, movetime_ms: Optional[int] = None, timeout: float = 10.0
    ) -> Dict[str, Any]:
        """Runs one search. Callers must hold ``lock`` and pass an already validated FEN.

        If the caller is cancelled mid-search the process is killed, so no search output
        can leak into the next job that uses this worker.
        """
        try:
            return await self._analyze(fen, depth, movetime_ms, timeout)
        except BaseException:
            self.kill()
            raise

    async def _analyze(self, fen: str, depth: int, movetime_ms: Optional[int], timeout: float) -> Dict[str, Any]:
        await self.send_command("ucinewgame")
        await self.send_command(f"position fen {fen}")
        await self.send_command(f"go movetime {movetime_ms}" if movetime_ms else f"go depth {depth}")

        result: Dict[str, Any] = {"fen": fen, "best_move": None, "depth": None, "nodes": None,
                                  "nps": None, "time_ms": None, "score_cp": None, "score_mate": None,
                                  "pv": []}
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

            if line.startswith("info"):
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

    async def _worker_for(self, slot: int) -> Optional[UciEngineProcess]:
        worker = self._workers[slot]
        if worker is not None and worker.is_alive():
            return worker
        if worker is not None:
            await worker.close()
        worker = UciEngineProcess(
            self.binary_path,
            eval_mode=self.eval_mode,
            model_path=self.model_path,
            use_policy=self.use_policy,
            neural_weight=self.neural_weight,
            hash_mb=self.hash_mb,
        )
        if not await worker.start():
            self._workers[slot] = None
            logger.warning("engine worker %d failed to start", slot)
            return None
        self._workers[slot] = worker
        return worker

    async def ping_readiness(self) -> Tuple[bool, bool, bool, Dict[str, Any]]:
        """Returns (engine_ready, model_ready, fallback_active, model_details).

        Uses a free worker if there is one. When every worker is busy it reports the
        state of the running workers instead of waiting behind analysis jobs.
        """
        await self._ensure_initialised()
        try:
            slot = self._available.get_nowait()
        except asyncio.QueueEmpty:
            alive = [w for w in self._workers if w is not None and w.is_alive()]
            if not alive:
                return False, False, False, {}
            return True, alive[0].model_loaded, alive[0].fallback_active, alive[0].model_details
        try:
            worker = await self._worker_for(slot)
            if worker is None:
                return False, False, False, {}
            return True, worker.model_loaded, worker.fallback_active, worker.model_details
        finally:
            self._available.put_nowait(slot)

    async def execute_analysis(
        self, fen: str, depth: int, movetime_ms: Optional[int] = None, timeout: float = 10.0
    ) -> Dict[str, Any]:
        """Runs one analysis. ``fen`` must already be validated and normalized."""
        await self._ensure_initialised()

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
            return await worker.analyze_position(fen, depth=depth, movetime_ms=movetime_ms, timeout=timeout)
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
