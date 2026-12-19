"""Runtime tests that drive real engine subprocesses through the pool and the API.

Set ROOKSAC_ENGINE_BINARY to choose the engine; otherwise the newest local build is used.
Tests needing an engine are skipped when none is built.
"""

import asyncio
import hashlib
import os
import struct
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from app.backend import main
from app.backend.config import settings
from app.backend.engine_manager import BoundedEnginePool
from app.backend.schemas import normalize_fen

ROOT = Path(__file__).resolve().parents[3]
START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"
MATE_IN_ONE = "6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1"


def newest_build(stem: str) -> str:
    """The most recently built binary called ``stem`` in build/ or a build-*/ directory."""
    candidates = [p for d in [ROOT / "build", *ROOT.glob("build-*")] for p in (d / stem, d / f"{stem}.exe")
                  if p.is_file()]
    return str(max(candidates, key=lambda p: p.stat().st_mtime)) if candidates else ""


def find_engine() -> str:
    return os.getenv("ROOKSAC_ENGINE_BINARY") or newest_build("rooksac")


def find_probe() -> str:
    """A built binary that exits at once without speaking UCI, to simulate a crashing engine."""
    return newest_build("rooksac_nn_probe")


ENGINE = find_engine()
needs_engine = unittest.skipUnless(ENGINE, "engine binary not built")


def write_synthetic_model(path: str) -> None:
    """Writes a valid 1-block, 8-channel .rks model with all-zero weights (see docs/MODEL_FORMAT.md).

    Its outputs are constant, which is enough to check that the engine loads and uses it.
    """
    blocks, ch, actions, inputs = 1, 8, 4240, 18
    floats = (ch * inputs * 9 + ch) + blocks * (2 * ch * ch * 9 + 2 * ch) + (16 * ch + 16) \
        + (actions * 16 * 64 + actions) + (4 * ch + 4) + (64 * 4 * 64 + 64) + (64 + 1)
    meta = b'{"synthetic":true}'
    payload = bytes(4 * floats)
    header = b"ROOKSAC2" + struct.pack("<6IQ", 2, inputs, blocks, ch, actions, len(meta), len(payload))
    header += bytes(64 - len(header))
    body = header + meta + payload
    with open(path, "wb") as out:
        out.write(body + hashlib.sha256(body).digest())


class TestSettingsValidation(unittest.TestCase):
    def test_out_of_range_engine_settings_are_rejected(self):
        from pydantic import ValidationError

        from app.backend.config import Settings

        for env in ({"ENGINE_NEURAL_WEIGHT": "500"}, {"ENGINE_EVAL_MODE": "Magic"},
                    {"ENGINE_HASH_MB": "0"}, {"MAX_CONCURRENT_WORKERS": "0"}):
            with patch.dict(os.environ, env), self.assertRaises(ValidationError, msg=str(env)):
                Settings()
        with patch.dict(os.environ, {"ENGINE_EVAL_MODE": "Hybrid", "ENGINE_USE_POLICY": "true"}):
            parsed = Settings()
        self.assertEqual((parsed.ENGINE_EVAL_MODE, parsed.ENGINE_USE_POLICY), ("Hybrid", True))


class TestSettingsFromEnvironment(unittest.TestCase):
    def test_comma_separated_lists_are_accepted(self):
        from app.backend.config import Settings

        env = {"ALLOWED_ORIGINS": "https://a.example, https://b.example", "TRUSTED_PROXIES": "10.0.0.1"}
        with patch.dict(os.environ, env):
            parsed = Settings()
        self.assertEqual(parsed.ALLOWED_ORIGINS, ["https://a.example", "https://b.example"])
        self.assertEqual(parsed.TRUSTED_PROXIES, ["10.0.0.1"])


class TestFenValidation(unittest.TestCase):
    def test_rejects_injection_illegal_and_oversized_fens(self):
        for bad in (
            START + "\nquit",
            "startpos\nsetoption name ModelPath value /etc/passwd",
            "8/8/8/8/8/8/8/8 w - - 0 1",  # no kings
            "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1" + " " * 200,
            "",
        ):
            with self.assertRaises(ValueError, msg=repr(bad)):
                normalize_fen(bad)
        self.assertEqual(normalize_fen(START), START)


