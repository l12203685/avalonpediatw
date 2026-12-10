"""Unit and consistency tests for paipu_parser.py (stdlib unittest).

    python3 -m unittest packages/server/test_paipu_parser.py -v
"""

from __future__ import annotations

import datetime as dt
import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import discord_records_import as dri  # noqa: E402
import generate_cache as gc  # noqa: E402
import paipu_parser as pp  # noqa: E402
import voting_stats as vs  # noqa: E402

GAME_DB_PATH = HERE / "game_db.json"
SHEETS_CACHE_PATH = HERE / "sheets_cache.json"


# Frozen copy of the pre-#450 voting_stats.parse_voting_proposals (main @ d97bae609), kept only as a test
# oracle: voting_stats now delegates to paipu_parser, so comparing against vs.* would compare the parser with
# itself. Do not "fix" this copy; real-data differences from it must be listed in paipu_parser's docstring.
def _legacy_parse_voting_proposals(text: str) -> list[tuple[int, int, str, str]]:
    import re
    import unicodedata

    team_sizes = (3, 4, 4, 5, 5)
    proposal = re.compile(r"^([0-9]{3,5})((?:[+-][0-9]+)*)((?: [0-9+-]+)*)(?: ?([oxOX]{1,5}))?$")
    result: list[tuple[int, int, str, str]] = []
    pending: list[tuple[str, str]] = []
    round_no = 1
    invalid = False

    def finish(mission: str) -> None:
        nonlocal pending, round_no, invalid
        if round_no > 5:
            return
        size = team_sizes[round_no - 1]
        if pending and not invalid and 1 <= len(pending) <= 5 and len(mission) == size:
            result.extend((round_no, i, team, approved if i < 5 else "")
                          for i, (team, approved) in enumerate(pending, 1))
        if pending or invalid:
            round_no += 1
        pending, invalid = [], False

    for raw in (text or "").splitlines():
        line = " ".join(unicodedata.normalize("NFKC", raw).translate(vs._SYMBOLS).strip().strip("`*_~|").split())
        if not line or round_no > 5:
            continue
        if re.fullmatch(r"[oxOX](?: ?[oxOX]){0,4}", line):
            finish(line.replace(" ", ""))
            continue
        if re.fullmatch(r"[0-9] ?> ?[0-9](?: ?[oxOX?])?|[0-9]{2} ?[oxOX]", line):
            continue
        match = proposal.fullmatch(line)
        if not match:
            if re.fullmatch(r"[0-9]{6}", line) or line.startswith("刺") or re.match(r"[0-9]{1,2}[.、:]", line):
                continue
            invalid = True
            continue
        team, glued, rest, mission = match.groups()
        if len(team) != team_sizes[round_no - 1] or len(set(team)) != len(team):
            invalid = True
        approved = set(team)
        seen: dict[str, str] = {}
        for token in ([glued] if glued else []) + rest.split():
            if re.fullmatch(r"(?:[0-9]+[+-])+", token):
                groups = re.findall(r"([0-9]+)([+-])", token)
            elif re.fullmatch(r"(?:[+-][0-9]+)+", token):
                groups = [(digits, sign) for sign, digits in re.findall(r"([+-])([0-9]+)", token)]
            else:
                invalid = True
                continue
            for digits, sign in groups:
                for seat in digits:
                    if seat in seen and seen[seat] != sign:
                        invalid = True
                    seen[seat] = sign
                    if sign == "+":
                        approved.add(seat)
                    else:
                        approved.discard(seat)
        pending.append((team, "".join(s for s in pp.SEATS if s in approved)))
        if mission:
            finish(mission)
    return result


def _make_dri_post(tags: tuple[str, ...] = (), title: str = "20250101 第1局") -> dri.Post:
    """Create a synthetic Discord forum Post for strict-vs-lenient comparison tests."""
    snowflake = dri.snowflake_at(dt.datetime(2025, 1, 1, 12, 0, tzinfo=dt.timezone.utc))
    return dri.Post(id=snowflake, title=title, tags=tags)


