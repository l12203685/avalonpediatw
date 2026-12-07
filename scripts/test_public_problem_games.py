"""Read-only-input proof-mode tests for the public problem list; all games invented."""
from __future__ import annotations

import io
import json
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

import public_problem_games as public

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "packages" / "server"))
import game_db as gd
import generate_cache as gc


class SameBatchPublicTest(unittest.TestCase):
    def setUp(self) -> None:
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.games = self.root / "games_cache.json"
        self.db = self.root / "game_db.json"
        self.report = self.root / "report.md"
        self.records = self.root / "records_cache.json"
        self.corrections = self.root / "game_db_corrections.json"
        self.snapshot = self.root / "sheets_cache.json"
        self.output = self.root / "public.json"
        self.records.write_text('{"posts":[]}', encoding="utf-8")
        self.corrections.write_text('{"corrections":{}}', encoding="utf-8")

    @staticmethod
    def raw(n: int) -> list[list[str]]:
        return [["流水號", "文字記錄", "配置"], ["999999",
                "\n".join(("123", "234", "345", "456", "567")[:n]) + "\nPrivateText https://example.invalid",
                "123456"]]

    def proof(self, n: int) -> list[str]:
        merged = gc.merge_game_logs(self.raw(n), None)
        dataset = gc.encode_games_dataset(merged.games)
        gc.write_games_dataset_atomically(dataset, self.games)
        art, meta = self.root / f"proof-{n}.json", self.root / f"meta-{n}.txt"
        meta.unlink(missing_ok=True)
        with patch.dict(os.environ, {"GITHUB_OUTPUT": str(meta)}):
            gc.publish_game_db_facts(dataset, merged, art)
        data = dict(line.split("=", 1) for line in meta.read_text().splitlines())
        return ["--forced-facts", str(art), "--forced-facts-batch", data["forced_facts_batch"],
                "--forced-facts-sha256", data["forced_facts_sha256"]]

    def find(self, data, id="S999999"):
        return next((g for g in data["games"] if g["id"] == id), None)

    def write_snapshot(self, n: int):
        self.snapshot.write_text(json.dumps({"牌譜": self.raw(n)}), encoding="utf-8")

    def rebuild(self, args) -> None:
        with redirect_stdout(io.StringIO()):
            rc = gd.main(["--games", str(self.games), "--records", str(self.records),
                          "--snapshot", str(self.snapshot), "--sim-bank", str(self.root / "not-present"),
                          "--aliases", str(self.root / "not-present"), "--corrections", str(self.corrections),
                          "--output", str(self.db), "--check-report", str(self.report), *args])
        self.assertEqual(rc, 0)

    def export(self, args, expected=0):
        with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()) as log:
            rc = public.main(["--srv", str(self.root), "--out", str(self.output), "--sha", "test", *args])
        self.assertEqual(rc, expected, log.getvalue())
        self.assertNotIn("PrivateText", log.getvalue())
        for arg in args[1::2]:
            self.assertNotIn(arg, log.getvalue())
        return json.loads(self.output.read_bytes()) if expected == 0 else None

    def test_repairs_both_stale_directions_and_never_uses_snapshot_details(self) -> None:
        self.write_snapshot(4)
        old = self.proof(4)
        first_dataset = self.games.read_bytes()
        new = self.proof(5)
        self.assertEqual(self.games.read_bytes(), first_dataset)
        self.rebuild(new)
        self.assertIsNone(self.find(self.export([])), "default intentionally retains legacy behavior")
        doc = self.export(new)
        row = self.find(doc)
        self.assertEqual(row["rules"], ["FORCED_NOT_RUN"])
        self.assertEqual(row["detail"], "第 1 局的第 5 次提議沒有出任務")
        rendered = self.output.read_text()
        for private in ("PrivateText", "example.invalid", '"raw"', new[3], new[5]):
            self.assertNotIn(private, rendered)

        self.write_snapshot(5)
        self.rebuild(old)
        self.assertEqual(self.find(self.export([]))["rules"], ["FORCED_NOT_RUN"])
        self.assertIsNone(self.find(self.export(old)))
        # Malformed snapshot must be irrelevant to the fresh-only public path.
        self.snapshot.write_text("invalid JSON", encoding="utf-8")
        self.assertIsNone(self.find(self.export(old)))

    def test_good_proof_with_old_database_is_refused_without_output_write(self) -> None:
        self.write_snapshot(4)
        a = self.proof(4)
        self.rebuild(a)
        baseline = self.export(a)
        keep = self.output.read_bytes()
        b = self.proof(5)
        self.export(b, expected=1)
        self.assertEqual(self.output.read_bytes(), keep)
        self.assertIsNone(self.find(baseline))

    def test_mismatched_or_incomplete_proof_keeps_existing_output(self) -> None:
        self.write_snapshot(4)
        a, b = self.proof(4), self.proof(5)
        self.rebuild(b)
        self.export(b)
        keep = self.output.read_bytes()
        for bad in ([*a[:3], b[3], *a[4:]], [*b[:-1], "0" * 64], b[:2]):
            with self.subTest(bad=bad[::2]):
                self.export(bad, expected=1)
                self.assertEqual(self.output.read_bytes(), keep)


if __name__ == "__main__":
    unittest.main()