@needs_engine
class TestEnginePoolRuntime(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.pool = BoundedEnginePool(ENGINE, max_workers=2, max_queue_size=1, hash_mb=8)

    async def asyncTearDown(self):
        await self.pool.shutdown()

    async def test_concurrent_sessions_get_their_own_results(self):
        results = await asyncio.gather(
            self.pool.execute_analysis(MATE_IN_ONE, depth=4, timeout=10),
            self.pool.execute_analysis(START, depth=4, timeout=10),
            self.pool.execute_analysis(MATE_IN_ONE, depth=4, timeout=10),
        )
        self.assertEqual(results[0]["best_move"], "a1a8")
        self.assertEqual(results[0]["score_mate"], 1)
        self.assertIsNone(results[0]["score_cp"])
        self.assertEqual(results[0]["pv"][0], "a1a8")
        self.assertIsNotNone(results[0]["time_ms"])
        self.assertEqual(results[1]["fen"], START)
        self.assertIsNotNone(results[1]["score_cp"])
        self.assertEqual(results[2]["best_move"], "a1a8")

    async def test_timeout_stops_search_and_returns_best_move_so_far(self):
        started = time.monotonic()
        result = await self.pool.execute_analysis(START, depth=60, timeout=0.5)
        self.assertLess(time.monotonic() - started, 5.0)
        self.assertIsNotNone(result.get("best_move"))
        # The worker is reusable afterwards.
        follow_up = await self.pool.execute_analysis(MATE_IN_ONE, depth=3, timeout=10)
        self.assertEqual(follow_up["best_move"], "a1a8")

    async def test_cancelled_job_does_not_leak_into_next_job(self):
        pool = BoundedEnginePool(ENGINE, max_workers=1, max_queue_size=1, hash_mb=8)
        try:
            job = asyncio.create_task(pool.execute_analysis(START, depth=60, timeout=30))
            await asyncio.sleep(0.5)
            job.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await job
            self.assertIsNone(pool._workers[0].process)  # killed, not left searching
            result = await pool.execute_analysis(MATE_IN_ONE, depth=3, timeout=10)
            self.assertEqual(result["best_move"], "a1a8")
            self.assertEqual(pool._available.qsize(), 1)
        finally:
            await pool.shutdown()

    async def test_crashed_worker_is_restarted(self):
        await self.pool.execute_analysis(START, depth=2, timeout=10)
        worker = next(w for w in self.pool._workers if w is not None)
        worker.process.kill()
        await worker.process.wait()
        result = await self.pool.execute_analysis(MATE_IN_ONE, depth=3, timeout=10)
        self.assertEqual(result["best_move"], "a1a8")

    async def test_saturated_queue_rejects_instead_of_growing(self):
        pool = BoundedEnginePool(ENGINE, max_workers=1, max_queue_size=1, hash_mb=8)
        try:
            jobs = [asyncio.create_task(pool.execute_analysis(START, depth=60, timeout=1.0)) for _ in range(2)]
            await asyncio.sleep(0.2)
            rejected = await pool.execute_analysis(START, depth=2, timeout=1.0)
            self.assertTrue(rejected.get("queue_full"))
            for result in await asyncio.gather(*jobs):
                self.assertIsNotNone(result.get("best_move"))
        finally:
            await pool.shutdown()

    async def test_model_absent_behaviour(self):
        neural = BoundedEnginePool(ENGINE, max_workers=1, eval_mode="Neural", model_path="")
        hybrid = BoundedEnginePool(ENGINE, max_workers=1, eval_mode="Hybrid", model_path="")
        try:
            state = await neural.ping_readiness()
            self.assertFalse(state["engine_ready"])
            self.assertEqual(state["model_error"], "No model path configured")
            state = await hybrid.ping_readiness()
            self.assertTrue(state["engine_ready"])
            self.assertFalse(state["model_ready"])
            self.assertTrue(state["fallback_active"])
            self.assertEqual(state["default_options"].eval_mode, "Classical")
            # The default falls back openly; an explicit model request is refused.
            result = await hybrid.execute_analysis(MATE_IN_ONE, depth=3, timeout=10)
            self.assertEqual((result["best_move"], result["eval_mode"], result["value_evals"]), ("a1a8", "Classical", 0))
            for options in ({"eval_mode": "Neural"}, {"eval_mode": "Hybrid"}, {"use_policy": True}):
                refused = await hybrid.execute_analysis(MATE_IN_ONE, depth=3, timeout=10, **options)
                self.assertTrue(refused.get("model_unavailable"), options)
        finally:
            await neural.shutdown()
            await hybrid.shutdown()

    async def test_corrupt_model_reason_is_reported(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "bad.rks")
            with open(path, "wb") as out:
                out.write(b"NOTAMODEL" * 20)
            pool = BoundedEnginePool(ENGINE, max_workers=1, eval_mode="Hybrid", model_path=path, hash_mb=8)
            missing = BoundedEnginePool(ENGINE, max_workers=1, eval_mode="Neural",
                                        model_path=os.path.join(tmp, "missing.rks"), hash_mb=8)
            try:
                state = await pool.ping_readiness()
                self.assertTrue(state["engine_ready"] and state["fallback_active"])
                self.assertEqual(state["model_error"], "Not a RookSac model file (bad magic)")
                state = await missing.ping_readiness()
                self.assertFalse(state["engine_ready"])
                self.assertEqual(state["model_error"], "Cannot access model file")
            finally:
                await pool.shutdown()
                await missing.shutdown()

    async def test_model_modes_are_selectable_per_request(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "synthetic.rks")
            write_synthetic_model(path)
            pool = BoundedEnginePool(ENGINE, max_workers=1, model_path=path, hash_mb=8)
            try:
                state = await pool.ping_readiness()
                self.assertTrue(state["model_ready"])
                self.assertEqual(state["model_details"], {"blocks": 1, "channels": 8})
                self.assertIsNone(state["model_error"])

                classical = await pool.execute_analysis(START, depth=2, timeout=10)
                self.assertEqual((classical["eval_mode"], classical["value_evals"]), ("Classical", 0))
                neural = await pool.execute_analysis(START, depth=2, timeout=10, eval_mode="Neural")
                self.assertEqual(neural["eval_mode"], "Neural")
                self.assertGreater(neural["value_evals"], 0)
                self.assertEqual(neural["policy_evals"], 0)
                hybrid = await pool.execute_analysis(START, depth=3, timeout=10, eval_mode="Hybrid",
                                                     neural_weight=25, use_policy=True)
                self.assertEqual((hybrid["eval_mode"], hybrid["neural_weight"], hybrid["use_policy"]), ("Hybrid", 25, True))
                self.assertGreater(hybrid["policy_evals"], 0)
                # Options do not leak into the next request on the same worker.
                again = await pool.execute_analysis(START, depth=2, timeout=10)
                self.assertEqual((again["eval_mode"], again["value_evals"], again["policy_evals"]), ("Classical", 0, 0))
            finally:
                await pool.shutdown()

    async def test_time_cap_stops_a_deep_search(self):
        started = time.monotonic()
        result = await self.pool.execute_analysis(START, depth=40, movetime_ms=200, timeout=10)
        self.assertLess(time.monotonic() - started, 3.0)
        self.assertIsNotNone(result["best_move"])

    async def test_unknown_eval_mode_is_rejected(self):
        with self.assertRaises(ValueError):
            BoundedEnginePool(ENGINE, eval_mode="Classical\nquit")


class TestEngineStartupFailure(unittest.IsolatedAsyncioTestCase):
    @unittest.skipUnless(find_probe(), "probe binary not built")
    async def test_engine_that_exits_immediately_fails_fast(self):
        pool = BoundedEnginePool(find_probe(), max_workers=1)
        try:
            started = time.monotonic()
            self.assertFalse((await pool.ping_readiness())["engine_ready"])
            self.assertLess(time.monotonic() - started, 3.0)
        finally:
            await pool.shutdown()

    async def test_missing_binary_reports_unavailable(self):
        pool = BoundedEnginePool(str(ROOT / "no-such-engine"), max_workers=1)
        result = await pool.execute_analysis(START, depth=2, timeout=1)
        self.assertIn("error", result)
        self.assertEqual(pool._available.qsize(), 1)


class TestApiRuntime(unittest.TestCase):
    def setUp(self):
        main._request_counts.clear()
        self.client = TestClient(main.app)

    def tearDown(self):
        main._request_counts.clear()

    def test_illegal_fen_is_rejected_before_the_engine(self):
        with patch("app.backend.routes.pool.execute_analysis", new_callable=AsyncMock) as run:
            res = self.client.post("/api/v1/analysis", json={"fen": "8/8/8/8/8/8/8/8 w - - 0 1"})
            self.assertEqual(res.status_code, 400)
            res = self.client.post("/api/v1/analysis", json={"fen": START + "\nquit"})
            self.assertIn(res.status_code, (400, 422))
            run.assert_not_called()

    def test_live_and_ready_endpoints(self):
        from app.backend.engine_manager import SearchOptions

        def state(ready):
            return {"engine_ready": ready, "model_ready": False, "fallback_active": False, "model_error": None,
                    "model_details": {}, "default_options": SearchOptions()}

        self.assertEqual(self.client.get("/api/v1/live").json(), {"status": "alive"})
        with patch("app.backend.routes.pool.ping_readiness", new_callable=AsyncMock, return_value=state(False)):
            self.assertEqual(self.client.get("/api/v1/ready").status_code, 503)
        with patch("app.backend.routes.pool.ping_readiness", new_callable=AsyncMock, return_value=state(True)):
            self.assertEqual(self.client.get("/api/v1/ready").status_code, 200)

    def test_rate_limit_returns_429(self):
        with patch.object(settings, "MAX_REQUESTS_PER_MINUTE", 3):
            codes = [self.client.get("/api/v1/live").status_code for _ in range(5)]
        self.assertEqual(codes, [200, 200, 200, 429, 429])

    def test_cors_allows_only_configured_origins(self):
        allowed = settings.ALLOWED_ORIGINS[0]
        headers = {"Access-Control-Request-Method": "POST"}
        ok = self.client.options("/api/v1/analysis", headers={**headers, "Origin": allowed})
        self.assertEqual(ok.headers.get("access-control-allow-origin"), allowed)
        bad = self.client.options("/api/v1/analysis", headers={**headers, "Origin": "http://evil.example"})
        self.assertIsNone(bad.headers.get("access-control-allow-origin"))

    def test_untrusted_request_id_is_replaced(self):
        res = self.client.get("/api/v1/live", headers={"X-Request-ID": "x" * 200})
        self.assertEqual(len(res.headers["X-Request-ID"]), 36)
        res = self.client.get("/api/v1/live", headers={"X-Request-ID": "abc-123"})
        self.assertEqual(res.headers["X-Request-ID"], "abc-123")

    def test_websocket_rejects_malformed_messages(self):
        with self.client.websocket_connect("/api/v1/ws/analysis") as ws:
            ws.send_text("not json")
            self.assertEqual(ws.receive_json()["code"], "invalid_request")
            ws.send_json({"type": "analyze", "id": "a", "fen": START + "\nquit"})
            event = ws.receive_json()
            self.assertEqual((event["v"], event["type"], event["id"], event["code"]), (1, "error", "a", "invalid_request"))
            ws.send_text("x" * 5000)
            self.assertEqual(ws.receive_json()["code"], "invalid_request")
            ws.send_json({"type": "ping"})
            self.assertEqual(ws.receive_json(), {"v": 1, "type": "pong"})
            ws.send_json({"type": "bogus"})
            self.assertEqual(ws.receive_json()["code"], "invalid_request")

    @staticmethod
    def next_result(ws):
        """The next event that is not progress, with the progress events before it."""
        progress = []
        while (event := ws.receive_json())["type"] == "progress":
            progress.append(event)
        return progress, event

    @needs_engine
    def test_websocket_analysis_with_real_engine(self):
        pool = BoundedEnginePool(ENGINE, max_workers=1, max_queue_size=2, hash_mb=8)
        # One client context keeps a single event loop for the pool's processes.
        with patch("app.backend.routes.pool", pool), TestClient(main.app) as client:
            with client.websocket_connect("/api/v1/ws/analysis") as ws:
                ws.send_json({"type": "analyze", "id": "m1", "fen": MATE_IN_ONE, "depth": 3})
                progress, event = self.next_result(ws)
                self.assertEqual((event["type"], event["id"]), ("result", "m1"))
                self.assertTrue(progress)
                self.assertTrue(all(p["id"] == "m1" and p["data"]["best_move"] for p in progress))
                self.assertEqual(event["data"]["best_move"], "a1a8")
                self.assertEqual(event["data"]["score_mate"], 1)

                # Cancel a long job, then reuse the connection and the worker.
                ws.send_json({"type": "analyze", "id": "long", "fen": START, "depth": 32})
                ws.send_json({"type": "analyze", "id": "dup", "fen": START, "depth": 2})
                self.assertEqual(self.next_result(ws)[1]["code"], "busy")
                ws.send_json({"type": "cancel"})
                self.assertEqual(self.next_result(ws)[1], {"v": 1, "type": "cancelled", "id": "long"})
                ws.send_json({"type": "analyze", "id": "m2", "fen": MATE_IN_ONE, "depth": 3})
                _, event = self.next_result(ws)
                self.assertEqual((event["id"], event["data"]["best_move"]), ("m2", "a1a8"))

            # Disconnecting mid-search must stop the engine work.
            with client.websocket_connect("/api/v1/ws/analysis") as ws:
                ws.send_json({"type": "analyze", "id": "gone", "fen": START, "depth": 32})
                time.sleep(0.3)
            deadline = time.monotonic() + 5
            while pool.active_count and time.monotonic() < deadline:
                time.sleep(0.05)
            self.assertEqual(pool.active_count, 0)
            client.portal.call(pool.shutdown)


if __name__ == "__main__":
    unittest.main()