def _synthetic_names_footer() -> list[str]:
    """Synthetic anonymous 10-seat player roster (never uses real player names)."""
    return [f"{s}.Seat{s}" for s in pp.SEATS]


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

        # Taiwan Avalon convention: seat "0" is always "0家", never "10"
        self.assertEqual(pp.SEAT_LABELS["0"], "0家")
        self.assertEqual(pp.SEAT_LABELS["1"], "1家")
        self.assertNotIn("10", pp.SEAT_LABELS.values())
        self.assertEqual(pp.seat_label("0"), "0家")
        self.assertEqual(pp.seat_label("10"), "0家")
        self.assertEqual(pp.seat_label("０"), "0家")
        self.assertEqual(pp.seat_label("4"), "4家")
        with self.assertRaises(ValueError):
            pp.seat_to_number("x")
        with self.assertRaises(ValueError):
            pp.seat_label("x")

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

    def test_infer_outcome_returns_empty_for_three_blue_without_assassination(self) -> None:
        # 3-blue game with config but NO assassination target and NO 遊戲結果 line:
        # cannot distinguish 三藍死 vs 三藍活, so infer_outcome() intentionally returns "".
        text_no_ass = "\n".join([
            "123", "ooo",
            "4567", "oooo",
            "0>5 o",
            "8901", "oooo",
            "123450",
        ])
        parsed = pp.parse_game_text(text_no_ass)
        self.assertEqual(parsed.blue_wins, 3)
        self.assertEqual(parsed.infer_outcome(), "")

        # Adding 遊戲結果 line resolves it via declared_outcome fallback
        parsed_with_res = pp.parse_game_text(text_no_ass + "\n遊戲結果: 三藍活")
        self.assertEqual(parsed_with_res.infer_outcome(), pp.OUTCOME_BLUE_ALIVE)

        # Adding explicit assassination target resolves it directly against Merlin
        parsed_with_kill = pp.parse_game_text(text_no_ass + "\n刺客刺殺: 0")
        self.assertEqual(parsed_with_kill.infer_outcome(), pp.OUTCOME_BLUE_DEAD)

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


