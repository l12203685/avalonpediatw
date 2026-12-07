"""Unit and consistency tests for paipu_parser.py (stdlib unittest).

    python3 -m unittest packages/server/test_paipu_parser.py -v
"""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import generate_cache as gc  # noqa: E402
import paipu_parser as pp  # noqa: E402
import voting_stats as vs  # noqa: E402

GAME_DB_PATH = HERE / "game_db.json"


class SeatNormalizationTest(unittest.TestCase):
    def test_normalize_seat_variants(self) -> None:
        self.assertEqual(pp.normalize_seat("1"), "1")
        self.assertEqual(pp.normalize_seat("9"), "9")
        self.assertEqual(pp.normalize_seat("0"), "0")
        self.assertEqual(pp.normalize_seat("10"), "0")
        self.assertEqual(pp.normalize_seat("０"), "0")
        self.assertEqual(pp.normalize_seat("１０"), "0")
        self.assertEqual(pp.normalize_seat(" ５號 "), "5")
        self.assertEqual(pp.normalize_seat("0家"), "0")
        self.assertEqual(pp.normalize_seat("10 家"), "0")
        self.assertEqual(pp.normalize_seat("\u200b7\ufeff"), "7")
        self.assertEqual(pp.normalize_seat(1), "1")
        self.assertEqual(pp.normalize_seat(10), "0")
        self.assertEqual(pp.normalize_seat(0), "0")

    def test_normalize_seat_invalid(self) -> None:
        for bad in ("", " ", "11", "-1", "a", None, True, False, 11, -1, "12號"):
            self.assertIsNone(pp.normalize_seat(bad), f"expected None for {bad!r}")

    def test_seat_number_and_label(self) -> None:
        self.assertEqual(pp.seat_to_number("1"), 1)
        self.assertEqual(pp.seat_to_number("9"), 9)
        self.assertEqual(pp.seat_to_number("0"), 10)
        self.assertEqual(pp.seat_to_number("１０"), 10)
        self.assertEqual(pp.seat_label("0"), "10")
        self.assertEqual(pp.seat_label("4"), "4")
        with self.assertRaises(ValueError):
            pp.seat_to_number("x")

    def test_normalize_seat_sequence_and_config(self) -> None:
        self.assertEqual(pp.normalize_seat_sequence(" ０ ３ １ "), "031")
        self.assertEqual(pp.normalize_seat_sequence("0 3 1", sort=True), "130")
        self.assertEqual(pp.normalize_seat_sequence("1310", deduplicate=True, sort=True), "130")
        self.assertEqual(pp.normalize_seat_sequence("12a"), "")

        roles = pp.decode_config("９３６７５０")
        self.assertEqual(roles["9"], "刺客")
        self.assertEqual(roles["3"], "莫甘娜")
        self.assertEqual(roles["6"], "莫德雷德")
        self.assertEqual(roles["7"], "奧伯倫")
        self.assertEqual(roles["5"], "派西維爾")
        self.assertEqual(roles["0"], "梅林")
        for loyal in ("1", "2", "4", "8"):
            self.assertEqual(roles[loyal], "忠臣")


class MissionResultTest(unittest.TestCase):
    def test_standard_and_variant_mission_strings(self) -> None:
        r1 = pp.parse_mission_result("ooo", 1)
        self.assertIsNotNone(r1)
        assert r1 is not None
        self.assertEqual((r1.successes, r1.fails, r1.total, r1.is_red, r1.winner), (3, 0, 3, False, "藍"))

        r2 = pp.parse_mission_result("O O × O", 2)
        assert r2 is not None
        self.assertEqual((r2.raw, r2.fails, r2.is_red, r2.winner), ("ooxo", 1, True, "紅"))

        r3 = pp.parse_mission_result("`○○○✗`", 3)
        assert r3 is not None
        self.assertEqual((r3.raw, r3.fails, r3.is_red), ("ooox", 1, True))

    def test_protected_round_four_requires_two_fails(self) -> None:
        one_fail = pp.parse_mission_result("oooox", 4)
        assert one_fail is not None
        self.assertEqual(one_fail.required_fails, 2)
        self.assertFalse(one_fail.is_red)
        self.assertEqual(one_fail.winner, "藍")

        two_fails = pp.parse_mission_result("oooxx", 4)
        assert two_fails is not None
        self.assertEqual(two_fails.required_fails, 2)
        self.assertTrue(two_fails.is_red)
        self.assertEqual(two_fails.winner, "紅")

        # Round 5 still fails on 1 fail
        r5_one_fail = pp.parse_mission_result("oooox", 5)
        assert r5_one_fail is not None
        self.assertEqual(r5_one_fail.required_fails, 1)
        self.assertTrue(r5_one_fail.is_red)

        self.assertFalse(pp.is_mission_red("oooox", 4))
        self.assertTrue(pp.is_mission_red("oooxx", 4))
        self.assertTrue(pp.is_mission_red("oooox", 5))
        self.assertEqual(pp.count_mission_fails("OOXX"), 2)
        self.assertEqual(pp.count_mission_fails(""), 0)


