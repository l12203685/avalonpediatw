"""Stage fault injection at the activation boundary using the real #456 subprocesses."""
from __future__ import annotations

import hashlib
import json
import os
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import rehearse_replay_cutover as r

REPO = Path(os.environ.get("REPLAY_TEST_REPO", r.ROOT)).resolve()
sys.path.insert(0, str(REPO / "packages/server"))
import generate_cache as gc

SOURCE = "0b70f79c4d60276ac8189d5af55d0d9198b35784"


class RehearsalTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.server = self.root / "server"
        self.server.mkdir()
        self.bundle = self.root / "bundle.tar"
        self.proof = self.root / "facts.json"
        self.meta = self.root / "producer"
        self.old = {self.server / n: f"old:{n}".encode() for n in r.MEMBERS}
        for path, data in self.old.items():
            path.write_bytes(data)
        self.sources = ["games_cache.json", "records_cache.json", "game_db_corrections.json"]
        self.make_proof(6)
        self.server.joinpath("records_cache.json").write_text('{"posts":[]}')
        self.server.joinpath("game_db_corrections.json").write_text('{"corrections":{}}')

    def make_proof(self, n):
        teams = ["123", "234", "345", "456", "567"]
        if n == 6:
            teams.insert(1, "678")
        rows = [["流水號", "文字記錄", "配置"], ["999999", "\n".join([*teams, "oooo", "Test only"]), "123456"]]
        merged = gc.merge_game_logs(rows, None)
        dataset = gc.encode_games_dataset(merged.games)
        gc.write_games_dataset_atomically(dataset, self.server / "games_cache.json")
        self.meta.unlink(missing_ok=True)
        with patch.dict(os.environ, {"GITHUB_OUTPUT": str(self.meta)}):
            gc.publish_game_db_facts(dataset, merged, self.proof)
        self.attest = dict(line.split("=", 1) for line in self.meta.read_text().splitlines())

    def launch(self, **kwargs):
        opts = {"batch": self.attest["forced_facts_batch"], "digest": self.attest["forced_facts_sha256"],
                "source_sha": SOURCE, "dataset_status": "ok", "opt_in": True, **kwargs}
        r.rehearse(REPO, self.server, self.bundle, self.proof, **opts)

    def check_retained(self):
        self.assertTrue(all(path.read_bytes() == old for path, old in self.old.items()))
        self.assertFalse(self.bundle.exists())
        self.assertFalse(list(self.root.glob(".replay-*")), "temporary copies not cleaned up")

    def test_happy_path_seals_all_three_and_never_replaces_previous(self):
        self.launch()
        with tarfile.open(self.bundle) as tar:
            self.assertEqual(tar.getnames(), list(r.MEMBERS.values()))
            data = json.load(tar.extractfile(r.MEMBERS["problem_games.json"]))
            self.assertEqual([(g["group"], g["id"]) for g in data["games"]], [("stuck", "S999999")])
        good = hashlib.sha256(self.bundle.read_bytes()).digest()
        with self.assertRaisesRegex(r.Refused, "new bundle path"):
            self.launch()
        self.assertEqual(hashlib.sha256(self.bundle.read_bytes()).digest(), good)
        self.assertTrue(all(p.read_bytes() == original for p, original in self.old.items()))
        self.assertFalse(list(self.root.glob(".replay-*")))

    def test_disabled_or_withheld_never_runs_any_stage(self):
        for args in ({"opt_in": False}, {"dataset_status": "withheld"}, {"batch": ""}):
            with self.subTest(args=args), self.assertRaises(r.Refused):
                self.launch(execute=lambda *_: self.fail("unexpected build"), **args)
            self.check_retained()

    def test_artifact_changes_after_producer_keeps_previous_set(self):
        self.proof.write_bytes(self.proof.read_bytes() + b" ")
        with self.assertRaisesRegex(r.Refused, "database/report generation failed"):
            self.launch()
        self.check_retained()

    def test_database_then_report_failure_never_partially_activates(self):
        def fail_after_db(cmd, modules):
            rc = r.run_command(cmd, modules)
            self.assertEqual(rc, 0)
            self.assertTrue(Path(cmd[cmd.index("--output") + 1]).is_file())
            Path(cmd[cmd.index("--check-report") + 1]).unlink()
            return 1
        with self.assertRaisesRegex(r.Refused, "database/report generation failed"):
            self.launch(execute=fail_after_db)
        self.check_retained()

    def test_public_failure_keeps_previous_even_with_valid_staged_database(self):
        def fail_public(cmd, modules):
            return 1 if "public_problem_games.py" in cmd[1] else r.run_command(cmd, modules)
        with self.assertRaisesRegex(r.Refused, "public list generation failed"):
            self.launch(execute=fail_public)
        self.check_retained()

    def test_preflight_refuses_wrong_report_or_public_after_cli_reports_success(self):
        for file, replacement, reason in (
            ("game_db_report.md", b"# damaged report", "report and database disagree"),
            ("problem_games.json", b"{}", "missing or unreadable"),
            ("game_db.json", b"{}", "missing or unreadable"),
        ):
            def corrupt_after_public(cmd, modules):
                rc = r.run_command(cmd, modules)
                if "--srv" in cmd:
                    self.assertEqual(rc, 0)
                    (Path(cmd[cmd.index("--srv") + 1]) / file).write_bytes(replacement)
                return rc
            with self.subTest(file=file), self.assertRaisesRegex(r.Refused, reason):
                self.launch(execute=corrupt_after_public)
            self.check_retained()

    def test_last_step_seal_failure_leaves_no_candidate_or_staged_inputs(self):
        with patch.object(r.os, "link", side_effect=OSError("synthetic write failure")):
            with self.assertRaisesRegex(r.Refused, "seal the candidate"):
                self.launch()
        self.check_retained()


if __name__ == "__main__":
    unittest.main()