class LegacyParserComparisonTest(unittest.TestCase):
    """Explicit comparison of 5 paipu variants: aligned behavior vs deliberate fixes."""

    def test_variant_1_duplicate_mission_preserves_protected_round_4(self) -> None:
        # Duplicate 'ooo' after R1 must NOT advance round_no or shift R4 (oooox) to R5.
        text = "\n".join([
            "123 +0",
            "ooo",
            "ooo",       # Duplicate mission result on empty round
            "2345 +1",
            "ooox",
            "0>5 o",
            "3456 +2",
            "ooox",
            "5>2 x",
            "45678 +3",
            "oooox",     # Must stay Round 4 (protected: 1 fail -> Blue!)
        ])
        parsed = pp.parse_game_text(text)

        # Deliberate fix: 4 missions (not 5), R4 stays protected Blue, warning emitted
        self.assertEqual(len(parsed.missions), 4)
        self.assertEqual(parsed.rounds[3].round_no, 4)
        assert parsed.rounds[3].mission is not None
        self.assertEqual(parsed.rounds[3].mission.required_fails, 2)
        self.assertFalse(parsed.rounds[3].mission.is_red)
        self.assertEqual(parsed.game_state, "藍紅紅藍")
        self.assertEqual(parsed.captains, ("1", "2", "3", "4"))
        self.assertTrue(any("without preceding proposal" in w for w in parsed.warnings))

        # Aligned with voting_stats (also does not advance round_no on empty mission)
        self.assertEqual(list(parsed.voting_proposals), vs.parse_voting_proposals(text))

        # Deliberate fix divergence vs generate_cache._parse_captain_per_mission
        # (legacy generate_cache blindly pushes None and shifts R4 to index 4)
        gc_caps = gc._parse_captain_per_mission(text)
        self.assertEqual(gc_caps, ["1", None, "2", "3", "4"])

    def test_variant_2_mid_game_noise_line(self) -> None:
        # Noise line in Round 1 invalidates R1 voting only; R2 parses cleanly.
        text = "\n".join([
            "123 +0",
            "這局大家討論很久",
            "ooo",
            "2345 +1",
            "oooo",
        ])
        parsed = pp.parse_game_text(text)

        self.assertEqual(len(parsed.rounds), 2)
        self.assertFalse(parsed.rounds[0].valid_voting)
        self.assertTrue(parsed.rounds[1].valid_voting)
        self.assertTrue(any("unrecognized" in w for w in parsed.warnings))

        # Aligned with voting_stats: R1 excluded, R2 included identically
        self.assertEqual(list(parsed.voting_proposals), vs.parse_voting_proposals(text))
        self.assertEqual(len(parsed.voting_proposals), 1)
        self.assertEqual(parsed.voting_proposals[0][0], 2)

    def test_variant_3_full_width_digits_and_symbols(self) -> None:
        text = "\n".join([
            "１２３ ＋０",
            "○○○",
            "２３４５ －５",
            "○○○×",
            "０＞５　×",
            "３４５６ ＋１",
            "○○○○",
        ])
        parsed = pp.parse_game_text(text)

        # Canonical ASCII seats & normalized claims
        self.assertEqual(parsed.game_state, "藍紅藍")
        self.assertEqual(parsed.captains, ("1", "2", "3"))
        self.assertEqual(parsed.lake_claims, (("0", "5", "紅"),))

        # Aligned with voting_stats (also normalizes NFKC + symbols)
        self.assertEqual(list(parsed.voting_proposals), vs.parse_voting_proposals(text))

        # Deliberate fix divergence vs generate_cache:
        # legacy generate_cache does not translate × -> x in lake claims or full-width digits in captains
        self.assertEqual(gc.parse_lake_claims(text), [("0", "5", "紅")])  # 已委派至 paipu_parser，支援全形 ×
        self.assertEqual(gc._parse_captain_per_mission(text), [])

    def test_variant_4_2023_inline_mission_line(self) -> None:
        text = "\n".join([
            "147 OOO",
            "2680 OOOX",
            "0>4 o",
            "3579 OOOO",
        ])
        parsed = pp.parse_game_text(text)

        self.assertEqual(parsed.game_state, "藍紅藍")
        self.assertEqual(parsed.captains, ("1", "2", "3"))
        self.assertEqual(parsed.mission_results, ("ooo", "ooox", "oooo"))

        # Aligned with voting_stats (also supports 2023 inline mission format)
        self.assertEqual(list(parsed.voting_proposals), vs.parse_voting_proposals(text))

        # Deliberate fix divergence vs generate_cache._parse_captain_per_mission
        # (legacy generate_cache only recognizes standalone mission lines)
        self.assertEqual(gc._parse_captain_per_mission(text), [])

    def test_variant_5_2023_old_lake_format(self) -> None:
        text = "\n".join([
            "147 OOO",
            "2680 OOOX",
            "04O",
            "3579 OOOO",
            "46890 OOOXX",
            "48X",
            "57890 OOOOO",
            "刺殺對象: 6",
            "123459",
        ])
        parsed = pp.parse_game_text(text)

        self.assertEqual(parsed.game_state, "藍紅藍紅藍")
        self.assertEqual(parsed.captains, ("1", "2", "3", "4", "5"))
        self.assertEqual(parsed.lake_claims, (("0", "4", "藍"), ("4", "8", "紅")))
        self.assertTrue(parsed.validate_lake_chain())
        self.assertEqual(parsed.infer_outcome(), pp.OUTCOME_BLUE_ALIVE)

        # Aligned with voting_stats (recognizes 04O / 48X as lake lines, no voting invalidation)
        self.assertEqual(list(parsed.voting_proposals), vs.parse_voting_proposals(text))

        # Deliberate fix divergence vs generate_cache.parse_lake_claims
        # (legacy generate_cache requires '>' and misses 2023-style 04O / 48X)
        self.assertEqual(gc.parse_lake_claims(text), [("0", "4", "藍"), ("4", "8", "紅")])  # 已委派至 paipu_parser，支援 2023 舊式湖

    def test_mid_game_metadata_noise_assassin_and_result_lines(self) -> None:
        # Noise (a): mid-game "刺客: 3" is classified uniformly as footer metadata
        # (preserved vs legacy voting_stats: round voting remains valid; target recorded).
        text_assassin_meta = "\n".join([
            "123 +0",
            "刺客: 3",
            "ooo",
            "2345 +1",
            "oooo",
        ])
        parsed_a = pp.parse_game_text(text_assassin_meta)
        self.assertTrue(parsed_a.rounds[0].valid_voting)
        self.assertTrue(parsed_a.rounds[1].valid_voting)
        assert parsed_a.assassination is not None
        self.assertEqual(parsed_a.assassination.target, "3")
        self.assertEqual(
            pp.parse_voting_proposals(text_assassin_meta),
            [(1, 1, "123", "1230"), (2, 1, "2345", "12345")],
        )
        self.assertEqual(
            vs.parse_voting_proposals(text_assassin_meta),
            pp.parse_voting_proposals(text_assassin_meta),
        )

        # Free-form chat starting with "刺" (without colon) is still unrecognized noise -> invalidates R1 only.
        text_assassin_chat = "\n".join([
            "123 +0",
            "刺客這局藏很好",
            "ooo",
            "2345 +1",
            "oooo",
        ])
        parsed_chat = pp.parse_game_text(text_assassin_chat)
        self.assertFalse(parsed_chat.rounds[0].valid_voting)
        self.assertTrue(parsed_chat.rounds[1].valid_voting)
        self.assertEqual(pp.parse_voting_proposals(text_assassin_chat), [(2, 1, "2345", "12345")])

        # Noise (b): mid-game "遊戲結果: 三紅" is classified uniformly as footer metadata
        # (deliberate fix vs legacy voting_stats: does not invalidate round voting; outcome recorded).
        text_result_meta = "\n".join([
            "123 +0",
            "遊戲結果: 三紅",
            "ooo",
            "2345 +1",
            "oooo",
        ])
        parsed_r = pp.parse_game_text(text_result_meta)
        self.assertTrue(parsed_r.rounds[0].valid_voting)
        self.assertTrue(parsed_r.rounds[1].valid_voting)
        self.assertEqual(parsed_r.declared_outcome, pp.OUTCOME_THREE_RED)
        self.assertEqual(
            pp.parse_voting_proposals(text_result_meta),
            [(1, 1, "123", "1230"), (2, 1, "2345", "12345")],
        )
        self.assertEqual(
            vs.parse_voting_proposals(text_result_meta),
            pp.parse_voting_proposals(text_result_meta),
        )

    def test_voting_stats_delegates_to_paipu_parser(self) -> None:
        # Confirm voting_stats.parse_voting_proposals delegates directly to paipu_parser.
        self.assertIs(vs._parse_voting_proposals, pp.parse_voting_proposals)
        sample = "123 +0\nooo\n4567 -7\nooox"
        self.assertEqual(vs.parse_voting_proposals(sample), pp.parse_voting_proposals(sample))