class VoteBreakdownTest(unittest.TestCase):
    def test_default_votes_without_anomalies(self) -> None:
        vb = pp.parse_vote_breakdown("140", [])
        self.assertTrue(vb.valid)
        self.assertEqual(vb.approved_str, "140")
        self.assertEqual(vb.rejected_str, "2356789")
        self.assertEqual(vb.outside_approve_str, "")
        self.assertEqual(vb.inside_reject_str, "")

    def test_sign_first_and_sign_last_with_seat_zero(self) -> None:
        # Team 240: 0 rejects (內黑), 7 and 9 approve (外白)
        vb1 = pp.parse_vote_breakdown("240", ["-0", "+79"])
        vb2 = pp.parse_vote_breakdown("240", ["0-79+"])
        self.assertEqual(vb1.approved, vb2.approved)
        self.assertEqual(vb1.rejected, vb2.rejected)
        self.assertEqual(vb1.outside_approves, ("7", "9"))
        self.assertEqual(vb1.inside_rejects, ("0",))
        self.assertEqual(vb1.approved_str, "2479")
        self.assertEqual(vb1.rejected_str, "135680")
        self.assertEqual(vb1.tokens, ("0-", "79+"))

    def test_forced_p5_clears_votes(self) -> None:
        vb = pp.parse_vote_breakdown("13570", [], is_forced=True)
        self.assertTrue(vb.valid)
        self.assertTrue(vb.is_forced)
        self.assertEqual(vb.approved, ())
        self.assertEqual(vb.rejected, ())
        self.assertEqual(vb.outside_approves, ())
        self.assertEqual(vb.inside_rejects, ())

    def test_contradictory_and_malformed_tokens(self) -> None:
        vb_conflict = pp.parse_vote_breakdown("123", ["+7", "-7"])
        self.assertFalse(vb_conflict.valid)
        vb_bad = pp.parse_vote_breakdown("123", ["7*"])
        self.assertFalse(vb_bad.valid)
        self.assertEqual(pp.canonicalize_vote_token("+7-5"), "7+5-")
        self.assertIsNone(pp.canonicalize_vote_token("bad"))


class LakeAndAssassinationTest(unittest.TestCase):
    def test_lake_line_and_cell_variants(self) -> None:
        self.assertEqual(pp.parse_lake_line("0>5 o"), ("0", "5", "o"))
        self.assertEqual(pp.parse_lake_line("０＞５　×"), ("0", "5", "x"))
        self.assertEqual(pp.parse_lake_line("5 > 8 ?"), ("5", "8", "?"))
        self.assertEqual(pp.parse_lake_line("8>2"), ("8", "2", ""))
        self.assertEqual(pp.parse_lake_line("04O"), ("0", "4", "o"))
        self.assertEqual(pp.parse_lake_cell("0>5"), ("0", "5"))
        self.assertEqual(pp.parse_lake_cell("0>5x"), ("0", "5"))
        self.assertEqual(pp.parse_lake_cell("０＞９"), ("0", "9"))
        self.assertIsNone(pp.parse_lake_cell("invalid"))

    def test_assassination_line_variants(self) -> None:
        a1 = pp.parse_assassination_line("刺客刺殺: 0")
        assert a1 is not None
        self.assertEqual((a1.target, a1.explicit_none), ("0", False))

        a2 = pp.parse_assassination_line("刺殺對象：10號")
        assert a2 is not None
        self.assertEqual((a2.target, a2.explicit_none), ("0", False))

        a3 = pp.parse_assassination_line("刺客刺殺：無")
        assert a3 is not None
        self.assertEqual((a3.target, a3.explicit_none), ("", True))

        a4 = pp.parse_assassination_line("刺客刺殺: x")
        assert a4 is not None
        self.assertEqual((a4.target, a4.explicit_none), ("", True))


