"""End-to-end test of the one-command pipeline on the bundled fixture (smoke test).

The native verify stage needs `rooksac_nn_probe`; when it is not built (and ROOKSAC_NN_PROBE
is unset) the test runs every stage up to export and checks that verify and run fail clearly.
"""

import contextlib
import io
import json
import os
import tempfile
import unittest
import unittest.mock

from research import pipeline
from research.tests.test_native_parity import find_probe


def run_cli(*args):
    out = io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
        code = pipeline.main(list(args))
    return code, out.getvalue()


class TestPipeline(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.run_dir = os.path.join(cls.tmp.name, "run")
        probe = find_probe()
        cls.has_probe = probe is not None
        if probe:
            os.environ["ROOKSAC_NN_PROBE"] = probe
        before_verify = pipeline.STAGES[: pipeline.STAGES.index("verify")]
        stages = ["run"] if cls.has_probe else before_verify
        cls.outputs = [run_cli(stage, "--smoke-test", "--output", cls.run_dir) for stage in stages]

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_stages_complete_with_real_metrics(self):
        for code, out in self.outputs:
            self.assertEqual(code, 0, out)
        with open(os.path.join(self.run_dir, "evaluation.json"), encoding="utf-8") as f:
            evaluation = json.load(f)
        self.assertGreater(evaluation["positions"], 0)
        self.assertGreaterEqual(evaluation["legal_top5_acc"], evaluation["legal_top1_acc"])
        self.assertGreaterEqual(evaluation["legal_top1_acc"], evaluation["policy_top1_acc"])
        self.assertTrue(os.path.isfile(os.path.join(self.run_dir, "model", "rooksac_policy_value.rks")))
        self.assertTrue(os.path.isfile(os.path.join(self.run_dir, "logs", "pipeline.log")))
        if self.has_probe:
            with open(os.path.join(self.run_dir, "run_manifest.json"), encoding="utf-8") as f:
                manifest = json.load(f)
            self.assertTrue(manifest["native_parity"]["passed"])
            self.assertTrue(manifest["smoke_test"])
            with open(os.path.join(self.run_dir, "report.md"), encoding="utf-8") as f:
                self.assertIn("SMOKE TEST", f.read())

    def test_missing_probe_fails_before_any_work(self):
        missing = os.path.join(self.tmp.name, "no_such_probe")
        output = os.path.join(self.tmp.name, "no_probe")
        with unittest.mock.patch.dict(os.environ, {"ROOKSAC_NN_PROBE": missing}):
            code, out = run_cli("run", "--smoke-test", "--output", output)
            self.assertEqual(code, 1)
            self.assertIn("Native probe not found", out)
            self.assertFalse(os.path.exists(os.path.join(output, "stages")))
            code, out = run_cli("verify", "--smoke-test", "--force", "--output", self.run_dir)
        self.assertEqual(code, 1)
        self.assertIn("Native probe not found", out)

    def test_logs_explain_each_stage(self):
        out = "".join(text for _, text in self.outputs)
        for stage in pipeline.STAGES[: pipeline.STAGES.index("verify")]:
            self.assertIn(pipeline.STAGE_TEXT[stage], out)
        self.assertIn("games kept", out)
        self.assertIn("too short", out)

    def test_rerun_skips_completed_stages(self):
        code, out = run_cli("train", "--smoke-test", "--output", self.run_dir)
        self.assertEqual(code, 0, out)
        self.assertIn("[train] up to date, skipping", out)

    def test_changed_config_is_not_overwritten(self):
        code, out = run_cli("extract", "--smoke-test", "--output", self.run_dir, "--input", pipeline.SMOKE_FIXTURE,
                            pipeline.SMOKE_FIXTURE + "*")
        self.assertEqual(code, 1)
        self.assertIn("different configuration", out)

    def test_export_refuses_to_replace_model(self):
        marker = os.path.join(self.run_dir, "stages", "export.json")
        os.rename(marker, marker + ".bak")
        try:
            code, out = run_cli("export", "--smoke-test", "--output", self.run_dir)
        finally:
            os.rename(marker + ".bak", marker)
        self.assertEqual(code, 1)
        self.assertIn("already exists", out)

    def test_dry_run_and_missing_input(self):
        code, out = run_cli("run", "--smoke-test", "--dry-run", "--output", os.path.join(self.tmp.name, "dry"))
        self.assertEqual(code, 0, out)
        self.assertIn("[train] would run", out)
        self.assertFalse(os.path.exists(os.path.join(self.tmp.name, "dry")))
        code, out = run_cli("validate", "--input", os.path.join(self.tmp.name, "missing*.pgn.zst"),
                            "--output", os.path.join(self.tmp.name, "missing"))
        self.assertEqual(code, 1)
        self.assertIn("No input files match", out)

    def test_zstd_magic_accepts_skippable_frames(self):
        self.assertTrue(pipeline.looks_like_zstd(b"\x28\xb5\x2f\xfd"))
        self.assertTrue(pipeline.looks_like_zstd(b"\x50\x2a\x4d\x18"))  # Lichess archives
        self.assertFalse(pipeline.looks_like_zstd(b"PK\x03\x04"))

    def test_cuda_request_fails_clearly_without_cuda(self):
        import torch

        if torch.cuda.is_available():
            self.skipTest("CUDA is available")
        from research.nn.train import resolve_device

        with self.assertRaises(RuntimeError):
            resolve_device("cuda")


if __name__ == "__main__":
    unittest.main()