class DiscordRecordsImportComparisonTest(unittest.TestCase):
    """Explicit comparison: discord_records_import strict SkipPost vs paipu_parser lenient warnings."""

    def test_valid_game_aligned_with_discord_records_import(self) -> None:
        lines = [
            "123 +0", "ooo",
            "4567 -7", "ooox",
            "0>5 o",
            "7890 +2", "oooo",
            "5>2 x",
            "89012 +3", "oooox",  # Protected R4: 1 fail -> Blue (3rd blue!)
            "刺客刺殺: 9",
            "123459",             # Merlin = 9 -> 三藍死
            *_synthetic_names_footer(),
        ]
        text = "\n".join(lines)
        dri_game = dri.parse_post(_make_dri_post(tags=("三藍死",)), text)
        pp_game = pp.parse_game_text(text)

        self.assertEqual(len(pp_game.rounds), len(dri_game.rounds))
        self.assertEqual(pp_game.mission_results, tuple(r.mission for r in dri_game.rounds))
        self.assertEqual(
            tuple((lk.holder, lk.target, lk.raw_claim) for lk in pp_game.lakes),
            tuple((u.lake.holder, u.lake.target, u.lake.declared) for u in dri_game.lakes),
        )
        assert pp_game.assassination is not None
        self.assertEqual(pp_game.assassination.target, dri_game.kill)
        self.assertEqual(pp_game.infer_outcome(), dri_game.outcome)

    def test_strict_rejections_vs_lenient_warnings(self) -> None:
        base_footer = ["123459", *_synthetic_names_footer()]

        # 1. Duplicate/orphan mission line: dri raises SKIP_MISSION_NO_TEAM, pp ignores with warning
        dup_mission = "\n".join(["123", "ooo", "ooo", "4567", "oooo", "0>5 o", "7890", "oooo", "刺客刺殺: 9", *base_footer])
        with self.assertRaises(dri.SkipPost) as cm1:
            dri.parse_post(_make_dri_post(tags=("三藍死",)), dup_mission)
        self.assertEqual(cm1.exception.reason, dri.SKIP_MISSION_NO_TEAM)
        p1 = pp.parse_game_text(dup_mission)
        self.assertEqual(len(p1.missions), 3)
        self.assertTrue(any("without preceding proposal" in w for w in p1.warnings))

        # 2. Noise line inside game block: dri raises SKIP_UNRECOGNIZED, pp marks round invalid + warning
        mid_noise = "\n".join(["123", "這行是雜訊", "ooo", "4567", "oooo", "0>5 o", "7890", "oooo", "刺客刺殺: 9", *base_footer])
        with self.assertRaises(dri.SkipPost) as cm2:
            dri.parse_post(_make_dri_post(tags=("三藍死",)), mid_noise)
        self.assertEqual(cm2.exception.reason, dri.SKIP_UNRECOGNIZED)
        p2 = pp.parse_game_text(mid_noise)
        self.assertFalse(p2.rounds[0].valid_voting)
        self.assertTrue(p2.rounds[1].valid_voting)
        self.assertTrue(any("unrecognized" in w for w in p2.warnings))

        # 3. Trailing proposal without mission: dri raises SKIP_TRAILING_PROPOSAL, pp preserves + warning
        trailing = "\n".join(["123", "ooo", "4567", "oooo", "0>5 o", "7890", "oooo", "89012", "刺客刺殺: 9", *base_footer])
        with self.assertRaises(dri.SkipPost) as cm3:
            dri.parse_post(_make_dri_post(tags=("三藍死",)), trailing)
        self.assertEqual(cm3.exception.reason, dri.SKIP_TRAILING_PROPOSAL)
        p3 = pp.parse_game_text(trailing)
        self.assertIsNone(p3.rounds[-1].mission)
        self.assertTrue(any("trailing" in w for w in p3.warnings))

        # 4. Bad vote token: dri raises SKIP_BAD_VOTE, pp marks VoteBreakdown.valid=False
        bad_vote = "\n".join(["123 7++", "ooo", "4567", "oooo", "0>5 o", "7890", "oooo", "刺客刺殺: 9", *base_footer])
        with self.assertRaises(dri.SkipPost) as cm4:
            dri.parse_post(_make_dri_post(tags=("三藍死",)), bad_vote)
        self.assertEqual(cm4.exception.reason, dri.SKIP_BAD_VOTE)
        p4 = pp.parse_game_text(bad_vote)
        self.assertFalse(p4.rounds[0].proposals[0].votes.valid)
        self.assertFalse(p4.rounds[0].valid_voting)

        # 5. Broken lake chain: dri raises SKIP_BAD_LAKE, pp keeps lakes & validate_lake_chain() == False
        bad_lake = "\n".join(["123", "ooo", "0>5 o", "4567", "oooo", "7890", "oooo", "刺客刺殺: 9", *base_footer])
        with self.assertRaises(dri.SkipPost) as cm5:
            dri.parse_post(_make_dri_post(tags=("三藍死",)), bad_lake)
        self.assertEqual(cm5.exception.reason, dri.SKIP_BAD_LAKE)
        p5 = pp.parse_game_text(bad_lake)
        self.assertFalse(p5.validate_lake_chain())

        # 6. 3-blue game without assassination or result tag/line: dri raises SKIP_NO_RESULT, pp returns ""
        no_result = "\n".join(["123", "ooo", "4567", "oooo", "0>5 o", "7890", "oooo", *base_footer])
        with self.assertRaises(dri.SkipPost) as cm6:
            dri.parse_post(_make_dri_post(tags=()), no_result)
        self.assertEqual(cm6.exception.reason, dri.SKIP_NO_RESULT)
        p6 = pp.parse_game_text(no_result)
        self.assertEqual(p6.infer_outcome(), "")