class FullGameParsingTest(unittest.TestCase):
    def test_complete_five_round_fictional_game(self) -> None:
        # Fictional 5-round game: Blue wins R1, Red wins R2, Red wins R3,
        # Blue wins protected R4 (1 fail), Blue wins R5, Assassin kills Merlin (seat 0).
        text = "\n".join([
            "123 +0",
            "234 -4 +89",
            "345 6+",
            "456",
            "560",       # P5 forced team (no vote)
            "ooo",
            "6780 6- 1+",
            "ooox",
            "0>5 o",
            "7890 +2",
            "ooox",
            "5>2 x",
            "89012 +3",
            "oooox",     # Round 4 protected mission: 1 fail -> Blue!
            "2>7 ?",
            "90123 -9 +45",
            "ooooo",
            "刺客刺殺:",
            "10號",      # Target on next line -> seat "0"
            "遊戲結果: 三藍被刀",
            "123450",    # Merlin is seat 0
            "1.SeatOne",
            "0.SeatTen",
        ])
        parsed = pp.parse_game_text(text)
        self.assertEqual(len(parsed.rounds), 5)
        self.assertEqual(parsed.game_state, "藍紅紅藍藍")
        self.assertEqual((parsed.red_wins, parsed.blue_wins), (2, 3))
        self.assertEqual(parsed.captains, ("5", "6", "7", "8", "9"))
        self.assertEqual(parsed.config, "123450")
        self.assertIsNotNone(parsed.assassination)
        assert parsed.assassination is not None
        self.assertEqual(parsed.assassination.target, "0")
        self.assertEqual(parsed.infer_outcome(), pp.OUTCOME_BLUE_DEAD)
        self.assertTrue(parsed.validate_lake_chain())
        self.assertEqual(parsed.lake_claims, (("0", "5", "藍"), ("5", "2", "紅"), ("2", "7", "")))

        # Round 1 attempt 5 is forced (empty approved_str in voting_proposals)
        r1_props = [p for p in parsed.voting_proposals if p[0] == 1]
        self.assertEqual(len(r1_props), 5)
        self.assertEqual(r1_props[4], (1, 5, "560", ""))
        self.assertEqual(list(parsed.voting_proposals), vs.parse_voting_proposals(text))
        self.assertEqual(list(parsed.lake_claims), gc.parse_lake_claims(text))

        # Round-trip to canonical text
        reparsed = pp.parse_game_text(parsed.to_text())
        self.assertEqual(reparsed.game_state, parsed.game_state)
        self.assertEqual(reparsed.lake_claims, parsed.lake_claims)
        self.assertEqual(reparsed.captains, parsed.captains)
        self.assertEqual(reparsed.voting_proposals, parsed.voting_proposals)

    def test_2023_inline_mission_and_old_lake_format(self) -> None:
        text = "\n".join([
            "147 OOO",
            "2680 OOOX",
            "04O",
            "3579 OOOO",
            "46890 OOOXX",
            "48X",
            "57890 OOOOO",
            "刺殺對象: 6",
            "123459",  # Merlin = 9, killed 6 -> 三藍活
        ])
        parsed = pp.parse_game_text(text)
        self.assertEqual(parsed.game_state, "藍紅藍紅藍")
        self.assertEqual(parsed.captains, ("1", "2", "3", "4", "5"))
        self.assertEqual(parsed.lake_claims, (("0", "4", "藍"), ("4", "8", "紅")))
        self.assertTrue(parsed.validate_lake_chain())
        self.assertEqual(parsed.infer_outcome(), pp.OUTCOME_BLUE_ALIVE)

    def test_invalid_lake_chains_detected(self) -> None:
        # Broken continuity: 0>5 then 3>8
        broken = pp.parse_game_text("123\nooo\n4567\nooo\n0>5 o\n8901\nooo\n3>8 x\n12345\nooooo")
        self.assertFalse(broken.validate_lake_chain())

        # Self-lake: 0>0
        self_lake = pp.parse_game_text("123\nooo\n4567\nooo\n0>0 o\n8901\nooo")
        self.assertFalse(self_lake.validate_lake_chain())

        # Lake after round 1 (too early)
        early = pp.parse_game_text("123\nooo\n0>5 o\n4567\nooo\n8901\nooo")
        self.assertFalse(early.validate_lake_chain())

    def test_empty_and_bad_inputs(self) -> None:
        empty = pp.parse_game_text("")
        self.assertEqual(empty.rounds, ())
        self.assertEqual(empty.lakes, ())
        self.assertEqual(empty.infer_outcome(), "")

        ws_only = pp.parse_game_text("   \n\t\n  ")
        self.assertEqual(ws_only.rounds, ())

        garbage = pp.parse_game_text("not a game\nrandom text\n???")
        self.assertEqual(garbage.rounds, ())
        self.assertTrue(len(garbage.warnings) >= 1)

        # Incomplete game with trailing proposal
        trailing = pp.parse_game_text("123\nooo\n4567 +1")
        self.assertEqual(len(trailing.rounds), 2)
        self.assertIsNone(trailing.rounds[1].mission)
        self.assertEqual(len(trailing.missions), 1)
        self.assertTrue(any("trailing" in w for w in trailing.warnings))

        # Corrupted round 1 should still allow round 2 voting_proposals to parse cleanly
        corrupted = pp.parse_game_text("123 badtoken\nooo\n4567 +1\noooo")
        self.assertEqual(list(corrupted.voting_proposals), vs.parse_voting_proposals("123 badtoken\nooo\n4567 +1\noooo"))
        self.assertEqual(len(corrupted.voting_proposals), 1)
        self.assertEqual(corrupted.voting_proposals[0][0], 2)


