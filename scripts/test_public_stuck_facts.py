"""Fresh-only public suspected-stuck diagnostics; no historical raw text is needed."""
from __future__ import annotations

import hashlib
import json
import unittest
from pathlib import Path

import test_public_problem_games as fixture

gd, gc = fixture.gd, fixture.gc


class StuckPublicTest(unittest.TestCase):
    setUp = fixture.SameBatchPublicTest.setUp
    proof = fixture.SameBatchPublicTest.proof
    rebuild = fixture.SameBatchPublicTest.rebuild
    export = fixture.SameBatchPublicTest.export
    find = fixture.SameBatchPublicTest.find
    write_snapshot = fixture.SameBatchPublicTest.write_snapshot

    @staticmethod
    def raw(mode: int) -> list[list[str]]:
        # The only edit from mode 5 to 6 is adding a proposal before a wrong-sized
        # mission; the last captain stays the same and the structured parser drops the round.
        cells = ["123", "234", "345", "456", "567"]
        if mode != 5:
            cells.insert(1, "678")
        cells.extend(["ooo" if mode == 7 else "oooo" if mode != 8 else "ooooo",
                      "PrivateText https://example.invalid"])
        return [["流水號", "文字記錄", "配置"], ["999999", "\n".join(cells), "123456"]]

    def test_stuck_addition_and_removal_even_when_dataset_and_db_are_identical(self) -> None:
        self.write_snapshot(5)
        unflagged = self.proof(5)
        old_dataset = self.games.read_bytes()
        self.rebuild(unflagged)
        prior_db, prior_report = self.db.read_bytes(), self.report.read_bytes()
        self.assertIsNone(self.find(self.export(unflagged)))

        flagged = self.proof(6)
        self.assertEqual(self.games.read_bytes(), old_dataset)
        art = Path(flagged[1]).read_bytes()
        data = json.loads(art)
        self.assertEqual(data["version"], 2)
        self.assertEqual(data["stuckRounds"], {"999999": [1, 6, 4, 1]})
        self.assertEqual(data["forcedRounds"], {})
        self.rebuild(flagged)
        self.assertEqual((self.db.read_bytes(), self.report.read_bytes()), (prior_db, prior_report))
        self.assertIsNone(self.find(self.export([])), "old snapshot never saw the additional proposal")
        hit = self.find(self.export(flagged))
        self.assertEqual(hit["group"], "stuck")
        self.assertIn("6 次提議", hit["detail"])
        self.assertIn("第 2 局才是 4 張", hit["detail"])
        for text in ("PrivateText", "example.invalid", "678", '"raw"', flagged[3], flagged[5]):
            self.assertNotIn(text, self.output.read_text())
        for text in ("PrivateText", "example.invalid", '"raw"'):
            self.assertNotIn(text, art.decode())
        previous_public = self.output.read_bytes()
        self.export([*unflagged[:3], flagged[3], *unflagged[4:]], expected=1)
        self.assertEqual(self.output.read_bytes(), previous_public)

        self.write_snapshot(6)
        self.assertEqual(self.find(self.export([]))["group"], "stuck")
        self.assertIsNone(self.find(self.export(unflagged)))
        self.snapshot.write_text("invalid JSON", encoding="utf-8")
        self.assertEqual(self.find(self.export(flagged))["group"], "stuck")

    def test_conclusive_forced_exclusion_wins_and_wrong_next_size_is_not_invented(self) -> None:
        self.write_snapshot(5)
        forced = self.proof(7)
        art = json.loads(Path(forced[1]).read_bytes())
        self.assertEqual(art["forcedRounds"], {"999999": [1]})
        self.assertFalse(art["stuckRounds"])
        self.rebuild(forced)
        hit = self.find(self.export(forced))
        self.assertEqual(hit["group"], "excluded")
        self.assertEqual(hit["rules"], ["FORCED_NOT_RUN"])

        unlikely_next_size = self.proof(8)
        self.rebuild(unlikely_next_size)
        hit = self.find(self.export(unlikely_next_size))
        self.assertEqual(hit["group"], "stuck")
        self.assertIn("任務是 5 張", hit["detail"])
        self.assertNotIn("第 2 局才是 5 張", hit["detail"])

    def test_rejects_schema_v1_and_bad_stuck_counts_even_with_matching_digest(self) -> None:
        self.write_snapshot(5)
        good = self.proof(6)
        self.rebuild(good)
        self.export(good)
        previous = self.output.read_bytes()
        original = json.loads(Path(good[1]).read_bytes())
        legacy = {k: v for k, v in original.items() if k != "stuckRounds"}
        for bad in ({**original, "stuckRounds": {"999999": [True, 6, 4, 1]}},
                    {**original, "stuckRounds": {"999999": [5, 6, 4, 5]}},
                    {**original, "stuckRounds": {"999999": [1, 5, 4, 1]}},
                    {**original, "stuckRounds": {"999999": [1, 6, 8, 1]}},
                    {**original, "stuckRounds": {"999999": [2, 6, 4, 1]}},
                    {**original, "stuckRounds": {"000001": [1, 6, 4, 1]}},
                    {**original, "forcedRounds": {"999999": [1]}},
                    {**legacy, "version": 1}):
            payload = json.dumps(bad).encode()
            Path(good[1]).write_bytes(payload)
            self.export([*good[:-1], hashlib.sha256(payload).hexdigest()], expected=1)
            self.assertEqual(self.output.read_bytes(), previous)


if __name__ == "__main__":
    unittest.main()