@unittest.skipUnless(SHEETS_CACHE_PATH.is_file(), "sheets_cache.json not present")
class SheetsCacheRawTextConsistencyTest(unittest.TestCase):
    """Anonymous consistency verification against real raw paipu text in sheets_cache.json.

    Reads ONLY the raw '文字記錄' and mission-result columns; never reads or prints player names.
    """

    @classmethod
    def setUpClass(cls) -> None:
        raw = json.loads(SHEETS_CACHE_PATH.read_text(encoding="utf-8"))
        rows = raw.get("牌譜", [])
        hdr = rows[0] if rows else []
        text_idx = hdr.index("文字記錄")
        m_cols = [hdr.index(f"第{c}局成功失敗") for c in ("一", "二", "三", "四", "五")]
        cls.records: list[tuple[int, str, list[str]]] = []
        for row_no, row in enumerate(rows[1:], 2):
            if text_idx >= len(row):
                continue
            text = str(row[text_idx] or "")
            if not text.strip():
                continue
            sheet_ms = [str(row[c]).strip() for c in m_cols if c < len(row) and str(row[c]).strip()]
            cls.records.append((row_no, text, sheet_ms))

    def test_real_raw_paipu_alignment_with_legacy_parsers(self) -> None:
        self.assertGreater(len(self.records), 2000)

        captain_diffs = 0
        lone_cr_fixes = 0
        sheet_col_mismatches = 0
        for row_no, text, sheet_ms in self.records:
            parsed = pp.parse_game_text(text)

            # 1. voting_proposals: 100% exact match with the frozen pre-#450 voting_stats across all real raw texts
            self.assertEqual(
                list(parsed.voting_proposals),
                _legacy_parse_voting_proposals(text),
                f"sheets_cache row {row_no}: voting_proposals mismatch",
            )

            # 2. lake_claims: 100% exact match with generate_cache.parse_lake_claims
            gc_claims = gc.parse_lake_claims(text)
            self.assertEqual(
                list(parsed.lake_claims),
                gc_claims,
                f"sheets_cache row {row_no}: lake_claims mismatch",
            )
            self.assertEqual(
                pp.parse_lake_claims(text),
                gc_claims,
                f"sheets_cache row {row_no}: parse_lake_claims mismatch",
            )

            # 3. captains: matches generate_cache except known deliberate fixes (lone \r / name-prefix typo)
            gc_caps = tuple(gc._parse_captain_per_mission(text)[:5])
            if parsed.captains != gc_caps:
                captain_diffs += 1
                if "\r" in text.replace("\r\n", ""):
                    lone_cr_fixes += 1

            # 4. Mission fail counts & protected Round 4 winner match sheet columns
            #    (1 known sheet row omitted R4 oooxx from its manual sheet column while 文字記錄 has all 5)
            if len(parsed.missions) != len(sheet_ms):
                sheet_col_mismatches += 1
            else:
                for round_idx, (pm, raw_m) in enumerate(zip(parsed.missions, sheet_ms)):
                    gc_fails = gc.count_mission_fails(raw_m)
                    self.assertEqual(pm.fails, gc_fails, f"sheets_cache row {row_no} R{round_idx + 1}: fail count mismatch")
                    expected_red = gc_fails >= (2 if round_idx == 3 else 1)
                    self.assertEqual(pm.is_red, expected_red, f"sheets_cache row {row_no} R{round_idx + 1}: winner mismatch")

        # Only 4 known deliberate-fix rows diverge from legacy _parse_captain_per_mission
        # (2 lone-\r line breaks, 1 orphan duplicate mission line, 1 name-prefix typo line)
        self.assertLessEqual(captain_diffs, 4)
        self.assertGreaterEqual(lone_cr_fixes, 2)
        self.assertLessEqual(sheet_col_mismatches, 3)