@unittest.skipUnless(GAME_DB_PATH.is_file(), "game_db.json not present")
class GameDbConsistencyTest(unittest.TestCase):
    """Anonymous consistency verification against packages/server/game_db.json.

    Never reads, inspects, or prints any player names.
    """

    @classmethod
    def setUpClass(cls) -> None:
        raw = json.loads(GAME_DB_PATH.read_text(encoding="utf-8"))
        cls.entries = [e["game"] for e in raw.get("games", []) if isinstance(e.get("game"), dict)]

    def test_matches_generate_cache_and_voting_stats_across_all_games(self) -> None:
        self.assertGreater(len(self.entries), 0)

        total_missions = 0
        total_red_missions = 0
        total_blue_missions = 0
        total_lakes = 0

        for idx, game_obj in enumerate(self.entries):
            text = pp.render_game_db_entry_to_text(game_obj)
            parsed = pp.parse_game_text(text)

            # 1. Mission count, fail counts, and win/loss (including protected Round 4)
            expected_missions = [r.get("mission", "") for r in game_obj.get("rounds", []) if r.get("mission")]
            self.assertEqual(len(parsed.missions), len(expected_missions), f"game index {idx}: mission count mismatch")
            for round_idx, (pm, raw_m) in enumerate(zip(parsed.missions, expected_missions)):
                gc_fails = gc.count_mission_fails(raw_m)
                self.assertEqual(pm.fails, gc_fails, f"game index {idx} round {round_idx + 1}: fail count mismatch")
                expected_red = gc_fails >= (2 if round_idx == 3 else 1)
                self.assertEqual(pm.is_red, expected_red, f"game index {idx} round {round_idx + 1}: winner mismatch")
                total_missions += 1
                if pm.is_red:
                    total_red_missions += 1
                else:
                    total_blue_missions += 1

            # 2. Lake count & claims vs generate_cache.parse_lake_claims and parse_lake
            expected_lakes = game_obj.get("lakes") or []
            self.assertEqual(len(parsed.lakes), len(expected_lakes), f"game index {idx}: lake count mismatch")
            gc_claims = gc.parse_lake_claims(text)
            self.assertEqual(list(parsed.lake_claims), gc_claims, f"game index {idx}: lake claims mismatch")
            self.assertEqual(pp.parse_lake_claims(text), gc_claims, f"game index {idx}: parse_lake_claims mismatch")
            for lk in parsed.lakes:
                self.assertEqual(pp.parse_lake_cell(f"{lk.holder}>{lk.target}"), gc.parse_lake(f"{lk.holder}>{lk.target}"))
            total_lakes += len(parsed.lakes)

            # 3. Captains vs generate_cache._parse_captain_per_mission
            gc_captains = tuple(gc._parse_captain_per_mission(text)[:5])
            self.assertEqual(parsed.captains, gc_captains, f"game index {idx}: captains mismatch")

            # 4. Voting proposals vs voting_stats.parse_voting_proposals
            vs_proposals = vs.parse_voting_proposals(text)
            self.assertEqual(list(parsed.voting_proposals), vs_proposals, f"game index {idx}: voting mismatch")

            # 5. Assassination target alignment
            expected_ass = (game_obj.get("assassination") or "").strip()
            actual_ass = parsed.assassination.target if parsed.assassination else ""
            self.assertEqual(actual_ass, expected_ass, f"game index {idx}: assassination mismatch")

        self.assertEqual(total_missions, total_red_missions + total_blue_missions)
        self.assertGreater(total_missions, 0)
        self.assertGreater(total_lakes, 0)


if __name__ == "__main__":
    unittest.main()
