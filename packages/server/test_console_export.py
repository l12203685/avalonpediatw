"""Offline tests for console_export.py (主控台匯出：問題牌譜＋牌譜數量). Stdlib unittest.

    python packages/server/test_console_export.py

Fixture test_fixtures/console_export/: a small subset of this directory's caches (games_cache, records_cache,
sheets_cache, game_db_corrections; no ProAvalon, off by default since 2026-11-18) with every name field removed, and the game_db.json that
game_db.py builds from it. expected_old_scripts.json is what the console's first整理腳本 (make_rows.py and
make_problem_records.py, 2026-11-17) wrote for this fixture, minus the console's own state fields and the seat
nicknames: the port has to match it.
"""

from __future__ import annotations

import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import console_export as ce  # noqa: E402
import discord_records_export as records_export  # noqa: E402

FIXTURE = HERE / "test_fixtures" / "console_export"
NOW = "2026-01-01T00:00:00+08:00"


def run_export(out: Path, sha: str = "abc1234") -> dict:
    return ce.export(FIXTURE, out, sha, NOW)


class ParityTest(unittest.TestCase):
    """Problem grouping and per-source records match the old console scripts on the fixture."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.tmp = tempfile.TemporaryDirectory()
        cls.out = Path(cls.tmp.name)
        cls.summary = run_export(cls.out)
        cls.doc = json.loads((cls.out / "problem_games.json").read_text(encoding="utf-8"))
        cls.expected = json.loads((FIXTURE / "expected_old_scripts.json").read_text(encoding="utf-8"))

    @classmethod
    def tearDownClass(cls) -> None:
        cls.tmp.cleanup()

    def test_same_ids_and_groups(self) -> None:
        got = {g["id"]: g["group"] for g in self.doc["games"]}
        want = {gid: row["group"] for gid, row in self.expected["rows"].items()}
        self.assertEqual(got, want)

    def test_fixture_covers_every_group(self) -> None:
        self.assertEqual({g["group"] for g in self.doc["games"]}, set(ce.GROUPS))

    def test_rows_match_old_script(self) -> None:
        for g in self.doc["games"]:
            with self.subTest(id=g["id"]):
                self.assertEqual(g, self.expected["rows"][g["id"]])

    def test_records_match_old_script(self) -> None:
        self.assertEqual(self.doc["records"], self.expected["records"])

    def test_pairs_have_both_records(self) -> None:
        for g in self.doc["games"]:
            if g.get("pair"):
                self.assertIn(g["pair"], self.doc["records"])

    def test_rows_are_ordered_by_group_date_id(self) -> None:
        keys = [(ce.GROUPS.index(g["group"]), g["date"], g["id"]) for g in self.doc["games"]]
        self.assertEqual(keys, sorted(keys))


class OutputTest(unittest.TestCase):
    def test_deterministic(self) -> None:
        with tempfile.TemporaryDirectory() as a, tempfile.TemporaryDirectory() as b:
            run_export(Path(a))
            run_export(Path(b))
            for name in ("problem_games.json", "game_counts.json", "name_collisions.json"):
                self.assertEqual((Path(a) / name).read_bytes(), (Path(b) / name).read_bytes(), name)

    def test_name_collisions_file(self) -> None:
        """同名不同人候選：always written next to the problem list (the fixture has no names, so no candidates)."""
        with tempfile.TemporaryDirectory() as d:
            summary = run_export(Path(d), sha="abc1234")
            doc = json.loads((Path(d) / "name_collisions.json").read_text(encoding="utf-8"))
        self.assertEqual((doc["format"], doc["dbVersion"], doc["candidates"]), ("console-name-collisions", "abc1234", []))
        self.assertEqual(set(doc["counts"]), {"a1", "a2", "b"})
        self.assertEqual(summary["name_collisions.json"], {"candidates": 0, "rule_a1": 0, "rule_a2": 0, "rule_b": 0})

    def test_counts(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            run_export(Path(d), sha="abc1234")
            counts = json.loads((Path(d) / "game_counts.json").read_text(encoding="utf-8"))
            db = json.loads((FIXTURE / "game_db.json").read_text(encoding="utf-8"))
        self.assertEqual(counts["dbVersion"], "abc1234")
        self.assertEqual(counts["updatedAt"], NOW)
        self.assertTrue(counts["gameDbInSync"])
        self.assertEqual(counts["games"], len(db["games"]))
        self.assertEqual(counts["byKind"], db["counts"]["byKind"])
        expected = json.loads((FIXTURE / "expected_old_scripts.json").read_text(encoding="utf-8"))
        self.assertEqual(sum(counts["problems"].values()), len(expected["rows"]))
        self.assertLessEqual({"讀不懂的實戰局", "沒有日期"}, {i["label"] for i in counts["items"]})

    def test_out_of_sync_db_is_flagged(self) -> None:
        inputs = ce.load_inputs(FIXTURE)
        db = json.loads(json.dumps(inputs["db"]))
        db["games"] = db["games"][1:]
        self.assertFalse(ce.db_in_sync(db, inputs["rebuilt"]))
        self.assertTrue(ce.db_in_sync(inputs["db"], inputs["rebuilt"]))

    def test_default_export_has_no_names(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            run_export(Path(d))
            doc = json.loads((Path(d) / "problem_games.json").read_text(encoding="utf-8"))
        self.assertFalse(doc["withNames"])
        for recs in doc["records"].values():
            for s in recs["sources"]:
                self.assertNotIn("names", s)
                self.assertNotIn("namesRaw", s)


class MultipleCompanionTest(unittest.TestCase):
    """Three invented games, including a merged Sheet+Discord game and a same-day sim."""

    config = "198234"
    date = "2026-01-02"

    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.srv = self.root / "server"
        self.srv.mkdir()
        game_a = "345 670+\nooo\n3456 70+\noooo\n3457 60+\noooo"
        game_b = "346 570+\nooo\n3456 70+\noooo\n3457 60+\noooo"
        game_c = "357 460+\nooo\n3456 70+\noooo\n3457 60+\noooo"

        def sheet_row(gid, tag, raw, last="三藍活", kill="5"):
            names = {seat: f"Synthetic{tag}{seat}" for seat in ce.SEATS}
            return {
                "流水號": gid, "文字記錄": raw, "配置": self.config, "日期時間": self.date,
                "刺殺": kill, "結果": last, "分類": "線瓦",
                **{f"玩{seat}": name for seat, name in names.items()},
                **records_export.dri.derive_columns(raw, self.config, names),
            }

        rows = [
            sheet_row("900001", "Alpha", game_a),
            sheet_row("900002", "Bravo", game_b),
            sheet_row("900003", "Charlie", game_c),
            sheet_row("900005", "Private", "345\n346\n347\n340\n356\nSyntheticSecret https://example.invalid", "", ""),
        ]
        headers = list(rows[0])
        table = [headers, *[[row[h] for h in headers] for row in rows]]
        snap = {"牌譜": table}
        gc = ce.G.gc
        dataset = gc.encode_games_dataset(gc.parse_game_log(table))

        self.discord_id = "1450000000000000000"
        post = records_export.dri.Post(self.discord_id, f"{self.date} 10 人局", ("面瓦",))
        body = "\n".join([game_b, self.config, "刺客刺殺:5", "遊戲結果:三藍活",
                          *[f"{seat}.SyntheticDiscord{seat}" for seat in ce.SEATS]])
        discord, _ = records_export.post_entry(post, body)
        self.assertIsNotNone(discord)
        # The sim shares the numeric part of the Discord post id and the exact same moves.
        # Its public id/type must stay separate, including in public companion payloads.
        self.sim_id = "M" + self.discord_id
        posts = {"posts": [discord, {**discord, "id": self.sim_id, "sim": True}]}
        for filename, value in (("games_cache.json", dataset), ("sheets_cache.json", snap),
                                ("records_cache.json", posts), ("game_db_corrections.json", {"corrections": {}})):
            ce.dump(self.srv / filename, value)
        sources = ce.G.dataset_sources(dataset, ce.G.snapshot_texts(snap)) + ce.G.records_sources(posts)[0]
        excluded = []
        db = ce.G.build(sources, excluded)
        self.assertEqual((len(db), len(excluded)), (4, 1))
        self.db_path = self.srv / "game_db.json"
        ce.G.write_db(db, ce.G.summarize(db, excluded), self.db_path)

    def _export(self, label):
        out = self.root / label
        ce.export(self.srv, out, "abc1234", NOW, names=True)
        return json.loads((out / "problem_games.json").read_text(encoding="utf-8"))

    def test_private_and_public_multi_companion_export(self) -> None:
        doc = self._export("full")
        rows = {row["id"]: row for row in doc["games"]}
        triplet = ("S900001", "S900003", self.discord_id)
        for main in triplet:
            pairs = rows[main]["pairIds"]
            self.assertCountEqual(pairs, set(triplet) - {main})
            self.assertEqual(rows[main]["pair"], pairs[0])
            self.assertEqual(doc["records"][main]["pairIds"], pairs)
        self.assertEqual(rows[self.discord_id]["group"], "conflict")
        self.assertTrue(rows[self.discord_id]["options"][0].startswith("試算表對"))
        self.assertTrue(rows[self.discord_id]["options"][1].startswith("Discord 對"))
        self.assertEqual(set(doc["records"]), {"S900001", "S900003", self.discord_id, "S900005"})
        source_names = {s["id"]: s["names"][0] for s in doc["records"][self.discord_id]["sources"]}
        self.assertEqual(source_names, {"S900002": "SyntheticBravo1", self.discord_id: "SyntheticDiscord1"})
        self.assertNotIn("missingRecords", doc)

        spec = importlib.util.spec_from_file_location(
            "public_problem_games", HERE.parents[1] / "scripts" / "public_problem_games.py"
        )
        public_module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(public_module)
        public = public_module.build(self.srv, "abc1234")
        for main, other in (("S900001", "S900003"), ("S900003", "S900001")):
            self.assertCountEqual([s["id"] for s in public["records"][main]["pairSources"]],
                                  ["S900002", self.discord_id, other])
        self.assertCountEqual([s["id"] for s in public["records"][self.discord_id]["pairSources"]],
                              ["S900001", "S900003"])
        rendered = json.dumps(public, ensure_ascii=False)
        for private in ("Synthetic", "example.invalid", '"names"', '"pairIds"', self.sim_id):
            self.assertNotIn(private, rendered)
        self.assertIn("（這行有文字，略）", rendered)

    def test_error_group_keeps_options_and_all_near_duplicate_companions(self) -> None:
        db = json.loads(self.db_path.read_text(encoding="utf-8"))
        game = next(row for row in db["games"] if row["id"] == "S900001")
        game["status"] = "error"
        game["checks"].append(ce.G._check("MISSION_SIZE", "Synthetic mission size error"))
        ce.dump(self.db_path, db)
        private = self._export("game-error")
        row = next(r for r in private["games"] if r["id"] == "S900001")
        self.assertEqual(row["group"], "error")
        self.assertEqual(row["rules"], ["MISSION_SIZE"])
        self.assertEqual(row["options"], ["我在來源改好了", "正確的寫在下面", "這局不要記"])
        self.assertCountEqual(row["pairIds"], [self.discord_id, "S900003"])
        self.assertEqual(row["pair"], row["pairIds"][0])
        self.assertEqual(private["records"]["S900001"]["pairIds"], row["pairIds"])

    def test_structured_ids_preferred_and_old_snapshots_supported(self) -> None:
        expected = self._export("baseline")
        original = json.loads(self.db_path.read_text(encoding="utf-8"))
        for row in original["games"]:
            for check in row["checks"]:
                if check["rule"] == "NEAR_DUP":
                    self.assertEqual(len(check["relatedGameIds"]), 2)
                    check["msg"] = "Different display copy"
        ce.dump(self.db_path, original)
        self.assertEqual(self._export("localized"), expected)

        # Old DB documents had just the Chinese message. Keep that fallback explicit.
        for row in original["games"]:
            for check in row["checks"]:
                if check["rule"] == "NEAR_DUP":
                    check["msg"] = "同一天、同配置的還有 " + "、".join(check.pop("relatedGameIds"))
        ce.dump(self.db_path, original)
        self.assertEqual(self._export("old-db"), expected)

    def test_corrupt_structured_ids_do_not_fall_back_to_text(self) -> None:
        valid_text = "同一天、同配置的還有 S900003"
        for invalid in ([], ["S900003", "S900003"], ["S900001"], ["S900003、S900002"], [12], "S900003"):
            with self.subTest(invalid=invalid), self.assertRaisesRegex(ValueError, "Invalid NEAR_DUP"):
                ce._near_duplicate_ids({"msg": valid_text, "relatedGameIds": invalid}, "S900001")

    def test_missing_companion_lookup_is_reported(self) -> None:
        inputs = ce.load_inputs(self.srv)
        rows = ce.problem_rows(inputs["db"]["games"], inputs["excluded"], inputs["sources"], inputs["texts"])
        target = next(row for row in rows if row["id"] == "S900001")
        sources = [src for src in inputs["sources"] if ce.G.public_id(src) != "S900003"]
        records, missing = ce.problem_records([target], sources, inputs["texts"], inputs["snapshot"])
        self.assertEqual(missing, ["S900003"])
        self.assertIn(self.discord_id, records)
        self.assertNotIn("S900003", records)


class PrivacyTest(unittest.TestCase):
    def test_fixture_name_fields_are_empty(self) -> None:
        games = json.loads((FIXTURE / "games_cache.json").read_text(encoding="utf-8"))
        self.assertEqual(games["players"], [])
        seats = games["fields"].index("seats")
        self.assertTrue(all(row[seats] == [-1] * 10 for row in games["games"]))
        sheet = json.loads((FIXTURE / "sheets_cache.json").read_text(encoding="utf-8"))
        self.assertFalse(any(h.startswith("玩") for h in sheet["牌譜"][0]))
        records = json.loads((FIXTURE / "records_cache.json").read_text(encoding="utf-8"))
        self.assertFalse(any("names" in (p.get("game") or {}) or "title" in p for p in records["posts"]))


class HelpersTest(unittest.TestCase):
    def test_records_text(self) -> None:
        game = {"config": "123456", "rounds": [
            {"proposals": [{"team": "567", "votes": ["890+"]}], "mission": "ooo"},
            {"proposals": [{"team": "1578", "votes": []}, {"team": "5678", "votes": ["5-"]}], "mission": "oooo"},
        ], "lakes": [{"after": 2, "holder": "0", "target": "5", "claim": "o"}], "assassination": "7", "outcome": "三藍死"}
        self.assertEqual(ce.records_text(game), "567 890+\nooo\n1578\n5678 5-\noooo\n0>5 o\n123456\n刺客刺殺:7\n結果:三藍死")

    def test_per_round(self) -> None:
        sizes, pending = ce.per_round("124\n125\n126\n127\n128\n129\n1234 oxoo\n345")
        self.assertEqual(sizes, [(7, 4)])
        self.assertEqual(pending, 1)

    def test_plain_seats(self) -> None:
        self.assertEqual(ce.plain("隊伍 569 上只有 0 個紅方"), "隊伍（5、6、9家）上只有 0 個紅方")


if __name__ == "__main__":
    unittest.main()