@unittest.skipUnless(GAME_DB_PATH.is_file(), "game_db.json not present")
class GameDbConsistencyTest(unittest.TestCase):
    """Anonymous consistency verification against packages/server/game_db.json.

    Never reads, inspects, or prints any player names.
    """

    @classmethod
    def setUpClass(cls) -> None:
        raw = json.loads(GAME_DB_PATH.read_text(encoding="utf-8"))
        cls.raw_games = [e for e in raw.get("games", []) if isinstance(e.get("game"), dict)]
        cls.entries = [e["game"] for e in cls.raw_games]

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

            # 4. Voting proposals vs the frozen pre-#450 voting_stats.parse_voting_proposals
            legacy_proposals = _legacy_parse_voting_proposals(text)
            self.assertEqual(list(parsed.voting_proposals), legacy_proposals, f"game index {idx}: voting mismatch")

            # 5. Assassination target alignment
            expected_ass = (game_obj.get("assassination") or "").strip()
            actual_ass = parsed.assassination.target if parsed.assassination else ""
            self.assertEqual(actual_ass, expected_ass, f"game index {idx}: assassination mismatch")

        self.assertEqual(total_missions, total_red_missions + total_blue_missions)
        self.assertGreater(total_missions, 0)
        self.assertGreater(total_lakes, 0)

    def test_infer_outcome_empty_cases_are_exclusively_three_blue_without_assassination(self) -> None:
        # Every real game in game_db.json where infer_outcome() returns "" is a 3-blue game
        # whose assassination target was not recorded (status="warn"; 26 三藍活 + 2 三藍死 = 28 on 2026-12-08).
        for entry in self.raw_games:
            if entry.get("kind") != "real":
                continue
            game_obj = entry["game"]
            parsed = pp.parse_game_text(pp.render_game_db_entry_to_text(game_obj))
            inferred = parsed.infer_outcome()
            if not inferred:
                self.assertEqual(parsed.blue_wins, 3)
                self.assertEqual((game_obj.get("assassination") or "").strip(), "")
                self.assertEqual(entry.get("status"), "warn")
                # With declared 遊戲結果 line included, infer_outcome() resolves to game_obj["outcome"]
                parsed_with_res = pp.parse_game_text(
                    pp.render_game_db_entry_to_text(game_obj, include_outcome=True)
                )
                self.assertEqual(parsed_with_res.infer_outcome(), game_obj.get("outcome"))
            else:
                self.assertEqual(inferred, game_obj.get("outcome"))

        # game_db.json is rebuilt nightly, so the count (28 as of 2026-12-08) is not pinned; the per-game checks
        # above carry the rule.


if __name__ == "__main__":
    unittest.main()
