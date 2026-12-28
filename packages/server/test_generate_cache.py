"""Offline tests for generate_cache.py: credentials, sanity guards, carry-over, write path,
--compare, the per-player stats it aggregates from 牌譜, the two-stage outcome fields, the
theory win rates (TheoryTest: hand-computed), the leaderboard, the featureStudies it
computes / annotates, and the game-level dataset games_cache.json written with the cache
(複合篩選, Edward 2026-10-14: NoteTagTest, GamesDatasetTest, SnapshotDatasetTest,
DatasetEndToEndTest -- round trip, no free text, written together or withheld), the 團隊 Elo (RatingTest:
compute_rating, invented names, hand-computed + a frozen golden replay). Every cache is
built for a fixed reference day (never "today").

No network and no Google libraries needed (stdlib unittest; pytest also collects it).
Fixtures are fake, except read-only checks against checked-in data: the committed
analysis_cache.json (CommittedCachePropertyTest, FeatureStudiesTest) and the 牌譜 snapshot in
sheets_cache.json (SnapshotShapeTest; RebuildReplayTest, skipped once a refresh replaced the
2026-04-26 cache). The wording of the annotated studies is checked on frozen fixtures
(AnnotationTextTest), never on the committed numbers, which the owner rebuilds now and then.

    python packages/server/test_generate_cache.py
"""

from __future__ import annotations

import copy
import datetime as dt
import io
import itertools
import json
import math
import os
import stat
import subprocess
import sys
import tempfile
import unittest
from collections import Counter
from contextlib import redirect_stderr, redirect_stdout
from fractions import Fraction
from pathlib import Path
from typing import Callable
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import generate_cache as gc  # noqa: E402

FAKE_KEY = {
    "type": "service_account",
    "client_email": "stats-bot@fake-project.iam.gserviceaccount.com",
    "private_key": "-----BEGIN PRIVATE KEY-----\nSECRET-MARKER\n-----END PRIVATE KEY-----\n",
}
CI_ENV = ("GITHUB_ACTIONS", "GITHUB_OUTPUT", "GITHUB_STEP_SUMMARY", gc.ENV_CREDENTIALS_FILE,
          gc.ENV_CREDENTIALS_JSON, gc.ENV_SHEET_ID, gc.ENV_AS_OF)
AS_OF = dt.date(2026, 10, 12)

# The LEADERBOARD_CONFIG every hand-computed example below was worked out with. The whole module
# runs with it (setUpModule), so the owner can change a knob in generate_cache.py -- e.g. turn the
# sparse-cell top-up off with theoryMinCellGames = 0, or rank on the last 80 games -- without
# failing the daily refresh workflow, which runs these tests before it regenerates the cache.
# LeaderboardConfigTest checks the owner's real values (REAL_LEADERBOARD_CONFIG) on their own.
# theoryMinCellGames 5 since 2026-10-14 (Edward：「建議補到 5 場」; the examples were reworked for it,
# TheoryTest keeps the 3-game example with an explicit min_cell).
TEST_LEADERBOARD_CONFIG: dict = {
    "theoryMinCellGames": 5, "activeDays": 90, "topN": 10, "mainGames": 100, "roleWindowGames": 10,
    "loyalWindowGames": 40, "overallMinGames": 250, "theoryMinGames": 0, "requireRoleWindows": 1,
    "assassinAttempts": 20, "assassinMinAttempts": 10,
    "newcomerDays": 90, "newcomerMinGames": 10,
    # roleTitles with a fixed 20-game window in every role (full = fallback): the examples below were
    # worked out with it; RoleTitleWindowTest covers the majority rule (2026-10-28).
    "roleTitleGames": 20, "roleTitleFallbackGames": 20, "loyalTitleGames": 20, "loyalTitleFallbackGames": 20,
}
REAL_LEADERBOARD_CONFIG: dict = copy.deepcopy(gc.LEADERBOARD_CONFIG)
_PINNED_CONFIG = mock.patch.dict(gc.LEADERBOARD_CONFIG, TEST_LEADERBOARD_CONFIG, clear=True)


def setUpModule() -> None:  # noqa: N802 (unittest / pytest hook name)
    _PINNED_CONFIG.start()


def tearDownModule() -> None:  # noqa: N802
    _PINNED_CONFIG.stop()


def config_patch(**values: object) -> mock._patch:
    """LEADERBOARD_CONFIG with `values` changed (on top of TEST_LEADERBOARD_CONFIG)."""
    return mock.patch.dict(gc.LEADERBOARD_CONFIG, values)


def quiet_env(**extra: str) -> mock._patch:
    """os.environ without CI / credential variables (plus `extra`)."""
    env = {k: v for k, v in os.environ.items() if k not in CI_ENV}
    env.update(extra)
    return mock.patch.dict(os.environ, env, clear=True)


def fake_cache(games: int = 100, players: int = 3, chem_players: int = 2, player_fields: dict | None = None) -> dict:
    rows = [{"name": f"P{i}", "totalGames": 10 + i, **(player_fields or {})} for i in range(players)]
    names = [f"C{i}" for i in range(chem_players)]
    matrix = {"players": names, "rowLabels": names, "values": [[None] * chem_players for _ in names]}
    return {
        "overview": {"totalGames": games, "totalPlayers": players},
        "players": {"players": rows, "total": players},
        "playerDetails": {r["name"]: {"player": r, "radar": {}} for r in rows},
        "chemistry": {k: dict(matrix) for k in gc.CHEMISTRY_MATRICES},
        "missions": {}, "lake": {}, "rounds": {}, "seatOrder": {}, "captainAnalysis": {}, "leaderboard": {}, "rating": {},
        "theoryTrend": {},
        "strength": {"perPlayer": {}},
    }


def with_theory(cache: dict) -> dict:
    """`cache` with a minimal valid players[].theory per row (career.games = totalGames)."""
    for row in cache["players"]["players"]:
        row["theory"] = {"career": {"games": int(row["totalGames"])}}
    return cache


# ---------------------------------------------------------------------------
# Credential source resolution
# ---------------------------------------------------------------------------

class CredentialResolutionTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.key_file = Path(self.tmp.name) / "key.json"
        self.key_file.write_text(json.dumps(FAKE_KEY), encoding="utf-8")

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_file_env_wins_over_json_env(self) -> None:
        src = gc.resolve_credentials_source({
            gc.ENV_CREDENTIALS_FILE: str(self.key_file),
            gc.ENV_CREDENTIALS_JSON: json.dumps({"client_email": "other@x"}),
        })
        self.assertEqual((src.kind, src.path), ("file", self.key_file))
        self.assertEqual(src.client_email(), FAKE_KEY["client_email"])

    def test_missing_file_env_fails_instead_of_falling_back(self) -> None:
        with self.assertRaises(gc.FatalError) as ctx:
            gc.resolve_credentials_source({
                gc.ENV_CREDENTIALS_FILE: str(Path(self.tmp.name) / "nope.json"),
                gc.ENV_CREDENTIALS_JSON: json.dumps(FAKE_KEY),
            })
        self.assertEqual(ctx.exception.exit_code, gc.EXIT_CONFIG)

    def test_json_env_used_when_file_env_blank(self) -> None:
        src = gc.resolve_credentials_source({gc.ENV_CREDENTIALS_FILE: "  ", gc.ENV_CREDENTIALS_JSON: json.dumps(FAKE_KEY)})
        self.assertEqual(src.kind, "json")
        self.assertEqual(src.info, FAKE_KEY)
        self.assertEqual(src.client_email(), FAKE_KEY["client_email"])
        self.assertNotIn("SECRET-MARKER", repr(src))  # the key never shows up in logs

    def test_invalid_json_env_reports_position_not_content(self) -> None:
        with self.assertRaises(gc.FatalError) as ctx:
            gc.resolve_credentials_source({gc.ENV_CREDENTIALS_JSON: '{"private_key": "SECRET-MARKER",'})
        self.assertEqual(ctx.exception.exit_code, gc.EXIT_CONFIG)
        self.assertNotIn("SECRET-MARKER", str(ctx.exception))
        self.assertIn("line 1", str(ctx.exception))

    def test_non_object_json_env_rejected(self) -> None:
        with self.assertRaises(gc.FatalError):
            gc.resolve_credentials_source({gc.ENV_CREDENTIALS_JSON: "[1, 2]"})

    def test_default_path_when_nothing_set(self) -> None:
        src = gc.resolve_credentials_source({})
        self.assertEqual((src.kind, src.origin, src.path), ("file", "default path", gc.DEFAULT_CREDENTIALS_PATH))
        self.assertIsNone(src.client_email())  # file absent here: no crash

    def test_bad_private_key_reported_without_key_material(self) -> None:
        class PyAsn1Error(Exception):  # what pyasn1 raises for a mangled private_key
            pass

        creds = mock.Mock()
        creds.from_service_account_info.side_effect = PyAsn1Error("substrate SECRET-MARKER")
        source = gc.CredentialSource(kind="json", origin="test", info=FAKE_KEY)
        with mock.patch.object(gc, "Credentials", creds), mock.patch.object(gc, "gspread", mock.Mock()):
            with self.assertRaises(gc.FatalError) as ctx:
                gc.load_credentials(source)
        self.assertEqual(ctx.exception.exit_code, gc.EXIT_CONFIG)
        self.assertIn("PyAsn1Error", str(ctx.exception))
        self.assertNotIn("SECRET-MARKER", str(ctx.exception))

    def test_sheet_id_default_and_override(self) -> None:
        self.assertEqual(gc.resolve_sheet_id({}), gc.SHEET_ID)
        self.assertEqual(gc.resolve_sheet_id({gc.ENV_SHEET_ID: " "}), gc.SHEET_ID)
        self.assertEqual(gc.resolve_sheet_id({gc.ENV_SHEET_ID: " abc123 "}), "abc123")


# ---------------------------------------------------------------------------
# Google error classification / messages (fake exception classes)
# ---------------------------------------------------------------------------

class RefreshError(Exception):
    pass


class TransportError(Exception):
    pass


class SpreadsheetNotFound(Exception):
    pass


class WorksheetNotFound(Exception):
    pass


class APIError(Exception):
    def __init__(self, code: int, message: str):
        super().__init__(message)
        self.error = {"code": code, "message": message}
        self.response = mock.Mock(status_code=code)


class GoogleErrorTest(unittest.TestCase):
    def test_classification(self) -> None:
        def wrapped_403() -> PermissionError:  # how gspread 6 reports HTTP 403 on open_by_key
            try:
                raise APIError(403, "The caller does not have permission")
            except APIError as api:
                try:
                    raise PermissionError from api
                except PermissionError as exc:
                    return exc

        cases = [
            (RefreshError("invalid_grant"), "auth"),
            (TransportError("dns"), None),
            (SpreadsheetNotFound(), "not_found"),
            (WorksheetNotFound("牌譜"), "missing_worksheet"),
            (wrapped_403(), "permission"),
            (APIError(403, "nope"), "permission"),
            (APIError(401, "nope"), "auth"),
            (APIError(404, "nope"), "not_found"),
            (APIError(500, "boom"), None),
            (ValueError("x"), None),
        ]
        for exc, expected in cases:
            with self.subTest(exc=type(exc).__name__):
                self.assertEqual(gc.classify_google_error(exc), expected)

    def test_permission_message_names_service_account(self) -> None:
        try:
            raise PermissionError from APIError(403, "The caller does not have permission")
        except PermissionError as exc:
            msg = gc.google_access_error_message("permission", exc, "SHEET", "bot@p.iam.gserviceaccount.com")
        self.assertIn("Share the Google Sheet with bot@p.iam.gserviceaccount.com", msg)
        self.assertIn("SHEET", msg)
        self.assertIn("The caller does not have permission", msg)

    def test_disabled_api_gets_its_own_hint(self) -> None:
        exc = APIError(403, "Google Sheets API has not been used in project 123 before or it is disabled.")
        msg = gc.google_access_error_message("permission", exc, "SHEET", "bot@p")
        self.assertIn("Enable the Google Sheets API", msg)

    def test_fetch_wraps_google_errors_with_email(self) -> None:
        source = gc.CredentialSource(kind="json", origin="test", info=FAKE_KEY)

        def deny(*_args):
            raise PermissionError from APIError(403, "The caller does not have permission")

        with mock.patch.object(gc, "open_spreadsheet", deny), redirect_stdout(io.StringIO()):
            with self.assertRaises(gc.FatalError) as ctx:
                gc.fetch_sheet_data(source, "SHEET")
        self.assertEqual(ctx.exception.exit_code, gc.EXIT_GOOGLE_ACCESS)
        self.assertIn(FAKE_KEY["client_email"], str(ctx.exception))
        self.assertNotIn("SECRET-MARKER", str(ctx.exception))

    def test_emit_error_github_annotation_is_single_line(self) -> None:
        out = io.StringIO()
        with quiet_env(GITHUB_ACTIONS="true"), redirect_stdout(out):
            gc.emit_error("line one\nline two 100%", "A: title, here")
        self.assertEqual(out.getvalue(), "::error title=A%3A title%2C here::line one%0Aline two 100%25\n")


# ---------------------------------------------------------------------------
# Sanity guard
# ---------------------------------------------------------------------------

class SanityGuardTest(unittest.TestCase):
    def test_allowed_drop(self) -> None:
        self.assertEqual(gc.allowed_drop(0), 5)
        self.assertEqual(gc.allowed_drop(100), 5)
        self.assertEqual(gc.allowed_drop(2146), 22)

    def test_same_and_growth_pass(self) -> None:
        prev = fake_cache(games=2146)
        for games in (2146, 2200):
            with self.subTest(games=games):
                self.assertEqual(gc.validate_new_cache(fake_cache(games=games), prev), [])
        self.assertEqual(gc.validate_new_cache(fake_cache(players=5), fake_cache(players=3)), [])  # new players

    def test_any_game_drop_refused_unless_allowed(self) -> None:
        prev = fake_cache(games=2146)
        for games, fewer in ((2145, 1), (2146 - 23, 23)):
            with self.subTest(games=games):
                problems = gc.validate_new_cache(fake_cache(games=games), prev)
                self.assertEqual(len(problems), 1, problems)
                self.assertIn(f"would drop from 2146 to {games} ({fewer} fewer)", problems[0])
                self.assertEqual(gc.validate_new_cache(fake_cache(games=games), prev, allow_shrink=True), [])

    def test_large_player_drop_refused(self) -> None:
        problems = gc.validate_new_cache(fake_cache(players=3), fake_cache(players=30))
        self.assertTrue(any("players" in p and "fewer" in p for p in problems), problems)

    def test_player_losing_games_refused_and_listed(self) -> None:
        prev = fake_cache(players=12)  # P0..P11 with 10..21 games
        new = fake_cache(players=12)
        rows = new["players"]["players"]
        rows[3]["totalGames"] = 11.0   # P3 13 -> 11
        rows[7]["totalGames"] = 16     # P7 17 -> 16 (int is fine too)
        rows[5]["totalGames"] = 99.0   # growth is fine
        problems = gc.validate_new_cache(new, prev)
        self.assertEqual(len(problems), 1, problems)
        self.assertIn("2 existing player(s) would have fewer games", problems[0])
        self.assertIn("P3 13→11, P7 17→16", problems[0])  # biggest drop first
        self.assertEqual(gc.validate_new_cache(new, prev, allow_shrink=True), [])

        renamed = fake_cache(players=12)
        for row in renamed["players"]["players"]:
            row["name"] = "Q" + row["name"]  # every old name disappears (retyped, not just re-cased)
        problem = next(p for p in gc.validate_new_cache(renamed, prev) if "existing player" in p)
        self.assertIn("12 existing player(s)", problem)
        self.assertIn("P11 21→gone", problem)
        self.assertIn(f"(+{12 - gc.MAX_LISTED_REGRESSIONS} more)", problem)
        self.assertEqual(
            [r[0] for r in gc.games_regressions(renamed, prev)][:3], ["P11", "P10", "P9"],
        )
        recased = fake_cache(players=12)
        for row in recased["players"]["players"]:
            row["name"] = row["name"].lower()  # same players, other case: no regression
        self.assertEqual(gc.games_regressions(recased, prev), [])

    def test_rewritten_discord_rows_explain_a_corrected_name(self) -> None:
        """A Discord匯入 row rewritten from an edited post (a corrected player id) takes its game
        from the old spelling; the guard lets that through, and only that much."""
        prev = fake_cache(players=12)  # P0..P11 with 10..21 games
        new = fake_cache(players=12)
        rows = new["players"]["players"]
        rows[3]["totalGames"] = 12.0  # P3 13 -> 12: the corrected spelling
        rows[5]["totalGames"] = 16.0  # P5 15 -> 16: the right one
        self.assertTrue(gc.validate_new_cache(new, prev))
        self.assertEqual(gc.validate_new_cache(new, prev, rewritten_rows=1), [])
        rows[4]["totalGames"] = 12.0  # P4 14 -> 12: two games, one row cannot do that
        self.assertTrue(gc.validate_new_cache(new, prev, rewritten_rows=1))
        self.assertEqual(gc.validate_new_cache(new, prev, rewritten_rows=2), [])
        self.assertFalse(gc.explained_by_rewrites([(f"P{i}", 10.0, 9.0) for i in range(11)], 1))  # > 10 seats
        self.assertTrue(gc.explained_by_rewrites([(f"P{i}", 10.0, 9.0) for i in range(10)], 1))
        self.assertTrue(gc.explained_by_rewrites([], 0))

        gone = fake_cache(players=12)
        gone["players"]["players"][0]["name"] = "Q0"  # P0's every game was the typo: P0 is gone
        self.assertEqual(gc.validate_new_cache(gone, prev, rewritten_rows=10), [])  # no lost player either
        fewer = fake_cache(games=99, players=12)  # and a game fewer: only a row now a duplicate explains that
        problems = gc.validate_new_cache(fewer, prev, rewritten_rows=1)
        self.assertEqual(len(problems), 1, problems)
        self.assertIn("(1 Discord匯入 row(s) rewritten from edited posts since the existing cache do not explain it)",
                      problems[0])
        self.assertEqual(gc.validate_new_cache(fewer, prev, rewritten_rows=1, rewritten_duplicates=1), [])

    def test_public_log_messages_name_nobody(self) -> None:
        prev = fake_cache(players=12)
        new = with_theory(fake_cache(players=12))
        for row in new["players"]["players"][:3]:
            row["totalGames"] -= 2.0
            row["theory"]["career"]["games"] = 1
        new["players"]["players"][11]["name"] = "Q11"
        problems = gc.validate_new_cache(new, prev, show_names=False, rewritten_rows=1)
        text = "\n".join(problems)
        self.assertIn("4 existing player(s) would have fewer games than in the existing cache (1 of them gone; "
                      "biggest drop 21 game(s); names are listed only outside GitHub Actions)", text)
        self.assertIn("3 player(s) have a theory block that does not match their games (theory", text)
        self.assertNotRegex(text, r"\b[PQ]\d+\b")
        self.assertIn("P11 21→gone", "\n".join(gc.validate_new_cache(new, prev)))  # local runs: named
        lines = "\n".join(gc.compare_summary(new, prev, show_names=False))
        self.assertIn("新增 1；消失 1", lines)
        self.assertIn("| # | 局數 | 勝率 |", lines)
        self.assertNotRegex(lines, r"\b[PQ]\d+\b")
        self.assertIn("新增 1：Q11；消失 1：P11", "\n".join(gc.compare_summary(new, prev)))

    def test_empty_or_malformed_always_refused(self) -> None:
        empty_games = fake_cache(games=0)
        no_players = fake_cache()
        no_players["players"] = {"players": [], "total": 0}
        no_players["playerDetails"] = {}
        missing = fake_cache()
        del missing["lake"]
        for name, cache in (("zero games", empty_games), ("no players", no_players), ("missing lake", missing)):
            with self.subTest(name):
                self.assertTrue(gc.validate_new_cache(cache, None, allow_shrink=True))
                self.assertTrue(gc.validate_new_cache(cache, fake_cache(), allow_shrink=True))

    def test_emptied_chemistry_refused(self) -> None:
        problems = gc.validate_new_cache(fake_cache(chem_players=0), fake_cache(chem_players=5))
        self.assertEqual(len(problems), len(gc.CHEMISTRY_MATRICES))

    def test_no_previous_only_structural_checks(self) -> None:
        self.assertEqual(gc.validate_new_cache(fake_cache(games=1), None), [])

    def test_new_player_fields_are_not_a_loss(self) -> None:
        prev = fake_cache(player_fields={f: 0 for f in PLAYER_FIELDS if f != "name"})
        two_stage = fake_cache(player_fields={f: 0 for f in TWO_STAGE_PLAYER_FIELDS if f != "name"})
        schema3 = with_theory(fake_cache(player_fields={f: 0 for f in SCHEMA3_PLAYER_FIELDS if f not in ("name", "theory")}))
        new = with_theory(fake_cache(player_fields={f: 0 for f in ALL_PLAYER_FIELDS if f not in ("name", "theory")}))
        self.assertEqual(gc.validate_new_cache(new, prev), [])
        self.assertEqual(gc.validate_new_cache(new, two_stage), [])  # the 2026-10-12 shape -> schemaVersion 4
        self.assertEqual(gc.validate_new_cache(new, schema3), [])  # the 2026-10-13 shape -> schemaVersion 4
        self.assertEqual(gc.dropped_player_fields(prev, new),
                         sorted(NEW_PLAYER_FIELDS + ROLE_OUTCOME_FIELDS + THEORY_FIELDS + ["voting"]))  # the reverse would be a loss
        self.assertEqual(gc.dropped_player_fields(schema3, new), ROLE_OUTCOME_FIELDS + ["voting"])

    def test_theory_must_match_the_row(self) -> None:
        new = with_theory(fake_cache(players=4))
        new["players"]["players"][1]["theory"]["career"]["games"] = 99  # P1 has 11 games
        new["players"]["players"][2]["theory"] = "junk"
        problems = gc.validate_new_cache(new, None)
        self.assertEqual(len(problems), 1, problems)
        self.assertIn("2 player(s) have a theory block that does not match their games: P1、P2", problems[0])
        self.assertEqual(gc.validate_new_cache(with_theory(fake_cache(players=4)), None), [])
        broken = fake_cache()
        broken["leaderboard"] = {"boards": "junk"}
        self.assertEqual(gc.validate_new_cache(broken, None), ["leaderboard.boards is not a list"])

    def test_player_field_loss_refused_even_with_allow_shrink(self) -> None:
        prev = fake_cache(player_fields={"roleSeatStats": {}, "rawRedThreeRed": 1})
        new = fake_cache()
        self.assertEqual(gc.dropped_player_fields(new, prev), ["rawRedThreeRed", "roleSeatStats"])
        self.assertTrue(gc.validate_new_cache(new, prev, allow_shrink=True))
        self.assertEqual(gc.validate_new_cache(new, prev, allow_field_loss=True), [])


# ---------------------------------------------------------------------------
# Carry-over of sections this script cannot rebuild
# ---------------------------------------------------------------------------

def placeholder(total_games: float) -> dict:
    return {"hasData": False, "sampleSize": int(total_games)}


class CarryOverTest(unittest.TestCase):
    def make_previous(self) -> dict:
        prev = fake_cache(games=50, players=2)
        prev["overview"]["marker"] = "old"
        prev["archetype"] = {"perPlayer": {"P0": {"hasData": True, "axes": {"honesty": 70}}}, "cohort": {"n": 1}}
        prev["playstyle"] = {"perPlayer": {"P0": {"hasData": True}, "Gone": {"hasData": True}}, "labels": {"x": "y"}}
        prev["featureStudies"] = {"generatedAt": "2026-04-27T15:04:56+08:00", "features": [{"loopId": "L1"}]}
        prev["someFutureSection"] = {"k": 1}
        return prev

    def test_carries_missing_sections_and_backfills_new_players(self) -> None:
        prev = self.make_previous()
        snapshot = json.dumps(prev, sort_keys=True)
        new = fake_cache(games=60, players=3)  # P0, P1, P2
        carried = gc.carry_over_sections(new, prev, {"archetype": placeholder, "playstyle": placeholder})

        self.assertEqual(carried, {"archetype": 2, "playstyle": 2, "featureStudies": 0, "someFutureSection": 0})
        self.assertEqual(new["featureStudies"], prev["featureStudies"])  # verbatim, incl. generatedAt
        self.assertEqual(new["someFutureSection"], {"k": 1})
        self.assertEqual(new["archetype"]["perPlayer"]["P0"], {"hasData": True, "axes": {"honesty": 70}})
        self.assertEqual(new["archetype"]["perPlayer"]["P2"], {"hasData": False, "sampleSize": 12})
        self.assertEqual(new["archetype"]["cohort"], {"n": 1})
        self.assertIn("Gone", new["playstyle"]["perPlayer"])  # existing rows are never dropped
        self.assertNotIn("marker", new["overview"])  # Sheet sections are not overwritten by old data
        self.assertEqual(json.dumps(prev, sort_keys=True), snapshot)  # previous untouched

    def test_nothing_to_carry_without_previous(self) -> None:
        new = fake_cache()
        self.assertEqual(gc.carry_over_sections(new, None, {}), {})
        self.assertEqual(set(new), set(fake_cache()))

    def test_assemble_recomputes_strength_and_keeps_section_order(self) -> None:
        prev = self.make_previous()
        fresh = {k: v for k, v in fake_cache(games=60).items() if k != "strength"}
        cache, carried = gc.assemble_cache(
            fresh, prev, strength_builder=lambda players: {"perPlayer": {p["name"]: {} for p in players}},
            placeholder_builders={},
        )
        self.assertEqual(list(cache), list(prev))  # same order as the existing file
        self.assertEqual(set(cache["strength"]["perPlayer"]), {"P0", "P1", "P2"})
        self.assertIn("featureStudies", carried)

    def test_real_builders_from_scripts(self) -> None:
        strength = gc.default_strength_builder()([
            {"name": n, "roleWinRates": {"梅林": wr}, "rawRoleGames": {"梅林": 5}}
            for n, wr in (("甲", 80.0), ("乙", 40.0), ("丙", 60.0))
        ])
        self.assertEqual(strength["cohort"]["perRole"]["梅林"], {"mean": 60.0, "std": 16.3, "n": 3})
        self.assertEqual(strength["perPlayer"]["甲"]["roles"][5]["color"], "high")
        builders = gc.default_placeholder_builders()
        self.assertEqual(builders["archetype"](7.0)["sampleSize"], 7)
        self.assertFalse(builders["playstyle"](7.0)["hasData"])

    def test_owner_scripts_key_names_like_the_cache(self) -> None:
        arche = gc._load_local_script("build_archetype_strength")
        panel = gc._load_local_script("build_panel_c_playstyle")
        for spelling in ("Nova", "NOVA", " ｎｏｖａ ", "No\u200bva"):
            self.assertEqual(arche.player_name_key(spelling), gc.player_name_key(spelling))
            self.assertEqual(panel.player_name_key(spelling), gc.player_name_key(spelling))

        cache = {"players": {"aliases": {"Tovo Wren": "Ilse Marr", "Bad": 3}}}
        for script in (arche, panel):
            self.assertEqual(script.alias_keys(cache), {"tovo wren": "ilse marr"})
            self.assertEqual(script.alias_keys({}), {})

    def test_panel_c_counts_from_games(self) -> None:
        """Panel C from games_cache.json fields (made-up names): spellings fold, an old name counts for
        its official name, bot games are left out; assassin seats and captain stickiness."""
        panel = gc._load_local_script("build_panel_c_playstyle")
        g1 = study_game("三藍死", LED_PROPOSALS, kill="6")  # seat 1 = 刺客 hits seat 6
        g1.seat_players = {"1": "Nova", "2": "Ilse Marr", "4": "Tovo Wren"}
        same_team = list(LED_PROPOSALS)
        same_team[1] = (1, 2, same_team[0][2][::-1], "")  # seat 2 re-proposes R1's first team
        g2 = study_game("三藍活", same_team, kill="0")  # misses seat 0 (= 10)
        g2.seat_players = {"1": "NOVA", "2": "Kite"}
        bot = study_game("三藍死", LED_PROPOSALS, kill="6")
        bot.seat_players, bot.category = {"1": "Nova", "2": "Kite"}, gc.BOT_CATEGORY
        gap = study_game("三藍活", [p for p in LED_PROPOSALS if p[0] != 2])  # R2 votes unparsed: no leaders
        gap.seat_players = {"4": "Kite"}
        cache = {"players": {"aliases": {"Tovo Wren": "Ilse Marr"}}, "playerDetails": {
            "Nova": {"player": {"totalGames": 2}}, "Ilse Marr": {"player": {"totalGames": 2}},
            "Kite": {"player": {"totalGames": 2}}, "Nobody": {"player": {"totalGames": 4}}}}
        counts = panel.player_counts([g1, g2, bot, gap], panel.alias_keys(cache))
        self.assertEqual(set(counts), {"nova", "kite", "ilse marr"})
        self.assertEqual(counts["nova"], {
            "totalGames": 2, "assassinAttempts": 2, "assassinTargetSeatHist": Counter({6: 1, 10: 1}),
            "leaderProposals": 0, "leaderProposalsSame": 0})  # led only each round's first proposal
        # seat 2 and seat 4 (the alias) lead the 2nd proposal of R1 / R2 in g1: other teams
        self.assertEqual((counts["ilse marr"]["totalGames"], counts["ilse marr"]["leaderProposals"],
                          counts["ilse marr"]["leaderProposalsSame"]), (2, 2, 0))
        self.assertEqual((counts["kite"]["totalGames"], counts["kite"]["leaderProposals"],
                          counts["kite"]["leaderProposalsSame"]), (2, 1, 1))
        with mock.patch.object(panel, "CAPTAIN_MIN_PROPOSALS", 1), mock.patch.object(panel, "ASSASSIN_MIN_ATTEMPTS", 1):
            section = panel.build_playstyle(cache, [g1, g2, bot, gap])
        nova, ilse, kite = (section["perPlayer"][n] for n in ("Nova", "Ilse Marr", "Kite"))
        self.assertEqual((nova["assassinTopSeats"], nova["assassinAttempts"], nova["captainStickiness"], nova["sampleSize"],
                          nova["hasData"]), ([6, 10], 2, None, 2, True))
        self.assertEqual((ilse["captainStickiness"], ilse["captainStickinessPercentile"], ilse["assassinTopSeats"], ilse["hasData"]),
                         (0.0, 25.0, None, True))
        self.assertEqual((kite["captainStickiness"], kite["captainStickinessPercentile"]), (100.0, 75.0))
        self.assertEqual(nova["r3RejectRate"], {"red": None, "blue": None})  # retired
        self.assertEqual(section["perPlayer"]["Nobody"], panel.playstyle_placeholder(4))
        self.assertEqual(section["cohort"]["captainStickiness"], {"n": 2, "mean": 50.0, "std": 50.0})
        self.assertEqual(section["cohort"]["assassinAttempts"], {"n": 1})
        self.assertIsNone(panel.build_playstyle(cache, [g1, g2])["perPlayer"]["Kite"]["captainStickiness"])  # < 5 led


# ---------------------------------------------------------------------------
# Writing
# ---------------------------------------------------------------------------

class WriteTest(unittest.TestCase):
    def test_atomic_write_keeps_mode_and_leaves_no_temp(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "analysis_cache.json"
            path.write_text("{}", encoding="utf-8")
            os.chmod(path, 0o644)
            gc.write_cache_atomically({"a": "中文"}, path)
            self.assertEqual(path.read_text(encoding="utf-8"), '{\n  "a": "中文"\n}')
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o644)
            self.assertEqual(os.listdir(tmp), ["analysis_cache.json"])

    def test_failed_write_keeps_old_file(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "analysis_cache.json"
            path.write_text('{"old": true}', encoding="utf-8")
            with self.assertRaises(TypeError):
                gc.write_cache_atomically({"bad": object()}, path)
            self.assertEqual(path.read_text(encoding="utf-8"), '{"old": true}')
            self.assertEqual(os.listdir(tmp), ["analysis_cache.json"])

    def test_unreadable_previous_refused_unless_allowed(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "analysis_cache.json"
            path.write_text("<<<<<<< conflict", encoding="utf-8")
            with self.assertRaises(gc.FatalError) as ctx:
                gc.load_previous_cache(path)
            self.assertEqual(ctx.exception.exit_code, gc.EXIT_DATA)
            with redirect_stdout(io.StringIO()):
                self.assertIsNone(gc.load_previous_cache(path, allow_shrink=True))
                self.assertIsNone(gc.load_previous_cache(Path(tmp) / "missing.json"))


# ---------------------------------------------------------------------------
# 牌譜 fixture helpers
# ---------------------------------------------------------------------------

ROUND_RESULT_COLS = ["第一局成功失敗", "第二局成功失敗", "第三局成功失敗", "第四局成功失敗", "第五局成功失敗"]
LOG_HEADERS = (
    ["流水號", "文字記錄", "配置", "刺殺", "分類", "日期時間"] + [gc.PLAYER_COLUMNS[s] for s in gc.SEATS]
    + ["結果", "1-1"] + ROUND_RESULT_COLS + ["第一局", "第二局", "第三局", "第四局", "第五局", "局勢", "首湖", "二湖", "三湖"]
)
DEFAULT_TEXT = "157\nooo\n2>8\n2468\noxo"


def log_row(gid: str, config: str, outcome: str, names: list[str], date: str = "", category: str = "",
            text: str = DEFAULT_TEXT, kill: str = "") -> list[str]:
    """One 牌譜 row; `names` are the 玩1..玩9, 玩0 cells (seat order of gc.SEATS)."""
    cells = {
        "流水號": gid, "文字記錄": text, "配置": config, "結果": outcome, "1-1": "157",
        "刺殺": kill, "分類": category, "日期時間": date,
        "第一局成功失敗": "ooo", "第二局成功失敗": "oxo", "第三局成功失敗": "ooo",
        "第一局": "藍", "第二局": "紅", "第三局": "藍", "局勢": "藍紅藍", "首湖": "7>1",
    }
    cells.update({gc.PLAYER_COLUMNS[s]: n for s, n in zip(gc.SEATS, names)})
    return [cells.get(h, "") for h in LOG_HEADERS]


# ---------------------------------------------------------------------------
# Per-player aggregation from 牌譜 (synthetic fixture, every field checked)
# ---------------------------------------------------------------------------

SEAT_NAMES = ["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛", "壬", "癸"]  # seats 1..9, then seat 0 (= 10)
ROLE_ORDER = ["刺客", "莫甘娜", "莫德雷德", "奧伯倫", "派西維爾", "梅林", "忠臣"]
SEAT_ORDER = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"]
# The fields of the 2026-04-26 rebuild (commit 61b7398), in its order. Their values never change.
PLAYER_FIELDS = [
    "name", "totalGames", "winRate", "roleTheory", "positionTheory", "redWin", "blueWin",
    "red3Red", "redMerlinDead", "redMerlinAlive", "blue3Red", "blueMerlinDead", "blueMerlinAlive",
    "roleWinRates", "roleDistribution", "redRoleRate", "blueRoleRate",
    "seatWinRates", "seatRedWinRates", "seatBlueWinRates", "rawRoleGames",
    "rawRedWins", "rawBlueWins", "rawTotalWins", "rawRedGames", "rawBlueGames",
    "rawRedThreeRed", "rawRedMerlinDead", "rawRedMerlinAlive",
    "rawBlueThreeRed", "rawBlueMerlinDead", "rawBlueMerlinAlive", "roleSeatStats", "seatOutcomes",
]
# Two-stage fields (docs/stats/two_stage_outcome.md), written after roleSeatStats, before seatOutcomes.
NEW_PLAYER_FIELDS = [
    "finalWinRate", "finalRedWinRate", "finalBlueWinRate", "missionWinRate", "merlinSurvivalRate",
    "rawBlueThreeBlue", "roleFinalWinRates", "expectedFinalWinRate", "excessWinRate", "firstPlayed", "lastPlayed",
]
# Theory win rates (Edward 2026-10-13, schemaVersion 3), written after lastPlayed.
THEORY_FIELDS = ["theory"]
# Per-role 三紅 / 三藍死 / 三藍活 counts (schemaVersion 4, 2026-10-14), between lastPlayed and theory.
ROLE_OUTCOME_FIELDS = ["roleOutcomes"]
TWO_STAGE_PLAYER_FIELDS = PLAYER_FIELDS[:-1] + NEW_PLAYER_FIELDS + ["seatOutcomes"]
SCHEMA3_PLAYER_FIELDS = PLAYER_FIELDS[:-1] + NEW_PLAYER_FIELDS + THEORY_FIELDS + ["seatOutcomes"]
PRE_VOTING_PLAYER_FIELDS = PLAYER_FIELDS[:-1] + NEW_PLAYER_FIELDS + ROLE_OUTCOME_FIELDS + THEORY_FIELDS + ["seatOutcomes"]
ALL_PLAYER_FIELDS = PRE_VOTING_PLAYER_FIELDS[:-1] + ["voting", "seatOutcomes"]
THEORY_WINDOW_FIELDS = ["window", "games", "roleTheory", "positionTheory", "finalWinRate", "from", "to", "sparseRoles", "sparseSeats"]
# players[].theory.career also carries 整體理論 (role × seat, 2026-10-28).
CAREER_FIELDS = THEORY_WINDOW_FIELDS + ["overallTheory", "sparseCells", "populationShare"]
OUTCOME_FIELDS = ["missionWinRate", "missionRedWinRate", "missionBlueWinRate", "assassinWinRate", "threeBlueGames"]
ROLE_WINDOWS_FIELDS = ["roleTheory", "fullWindows", "games", "sparseRoles", "from", "to", "roles"]
EMPTY_OUTCOME = {"threeRed": 0, "threeBlueDead": 0, "threeBlueAlive": 0,
                 "threeRedPct": 0, "threeBlueDeadPct": 0, "threeBlueAlivePct": 0}


def old_fields(row: dict) -> dict:
    """The row without the two-stage, role-outcome and theory fields (what the 2026-04-26 rebuild wrote)."""
    return {k: v for k, v in row.items()
            if k not in NEW_PLAYER_FIELDS and k not in THEORY_FIELDS and k not in ROLE_OUTCOME_FIELDS and k != "voting"}


def per_role(**values: float) -> dict[str, float]:
    return {r: float(values.get(r, 0.0)) for r in ROLE_ORDER}


def per_seat(**values: float) -> dict[str, float]:
    return {s: float(values.get(f"s{s}", 0.0)) for s in SEAT_ORDER}


def aggregation_log() -> list[list[str]]:
    """配置 digits are the seats of 刺客 莫甘娜 莫德雷德 奧伯倫 派西維爾 梅林; other seats are 忠臣."""
    return [
        LOG_HEADERS,
        log_row("G1", "123456", "三紅", SEAT_NAMES, date="2026/01/05"),
        log_row("G2", "234560", "三藍活", SEAT_NAMES, date="2026/1/6 20:30"),
        log_row("G3", "098765", "三藍死", SEAT_NAMES[1:] + SEAT_NAMES[:1], date="1900/01/01"),  # 甲 moves to seat 0 (= 10); no date
        log_row("G4", "123456", "", ["幽靈"] + SEAT_NAMES[1:], date="2026/03/01"),  # 結果 not entered yet: not in player stats
        log_row("G5", "567890", "三藍活", [" 甲\u3000", "\u200b乙", "", "", "", "", "", "", "新人", ""], date="2026-02-01"),
        log_row("", "123456", "三紅", SEAT_NAMES),  # no 流水號: not a game
        log_row("G7", "12345", "三紅", SEAT_NAMES),  # 配置 not 6 characters: not a game
    ]


# Global final win rate per role over the named seats of G1 G2 G3 G5 (G4 has no 結果):
#   刺客 甲(三紅 W) 乙(三藍活 L) 甲(三藍死 W) -> 2/3; 莫甘娜 乙 W, 丙 L, 癸 W -> 2/3; 莫德雷德 and
#   奧伯倫 likewise 2/3; 派西維爾 戊 L, 己 W, 庚 L(三藍死), 新人 W -> 2/4; 梅林 己 L, 癸 W, 己 L -> 1/3;
#   忠臣 G1 x4 L, G2 x4 W, G3 x4 L, G5 x2 W -> 6/14.
EXPECTED_ROLE_FINAL = per_role(刺客=66.7, 莫甘娜=66.7, 莫德雷德=66.7, 奧伯倫=66.7, 派西維爾=50.0, 梅林=33.3, 忠臣=42.9)

# Global final win rate per seat (keys 1..10) over the same seats:
#   1: G1 刺客 W, G2 忠臣 W, G3 忠臣 L (三藍死), G5 忠臣 W -> 3/4; 2: 莫甘娜 W, 刺客 L, 忠臣 L, 忠臣 W -> 2/4;
#   3 / 4: W L L -> 1/3; 5: 派西維爾 L, 奧伯倫 L, 梅林 L -> 0/3; 6: 梅林 L, 派西維爾 W, 派西維爾 L -> 1/3;
#   7 / 8: 忠臣 L, 忠臣 W, 奧伯倫 / 莫德雷德 W (三藍死) -> 2/3; 9: L W W W (G5 派西維爾) -> 3/4;
#   10: 忠臣 L, 梅林 W, 刺客 W -> 2/3.
EXPECTED_SEAT_FINAL = {"1": 75.0, "2": 50.0, "3": 33.3, "4": 33.3, "5": 0.0, "6": 33.3, "7": 66.7, "8": 66.7, "9": 75.0, "10": 66.7}

# 甲's theory: G1 刺客@1 W, G2 忠臣@1 W, G3 刺客@10 W (三藍死: red wins the final), G5 忠臣@1 W.
# Topped up to 5 games (theoryMinCellGames, 2026-10-14):
#   roles: 刺客 2 games 2 wins < 5 -> (200 + 3 x 66.7) / 5 = 80.02; 忠臣 (200 + 3 x 42.9) / 5 = 65.74; the
#   other five roles have no game -> the population rate. roleTheory = 0.1 x (80.02 + 3 x 66.7 + 50.0 + 33.3)
#   + 0.4 x 65.74 = 36.342 + 26.296 = 62.638 -> 62.6, every role topped up (sparseRoles 7).
#   seats: 1 has 3 games, 3 wins < 5 -> (300 + 2 x 75.0) / 5 = 90.0; 10 has 1 win -> (100 + 4 x 66.7) / 5 =
#   73.36; the other eight are the population rate (358.3 together). positionTheory = 0.1 x (90.0 + 73.36
#   + 358.3) = 52.166 -> 52.2, every seat topped up (sparseSeats 10).
#   (With 3 games, until 2026-10-14: 刺客 88.9, 忠臣 80.97, roleTheory 69.6; seat 1 as is, positionTheory 53.6.)
#   G3 has no date; it sorts after G2 (the dated row above it) and before G5.
EXPECTED_JIA_THEORY = {
    "window": 0, "games": 4, "roleTheory": 62.6, "positionTheory": 52.2, "finalWinRate": 100.0,
    "from": "2026-01-05", "to": "2026-02-01", "sparseRoles": 7, "sparseSeats": 10,
}
# 甲's per-role windows: every role has fewer games than its window (10, 忠臣 40), so they hold all four
# games and the role theory is the career one (62.6); `rate` is the topped-up cell that went into the
# sum (刺客 80.02 -> 80.0, 忠臣 65.74 -> 65.7), the population rate for a role never played.
EXPECTED_JIA_ROLE_WINDOWS = {
    "roleTheory": 62.6, "fullWindows": False, "games": 4, "sparseRoles": 7, "from": "2026-01-05", "to": "2026-02-01",
    "roles": {
        "刺客": {"games": 2, "wins": 2, "window": 10, "rate": 80.0},
        **{r: {"games": 0, "wins": 0, "window": 10, "rate": EXPECTED_ROLE_FINAL[r]}
           for r in ("莫甘娜", "莫德雷德", "奧伯倫", "派西維爾", "梅林")},
        "忠臣": {"games": 2, "wins": 2, "window": 40, "rate": 65.7},
    },
}
# 甲's games per role and 結果: 刺客 G1 三紅, G3 三藍死; 忠臣 G2 三藍活, G5 三藍活.
EXPECTED_JIA_ROLE_OUTCOMES = {
    r: {"三紅": 0, "三藍死": 0, "三藍活": 0} for r in ROLE_ORDER
} | {"刺客": {"三紅": 1, "三藍死": 1, "三藍活": 0}, "忠臣": {"三紅": 0, "三藍死": 0, "三藍活": 2}}

# 甲: G1 刺客@1 三紅 (win), G2 忠臣@1 三藍活 (win), G3 刺客@10 三藍死 (loss: 三藍死 is a blue win),
#     G5 忠臣@1 三藍活 (win).
# Final result: 刺客 三藍死 is a red win -> 4/4; red 2/2, blue 2/2; blue games reaching 三藍: G2, G5, both alive.
# expected = (2 * 66.7 + 2 * 42.9) / 4 = 54.8 over the rounded global rates; excess = 100.0 - 54.8.
EXPECTED_JIA_NEW = {
    "finalWinRate": 100.0, "finalRedWinRate": 100.0, "finalBlueWinRate": 100.0, "missionWinRate": 75.0,
    "merlinSurvivalRate": 100.0, "rawBlueThreeBlue": 2.0,
    "roleFinalWinRates": per_role(刺客=100.0, 忠臣=100.0),
    "expectedFinalWinRate": 54.8, "excessWinRate": 45.2,
    "firstPlayed": "2026-01-05", "lastPlayed": "2026-02-01",  # G3's 1900/01/01 is no date
}
EXPECTED_JIA = {
    "name": "甲", "totalGames": 4.0, "winRate": 75.0, "roleTheory": 75.0, "positionTheory": 0.0,
    "redWin": 50.0, "blueWin": 100.0,
    "red3Red": 50.0, "redMerlinDead": 50.0, "redMerlinAlive": 0.0,
    "blue3Red": 0.0, "blueMerlinDead": 0.0, "blueMerlinAlive": 100.0,
    "roleWinRates": per_role(刺客=50.0, 忠臣=100.0),
    "roleDistribution": per_role(刺客=50.0, 忠臣=50.0),
    "redRoleRate": 50.0, "blueRoleRate": 50.0,
    "seatWinRates": per_seat(s1=100.0),  # seat 10: 1 game, 0 wins -> 0.0
    "seatRedWinRates": per_seat(s1=100.0),
    "seatBlueWinRates": per_seat(s1=100.0),
    "rawRoleGames": per_role(刺客=2, 忠臣=2),
    "rawRedWins": 1.0, "rawBlueWins": 2.0, "rawTotalWins": 3.0, "rawRedGames": 2.0, "rawBlueGames": 2.0,
    "rawRedThreeRed": 1.0, "rawRedMerlinDead": 1.0, "rawRedMerlinAlive": 0.0,
    "rawBlueThreeRed": 0.0, "rawBlueMerlinDead": 0.0, "rawBlueMerlinAlive": 2.0,
    "roleSeatStats": {  # first-seen order; seat 0 is written as 10
        "刺客|1": {"games": 1.0, "wins": 1.0, "winRate": 100.0},
        "忠臣|1": {"games": 2.0, "wins": 2.0, "winRate": 100.0},
        "刺客|10": {"games": 1.0, "wins": 0.0, "winRate": 0.0},
    },
    # 甲's OWN games per seat (round 5, 2026-10-13): seat 1 = G1 三紅, G2 三藍活, G5 三藍活; seat 0 (= 10)
    # = G3 三藍死; the other seats were never played. (Until then this was the overall split projected
    # onto seat 1's games -- 20 % / 20 % / 40 %, the same for every player.)
    "seatOutcomes": {
        "1": {"threeRed": 1, "threeBlueDead": 0, "threeBlueAlive": 2,
              "threeRedPct": 33.3, "threeBlueDeadPct": 0.0, "threeBlueAlivePct": 66.7},
        **{s: EMPTY_OUTCOME for s in SEAT_ORDER[1:-1]},
        "0": {"threeRed": 0, "threeBlueDead": 1, "threeBlueAlive": 0,
              "threeRedPct": 0.0, "threeBlueDeadPct": 100.0, "threeBlueAlivePct": 0.0},
    },
}

# 丙: G1 莫德雷德@3 三紅 (win), G2 莫甘娜@3 三藍活 (loss), G3 忠臣@2 三藍死 (win). Thirds -> rounding.
# Final result: 忠臣 三藍死 is a loss -> 1/3; red 1/2, blue 0/1 (reached 三藍, Merlin dead).
# expected = (66.7 + 66.7 + 42.9) / 3 = 58.8; excess = 33.3 - 58.8 = -25.5.
EXPECTED_BING_NEW = {
    "finalWinRate": 33.3, "finalRedWinRate": 50.0, "finalBlueWinRate": 0.0, "missionWinRate": 66.7,
    "merlinSurvivalRate": 0.0, "rawBlueThreeBlue": 1.0,
    "roleFinalWinRates": per_role(莫德雷德=100.0),
    "expectedFinalWinRate": 58.8, "excessWinRate": -25.5,
    "firstPlayed": "2026-01-05", "lastPlayed": "2026-01-06",
}
EXPECTED_BING = {
    "name": "丙", "totalGames": 3.0, "winRate": 66.7,
    "roleTheory": 66.6,  # (33.3*100 + 33.3*0 + 33.3*100) / 100 over the rounded values, not 66.7
    "positionTheory": 0.0,
    "redWin": 50.0, "blueWin": 100.0,
    "red3Red": 50.0, "redMerlinDead": 0.0, "redMerlinAlive": 50.0,
    "blue3Red": 0.0, "blueMerlinDead": 100.0, "blueMerlinAlive": 0.0,
    "roleWinRates": per_role(莫德雷德=100.0, 忠臣=100.0),
    "roleDistribution": per_role(莫甘娜=33.3, 莫德雷德=33.3, 忠臣=33.3),
    "redRoleRate": 66.7, "blueRoleRate": 33.3,
    "seatWinRates": per_seat(s2=100.0, s3=50.0),
    "seatRedWinRates": per_seat(s3=50.0),
    "seatBlueWinRates": per_seat(s2=100.0),
    "rawRoleGames": per_role(莫甘娜=1, 莫德雷德=1, 忠臣=1),
    "rawRedWins": 1.0, "rawBlueWins": 1.0, "rawTotalWins": 2.0, "rawRedGames": 2.0, "rawBlueGames": 1.0,
    "rawRedThreeRed": 1.0, "rawRedMerlinDead": 0.0, "rawRedMerlinAlive": 1.0,
    "rawBlueThreeRed": 0.0, "rawBlueMerlinDead": 1.0, "rawBlueMerlinAlive": 0.0,
    "roleSeatStats": {
        "莫德雷德|3": {"games": 1.0, "wins": 1.0, "winRate": 100.0},
        "莫甘娜|3": {"games": 1.0, "wins": 0.0, "winRate": 0.0},
        "忠臣|2": {"games": 1.0, "wins": 1.0, "winRate": 100.0},
    },
}


# Fixed leaderboard reference day for every cache the tests build. Without it build_cache falls
# back to "today in +08" and the leaderboard expectations break the day after they were written
# (refresh-analysis-cache run #8, 2026-10-13).
TEST_AS_OF = dt.date(2026, 10, 12)


def build_fresh(log: list[list[str]], as_of: dt.date = TEST_AS_OF) -> dict:
    """build_cache + a stub strength section (what validate_new_cache expects), no carry-over."""
    cache, _ = gc.assemble_cache(
        gc.build_cache(gc.parse_game_log(log), as_of=as_of), None,
        strength_builder=lambda players: {"perPlayer": {}}, placeholder_builders={}, as_of=as_of,
    )
    return cache


class PlayerAggregationTest(unittest.TestCase):
    def setUp(self) -> None:
        self.cache = build_fresh(aggregation_log())
        self.rows = {p["name"]: p for p in self.cache["players"]["players"]}

    def test_name_normalization(self) -> None:
        self.assertEqual(gc.normalize_player_name(" 甲\u3000"), "甲")
        self.assertEqual(gc.normalize_player_name("\u200b乙\ufeff"), "乙")
        self.assertEqual(gc.normalize_player_name("A\u3000 \u00a0B"), "A B")
        self.assertEqual(gc.normalize_player_name("Tovo Wren"), "Tovo Wren")  # 保留大小寫。
        self.assertEqual(gc.normalize_player_name(""), "")
        self.assertEqual(gc.normalize_player_name(None), "")

    def test_game_log_reads_player_columns(self) -> None:
        games = gc.parse_game_log(aggregation_log())
        self.assertEqual([g.id for g in games], ["G1", "G2", "G3", "G4", "G5"])
        self.assertEqual(games[2].seat_players["0"], "甲")
        self.assertEqual(games[4].seat_players, {"1": "甲", "2": "乙", "9": "新人"})  # empty seats skipped
        self.assertIn("1 games have a 結果 other than", gc.game_log_summary(games))

    def test_every_field_of_two_players(self) -> None:
        jia = self.rows["甲"]
        self.assertEqual(list(jia), ALL_PLAYER_FIELDS)
        self.assertEqual(old_fields(jia), EXPECTED_JIA)  # the 2026-04-26 fields, unchanged
        self.assertEqual(list(jia["roleSeatStats"]), list(EXPECTED_JIA["roleSeatStats"]))
        self.assertEqual(list(jia["seatWinRates"]), SEAT_ORDER)
        self.assertEqual(list(jia["roleWinRates"]), ROLE_ORDER)
        bing = {k: v for k, v in old_fields(self.rows["丙"]).items() if k != "seatOutcomes"}
        self.assertEqual(bing, EXPECTED_BING)
        for row in self.rows.values():  # counts are floats, like the committed cache
            self.assertIsInstance(row["totalGames"], float)
            self.assertIsInstance(row["rawRoleGames"]["忠臣"], float)
            self.assertIsInstance(row["rawBlueThreeBlue"], float)

    def test_two_stage_fields_of_two_players(self) -> None:
        self.assertEqual({k: self.rows["甲"][k] for k in NEW_PLAYER_FIELDS}, EXPECTED_JIA_NEW)
        self.assertEqual({k: self.rows["丙"][k] for k in NEW_PLAYER_FIELDS}, EXPECTED_BING_NEW)
        self.assertEqual(list(self.rows["甲"]["roleFinalWinRates"]), ROLE_ORDER)
        for row in self.rows.values():  # the identities of docs/stats/two_stage_outcome.md
            total, red, blue = row["totalGames"], row["rawRedGames"], row["rawBlueGames"]
            self.assertEqual(row["finalWinRate"], pct(row["rawRedThreeRed"] + row["rawRedMerlinDead"] + row["rawBlueMerlinAlive"], total))
            self.assertEqual(row["finalRedWinRate"], pct(row["rawRedThreeRed"] + row["rawRedMerlinDead"], red))
            self.assertEqual(row["finalBlueWinRate"], pct(row["rawBlueMerlinAlive"], blue))
            self.assertEqual(row["missionWinRate"], row["winRate"])
            self.assertEqual(row["rawBlueThreeBlue"], row["rawBlueMerlinAlive"] + row["rawBlueMerlinDead"])
            self.assertEqual(row["merlinSurvivalRate"], pct(row["rawBlueMerlinAlive"], row["rawBlueThreeBlue"]))
            self.assertEqual(row["expectedFinalWinRate"],
                             rnd1(sum(row["rawRoleGames"][r] * EXPECTED_ROLE_FINAL[r] for r in ROLE_ORDER) / total))
            self.assertEqual(row["excessWinRate"], rnd1(row["finalWinRate"] - row["expectedFinalWinRate"]))

    def test_role_outcomes(self) -> None:
        """roleOutcomes (schemaVersion 4): career 三紅 / 三藍死 / 三藍活 per role, what the conditional blocks
        (任務結果 / 刺殺結果 / 遊戲結果) are computed from; they add up to the per-side raw counts."""
        self.assertEqual(self.rows["甲"]["roleOutcomes"], EXPECTED_JIA_ROLE_OUTCOMES)
        self.assertEqual(list(self.rows["甲"]["roleOutcomes"]), ROLE_ORDER)
        self.assertEqual(self.cache["playerDetails"]["甲"]["player"]["roleOutcomes"], EXPECTED_JIA_ROLE_OUTCOMES)
        for row in self.rows.values():
            ro = row["roleOutcomes"]
            for r in ROLE_ORDER:
                self.assertEqual(list(ro[r]), ["三紅", "三藍死", "三藍活"])
                self.assertTrue(all(isinstance(n, int) for n in ro[r].values()))
                self.assertEqual(sum(ro[r].values()), row["rawRoleGames"][r])
            for side, roles in (("Red", RED_ROLES), ("Blue", set(ROLE_ORDER) - RED_ROLES)):
                for outcome, field in (("三紅", "ThreeRed"), ("三藍死", "MerlinDead"), ("三藍活", "MerlinAlive")):
                    self.assertEqual(sum(ro[r][outcome] for r in roles), row[f"raw{side}{field}"])

    def test_two_stage_overview(self) -> None:
        ov = self.cache["overview"]
        self.assertEqual(ov["schemaVersion"], 4)
        self.assertEqual(ov["totalGames"], 5)  # G4 (no 結果) still counts here, as before
        self.assertEqual(ov["missionStage"], {"games": 4, "threeRed": 1, "threeBlue": 3, "redPct": 25.0, "bluePct": 75.0})
        self.assertEqual(ov["assassinationStage"],
                         {"games": 3, "merlinKilled": 1, "merlinSurvived": 2, "killPct": 33.3, "survivePct": 66.7})
        self.assertEqual(ov["final"], {"games": 4, "redWins": 2, "blueWins": 2, "redPct": 50.0, "bluePct": 50.0})
        self.assertEqual(ov["roleFinalWinRates"], EXPECTED_ROLE_FINAL)
        self.assertEqual(ov["topPlayersByExcess"], [])  # nobody has 30 games
        # Old overview keys keep the mission-stage rule (三藍死 = blue win).
        self.assertEqual((ov["redWinRate"], ov["blueWinRate"]), (20.0, 60.0))
        self.assertEqual(ov["seatFinalWinRates"], EXPECTED_SEAT_FINAL)
        self.assertEqual(ov["topPlayersByRoleTheory"], [])  # nobody has full role windows
        self.assertEqual(ov["topPlayersByPositionTheory"], [])  # nobody has 100 games
        self.assertEqual(ov["topPlayersByOverallTheory"], [])  # nobody has 250 games
        self.assertEqual(list(ov)[-6:], ["seatFinalWinRates", "topPlayersByRoleTheory", "theoryConfig",
                                         "topPlayersByPositionTheory", "topPlayersByOverallTheory",
                                         "roleSeatFinalWinRates"])
        # role × seat population rates: every role, seats 1..10; a cell nobody played is the role's rate.
        rs = ov["roleSeatFinalWinRates"]
        self.assertEqual(list(rs), ROLE_ORDER)
        for role in ROLE_ORDER:
            self.assertEqual(list(rs[role]), [str(i) for i in range(1, 11)])
            # 4 games: most cells nobody played -> the role's rate; a played cell is its own rate.
            self.assertIn(EXPECTED_ROLE_FINAL[role], rs[role].values())
        self.assertEqual(ov["theoryConfig"], {
            "theoryMinCellGames": 5, "theoryWindows": [100], "mainGames": 100, "activeDays": 90,
            "roleWindowGames": {r: 40 if r == "忠臣" else 10 for r in ROLE_ORDER}, "positionGames": 100,
            "overallMinGames": 250,
        })
        self.assertEqual(list(ov["theoryConfig"]["roleWindowGames"]), ROLE_ORDER)
        # topPlayersByGames (schemaVersion 4): each player's 三種結果 over all their games and their sides.
        top = {r["name"]: r for r in ov["topPlayersByGames"]}
        self.assertEqual(top["甲"], {"name": "甲", "games": 4.0, "winRate": 75.0,
                                     "outcomes": {"三紅": 1, "三藍死": 1, "三藍活": 2}, "redGames": 2, "blueGames": 2})
        for r in ov["topPlayersByGames"]:
            self.assertEqual(sum(r["outcomes"].values()), r["games"])
            self.assertEqual(r["redGames"] + r["blueGames"], r["games"])

    def test_theory_of_a_fixture_player(self) -> None:
        """甲 (4 games, every one won): the sparse cells are topped up with the fixture's own
        population rates (EXPECTED_ROLE_FINAL, EXPECTED_SEAT_FINAL)."""
        jia = self.rows["甲"]["theory"]
        self.assertEqual(list(jia), ["roleWindows", "last100", "career"])  # no last50 since schemaVersion 4
        # 整體理論: 4 games in 4 of the 70 cells (two 1/100 cells, two 4/100 as 忠臣), one game each, so
        # 4/5 of their weight and every other cell are the population's: 100 - 0.10 x 1/5 x 100 = 98.0.
        self.assertEqual(jia["career"], {**EXPECTED_JIA_THEORY, "overallTheory": 49.6, "sparseCells": 70,
                                         "populationShare": 98.0})
        self.assertEqual(jia["last100"], {**EXPECTED_JIA_THEORY, "window": 100})  # fewer than 100 games: all of them
        self.assertEqual(jia["roleWindows"], EXPECTED_JIA_ROLE_WINDOWS)
        for row in self.rows.values():
            self.assertEqual(row["theory"]["career"]["games"], row["totalGames"])
            self.assertEqual(row["theory"]["career"]["finalWinRate"], row["finalWinRate"])
            self.assertEqual(list(row["theory"]["career"]), CAREER_FIELDS)
            self.assertEqual(list(row["theory"]["last100"]), THEORY_WINDOW_FIELDS)
            self.assertEqual(list(row["theory"]["roleWindows"]), ROLE_WINDOWS_FIELDS)
            # Few games: every window holds all of them, so the role windows give the career role theory.
            self.assertEqual(row["theory"]["roleWindows"]["roleTheory"], row["theory"]["career"]["roleTheory"])
        # The legacy fields keep their old values (FirestoreLeaderboard's ELO bonus reads roleTheory).
        self.assertEqual((self.rows["甲"]["roleTheory"], self.rows["甲"]["positionTheory"]), (75.0, 0.0))

    def test_top_players_by_excess_is_shrunk_order(self) -> None:
        rows = [
            {"name": "少場", "totalGames": 30.0, "excessWinRate": 12.4, "finalWinRate": 53.3, "expectedFinalWinRate": 40.9, "roleTheory": 1, "winRate": 1},
            {"name": "多場", "totalGames": 1000.0, "excessWinRate": 7.8, "finalWinRate": 52.8, "expectedFinalWinRate": 45.0, "roleTheory": 1, "winRate": 1},
            {"name": "不足", "totalGames": 29.0, "excessWinRate": 50.0, "finalWinRate": 90.0, "expectedFinalWinRate": 40.0, "roleTheory": 1, "winRate": 1},
            {"name": "舊列", "totalGames": 40.0, "roleTheory": 1, "winRate": 1},  # a row without the field is skipped, not a crash
        ]
        top = gc.compute_overview([], rows)["topPlayersByExcess"]
        # 12.4 * 30/50 = 7.4 < 7.8 * 1000/1020 = 7.6: the 1000-game player ranks first.
        self.assertEqual([t["name"] for t in top], ["多場", "少場"])
        self.assertEqual(top[0], {"name": "多場", "excessWinRate": 7.8, "finalWinRate": 52.8, "expectedFinalWinRate": 45.0, "games": 1000.0})
        self.assertEqual(gc.shrunk_excess(12.4, 30, 20), 7.4)
        self.assertEqual(gc.shrunk_excess(-10.0, 20, 20), -5.0)

    def test_order_and_who_counts(self) -> None:
        names = [p["name"] for p in self.cache["players"]["players"]]
        # 4 games, then 3 games in order of first appearance (G1 seats), not by name; 幽靈 only
        # played the game without 結果.
        self.assertEqual(names, ["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛", "壬", "癸", "新人"])
        self.assertEqual(self.rows["新人"]["roleSeatStats"], {"派西維爾|9": {"games": 1.0, "wins": 1.0, "winRate": 100.0}})
        self.assertEqual(self.cache["players"]["total"], 11)
        self.assertEqual(self.cache["overview"]["totalPlayers"], 11)
        self.assertEqual(self.cache["overview"]["totalGames"], 5)  # G4 counts here (as before)
        self.assertEqual(self.cache["overview"]["topPlayersByTheory"], [])  # nobody has 30 games

    def test_player_details_shape(self) -> None:
        details = self.cache["playerDetails"]
        self.assertEqual(list(details), [p["name"] for p in self.cache["players"]["players"]])
        jia = details["甲"]
        self.assertEqual(set(jia), {"player", "radar"})
        self.assertEqual(old_fields(jia["player"]), {k: v for k, v in EXPECTED_JIA.items() if k != "seatOutcomes"})
        self.assertEqual({k: jia["player"][k] for k in NEW_PLAYER_FIELDS}, EXPECTED_JIA_NEW)
        self.assertEqual(jia["radar"], EXPECTED_JIA["roleWinRates"])

    def test_no_field_loss_vs_committed_shape(self) -> None:
        previous = {"players": {"players": [{f: 0 for f in PLAYER_FIELDS}]}}
        self.assertEqual(gc.dropped_player_fields(self.cache, previous), [])

    def test_merge_tracks_rewritten_discord_rows(self) -> None:
        log = aggregation_log()
        header = LOG_HEADERS + ["discord_post_id", gc.DISCORD_UPDATED_COLUMN]
        def extra(gid: str, updated: str, text: str = DEFAULT_TEXT) -> list[str]:
            return log_row(gid, "135790", "三紅", SEAT_NAMES, text=text) + [gid[1:], updated]
        dup_text = log[1][LOG_HEADERS.index("文字記錄")]
        rows = [header, extra("D1", ""), extra("D2", "2026-12-01 03:17:00", "158\nooo"),
                extra("D3", "2026/11/02 03:17", "159\nooo"), extra("D4", "2026-12-02 03:17:00", "158\nooo"),
                log_row("D5", "123456", "三紅", SEAT_NAMES, text=dup_text) + ["5", "2026-12-01 03:17:00"]]
        merged = gc.merge_game_logs(log, rows)
        self.assertEqual((merged.extra_added, merged.extra_duplicates), (3, 2))
        # On or after the day: D2, D4 (a duplicate of D2) and D5 (now the same game as a 牌譜 row).
        self.assertEqual(merged.rewritten_since(dt.date(2026, 12, 1)), (3, 2))
        self.assertEqual(merged.rewritten_since(dt.date(2026, 12, 2)), (1, 1))  # D4, dropped as D2's duplicate
        self.assertEqual(merged.rewritten_since(dt.date(2026, 12, 3)), (0, 0))
        self.assertEqual(merged.rewritten_since(None), (4, 2))
        self.assertEqual(gc.merge_game_logs(log, [LOG_HEADERS, log_row("D9", "135790", "三紅", SEAT_NAMES)])
                         .rewritten_since(None), (0, 0))  # a tab without the column

    def test_guard_refuses_lost_games(self) -> None:
        log = aggregation_log()
        without_g1 = [row for row in log if row[0] != "G1"]
        problems = gc.validate_new_cache(build_fresh(without_g1), self.cache)
        self.assertTrue(any("would drop from 5 to 4 (1 fewer)" in p for p in problems), problems)
        player_problem = next(p for p in problems if "existing player(s)" in p)
        self.assertIn("10 existing player(s) would have fewer games", player_problem)
        self.assertIn("甲 4→3", player_problem)
        self.assertEqual(gc.validate_new_cache(build_fresh(without_g1), self.cache, allow_shrink=True), [])

        retyped = aggregation_log()
        retyped[1][LOG_HEADERS.index("玩1")] = "甲甲"  # same games, one name retyped
        problems = gc.validate_new_cache(build_fresh(retyped), self.cache)
        self.assertEqual(len(problems), 1, problems)
        self.assertIn("1 existing player(s) would have fewer games than in the existing cache: 甲 4→3", problems[0])

        more = aggregation_log() + [log_row("G8", "123456", "三紅", SEAT_NAMES)]
        self.assertEqual(gc.validate_new_cache(build_fresh(more), self.cache), [])


# ---------------------------------------------------------------------------
# Property test over the committed analysis_cache.json
# ---------------------------------------------------------------------------

COMMITTED_CACHE = Path(__file__).resolve().parent / "analysis_cache.json"
RED_ROLES = {"刺客", "莫甘娜", "莫德雷德", "奧伯倫"}


def rnd1(x: float) -> float:
    return round(x * 10) / 10


def pct(num: float, den: float) -> float:
    return rnd1(num / den * 100) if den else 0.0


def tally_from_row(row: dict) -> "gc._PlayerTally":
    """The counts a players row was made from, recovered from its raw* and roleSeatStats fields."""
    t = gc._PlayerTally()
    t.games, t.wins = int(row["totalGames"]), int(row["rawTotalWins"])
    for faction, key in (("red", "Red"), ("blue", "Blue")):
        t.faction_games[faction] = int(row[f"raw{key}Games"])
        t.faction_wins[faction] = int(row[f"raw{key}Wins"])
        for outcome, field in ((gc.OUTCOME_THREE_RED, "ThreeRed"), (gc.OUTCOME_BLUE_DEAD, "MerlinDead"),
                               (gc.OUTCOME_BLUE_ALIVE, "MerlinAlive")):
            t.faction_outcomes[(faction, outcome)] = int(row[f"raw{key}{field}"])
    for key, cell in row["roleSeatStats"].items():
        role, label = key.split("|")
        seat = "0" if label == "10" else label
        faction = "red" if role in RED_ROLES else "blue"
        games, wins = int(cell["games"]), int(cell["wins"])
        t.role_seat[key] = [games, wins]
        t.role_games[role] += games
        t.role_wins[role] += wins
        t.seat_games[seat] += games
        t.seat_wins[seat] += wins
        t.seat_faction_games[(seat, faction)] += games
        t.seat_faction_wins[(seat, faction)] += wins
    return t


class OwnOutcomesTest(unittest.TestCase):
    """players[].seatOutcomes and chemistry.outcomePair come from the game log (round 5, 2026-10-13).

    Players saw the same ~46 % (三紅 45.5 %) for everyone in the 位置 heatmap and the 三結果配對
    matrix: both used to be the overall split projected onto every player / pair.
    """

    def setUp(self) -> None:
        self.games = gc.parse_game_log(aggregation_log())
        self.cache = gc.build_cache(self.games, as_of=TEST_AS_OF)
        self.rows = {p["name"]: p for p in self.cache["players"]["players"]}

    def test_seat_outcomes_are_each_players_own_games(self) -> None:
        self.assertEqual(self.cache["players"][gc.SEAT_OUTCOMES_SOURCE_KEY], gc.OUTCOME_SOURCE_GAMES)
        self.assertEqual(self.rows["甲"]["seatOutcomes"], EXPECTED_JIA["seatOutcomes"])
        # 乙: seat 1 only in G3 (三藍死); seat 2 in G1 三紅, G2 三藍活, G5 三藍活.
        yi = self.rows["乙"]["seatOutcomes"]
        self.assertEqual((yi["1"]["threeRed"], yi["1"]["threeBlueDead"], yi["1"]["threeBlueAlive"]), (0, 1, 0))
        self.assertEqual((yi["2"]["threeRed"], yi["2"]["threeBlueDead"], yi["2"]["threeBlueAlive"]), (1, 0, 2))
        overall = {k: self.cache["overview"]["outcomeBreakdown"][k] for k in ("threeRedPct", "threeBlueDeadPct", "threeBlueAlivePct")}
        played = [o for row in self.rows.values() for o in row["seatOutcomes"].values() if o != EMPTY_OUTCOME]
        self.assertTrue(played)
        self.assertNotEqual({(o["threeRedPct"], o["threeBlueDeadPct"], o["threeBlueAlivePct"]) for o in played},
                            {tuple(overall.values())})
        # G4 (no 結果) is not counted: 幽靈 sat in seat 1 only there.
        self.assertNotIn("幽靈", self.rows)
        # playerDetails rows still leave seatOutcomes out (only players.players carries it).
        self.assertNotIn("seatOutcomes", self.cache["playerDetails"]["甲"]["player"])

    def test_outcome_pair_matrix_counts_the_games_played_together(self) -> None:
        roster = ["甲", "乙", "新人"]
        m = gc.compute_outcome_pair_matrix({"coWin": {"players": roster, "rowLabels": roster}}, self.games)
        self.assertEqual(m["source"], gc.OUTCOME_SOURCE_GAMES)
        self.assertEqual((m["players"], m["rowLabels"]), (["甲", "乙", "新人"], ["甲", "乙", "新人"]))
        # 甲 + 乙: G1 三紅, G2 三藍活, G3 三藍死, G5 三藍活 -> 1 / 1 / 2 of 4. 甲 or 乙 + 新人: G5 only.
        self.assertEqual(m["values"], [[None, 25.0, 0.0], [25.0, None, 0.0], [0.0, 0.0, None]])
        self.assertEqual(m["threeBlueDeadPct"], [[None, 25.0, 0.0], [25.0, None, 0.0], [0.0, 0.0, None]])
        self.assertEqual(m["threeBlueAlivePct"], [[None, 50.0, 100.0], [50.0, None, 100.0], [100.0, 100.0, None]])
        self.assertEqual(m["games"], [[None, 4, 1], [4, None, 1], [1, 1, None]])

    def test_outcome_pair_labels_match_every_spelling(self) -> None:
        """Matrix labels are upper-cased (QIX); the 牌譜 has Qix / qix / ＱＩＸ for the same label."""
        log = [
            LOG_HEADERS,
            log_row("P1", "123456", "三紅", ["Qix", "Wub", "", "", "", "", "", "", "", ""]),
            log_row("P2", "123456", "三藍活", ["qix", "wub", "", "", "", "", "", "", "", ""]),
            log_row("P3", "123456", "三藍死", ["ＱＩＸ", "Zor", "", "", "", "", "", "", "", ""]),
        ]
        chemistry = {"coWin": {"players": ["QIX", "WUB", "ZOR"], "values": [[None, 1.0, 1.0]] * 3}}
        m = gc.compute_outcome_pair_matrix(chemistry, gc.parse_game_log(log))
        self.assertEqual(m["rowLabels"], ["QIX", "WUB", "ZOR"])  # rowLabels default to players
        self.assertEqual(m["games"], [[None, 2, 1], [2, None, None], [1, None, None]])
        self.assertEqual(m["values"][0], [None, 50.0, 0.0])
        self.assertEqual(m["threeBlueAlivePct"][0], [None, 50.0, 0.0])
        self.assertEqual(m["threeBlueDeadPct"][0], [None, 0.0, 100.0])

    def test_no_chemistry_no_matrix(self) -> None:
        m = gc.compute_outcome_pair_matrix({}, self.games)
        self.assertEqual((m["players"], m["rowLabels"], m["values"]), ([], [], []))

    def test_pair_matrices_follow_the_final_result(self) -> None:
        """Seat 1 = 刺客 etc. by the configuration: together only when both won or both lost."""
        log = [
            LOG_HEADERS,
            # 123456: seats 1 2 3 4 are red, 5 6 7 8 9 0 blue
            log_row("P1", "123456", "三紅", ["甲", "乙", "", "", "丙", "", "", "", "", ""]),  # 甲乙 win, 丙 loses
            log_row("P2", "123456", "三藍死", ["甲", "", "", "", "乙", "丙", "", "", "", ""]),  # 甲 wins, 乙丙 lose
            log_row("P3", "123456", "三藍活", ["甲", "", "", "", "乙", "丙", "", "", "", ""]),  # 甲 loses, 乙丙 win
            log_row("P4", "123456", "", ["甲", "乙", "", "", "", "", "", "", "", ""]),  # no result: not a game
        ]
        games = gc.parse_game_log(log)
        self.assertEqual({games[0].seat_roles[s] in gc.RED_ROLES for s in "1234"}, {True})
        m = gc.compute_pair_matrices(["甲", "乙", "丙"], games)
        self.assertEqual(m["coWin"]["values"], [[2.0, 1.0, 0.0], [1.0, 2.0, 1.0], [0.0, 1.0, 1.0]])
        self.assertEqual(m["coLose"]["values"], [[1.0, 0.0, 0.0], [0.0, 1.0, 1.0], [0.0, 1.0, 2.0]])
        # of the row player's own wins (losses), so not symmetric
        self.assertEqual(m["winCorr"]["values"], [[100.0, 50.0, 0.0], [50.0, 100.0, 50.0], [0.0, 100.0, 100.0]])
        self.assertEqual(m["coWinMinusLose"]["values"], [[0.0, 50.0, 0.0], [50.0, 0.0, -50.0], [0.0, 50.0, 0.0]])
        for matrix in m.values():
            self.assertEqual((matrix["players"], matrix["rowLabels"]), (["甲", "乙", "丙"], ["甲", "乙", "丙"]))
            self.assertEqual(matrix["source"], gc.OUTCOME_SOURCE_GAMES)

    def test_pair_matrices_skip_a_name_on_both_sides(self) -> None:
        log = [LOG_HEADERS, log_row("P1", "123456", "三紅", ["甲", "乙", "", "", "甲", "丙", "", "", "", ""])]
        m = gc.compute_pair_matrices(["甲", "乙", "丙"], gc.parse_game_log(log))
        self.assertEqual(m["coWin"]["values"], [[0.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 0.0]])
        self.assertEqual(m["coLose"]["values"], [[0.0, 0.0, 0.0], [0.0, 0.0, 0.0], [0.0, 0.0, 1.0]])

    def test_chemistry_roster_is_who_played_enough(self) -> None:
        self.assertEqual(self.cache["chemistry"]["coWin"]["players"], [])  # nobody has CHEMISTRY_MIN_GAMES here
        with mock.patch.object(gc, "CHEMISTRY_MIN_GAMES", 4):
            chemistry = gc.build_cache(self.games, as_of=TEST_AS_OF)["chemistry"]
        roster = chemistry["coWin"]["players"]
        self.assertEqual(set(roster), {n for n, p in self.rows.items() if p["totalGames"] >= 4})
        self.assertTrue({"甲", "乙"} <= set(roster))
        self.assertNotIn("新人", roster)
        self.assertEqual(sorted(chemistry), sorted((*gc.CHEMISTRY_MATRICES, "outcomePair")))
        for matrix in chemistry.values():
            self.assertEqual((matrix["players"], matrix["rowLabels"]), (roster, roster))

    def test_legacy_projection_is_the_same_for_everyone(self) -> None:
        """What older caches hold (and the server now drops): one split for every played seat."""
        ov = self.cache["overview"]
        projected = gc.projected_seat_outcomes_per_player(ov["seatPositionWinRates"], ov["outcomeBreakdown"],
                                                           list(self.rows.values()))
        splits = {(o["threeRedPct"], o["threeBlueDeadPct"], o["threeBlueAlivePct"])
                  for per_seat in projected.values() for o in per_seat.values() if o != EMPTY_OUTCOME}
        self.assertEqual(len(splits), 1)


class CommittedCachePropertyTest(unittest.TestCase):
    """The identities compute_player_stats implies hold for every players row of the committed cache.

    Holds for the 2026-04-26 rebuild (commit 61b7398) and for every file this script writes.
    """

    @classmethod
    def setUpClass(cls) -> None:
        if not COMMITTED_CACHE.exists():
            raise unittest.SkipTest(f"{COMMITTED_CACHE.name} not found")
        cls.cache = json.loads(COMMITTED_CACHE.read_text(encoding="utf-8"))
        cls.rows = cls.cache["players"]["players"]

    def check_all(self, check) -> None:
        failures = []
        for index, row in enumerate(self.rows):
            failures += [f"row[{index}]: {msg}" for msg in check(row)]
        self.assertEqual(failures[:10], [], f"{len(failures)} failures")

    def test_fields_and_types(self) -> None:
        self.assertGreaterEqual(len(self.rows), 1)

        def check(row):
            # the rebuild's, 10-12's, 10-13's (schemaVersion 3) or this script's
            if list(row) not in (PLAYER_FIELDS, TWO_STAGE_PLAYER_FIELDS, SCHEMA3_PLAYER_FIELDS, PRE_VOTING_PLAYER_FIELDS, ALL_PLAYER_FIELDS):
                yield f"fields {list(row)}"
            for key in ("roleWinRates", "roleDistribution", "rawRoleGames"):
                if list(row[key]) != ROLE_ORDER:
                    yield f"{key} keys {list(row[key])}"
            for key in ("seatWinRates", "seatRedWinRates", "seatBlueWinRates", "seatOutcomes"):
                if list(row[key]) != SEAT_ORDER:
                    yield f"{key} keys {list(row[key])}"
            for key in row:
                if key.startswith("raw") and key != "rawRoleGames" and not isinstance(row[key], float):
                    yield f"{key} is {type(row[key]).__name__}"
            for key, cell in row["roleSeatStats"].items():
                role, _, seat = key.partition("|")
                if role not in ROLE_ORDER or seat not in [str(i) for i in range(1, 11)] or cell["games"] < 1:
                    yield f"roleSeatStats {key} {cell}"
        self.check_all(check)

    def test_counts_add_up(self) -> None:
        def check(row):
            total = row["totalGames"]
            cells = row["roleSeatStats"].values()
            sums = {
                "rawRedGames + rawBlueGames": row["rawRedGames"] + row["rawBlueGames"],
                "sum(rawRoleGames)": sum(row["rawRoleGames"].values()),
                "sum(roleSeatStats.games)": sum(c["games"] for c in cells),
            }
            for label, value in sums.items():
                if value != total:
                    yield f"{label} = {value} != totalGames {total}"
            if row["rawRedWins"] + row["rawBlueWins"] != row["rawTotalWins"]:
                yield "rawRedWins + rawBlueWins != rawTotalWins"
            if sum(c["wins"] for c in cells) != row["rawTotalWins"]:
                yield "sum(roleSeatStats.wins) != rawTotalWins"
            if sum(v for r, v in row["rawRoleGames"].items() if r in RED_ROLES) != row["rawRedGames"]:
                yield "red roles' games != rawRedGames"
            for side in ("Red", "Blue"):
                parts = row[f"raw{side}ThreeRed"] + row[f"raw{side}MerlinDead"] + row[f"raw{side}MerlinAlive"]
                if parts != row[f"raw{side}Games"]:
                    yield f"{side} outcomes add up to {parts}, not raw{side}Games"
            # Red wins only by 三紅; 三藍死 counts as a blue win (see gc.OUTCOMES).
            if row["rawRedWins"] != row["rawRedThreeRed"]:
                yield "rawRedWins != rawRedThreeRed"
            if row["rawBlueWins"] != row["rawBlueMerlinDead"] + row["rawBlueMerlinAlive"]:
                yield "rawBlueWins != rawBlueMerlinDead + rawBlueMerlinAlive"
        self.check_all(check)

    def test_rates_are_rounded_ratios(self) -> None:
        def check(row):
            total, red, blue = row["totalGames"], row["rawRedGames"], row["rawBlueGames"]
            expected = {
                "winRate": pct(row["rawTotalWins"], total),
                "redWin": pct(row["rawRedWins"], red),
                "blueWin": pct(row["rawBlueWins"], blue),
                "red3Red": pct(row["rawRedThreeRed"], red),
                "redMerlinDead": pct(row["rawRedMerlinDead"], red),
                "redMerlinAlive": pct(row["rawRedMerlinAlive"], red),
                "blue3Red": pct(row["rawBlueThreeRed"], blue),
                "blueMerlinDead": pct(row["rawBlueMerlinDead"], blue),
                "blueMerlinAlive": pct(row["rawBlueMerlinAlive"], blue),
                "redRoleRate": pct(red, total),
                "blueRoleRate": pct(blue, total),
                "positionTheory": 0.0,
                "roleTheory": rnd1(sum(row["roleDistribution"][r] * row["roleWinRates"][r] for r in ROLE_ORDER) / 100),
            }
            for key, value in expected.items():
                if row[key] != value:
                    yield f"{key} {row[key]} != {value}"
            role_wins = {r: 0.0 for r in ROLE_ORDER}
            seat = {s: [0.0, 0.0, 0.0, 0.0, 0.0, 0.0] for s in SEAT_ORDER}  # games wins redG redW blueG blueW
            for key, cell in row["roleSeatStats"].items():
                role, label = key.split("|")
                if cell["winRate"] != pct(cell["wins"], cell["games"]):
                    yield f"roleSeatStats {key} winRate"
                role_wins[role] += cell["wins"]
                s = seat["0" if label == "10" else label]
                off = 2 if role in RED_ROLES else 4
                s[0] += cell["games"]; s[1] += cell["wins"]; s[off] += cell["games"]; s[off + 1] += cell["wins"]
            for r in ROLE_ORDER:
                if row["roleDistribution"][r] != pct(row["rawRoleGames"][r], total):
                    yield f"roleDistribution[{r}]"
                if row["roleWinRates"][r] != pct(role_wins[r], row["rawRoleGames"][r]):
                    yield f"roleWinRates[{r}]"
            for s, (g, w, rg, rw, bg, bw) in seat.items():
                if (row["seatWinRates"][s], row["seatRedWinRates"][s], row["seatBlueWinRates"][s]) != (
                        pct(w, g), pct(rw, rg), pct(bw, bg)):
                    yield f"seat {s} rates"
        self.check_all(check)

    def test_row_rebuilt_from_its_own_counts_is_identical(self) -> None:
        def check(row):
            rebuilt = old_fields(tally_from_row(row).to_row(row["name"]))
            original = {k: v for k, v in old_fields(row).items() if k != "seatOutcomes"}
            if rebuilt != original or list(rebuilt) != list(original):
                yield "to_row(counts) differs: " + ", ".join(k for k in original if rebuilt.get(k) != original[k])
        self.check_all(check)

    def test_two_stage_fields_when_present(self) -> None:
        """Rows written by this script (not the rebuild) satisfy docs/stats/two_stage_outcome.md."""
        role_rates = self.cache["overview"].get("roleFinalWinRates")
        if not any("finalWinRate" in row for row in self.rows):
            self.skipTest("the committed cache predates the two-stage fields")
        self.assertIsInstance(role_rates, dict)

        def check(row):
            total = row["totalGames"]
            final = pct(row["rawRedThreeRed"] + row["rawRedMerlinDead"] + row["rawBlueMerlinAlive"], total)
            expected = rnd1(sum(row["rawRoleGames"][r] * role_rates[r] for r in ROLE_ORDER) / total)
            checks = {
                "finalWinRate": final,
                "finalRedWinRate": pct(row["rawRedThreeRed"] + row["rawRedMerlinDead"], row["rawRedGames"]),
                "finalBlueWinRate": pct(row["rawBlueMerlinAlive"], row["rawBlueGames"]),
                "missionWinRate": row["winRate"],
                "rawBlueThreeBlue": row["rawBlueMerlinAlive"] + row["rawBlueMerlinDead"],
                "merlinSurvivalRate": pct(row["rawBlueMerlinAlive"], row["rawBlueMerlinAlive"] + row["rawBlueMerlinDead"]),
                "expectedFinalWinRate": expected,
                "excessWinRate": rnd1(final - expected),
            }
            for key, value in checks.items():
                if row[key] != value:
                    yield f"{key} {row[key]} != {value}"
            if list(row["roleFinalWinRates"]) != ROLE_ORDER:
                yield "roleFinalWinRates keys"
            for key in ("firstPlayed", "lastPlayed"):
                if not isinstance(row[key], str) or (row[key] and len(row[key]) != 10):
                    yield f"{key} {row[key]!r}"
            if row["firstPlayed"] > row["lastPlayed"]:
                yield "firstPlayed after lastPlayed"
        self.check_all(check)

    def test_theory_when_present(self) -> None:
        """Rows written since schemaVersion 3 carry theory windows consistent with the row (4: plus
        roleWindows, the per-role windows of 角色理論)."""
        if not any("theory" in row for row in self.rows):
            self.skipTest("the committed cache predates the theory win rates")
        # The windows the cache was written with (its own leaderboard.config), not today's
        # LEADERBOARD_CONFIG: a changed mainGames / roleWindowGames must not fail the workflow
        # before it has regenerated the file.
        config = (self.cache.get("leaderboard") or {}).get("config") or {}
        windows = config.get("theoryWindows") or gc.theory_windows(config if "mainGames" in config else None)
        schema4 = (self.cache["overview"].get("schemaVersion") or 0) >= 4

        def check(row):
            theory = row["theory"]
            if list(theory) != (["roleWindows"] if schema4 else []) + [gc.theory_key(n) for n in windows] + ["career"]:
                yield f"theory keys {list(theory)}"
                return
            if schema4:
                yield from check_role_windows(theory["roleWindows"], row)
            total = int(row["totalGames"])
            for key, n in [(gc.theory_key(n), n) for n in windows] + [("career", 0)]:
                w = theory[key]
                # career carries 整體理論 once the cache is regenerated (older caches: the window fields only).
                expected = CAREER_FIELDS if key == "career" and "overallTheory" in w else THEORY_WINDOW_FIELDS
                if list(w) != expected:
                    yield f"{key} fields {list(w)}"
                    continue
                if (w["window"], w["games"]) != (n, min(n, total) if n else total):
                    yield f"{key} window/games {w['window']}/{w['games']}"
                for k in ("roleTheory", "positionTheory", "finalWinRate"):
                    if not 0 <= w[k] <= 100:
                        yield f"{key}.{k} {w[k]}"
                if not (0 <= w["sparseRoles"] <= 7 and 0 <= w["sparseSeats"] <= 10):
                    yield f"{key} sparse {w['sparseRoles']}/{w['sparseSeats']}"
                if w["from"] > w["to"]:
                    yield f"{key} from after to"
            if theory["career"]["finalWinRate"] != row["finalWinRate"]:
                yield "career.finalWinRate != finalWinRate"

        def check_role_windows(rw, row):
            if list(rw) != ROLE_WINDOWS_FIELDS or list(rw["roles"]) != ROLE_ORDER:
                yield f"roleWindows fields {list(rw)} / roles {list(rw.get('roles') or {})}"
                return
            min_cell = max(int(config.get("theoryMinCellGames", 3)), 1)
            games, full, sparse, tenths = 0, True, 0, 0.0
            for r, c in rw["roles"].items():
                # The last min(K_r, games as r) games as r, never more than the window.
                if list(c) != ["games", "wins", "window", "rate"] or not 0 <= c["wins"] <= c["games"] <= c["window"]:
                    yield f"roleWindows.roles.{r} {c}"
                    continue
                if c["games"] != min(c["window"], int(row["rawRoleGames"][r])):
                    yield f"roleWindows.roles.{r}.games {c['games']} (window {c['window']}, {row['rawRoleGames'][r]} games as {r})"
                if not 0 <= c["rate"] <= 100:
                    yield f"roleWindows.roles.{r}.rate {c['rate']}"
                games += c["games"]
                full = full and c["games"] >= c["window"]
                sparse += c["games"] < min_cell
                tenths += gc.ROLE_DEAL_TENTHS[r] * c["rate"]
            if (rw["games"], rw["fullWindows"], rw["sparseRoles"]) != (games, full, sparse):
                yield f"roleWindows games/fullWindows/sparseRoles {rw['games']}/{rw['fullWindows']}/{rw['sparseRoles']}"
            # The rates are rounded to one decimal, the sum was rounded once: allow that much drift.
            if abs(tenths / 10 - rw["roleTheory"]) > 0.1:
                yield f"roleWindows.roleTheory {rw['roleTheory']} != Σ deal x rate {tenths / 10:.2f}"
            if rw["from"] > rw["to"]:
                yield "roleWindows from after to"
        self.check_all(check)

    def test_role_outcomes_when_present(self) -> None:
        """roleOutcomes (schemaVersion 4) add up to the row's per-role games and per-side outcome counts."""
        if not any("roleOutcomes" in row for row in self.rows):
            self.skipTest("the committed cache predates roleOutcomes (schemaVersion 4)")

        def check(row):
            ro = row["roleOutcomes"]
            if list(ro) != ROLE_ORDER:
                yield f"roleOutcomes keys {list(ro)}"
                return
            for r in ROLE_ORDER:
                if sum(ro[r].values()) != row["rawRoleGames"][r]:
                    yield f"roleOutcomes.{r} adds up to {sum(ro[r].values())}, not rawRoleGames"
            for side, roles in (("Red", RED_ROLES), ("Blue", set(ROLE_ORDER) - RED_ROLES)):
                for outcome, field in (("三紅", "ThreeRed"), ("三藍死", "MerlinDead"), ("三藍活", "MerlinAlive")):
                    if sum(ro[r][outcome] for r in roles) != row[f"raw{side}{field}"]:
                        yield f"{side} {outcome} != raw{side}{field}"
        self.check_all(check)

    def test_seat_outcomes(self) -> None:
        """Own games (players.seatOutcomesSource = "games", round 5) or, before, the projected overall split."""
        if self.cache["players"].get(gc.SEAT_OUTCOMES_SOURCE_KEY) == gc.OUTCOME_SOURCE_GAMES:
            def check(row):
                seat_games = Counter()
                for key, cell in row["roleSeatStats"].items():
                    seat_games[key.partition("|")[2]] += int(cell["games"])
                for s in SEAT_ORDER:
                    o = row["seatOutcomes"][s]
                    n = o["threeRed"] + o["threeBlueDead"] + o["threeBlueAlive"]
                    if n != seat_games[gc.SEAT_LABELS[s]]:
                        yield f"seat {s}: {n} outcomes for {seat_games[gc.SEAT_LABELS[s]]} games"
                    elif n and (o["threeRedPct"], o["threeBlueDeadPct"], o["threeBlueAlivePct"]) != (
                            pct(o["threeRed"], n), pct(o["threeBlueDead"], n), pct(o["threeBlueAlive"], n)):
                        yield f"seat {s}: pcts"
            self.check_all(check)
            return
        overview = self.cache["overview"]
        projected = gc.projected_seat_outcomes_per_player(
            overview["seatPositionWinRates"], overview["outcomeBreakdown"], self.rows,
        )

        def check_legacy(row):
            if row["seatOutcomes"] != projected[row["name"]]:
                yield "seatOutcomes != projection"
            for s in SEAT_ORDER:
                played = row["seatWinRates"][s] > 0
                if (row["seatOutcomes"][s] == EMPTY_OUTCOME) == played:
                    yield f"seat {s}: projected iff seatWinRates > 0"
        self.check_all(check_legacy)

    def test_order_details_and_overview(self) -> None:
        games = [r["totalGames"] for r in self.rows]
        self.assertEqual(games, sorted(games, reverse=True))
        self.assertEqual(self.cache["players"]["total"], len(self.rows))
        self.assertEqual(self.cache["overview"]["totalPlayers"], len(self.rows))
        self.assertEqual(self.cache["playerDetails"], gc.compute_player_details(self.rows))
        self.assertEqual(list(self.cache["playerDetails"]), [r["name"] for r in self.rows])
        top = gc.compute_overview([], self.rows)
        self.assertEqual(self.cache["overview"]["topPlayersByTheory"], top["topPlayersByTheory"])
        # A cache older than schemaVersion 4 has no outcomes / redGames / blueGames in these rows.
        committed = self.cache["overview"]["topPlayersByGames"]
        self.assertEqual(committed, [{k: row[k] for k in old} for old, row in zip(committed, top["topPlayersByGames"])])
        self.assertEqual(len(committed), len(top["topPlayersByGames"]))


# ---------------------------------------------------------------------------
# Replay of the 2026-04-26 rebuild from the checked-in 牌譜 snapshot
# ---------------------------------------------------------------------------

SNAPSHOT = Path(__file__).resolve().parent / "sheets_cache.json"
# player name -> key table shared with the TS matcher's test (src/__tests__/PlayerNameLookup.test.ts).
NAME_KEY_CASES = Path(__file__).resolve().parent / "src" / "__tests__" / "fixtures" / "player_name_keys.json"
# AI騎士 名字（站長 2026-11-26）：同 src/__tests__/KnightNames.test.ts。
KNIGHT_NAME_CASES = Path(__file__).resolve().parent / "src" / "__tests__" / "fixtures" / "knight_names.json"
REBUILD_FINGERPRINT = {"totalGames": 2146, "totalPlayers": 198, "threeRed": 999, "threeBlueDead": 499, "threeBlueAlive": 648}
GAME_1276_PLAYERS = ['Tovo Wren', 'Ilse Marr', 'Quill Fen', 'Fable Alder', 'Fable Birch', 'Fable Cedar', 'Fable Elm', 'Fable Fir', 'Fable Hazel', 'Fable Willow']


def rebuild_outcome(row: list[str], idx: dict[str, int]) -> str:
    """The outcome rule of the one-shot rebuild (reverse-engineered): it ignored 結果.

    Any "x" in a 第N局成功失敗 string counts as a failed mission (wrong for the 10-player
    4th mission, which needs two fails); with 3 failed -> 三紅; else 刺殺 decides when
    recorded (Merlin's seat -> 三藍死, other seat -> 三藍活); else 3 clean missions -> 三藍活,
    otherwise 三紅.
    """
    results = [row[idx[c]].strip().lower() for c in ROUND_RESULT_COLS]
    fails = sum(1 for r in results if r and "x" in r)
    passes = sum(1 for r in results if r and "x" not in r)
    kill = row[idx["刺殺"]].strip()
    if fails >= 3:
        return "三紅"
    if kill:
        return "三藍死" if kill == row[idx["配置"]].strip()[5] else "三藍活"
    return "三藍活" if passes >= 3 else "三紅"


class RebuildReplayTest(unittest.TestCase):
    """sheets_cache.json holds a 2026-04-03 copy of the 牌譜 tab (2146 games). Fed the same
    inputs as the rebuild -- its outcome rule, and row 1276 (配置 '206415\\r') without its
    names and result, as its export lost them -- this script reproduces the committed
    players and playerDetails byte for byte. Skipped once a refresh replaced that cache.
    """

    @classmethod
    def setUpClass(cls) -> None:
        if not (COMMITTED_CACHE.exists() and SNAPSHOT.exists()):
            raise unittest.SkipTest("analysis_cache.json or sheets_cache.json not found")
        cls.committed = json.loads(COMMITTED_CACHE.read_text(encoding="utf-8"))
        overview = cls.committed.get("overview", {})
        found = {"totalGames": overview.get("totalGames"), "totalPlayers": overview.get("totalPlayers"),
                 **{k: overview.get("outcomeBreakdown", {}).get(k) for k in ("threeRed", "threeBlueDead", "threeBlueAlive")}}
        if found != REBUILD_FINGERPRINT:
            raise unittest.SkipTest(f"the committed cache is no longer the 2026-04-26 rebuild ({found})")
        cls.log = json.loads(SNAPSHOT.read_text(encoding="utf-8")).get("牌譜") or []
        if len(gc.parse_game_log(cls.log)) != 2146:
            raise unittest.SkipTest("sheets_cache.json is not the 2146-game snapshot")
        cls.idx = {h: i for i, h in enumerate(cls.log[0])}

    def build(self, log: list[list[str]]) -> dict:
        cache, _ = gc.assemble_cache(
            gc.build_cache(gc.parse_game_log(log)), None,
            strength_builder=lambda players: {"perPlayer": {}}, placeholder_builders={},
        )
        return cache

    def test_rebuild_inputs_reproduce_players_byte_for_byte(self) -> None:
        idx = self.idx
        log = [self.log[0]]
        for raw in self.log[1:]:
            row = list(raw)
            if row[idx["流水號"]].strip() == "1276":
                row = [v if h in ("流水號", "文字記錄", "配置") else "" for h, v in zip(self.log[0], row)]
            if row[idx["流水號"]].strip() and len(row[idx["配置"]].strip()) == 6:
                row[idx["結果"]] = rebuild_outcome(row, idx)  # 1276 -> 三紅 (nothing recorded)
            log.append(row)
        cache = self.build(log)

        def dump(value: object) -> str:
            return json.dumps(value, ensure_ascii=False, indent=2)

        # seatOutcomes are the players' own games since round 5 (the rebuild projected the overall split).
        def rebuild_fields(row: dict, committed_row: dict) -> dict:
            return {k: (committed_row.get(k) if k == "seatOutcomes" else v) for k, v in old_fields(row).items()}

        committed_rows = {r["name"]: r for r in self.committed["players"]["players"]}
        players = {"players": [rebuild_fields(r, committed_rows.get(r["name"], {})) for r in cache["players"]["players"]],
                   "total": cache["players"]["total"]}
        details = {n: {**d, "player": old_fields(d["player"])} for n, d in cache["playerDetails"].items()}
        self.assertEqual(dump(players), dump(self.committed["players"]))
        self.assertEqual(dump(details), dump(self.committed["playerDetails"]))
        for key in ("totalGames", "totalPlayers", "redWinRate", "blueWinRate", "merlinKillRate",
                    "outcomeBreakdown", "topPlayersByTheory", "topPlayersByGames"):
            self.assertEqual(cache["overview"][key], self.committed["overview"][key], key)

    def test_first_refresh_from_this_data_passes_the_guards(self) -> None:
        cache = self.build(self.log)  # what the refresh computes: 結果 as written, all names
        self.assertEqual(gc.validate_new_cache(cache, self.committed), [])
        old = {p["name"]: p["totalGames"] for p in self.committed["players"]["players"]}
        gained = {p["name"]: p["totalGames"] - old[p["name"]] for p in cache["players"]["players"]
                  if p["totalGames"] != old.get(p["name"])}
        self.assertEqual(gained, {name: 1.0 for name in GAME_1276_PLAYERS})
        self.assertEqual(cache["overview"]["outcomeBreakdown"]["threeRed"], 971)


# ---------------------------------------------------------------------------
# End to end with a fake spreadsheet (no network)
# ---------------------------------------------------------------------------

E2E_PLAYERS = ["玩家甲", "玩家乙", "玩家丙"]


def fake_tabs(n_games: int = 4) -> dict[str, list[list[str]]]:
    configs = ["123456", "987654", "246802", "135790"]
    outcomes = ["三紅", "三藍活", "三藍死", "三藍活"]
    seats = E2E_PLAYERS + [""] * 7
    games = [LOG_HEADERS] + [log_row(f"T{i}", configs[i % 4], outcomes[i % 4], seats) for i in range(n_games)]
    return {"牌譜": games}


class FakeSheet:
    def __init__(self, tabs: dict[str, list[list[str]]]):
        self.tabs = tabs

    def worksheet(self, name: str):
        if name not in self.tabs:
            raise WorksheetNotFound(name)
        return mock.Mock(get_all_values=lambda: [list(r) for r in self.tabs[name]])


# Stands in for the gspread module (only `exceptions.WorksheetNotFound` is touched
# once open_spreadsheet is faked), so the test runs with or without gspread installed.
GSPREAD_STUB = mock.Mock(exceptions=mock.Mock(WorksheetNotFound=WorksheetNotFound))


class EndToEndTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.out = Path(self.tmp.name) / "analysis_cache.json"
        self.summary = Path(self.tmp.name) / "step_summary.md"
        self.tabs = fake_tabs()
        self.patches = [
            quiet_env(**{gc.ENV_CREDENTIALS_JSON: json.dumps(FAKE_KEY), gc.ENV_AS_OF: AS_OF.isoformat()}),
            mock.patch.object(gc, "open_spreadsheet", lambda source, sheet_id: FakeSheet(self.tabs)),
            mock.patch.object(gc, "gspread", GSPREAD_STUB),
            # No aliases unless a test writes this file (the repo's own: PlayerAliasTest).
            mock.patch.object(gc, "ALIASES_PATH", Path(self.tmp.name) / "aliases" / "player_aliases.json"),
            # 裁定同樣只在測試自己寫檔時才有（repo 的那份指的是真的局號）。
            mock.patch.object(gc, "CORRECTIONS_PATH", Path(self.tmp.name) / "aliases" / "game_db_corrections.json"),
        ]
        for p in self.patches:
            p.start()

    def tearDown(self) -> None:
        for p in reversed(self.patches):
            p.stop()
        self.tmp.cleanup()

    def run_main(self, *args: str, summary: bool = False, as_of: str | None = None,
                 actions: bool = False) -> tuple[int, str]:
        out, err = io.StringIO(), io.StringIO()
        env = {"GITHUB_STEP_SUMMARY": str(self.summary)} if summary else {}
        if as_of:
            env[gc.ENV_AS_OF] = as_of
        if actions:
            env["GITHUB_ACTIONS"] = "true"
        with redirect_stdout(out), redirect_stderr(err), mock.patch.dict(os.environ, env):
            rc = gc.main(["--output", str(self.out), *args])
        return rc, out.getvalue() + err.getvalue()

    def files(self) -> list[str]:
        return sorted(p for p in os.listdir(self.tmp.name) if p != self.summary.name)

    def owner_rules(self, **doc: object) -> None:
        """player_aliases.json，從下一次執行起生效。"""
        gc.ALIASES_PATH.parent.mkdir(parents=True, exist_ok=True)
        gc.ALIASES_PATH.write_text(json.dumps({"aliases": {}, **doc}), encoding="utf-8")

    def retype(self, row: int, seat: str, name: str) -> None:
        """牌譜分頁第 `row` 局（split_log 的流水號）的座位 `seat` 改打成 `name`。"""
        self.tabs["牌譜"][row][LOG_HEADERS.index(gc.PLAYER_COLUMNS[seat])] = name

    def assert_loss_refused(self, *, dataset: bool = True) -> None:
        if not dataset:
            self.out.with_name(gc.GAMES_OUTPUT_NAME).unlink()
        rc, log = self.run_main("--compare", actions=True)
        self.assertEqual(rc, gc.EXIT_DATA, log)
        self.assertIn("1 existing player(s) would have fewer games", log)

    def test_renamed_split_name_passes_the_guard_and_a_retyped_seat_does_not(self) -> None:
        """The nightly refresh after the owner renamed a split rule's "as" name: the dry run passes (it used
        to exit 4 with "1 of them gone"); a seat of that player retyped to another name still exits 4."""
        aliases_path = gc.ALIASES_PATH
        aliases_path.parent.mkdir(parents=True)
        self.tabs["牌譜"] = split_log()
        aliases_path.write_text(json.dumps(SPLIT_DOC), encoding="utf-8")
        rc, log = self.run_main()
        self.assertEqual(rc, 0, log)
        aliases_path.write_text(json.dumps(RENAMED_SPLIT_DOC), encoding="utf-8")
        rc, log = self.run_main("--compare", actions=True, summary=True)
        self.assertEqual(rc, 0, log)
        self.assertIn("拆分改名：1 個舊名字", log)
        self.assertIn("守門：通過", log)
        self.assertNotRegex(log + self.summary.read_text(encoding="utf-8"), "Orla|Wynn|Ilse|Tovo")
        self.tabs["牌譜"][4][LOG_HEADERS.index(gc.PLAYER_COLUMNS["1"])] = "Zed Moss"
        rc, log = self.run_main("--compare", actions=True)
        self.assertEqual(rc, gc.EXIT_DATA, log)
        self.assertIn("1 existing player(s) would have fewer games", log)
        self.assertNotIn("拆分改名", log)
        self.assertNotRegex(log, "Orla|Wynn|Ilse|Tovo|Zed")

    def test_seat_fix_on_a_hand_edited_doubled_game(self) -> None:
        """GitHub #577 (S968): the record seated 辛 on 7 and 8; the owner's fix said 6 is Orla Pike, 7 is 己,
        8 as recorded. Then the Sheet itself was edited (8 typed as Orla Pike), so the fix seated Orla Pike
        twice and 辛 nowhere: refused (辛 lost two games, the fix explains one). With seat 8 written into the
        fix the game is right whatever the Sheet says, and the guard passes: 辛 keeps the game, minus the
        double count."""
        aliases_path = gc.ALIASES_PATH
        aliases_path.parent.mkdir(parents=True)
        col = {s: LOG_HEADERS.index(gc.PLAYER_COLUMNS[s]) for s in "678"}
        self.tabs["牌譜"] = SeatFixTest.doubled_log(40, "2")
        rc, log = self.run_main()
        self.assertEqual(rc, 0, log)
        self.assertIn("1 game(s) list one player on two seats", log)
        before = {p["name"]: p["totalGames"] for p in json.loads(self.out.read_text(encoding="utf-8"))["players"]["players"]}
        self.assertEqual(before["辛"], 41.0)
        self.tabs["牌譜"][2][col["8"]] = "Orla Pike"  # the hand edit
        fix = {"game": "S2", "seats": {"6": "Orla Pike", "7": "己"}}
        aliases_path.write_text(json.dumps({"aliases": {}, "seatFixes": [fix]}), encoding="utf-8")
        rc, log = self.run_main("--compare", actions=True)
        self.assertEqual(rc, gc.EXIT_DATA, log)
        self.assertIn("1 existing player(s) would have fewer games", log)
        self.assertIn("1 game(s) list one player on two seats", log)
        fix["seats"]["8"] = "辛"
        aliases_path.write_text(json.dumps({"aliases": {}, "seatFixes": [fix]}), encoding="utf-8")
        rc, log = self.run_main("--compare", actions=True, summary=True)
        self.assertEqual(rc, 0, log)
        self.assertIn("守門：通過", log)
        self.assertNotIn("one player on two seats", log)
        self.assertNotRegex(log + self.summary.read_text(encoding="utf-8"), "Orla|Ilse|Tovo")
        rc, log = self.run_main()
        self.assertEqual(rc, 0, log)
        after = {p["name"]: p["totalGames"] for p in json.loads(self.out.read_text(encoding="utf-8"))["players"]["players"]}
        self.assertEqual((after["辛"], after["己"], after["Orla Pike"]), (40.0, before["己"], 1.0))
        # Strict elsewhere: the same hand edit in a game no fix names is still refused.
        self.tabs["牌譜"][4][col["7"]] = "辛"  # S4 doubled too (庚 loses that game: the owner accepts it)
        self.assertEqual(self.run_main("--allow-shrink")[0], 0)
        self.tabs["牌譜"][4][col["7"]] = "Zed Moss"
        rc, log = self.run_main("--compare", actions=True)
        self.assertEqual(rc, gc.EXIT_DATA, log)
        self.assertIn("1 existing player(s) would have fewer games", log)

    def test_an_undoubling_is_allowed_once_not_every_night(self) -> None:
        """The Sheet keeps S2 doubled and the fix un-doubles it every night: the first refresh after the fix
        may lose 辛's double count; once the committed cache has it right, nothing is allowed any more, so a
        later lost game of 辛 elsewhere is refused."""
        aliases_path = gc.ALIASES_PATH
        aliases_path.parent.mkdir(parents=True)
        self.tabs["牌譜"] = SeatFixTest.doubled_log(40, "2")
        self.assertEqual(self.run_main()[0], 0)
        aliases_path.write_text(json.dumps({"aliases": {}, "seatFixes": [{"game": "S2", "seats": {"7": "庚"}}]}),
                                encoding="utf-8")
        rc, log = self.run_main()
        self.assertEqual(rc, 0, log)
        self.tabs["牌譜"][4][LOG_HEADERS.index(gc.PLAYER_COLUMNS["8"])] = "Zed Moss"  # 辛 retyped in S4
        rc, log = self.run_main("--compare", actions=True)
        self.assertEqual(rc, gc.EXIT_DATA, log)
        self.assertIn("1 existing player(s) would have fewer games", log)

    def test_an_undoubling_without_the_committed_dataset_is_refused(self) -> None:
        """The existing cache was written with a games dataset (gamesKey) that is gone now: the guard has
        nothing to compare the doubled game with and allows no un-doubled seat (fails closed)."""
        aliases_path = gc.ALIASES_PATH
        aliases_path.parent.mkdir(parents=True)
        self.tabs["牌譜"] = SeatFixTest.doubled_log(40, "2")
        self.assertEqual(self.run_main()[0], 0)
        self.out.with_name(gc.GAMES_OUTPUT_NAME).unlink()
        aliases_path.write_text(json.dumps({"aliases": {}, "seatFixes": [{"game": "S2", "seats": {"7": "庚"}}]}),
                                encoding="utf-8")
        rc, log = self.run_main("--compare", actions=True)
        self.assertEqual(rc, gc.EXIT_DATA, log)
        self.assertIn("1 existing player(s) would have fewer games", log)

    def test_a_seat_fix_allowance_is_given_once_not_every_night(self) -> None:
        """GitHub #583：試算表一直是原紀錄、更正每晚重套。第一晚 庚 少了 S2 那一局是更正說的，放行；進了快取以後，他在
        S4 真的少一局就要擋下，不管每局資料集還在（比得出 S2 早就沒有他）還是不見了（沒得比）。"""
        self.tabs["牌譜"] = split_log()
        self.assertEqual(self.run_main()[0], 0)
        self.owner_rules(seatFixes=[{"game": "S2", "seats": {"7": "Orla Pike"}}])
        rc, log = self.run_main()
        self.assertEqual(rc, 0, log)
        self.assertEqual(self.run_main("--compare")[0], 0)  # 隔天試算表沒動：照常通過
        self.retype(4, "7", "Zed Moss")
        self.assert_loss_refused()
        self.assert_loss_refused(dataset=False)
        self.retype(4, "7", "庚")
        rc, log = self.run_main("--compare")  # 資料集不見、但沒有人少局：不用額度，照常通過
        self.assertEqual(rc, 0, log)
        self.assertIn("每局資料集不見或跟快取對不上", log)

    def test_a_split_allowance_is_given_once_not_every_night(self) -> None:
        """GitHub #583：拆分也一樣，第一晚把 3 局算給另一個人是規則說的；之後同一位在別局少 3 局要擋下。"""
        self.tabs["牌譜"] = split_log()
        self.owner_rules(aliases=SPLIT_DOC["aliases"])
        self.assertEqual(self.run_main()[0], 0)
        self.owner_rules(**SPLIT_DOC)
        rc, log = self.run_main()
        self.assertEqual(rc, 0, log)
        self.assertEqual(self.run_main("--compare")[0], 0)
        for game in (8, 9, 11):
            self.retype(game, "1", "Zed Moss")
        self.assert_loss_refused()
        self.assert_loss_refused(dataset=False)

    def test_a_retyped_seat_in_a_fixed_game_is_not_the_fix(self) -> None:
        """GitHub #583：S2 把 辛 寫在 7、8 號，更正把 7 號給 庚，快取裡 辛 剩 8 號。之後 8 號被改打成別人：紀錄上更正照樣
        拿走 7 號，但那一局不見的是 8 號，要擋下。"""
        self.tabs["牌譜"] = SeatFixTest.doubled_log(40, "2")
        self.owner_rules(seatFixes=[{"game": "S2", "seats": {"7": "庚"}}])
        self.assertEqual(self.run_main()[0], 0)
        self.retype(2, "8", "Zed Moss")
        self.assert_loss_refused()

    def test_a_fix_and_a_split_in_one_game_explain_both_seats_once(self) -> None:
        """GitHub #583 第 3 點：S2 把 辛 寫在 7、8 號（快取算兩局）；更正把 7 號給 庚，拆分把 8 號算成另一個人。辛 少兩局都有
        規則說明，第一晚放行；第二晚起沒有額度。"""
        self.tabs["牌譜"] = SeatFixTest.doubled_log(40, "2")
        self.assertEqual(self.run_main()[0], 0)
        self.owner_rules(seatFixes=[{"game": "S2", "seats": {"7": "庚"}}],
                         splits={"辛": [{"as": "Zed Ash", "games": ["S2"]}]})
        rc, log = self.run_main()
        self.assertEqual(rc, 0, log)
        self.assertEqual(self.run_main("--compare")[0], 0)
        self.retype(4, "8", "Zed Moss")
        self.assert_loss_refused()

    def test_a_split_with_a_seat_can_be_rewritten_to_someone_else(self) -> None:
        """拆分指定座位時，原本的名字還坐在那一局（S2 把 辛 寫在 7、8 號，只有 7 號是別人）。改寫成另一個人，舊規則的那個人少一局
        是規則說的，不用 --allow-shrink；他在別局真的少一局照樣擋下，跟改寫同一晚也一樣。"""
        self.tabs["牌譜"] = SeatFixTest.doubled_log(40, "2")
        self.retype(10, "3", "Zed Ash")  # 他在別局也有紀錄，所以不是整個人改名（split_renames）
        self.owner_rules(splits={"辛": [{"as": "Zed Ash", "games": ["S2"], "seat": "7"}]})
        self.assertEqual(self.run_main()[0], 0)
        self.owner_rules(splits={"辛": [{"as": "Orla Pike", "games": ["S2"], "seat": "7"}]})
        self.retype(10, "3", "Zed Moss")
        self.assert_loss_refused()
        self.retype(10, "3", "Zed Ash")
        rc, log = self.run_main()
        self.assertEqual(rc, 0, log)
        self.assertEqual(self.run_main("--compare")[0], 0)
        self.retype(10, "3", "Zed Moss")
        self.assert_loss_refused()

    def test_a_split_renamed_to_a_known_player_does_not_hide_that_players_loss(self) -> None:
        """整條拆分改寫成另一位本來就有局數的玩家：只改寫就放行；他自己的局同一晚少一局（或跟拿到的一樣多）都要擋下。
        挑整局、指定座位、用日期挑局的規則都一樣。"""
        rules = {
            "games": ({"games": ["S3", "S4", "S5"]}, 4),
            "seat": ({"games": ["S5"], "seat": "4"}, 1),
            "dates": ({"from": s_date(2), "to": s_date(5)}, 5),
        }
        own = (10, 12, 14, 16, 18)  # Wynn Hale 自己的局
        self.tabs["牌譜"] = split_log()
        self.retype(5, "4", "Ilse Marr")  # S5 寫了她兩次
        for game in own:
            self.retype(game, "3", "Wynn Hale")
        for kind, (rule, taken) in rules.items():
            with self.subTest(kind):
                self.owner_rules(aliases=SPLIT_DOC["aliases"], splits={"Tovo Wren": [{"as": "Orla Pike", **rule}]})
                rc, log = self.run_main("--allow-shrink")
                self.assertEqual(rc, 0, log)
                self.owner_rules(aliases=SPLIT_DOC["aliases"], splits={"Tovo Wren": [{"as": "Wynn Hale", **rule}]})
                rc, log = self.run_main("--compare")
                self.assertEqual(rc, 0, log)
                self.assertIn("拆分改名：1 個舊名字", log)
                for lost in {1, taken}:
                    for game in own[:lost]:
                        self.retype(game, "3", "Zed Moss")
                    self.assert_loss_refused()
                    for game in own[:lost]:
                        self.retype(game, "3", "Wynn Hale")

    def test_a_fix_of_a_discord_import_game_is_compared_with_that_game(self) -> None:
        """Discord匯入 的局在資料集裡的局號就是更正用的 D<hash>：一樣只在上一版那一局還算兩次時給一次。"""
        post = "1571000000000000001"
        game = gc.split_game_id(gc.merge_game_logs(
            [LOG_HEADERS], [LOG_HEADERS, log_row(post, "135790", "三紅", SEAT_NAMES)]).games[0])
        self.assertRegex(game, r"^D[0-9a-f]{10}$")
        names = SEAT_NAMES[:6] + ["辛"] + SEAT_NAMES[7:]  # 辛 on 7 and 8
        self.tabs["牌譜"] = split_log()
        self.tabs[gc.DISCORD_IMPORT_TAB] = [LOG_HEADERS, log_row(post, "135790", "三紅", names, date="2026-07-01")]
        self.assertEqual(self.run_main()[0], 0)
        self.owner_rules(seatFixes=[{"game": game, "seats": {"7": "庚"}}])
        rc, log = self.run_main()
        self.assertEqual(rc, 0, log)
        self.retype(4, "8", "Zed Moss")
        self.assert_loss_refused()

    def test_a_fix_written_the_night_its_game_moves_into_the_log(self) -> None:
        """Discord匯入 的局後來也記進 牌譜：局號從 D<hash> 換成 S<流水號>，還是同一局。同一天才寫的更正一樣給一次額度，之後不再給；
        沒有更正、只是搬過來時把名字打錯，照樣擋下。"""
        names = SEAT_NAMES[:6] + ["辛"] + SEAT_NAMES[7:]  # 辛 on 7 and 8
        self.tabs["牌譜"] = split_log()
        self.tabs[gc.DISCORD_IMPORT_TAB] = [LOG_HEADERS, log_row("1571000000000000001", "135790", "三紅", names, date="2026-07-01")]
        self.assertEqual(self.run_main()[0], 0)
        self.tabs["牌譜"].append(log_row("41", "135790", "三紅", names, date="2026-07-01"))
        self.assertEqual(self.run_main("--compare")[0], 0)  # 只是搬過來：沒有人少局
        self.retype(41, "7", "庚")
        self.assert_loss_refused()
        self.retype(41, "7", "辛")
        self.owner_rules(seatFixes=[{"game": "S41", "seats": {"7": "庚"}}])
        rc, log = self.run_main()
        self.assertEqual(rc, 0, log)
        self.retype(4, "8", "Zed Moss")
        self.assert_loss_refused()

    def test_raw_export_uses_current_merged_rows_even_when_cache_unchanged(self) -> None:
        self.assertEqual(self.run_main()[0], 0)
        first = self.out.read_bytes()
        raw = Path(self.tmp.name) / "raw-sheets.json"
        rc, log = self.run_main("--export-raw-sheets", str(raw), actions=True, summary=True)
        self.assertEqual(rc, 0, log)
        self.assertEqual(self.out.read_bytes(), first)
        self.assertEqual(json.loads(raw.read_text(encoding="utf-8")), {"牌譜": self.tabs["牌譜"]})
        self.assertEqual(stat.S_IMODE(raw.stat().st_mode), 0o600)
        self.assertIn("牌譜暫存匯出：4 列", log)
        self.assertNotIn(str(raw), log + self.summary.read_text(encoding="utf-8"))
        self.assertNotIn(self.tabs["牌譜"][1][LOG_HEADERS.index("文字記錄")], log)
        self.assertFalse(any(name in log for name in E2E_PLAYERS))

    def test_raw_export_refuses_compare_repo_and_cache_paths_before_fetch(self) -> None:
        raw = Path(self.tmp.name) / "raw-sheets.json"
        targets = [(["--compare"], raw), ([], gc.OUTPUT_PATH.parent / "raw-sheets.json"), ([], self.out)]
        with mock.patch.object(gc, "open_spreadsheet") as fetch:
            for args, target in targets:
                rc, log = self.run_main(*args, "--export-raw-sheets", str(target))
                self.assertEqual(rc, gc.EXIT_CONFIG)
                self.assertNotIn(str(target), log)
            fetch.assert_not_called()
        self.assertFalse(raw.exists())

    def test_raw_export_guard_failure_writes_no_export(self) -> None:
        self.assertEqual(self.run_main()[0], 0)
        self.tabs["牌譜"].pop()
        raw = Path(self.tmp.name) / "raw-sheets.json"
        rc, _ = self.run_main("--export-raw-sheets", str(raw))
        self.assertEqual(rc, gc.EXIT_DATA)
        self.assertFalse(raw.exists())

    def test_raw_export_failure_does_not_log_path_or_replace_cache(self) -> None:
        self.assertEqual(self.run_main()[0], 0)
        before = self.out.read_bytes()
        raw = Path(self.tmp.name) / "missing" / "raw-sheets.json"
        rc, log = self.run_main("--export-raw-sheets", str(raw))
        self.assertEqual(rc, gc.EXIT_DATA)
        self.assertNotIn(str(raw), log)
        self.assertEqual(self.out.read_bytes(), before)

    def test_refresh_carry_over_idempotence_and_guard(self) -> None:
        rc, log = self.run_main()  # first ever run: no previous file
        self.assertEqual(rc, 0, log)
        first = json.loads(self.out.read_text(encoding="utf-8"))
        self.assertEqual(first["overview"]["totalGames"], 4)
        self.assertEqual(set(first), set(gc.SHEET_SECTIONS) | {"strength", "featureStudies"})
        self.assertEqual([p["name"] for p in first["players"]["players"]], E2E_PLAYERS)
        self.assertEqual(first["players"]["players"][0]["totalGames"], 4.0)
        self.assertEqual(first["overview"]["schemaVersion"], 4)
        self.assertEqual(first["leaderboard"]["asOf"], AS_OF.isoformat())
        self.assertEqual(first["leaderboard"]["boards"], [])  # fixture games have no 日期時間
        self.assertEqual(first["leaderboard"]["dates"], {"parsed": 0, "unparsed": 4, "earliest": "", "latest": ""})
        self.assertEqual([f["loopId"] for f in first["featureStudies"]["features"]], ["L141", "L139"])  # no previous file: the two live studies

        first["featureStudies"] = {
            "generatedAt": "2026-04-27T15:04:56+08:00", "sampleSize": {"games": 2146, "lakeLinks": 4064},
            "features": [{"loopId": "L141", "visualType": "bar", "data": {}}, L143_FIXTURE()],
        }
        first["archetype"] = {"perPlayer": {"玩家甲": {"hasData": True}}}
        self.out.write_text(json.dumps(first, ensure_ascii=False, indent=2), encoding="utf-8")

        self.tabs["牌譜"].append(self.tabs["牌譜"][1][:])  # one new game in the Sheet
        self.tabs["牌譜"][-1][0] = "T9"
        rc, log = self.run_main()
        self.assertEqual(rc, 0, log)
        second_bytes = self.out.read_bytes()
        second = json.loads(second_bytes)
        self.assertEqual(second["overview"]["totalGames"], 5)
        self.assertEqual(second["players"]["players"][0]["totalGames"], 5.0)
        studies = second["featureStudies"]  # carried over, L141 and L143 recomputed in place, L139 added
        self.assertEqual(list(studies), ["generatedAt", "sampleSize", "features"])
        self.assertEqual((studies["generatedAt"], studies["sampleSize"]["games"]), (AS_OF.isoformat(), 5))
        self.assertEqual([f["loopId"] for f in studies["features"]], ["L141", "L143", "L139"])
        self.assertEqual(studies["features"][0]["visualType"], "lakeClaim")
        self.assertEqual(studies["features"][1]["sampleSize"], {"games": 5, "attempts": 0})  # no 刺殺 in the fixture games
        self.assertEqual(studies["features"][1]["computedAt"], AS_OF.isoformat())
        self.assertIn("座位輪替", studies["features"][1]["oneLineHook"])
        self.assertEqual(second["archetype"]["perPlayer"]["玩家甲"], {"hasData": True})
        self.assertFalse(second["archetype"]["perPlayer"]["玩家乙"]["hasData"])  # placeholder for the rest
        carried_line = next(line for line in log.splitlines() if "carried over from the existing cache" in line)
        self.assertIn("archetype (+2 placeholder rows)", carried_line)
        self.assertIn("featureStudies", carried_line)

        rc, _ = self.run_main()  # unchanged Sheet -> byte-identical file (workflow sees no diff)
        self.assertEqual(rc, 0)
        self.assertEqual(self.out.read_bytes(), second_bytes)

        name_cols = [LOG_HEADERS.index(gc.PLAYER_COLUMNS[s]) for s in gc.SEATS]
        for row in self.tabs["牌譜"][1:]:  # player names wiped -> refuse, keep file
            for i in name_cols:
                row[i] = ""
        rc, log = self.run_main("--allow-shrink")
        self.assertEqual(rc, gc.EXIT_DATA)
        self.assertIn("players.players is empty", log)
        self.assertEqual(self.out.read_bytes(), second_bytes)
        self.assertEqual(self.files(), ["analysis_cache.json", "games_cache.json"])

    def test_next_day_without_new_games_writes_nothing(self) -> None:
        self.assertEqual(self.run_main()[0], 0)
        first_bytes = self.out.read_bytes()
        next_day = (AS_OF + dt.timedelta(days=1)).isoformat()

        rc, log = self.run_main(as_of=next_day)  # the clock moved on, the Sheet did not
        self.assertEqual(rc, 0, log)
        self.assertEqual(self.out.read_bytes(), first_bytes)  # not rewritten: the workflow has nothing to commit
        self.assertIn("only by the as-of day", log)
        self.assertIn("not written", log)
        self.assertEqual(self.files(), ["analysis_cache.json", "games_cache.json"])

        rc, log = self.run_main("--compare", as_of=next_day, summary=True)  # the preview says so too
        self.assertEqual(rc, 0, log)
        self.assertIn("守門：通過；與現有快取（asOf 2026-10-12）只差 asOf 日期", self.summary.read_text(encoding="utf-8"))
        self.assertEqual(self.out.read_bytes(), first_bytes)

        self.tabs["牌譜"].append(log_row("T9", "123456", "三紅", E2E_PLAYERS + [""] * 7))  # a new game: written, on the new day
        rc, log = self.run_main(as_of=next_day)
        self.assertEqual(rc, 0, log)
        written = json.loads(self.out.read_bytes())
        self.assertEqual(written["overview"]["totalGames"], 5)
        self.assertEqual(written["leaderboard"]["asOf"], next_day)
        self.assertEqual(written["featureStudies"]["generatedAt"], next_day)
        self.assertEqual(written["featureStudies"]["features"][0]["computedAt"], next_day)

    def test_first_refresh_after_the_name_merge(self) -> None:
        """The existing file was written before names were merged (Echo / ECHO / ｅｃｈｏ as three
        players); the refresh merges them, passes the guards, logs counts only, and the next day
        writes nothing (only_the_day_changed replays the merged names)."""
        spellings = ["Echo", "ECHO", "ｅｃｈｏ ", "Echo"]
        self.tabs["牌譜"] = [LOG_HEADERS] + [
            log_row(f"E{i}", "123456", ("三紅", "三藍活", "三藍死")[i % 3],
                    [spellings[i % 4], "玩家乙"] + [""] * 8, date=f"2026/10/{i + 1:02d}")
            for i in range(12)
        ]
        no_merge = mock.patch.object(gc, "canonicalize_player_names",
                                     lambda games, aliases=gc.NO_ALIASES: (games, gc.NameMerge()))
        with no_merge:
            self.assertEqual(self.run_main()[0], 0)
        old = json.loads(self.out.read_text(encoding="utf-8"))
        self.assertEqual(sorted(old["playerDetails"]), sorted(["Echo", "ECHO", "ｅｃｈｏ", "玩家乙"]))

        rc, log = self.run_main(summary=True)
        self.assertEqual(rc, 0, log)
        new = json.loads(self.out.read_text(encoding="utf-8"))
        self.assertEqual(sorted(new["playerDetails"]), ["Echo", "玩家乙"])
        self.assertEqual(new["players"]["players"][0]["totalGames"], 12.0)
        newcomers = next(b for b in new["leaderboard"]["boards"] if b["id"] == "newcomers")
        self.assertEqual([r["name"] for r in newcomers["rows"]], ["Echo", "玩家乙"])  # 12 games: over the 10 needed
        self.assertIn("Player names: 2 spelling(s) that differ only by letter case / full- or half-width folded "
                      "into 1 player(s)", log)
        summary = self.summary.read_text(encoding="utf-8")
        self.assertIn("只差大小寫／全半形的名字：2 個寫法併入 1 位玩家", summary)
        for spelling in ("ECHO", "ｅｃｈｏ"):
            self.assertNotIn(spelling, log + summary)
        merged_bytes = self.out.read_bytes()

        rc, log = self.run_main(as_of=(AS_OF + dt.timedelta(days=1)).isoformat())
        self.assertEqual(rc, 0, log)
        self.assertIn("only by the as-of day", log)
        self.assertEqual(self.out.read_bytes(), merged_bytes)

    def test_alias_file_merges_a_player_on_the_next_refresh(self) -> None:
        """player_aliases.json gains two old names of a player (made-up names): the next refresh shows
        their games under the official name, passes the guards, names nobody in the public log and
        summary, and the day after writes nothing. A malformed file stops the run (exit 2)."""
        old_names = ["Tovo Wren", "Quill Fen", "Ilse Marr", "Tovo Wren"]
        self.tabs["牌譜"] = [LOG_HEADERS] + [
            log_row(f"A{i}", "123456", ("三紅", "三藍活", "三藍死")[i % 3],
                    [old_names[i % 4], "玩家乙"] + [""] * 8, date=f"2026/10/{i + 1:02d}")
            for i in range(12)
        ]
        alias_file = gc.ALIASES_PATH  # setUp: in the temp dir, not there yet
        alias_file.parent.mkdir()
        self.assertEqual(self.run_main()[0], 0)
        old = json.loads(self.out.read_text(encoding="utf-8"))
        self.assertEqual(sorted(old["playerDetails"]), sorted(["Tovo Wren", "Quill Fen", "Ilse Marr", "玩家乙"]))
        old["archetype"] = {"perPlayer": {"Tovo Wren": {"hasData": True, "sampleSize": 6}}}
        self.out.write_text(json.dumps(old, ensure_ascii=False, indent=2), encoding="utf-8")

        alias_file.write_text(json.dumps(TEST_ALIASES_DOC), encoding="utf-8")
        rc, log = self.run_main(summary=True, actions=True)
        self.assertEqual(rc, 0, log)
        new = json.loads(self.out.read_text(encoding="utf-8"))
        self.assertEqual(sorted(new["playerDetails"]), ["Ilse Marr", "玩家乙"])
        self.assertEqual(new["players"]["players"][0]["name"], "Ilse Marr")
        self.assertEqual(new["players"]["players"][0]["totalGames"], 12.0)
        self.assertEqual(new["players"]["aliases"], {"Tovo Wren": "Ilse Marr", "Quill Fen": "Ilse Marr"})
        self.assertEqual(new["archetype"]["perPlayer"]["Ilse Marr"], {"hasData": True, "sampleSize": 6})
        self.assertIn("Player aliases (player_aliases.json): 2", log)
        self.assertIn("2 name(s) shown under their official name (player_aliases.json, 1 player(s))", log)
        summary = self.summary.read_text(encoding="utf-8")
        self.assertIn("player_aliases.json 的別名：2 個舊名字改顯示為正式名字（1 位玩家）", summary)
        self.assertNotRegex(log + summary, "Tovo|Quill|Ilse")
        merged_bytes = self.out.read_bytes()

        rc, log = self.run_main(as_of=(AS_OF + dt.timedelta(days=1)).isoformat())
        self.assertEqual(rc, 0, log)
        self.assertIn("only by the as-of day", log)
        self.assertEqual(self.out.read_bytes(), merged_bytes)

        alias_file.write_text('{"aliases": {"Tovo Wren": "Ilse Marr", "Ilse Marr": "Quill Fen"}}',
                              encoding="utf-8")
        rc, log = self.run_main(actions=True)
        self.assertEqual(rc, gc.EXIT_CONFIG, log)
        self.assertIn("::error title=Player alias file malformed::", log)
        self.assertNotRegex(log, "Tovo|Quill|Ilse")
        self.assertEqual(self.out.read_bytes(), merged_bytes)

    def test_future_dated_game_is_logged_and_undated(self) -> None:
        date_col = LOG_HEADERS.index("日期時間")
        self.tabs["牌譜"][1][date_col] = "2062/10/05"  # a mistyped year
        self.tabs["牌譜"][2][date_col] = "2026/10/05"
        rc, log = self.run_main(summary=True)
        self.assertEqual(rc, 0, log)
        self.assertIn("1 game(s) have a 日期時間 after 2026-10-12", log)
        cache = json.loads(self.out.read_bytes())
        self.assertEqual(cache["leaderboard"]["dates"], {"parsed": 1, "unparsed": 3, "earliest": "2026-10-05", "latest": "2026-10-05"})
        self.assertEqual((cache["players"]["players"][0]["firstPlayed"], cache["players"]["players"][0]["lastPlayed"]),
                         ("2026-10-05", "2026-10-05"))
        self.assertIn("- 日期在 asOf 之後的局：1", self.summary.read_text(encoding="utf-8"))

    def test_player_losing_games_refused_unless_allowed(self) -> None:
        self.assertEqual(self.run_main()[0], 0)
        before = self.out.read_bytes()
        self.tabs["牌譜"][2][LOG_HEADERS.index("玩1")] = "玩家丁"  # 玩家甲 retyped in one game
        rc, log = self.run_main()
        self.assertEqual(rc, gc.EXIT_DATA, log)
        self.assertIn("玩家甲 4→3", log)
        self.assertEqual(self.out.read_bytes(), before)
        rc, log = self.run_main("--allow-shrink")
        self.assertEqual(rc, 0, log)
        self.assertNotEqual(self.out.read_bytes(), before)

    def test_compare_is_a_dry_run(self) -> None:
        self.assertEqual(self.run_main()[0], 0)
        before = self.out.read_bytes()
        self.tabs["牌譜"].append(log_row("T9", "123456", "三紅", E2E_PLAYERS + ["玩家新"] + [""] * 6))
        rc, log = self.run_main("--compare", summary=True)
        self.assertEqual(rc, 0, log)
        self.assertEqual(self.out.read_bytes(), before)  # nothing written
        self.assertEqual(self.files(), ["analysis_cache.json", "games_cache.json"])
        summary = self.summary.read_text(encoding="utf-8")
        self.assertIn("預覽（--compare，未寫入）", summary)
        self.assertIn("- 玩家：3 → 4；新增 1：玩家新", summary)
        self.assertIn("- 局數：4 → 5", summary)
        self.assertIn("| 1 | 玩家甲 | 4 → 5 | 75.0 → 80.0 |", summary)
        self.assertIn("| 2 | 玩家乙 | 4 → 5 | 100.0 |", summary)
        self.assertIn("| 4 | 玩家新 | — → 1 | — → 100.0 |", summary)
        self.assertIn("- 結果：三紅 1 → 2／三藍死 1／三藍活 2", summary)
        self.assertIn("- 最終（三紅 + 三藍死 = 紅勝）：紅 60.0%／藍 40.0%（5 局）", summary)
        self.assertIn("- 排行榜：asOf 2026-10-12；沒有可做的榜；日期可解析 0 局、無日期 5 局", summary)
        self.assertIn("`totalGames` 3/3（100%）", summary)
        self.assertIn("守門：通過", summary)
        self.assertIn("was not written", log)

        self.tabs["牌譜"] = self.tabs["牌譜"][:1] + self.tabs["牌譜"][2:-1]  # T0 gone (and T9): 3 games
        self.summary.unlink()
        rc, log = self.run_main("--compare", summary=True)
        self.assertEqual(rc, gc.EXIT_DATA, log)
        summary = self.summary.read_text(encoding="utf-8")
        self.assertIn("守門：會拒絕寫入", summary)
        self.assertIn("would drop from 4 to 3", summary)
        self.assertEqual(self.out.read_bytes(), before)


# ---------------------------------------------------------------------------
# Dates (日期時間) and the as-of day
# ---------------------------------------------------------------------------

class DateParseTest(unittest.TestCase):
    def test_parse_game_date(self) -> None:
        cases = {
            "2022/04/01": "2022-04-01", "2022/4/1": "2022-04-01", "2022-04-01": "2022-04-01",
            "2022.04.01": "2022-04-01", " 2022/04/01 20:00 ": "2022-04-01", "2022/04/01T20:00:00": "2022-04-01",
            "２０２２／０４／０１": "2022-04-01",  # full-width, NFKC
            "1900/01/01": "", "1900-1-1 00:00": "", "": "", None: "", "2022/13/01": "", "2022/02/30": "",
            "20220401": "", "04/01/2022": "", "2022/04/011": "", "2022/04": "", "日期未填": "",
        }
        for raw, expected in cases.items():
            with self.subTest(raw=raw):
                self.assertEqual(gc.parse_game_date(raw), expected)

    def test_game_rows_carry_date_category_kill(self) -> None:
        games = gc.parse_game_log(aggregation_log())
        self.assertEqual([g.date for g in games], ["2026-01-05", "2026-01-06", "", "2026-03-01", "2026-02-01"])
        self.assertEqual(gc.date_summary(games), {"parsed": 4, "unparsed": 1, "earliest": "2026-01-05", "latest": "2026-03-01"})
        row = log_row("G9", "123456", "三紅", SEAT_NAMES, date="2026/05/05", category="線瓦", kill="6")
        g = gc.parse_game_log([LOG_HEADERS, row])[0]
        self.assertEqual((g.date, g.category, g.kill), ("2026-05-05", "線瓦", "6"))
        self.assertIn("dates: 4 parsed, 1 without a usable 日期時間", gc.game_log_summary(games))

    def test_drop_dates_after(self) -> None:
        games = gc.parse_game_log(aggregation_log())
        kept, dropped = gc.drop_dates_after(games, dt.date(2026, 2, 1))
        self.assertEqual(dropped, 1)
        self.assertEqual([g.date for g in kept], ["2026-01-05", "2026-01-06", "", "", "2026-02-01"])  # the as-of day itself stays
        self.assertEqual([g.date for g in games], ["2026-01-05", "2026-01-06", "", "2026-03-01", "2026-02-01"])  # input untouched
        self.assertEqual([g.id for g in kept], [g.id for g in games])
        self.assertIs(kept[0], games[0])  # only the affected row is copied
        self.assertEqual(kept[3].seat_players, games[3].seat_players)
        self.assertEqual(gc.drop_dates_after(games, dt.date(2026, 3, 1)), (games, 0))
        # build_cache applies it: a game dated after as_of is undated for players and leaderboard alike
        cache = gc.build_cache(games, dt.date(2026, 2, 1))
        self.assertEqual(cache["leaderboard"]["dates"], {"parsed": 3, "unparsed": 2, "earliest": "2026-01-05", "latest": "2026-02-01"})
        self.assertEqual([g.date for g in games][3], "2026-03-01")

    def test_resolve_as_of(self) -> None:
        self.assertEqual(gc.resolve_as_of({gc.ENV_AS_OF: " 2026-10-12 "}), AS_OF)
        self.assertEqual(gc.resolve_as_of({}, today=dt.date(2026, 1, 2)), dt.date(2026, 1, 2))
        self.assertEqual(gc.resolve_as_of({gc.ENV_AS_OF: ""}, today=dt.date(2026, 1, 2)), dt.date(2026, 1, 2))
        self.assertIsInstance(gc.resolve_as_of({}), dt.date)  # default: today (+08), no crash
        with self.assertRaises(gc.FatalError) as ctx:
            gc.resolve_as_of({gc.ENV_AS_OF: "2026/10/12"})
        self.assertEqual(ctx.exception.exit_code, gc.EXIT_CONFIG)

    def test_windows(self) -> None:
        self.assertEqual(gc.window_start(AS_OF, 365), dt.date(2025, 10, 13))  # 365 days, asOf included
        self.assertEqual(gc.window_start(AS_OF, 1), AS_OF)
        self.assertIsNone(gc.window_start(AS_OF, 0))


# ---------------------------------------------------------------------------
# Theory win rates (Edward 2026-10-13), hand-computed
# ---------------------------------------------------------------------------

THEORY_ROLE_RATES = {"刺客": 70.0, "莫甘娜": 70.0, "莫德雷德": 69.0, "奧伯倫": 71.0, "派西維爾": 30.0, "梅林": 31.0, "忠臣": 30.0}
THEORY_SEAT_RATES = {"1": 45.0, "2": 50.0, "3": 40.0, "4": 46.0, "5": 52.0, "6": 46.0, "7": 43.0, "8": 46.0, "9": 47.0, "10": 48.0}


def seat(role: str, seat_char: str, outcome: str, date: str = "") -> "gc.PlayerSeat":
    return gc.PlayerSeat(role, seat_char, outcome, date)


class TheoryTest(unittest.TestCase):
    def window(self, seats: list, min_cell: int = 3) -> dict:
        return gc.theory_window(seats, THEORY_ROLE_RATES, THEORY_SEAT_RATES, min_cell)

    def test_the_ten_player_deal(self) -> None:
        # 配置 names the seats of the six special roles; the other four seats are 忠臣.
        dealt = Counter(gc.decode_config("123456").values())
        self.assertEqual(dealt, Counter({"忠臣": 4, **{r: 1 for r in gc.CONFIG_ROLE_ORDER}}))
        self.assertEqual(gc.ROLE_DEAL_TENTHS, {r: dealt[r] for r in ROLE_ORDER})  # 忠臣 4/10, every other role 1/10
        self.assertEqual(sum(gc.ROLE_DEAL_TENTHS.values()), 10)
        self.assertEqual(gc.SEAT_DEAL_TENTHS, {s: 1 for s in SEAT_ORDER})

    def test_every_cell_full(self) -> None:
        """30 games, every role at least 3, every seat exactly 3: no top-up."""
        spec = [("刺客", ["三紅", "三紅", "三藍死", "三藍活"]),        # 3/4 = 75.0 (三藍死 is a red win)
                ("莫甘娜", ["三紅", "三藍活", "三藍活"]),              # 1/3
                ("莫德雷德", ["三藍死"] * 3),                          # 3/3 = 100.0
                ("奧伯倫", ["三藍活"] * 3),                            # 0/3
                ("派西維爾", ["三藍活", "三藍死", "三紅"]),            # 1/3 (三藍死 is a blue loss)
                ("梅林", ["三藍活", "三藍活", "三藍死", "三紅"]),      # 2/4 = 50.0
                ("忠臣", ["三藍活"] * 4 + ["三藍死"] * 3 + ["三紅"] * 3)]  # 4/10 = 40.0
        seats = []
        for role, outcomes in spec:
            for outcome in outcomes:
                seats.append(seat(role, SEAT_ORDER[len(seats) % 10], outcome))
        w = self.window(seats)
        # roleTheory = 0.1 x (75 + 33.33 + 100 + 0 + 33.33 + 50) + 0.4 x 40 = 29.17 + 16 = 45.17 -> 45.2.
        # 14 wins in 30 games; three games in every seat, so positionTheory = 0.1 x Σ wins_s / 3 = 14/30 too.
        self.assertEqual(w, {"window": 0, "games": 30, "roleTheory": 45.2, "positionTheory": 46.7, "finalWinRate": 46.7,
                             "from": "", "to": "", "sparseRoles": 0, "sparseSeats": 0})

    def test_sparse_cells_are_topped_up_to_three_games(self) -> None:
        seats = [
            seat("刺客", "1", "三紅", "2026-01-01"),    # W
            seat("忠臣", "1", "三藍活", "2026-01-02"),  # W
            seat("忠臣", "1", "三紅"),                   # L, no date
            seat("刺客", "2", "三藍活", "2026-01-04"),  # L
            seat("忠臣", "0", "三藍活", "2026-01-05"),  # W, seat 10
        ]
        # roles: 刺客 1 win in 2 games -> (100 + 1 x 70.0) / 3 = 56.67; 忠臣 2/3 = 66.67 (3 games: as is);
        #   no game as 莫甘娜 / 莫德雷德 / 奧伯倫 / 派西維爾 / 梅林 -> 70 / 69 / 71 / 30 / 31.
        #   roleTheory = 0.1 x (56.67 + 271) + 0.4 x 66.67 = 32.77 + 26.67 = 59.43 -> 59.4.
        # seats: 1 has 3 games, 2 wins = 66.67; 2: 0 wins in 1 -> (0 + 2 x 50) / 3 = 33.33;
        #   10: 1 win in 1 -> (100 + 2 x 48) / 3 = 65.33; the other seven are the population rate (320 together).
        #   positionTheory = 0.1 x (66.67 + 33.33 + 65.33 + 320) = 48.53 -> 48.5.
        self.assertEqual(self.window(seats), {
            "window": 0, "games": 5, "roleTheory": 59.4, "positionTheory": 48.5, "finalWinRate": 60.0,
            "from": "2026-01-01", "to": "2026-01-05", "sparseRoles": 6, "sparseSeats": 9,
        })
        # Top-up off (0): a played cell is its own rate (刺客 50.0, seat 2 0.0, seat 10 100.0); a cell
        # without games is still the population rate. 0.1 x (50 + 271) + 26.67 = 58.77; 0.1 x 486.67 = 48.67.
        self.assertEqual(self.window(seats, min_cell=0), {
            "window": 0, "games": 5, "roleTheory": 58.8, "positionTheory": 48.7, "finalWinRate": 60.0,
            "from": "2026-01-01", "to": "2026-01-05", "sparseRoles": 5, "sparseSeats": 7,
        })
        # Without min_cell, theory_window follows LEADERBOARD_CONFIG["theoryMinCellGames"] (5 here, see
        # test_sparse_cells_are_topped_up_to_five_games).
        self.assertEqual(gc.theory_window(seats, THEORY_ROLE_RATES, THEORY_SEAT_RATES)["roleTheory"], 54.1)
        with config_patch(theoryMinCellGames=3):
            self.assertEqual(gc.theory_window(seats, THEORY_ROLE_RATES, THEORY_SEAT_RATES)["roleTheory"], 59.4)
        with config_patch(theoryMinCellGames=0):
            self.assertEqual(gc.theory_window(seats, THEORY_ROLE_RATES, THEORY_SEAT_RATES)["roleTheory"], 58.8)

    def test_sparse_cells_are_topped_up_to_five_games(self) -> None:
        """The owner's value since 2026-10-14 (「少於 3 場通常沒有統計意義……建議補到 5 場」): the same five
        games as above, every cell with fewer than 5 games topped up to 5."""
        seats = [
            seat("刺客", "1", "三紅", "2026-01-01"),    # W
            seat("忠臣", "1", "三藍活", "2026-01-02"),  # W
            seat("忠臣", "1", "三紅"),                   # L, no date
            seat("刺客", "2", "三藍活", "2026-01-04"),  # L
            seat("忠臣", "0", "三藍活", "2026-01-05"),  # W, seat 10
        ]
        # roles: 刺客 1 win in 2 -> (100 + 3 x 70.0) / 5 = 62.0; 忠臣 2 wins in 3 -> (200 + 2 x 30.0) / 5 = 52.0
        #   (3 games are no longer enough); the five roles never played -> 271 together.
        #   roleTheory = 0.1 x (62.0 + 271) + 0.4 x 52.0 = 33.3 + 20.8 = 54.1.
        # seats: 1 (3 games, 2 wins) -> (200 + 2 x 45) / 5 = 58.0; 2 (0 in 1) -> (0 + 4 x 50) / 5 = 40.0;
        #   10 (1 in 1) -> (100 + 4 x 48) / 5 = 58.4; the other seven 320 together.
        #   positionTheory = 0.1 x (58.0 + 40.0 + 58.4 + 320) = 47.64 -> 47.6.
        self.assertEqual(self.window(seats, min_cell=5), {
            "window": 0, "games": 5, "roleTheory": 54.1, "positionTheory": 47.6, "finalWinRate": 60.0,
            "from": "2026-01-01", "to": "2026-01-05", "sparseRoles": 7, "sparseSeats": 10,
        })
        # A cell with exactly 5 games is used as is: five 忠臣 games, 3 wins -> 60.0, not topped up.
        five = [seat("忠臣", "1", "三藍活")] * 3 + [seat("忠臣", "1", "三紅")] * 2
        w = self.window(five, min_cell=5)
        # 0.1 x (70 + 70 + 69 + 71 + 30 + 31) + 0.4 x 60.0 = 34.1 + 24 = 58.1; seat 1 as is (60.0) + 9 others
        # at the population rate (418) -> 0.1 x 478 = 47.8.
        self.assertEqual((w["roleTheory"], w["positionTheory"], w["sparseRoles"], w["sparseSeats"]), (58.1, 47.8, 6, 9))

    def test_role_windows(self) -> None:
        """角色理論 over each role's own last games (schemaVersion 4): 10 per special role, 40 as 忠臣.
        W = a final win, L = a loss; the roles' games are interleaved in time, which changes nothing."""
        def games(role: str, results: str) -> list:
            win, loss = ("三紅", "三藍活") if role in RED_ROLES else ("三藍活", "三藍死")
            return [seat(role, "1", win if ch == "W" else loss) for ch in results]

        per_role = [games(role, results) for role, results in (
            ("刺客", "LL" + "W" * 10),           # 12 games: only the last 10 count -> 10/10 = 100.0
            ("莫甘娜", "W" * 5 + "L" * 5),       # exactly 10 -> 50.0
            ("莫德雷德", "W" * 10),              # 100.0
            ("奧伯倫", "L" * 10),                # 0.0
            ("派西維爾", "WL"),                  # 2 < 3: topped up -> (100 + 1 x 30.0) / 3 = 43.33
            ("梅林", "WWLLL"),                   # 5 < 10: all of them -> 40.0
            ("忠臣", "W" * 5 + "W" * 10 + "L" * 30),  # 45 games: the last 40 -> 10/40 = 25.0
        )]
        timeline = []
        while any(per_role):  # round robin: the roles interleave, each role keeps its own order
            for games_in_role in per_role:
                if games_in_role:
                    timeline.append(games_in_role.pop(0))
        rw = gc.role_window_theory(timeline, THEORY_ROLE_RATES, 3)
        # 0.1 x (100 + 50 + 100 + 0 + 43.33 + 40) + 0.4 x 25 = 33.33 + 10 = 43.33 -> 43.3
        self.assertEqual(rw, {
            "roleTheory": 43.3, "fullWindows": False, "games": 87, "sparseRoles": 1, "from": "", "to": "",
            "roles": {
                "刺客": {"games": 10, "wins": 10, "window": 10, "rate": 100.0},
                "莫甘娜": {"games": 10, "wins": 5, "window": 10, "rate": 50.0},
                "莫德雷德": {"games": 10, "wins": 10, "window": 10, "rate": 100.0},
                "奧伯倫": {"games": 10, "wins": 0, "window": 10, "rate": 0.0},
                "派西維爾": {"games": 2, "wins": 1, "window": 10, "rate": 43.3},
                "梅林": {"games": 5, "wins": 2, "window": 10, "rate": 40.0},
                "忠臣": {"games": 40, "wins": 10, "window": 40, "rate": 25.0},
            },
        })
        # Top-up off: 派西維爾 is its own 1/2 = 50.0 -> 0.1 x 340 + 10 = 44.0.
        self.assertEqual(gc.role_window_theory(timeline, THEORY_ROLE_RATES, 0)["roleTheory"], 44.0)
        # Topped up to 5 (2026-10-14): 派西維爾 (100 + 3 x 30.0) / 5 = 38.0; 梅林 has exactly 5 games, as is
        # (40.0) -> 0.1 x (100 + 50 + 100 + 0 + 38 + 40) + 10 = 42.8, still one sparse role.
        five = gc.role_window_theory(timeline, THEORY_ROLE_RATES, 5)
        self.assertEqual((five["roleTheory"], five["sparseRoles"], five["roles"]["派西維爾"]["rate"], five["roles"]["梅林"]["rate"]),
                         (42.8, 1, 38.0, 40.0))
        self.assertEqual(gc.role_window_theory(timeline, THEORY_ROLE_RATES)["roleTheory"], 42.8)  # the config's 5
        # The windows before those (the improved board's baseline): 刺客 LL (2 < 3: (0 + 70) / 3 = 23.33),
        # 忠臣 the first five W (100.0), no earlier game in the other roles (the population rates):
        # 0.1 x (23.33 + 70 + 69 + 71 + 30 + 31) + 0.4 x 100 = 29.43 + 40 = 69.43 -> 69.4.
        before = gc.role_window_theory(timeline, THEORY_ROLE_RATES, 3, previous=True)
        self.assertEqual((before["roleTheory"], before["games"], before["sparseRoles"], before["fullWindows"]),
                         (69.4, 7, 6, False))
        self.assertEqual(before["roles"]["忠臣"], {"games": 5, "wins": 5, "window": 40, "rate": 100.0})
        self.assertEqual(before["roles"]["刺客"], {"games": 2, "wins": 0, "window": 10, "rate": 23.3})

    def test_full_windows(self) -> None:
        """fullWindows: K_r games in every role -- 10 each, 40 as 忠臣 -- and nothing less."""
        full = [seat(r, "1", "三紅", f"2026-02-{1 + i % 28:02d}") for r in ROLE_ORDER
                for i in range(40 if r == "忠臣" else 10)]
        rw = gc.role_window_theory(full, THEORY_ROLE_RATES, 3)
        self.assertEqual((rw["fullWindows"], rw["games"], rw["sparseRoles"]), (True, 100, 0))
        # All 三紅: the red roles win, the blue ones lose -> 0.1 x 4 x 100 = 40.0, the same as the plain
        # final win rate of these 100 games (40 of 100): full windows are dealt like the cards are.
        self.assertEqual(rw["roleTheory"], 40.0)
        self.assertEqual((rw["from"], rw["to"]), ("2026-02-01", "2026-02-28"))
        short = [s for s in full if s.role != "梅林"] + [s for s in full if s.role == "梅林"][:9]
        self.assertFalse(gc.role_window_theory(short, THEORY_ROLE_RATES, 3)["fullWindows"])
        with config_patch(roleWindowGames=9):  # the window follows the config
            self.assertTrue(gc.role_window_theory(short, THEORY_ROLE_RATES, 3)["fullWindows"])
        self.assertEqual(gc.role_window_games(), {r: 40 if r == "忠臣" else 10 for r in ROLE_ORDER})

    def test_last_100_and_career(self) -> None:
        """120 games as 忠臣 cycling through the seats: 70 losses, then 50 wins."""
        timeline = [seat("忠臣", SEAT_ORDER[i % 10], "三紅" if i < 70 else "三藍活", f"2026-01-{1 + i // 10:02d}")
                    for i in range(120)]
        theory = gc.player_theory(timeline, THEORY_ROLE_RATES, THEORY_SEAT_RATES)
        self.assertEqual(list(theory), ["roleWindows", "last100", "career"])  # schemaVersion 4: no last50
        specials = 0.1 * (70 + 70 + 69 + 71 + 30 + 31)  # 34.1: the six special roles, never played
        # roleWindows: the last 40 games as 忠臣 (S80..S119) are all wins -> 0.4 x 100 + 34.1 = 74.1.
        self.assertEqual({k: v for k, v in theory["roleWindows"].items() if k != "roles"},
                         {"roleTheory": 74.1, "fullWindows": False, "games": 40, "sparseRoles": 6,
                          "from": "2026-01-09", "to": "2026-01-12"})
        # last 100: 50 wins -> 0.4 x 50 + 34.1 = 54.1; every seat 5/10 -> 50.
        self.assertEqual(theory["last100"], {"window": 100, "games": 100, "roleTheory": 54.1, "positionTheory": 50.0,
                                             "finalWinRate": 50.0, "from": "2026-01-03", "to": "2026-01-12",
                                             "sparseRoles": 6, "sparseSeats": 0})
        # career: 50/120 -> 0.4 x 41.67 + 34.1 = 50.77 -> 50.8; every seat 5/12 -> 41.7.
        self.assertEqual(theory["career"], {"window": 0, "games": 120, "roleTheory": 50.8, "positionTheory": 41.7,
                                            "finalWinRate": 41.7, "from": "2026-01-01", "to": "2026-01-12",
                                            "sparseRoles": 6, "sparseSeats": 0})
        self.assertAlmostEqual(specials, 34.1)

        short = gc.player_theory(timeline[-30:], THEORY_ROLE_RATES, THEORY_SEAT_RATES)  # fewer than 100 games: all of them
        self.assertEqual(short["last100"]["games"], 30)
        self.assertEqual({**short["last100"], "window": 0}, short["career"])
        self.assertEqual(short["roleWindows"]["roleTheory"], short["career"]["roleTheory"])  # 30 < 40 as 忠臣


class TimelineTest(unittest.TestCase):
    def test_order_by_date_then_log_position(self) -> None:
        """甲 sits in seat 1 every game; the 配置 gives them a different role each time, so the role
        sequence shows the order."""
        rows = [
            LOG_HEADERS,
            log_row("A0", "123456", "三紅", SEAT_NAMES),                       # 刺客, undated: before every dated game
            log_row("A1", "213456", "三紅", SEAT_NAMES, date="2026/03/02"),    # 莫甘娜
            log_row("A2", "231456", "三紅", SEAT_NAMES, date="2026/03/01"),    # 莫德雷德: earlier date, later row
            log_row("A3", "234156", "三紅", SEAT_NAMES),                       # 奧伯倫, undated: with A2 (03/01), after it
            log_row("A4", "123456", "", SEAT_NAMES, date="2026/03/05"),        # no 結果: not counted (its date still carries)
            log_row("A5", "234516", "三紅", SEAT_NAMES),                       # 派西維爾, undated: with A4 (03/05)
            log_row("A6", "234561", "三紅", SEAT_NAMES, date="2026/03/03"),    # 梅林
        ]
        timeline = gc.player_timelines(gc.parse_game_log(rows))["甲"]
        self.assertEqual([s.role for s in timeline], ["刺客", "莫德雷德", "奧伯倫", "莫甘娜", "梅林", "派西維爾"])
        self.assertEqual([s.date for s in timeline], ["", "2026-03-01", "", "2026-03-02", "2026-03-03", ""])
        self.assertEqual({s.seat for s in timeline}, {"1"})


# ---------------------------------------------------------------------------
# Leaderboard
# ---------------------------------------------------------------------------

# 配置 123456: seats 1-6 are 刺客 莫甘娜 莫德雷德 奧伯倫 派西維爾 梅林, seats 7-0 are 忠臣.
EARLY = ["三紅", "三紅", "三藍死", "三藍活"]  # S0..S59 by i % 4: red wins the final 3 of 4, blue 1
LATE = ["三藍活", "三藍活", "三藍死", "三紅"]  # S60..S109: red 2 of 4, blue 2
PASSERS = [f"路人{i}" for i in range(1, 10)]


def dated(gid: str, date: str, outcome: str, names: list[str] | None = None, category: str = "") -> list[str]:
    return log_row(gid, "123456", outcome, names or SEAT_NAMES, date=date, category=category)


def s_date(i: int) -> str:
    """Date of game S<i>: two a day from 2026-06-01 (S0, S1) to 2026-07-25 (S108, S109)."""
    return (dt.date(2026, 6, 1) + dt.timedelta(days=i // 2)).isoformat()


def leaderboard_log() -> list[list[str]]:
    """As of 2026-10-12 (active = a game since 2026-07-15). Two undated games at the top (the
    oldest), 120 games of 2024 by 老人 and 路人1..9 (not active), then S0..S109 by 甲..癸, always in
    the same seat and so the same role; 新人 takes 癸's seat 10 in the last 13 (S97 = 2026-07-19 on).
    Career games: 甲..壬 112, 癸 99, 新人 13."""
    rows = [LOG_HEADERS, dated("U0", "", "三紅"), dated("U1", "", "三紅")]
    rows += [dated(f"Y{i}", (dt.date(2024, 1, 1) + dt.timedelta(days=i)).isoformat(), "三紅", ["老人"] + PASSERS)
             for i in range(120)]
    for i in range(110):
        names = SEAT_NAMES[:9] + ["新人"] if i >= 97 else SEAT_NAMES
        rows.append(dated(f"S{i}", s_date(i), (EARLY if i < 60 else LATE)[i % 4], names))
    return rows


class LeaderboardTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.cache = build_fresh(leaderboard_log())
        cls.lb = cls.cache["leaderboard"]
        cls.boards = {b["id"]: b for b in cls.lb["boards"]}
        cls.players = {p["name"]: p for p in cls.cache["players"]["players"]}

    def test_section_shape(self) -> None:
        self.assertEqual(list(self.lb), ["asOf", "dates", "config", "boards"])
        self.assertEqual(self.lb["asOf"], "2026-10-12")
        self.assertEqual(self.lb["dates"], {"parsed": 230, "unparsed": 2, "earliest": "2024-01-01", "latest": "2026-07-25"})
        self.assertEqual(self.lb["config"], {"theoryWindows": [100], **TEST_LEADERBOARD_CONFIG})
        self.assertEqual(list(self.lb["config"])[0], "theoryWindows")  # derived: [mainGames]
        # Everyone here plays one role all the time: nobody has full role windows (no main / improved
        # board) and nobody 250 games (no overall board). RotationBoardsTest has those.
        self.assertEqual(list(self.boards), ["position", "assassin", "newcomers", "roleTitles"])
        for board in self.lb["boards"]:
            with self.subTest(board=board["id"]):
                self.assertEqual(list(board)[:9], ["id", "metric", "title", "titleEn", "period", "periodEn", "minGames", "note", "noteEn"])
                self.assertEqual(list(board)[-1], "rows")
                self.assertEqual([r["rank"] for r in board["rows"]], list(range(1, len(board["rows"]) + 1)))
                if board["id"] != "roleTitles":  # one row per title holder, not cut to topN (ties 各給)
                    self.assertLessEqual(len(board["rows"]), gc.LEADERBOARD_CONFIG["topN"])
                for r in board["rows"]:
                    self.assertIsInstance(r["value"], float)
                    self.assertIsInstance(r["games"], int)
                if board["id"] != "roleTitles":
                    keys = [(-r["value"], -r["games"], -r["careerGames"], r["name"]) for r in board["rows"]]
                    self.assertEqual(keys, sorted(keys))
        self.assertEqual({b["metric"] for b in self.lb["boards"]}, {"positionTheory", "roleTheory", "hitRate", "finalWinRate"})

    def theory_fields(self, name: str, key: str) -> dict:
        w = self.players[name]["theory"][key]
        return {k: w[k] for k in ("roleTheory", "positionTheory", "finalWinRate", "games", "from", "to", "sparseRoles", "sparseSeats")}

    def test_position_board_is_each_players_last_100_games(self) -> None:
        board = self.boards["position"]
        self.assertEqual((board["period"], board["minGames"], board["windowGames"]), ("各人最近 100 場", 100, 100))
        self.assertTrue(board["note"].startswith("近 90 天內有出賽、生涯至少 100 場；"))
        self.assertIn("角色理論 = Σ 抽到該角色的機率（忠臣 4/10、其他角色各 1/10）", board["note"])
        self.assertIn("每個角色看他當該角色的最近 10 場、忠臣 40 場", board["note"])
        self.assertIn("不到 5 場的角色、位置或格子，用全體的最終勝率補到 5 場", board["note"])
        self.assertIn("fewer than 5 games is topped up to 5", board["noteEn"])
        # 癸 99 career games, 新人 13: too few; 老人 (120 games) last played in 2024: not active.
        self.assertEqual({r["name"] for r in board["rows"]}, set(SEAT_NAMES[:9]))
        for r in board["rows"]:
            last = self.players[r["name"]]["theory"]["last100"]
            self.assertEqual(list(r), ["rank", "name", "value", "positionTheory", "overallTheory", "finalWinRate",
                                       *OUTCOME_FIELDS, "games", "careerGames", "from", "to", "sparseSeats"])
            self.assertEqual((r["games"], r["careerGames"], r["value"]), (100, 112, last["positionTheory"]))
            self.assertEqual((r["positionTheory"], r["finalWinRate"], r["sparseSeats"]),
                             (last["positionTheory"], last["finalWinRate"], last["sparseSeats"]))
            self.assertEqual(r["overallTheory"], self.players[r["name"]]["theory"]["career"]["overallTheory"])
            self.assertEqual((r["from"], r["to"]), ("2026-06-06", "2026-07-25"))  # S10..S109: the undated U0 U1 are older
            self.assertEqual(r["sparseSeats"], 9)  # one seat each
        jia = next(r for r in board["rows"] if r["name"] == "甲")
        # 刺客 in S10..S109: EARLY loses only on i % 4 == 3 (13 of 50), LATE wins on i % 4 in (2, 3) (24 of 50).
        self.assertEqual(jia["finalWinRate"], 61.0)

    def test_role_theory_needs_full_role_windows(self) -> None:
        """One role all the time is not enough for 角色理論: the main board and the overview ranking need
        10 games in every special role and 40 as 忠臣 (資料篩選不能少場)."""
        self.assertNotIn("main", self.boards)
        self.assertNotIn("improved", self.boards)
        self.assertEqual(self.cache["overview"]["topPlayersByRoleTheory"], [])
        rw = self.players["甲"]["theory"]["roleWindows"]  # 刺客 in all 112 games: the last 10 of them
        self.assertEqual((rw["fullWindows"], rw["games"], rw["sparseRoles"]), (False, 10, 6))
        self.assertEqual(rw["roles"]["刺客"], {"games": 10, "wins": 4, "window": 10, "rate": 40.0})  # S100..S109 (LATE)
        self.assertFalse(any(p["theory"]["roleWindows"]["fullWindows"] for p in self.players.values()))

    def test_assassin_board(self) -> None:
        board = self.boards["assassin"]
        self.assertEqual((board["period"], board["minGames"], board["windowGames"]), ("各人最近 20 次刺殺", 10, 20))
        # 甲's last 20 games as 刺客 that reached 三藍, back from S109: three per four games (活 活 死), so
        # S86..S109 give 18 with 6 hits, S85 and S84 two more misses.
        self.assertEqual(board["rows"], [{"rank": 1, "name": "甲", "value": 30.0, "hits": 6, "attempts": 20, "games": 20,
                                          "careerGames": 112, "from": "2026-07-13", "to": "2026-07-25"}])

    def test_newcomers_board_is_the_exception(self) -> None:
        board = self.boards["newcomers"]
        self.assertEqual((board["period"], board["minGames"], board["windowDays"], board["allGames"]),
                         ("2026-07-15 ～ 2026-10-12 打滿 10 場", 10, 90, True))
        self.assertIn("例外", board["note"])
        self.assertIn("第一次累積到 10 場", board["note"])
        self.assertEqual([(r["name"], r["games"], r["firstPlayed"], r["qualifiedOn"]) for r in board["rows"]],
                         [("新人", 13, "2026-07-19", "2026-07-24")])  # 10th game: S106
        row = board["rows"][0]
        self.assertEqual({k: row[k] for k in self.theory_fields("新人", "career")}, self.theory_fields("新人", "career"))
        self.assertEqual(row["finalWinRate"], 53.8)  # 忠臣 in S97..S109: 7 of 13 are 三藍活

    def test_newcomers_go_by_the_day_they_reach_the_threshold(self) -> None:
        """Edward 2026-10-26「以初次超過門檻場數當作標準」: a few games long ago, then back and over 10 games
        within the 90 days = a newcomer (firstPlayed stays the real first game); 10 games long ago = not one."""
        log = leaderboard_log()
        log += [dated(f"R{i}", f"2024-03-0{i + 1}", "三紅", ["回鍋"] + PASSERS) for i in range(3)]
        log += [dated(f"Q{i}", f"2026-08-{i + 1:02d}", "三藍活", ["回鍋"] + PASSERS) for i in range(7)]
        log += [dated(f"V{i}", f"2024-05-{i + 1:02d}", "三紅", ["老手"] + PASSERS) for i in range(10)]
        log += [dated("V10", "2026-08-20", "三紅", ["老手"] + PASSERS)]
        board = next(b for b in build_fresh(log)["leaderboard"]["boards"] if b["id"] == "newcomers")
        rows = {r["name"]: (r["games"], r["firstPlayed"], r["qualifiedOn"]) for r in board["rows"]}
        self.assertEqual(rows, {"新人": (13, "2026-07-19", "2026-07-24"), "回鍋": (10, "2024-03-01", "2026-08-07")})

    def test_role_titles(self) -> None:
        board = self.boards["roleTitles"]
        self.assertEqual((board["period"], board["minGames"]), ("忠臣近 20 場、其他角色近 20 場", 20))
        self.assertEqual(board["roleWindowGames"], {r: 20 for r in ROLE_ORDER})  # full = fallback: fixed
        self.assertTrue(board["note"].endswith("同率者並列、各得稱號，每個角色另列前 10 名；每個角色的場數固定：忠臣 20 場、其他角色 20 場"))
        self.assertIn("players tied at the top all get the title, and each role lists its top 10", board["noteEn"])
        # roleTop (Edward 2026-10-30): each role's top 10 of the same candidates; the holders lead it.
        self.assertEqual(list(board["roleTop"]), ROLE_ORDER)
        self.assertEqual([r["name"] for r in board["roleTop"]["忠臣"]][:4], ["壬", "庚", "辛", "癸"])
        for role, top in board["roleTop"].items():
            with self.subTest(role=role):
                self.assertLessEqual(len(top), 10)
                self.assertEqual(top[0]["rank"], 1)
                self.assertEqual([r["value"] for r in top], sorted((r["value"] for r in top), reverse=True))
        # Roles in ROLE_ORDER; `rank` is the row number. 刺客..梅林: one player each (seats 1-6).
        self.assertEqual([r["role"] for r in board["rows"]], ROLE_ORDER[:6] + ["忠臣"] * 4)
        self.assertEqual([r["rank"] for r in board["rows"]], list(range(1, 11)))
        rows = {r["role"]: r for r in board["rows"] if r["role"] != "忠臣"}
        # S90..S109 (LATE): red and blue both win 10 of 20.
        self.assertEqual(rows["刺客"], {"rank": 1, "role": "刺客", "name": "甲", "value": 50.0, "games": 20, "wins": 10,
                                       "careerRoleGames": 112, "qualified": 1})
        self.assertEqual((rows["梅林"]["name"], rows["梅林"]["value"]), ("己", 50.0))
        # 忠臣 (Edward 2026-10-14: ties 各給): 庚 辛 壬 and 癸 (S77..S96) all 10/20, so all four hold the
        # title; more career games as 忠臣 first (112 > 99), then the name (code-point order: 壬 庚 辛);
        # 新人 has 13 games as 忠臣 < 20. Until 2026-10-14 only 壬 was listed.
        loyal = [(r["rank"], r["name"], r["value"], r["games"], r["wins"], r["careerRoleGames"])
                 for r in board["rows"] if r["role"] == "忠臣"]
        self.assertEqual(loyal, [(7, "壬", 50.0, 20, 10, 112), (8, "庚", 50.0, 20, 10, 112),
                                 (9, "辛", 50.0, 20, 10, 112), (10, "癸", 50.0, 20, 10, 99)])

    def test_role_title_ties_compare_the_rounded_rate(self) -> None:
        """A tie is the same published (one-decimal) rate; a lower rate is not a title, however many games."""
        def runs(name_wins: dict[str, int], games_n: int = 20) -> list[list[str]]:
            # Each name plays 刺客 (seat 1) games_n times; wins first (三紅), then losses (三藍活).
            rows = [LOG_HEADERS]
            day = dt.date(2026, 9, 1)
            for name, wins in name_wins.items():
                for i in range(games_n):
                    rows.append(dated(f"{name}{i}", day.isoformat(), "三紅" if i < wins else "三藍活",
                                      [name] + PASSERS))
                    day += dt.timedelta(days=0 if i % 2 else 1)
            return rows

        cache = build_fresh(runs({"甲": 15, "乙": 15, "丙": 14}))
        board = next(b for b in cache["leaderboard"]["boards"] if b["id"] == "roleTitles")
        assassins = [(r["name"], r["value"]) for r in board["rows"] if r["role"] == "刺客"]
        # Same games and career games: by name (code points, 乙 U+4E59 before 甲 U+7532); 丙 14/20 = 70.0 is
        # not a holder.
        self.assertEqual(assassins, [("乙", 75.0), ("甲", 75.0)])
        # roleTop lists 丙 too; tied players share the rank, the next one counts them (1, 1, 3).
        self.assertEqual([(r["rank"], r["name"], r["value"], r["games"], r["wins"]) for r in board["roleTop"]["刺客"]],
                         [(1, "乙", 75.0, 20, 15), (1, "甲", 75.0, 20, 15), (3, "丙", 70.0, 20, 14)])
        # Fable Willowgle holder when nobody ties.
        cache = build_fresh(runs({"甲": 15, "乙": 16}))
        board = next(b for b in cache["leaderboard"]["boards"] if b["id"] == "roleTitles")
        self.assertEqual([(r["name"], r["value"]) for r in board["rows"] if r["role"] == "刺客"], [("乙", 80.0)])

    def test_future_dated_games_count_as_undated(self) -> None:
        """A mistyped year must not keep a player 'active', be their lastPlayed or dates.latest."""
        log = leaderboard_log()
        log.append(dated("Z0", "2062/10/05", "三紅", ["老人"] + PASSERS))  # 老人's only game since 2024
        log += [dated(f"Z{i}", "2062/10/06", "三藍活", ["未來人"] + SEAT_NAMES[1:]) for i in range(1, 11)]  # future games only
        cache = build_fresh(log)
        lb = cache["leaderboard"]
        self.assertEqual(lb["dates"], {"parsed": 230, "unparsed": 13, "earliest": "2024-01-01", "latest": "2026-07-25"})
        boards = {b["id"]: b for b in lb["boards"]}
        self.assertNotIn("老人", {r["name"] for r in boards["position"]["rows"]})  # still not active
        self.assertEqual([r["name"] for r in boards["newcomers"]["rows"]], ["新人"])  # 未來人 has no dated first game
        rows = {p["name"]: p for p in cache["players"]["players"]}
        self.assertEqual((rows["老人"]["totalGames"], rows["老人"]["firstPlayed"], rows["老人"]["lastPlayed"]),
                         (121.0, "2024-01-01", "2024-04-29"))
        self.assertEqual((rows["未來人"]["totalGames"], rows["未來人"]["firstPlayed"], rows["未來人"]["lastPlayed"]), (10.0, "", ""))

    def test_nobody_active_means_no_boards(self) -> None:
        rows = [LOG_HEADERS] + [dated(f"A{i}", "2024/11/01", "三紅") for i in range(22)]
        lb = build_fresh(rows)["leaderboard"]
        self.assertEqual(lb["boards"], [])
        self.assertEqual(gc.leaderboard_summary(lb), "asOf 2026-10-12；沒有可做的榜；日期可解析 22 局、無日期 0 局")
        summary = gc.leaderboard_summary(self.lb)
        self.assertIn("position 9 人（最近 100 場）", summary)
        self.assertIn("newcomers 1 人（90 天）", summary)
        self.assertEqual(gc.leaderboard_summary(None), "無")

    def test_overview_ranking_ignores_activity(self) -> None:
        ov = self.cache["overview"]
        top = ov["topPlayersByPositionTheory"]
        # Everyone with 100 career games, active or not: 甲..壬 and 老人 / 路人1..9 (120 games in 2024) -> top 10.
        self.assertEqual(len(top), 10)
        self.assertEqual(list(top[0]), ["name", "positionTheory", "finalWinRate", "games", "careerGames"])
        for r in top:
            last = self.players[r["name"]]["theory"]["last100"]
            self.assertEqual((r["positionTheory"], r["finalWinRate"], r["games"]), (last["positionTheory"], last["finalWinRate"], 100))
            self.assertGreaterEqual(r["careerGames"], 100)
        keys = [(-r["positionTheory"], -r["careerGames"], r["name"]) for r in top]
        self.assertEqual(keys, sorted(keys))
        self.assertEqual(ov["topPlayersByOverallTheory"], [])  # nobody has 250 games
        with config_patch(overallMinGames=112):  # 甲..壬 112 games, 老人 and 路人1..9 120 -> 19 players
            overall = gc.compute_overview([], self.cache["players"]["players"])["topPlayersByOverallTheory"]
        self.assertEqual(len(overall), 10)
        self.assertEqual(list(overall[0]), ["name", "overallTheory", "positionTheory", "finalWinRate", "games", "careerGames"])
        for r in overall:
            career = self.players[r["name"]]["theory"]["career"]
            self.assertEqual((r["overallTheory"], r["positionTheory"], r["finalWinRate"], r["games"]),
                             (career["overallTheory"], career["positionTheory"], career["finalWinRate"], r["careerGames"]))

    def test_active_means_a_game_in_the_last_90_days_as_of_included(self) -> None:
        """asOf 2026-10-12: a last game on 2026-07-15 (asOf - 89, the 90th day) is active, 07-14 is not."""
        on_edge = [f"邊{i}" for i in range(1, 10)]
        too_old = [f"舊{i}" for i in range(1, 10)]
        start = dt.date(2026, 4, 6)  # 100 games, one a day: 04-06 .. 07-14
        rows = [LOG_HEADERS]
        rows += [dated(f"A{i}", (start + dt.timedelta(days=i + 1)).isoformat(), "三紅", ["甲"] + on_edge) for i in range(100)]
        rows += [dated(f"B{i}", (start + dt.timedelta(days=i)).isoformat(), "三紅", ["乙"] + too_old) for i in range(100)]
        cache = build_fresh(rows)
        last = {p["name"]: p["lastPlayed"] for p in cache["players"]["players"]}
        self.assertEqual((last["甲"], last["乙"]), ("2026-07-15", "2026-07-14"))
        boards = {b["id"]: b for b in cache["leaderboard"]["boards"]}
        for board_id in ("position", "roleTitles"):
            with self.subTest(board=board_id):
                names = {r["name"] for r in boards[board_id]["rows"]}
                self.assertIn("甲", names)
                self.assertFalse(names & ({"乙"} | set(too_old)))

    def test_assassin_board_needs_ten_attempts(self) -> None:
        """Nine assassinations as 刺客 (games that reached 三藍) are too few, ten are enough; 三紅 games
        as 刺客 are not attempts."""
        rows = [LOG_HEADERS]
        for name, attempts in (("十次", 10), ("九次", 9)):
            others = [f"{name}{i}" for i in range(1, 10)]
            outcomes = ["三藍死", "三藍活"] * 5
            rows += [dated(f"{name}{i}", "2026-10-01", outcomes[i], [name] + others) for i in range(attempts)]
            rows += [dated(f"{name}紅{i}", "2026-10-02", "三紅", [name] + others) for i in range(5)]
        board = next(b for b in build_fresh(rows)["leaderboard"]["boards"] if b["id"] == "assassin")
        self.assertEqual([(r["name"], r["hits"], r["attempts"], r["value"]) for r in board["rows"]], [("十次", 5, 10, 50.0)])


# Ten players who keep their seats while the deal rotates: in game R<i> special role j (刺客 莫甘娜 莫德雷德
# 奧伯倫 派西維爾 梅林) sits in seat index (j + i) % 10, so every 10 games each player is dealt every special
# role once and 忠臣 four times -- 26 games per special role and 104 as 忠臣 in 260 games. R0..R159 are all
# 三紅 (red roles win, blue roles lose: role theory 40.0 for everyone); R160..R259 follow ROT_LATE[i % 10],
# so in those games each player's result is fixed per role. Three games a day from 2026-05-01 (R259 =
# 2026-07-26): everyone is active as of 2026-10-12.
ROT_NAMES = ["子", "丑", "寅", "卯", "辰", "巳", "午", "未", "申", "酉"]  # seats 1..9, then seat 0 (= 10)
ROT_LATE = ["三紅", "三藍活", "三藍死", "三藍活", "三紅", "三藍活", "三藍死", "三紅", "三藍活", "三藍活"]
ROT_GAMES, ROT_SWITCH = 260, 160


def rot_config(i: int) -> str:
    return "".join(gc.SEATS[(j + i) % 10] for j in range(6))


def rot_outcome(i: int) -> str:
    return "三紅" if i < ROT_SWITCH else ROT_LATE[i % 10]


def rotation_log() -> list[list[str]]:
    return [LOG_HEADERS] + [
        log_row(f"R{i}", rot_config(i), rot_outcome(i), ROT_NAMES, date=(dt.date(2026, 5, 1) + dt.timedelta(days=i // 3)).isoformat())
        for i in range(ROT_GAMES)
    ]


def rot_win(role: str, outcome: str) -> bool:
    """The final result, written out again: red roles win on 三紅 / 三藍死, blue roles on 三藍活 only."""
    return outcome in ("三紅", "三藍死") if role in RED_ROLES else outcome == "三藍活"


def rot_role(s: int, i: int) -> str:
    """The role of the player in seat index s in game R<i>."""
    j = (s - i) % 10
    return ROLE_ORDER[j] if j < 6 else "忠臣"


def rot_expected_role_theory(s: int, pick: Callable[[list, int], list]) -> float:
    """Role theory of the player in seat index s, recomputed from the fixture's rule (not from the cache):
    `pick(games as the role, K)` chooses the games of each role (no cell here has fewer than 3)."""
    total = Fraction(0)
    for j, role in enumerate(ROLE_ORDER):
        k = 40 if role == "忠臣" else 10
        used = pick([i for i in range(ROT_GAMES) if rot_role(s, i) == role], k)
        wins = sum(1 for i in used if rot_win(role, rot_outcome(i)))
        total += Fraction(gc.ROLE_DEAL_TENTHS[role], 10) * Fraction(100 * wins, len(used))
    return round(total * 10) / 10


def rot_expected_overall_theory(s: int, population: dict) -> float:
    """整體理論 of the player in seat index s, from the fixture's rule: their own seat's seven cells (26
    games each, 104 as 忠臣, never fewer than 5) plus the other 63 cells at the population rate."""
    label = gc.SEAT_LABELS[gc.SEATS[s]]
    total = Fraction(0)
    for role in ROLE_ORDER:
        weight = Fraction(gc.ROLE_DEAL_TENTHS[role], 100)
        games = [i for i in range(ROT_GAMES) if rot_role(s, i) == role]
        wins = sum(1 for i in games if rot_win(role, rot_outcome(i)))
        total += weight * Fraction(100 * wins, len(games))
        total += weight * sum(Fraction(str(v)) for seat, v in population[role].items() if seat != label)
    return round(total * 10) / 10


def rot_expected_outcomes(s: int, games: range) -> dict:
    """任務勝率 / 刺殺勝率 of the player in seat index s over these games, from the fixture's rule."""
    red = [i for i in games if rot_role(s, i) in RED_ROLES]
    blue = [i for i in games if rot_role(s, i) not in RED_ROLES]
    red_m = sum(1 for i in red if rot_outcome(i) == "三紅")
    blue_m = sum(1 for i in blue if rot_outcome(i) != "三紅")
    three_blue = [i for i in games if rot_outcome(i) != "三紅"]
    hits = sum(1 for i in three_blue if (rot_outcome(i) == "三藍死") == (rot_role(s, i) in RED_ROLES))
    return {
        "missionWinRate": rnd1((red_m + blue_m) / len(games) * 100),
        "missionRedWinRate": rnd1(red_m / len(red) * 100), "missionBlueWinRate": rnd1(blue_m / len(blue) * 100),
        "assassinWinRate": rnd1(hits / len(three_blue) * 100) if three_blue else None,
        "threeBlueGames": len(three_blue),
    }


class RotationBoardsTest(unittest.TestCase):
    """main / improved / overall / position boards and the overview rankings on a rotating deal."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.cache = build_fresh(rotation_log())
        cls.boards = {b["id"]: b for b in cls.cache["leaderboard"]["boards"]}
        cls.players = {p["name"]: p for p in cls.cache["players"]["players"]}

    def test_fixture(self) -> None:
        zi = self.players["子"]
        self.assertEqual(zi["rawRoleGames"], {r: 104.0 if r == "忠臣" else 26.0 for r in ROLE_ORDER})
        self.assertEqual(list(self.boards), ["main", "position", "overall", "theory", "improved", "assassin", "roleTitles"])

    def test_main_board_is_role_theory_over_the_role_windows(self) -> None:
        board = self.boards["main"]
        self.assertEqual((board["period"], board["minGames"]), ("各角色近 10 場、忠臣近 40 場", 100))
        self.assertEqual(board["roleWindowGames"], {r: 40 if r == "忠臣" else 10 for r in ROLE_ORDER})
        self.assertNotIn("windowGames", board)
        self.assertTrue(board["note"].startswith("近 90 天內有出賽、六個特殊角色各至少 10 場、忠臣至少 40 場；"
                                                 "位置理論、最終勝率、任務勝率、刺殺勝率看最近 100 場、整體理論看生涯；"))
        self.assertEqual(len(board["rows"]), 10)
        for r in board["rows"]:
            s, theory = ROT_NAMES.index(r["name"]), self.players[r["name"]]["theory"]
            self.assertEqual(list(r), ["rank", "name", "value", "roleTheory", "positionTheory", "overallTheory",
                                       "finalWinRate", *OUTCOME_FIELDS, "games", "careerGames", "from", "to",
                                       "sparseRoles", "sparseSeats"])
            self.assertEqual(r["value"], rot_expected_role_theory(s, lambda games, k: games[-k:]))
            self.assertEqual((r["roleTheory"], r["games"], r["sparseRoles"]), (r["value"], 100, 0))
            self.assertEqual(theory["roleWindows"]["roleTheory"], r["value"])
            self.assertTrue(theory["roleWindows"]["fullWindows"])
            self.assertEqual((r["positionTheory"], r["finalWinRate"]),
                             (theory["last100"]["positionTheory"], theory["last100"]["finalWinRate"]))
            self.assertEqual((r["overallTheory"], r["careerGames"]), (theory["career"]["overallTheory"], 260))
            self.assertEqual({k: r[k] for k in OUTCOME_FIELDS}, rot_expected_outcomes(s, range(ROT_GAMES - 100, ROT_GAMES)))
        # 子 (seat 1) in R160..R259: 刺客 wins (三紅), 莫甘娜 and 莫德雷德 lose (三藍活), 奧伯倫 wins (三紅),
        # 派西維爾 loses (三藍死), 梅林 wins (三藍活), 忠臣 wins 2 of 4 -> 0.1 x 300 + 0.4 x 50 = 50.0. Their
        # last 10 games as 刺客 are R160..R250 (2026-06-23 on), the last as 莫甘娜 R259 (2026-07-26).
        zi = next(r for r in board["rows"] if r["name"] == "子")
        self.assertEqual((zi["value"], zi["from"], zi["to"]), (50.0, "2026-06-23", "2026-07-26"))
        top = self.cache["overview"]["topPlayersByRoleTheory"]  # all-time, same people here
        self.assertEqual([(t["name"], t["roleTheory"], t["overallTheory"]) for t in top],
                         [(r["name"], r["roleTheory"], r["overallTheory"]) for r in board["rows"]])

    def test_improved_board_compares_the_role_windows_before(self) -> None:
        board = self.boards["improved"]
        self.assertEqual((board["period"], board["minGames"]), ("各角色近 10 場、忠臣近 40 場 vs 再之前同樣場數", 200))
        # The windows before (R60..R159 in every role) are all 三紅: 40.0 for everyone.
        expected = {n: rnd1(rot_expected_role_theory(s, lambda games, k: games[-k:]) - 40.0) for s, n in enumerate(ROT_NAMES)}
        self.assertEqual({r["name"]: r["value"] for r in board["rows"]}, {n: d for n, d in expected.items() if d > 0})
        for r in board["rows"]:
            self.assertEqual((r["priorRoleTheory"], r["recentGames"], r["priorGames"], r["games"], r["careerGames"]),
                             (40.0, 100, 100, 100, 260))
            self.assertEqual(r["value"], rnd1(r["recentRoleTheory"] - r["priorRoleTheory"]))
        self.assertEqual(next(r for r in board["rows"] if r["name"] == "子")["value"], 10.0)
        self.assertEqual(rot_expected_role_theory(0, lambda games, k: games[-2 * k:-k]), 40.0)

    def test_overall_board_is_the_career_role_by_seat_theory(self) -> None:
        board = self.boards["overall"]
        self.assertEqual((board["period"], board["minGames"]), ("各人生涯全部場次", 250))
        self.assertNotIn("allGames", board)  # not the newcomers' exception
        population = self.cache["overview"]["roleSeatFinalWinRates"]
        for r in board["rows"]:
            s = ROT_NAMES.index(r["name"])
            career = self.players[r["name"]]["theory"]["career"]
            self.assertEqual(r["value"], rot_expected_overall_theory(s, population))
            self.assertEqual((r["overallTheory"], r["roleTheory"], r["positionTheory"], r["finalWinRate"], r["games"]),
                             (r["value"], career["roleTheory"], career["positionTheory"], career["finalWinRate"], 260))
            self.assertEqual(r["roleTheory"], rot_expected_role_theory(s, lambda games, k: games))
            # One seat all career: its 7 cells have 26 (忠臣 104) games, the other 63 are the population's.
            self.assertEqual((r["sparseCells"], r["populationShare"]), (63, 90.0))
            self.assertEqual({k: r[k] for k in OUTCOME_FIELDS}, rot_expected_outcomes(s, range(ROT_GAMES)))
        # 子's career role theory: 刺客 26/26, 莫甘娜 and 莫德雷德 16/26, 奧伯倫 26/26, 派西維爾 0/26, 梅林
        # 10/26, 忠臣 20/104 -> 0.1 x 361.54 + 0.4 x 19.23 = 43.85 -> 43.8.
        self.assertEqual(next(r for r in board["rows"] if r["name"] == "子")["roleTheory"], 43.8)
        overall = self.cache["overview"]["topPlayersByOverallTheory"]
        self.assertEqual([(t["name"], t["overallTheory"]) for t in overall], [(r["name"], r["value"]) for r in board["rows"]])
        with config_patch(overallMinGames=261):  # nobody qualifies: the board is left out
            ids = [b["id"] for b in build_fresh(rotation_log())["leaderboard"]["boards"]]
        self.assertNotIn("overall", ids)

    def test_position_board(self) -> None:
        board = self.boards["position"]
        seat_rates = self.cache["overview"]["seatFinalWinRates"]
        for r in board["rows"]:
            s = ROT_NAMES.index(r["name"])
            label = gc.SEAT_LABELS[gc.SEATS[s]]
            wins = sum(1 for i in range(ROT_SWITCH, ROT_GAMES) if rot_win(rot_role(s, i), rot_outcome(i)))
            # One seat played (100 games), the other nine at the population rate.
            expected = (Fraction(wins) + sum(Fraction(str(v)) for k, v in seat_rates.items() if k != label)) / 10
            self.assertEqual(r["value"], round(expected * 10) / 10)
            self.assertEqual((r["games"], r["sparseSeats"]), (100, 9))

    def test_windows_follow_the_config(self) -> None:
        with config_patch(roleWindowGames=5, loyalWindowGames=20):
            cache = build_fresh(rotation_log())
        boards = {b["id"]: b for b in cache["leaderboard"]["boards"]}
        self.assertEqual(boards["main"]["period"], "各角色近 5 場、忠臣近 20 場")
        self.assertEqual(cache["overview"]["theoryConfig"]["roleWindowGames"], {r: 20 if r == "忠臣" else 5 for r in ROLE_ORDER})
        self.assertEqual((cache["leaderboard"]["config"]["roleWindowGames"], cache["leaderboard"]["config"]["loyalWindowGames"]), (5, 20))
        zi = {p["name"]: p for p in cache["players"]["players"]}["子"]["theory"]["roleWindows"]
        self.assertEqual((zi["games"], zi["roles"]["忠臣"]["window"], zi["roleTheory"]), (50, 20, 50.0))
        # The 5 / 20 games before the last ones are R160 on too: nobody improved, so no improved board.
        self.assertNotIn("improved", boards)


# ---------------------------------------------------------------------------
# Names that differ only by letter case / width are one player (Edward 2026-10-13)
# ---------------------------------------------------------------------------

def variant_names(i: int) -> list[str]:
    """Seat names of game S<i> as typed: seat 1 is Nova (54x "Nova", 28x "NOVA", 28x full-width
    "ｎｏｖａ" with stray spaces), seat 2 is Kite (55x "kite" first, then 55x "KITE": a tie, the
    spelling seen first wins); the other seats as in leaderboard_log."""
    nova = ("NOVA", " ｎｏｖａ ", "Nova", "Nova")[i % 4]
    kite = "kite" if i < 55 else "KITE"
    return [nova, kite] + (SEAT_NAMES[2:9] + ["新人"] if i >= 97 else SEAT_NAMES[2:])


def name_log(names_of: Callable[[int], list[str]]) -> list[list[str]]:
    rows = [LOG_HEADERS, dated("U0", "", "三紅"), dated("U1", "", "三紅")]
    for i in range(110):
        rows.append(dated(f"S{i}", s_date(i), (EARLY if i < 60 else LATE)[i % 4], names_of(i)))
    return rows


def build_named(log: list[list[str]], aliases: gc.PlayerAliases = gc.NO_ALIASES) -> dict:
    cache, _ = gc.assemble_cache(
        gc.build_cache(gc.parse_game_log(log), as_of=TEST_AS_OF, aliases=aliases), None,
        strength_builder=lambda players: {"perPlayer": {}}, placeholder_builders={}, as_of=TEST_AS_OF,
    )
    return cache


class PlayerNameMergeTest(unittest.TestCase):
    def test_key(self) -> None:
        for spelling in ("Nova", "NOVA", "nova", " nova ", "ｎｏｖａ", "ＮＯＶＡ", "No​va", "nOvA　"):
            with self.subTest(spelling=spelling):
                self.assertEqual(gc.player_name_key(spelling), "nova")
        self.assertEqual(gc.player_name_key("Ｔｏｖｏ　Ｗｒｅｎ"), "tovo wren")
        self.assertNotEqual(gc.player_name_key("Nova"), gc.player_name_key("Novo"))
        self.assertEqual(gc.player_name_key("雪球"), "雪球")  # CJK untouched
        self.assertEqual(gc.player_name_key(None), "")

    def test_key_matches_the_shared_ts_matcher(self) -> None:
        """The same table PlayerNameLookup.test.ts checks @avalon/shared playerNameKey against: the bots,
        the website search and the stats API find a player by exactly the key the cache merged him by."""
        fixture = json.loads(NAME_KEY_CASES.read_text(encoding="utf-8"))
        cases = fixture["cases"]
        self.assertGreater(len(cases), 20)
        for case in cases:
            with self.subTest(name=case["input"]):
                self.assertEqual(gc.player_name_key(case["input"]), case["key"])
        # player_aliases.json: the same table checks @avalon/shared playerIdentityKey / aliasTarget.
        aliases = gc.parse_player_aliases({"aliases": fixture["aliases"]})
        self.assertGreater(len(fixture["aliasCases"]), 8)
        for case in fixture["aliasCases"]:
            with self.subTest(alias=case["input"]):
                self.assertEqual(gc.player_identity_key(case["input"], aliases), case["identityKey"])
                official = aliases.official.get(aliases.keys.get(gc.player_name_key(case["input"]), ""))
                self.assertEqual(official, case["official"])

    def test_display_is_the_most_used_spelling_ties_go_to_the_first_seen(self) -> None:
        games = gc.parse_game_log(name_log(variant_names))
        before = [dict(g.seat_players) for g in games]
        merged, names = gc.canonicalize_player_names(games)
        self.assertEqual([dict(g.seat_players) for g in games], before)  # input untouched
        typed = [g for g in merged if g.id.startswith("S")]
        self.assertEqual({g.seat_players["1"] for g in typed}, {"Nova"})
        self.assertEqual({g.seat_players["2"] for g in typed}, {"kite"})
        self.assertEqual((names.merged_players, names.merged_spellings), (2, 3))  # Nova 3 spellings, kite 2
        self.assertEqual(names.summary(), "3 spelling(s) that differ only by letter case / full- or half-width "
                                          "folded into 2 player(s)")
        again, names2 = gc.canonicalize_player_names(merged)  # idempotent
        self.assertIs(again, merged)
        self.assertEqual(names2.merged_spellings, 0)
        self.assertEqual((names.doubled_games, names2.doubled_games), (0, 0))

    def test_one_player_on_two_seats_is_counted_for_the_log(self) -> None:
        """A game listing "Nova" and "ｎｏｖａ" on two seats: one player for the cache, so the log
        says how many such games there are (counts only), to fix in 玩1..玩0."""
        def doubled(i: int) -> list[str]:
            names = variant_names(i)
            return names[:2] + ["ｎｏｖａ" if i == 0 else names[2]] + names[3:]
        _, names = gc.canonicalize_player_names(gc.parse_game_log(name_log(doubled)))
        self.assertEqual(names.doubled_games, 1)
        self.assertTrue(names.summary().endswith("; 1 game(s) list one player on two seats (check 玩1..玩0)"))
        _, plain = gc.canonicalize_player_names(gc.parse_game_log(name_log(variant_names)))
        self.assertEqual(plain.doubled_games, 0)
        self.assertNotIn("two seats", plain.summary())

    def test_every_per_player_structure_merges(self) -> None:
        """Typed with variants or typed the same way every time: the same cache, byte for byte
        (players, playerDetails, seat / role stats, theory, leaderboard boards and thresholds,
        overview rankings, chemistry matrices)."""
        def canonical(i: int) -> list[str]:
            return ["Nova", "kite"] + variant_names(i)[2:]
        threshold = mock.patch.object(gc, "CHEMISTRY_MIN_GAMES", 50)
        threshold.start()
        self.addCleanup(threshold.stop)
        typed = build_named(name_log(variant_names))
        clean = build_named(name_log(canonical))
        self.assertEqual(json.dumps(typed, ensure_ascii=False, sort_keys=True),
                         json.dumps(clean, ensure_ascii=False, sort_keys=True))
        rows = {p["name"]: p for p in typed["players"]["players"]}
        self.assertNotIn("NOVA", rows)
        self.assertEqual(rows["Nova"]["totalGames"], 110.0)
        self.assertEqual(rows["Nova"]["theory"]["career"]["games"], 110)
        self.assertEqual(rows["Nova"]["roleSeatStats"], {"刺客|1": {"games": 110.0, "wins": rows["Nova"]["rawTotalWins"],
                                                                   "winRate": rows["Nova"]["winRate"]}})
        self.assertEqual(set(typed["playerDetails"]), set(rows))
        position = next(b for b in typed["leaderboard"]["boards"] if b["id"] == "position")
        self.assertIn("Nova", {r["name"] for r in position["rows"]})  # 110 career games: over the 100-game threshold
        roster = typed["chemistry"]["coWin"]["players"]
        self.assertTrue({"Nova", "kite"} <= set(roster))
        self.assertEqual(typed["chemistry"]["outcomePair"]["rowLabels"], roster)
        # seatOutcomes / outcomePair are counted after the merge: every spelling's games are Nova's.
        seat1 = rows["Nova"]["seatOutcomes"]["1"]
        self.assertEqual(seat1["threeRed"] + seat1["threeBlueDead"] + seat1["threeBlueAlive"], 110)
        self.assertEqual(typed["chemistry"]["outcomePair"]["games"][roster.index("Nova")][roster.index("kite")], 110)  # Nova + kite, all 110 games
        self.assertEqual(gc.validate_new_cache(typed, None), [])

    def test_split_names_never_reach_a_threshold_alone(self) -> None:
        """Nova's 110 games typed three ways used to be three players under the 100-game board."""
        typed = build_named(name_log(variant_names))
        position = next(b for b in typed["leaderboard"]["boards"] if b["id"] == "position")
        self.assertEqual(position["minGames"], 100)
        self.assertEqual(len([r for r in position["rows"] if gc.player_name_key(r["name"]) == "nova"]), 1)

    def test_old_cache_with_split_names_passes_the_guards(self) -> None:
        """The first refresh after the merge: the existing file still has Nova / NOVA / nova rows."""
        prev = fake_cache(players=12)
        split = [("Nova", 40.0), ("NOVA", 7.0), ("nova", 3.0), ("Kite", 9.0), ("KITE", 2.0)]
        prev["players"]["players"] += [{"name": n, "totalGames": g} for n, g in split]
        prev["overview"]["totalPlayers"] = prev["players"]["total"] = 17
        new = fake_cache(players=12)
        new["players"]["players"] += [{"name": "Nova", "totalGames": 50.0}, {"name": "Kite", "totalGames": 11.0}]
        new["overview"]["totalPlayers"] = new["players"]["total"] = 14
        self.assertEqual(gc.distinct_players(prev), 14)
        self.assertEqual(gc.games_regressions(new, prev), [])
        self.assertEqual(gc.validate_new_cache(new, prev), [])
        new["players"]["players"][-2]["totalGames"] = 49.0  # one game lost: still refused
        self.assertEqual(gc.games_regressions(new, prev), [("Nova", 50.0, 49.0)])
        many = fake_cache(players=40)  # 40 players typed two ways = 80 rows; merged: 40, no drop
        many["players"]["players"] += [{"name": f"p{i}", "totalGames": 1.0} for i in range(40)]
        many["overview"]["totalPlayers"] = many["players"]["total"] = 80
        merged = fake_cache(players=40)
        for row in merged["players"]["players"]:
            row["totalGames"] += 1
        self.assertEqual(gc.validate_new_cache(merged, many), [])
        lines = gc.compare_summary(merged, many)
        self.assertIn("只差大小寫／全半形而併入同一位玩家的舊名字 40 個", lines[1])
        self.assertNotIn("消失", lines[1])
        self.assertNotIn("p1", "\n".join(lines))

    def test_carried_per_player_rows_follow_the_merge(self) -> None:
        players = {"Nova": {}, "Kite": {}, "丙": {}}
        per_player = {
            "NOVA": {"hasData": True, "sampleSize": 30},
            "Nova": {"hasData": True, "sampleSize": 60},
            "nova": {"hasData": False, "sampleSize": 2},
            "KITE": {"hasData": True, "sampleSize": 12},  # Kite's own row is a placeholder
            "Kite": {"hasData": False, "sampleSize": 3},
            "Gone": {"hasData": True, "sampleSize": 5},
        }
        folded = gc.fold_per_player_rows(per_player, players)
        self.assertEqual(folded, {"Nova": {"hasData": True, "sampleSize": 60},
                                  "Kite": {"hasData": True, "sampleSize": 12},
                                  "Gone": {"hasData": True, "sampleSize": 5}})
        prev = fake_cache(players=1)
        prev["archetype"] = {"perPlayer": per_player}
        new = fake_cache(players=1)
        new["playerDetails"] = {n: {"player": {"totalGames": 9.0}} for n in players}
        carried = gc.carry_over_sections(new, prev, {"archetype": placeholder})
        self.assertEqual(carried["archetype"], 1)  # only 丙 needs a placeholder
        self.assertEqual(set(new["archetype"]["perPlayer"]), {"Nova", "Kite", "丙", "Gone"})
        self.assertIn("NOVA", prev["archetype"]["perPlayer"])  # previous untouched

    def test_snapshot_counts(self) -> None:
        """The checked-in 牌譜 snapshot: how many spellings fold (counts only)."""
        if not SNAPSHOT.exists():
            self.skipTest("sheets_cache.json not found")
        games = gc.parse_game_log(json.loads(SNAPSHOT.read_text(encoding="utf-8")).get("牌譜") or [])
        if len(games) != 2146:
            self.skipTest("sheets_cache.json is not the 2146-game snapshot")
        spellings = {n for g in games for n in g.seat_players.values()}
        merged, names = gc.canonicalize_player_names(games)
        self.assertEqual((len(spellings), names.merged_players, names.merged_spellings), (198, 22, 27))
        self.assertEqual(len(gc.compute_player_stats(merged)), 198 - 27)


# ---------------------------------------------------------------------------
# Player aliases: the owner says two names are one player (player_aliases.json, Edward 2026-10-14)
# ---------------------------------------------------------------------------

# Made-up names only: Tovo Wren and Quill Fen are old names of Ilse Marr.
TEST_ALIASES_DOC = {"_comment": "test", "aliases": {"Tovo Wren": "Ilse Marr", "Quill Fen": "Ilse Marr"}}


def sample_aliases() -> gc.PlayerAliases:
    return gc.parse_player_aliases(TEST_ALIASES_DOC)


def alias_names(i: int) -> list[str]:
    """Seat names of game S<i>: seat 1 is Ilse Marr, typed as her old names (Tovo Wren, also upper-cased
    with a double space, and Quill Fen) and as her official name in lower case; seat 2 as in variant_names."""
    one = ("Tovo Wren", "ilse marr", "TOVO  WREN", "Quill Fen")[i % 4]
    return [one] + variant_names(i)[1:]


def official_names(i: int) -> list[str]:
    return ["Ilse Marr"] + variant_names(i)[1:]


class PlayerAliasTest(unittest.TestCase):
    def test_parse_and_identity_key(self) -> None:
        aliases = sample_aliases()
        self.assertEqual(dict(aliases.names), {"Tovo Wren": "Ilse Marr", "Quill Fen": "Ilse Marr"})
        self.assertEqual(dict(aliases.keys), {"tovo wren": "ilse marr", "quill fen": "ilse marr"})
        self.assertEqual(dict(aliases.official), {"ilse marr": "Ilse Marr"})
        for spelling in ("Tovo Wren", "ＴＯＶＯ　ｗｒｅｎ", " tovo  wren ", "Quill Fen", "QUILL FEN", "Ilse Marr", "ilse marr"):
            with self.subTest(spelling=spelling):
                self.assertEqual(gc.player_identity_key(spelling, aliases), "ilse marr")
        self.assertEqual(gc.player_identity_key("Nova", aliases), "nova")
        self.assertEqual(gc.player_identity_key("Tovo", aliases), "tovo")  # part of an alias: someone else
        self.assertEqual(gc.player_identity_key("Tovo Wren", gc.NO_ALIASES), "tovo wren")
        tidy = gc.parse_player_aliases({"aliases": {" Tovo​  Wren ": "Ilse　Marr"}})
        self.assertEqual(dict(tidy.names), {"Tovo Wren": "Ilse Marr"})  # tidied like a 玩1..玩0 cell

    def test_malformed_documents_are_refused(self) -> None:
        bad = [
            ([], "the top level is not a JSON object"),
            ({"_comment": "x"}, '"aliases" is missing'),
            ({"aliases": ["Tovo Wren", "Ilse Marr"]}, '"aliases" is missing or is not an object'),
            ({"aliases": {"Tovo Wren": 7}}, "aliases entry 1 ('Tovo Wren': 7): both names must be strings"),
            ({"aliases": {"Tovo Wren": "  "}}, "a name is empty"),
            ({"aliases": {"Tovo Wren": "ＴＯＶＯ ＷＲＥＮ"}}, "both names are one player already"),
            ({"aliases": {"Tovo Wren": "Ilse Marr", "TOVO WREN": "Quill Fen"}},
             "aliases entry 2 ('TOVO WREN': 'Quill Fen'): another entry gives this name a different official name"),
            ({"aliases": {"Tovo Wren": "Ilse Marr", "Quill Fen": "ILSE MARR"}}, "spells this official name differently"),
            ({"aliases": {"Tovo Wren": "Ilse Marr", "Ilse Marr": "Quill Fen"}},
             "aliases entry 1 ('Tovo Wren': 'Ilse Marr'): the official name is itself an alias"),
        ]
        for doc, message in bad:
            with self.subTest(doc=doc):
                with self.assertRaises(ValueError) as caught:
                    gc.parse_player_aliases(doc)
                self.assertIn(message, str(caught.exception))
                if isinstance(doc, dict) and isinstance(doc.get("aliases"), dict):
                    with self.assertRaises(ValueError) as public:
                        gc.parse_player_aliases(doc, show_names=False)
                    self.assertNotRegex(str(public.exception), "Tovo|Ilse|Quill|TOVO|ILSE")
        same_target = gc.parse_player_aliases({"aliases": {"Tovo Wren": "Ilse Marr", "TOVO WREN": "Ilse Marr"}})
        self.assertEqual(dict(same_target.keys), {"tovo wren": "ilse marr"})  # a repeated source is fine

    def test_load_missing_unreadable_and_malformed_files(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "player_aliases.json"
            self.assertIs(gc.load_player_aliases(path), gc.NO_ALIASES)  # no file = no aliases
            path.write_text(json.dumps(TEST_ALIASES_DOC), encoding="utf-8")
            # 載入時加上 AI騎士 的別名（with_knight_aliases，站長 2026-11-26）
            self.assertEqual(gc.load_player_aliases(path), gc.parse_player_aliases(gc.with_knight_aliases(TEST_ALIASES_DOC)))
            self.assertEqual(gc.load_player_aliases(path).identity_key("Tovo Wren"), sample_aliases().identity_key("Tovo Wren"))
            path.write_text('{"aliases": {"Tovo Wren": "Ilse Marr",}}', encoding="utf-8")
            with self.assertRaises(gc.FatalError) as caught:
                gc.load_player_aliases(path)
            self.assertEqual((caught.exception.exit_code, caught.exception.title),
                             (gc.EXIT_CONFIG, "Player alias file unreadable"))
            self.assertIn("player_aliases.json cannot be read (JSONDecodeError", str(caught.exception))
            path.write_text(json.dumps({"aliases": {"Tovo Wren": "Ilse Marr", "Ilse Marr": "Quill Fen"}}),
                            encoding="utf-8")
            with quiet_env(GITHUB_ACTIONS="true"), self.assertRaises(gc.FatalError) as public:
                gc.load_player_aliases(path)
            self.assertEqual((public.exception.exit_code, public.exception.title),
                             (gc.EXIT_CONFIG, "Player alias file malformed"))
            self.assertIn("aliases entry 1: the official name is itself an alias", str(public.exception))
            self.assertNotRegex(str(public.exception), "Tovo|Ilse|Quill")  # public log: no names
            with quiet_env(), self.assertRaises(gc.FatalError) as local:
                gc.load_player_aliases(path)
            self.assertIn("'Tovo Wren'", str(local.exception))

    def test_the_repo_alias_file_is_valid(self) -> None:
        """packages/server/player_aliases.json (owner-directed): loads, and every official name is a
        name nobody is an alias of."""
        aliases = gc.load_player_aliases(gc.ALIASES_PATH)
        self.assertTrue(aliases.names)
        doc = json.loads(gc.ALIASES_PATH.read_text(encoding="utf-8"))
        self.assertIsInstance(doc.get("_comment"), str)
        for target_key in aliases.official:
            self.assertNotIn(target_key, aliases.keys)

    def test_two_old_names_merge_into_the_official_name(self) -> None:
        """Typed under two old names (and the official one in lower case) or always as the official
        name: the same cache, byte for byte, except players.aliases."""
        typed = build_named(name_log(alias_names), sample_aliases())
        clean = build_named(name_log(official_names))
        self.assertEqual(typed["players"].pop("aliases"), {"Tovo Wren": "Ilse Marr", "Quill Fen": "Ilse Marr"})
        self.assertNotIn("aliases", clean["players"])
        self.assertEqual(json.dumps(typed, ensure_ascii=False, sort_keys=True),
                         json.dumps(clean, ensure_ascii=False, sort_keys=True))
        rows = {p["name"]: p for p in typed["players"]["players"]}
        self.assertEqual(rows["Ilse Marr"]["totalGames"], 110.0)  # the official spelling, not the most-written
        self.assertFalse({"Tovo Wren", "Quill Fen", "ilse marr", "TOVO WREN"} & set(rows))

        games = gc.parse_game_log(name_log(alias_names))
        merged, names = gc.canonicalize_player_names(games, sample_aliases())
        self.assertEqual({g.seat_players["1"] for g in merged if g.id.startswith("S")}, {"Ilse Marr"})
        self.assertEqual((names.aliased_names, names.aliased_players), (2, 1))  # tovo wren, quill fen
        self.assertEqual((names.merged_players, names.merged_spellings), (2, 2))  # Tovo Wren / TOVO WREN, kite / KITE
        self.assertEqual(names.summary(), "2 spelling(s) that differ only by letter case / full- or half-width "
                                          "folded into 2 player(s); 2 name(s) shown under their official name "
                                          "(player_aliases.json, 1 player(s))")
        self.assertEqual(names.aliases, {"Tovo Wren": "Ilse Marr", "Quill Fen": "Ilse Marr"})
        self.assertEqual(names.display["quill fen"], "Ilse Marr")
        again, names2 = gc.canonicalize_player_names(merged, sample_aliases())  # idempotent
        self.assertIs(again, merged)
        self.assertEqual((names2.aliased_names, names2.aliases), (0, names.aliases))
        _, plain = gc.canonicalize_player_names(games)  # without aliases: three players
        self.assertEqual(plain.aliased_names, 0)
        self.assertEqual(len({plain.display[gc.player_name_key(g.seat_players["1"])] for g in games
                              if g.id.startswith("S")}), 3)

    def test_rename_only_and_aliases_of_absent_players(self) -> None:
        """Only an old name in the games: the player is shown under the official one. An alias whose
        player has no game stays out of players.aliases."""
        aliases = gc.parse_player_aliases({"aliases": {"Tovo Wren": "Ilse Marr", "Zed Ash": "Orla Pike"}})
        cache = build_named(name_log(lambda i: ["Tovo Wren"] + variant_names(i)[1:]), aliases)
        names = [p["name"] for p in cache["players"]["players"]]
        self.assertIn("Ilse Marr", names)
        self.assertNotIn("Tovo Wren", names)
        self.assertEqual(cache["players"]["aliases"], {"Tovo Wren": "Ilse Marr"})
        nobody = build_named(name_log(variant_names), aliases)
        self.assertNotIn("aliases", nobody["players"])

    def test_old_and_official_name_in_one_game_is_one_player_twice(self) -> None:
        def doubled(i: int) -> list[str]:
            names = official_names(i)
            return names[:2] + (["Tovo Wren"] if i == 0 else names[2:3]) + names[3:]
        _, names = gc.canonicalize_player_names(gc.parse_game_log(name_log(doubled)), sample_aliases())
        self.assertEqual(names.doubled_games, 1)

    def test_guard_passes_when_an_alias_merges_a_player(self) -> None:
        """The first refresh after an alias was added: the existing file has the old names as players
        of their own; the new one has one row under the official name and players.aliases."""
        prev = fake_cache(players=12)
        prev["players"]["players"] += [{"name": n, "totalGames": g} for n, g in
                                       (("Tovo Wren", 40.0), ("Quill Fen", 3.0), ("Ilse Marr", 5.0))]
        prev["overview"]["totalPlayers"] = prev["players"]["total"] = 15
        new = fake_cache(players=12)
        new["players"]["players"].append({"name": "Ilse Marr", "totalGames": 49.0})  # one new game
        new["players"]["aliases"] = {"Tovo Wren": "Ilse Marr", "Quill Fen": "Ilse Marr"}
        new["overview"]["totalPlayers"] = new["players"]["total"] = 13
        self.assertEqual(gc.games_regressions(new, prev), [])
        self.assertEqual(gc.distinct_players(prev, gc.cache_aliases(new)), 13)
        self.assertEqual(gc.validate_new_cache(new, prev), [])
        self.assertEqual(gc.validate_new_cache(new, prev, show_names=False), [])
        lines = gc.compare_summary(new, prev, show_names=False)
        self.assertIn("依 player_aliases.json 併入正式名字的舊名字 2 個", lines[1])
        self.assertNotIn("消失", lines[1])
        self.assertNotRegex("\n".join(lines), "Tovo|Quill|Ilse")
        self.assertIn("| 1 | 48 → 49 |", "\n".join(lines))  # her games before: the three rows summed

        new["players"]["players"][-1]["totalGames"] = 47.0  # a game lost on top of the merge: refused
        self.assertEqual(gc.games_regressions(new, prev), [("Tovo Wren", 48.0, 47.0)])
        self.assertTrue(gc.validate_new_cache(new, prev))
        new["players"]["players"][-1]["totalGames"] = 49.0
        del new["players"]["aliases"]  # the same rows without the alias: the old names are lost players
        problem = next(p for p in gc.validate_new_cache(new, prev) if "existing player" in p)
        self.assertIn("Tovo Wren 40→gone", problem)

    def test_guard_follows_an_alias_turned_around(self) -> None:
        """The owner makes the old name the official one again: either cache's players.aliases link them."""
        prev = fake_cache(players=3)
        prev["players"]["players"].append({"name": "Ilse Marr", "totalGames": 48.0})
        prev["players"]["aliases"] = {"Tovo Wren": "Ilse Marr"}
        new = fake_cache(players=3)
        new["players"]["players"].append({"name": "Tovo Wren", "totalGames": 48.0})
        new["players"]["aliases"] = {"Ilse Marr": "Tovo Wren"}
        self.assertEqual(gc.games_regressions(new, prev), [])
        self.assertEqual(gc.cache_aliases(prev, new).identity_key("Ilse Marr"),
                         gc.cache_aliases(prev, new).identity_key("tovo wren"))
        junk = {"players": {"aliases": {"Tovo Wren": 3, "": "Ilse Marr", "Nova": "NOVA"}}}
        self.assertEqual(dict(gc.cache_aliases(junk, None, {"players": "x"}).keys), {})  # lenient

    def test_carried_rows_of_an_old_name_follow_the_alias(self) -> None:
        prev = fake_cache(players=1)
        prev["archetype"] = {"perPlayer": {
            "Tovo Wren": {"hasData": True, "sampleSize": 40},
            "Ilse Marr": {"hasData": True, "sampleSize": 5},
            "Quill Fen": {"hasData": False, "sampleSize": 3},
        }}
        new = fake_cache(players=1)
        new["playerDetails"] = {"Ilse Marr": {"player": {"totalGames": 49.0}}}
        new["players"]["aliases"] = {"Tovo Wren": "Ilse Marr", "Quill Fen": "Ilse Marr"}
        carried = gc.carry_over_sections(new, prev, {"archetype": placeholder})
        self.assertEqual(carried["archetype"], 0)
        self.assertEqual(new["archetype"]["perPlayer"], {"Ilse Marr": {"hasData": True, "sampleSize": 40}})


# ---------------------------------------------------------------------------
# Player splits: one name, two people (player_aliases.json "splits", 站長 2026-11-18). Made-up names:
# Orla Pike is a stranger who used Ilse Marr's nickname.
# ---------------------------------------------------------------------------

SPLIT_DOC = {
    "aliases": {"Tovo Wren": "Ilse Marr"},
    "splits": {"Tovo Wren": [{"as": "Orla Pike", "games": ["S3", "4", "s5"], "note": "a stranger at 面瓦"}]},
}


def split_log(n: int = 40) -> list[list[str]]:
    """Games 1..n (流水號 = i + 1), two a day from 2026-06-01; Ilse Marr on seat 1 (typed as her old name
    Tovo Wren in every third game), 面瓦 for games 21..30, 線瓦 otherwise."""
    rows = [LOG_HEADERS]
    for i in range(n):
        first = "Tovo Wren" if i % 3 == 0 else "Ilse Marr"
        rows.append(dated(str(i + 1), s_date(i), EARLY[i % 4], [first] + SEAT_NAMES[1:],
                          category="面瓦" if 20 <= i < 30 else "線瓦"))
    return rows


def seats_by_game(games: list) -> dict[str, dict[str, str]]:
    """What dataset_seats_by_game reads from the dataset of `games` (rule_moves' `previous`)."""
    return {gc.split_game_id(g): g.seat_players for g in games}


def seat1(games: list) -> dict[str, str]:
    return {g.id: g.seat_players["1"] for g in games}


# SPLIT_DOC with only the rule's "as" name changed (Orla Pike -> Wynn Hale): the same games, a new name.
RENAMED_SPLIT_DOC = {**SPLIT_DOC, "splits": {"Tovo Wren": [{**SPLIT_DOC["splits"]["Tovo Wren"][0], "as": "Wynn Hale"}]}}


def split_dataset(doc: dict, log: list[list[str]]) -> dict:
    """The games dataset a refresh writes for `log` with `doc` as player_aliases.json."""
    games, names = gc.canonicalize_player_names(gc.parse_game_log(log), gc.parse_player_aliases(doc))
    return gc.encode_games_dataset(games, names.aliases)


def split_rename_caches(new_games: float) -> tuple[dict, dict]:
    """(existing, new) caches around a renamed split "as" name: Orla Pike's 3 games before, `new_games`
    under Wynn Hale after; Ilse Marr keeps her 37."""
    prev = fake_cache(players=3)
    prev["players"]["players"] += [{"name": "Ilse Marr", "totalGames": 37.0}, {"name": "Orla Pike", "totalGames": 3.0}]
    prev["players"]["aliases"] = {"Tovo Wren": "Ilse Marr"}
    prev["overview"]["totalPlayers"] = prev["players"]["total"] = 5
    new = fake_cache(players=3)
    new["players"]["players"] += [{"name": "Ilse Marr", "totalGames": 37.0}, {"name": "Wynn Hale", "totalGames": new_games}]
    new["players"]["aliases"] = {"Tovo Wren": "Ilse Marr"}
    new["overview"]["totalPlayers"] = new["players"]["total"] = 5
    return prev, new


class PlayerSplitTest(unittest.TestCase):
    def test_parse(self) -> None:
        aliases = gc.parse_player_aliases(SPLIT_DOC)
        (rule,) = aliases.splits
        self.assertEqual((rule.name, rule.key, rule.as_name), ("Tovo Wren", "ilse marr", "Orla Pike"))
        self.assertEqual(rule.games, frozenset({"S3", "S4", "S5"}))  # S<流水號>, a bare 流水號, lower-case s
        self.assertFalse(rule.has_filter)
        self.assertEqual(gc.parse_player_aliases({"aliases": {}, "splits": {}}).splits, ())
        self.assertEqual(gc.parse_player_aliases({"aliases": {}}).splits, ())
        f = gc.parse_player_aliases({"aliases": {}, "splits": {"Ilse Marr": [
            {"as": "Orla Pike", "from": "2026-06-11", "to": "2026-06-15", "venue": "面瓦", "seat": 1},
            {"as": "Orla Pike", "games": ["D0123456789", "1571000000000000001"]}]}}).splits
        self.assertEqual((f[0].date_from, f[0].date_to, f[0].venue, f[0].seat), ("2026-06-11", "2026-06-15", "面瓦", "1"))
        self.assertEqual(f[1].post_ids, frozenset({"1571000000000000001"}))

    def test_malformed_splits_are_refused(self) -> None:
        def doc(splits: object, aliases: dict | None = None) -> dict:
            return {"aliases": {"Tovo Wren": "Ilse Marr"} if aliases is None else aliases, "splits": splits}
        bad = [
            (doc(["Ilse Marr"]), '"splits" is not an object'),
            (doc({"Ilse Marr": []}), "splits entry 1 ('Ilse Marr'): needs a non-empty list of rules"),
            (doc({"  ": [{"as": "Orla Pike", "games": ["S1"]}]}), "the name must be a non-empty string"),
            (doc({"Ilse Marr": ["S1"]}), "rule 1: a rule is an object"),
            (doc({"Ilse Marr": [{"as": "Orla Pike", "games": ["S1"], "who": 1}]}), "unknown field(s) who"),
            (doc({"Ilse Marr": [{"games": ["S1"]}]}), '"as" (the other person\'s name) must be a non-empty string'),
            (doc({"Ilse Marr": [{"as": "TOVO WREN", "games": ["S1"]}]}), '"as" is the same player as the name'),
            (doc({"Ilse Marr": [{"as": "Quill Fen", "games": ["S1"]}]}, {"Tovo Wren": "Ilse Marr", "Quill Fen": "Zed Ash"}),
             '"as" is an alias source'),
            (doc({"Ilse Marr": [{"as": "Orla Pike", "games": "S1"}]}), '"games" must be a list of game ids'),
            (doc({"Ilse Marr": [{"as": "Orla Pike", "games": ["M12"]}]}), "'M12' is not a game id of the stats"),
            (doc({"Ilse Marr": [{"as": "Orla Pike", "games": ["S1"]}, {"as": "Zed Ash", "games": ["1"]}]}),
             "rule 2: game S1 is already in rule 1 of this name"),
            (doc({"Ilse Marr": [{"as": "Orla Pike", "from": "2026-13-01"}]}), '"from" must be a day YYYY-MM-DD'),
            (doc({"Ilse Marr": [{"as": "Orla Pike", "from": "2026-07-01", "to": "2026-06-01"}]}), '"from" is after "to"'),
            (doc({"Ilse Marr": [{"as": "Orla Pike", "venue": " "}]}), '"venue" must be a 分類'),
            (doc({"Ilse Marr": [{"as": "Orla Pike", "games": ["S1"], "seat": "11"}]}), '"seat" must be one of'),
            (doc({"Ilse Marr": [{"as": "Orla Pike", "games": ["S1"], "note": 3}]}), '"note" must be a string'),
            (doc({"Ilse Marr": [{"as": "Orla Pike"}]}), "picks no game"),
            (doc({"Ilse Marr": [{"as": "Orla Pike", "games": ["S1"]}], "Tovo Wren": [{"as": "Zed Ash", "games": ["S2"]}]}),
             "splits entry 2 ('Tovo Wren'): splits entry 1 is the same player"),
            (doc({"Ilse Marr": [{"as": "Orla Pike", "games": ["S1"]}], "Orla Pike": [{"as": "Zed Ash", "games": ["S2"]}]}),
             '"as" is itself a split name'),
        ]
        for d, message in bad:
            with self.subTest(message=message):
                with self.assertRaises(ValueError) as caught:
                    gc.parse_player_aliases(d)
                self.assertIn(message, str(caught.exception))
                with self.assertRaises(ValueError) as public:
                    gc.parse_player_aliases(d, show_names=False)
                self.assertNotRegex(str(public.exception), "Tovo|Ilse|Quill|Orla|Zed|TOVO")

    def test_malformed_split_file_is_exit_2(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "player_aliases.json"
            path.write_text(json.dumps({"aliases": {}, "splits": {"Ilse Marr": [{"as": "Ilse Marr", "games": ["S1"]}]}}),
                            encoding="utf-8")
            with quiet_env(GITHUB_ACTIONS="true"), self.assertRaises(gc.FatalError) as caught:
                gc.load_player_aliases(path)
            self.assertEqual((caught.exception.exit_code, caught.exception.title),
                             (gc.EXIT_CONFIG, "Player alias file malformed"))
            self.assertNotIn("Ilse", str(caught.exception))

    def test_listed_games_go_to_the_other_person(self) -> None:
        aliases = gc.parse_player_aliases(SPLIT_DOC)
        games = gc.parse_game_log(split_log())
        split, result = gc.apply_player_splits(games, aliases)
        names = seat1(split)
        self.assertEqual({k for k, v in names.items() if v == "Orla Pike"}, {"3", "4", "5"})
        self.assertEqual(names["1"], "Tovo Wren")  # not listed: still hers (the alias merges it later)
        self.assertEqual((result.rules, result.seats, result.games_changed), (1, 3, 3))
        # 4 is typed Tovo Wren, 3 and 5 Ilse Marr: one player (the guard adds the spellings up)
        self.assertEqual(gc.rule_moves(games, split, aliases), {"Ilse Marr": 2, "Tovo Wren": 1})
        self.assertEqual((result.unknown_ids, result.name_absent), ([], []))
        self.assertEqual(seat1(games)["3"], "Ilse Marr")  # the input is untouched
        again, second = gc.apply_player_splits(split, aliases)  # idempotent
        self.assertIs(again, split)
        self.assertEqual(second.seats, 0)
        self.assertEqual(result.summary(), "1 split rule(s) (player_aliases.json): 3 seat(s) in 3 game(s) counted "
                                           "for another person")

    def test_filters_seat_and_problems(self) -> None:
        aliases = gc.parse_player_aliases({"aliases": {"Tovo Wren": "Ilse Marr"}, "splits": {"Ilse Marr": [
            {"as": "Orla Pike", "from": "2026-06-11", "to": "2026-06-20", "venue": "面瓦"},
            {"as": "Zed Ash", "games": ["S1", "S999"], "seat": "2"},
            {"as": "Zed Ash", "to": "2026-06-01", "games": ["S2"]},
        ]}})
        split, result = gc.apply_player_splits(gc.parse_game_log(split_log()), aliases)
        names = seat1(split)
        # 面瓦 games are 21..30 (2026-06-11 .. 2026-06-15): all inside the dates
        self.assertEqual({k for k, v in names.items() if v == "Orla Pike"}, {str(i) for i in range(21, 31)})
        self.assertEqual(names["1"], "Zed Ash")  # rule 3: on or before 2026-06-01 (games 1 and 2) ...
        self.assertEqual(names["2"], "Zed Ash")  # ... or listed
        self.assertEqual(result.per_rule, [10, 0, 2])
        self.assertEqual(result.unknown_ids, ["S999"])
        self.assertEqual(result.name_absent, ["S1"])  # rule 2 wants seat 2, where she does not sit
        self.assertIn("1 listed game id(s) not in the stats; 1 listed game(s) without that name; "
                      "1 rule(s) matched nothing", result.summary())

    def test_doubled_name_split_by_seat(self) -> None:
        rows = split_log(3)
        rows[1] = dated("1", s_date(0), "三紅", ["Ilse Marr"] + SEAT_NAMES[1:5] + ["Ilse Marr"] + SEAT_NAMES[6:])
        aliases = gc.parse_player_aliases({"aliases": {}, "splits": {"Ilse Marr": [
            {"as": "Orla Pike", "games": ["S1"], "seat": "6"}]}})
        games = gc.parse_game_log(rows)
        _, before = gc.canonicalize_player_names(games)
        self.assertEqual(before.doubled_games, 1)
        split, names = gc.canonicalize_player_names(games, aliases)
        self.assertEqual((split[0].seat_players["1"], split[0].seat_players["6"]), ("Ilse Marr", "Orla Pike"))
        self.assertEqual(names.doubled_games, 0)

    def test_cache_counts_the_split_games_for_the_other_person(self) -> None:
        aliases = gc.parse_player_aliases(SPLIT_DOC)
        cache = build_named(split_log(), aliases)
        rows = {p["name"]: p for p in cache["players"]["players"]}
        self.assertEqual(rows["Ilse Marr"]["totalGames"], 37.0)
        self.assertEqual(rows["Orla Pike"]["totalGames"], 3.0)
        self.assertNotIn("Tovo Wren", rows)
        self.assertEqual(cache["players"]["aliases"], {"Tovo Wren": "Ilse Marr"})
        recorded = gc.parse_game_log(split_log())
        games, names = gc.canonicalize_player_names(recorded, aliases)
        self.assertIn("1 split rule(s)", names.summary())
        self.assertEqual(gc.rule_moves(recorded, games, aliases), {"Ilse Marr": 2, "Tovo Wren": 1})
        again, names2 = gc.canonicalize_player_names(games, aliases)  # idempotent as a whole
        self.assertIs(again, games)
        self.assertEqual(names2.splits.seats, 0)

    def test_a_split_is_allowed_only_where_the_previous_dataset_still_had_that_player(self) -> None:
        """GitHub #583：額度逐局跟上一版每局資料集比。"""
        recorded = gc.parse_game_log(split_log(8))
        aliases = gc.parse_player_aliases(SPLIT_DOC)  # S3、S4、S5 的 Ilse Marr（別名 Tovo Wren）算 Orla Pike
        games, _ = gc.canonicalize_player_names(recorded, aliases)
        merged, _ = gc.canonicalize_player_names(recorded, gc.parse_player_aliases({"aliases": SPLIT_DOC["aliases"]}))

        def moves(previous: list, rows: list = recorded) -> dict[str, int]:
            final, _ = gc.canonicalize_player_names(rows, aliases)
            return gc.rule_moves(rows, final, aliases, seats_by_game(previous))

        self.assertEqual(moves(merged), {"Ilse Marr": 3})  # 拆分後的第一晚
        self.assertEqual(moves(games), {})  # 之後每晚
        self.assertEqual(moves(merged[:3]), {"Ilse Marr": 1})  # 上一版還沒有 S4、S5
        half, _ = gc.canonicalize_player_names(recorded, gc.parse_player_aliases({**SPLIT_DOC, "splits": {
            "Tovo Wren": [{"as": "Orla Pike", "games": ["S3"]}]}}))
        self.assertEqual(moves(half), {"Ilse Marr": 2})  # 規則昨天只有 S3，今天加了 S4、S5
        # 試算表先手動改成跟規則一樣：紀錄上規則沒有事做，上一版那個座位還是她
        typed = split_log(8)
        typed[3][LOG_HEADERS.index(gc.PLAYER_COLUMNS["1"])] = "Orla Pike"
        self.assertEqual(moves(merged, gc.parse_game_log(typed)), {"Ilse Marr": 3})
        # 同一天試算表把她從 1 號改到 2 號：規則拿走的是 2 號，還是那一局的她
        typed = split_log(8)
        typed[3][LOG_HEADERS.index(gc.PLAYER_COLUMNS["1"])] = "乙"
        typed[3][LOG_HEADERS.index(gc.PLAYER_COLUMNS["2"])] = "Ilse Marr"
        self.assertEqual(moves(merged, gc.parse_game_log(typed)), {"Ilse Marr": 3})
        # S4 被改打成規則沒說的人：不是拆分
        typed = split_log(8)
        typed[4][LOG_HEADERS.index(gc.PLAYER_COLUMNS["1"])] = "Zed Moss"
        self.assertEqual(moves(merged, gc.parse_game_log(typed)), {"Ilse Marr": 2})
        # 同一個流水號打了兩次：分不出是哪一局，不給
        twice = split_log(8) + [dated("3", s_date(9), "三紅")]
        self.assertEqual(moves(merged, gc.parse_game_log(twice)), {"Ilse Marr": 2})

    def test_a_split_rewritten_to_someone_else_is_allowed_once(self) -> None:
        """拆分改寫成另一個人：上一版坐那裡的是舊規則的人，他少的也是規則拿走的（跟改寫更正一樣）。"""
        def night(rows: list[list[str]], splits: list[dict], previous: list | None = None) -> tuple[list, dict[str, int]]:
            aliases = gc.parse_player_aliases({**SPLIT_DOC, "splits": {"Tovo Wren": splits}})
            recorded = gc.parse_game_log(rows)
            games, _ = gc.canonicalize_player_names(recorded, aliases)
            return games, gc.rule_moves(recorded, games, aliases, seats_by_game(previous or []))

        before = [{"as": "Orla Pike", "games": ["S3", "S4", "S5"]}]
        after = [{"as": "Orla Pike", "games": ["S3", "S4"]}, {"as": "Zed Ash", "games": ["S5"]}]
        previous, _ = night(split_log(8), before)
        games, moves = night(split_log(8), after, previous)
        self.assertEqual(games[4].seat_players["1"], "Zed Ash")
        self.assertEqual(moves, {"Orla Pike": 1})
        self.assertEqual(night(split_log(8), after, games)[1], {})  # 之後每晚

        # 舊規則把她算成那一局本來就有的人（丁 有兩個座位），改寫後 丁 剩自己的座位
        doubled, _ = night(split_log(8), [{"as": "丁", "games": ["S5"]}])
        self.assertEqual(night(split_log(8), [{"as": "Zed Ash", "games": ["S5"]}], doubled)[1], {"丁": 1})

        # 手誤把 S5 的 丁 改打成 Ilse Marr（那一局打了她兩次）：丁 少的一局不是規則拿走的，規則有沒有改寫都一樣
        typed = split_log(8)
        typed[5][LOG_HEADERS.index(gc.PLAYER_COLUMNS["4"])] = "Ilse Marr"
        for splits in (before, after):
            self.assertNotIn("丁", night(typed, splits, previous)[1])

        # 用日期挑局的規則不認改寫：範圍裡沒有她的局，手誤把別人改打成她看起來也一樣
        june = [{"as": "Orla Pike", "from": s_date(0), "to": s_date(7)}]
        stranger = split_log(8)
        stranger[5][LOG_HEADERS.index(gc.PLAYER_COLUMNS["1"])] = "Wynn Hale"
        previous, _ = night(stranger, june)
        self.assertEqual(night(split_log(8), june, previous)[1], {})

        # 指定座位的拆分：S5 把 Ilse Marr 寫在 1、4 號，只有 4 號是別人，她自己還坐在那一局
        def fourth(name: str) -> list[dict]:
            return [{"as": name, "games": ["S5"], "seat": "4"}]

        merged, _ = night(typed, [{"as": "Orla Pike", "games": ["S99"]}])
        previous, moves = night(typed, fourth("Orla Pike"), merged)
        self.assertEqual(moves, {"Ilse Marr": 1})  # 第一晚：少的是她
        games, moves = night(typed, fourth("Zed Ash"), previous)
        self.assertEqual([games[4].seat_players[s] for s in "14"], ["Ilse Marr", "Zed Ash"])
        self.assertEqual(moves, {"Orla Pike": 1})  # 改寫：少的是舊規則的人
        self.assertEqual(night(typed, fourth("Zed Ash"), games)[1], {})  # 之後每晚
        # 寫規則的同一天，試算表把她跟 丁 對調（她從 1 號換到 4 號）：拿走的還是她，丁 沒有少
        swapped = split_log(8)
        for seat, name in (("1", "丁"), ("4", "Ilse Marr")):
            swapped[5][LOG_HEADERS.index(gc.PLAYER_COLUMNS[seat])] = name
        merged, _ = night(split_log(8), [{"as": "Orla Pike", "games": ["S99"]}])
        self.assertEqual(night(swapped, fourth("Orla Pike"), merged)[1], {"Ilse Marr": 1})

    def test_every_small_night_is_judged_by_what_the_rules_took(self) -> None:
        """三個座位的一局，把紀錄、拆分、更正、試算表手改的組合全跑一遍（6,656 晚）：
        (1) 紀錄沒動，只是新增拆分、或改寫成另一個人：一定放行；
        (2) 規則沒改、上一版就在用，試算表改到有人少一局：一定擋下。"""
        name, seats = "Ilse Marr", "123"

        def rules(split: tuple[str, str] | None, fix: dict[str, str]) -> gc.PlayerAliases:
            rule = {"as": split[0], "games": ["S1"], **({"seat": split[1]} if split[1] else {})} if split else {}
            return gc.parse_player_aliases({"aliases": {}, "splits": {name: [rule]} if rule else {},
                                            "seatFixes": [{"game": "S1", "seats": fix}] if fix else []})

        def game(record: tuple[str, ...]) -> gc.GameRow:
            g = gc.GameRow()
            g.id, g.source, g.seat_players = "1", gc.GAME_SOURCE_SHEET, dict(zip(seats, record))
            return g

        def night(record: tuple[str, ...], aliases: gc.PlayerAliases, was: gc.GameRow) -> tuple[bool, bool]:
            """（有沒有人少局，守門放不放行）"""
            row = game(record)
            (now,), _ = gc.canonicalize_player_names([row], aliases)
            allowed = gc.rule_moves([row], [now], aliases, seats_by_game([was]))
            kept = Counter(now.seat_players.values())
            drops = {p: n - kept[p] for p, n in Counter(was.seat_players.values()).items() if n > kept[p]}
            return bool(drops), all(n <= allowed.get(p, 0) for p, n in drops.items())

        splits = [None] + [(to, seat) for to in ("Orla Pike", "Zed Ash") for seat in ("", *seats)]
        false_alarms, let_through, nights = [], [], 0
        for fix in ({}, {"1": "Quill Fen"}, {"3": "丙"}, {"3": name}):
            by_split = {split: rules(split, fix) for split in splits}
            fixed_only = by_split[None]
            for record in itertools.product((name, "丙", "丁"), repeat=3):
                edits = {record[:i] + (to,) + record[i + 1:] for i in range(3) for to in (name, "丙", "丁", "Zed Moss")}
                edits |= {tuple(record[j] for j in order) for order in ((1, 0, 2), (2, 1, 0), (0, 2, 1))}
                (plain,), _ = gc.canonicalize_player_names([game(record)], fixed_only)
                for split, aliases in by_split.items():
                    (was,), _ = gc.canonicalize_player_names([game(record)], aliases)
                    for new, changed in by_split.items():
                        if new and (split is None or split[1] == new[1]):
                            nights += 1
                            if not night(record, changed, was)[1]:
                                false_alarms.append((fix, record, split, new))
                    if split and was.seat_players != plain.seat_players:  # 拆分真的拿走了座位
                        for edited in edits - {record}:
                            nights += 1
                            if night(edited, aliases, was) == (True, True):
                                let_through.append((fix, record, split, edited))
        self.assertEqual((false_alarms, let_through), ([], []))
        self.assertEqual(nights, 6656)

    def test_guard_accepts_the_drop_the_split_explains(self) -> None:
        prev = fake_cache(players=3)
        prev["players"]["players"].append({"name": "Ilse Marr", "totalGames": 40.0})
        prev["overview"]["totalPlayers"] = prev["players"]["total"] = 4
        new = fake_cache(players=3)
        new["players"]["players"] += [{"name": "Ilse Marr", "totalGames": 37.0}, {"name": "Orla Pike", "totalGames": 3.0}]
        new["overview"]["totalPlayers"] = new["players"]["total"] = 5
        refused = gc.validate_new_cache(new, prev, show_names=False)
        self.assertTrue(any("existing player" in p for p in refused))
        self.assertEqual(gc.validate_new_cache(new, prev, split_moves={"Ilse Marr": 3}), [])
        self.assertEqual(gc.validate_new_cache(new, prev, split_moves={"ilse marr": 3}), [])  # any spelling
        new["players"]["aliases"] = {"Tovo Wren": "Ilse Marr"}
        self.assertEqual(gc.validate_new_cache(new, prev, split_moves={"Tovo Wren": 3}), [])  # the alias's old name
        self.assertTrue(gc.validate_new_cache(new, prev, split_moves={"Ilse Marr": 2}))  # one game more than moved
        self.assertTrue(gc.validate_new_cache(new, prev, split_moves={"Orla Pike": 3}))  # moved from someone else

    def test_discord_post_ids_resolve_through_game_db(self) -> None:
        aliases = gc.parse_player_aliases({"aliases": {"Tovo Wren": "Ilse Marr"}, "splits": {"Ilse Marr": [
            {"as": "Orla Pike", "games": ["1571000000000000001", "1571000000000000002", "S9"]}]}})
        db = {"games": [
            {"id": "1571000000000000001", "sources": [{"src": "discord", "id": "1571000000000000001"},
                                                     {"src": "sheet", "id": "S7"}]},
            {"id": "1571000000000000003", "sources": [{"src": "discord", "id": "1571000000000000003"}]},
        ]}
        resolved = gc.resolve_split_post_ids(aliases, db)
        (rule,) = resolved.splits
        self.assertEqual(rule.games, frozenset({"S7", "S9", "1571000000000000002"}))
        self.assertEqual(rule.post_ids, frozenset({"1571000000000000002"}))
        _, result = gc.apply_player_splits(gc.parse_game_log(split_log(10)), resolved)
        self.assertEqual(result.seats, 2)
        self.assertEqual(result.unknown_ids, ["1571000000000000002"])
        self.assertIs(gc.resolve_split_post_ids(gc.NO_ALIASES, db), gc.NO_ALIASES)

    def test_guard_follows_a_renamed_split_name(self) -> None:
        """The owner renames a split rule's "as" name (and nothing else): the existing cache has the old
        name, the new one the new name with the same games, and no alias links the two. The guard matches
        them seat by seat through the committed games dataset (split_renames) instead of seeing a lost player."""
        prev_ds = split_dataset(SPLIT_DOC, split_log())
        new_ds = split_dataset(RENAMED_SPLIT_DOC, split_log())
        renamed = gc.parse_player_aliases(RENAMED_SPLIT_DOC)
        self.assertEqual(gc.split_renames(prev_ds, new_ds, renamed), {"orla pike": "wynn hale"})
        prev, new = split_rename_caches(new_games=3.0)
        refused = gc.validate_new_cache(new, prev, show_names=False)
        self.assertEqual(len(refused), 1)
        self.assertIn("1 existing player(s) would have fewer games", refused[0])
        self.assertIn("1 of them gone; biggest drop 3 game(s)", refused[0])
        renames = gc.split_renames(prev_ds, new_ds, renamed)
        self.assertEqual(gc.games_regressions(new, prev, renames), [])
        self.assertEqual(gc.validate_new_cache(new, prev, renames=renames), [])
        self.assertEqual(gc.validate_new_cache(new, prev, show_names=False, renames=renames), [])
        new["players"]["players"][-1]["totalGames"] = 4.0  # a game more under the new name: fine
        self.assertEqual(gc.validate_new_cache(new, prev, renames=renames), [])
        self.assertEqual(gc.split_renames(prev_ds, prev_ds, gc.parse_player_aliases(SPLIT_DOC)), {})  # no change

    def test_a_renamed_split_name_still_refuses_a_real_loss(self) -> None:
        renamed = gc.parse_player_aliases(RENAMED_SPLIT_DOC)
        prev_ds = split_dataset(SPLIT_DOC, split_log())
        new_ds = split_dataset(RENAMED_SPLIT_DOC, split_log())
        renames = gc.split_renames(prev_ds, new_ds, renamed)
        # The new name has fewer games than the old one had: the drop shows under the old name.
        prev, new = split_rename_caches(new_games=2.0)
        self.assertEqual(gc.games_regressions(new, prev, renames), [("Orla Pike", 3.0, 2.0)])
        problem = next(p for p in gc.validate_new_cache(new, prev, renames=renames) if "existing player" in p)
        self.assertIn("Orla Pike 3→2", problem)
        # 當晚算出來的額度（舊名字的 3 個座位）也一起給：改名已經把兩個名字合起來比，不能再抵一次。
        recorded = gc.parse_game_log(split_log())
        before, _ = gc.canonicalize_player_names(recorded, gc.parse_player_aliases(SPLIT_DOC))
        after, _ = gc.canonicalize_player_names(recorded, renamed)
        moves = gc.rule_moves(recorded, after, renamed, seats_by_game(before))
        self.assertEqual(moves, {"Orla Pike": 3})
        self.assertIn(problem, gc.validate_new_cache(new, prev, split_moves=moves, renames=renames))
        kept_prev, kept_new = split_rename_caches(new_games=3.0)
        self.assertEqual(gc.validate_new_cache(kept_new, kept_prev, split_moves=moves, renames=renames), [])
        # A game of the rule is gone from the new dataset: no rename, the old name is a lost player.
        log = split_log()
        del log[4]  # 流水號 4
        self.assertEqual(gc.split_renames(prev_ds, split_dataset(RENAMED_SPLIT_DOC, log), renamed), {})
        # One of the old name's seats is retyped to somebody else: the seats no longer go to one player.
        log = split_log()
        log[4][LOG_HEADERS.index(gc.PLAYER_COLUMNS["1"])] = "Zed Moss"
        self.assertEqual(gc.split_renames(prev_ds, split_dataset(RENAMED_SPLIT_DOC, log), renamed), {})
        # The new name is no "as" name of the file as this run reads it: not a rename the owner made.
        self.assertEqual(gc.split_renames(prev_ds, new_ds, gc.parse_player_aliases(SPLIT_DOC)), {})
        self.assertEqual(gc.split_renames(prev_ds, new_ds, gc.NO_ALIASES), {})
        # Either dataset unreadable: nothing is matched, the guard stays as strict as before.
        for bad in (None, {}, {"format": "other"}, {**prev_ds, "games": [["1"]]}):
            with self.subTest(bad=str(bad)[:40]):
                self.assertEqual(gc.split_renames(bad, new_ds, renamed), {})
                self.assertEqual(gc.split_renames(prev_ds, bad, renamed), {})

    def test_a_renamed_filter_split_counts_only_games_its_filter_picks(self) -> None:
        """A split rule with a date / 分類 filter: a rename counts only when the filter really passes for
        each of those games in the new dataset -- "the rule has a filter" is not "the game passes it"
        (#382 review)."""
        def doc(as_name: str, **flt: str) -> dict:
            return {"aliases": {"Tovo Wren": "Ilse Marr"}, "splits": {"Tovo Wren": [{"as": as_name, **flt}]}}

        venue = {"venue": "面瓦"}  # games 21..30 (2026-06-11..06-15), her seat 1 in each
        prev_ds = split_dataset(doc("Orla Pike", **venue), split_log())
        new_ds = split_dataset(doc("Wynn Hale", **venue), split_log())
        # The filter passes for every one of the old name's games: a rename.
        self.assertEqual(gc.split_renames(prev_ds, new_ds, gc.parse_player_aliases(doc("Wynn Hale", **venue))),
                         {"orla pike": "wynn hale"})
        both = {"from": "2026-06-11", "to": "2026-06-15", "venue": "面瓦"}
        self.assertEqual(gc.split_renames(prev_ds, new_ds, gc.parse_player_aliases(doc("Wynn Hale", **both))),
                         {"orla pike": "wynn hale"})
        # Same seats all held by the "as" name, but the rule as this run reads it picks other games:
        # another 分類, a date range that starts after them, or one that ends before the last of them.
        for flt in ({"venue": "娛樂"}, {"from": "2026-07-01"}, {"to": "2026-06-13"},
                    {"from": "2026-06-11", "venue": "線瓦"}):
            with self.subTest(flt=flt):
                self.assertEqual(gc.split_renames(prev_ds, new_ds, gc.parse_player_aliases(doc("Wynn Hale", **flt))), {})
        # The new dataset has no date / 分類 to check against: fail closed.
        stripped = {**new_ds, "fields": [f if f not in ("date", "cat") else f + "_" for f in new_ds["fields"]]}
        self.assertEqual(gc.split_renames(prev_ds, stripped, gc.parse_player_aliases(doc("Wynn Hale", **venue))), {})

    def test_the_repo_file_has_a_splits_section(self) -> None:
        doc = json.loads(gc.ALIASES_PATH.read_text(encoding="utf-8"))
        self.assertIsInstance(doc.get("splits"), dict)
        self.assertIn("splits", doc["_comment"])
        gc.load_player_aliases(gc.ALIASES_PATH)  # valid


class SeatFixTest(unittest.TestCase):
    """player_aliases.json "seatFixes": in one game, a seat is the player the owner names (a row typed
    one seat off, two seats swapped). Invented names only."""

    SHIFTED = ["Orla Pike"] + SEAT_NAMES[:9]  # the whole row one seat later; 癸 (seat 0) was never there

    def doc(self, *entries: dict, aliases: dict | None = None) -> dict:
        return {"aliases": aliases or {}, "seatFixes": list(entries)}

    def test_parse(self) -> None:
        a = gc.parse_player_aliases(self.doc({"game": "s2", "seats": {"6": "Orla Pike", "7": "己"}, "note": "swapped"},
                                             {"game": "D0123456789", "seats": {"0": "Zed Ash"}}))
        self.assertEqual(a.seat_fixes, (gc.SeatFix("S2", (("6", "Orla Pike"), ("7", "己"))),
                                        gc.SeatFix("D0123456789", (("0", "Zed Ash"),))))
        self.assertEqual(gc.parse_player_aliases({"aliases": {}}).seat_fixes, ())
        self.assertEqual(gc.parse_player_aliases(self.doc()).seat_fixes, ())

    def test_malformed_seat_fixes_are_refused(self) -> None:
        ok = {"game": "S2", "seats": {"6": "Orla Pike"}}
        bad = [
            ({"aliases": {}, "seatFixes": {"S2": {"6": "Orla Pike"}}}, "not a list"),
            (self.doc("S2"), "an object"),
            (self.doc({**ok, "as": "x"}), "unknown field"),
            (self.doc({"seats": {"6": "Orla Pike"}}), "game id of the stats"),
            (self.doc({**ok, "game": "M12"}), "game id of the stats"),
            (self.doc({**ok, "game": "1571000000000000001"}), "game id of the stats"),  # one stats game per entry
            (self.doc({"game": "S2"}), "non-empty object"),
            (self.doc({"game": "S2", "seats": {}}), "non-empty object"),
            (self.doc({"game": "S2", "seats": {"10": "Orla Pike"}}), "one of 1..9, 0"),
            (self.doc({"game": "S2", "seats": {"6": " "}}), "non-empty name"),
            (self.doc({"game": "S2", "seats": {"6": 7}}), "non-empty name"),
            (self.doc({**ok, "note": 3}), "note"),
            (self.doc({"game": "S2", "seats": {"6": "Orla Pike", "7": "ORLA PIKE"}}), "one player"),
            (self.doc({"game": "S2", "seats": {"6": "Tovo Wren"}}, aliases={"Tovo Wren": "Ilse Marr"}), "alias source"),
            # the same seat of the same game twice (also written as a bare 流水號)
            (self.doc(ok, {"game": "2", "seats": {"6": "Zed Ash"}}), "already set by entry 1"),
        ]
        for doc, why in bad:
            with self.subTest(why=why, doc=doc):
                with self.assertRaises(ValueError) as caught:
                    gc.parse_player_aliases(doc)
                self.assertIn(why, str(caught.exception))
                self.assertNotRegex(str(caught.exception), "Orla|Zed|Tovo")  # no names, in any log
        # the same game in two entries is fine when the seats differ
        self.assertEqual(len(gc.parse_player_aliases(self.doc(ok, {"game": "S2", "seats": {"7": "Zed Ash"}})).seat_fixes), 2)

    def test_malformed_file_is_exit_2(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "player_aliases.json"
            path.write_text(json.dumps(self.doc({"game": "S2", "seats": {"6": "Orla Pike"}},
                                                {"game": "S2", "seats": {"6": "Zed Ash"}})), encoding="utf-8")
            with quiet_env(GITHUB_ACTIONS="true"), self.assertRaises(gc.FatalError) as caught:
                gc.load_player_aliases(path)
            self.assertEqual(caught.exception.exit_code, gc.EXIT_CONFIG)

    def test_only_the_listed_game_and_seats_change(self) -> None:
        games = gc.parse_game_log(split_log(6))
        before = [dict(g.seat_players) for g in games]
        aliases = gc.parse_player_aliases(self.doc(
            {"game": "S2", "seats": dict(zip(SEAT_ORDER, self.SHIFTED))},  # a whole row one seat off
            {"game": "S4", "seats": {"6": "庚", "7": "己"}},  # two seats swapped
        ))
        fixed, result = gc.apply_seat_fixes(games, aliases)
        by_id = {g.id: g.seat_players for g in fixed}
        self.assertEqual([by_id["2"][s] for s in SEAT_ORDER], self.SHIFTED)
        self.assertEqual((by_id["4"]["6"], by_id["4"]["7"]), ("庚", "己"))
        for g, was in zip(fixed, before):
            if g.id == "4":
                self.assertEqual({s: n for s, n in g.seat_players.items() if s not in "67"},
                                 {s: n for s, n in was.items() if s not in "67"})
            elif g.id != "2":
                self.assertEqual(g.seat_players, was)  # every other game: untouched
        self.assertEqual([dict(g.seat_players) for g in games], before)  # the input too
        self.assertEqual((result.rules, result.seats, result.games_changed), (2, 12, 2))
        # S2: 癸 no longer sits there, and neither does Ilse Marr (seat 1 was hers); S4: nobody left
        self.assertEqual(gc.rule_moves(games, fixed, aliases), {"Ilse Marr": 1, "癸": 1})
        self.assertEqual((result.unknown_ids, result.empty_seats), ([], []))
        gc.check_seat_fixes(result)  # nothing to refuse
        again, second = gc.apply_seat_fixes(fixed, aliases)  # idempotent
        self.assertIs(again, fixed)
        self.assertEqual((second.seats, gc.rule_moves(fixed, again, aliases)), (0, {}))
        self.assertEqual(result.summary(), "2 seat fix(es) (player_aliases.json): 12 seat(s) in 2 game(s) set to the "
                                           "name the owner gave")

    def test_a_seat_already_holding_that_player_keeps_its_spelling(self) -> None:
        aliases = gc.parse_player_aliases(self.doc({"game": "S1", "seats": {"1": "Ilse Marr", "2": "乙"}},
                                                   aliases={"Tovo Wren": "Ilse Marr"}))
        games = gc.parse_game_log(split_log(3))  # S1 seat 1 is typed Tovo Wren, her old name
        fixed, result = gc.apply_seat_fixes(games, aliases)
        self.assertIs(fixed, games)
        self.assertEqual(result.seats, 0)

    def test_unknown_game_and_empty_seat_stop_the_refresh(self) -> None:
        rows = split_log(3)
        rows[2] = dated("2", s_date(1), "三紅", SEAT_NAMES[:9] + [""])  # nine players: seat 0 is empty
        games = gc.parse_game_log(rows)
        aliases = gc.parse_player_aliases(self.doc({"game": "S999", "seats": {"1": "Orla Pike"}},
                                                   {"game": "S2", "seats": {"0": "Orla Pike"}}))
        fixed, result = gc.apply_seat_fixes(games, aliases)
        self.assertEqual((result.unknown_ids, result.empty_seats, result.seats), (["S999"], ["S2:0"], 0))
        self.assertIs(fixed, games)
        with self.assertRaises(gc.FatalError) as caught:
            gc.check_seat_fixes(result)
        self.assertEqual((caught.exception.exit_code, caught.exception.title),
                         (gc.EXIT_CONFIG, "Seat fix names an unknown game"))
        self.assertIn("S999", str(caught.exception))
        with self.assertRaises(gc.FatalError) as caught:
            gc.check_seat_fixes(result, {"S999"})  # a game fixed in the other pass (百科AI 局) is not unknown
        self.assertEqual(caught.exception.title, "Seat fix names an empty seat")
        gc.check_seat_fixes(None)

    def test_cache_counts_the_fixed_game_for_the_named_players(self) -> None:
        log = split_log()
        aliases = gc.parse_player_aliases(self.doc({"game": "S2", "seats": dict(zip(SEAT_ORDER, self.SHIFTED))},
                                                   aliases={"Tovo Wren": "Ilse Marr"}))
        plain = {p["name"]: p["totalGames"] for p in build_named(log,
                 gc.parse_player_aliases({"aliases": {"Tovo Wren": "Ilse Marr"}}))["players"]["players"]}
        rows = {p["name"]: p["totalGames"] for p in build_named(log, aliases)["players"]["players"]}
        self.assertEqual(rows["Orla Pike"], 1.0)
        self.assertEqual((rows["Ilse Marr"], rows["癸"]), (plain["Ilse Marr"] - 1, plain["癸"] - 1))
        self.assertEqual(rows["乙"], plain["乙"])  # moved one seat in S2, still one game
        recorded = gc.parse_game_log(log)
        games, names = gc.canonicalize_player_names(recorded, aliases)
        self.assertIn("1 seat fix(es)", names.summary())
        self.assertEqual(gc.rule_moves(recorded, games, aliases), {"Ilse Marr": 1, "癸": 1})
        again, names2 = gc.canonicalize_player_names(games, aliases)  # idempotent as a whole
        self.assertIs(again, games)
        self.assertEqual(names2.seat_fixes.seats, 0)

    def test_a_fix_goes_before_the_splits(self) -> None:
        """The fixed seat holds the name the owner gave; a split of that name then applies to it."""
        doc = self.doc({"game": "S2", "seats": {"3": "Ilse Marr"}})
        doc["splits"] = {"Ilse Marr": [{"as": "Zed Ash", "games": ["S2"], "seat": "3"}]}
        games, _ = gc.canonicalize_player_names(gc.parse_game_log(split_log(3)), gc.parse_player_aliases(doc))
        self.assertEqual((games[1].seat_players["1"], games[1].seat_players["3"]), ("Ilse Marr", "Zed Ash"))

    @staticmethod
    def doubled_log(n: int = 6, *games: str) -> list[list[str]]:
        """split_log(n) where each of `games` (流水號) seats 辛 on 7 and 8 (庚, seat 7, is typed as 辛)."""
        rows = split_log(n)
        for gid in games:
            rows[int(gid)][LOG_HEADERS.index(gc.PLAYER_COLUMNS["7"])] = "辛"
        return rows

    def test_a_fix_that_undoubles_a_record_allows_the_lost_seat(self) -> None:
        """GitHub #577: a record seats one player twice (counted as two games); the fix gives one of the
        seats to someone else, so that player keeps the game and loses the second count. The guard allows
        exactly that seat, in the fixed game only."""
        games = gc.parse_game_log(self.doubled_log(6, "2", "4"))
        aliases = gc.parse_player_aliases(self.doc({"game": "S2", "seats": {"7": "庚"}}))
        fixed, result = gc.apply_seat_fixes(games, aliases)
        self.assertEqual((fixed[1].seat_players["7"], fixed[1].seat_players["8"]), ("庚", "辛"))
        self.assertEqual(result.seats, 1)
        self.assertEqual(gc.rule_moves(games, fixed, aliases), {"辛": 1})  # S4 (doubled, not fixed): nothing
        again, _ = gc.apply_seat_fixes(fixed, aliases)
        self.assertEqual(gc.rule_moves(fixed, again, aliases), {})  # idempotent: nothing left to allow
        self.assertEqual(gc.rule_moves(games, games), {})  # no rules
        # one seat of a doubled player plus another player who leaves the game
        aliases = gc.parse_player_aliases(self.doc({"game": "S2", "seats": {"7": "庚", "1": "Orla Pike"}}))
        fixed, _ = gc.apply_seat_fixes(games, aliases)
        self.assertEqual(gc.rule_moves(games, fixed, aliases), {"辛": 1, "Ilse Marr": 1})
        # both seats of the doubled player: he leaves the game, which the cache counted twice
        aliases = gc.parse_player_aliases(self.doc({"game": "S2", "seats": {"7": "庚", "8": "Orla Pike"}}))
        fixed, _ = gc.apply_seat_fixes(games, aliases)
        self.assertEqual(gc.rule_moves(games, fixed, aliases), {"辛": 2})

    def test_undoubling_since_the_previous_dataset_counts_once_and_only_in_fixed_games(self) -> None:
        """The Sheet itself was un-doubled by hand (GitHub #577: S659 / S968 after 2026-12-07) and the
        fix states the same seating: the record shows no doubling any more, the committed games dataset
        does. One seat per player per fixed game, counted once when both show it."""
        previous = seats_by_game(gc.parse_game_log(self.doubled_log(6, "2", "4")))
        edited = gc.parse_game_log(self.doubled_log(6))  # S2 and S4 typed right now
        aliases = gc.parse_player_aliases(self.doc({"game": "S2", "seats": {"7": "庚"}}))
        fixed, result = gc.apply_seat_fixes(edited, aliases)
        self.assertEqual(result.seats, 0)  # the Sheet already says so
        self.assertEqual(gc.rule_moves(edited, fixed, aliases), {})
        self.assertEqual(gc.rule_moves(edited, fixed, aliases, previous), {"辛": 1})  # S4 is not fixed
        # the record is doubled too: still one seat
        doubled = gc.parse_game_log(self.doubled_log(6, "2"))
        fixed, _ = gc.apply_seat_fixes(doubled, aliases)
        self.assertEqual(gc.rule_moves(doubled, fixed, aliases, previous), {"辛": 1})
        # a player who left the game entirely is no un-doubling (only a seat the fix took counts)
        rows = self.doubled_log(6)
        rows[2][LOG_HEADERS.index(gc.PLAYER_COLUMNS["8"])] = "Orla Pike"
        gone = gc.parse_game_log(rows)
        fixed, _ = gc.apply_seat_fixes(gone, aliases)
        self.assertEqual(gc.rule_moves(gone, fixed, aliases, previous), {})
        # net seats: a fix that moves 辛 to another fixed seat takes none (seat 8, not fixed, retyped by hand)
        swap = gc.parse_player_aliases(self.doc({"game": "S2", "seats": {"1": "辛", "7": "Ilse Marr"}}))
        rows = self.doubled_log(6, "2")
        rows[2][LOG_HEADERS.index(gc.PLAYER_COLUMNS["8"])] = "Zed Moss"
        retyped = gc.parse_game_log(rows)
        fixed, _ = gc.apply_seat_fixes(retyped, swap)
        self.assertEqual(gc.rule_moves(retyped, fixed, swap, previous), {})
        # a committed dataset that is withheld or does not decode allows nothing (fails closed)
        fixed, _ = gc.apply_seat_fixes(doubled, aliases)
        self.assertEqual(gc.rule_moves(doubled, fixed, aliases, {}), {})
        self.assertEqual(gc.dataset_seats_by_game({"fields": []}), {})
        # only a seat the fixes name: S2 is fixed elsewhere (seat 1), its seat 7 was retyped by hand
        other = gc.parse_player_aliases(self.doc({"game": "S2", "seats": {"1": "Orla Pike"}}))
        fixed, _ = gc.apply_seat_fixes(edited, other)
        self.assertEqual(gc.rule_moves(edited, fixed, other, previous), {"Ilse Marr": 1})

    def test_a_player_who_leaves_a_fixed_game_is_allowed_once(self) -> None:
        """GitHub #583：額度只在上一版那一局還有這個人、這次沒有時才給。"""
        recorded = gc.parse_game_log(split_log(6))
        aliases = gc.parse_player_aliases(self.doc({"game": "S2", "seats": {"7": "Orla Pike"}}))
        fixed, _ = gc.apply_seat_fixes(recorded, aliases)
        self.assertEqual(gc.rule_moves(recorded, fixed, aliases, seats_by_game(recorded)), {"庚": 1})
        self.assertEqual(gc.rule_moves(recorded, fixed, aliases, seats_by_game(fixed)), {})  # 之後每晚
        self.assertEqual(gc.rule_moves(recorded, fixed, aliases, seats_by_game(recorded[:1])), {})  # S2 是新的一局
        # 更正改寫成另一個人：上一版坐 7 號的 Orla Pike 也是更正拿走的，紀錄上的 庚 早就不算了
        changed = gc.parse_player_aliases(self.doc({"game": "S2", "seats": {"7": "Zed Ash"}}))
        again, _ = gc.apply_seat_fixes(recorded, changed)
        self.assertEqual(gc.rule_moves(recorded, again, changed, seats_by_game(fixed)), {"Orla Pike": 1})

    def test_a_fixed_seat_explains_only_who_sat_there(self) -> None:
        """一個更正的座位只算在上一版坐那裡的人頭上，不會又算給紀錄上的人，蓋掉他在別的座位真的少的一局。"""
        def moves(rows: list[list[str]], seats: dict[str, str], previous: list) -> dict[str, int]:
            aliases = gc.parse_player_aliases(self.doc({"game": "S2", "seats": seats}))
            recorded = gc.parse_game_log(rows)
            fixed, _ = gc.apply_seat_fixes(recorded, aliases)
            return gc.rule_moves(recorded, fixed, aliases, seats_by_game(previous))

        doubled = gc.parse_game_log(self.doubled_log(6, "2"))  # 辛 在 7、8 號，壬 在 9 號
        rows = self.doubled_log(6, "2")
        rows[2][LOG_HEADERS.index(gc.PLAYER_COLUMNS["8"])] = "Zed Moss"  # 手誤蓋掉 辛 的 8 號
        # 7 號昨天更正成 Orla Pike、今天改寫成 Zed Ash：拿走的是 Orla Pike
        first, _ = gc.apply_seat_fixes(doubled, gc.parse_player_aliases(self.doc({"game": "S2", "seats": {"7": "Orla Pike"}})))
        self.assertEqual(moves(rows, {"7": "Zed Ash"}, first), {"Orla Pike": 1})
        # 更正把 辛 從 7 號換到 9 號（試算表的 9 號已經手動改好）：一拿一還
        rows[2][LOG_HEADERS.index(gc.PLAYER_COLUMNS["9"])] = "辛"
        self.assertEqual(moves(rows, {"7": "庚", "9": "辛"}, doubled), {"壬": 1})

    def test_one_game_with_a_fix_and_a_split_counts_each_seat_once(self) -> None:
        """GitHub #583 第 3 點：快取裡 辛 坐 S2 的 7、8 號；更正把 7 號給 庚，拆分把 3 號的 丙 算成 辛，8 號被手動改掉。辛 只少
        一局，而且不是規則拿走的（一拿一還）；以前「離開那一局」和「重複座位」各給一次，共 2 局。"""
        previous = seats_by_game(gc.parse_game_log(self.doubled_log(6, "2")))
        rows = self.doubled_log(6, "2")
        doc = {**self.doc({"game": "S2", "seats": {"7": "庚"}}), "splits": {"丙": [{"as": "辛", "games": ["S2"]}]}}
        aliases = gc.parse_player_aliases(doc)
        recorded = gc.parse_game_log(rows)
        games, _ = gc.canonicalize_player_names(recorded, aliases)
        self.assertEqual([games[1].seat_players[s] for s in "378"], ["辛", "庚", "辛"])
        self.assertEqual(gc.rule_moves(recorded, games, aliases, previous), {"丙": 1})  # 辛 還是兩個座位
        rows[2][LOG_HEADERS.index(gc.PLAYER_COLUMNS["8"])] = "Zed Moss"
        recorded = gc.parse_game_log(rows)
        games, _ = gc.canonicalize_player_names(recorded, aliases)
        self.assertEqual(gc.rule_moves(recorded, games, aliases, previous), {"丙": 1})

    def test_the_repo_file_has_a_seat_fixes_section(self) -> None:
        doc = json.loads(gc.ALIASES_PATH.read_text(encoding="utf-8"))
        self.assertIsInstance(doc.get("seatFixes"), list)
        self.assertIn("seatFixes", doc["_comment"])
        gc.load_player_aliases(gc.ALIASES_PATH)  # valid


# ---------------------------------------------------------------------------
# rating: 團隊 Elo (compute_rating, Edward 2026-10-30). Invented names only.
# ---------------------------------------------------------------------------

ELO_POOL = ["天樞", "天璇", "天璣", "天權", "玉衡", "開陽", "搖光", "北辰", "南箕", "東井", "西壁", "中台"]


def elo_log() -> list[list[str]]:
    """36 games, two a day from 2026-03-01, 12 invented players: game i seats ELO_POOL[(i + j) % 12] in seat
    index j and deals rot_config(i); results cycle 三紅, 三藍活, 三藍死, 三紅, 三藍活, 三紅."""
    cycle = ["三紅", "三藍活", "三藍死", "三紅", "三藍活", "三紅"]
    return [LOG_HEADERS] + [
        log_row(f"E{i}", rot_config(i), cycle[i % 6], [ELO_POOL[(i + j) % 12] for j in range(10)],
                date=(dt.date(2026, 3, 1) + dt.timedelta(days=i // 2)).isoformat())
        for i in range(36)
    ]


def hand_elo(rel: float, base: float, sd: float, cfg: dict) -> tuple[float, float, float]:
    """The display conversion written out again: (elo, ±1σ, model theory 0..1) of a player rel above the
    veterans' mean, the intercept + mean seat offset being `base`."""
    def theory(x: float) -> float:
        total = 0.0
        for role, tenths in gc.ROLE_DEAL_TENTHS.items():
            if role in RED_ROLES:
                total += tenths / 10 * (1 - 1 / (1 + math.exp(-(base - x / 4))))
            else:
                total += tenths / 10 / (1 + math.exp(-(base + x / 6)))
        return total

    def elo(x: float) -> float:
        th, th0 = theory(x), theory(0.0)
        return cfg["eloBase"] + cfg["eloScale"] * math.log10((th / (1 - th)) / (th0 / (1 - th0)))

    return elo(rel), (elo(rel + sd) - elo(rel - sd)) / 2, theory(rel)


# compute_rating(elo_log()) frozen 2026-10-30 (RATING_CONFIG above); test_one_game_by_hand and the tests after it
# check the rules themselves, this pins the whole replay (order, offsets, newcomers, display conversion).
GOLDEN_RATING_META = (36, "2026-03-01", "2026-03-18", 46.1, 30.7)
GOLDEN_RATING_ROWS = [
    (1, "搖光", 1503.5, 11.6, 30, 46.7), (2, "西壁", 1503.1, 11.6, 30, 46.6), (3, "北辰", 1502.9, 11.6, 30, 46.6),
    (4, "天璇", 1502.9, 11.6, 30, 46.6), (5, "天璣", 1499.5, 11.7, 30, 46.1), (6, "天樞", 1499.3, 11.7, 30, 46.1),
    (7, "天權", 1498.6, 11.7, 30, 45.9), (8, "開陽", 1498.6, 11.7, 30, 46.0), (9, "中台", 1498.5, 11.7, 30, 45.9),
    (10, "東井", 1498.5, 11.7, 30, 45.9), (11, "南箕", 1497.5, 11.7, 30, 45.8), (12, "玉衡", 1497.1, 11.7, 30, 45.7),
]
GOLDEN_RATING_SERIES = [["2026-03-01", 1485, 12, 1], ["2026-03-02", 1485, 12, 2], ["2026-03-03", 1487, 12, 4]]


class RatingTest(unittest.TestCase):
    CFG = gc.RATING_CONFIG

    def rows(self, log: list[list[str]]) -> list:
        return run_like_games(log)

    def test_config(self) -> None:
        # Edward 2026-10-30: everyone weighs the same (no Merlin / assassin multiplier); the researched values.
        self.assertEqual({k: self.CFG[k] for k in ("k", "baseRate", "cellRate", "initialBlueWinRate", "newcomerOffset",
                                                    "veteranGames", "priorSigma", "eloBase", "eloScale",
                                                    "provisionalGames", "boardMinGames")},
                         {"k": 0.05, "baseRate": 0.01, "cellRate": 0.01, "initialBlueWinRate": 0.3,
                          "newcomerOffset": -0.5, "veteranGames": 30, "priorSigma": 0.4, "eloBase": 1500,
                          "eloScale": 400, "provisionalGames": 30, "boardMinGames": 30})
        self.assertEqual(self.CFG["activeDays"], REAL_LEADERBOARD_CONFIG["activeDays"])
        # Order-dependent: never part of the filter engine's parity sections.
        self.assertNotIn("rating", gc.GAMES_DATASET_SECTIONS)
        self.assertIn("rating", gc.SHEET_SECTIONS)

    def test_one_game_by_hand(self) -> None:
        rating = gc.compute_rating(self.rows([LOG_HEADERS, dated("G1", "2026/05/01", "三藍活")]))
        # Everyone starts at 0 (no veteran yet) - 0.5; p = σ(logit 0.3) = 0.3; e = 1 - 0.3 = 0.7.
        p, e = 0.3, 0.7
        base = math.log(0.3 / 0.7) + 0.01 * e + 10 * 0.01 * e  # β after the game + the one game's 10 offsets
        by_name = {r["name"]: r for r in rating["players"]}
        for name, role in zip(SEAT_NAMES, ["刺客", "莫甘娜", "莫德雷德", "奧伯倫", "派西維爾", "梅林"] + ["忠臣"] * 4):
            red = role in RED_ROLES
            rel = -0.5 + (-1 if red else 1) * 0.05 * e
            sd = 1 / math.sqrt(1 / 0.4 ** 2 + p * (1 - p) / (4 if red else 6) ** 2)
            elo, sigma, theory = hand_elo(rel, base, sd, self.CFG)
            self.assertEqual((by_name[name]["elo"], by_name[name]["sigma"], by_name[name]["modelTheory"]),
                             (round(elo, 1), round(sigma, 1), round(theory * 100, 1)), name)
            self.assertEqual((by_name[name]["games"], by_name[name]["provisional"]), (1, True))
            self.assertEqual(rating["series"][name], [["2026-05-01", round(elo), round(sigma), 1]])
        self.assertEqual((rating["games"], rating["skippedGames"], rating["from"], rating["dataThrough"]),
                         (1, 0, "2026-05-01", "2026-05-01"))
        self.assertEqual([r["rank"] for r in rating["players"]], list(range(1, 11)))
        # The blue side won: every blue player is above every red player.
        self.assertEqual({r["name"] for r in rating["players"][:6]}, set(SEAT_NAMES[4:]))

    def test_three_blue_dead_is_a_red_win_and_nobody_is_weighted(self) -> None:
        model = gc._RatingModel(self.CFG)
        game = self.rows([LOG_HEADERS, dated("G1", "2026/05/01", "三藍死")])[0]
        self.assertAlmostEqual(model.play(game), 0.3)
        # e = 0 - 0.3: every blue player -0.015, every red player +0.015 -- Merlin (seat 6) like the 忠臣,
        # the assassin (seat 1) like the other reds.
        self.assertAlmostEqual(model.r["己"], -0.515)
        self.assertAlmostEqual(model.r["庚"], -0.515)
        self.assertAlmostEqual(model.r["甲"], -0.485)
        self.assertAlmostEqual(model.r["乙"], -0.485)
        self.assertAlmostEqual(model.beta, math.log(0.3 / 0.7) - 0.003)
        self.assertEqual(len(model.cells), 10)
        self.assertAlmostEqual(model.cells[("梅林", "6")], -0.003)
        self.assertAlmostEqual(model.cells[("忠臣", "0")], -0.003)

    def test_newcomer_starts_below_the_veterans(self) -> None:
        log = [LOG_HEADERS] + [dated(f"V{i}", (dt.date(2026, 3, 1) + dt.timedelta(days=i)).isoformat(), ("三紅", "三藍活")[i % 2]) for i in range(30)]
        log.append(dated("N1", "2026/05/01", "三紅", SEAT_NAMES[:9] + ["新人"]))
        games = self.rows(log)
        model = gc._RatingModel(self.CFG)
        for g in games[:30]:
            model.play(g)
        veterans = sum(model.r[n] for n in SEAT_NAMES) / 10
        self.assertAlmostEqual(model.veteran_mean(), veterans)
        p = model.play(games[30])
        # 新人 sits in seat 10 (忠臣, blue): start = veterans' mean - 0.5, then + k·(0 - p).
        self.assertAlmostEqual(model.r["新人"], veterans - 0.5 - 0.05 * p)
        rating = gc.compute_rating(games)
        rows = {r["name"]: r for r in rating["players"]}
        self.assertEqual((rows["新人"]["games"], rows["新人"]["provisional"]), (1, True))
        self.assertEqual((rows["甲"]["games"], rows["甲"]["provisional"]), (31, False))
        self.assertEqual(rows["癸"]["games"], 30)

    def test_order_skips_and_undated(self) -> None:
        log = [
            LOG_HEADERS,
            dated("U0", "", "三紅"),                               # undated, top of 牌譜: rated, no point
            dated("B", "2026/06/02", "三藍活"),
            dated("A", "2026/06/01", "三紅"),                      # earlier date: played first
            dated("C", "", "三藍死"),                              # undated: takes A's 06-01, after A
            dated("X1", "2026/06/03", "三紅", SEAT_NAMES[:9] + [""]),   # an empty seat
            dated("X2", "2026/06/03", "三紅", SEAT_NAMES[:9] + ["甲"]),  # 甲 in two seats
            dated("X3", "2026/06/03", "平手"),                     # no result: not counted at all
        ]
        rating = gc.compute_rating(self.rows(log))
        self.assertEqual((rating["games"], rating["skippedGames"], rating["from"], rating["dataThrough"]),
                         (4, 2, "2026-06-01", "2026-06-02"))
        self.assertEqual([(d, n) for d, _, _, n in rating["series"]["甲"]], [("2026-06-01", 3), ("2026-06-02", 4)])
        row = next(r for r in rating["players"] if r["name"] == "甲")
        self.assertEqual((row["firstPlayed"], row["lastPlayed"], row["games"]), ("2026-06-01", "2026-06-02", 4))
        # The order matters (A, B above C: C takes B's day and is played last); the as-of day does not.
        swapped = [log[0], log[1], log[3], log[2], *log[4:]]
        self.assertNotEqual(gc.compute_rating(self.rows(swapped))["players"], rating["players"])
        a = build_fresh(log, dt.date(2026, 10, 12))["rating"]
        b = build_fresh(log, dt.date(2026, 12, 31))["rating"]
        self.assertEqual(a, b)
        self.assertEqual(json.loads(json.dumps(a)), a)

    def test_golden(self) -> None:
        rating = gc.compute_rating(self.rows(elo_log()))
        self.assertEqual((rating["games"], rating["from"], rating["dataThrough"], rating["averageTheory"],
                          rating["blueWinRate"]), GOLDEN_RATING_META)
        self.assertEqual([(r["rank"], r["name"], r["elo"], r["sigma"], r["games"], r["modelTheory"])
                          for r in rating["players"]], GOLDEN_RATING_ROWS)
        self.assertEqual(rating["series"]["天樞"][:3], GOLDEN_RATING_SERIES)
        self.assertEqual(rating["config"], dict(gc.RATING_CONFIG))
        self.assertEqual(set(rating["series"]), set(ELO_POOL))

    def test_committed_cache(self) -> None:
        # Shape only (the numbers move every day): every rated name is a players row with at least as many games.
        if not COMMITTED_CACHE.exists():
            self.skipTest(f"{COMMITTED_CACHE.name} not found")
        cache = json.loads(COMMITTED_CACHE.read_text(encoding="utf-8"))
        if "rating" not in cache:
            self.skipTest("the committed cache predates the rating section")
        rating = cache["rating"]
        totals = {p["name"]: p["totalGames"] for p in cache["players"]["players"]}
        self.assertTrue(rating["players"])
        for row in rating["players"]:
            self.assertIn(row["name"], totals)
            self.assertLessEqual(row["games"], totals[row["name"]])
            self.assertEqual(row["provisional"], row["games"] < rating["config"]["provisionalGames"])
            points = rating["series"].get(row["name"], [])
            self.assertEqual([p[0] for p in points], sorted(p[0] for p in points))
            if points:
                self.assertEqual((points[-1][0], points[-1][3]), (row["lastPlayed"], row["games"]))
        self.assertEqual([r["elo"] for r in rating["players"]], sorted((r["elo"] for r in rating["players"]), reverse=True))


class LeaderboardConfigTest(unittest.TestCase):
    """The knobs of LEADERBOARD_CONFIG: the owner's real values, and that changing one flows through
    to every reader (the doc tells Edward he may)."""

    def test_the_real_config_is_usable(self) -> None:
        cfg = REAL_LEADERBOARD_CONFIG
        self.assertEqual(set(cfg), set(TEST_LEADERBOARD_CONFIG))  # same knobs; the values are the owner's
        for key, value in cfg.items():
            with self.subTest(key=key):
                self.assertIsInstance(value, int)
                self.assertGreaterEqual(value, 1 if key in ("topN", "mainGames", "roleWindowGames", "loyalWindowGames") else 0)
        with mock.patch.dict(gc.LEADERBOARD_CONFIG, REAL_LEADERBOARD_CONFIG, clear=True):
            cache = build_fresh(leaderboard_log())
            windows = gc.theory_windows()
        self.assertEqual(gc.validate_new_cache(cache, None), [])
        self.assertEqual(cache["leaderboard"]["config"], {"theoryWindows": windows, **REAL_LEADERBOARD_CONFIG})
        self.assertEqual(cache["overview"]["theoryConfig"]["theoryWindows"], windows)
        for row in cache["players"]["players"]:
            self.assertEqual(list(row["theory"]), ["roleWindows"] + [gc.theory_key(n) for n in windows] + ["career"])
            self.assertEqual({r: c["window"] for r, c in row["theory"]["roleWindows"]["roles"].items()},
                             cache["overview"]["theoryConfig"]["roleWindowGames"])

    def test_theory_thresholds(self) -> None:
        """Edward 2026-10-30: 角色理論 / 位置理論 from 50 career games, 整體理論 from 2 × that = 100."""
        self.assertEqual(REAL_LEADERBOARD_CONFIG["theoryMinGames"], 50)
        self.assertEqual(REAL_LEADERBOARD_CONFIG["overallMinGames"], 2 * REAL_LEADERBOARD_CONFIG["theoryMinGames"])

    def test_windows_follow_main_games(self) -> None:
        self.assertEqual(gc.theory_windows(), [100])
        self.assertEqual(gc.theory_windows({"mainGames": 0}), [])
        with config_patch(mainGames=80):
            cache = build_fresh(leaderboard_log())
        rows = {p["name"]: p for p in cache["players"]["players"]}
        self.assertEqual(list(rows["甲"]["theory"]), ["roleWindows", "last80", "career"])
        self.assertEqual(cache["leaderboard"]["config"]["theoryWindows"], [80])
        self.assertEqual(cache["overview"]["theoryConfig"], {
            "theoryMinCellGames": 5, "theoryWindows": [80], "mainGames": 80, "activeDays": 90,
            "roleWindowGames": {r: 40 if r == "忠臣" else 10 for r in ROLE_ORDER}, "positionGames": 80, "overallMinGames": 250,
        })
        position = next(b for b in cache["leaderboard"]["boards"] if b["id"] == "position")
        self.assertEqual((position["period"], position["windowGames"], position["minGames"]), ("各人最近 80 場", 80, 80))
        jia = next(r for r in position["rows"] if r["name"] == "甲")
        self.assertEqual(jia["positionTheory"], rows["甲"]["theory"]["last80"]["positionTheory"])
        top = cache["overview"]["topPlayersByPositionTheory"]  # still filled: it reads last<mainGames>
        self.assertEqual(len(top), 10)
        for r in top:
            self.assertEqual((r["positionTheory"], r["games"]), (rows[r["name"]]["theory"]["last80"]["positionTheory"], 80))
        self.assertEqual(gc.validate_new_cache(cache, None), [])

    def test_top_up_off(self) -> None:
        """theoryMinCellGames = 0: the numbers, the board notes and overview.theoryConfig all follow."""
        with config_patch(theoryMinCellGames=0):
            cache = build_fresh(leaderboard_log())
            seats = gc.player_timelines(gc.parse_game_log(leaderboard_log()))["甲"]
            overview = cache["overview"]
            expected = gc.theory_window(seats[-100:], overview["roleFinalWinRates"], overview["seatFinalWinRates"], 0, 100)
        self.assertEqual(overview["theoryConfig"]["theoryMinCellGames"], 0)
        self.assertEqual(cache["leaderboard"]["config"]["theoryMinCellGames"], 0)
        position = next(b for b in cache["leaderboard"]["boards"] if b["id"] == "position")
        self.assertNotIn("補到", position["note"])
        self.assertNotIn("topped up", position["noteEn"])
        jia = next(r for r in position["rows"] if r["name"] == "甲")
        self.assertEqual(jia["positionTheory"], expected["positionTheory"])
        # (Here every played cell has 50+ games, so only the wording changes; TheoryTest checks the
        # numbers of a top-up that matters, with and without it.)
        self.assertEqual(gc.validate_new_cache(cache, None), [])


class OnlyTheDayChangedTest(unittest.TestCase):
    """A run whose only difference from the existing file is the as-of day writes nothing
    (the workflow commits on any byte change, and a commit redeploys the server)."""

    @staticmethod
    def build(log: list[list[str]], as_of: dt.date, previous: dict | None) -> tuple[dict, list]:
        games = gc.parse_game_log(log)
        cache, _ = gc.assemble_cache(
            gc.build_cache(games, as_of), previous,
            strength_builder=lambda players: {"perPlayer": {}}, placeholder_builders={}, games=games, as_of=as_of,
        )
        return json.loads(json.dumps(cache, ensure_ascii=False)), games  # as the file is read back

    def test_next_day_same_games(self) -> None:
        previous, games = self.build(leaderboard_log(), AS_OF, None)
        cache, games = self.build(leaderboard_log(), AS_OF + dt.timedelta(days=1), previous)
        self.assertNotEqual(cache, previous)  # asOf, every board's period, generatedAt, computedAt moved on
        self.assertNotEqual([b["period"] for b in cache["leaderboard"]["boards"]], [b["period"] for b in previous["leaderboard"]["boards"]])
        self.assertEqual([b["rows"] for b in cache["leaderboard"]["boards"]], [b["rows"] for b in previous["leaderboard"]["boards"]])
        self.assertTrue(gc.only_the_day_changed(cache, previous, games))
        self.assertTrue(gc.only_the_day_changed(previous, previous, games))  # same day, same file
        self.assertEqual(gc.previous_as_of(previous), AS_OF)

    def test_anything_else_is_a_change(self) -> None:
        previous, _ = self.build(leaderboard_log(), AS_OF, None)
        next_day = AS_OF + dt.timedelta(days=1)
        cache, games = self.build(leaderboard_log() + [dated("N0", "2026/10/13", "三紅")], next_day, previous)  # a new game
        self.assertFalse(gc.only_the_day_changed(cache, previous, games))
        later = AS_OF + dt.timedelta(days=100)
        cache, games = self.build(leaderboard_log(), later, previous)  # nobody active any more: still only the day
        self.assertTrue(gc.only_the_day_changed(cache, previous, games))
        typo = leaderboard_log() + [dated("F0", "2026/12/01", "三紅")]  # after AS_OF (undated then), before `later`
        previous_with_typo, _ = self.build(typo, AS_OF, None)
        cache, games = self.build(typo, later, previous_with_typo)  # the date became valid: lastPlayed moved
        self.assertFalse(gc.only_the_day_changed(cache, previous_with_typo, games))
        cache, games = self.build(leaderboard_log(), next_day, previous)
        edited = copy.deepcopy(previous)
        edited["leaderboard"]["boards"][0]["note"] += "!"  # e.g. a code change to a board's text
        self.assertFalse(gc.only_the_day_changed(cache, edited, games))
        edited = copy.deepcopy(previous)
        edited["players"]["players"][0]["totalGames"] += 1
        self.assertFalse(gc.only_the_day_changed(cache, edited, games))
        # no previous file, or one without a leaderboard asOf (the first run that writes a leaderboard)
        self.assertFalse(gc.only_the_day_changed(cache, None, games))
        stripped = {k: v for k, v in previous.items() if k != "leaderboard"}
        cache, games = self.build(leaderboard_log(), next_day, stripped)
        self.assertFalse(gc.only_the_day_changed(cache, stripped, games))
        self.assertIsNone(gc.previous_as_of(stripped))
        self.assertIsNone(gc.previous_as_of({"leaderboard": {"asOf": "2026/10/12"}}))
        self.assertIsNone(gc.previous_as_of({"leaderboard": "junk"}))
        self.assertIsNone(gc.previous_as_of(None))


# ---------------------------------------------------------------------------
# featureStudies: L141 from the game log, Wilson intervals, annotations
# ---------------------------------------------------------------------------

def L142_FIXTURE() -> dict:
    """The L142 numbers of the 2026-10 committed snapshot, frozen: the wording checks hold on these
    whatever the daily recompute writes next."""
    rows = [("刺", "Assassin", 100.0, 15), ("忠", "Loyal", 95.43, 394), ("梅", "Merlin", 93.91, 115),
            ("派", "Percival", 92.05, 88), ("德", "Mordred", 84.85, 33), ("奧", "Oberon", 84.62, 13), ("娜", "Morgana", 81.25, 16)]
    cells = [("娜|宣藍|consistent", 12), ("奧|宣藍|consistent", 10), ("梅|宣藍|consistent", 83), ("忠|宣藍|inconsistent", 9), ("刺|宣藍|consistent", 12)]
    return {
        "loopId": "L142", "visualType": "table", "oneLineHook": "old", "takeaway": "old",
        "data": {"rows": [{"role": r, "roleEn": en, "consistencyRate": rate, "total": n} for r, en, rate, n in rows],
                 "highEvCells": [{"label": label, "n": n} for label, n in cells]},
    }


def L136_FIXTURE() -> dict:
    rows = [("梅", "Merlin", 1.57), ("忠", "Loyal", 0.86), ("派", "Percival", 0.08), ("刺", "Assassin", -1.39),
            ("奧", "Oberon", -1.72), ("德", "Mordred", -1.96), ("娜", "Morgana", -2.18)]
    return {"loopId": "L136", "visualType": "divergent", "data": {
        "rows": [{"role": r, "roleEn": en, "signedEv": ev} for r, en, ev in rows],
        "summary": {"blueOverall": 45.35, "redOverall": 43.1, "delta": 2.25},
    }}


def L139_FIXTURE() -> dict:
    return {"loopId": "L139", "visualType": "line", "data": {"baselineRedPct": 46.09, "rows": [
        {"round": "R2", "n": 1829, "threeRedPct": 47.68, "deltaThreeRed": 1.59},
        {"round": "R3", "n": 858, "threeRedPct": 50.58, "deltaThreeRed": 4.5},
    ]}}


def L143_FIXTURE() -> dict:
    return {
        "loopId": "L143", "title": "刺客目標座位偏好", "titleEn": "Assassin Target Seat Preference",
        "oneLineHook": "old", "oneLineHookEn": "old", "sampleSize": {"games": 2146, "attempts": 1130}, "visualType": "bar",
        "data": {"axisLabel": "Hit %", "leaderTierRows": [
            {"tier": "top_leader", "n": 477, "hitRate": 49.06, "missRate": 50.94},
            {"tier": "mid_leader", "n": 368, "hitRate": 42.93, "missRate": 57.07},
            {"tier": "low_leader", "n": 281, "hitRate": 39.15, "missRate": 60.85},
        ]},
        "takeaway": "old", "takeawayEn": "old", "sourceReport": "x.md",
    }


class LakeClaimTest(unittest.TestCase):
    def test_parse_lake_claims(self) -> None:
        text = "157\nooo\n0>2 x\n2>8 o\n6>1x\n4>9 ?\n9>3\n３>５ ｘ\n1>2 O\n2468\noxo\n刺客刺殺:6"
        self.assertEqual(gc.parse_lake_claims(text), [
            ("0", "2", "紅"), ("2", "8", "藍"), ("6", "1", "紅"), ("4", "9", ""), ("9", "3", ""), ("3", "5", "紅"), ("1", "2", "藍"),
        ])
        self.assertEqual(gc.parse_lake_claims(""), [])
        self.assertEqual(gc.parse_lake_claims("12>3 x\n1>23 o"), [])  # not single seats: not lake lines

    def test_wilson_interval(self) -> None:
        self.assertEqual(gc.wilson_interval(0, 0), (0.0, 0.0))
        self.assertEqual(gc.wilson_interval(50, 100), (40.4, 59.6))
        self.assertEqual(gc.wilson_interval(30, 30), (88.6, 100.0))
        self.assertEqual(gc.wilson_interval(0, 10), (0.0, 27.8))
        low, high = gc.wilson_interval(363, 513)
        self.assertTrue(low < 70.8 < high and high - low < 10, (low, high))

    def test_lake_claim_feature_small_fixture(self) -> None:
        # 配置 123456: seats 1-4 red, 5-0 blue.
        log = [
            LOG_HEADERS,
            log_row("G1", "123456", "三紅", SEAT_NAMES, text="7>1 x\n1>2 o\n2>7 x"),  # blue says red: hit; red says blue: miss; red says red: miss
            log_row("G2", "123456", "三藍活", SEAT_NAMES, text="8>5 o\n5>3\n3>9 X"),  # blue says blue: hit; undeclared; red says red: miss
            log_row("G3", "123456", "三藍死", SEAT_NAMES, text="9>4 x"),  # blue says red: hit
        ]
        f = gc.compute_lake_claim_feature(gc.parse_game_log(log), AS_OF)
        self.assertEqual((f["loopId"], f["visualType"], f["sourceReport"], f["computedAt"]), ("L141", "lakeClaim", "generate_cache.py", "2026-10-12"))
        self.assertEqual((f["title"], f["titleEn"]), ("湖中宣告可信度", "Lake claim reliability"))
        self.assertEqual(f["sampleSize"], {"games": 3, "links": 7})
        self.assertEqual(f["data"]["minSample"], 30)
        self.assertEqual(f["data"]["undeclared"], 1)
        cells = {(r["lake"], r["declared"]): (r["n"], r["hits"], r["hitRate"], r["lowSample"]) for r in f["data"]["rows"]}
        self.assertEqual(cells, {
            ("首湖", "紅"): (2, 2, 100.0, True), ("首湖", "藍"): (1, 1, 100.0, True),
            ("二湖", "紅"): (0, 0, 0.0, True), ("二湖", "藍"): (1, 0, 0.0, True),
            ("三湖", "紅"): (2, 0, 0.0, True), ("三湖", "藍"): (0, 0, 0.0, True),
        })
        self.assertEqual([(r["lakeEn"], r["declaredEn"]) for r in f["data"]["rows"]][:2], [("Lake 1", "evil"), ("Lake 1", "good")])
        holders = {(r["holder"], r["declared"]): (r["n"], r["hits"]) for r in f["data"]["holderRows"]}
        self.assertEqual(holders, {("藍", "紅"): (2, 2), ("藍", "藍"): (1, 1), ("紅", "紅"): (2, 0), ("紅", "藍"): (1, 0)})
        for r in f["data"]["rows"] + f["data"]["holderRows"]:
            self.assertEqual((r["ciLow"], r["ciHigh"]), gc.wilson_interval(r["hits"], r["n"]))
            self.assertTrue(r["ciLow"] <= r["hitRate"] <= r["ciHigh"])
        self.assertIn("首湖 100.0%（n=2）", f["oneLineHook"])
        self.assertIn("樣本不足", f["oneLineHook"])
        self.assertIn("Lake 1 100.0% (n=2)", f["oneLineHookEn"])
        self.assertIn("藍方持湖幾乎不說謊（說紅 100.0%、說藍 100.0% 屬實）", f["takeaway"])
        self.assertIn("紅方持湖宣告的可信度只有約 0%", f["takeaway"])
        self.assertIn("n=3", f["takeaway"])
        self.assertIn("judge the holder's side first", f["takeawayEn"])


class AnnotationTextTest(unittest.TestCase):
    """What annotate_feature_studies writes, on frozen numbers (L142/L136/L139/L143_FIXTURE)."""

    @staticmethod
    def annotate(fixture: dict) -> dict:
        return gc.annotate_feature_studies({"features": [fixture]})["features"][0]

    def test_l142(self) -> None:
        l142 = self.annotate(L142_FIXTURE())
        self.assertEqual([(r["role"], r["lowSample"]) for r in l142["data"]["rows"] if r["lowSample"]],
                         [("刺", True), ("奧", True), ("娜", True)])
        self.assertEqual([c["lowSample"] for c in l142["data"]["highEvCells"]], [True, True, False, True, True])
        self.assertEqual(l142["oneLineHook"], "言行一致率，每格附 n：忠臣 95%（n=394）、梅林 94%（n=115）、派西維爾 92%（n=88）、"
                                              "莫德雷德 85%（n=33）；樣本不足（n < 30）：刺客 100%（n=15）、奧伯倫 85%（n=13）、莫甘娜 81%（n=16）")
        self.assertIn("「刺客 100% 言行一致」只是 15 筆的巧合", l142["takeaway"])
        self.assertIn("85%～95%", l142["takeaway"])
        self.assertIn("Assassin 100% (n=15)", l142["oneLineHookEn"])
        self.assertIn("small samples (n < 30)", l142["oneLineHookEn"])
        self.assertIn("15-case coincidence", l142["takeawayEn"])
        enough = L142_FIXTURE()
        for r in enough["data"]["rows"]:
            r["total"] = 50
        l142 = self.annotate(enough)
        self.assertFalse(any(r["lowSample"] for r in l142["data"]["rows"]))
        self.assertNotIn("樣本不足", l142["oneLineHook"])
        self.assertIn("81%～100%", l142["takeaway"])

    def test_l143(self) -> None:
        l143 = self.annotate(L143_FIXTURE())
        self.assertIn("49%（n=477）", l143["oneLineHook"])
        self.assertIn("39%（n=281）", l143["oneLineHook"])
        self.assertIn("座位輪替", l143["oneLineHook"])
        self.assertIn("不是玩家主動程度的指標", l143["takeaway"])
        self.assertIn("seat rotation", l143["takeawayEn"])
        self.assertEqual(l143["data"], L143_FIXTURE()["data"])  # numbers untouched

    def test_l136(self) -> None:
        l136 = self.annotate(L136_FIXTURE())
        self.assertEqual(l136["oneLineHook"], "各角色改隊後的翻票率差距只有 +1.6（梅林）～ -2.2（莫甘娜）個百分點，差距很小")
        self.assertIn("only +1.6 (Merlin) to -2.2 points (Morgana)", l136["oneLineHookEn"])
        self.assertIn("不足以當判斷依據", l136["takeaway"])
        self.assertIn("只差 2.2 個百分點", l136["takeaway"])

    def test_l139(self) -> None:
        l139 = self.annotate(L139_FIXTURE())
        self.assertEqual(l139["oneLineHook"], "第 3 局打到強制局（第 5 次提議）的場次，三紅率 50.6%（樣本 858），比全部場次的 46.1% 高 4.5 個百分點；只是一起出現，不代表是強制局造成的")
        self.assertIn("結果", l139["takeaway"])
        self.assertIn("不是「紅方在掩護」的證據", l139["takeaway"])
        self.assertIn("does not mean the forced proposal causes it", l139["oneLineHookEn"])
        below = L139_FIXTURE()
        below["data"]["rows"][1].update({"threeRedPct": 40.0, "deltaThreeRed": -6.09})
        self.assertIn("比全部場次的 46.1% 低 6.1 個百分點", self.annotate(below)["oneLineHook"])


def study_game(outcome: str, proposals: list[tuple], claims: tuple = (), kill: str = "") -> gc.GameRow:
    """A GameRow with only what the L136 / L142 / L143 studies read; config 123456: seats 1-4 red
    (刺客, 莫甘娜, 莫德雷德, 奧伯倫), 5 派西維爾, 6 梅林, 7-0 忠臣."""
    g = gc.GameRow()
    g.id, g.category, g.config = "S", "", "123456"
    g.seat_roles = gc.decode_config(g.config)
    g.outcome, g.kill = outcome, kill
    g.voting_proposals = [tuple(p) for p in proposals]
    g.missions = [{"round": r} for r in range(1, max((int(p[0]) for p in proposals), default=0) + 1)]
    g.lake_claims = tuple(claims)
    g.lake1, g.lake2, g.lake3 = (list((c[0], c[1]) for c in claims) + [None, None, None])[:3]
    return g


# Ten proposals led by seats 1..9, 0 in turn (two per round); each team = the leader + two seats at
# offsets that differ from proposal to proposal, so derive_leaders finds exactly this rotation.
_OFFSETS = ((3, 6), (4, 7), (2, 5), (3, 8), (4, 9), (2, 6), (5, 7), (3, 9), (4, 8), (2, 7))
LED_PROPOSALS = [
    (k // 2 + 1, k % 2 + 1, gc.SEATS[k] + gc.SEATS[(k + a) % 10] + gc.SEATS[(k + b) % 10], "")
    for k, (a, b) in enumerate(_OFFSETS)
]


class InPlaceStudiesTest(unittest.TestCase):
    """featureStudies L136 / L142 / L143 recomputed from the per-game fields (2026-12-12)."""

    def test_leader_fixture(self) -> None:
        self.assertEqual(gc.derive_leaders([p[2] for p in LED_PROPOSALS]), list(gc.SEATS))
        self.assertEqual(gc.game_leaders(study_game("三紅", LED_PROPOSALS)), list(gc.SEATS))
        gap = study_game("三紅", [p for p in LED_PROPOSALS if p[0] != 2])  # R2's votes did not parse
        self.assertIsNone(gc.game_leaders(gap))
        short = study_game("三紅", [p for p in LED_PROPOSALS if p[0] <= 4])  # R5 completed but its votes did not parse
        short.missions.append({"round": 5})
        self.assertIsNone(gc.game_leaders(short))
        self.assertTrue(gc.roles_known(short))
        for config in ("", "12345", "112345", "12345?", "1234567"):
            short.config = config
            self.assertFalse(gc.roles_known(short), config)

    def test_vote_flip(self) -> None:
        games = [
            study_game("三紅", [(1, 1, "123", "123"), (1, 2, "234", "2"),  # seats 1 and 3 flip
                               (2, 1, "1234", "1234"), (2, 2, "4321", ""),  # same team: no chance
                               (3, 4, "5678", ""), (3, 5, "6789", "")]),  # forced 5th: no vote
            study_game("三藍活", [(1, 1, "567", "567"), (1, 2, "678", "678")]),  # seats 5 and 8 flip
            study_game("", [(1, 1, "123", "123"), (1, 2, "234", "")]),  # no outcome: not counted
        ]
        with mock.patch.object(gc, "VOTE_FLIP_MIN_CHANCES", 1):
            f = gc.compute_vote_flip_feature(games, AS_OF)
        self.assertEqual((f["loopId"], f["visualType"], f["sourceReport"], f["computedAt"]), ("L136", "divergent", "generate_cache.py", "2026-10-12"))
        self.assertEqual(f["sampleSize"], {"games": 3, "chances": 20})
        self.assertEqual(f["data"]["summary"], {"blueOverall": 16.67, "redOverall": 25.0, "delta": -8.33})
        rows = [(r["role"], r["camp"], r["signedEv"], r["totalChances"], r["flipRedPct"], r["flipBluePct"]) for r in f["data"]["rows"]]
        self.assertEqual(rows, [
            ("派", "blue", 100.0, 2, 0.0, 100.0), ("忠", "blue", 25.0, 8, 0.0, 25.0), ("梅", "blue", 0.0, 2, 0.0, 0.0),
            ("娜", "red", 0.0, 2, 0.0, 0.0), ("奧", "red", 0.0, 2, 0.0, 0.0),
            ("刺", "red", -100.0, 2, 100.0, 0.0), ("德", "red", -100.0, 2, 100.0, 0.0),
        ])
        self.assertIn("+100.0（派西維爾）", f["oneLineHook"])
        self.assertEqual(gc.compute_vote_flip_feature(games, AS_OF)["data"]["rows"], [])  # < 50 chances: no row

    def test_lake_follow(self) -> None:
        claims = (("5", "1", "紅"), ("7", "2", "紅"), ("9", "3", ""))  # 首湖 / 二湖 / 三湖 (undeclared)
        games = [study_game("三紅", LED_PROPOSALS, claims), study_game("三藍活", [])]
        with mock.patch.object(gc, "LAKE_CLAIM_MIN_SAMPLE", 1):
            f = gc.compute_lake_follow_feature(games, AS_OF)
        self.assertEqual(f["sampleSize"], {"games": 2, "links": 3, "leaderEvents": 2})
        # seat 5 leads proposal 5 (R3, team 5 9 4: no seat 1 -> follows 紅); seat 7 leads proposal 7 (R4, team 7 2 4: has seat 2)
        rows = [(r["role"], r["camp"], r["consistencyRate"], r["total"], r["consistent"], r["inconsistent"]) for r in f["data"]["rows"]]
        self.assertEqual(rows, [("派", "blue", 100.0, 1, 1, 0), ("忠", "blue", 0.0, 1, 0, 1)])
        cells = [(c["label"], c["n"], c["threeRedPct"], c["deltaThreeRed"]) for c in f["data"]["highEvCells"]]
        self.assertEqual(cells, [("忠|宣紅|inconsistent", 1, 100.0, 50.0), ("派|宣紅|consistent", 1, 100.0, 50.0)])
        self.assertEqual(f["data"]["highEvCells"][0]["labelEn"], "Loyal | Declared Red | inconsistent")
        f = gc.compute_lake_follow_feature(games, AS_OF)
        self.assertEqual(f["data"]["highEvCells"], [])  # n < 30
        self.assertTrue(all(r["lowSample"] for r in f["data"]["rows"]))
        no_leaders = gc.compute_lake_follow_feature([study_game("三紅", LED_PROPOSALS[:3], claims)], AS_OF)
        self.assertEqual(no_leaders["sampleSize"]["leaderEvents"], 0)
        # 二湖 / 三湖 columns empty, the 文字記錄 line for 首湖 present: only 首湖 counts, after R2
        late = study_game("三紅", LED_PROPOSALS, claims)
        late.lake2 = late.lake3 = None
        self.assertEqual(gc.compute_lake_follow_feature([late], AS_OF)["sampleSize"]["leaderEvents"], 1)

    def test_lake_follow_takeaway_reads_the_camp_gap(self) -> None:
        def row(role: str, en: str, total: int, consistent: int) -> dict:
            return {"role": role, "roleEn": en, "consistencyRate": round(100 * consistent / total, 2),
                    "total": total, "consistent": consistent, "inconsistent": total - consistent}

        apart = {"loopId": "L142", "data": {"rows": [row("忠", "Loyal", 400, 396), row("德", "Mordred", 100, 84)]}}
        text = gc.annotate_feature_studies({"features": [apart]})["features"][0]["takeaway"]
        self.assertIn("表上每個角色都有 30 筆以上", text)
        self.assertIn("藍方持湖者之後派隊跟自己的宣告一致 99%（n=400），紅方 84%（n=100）", text)
        close = {"loopId": "L142", "data": {"rows": [row("忠", "Loyal", 400, 360), row("德", "Mordred", 100, 88)]}}
        self.assertIn("差距不大", gc.annotate_feature_studies({"features": [close]})["features"][0]["takeaway"])

    def test_assassin_seat(self) -> None:
        games = [
            study_game("三藍死", LED_PROPOSALS, kill="6"),  # hit; every seat led once -> seat 6 is 6th: mid
            study_game("三藍活", LED_PROPOSALS, kill="2"),  # miss; seat 2 is 2nd: top
            study_game("三藍活", [], kill="0"),  # leaders unknown: seat row only
            study_game("三紅", LED_PROPOSALS, kill="6"),  # no assassination phase
            study_game("三藍活", LED_PROPOSALS),  # no target written
            study_game("三藍死", LED_PROPOSALS, kill="1"),  # the assassin's own seat: a typo
        ]
        self.assertEqual([(a, t) for _, a, t in gc.assassin_attempts(games)], [("1", "6"), ("1", "2"), ("1", "0")])
        with mock.patch.object(gc, "LAKE_CLAIM_MIN_SAMPLE", 1):
            f = gc.compute_assassin_seat_feature(games, AS_OF)
        self.assertEqual(f["sampleSize"], {"games": 6, "attempts": 3})
        tiers = [(r["tier"], r["n"], r["hitRate"], r["missRate"]) for r in f["data"]["leaderTierRows"]]
        self.assertEqual(tiers, [("top_leader", 1, 0.0, 100.0), ("mid_leader", 1, 100.0, 0.0), ("low_leader", 0, 0.0, 0.0)])
        self.assertEqual(f["data"]["topSeatRows"], [{"seat": 6, "n": 1, "hitRate": 100.0}, {"seat": 2, "n": 1, "hitRate": 0.0},
                                                    {"seat": 10, "n": 1, "hitRate": 0.0}])
        self.assertIn("座位輪替", f["oneLineHook"])
        self.assertEqual(gc.compute_assassin_seat_feature(games, AS_OF)["data"]["topSeatRows"], [])  # n < 30

    def test_refresh_recomputes_them_in_place_only(self) -> None:
        games = [study_game("三紅", LED_PROPOSALS, (("5", "1", "紅"),))]
        previous = {"features": [{"loopId": "L136", "data": {"rows": []}}, {"loopId": "L901", "title": "x"}]}
        out = gc.refresh_feature_studies(previous, games, AS_OF)
        self.assertEqual([f["loopId"] for f in out["features"]], ["L141", "L136", "L901", "L139"])
        self.assertEqual(out["features"][1], gc.compute_vote_flip_feature(games, AS_OF))
        self.assertEqual(out["features"][2], {"loopId": "L901", "title": "x"})
        self.assertEqual([f["loopId"] for f in gc.refresh_feature_studies(None, games, AS_OF)["features"]], ["L141", "L139"])


class FeatureStudiesTest(unittest.TestCase):
    """The committed studies: structure and idempotence only; their numbers change with every daily
    run (L136 / L139 / L141 / L142 / L143 are recomputed), so no literal from them is asserted here."""

    @classmethod
    def setUpClass(cls) -> None:
        if not COMMITTED_CACHE.exists():
            raise unittest.SkipTest(f"{COMMITTED_CACHE.name} not found")
        cls.section = json.loads(COMMITTED_CACHE.read_text(encoding="utf-8")).get("featureStudies") or {}
        if {f.get("loopId") for f in cls.section.get("features", [])} < {"L142", "L143", "L136", "L139"}:
            raise unittest.SkipTest("the committed featureStudies lack the carried-over studies")

    def test_annotate_is_pure_idempotent_and_keeps_numbers(self) -> None:
        before = json.dumps(self.section, sort_keys=True)
        once = gc.annotate_feature_studies(self.section)
        self.assertEqual(json.dumps(self.section, sort_keys=True), before)  # input untouched
        self.assertEqual(gc.annotate_feature_studies(once), once)
        self.assertEqual(list(once), list(self.section))
        self.assertEqual(once["sampleSize"], self.section["sampleSize"])
        originals = {f["loopId"]: f for f in self.section["features"]}

        def numbers(data: object) -> object:  # everything but the lowSample flags
            if isinstance(data, dict):
                return {k: numbers(v) for k, v in data.items() if k != "lowSample"}
            if isinstance(data, list):
                return [numbers(v) for v in data]
            return data

        texts = ("oneLineHook", "oneLineHookEn", "takeaway", "takeawayEn")
        for f in once["features"]:
            with self.subTest(loop=f["loopId"]):
                original = originals[f["loopId"]]
                self.assertEqual(numbers(f["data"]), numbers(original["data"]))
                self.assertEqual({k: v for k, v in f.items() if k not in texts + ("data",)},
                                 {k: v for k, v in original.items() if k not in texts + ("data",)})
                if f["loopId"] in gc._FEATURE_ANNOTATORS:
                    for key in texts:
                        self.assertTrue(isinstance(f[key], str) and f[key], key)
                    self.assertNotEqual(f["takeaway"], f["takeawayEn"])
                    self.assertEqual(f, gc.annotate_feature_studies({"features": [original]})["features"][0])
                else:
                    self.assertEqual(f, original)  # L141 (and anything unknown) is not annotated here
        # The retired build_feature_studies.py text is replaced: the old conclusions never survive a run.
        stale = {"loopId": "L143", "data": L143_FIXTURE()["data"], "takeaway": "刺客模仿模式: 鎖隊長多", "takeawayEn": "x"}
        self.assertNotIn("模仿", gc.annotate_feature_studies({"features": [stale]})["features"][0]["takeaway"])

    def test_annotations_follow_the_committed_numbers(self) -> None:
        """Whatever numbers the committed studies hold, the text names them (wording: AnnotationTextTest)."""
        studies = {f["loopId"]: f for f in gc.annotate_feature_studies(self.section)["features"]}
        l142 = studies["L142"]
        for r in l142["data"]["rows"]:
            self.assertEqual(r["lowSample"], r["total"] < gc.LAKE_CLAIM_MIN_SAMPLE)
            self.assertIn(f"{gc._role_name(r)} {r['consistencyRate']:.0f}%（n={r['total']}）", l142["oneLineHook"])
        for c in l142["data"]["highEvCells"]:
            self.assertEqual(c["lowSample"], c["n"] < gc.LAKE_CLAIM_MIN_SAMPLE)
        self.assertEqual("樣本不足" in l142["oneLineHook"], any(r["lowSample"] for r in l142["data"]["rows"]))
        l143 = studies["L143"]
        top = next(r for r in l143["data"]["leaderTierRows"] if r["tier"] == "top_leader")
        self.assertIn(f"{top['hitRate']:.0f}%（n={top['n']}）", l143["oneLineHook"])
        self.assertIn("座位輪替", l143["oneLineHook"])
        l136 = studies["L136"]
        evs = [r["signedEv"] for r in l136["data"]["rows"]]
        self.assertIn(f"{max(evs):+.1f}（", l136["oneLineHook"])
        self.assertIn(f"{min(evs):+.1f}（", l136["oneLineHook"])
        self.assertIn(f"只差 {l136['data']['summary']['delta']:.1f} 個百分點", l136["takeaway"])
        l139 = studies["L139"]
        r3 = next(r for r in l139["data"]["rows"] if r["round"] == "R3")
        self.assertIn(f"{r3['threeRedPct']:.1f}%（樣本 {r3['n']}）", l139["oneLineHook"])
        self.assertIn("不代表是強制局造成的", l139["oneLineHook"])

    def test_forced_p5_feature_is_computed_from_the_games(self) -> None:
        # 站長 2026-11-20「所有跟數字統計有關的 都應該跟資料庫連動 而不是寫死」：L139 每次從牌譜重算。
        games = gc.parse_game_log(aggregation_log())
        f = gc.compute_forced_p5_feature(games, AS_OF)
        self.assertEqual((f["loopId"], f["visualType"], f["sourceReport"], f["computedAt"]), ("L139", "line", "generate_cache.py", "2026-10-12"))
        self.assertEqual(f["sampleSize"], {"games": len(games)})
        data = f["data"]
        self.assertTrue(set(r["round"] for r in data["rows"]) <= {"R2", "R3", "R4", "R5"})
        forced = lambda g, r: any(p[0] == r and p[1] == 5 for p in g.voting_proposals)  # noqa: E731
        for row in data["rows"]:
            r = int(row["round"][1])
            self.assertEqual(row["n"], sum(1 for g in games if forced(g, r)))
            self.assertGreater(row["n"], 0)
            self.assertAlmostEqual(row["deltaThreeRed"] + row["deltaThreeBlueAlive"] + row["deltaThreeBlueDead"], 0, delta=0.05)
        cmp = data["comparison"]
        self.assertEqual(cmp["withR3Forced"]["n"] + cmp["withoutR3Forced"]["n"], len(games))
        base = 100 * sum(1 for g in games if g.outcome == gc.OUTCOME_THREE_RED) / len(games)
        self.assertAlmostEqual(data["baselineRedPct"], round(base, 2))
        self.assertIn("不代表是強制局造成的", f["oneLineHook"])

    def test_annotate_tolerates_odd_sections(self) -> None:
        self.assertEqual(gc.annotate_feature_studies(None), {})
        odd = {"features": [{"loopId": "L142", "data": {"rows": [{"role": "刺", "total": 3}]}}, "junk", {"loopId": "L999", "x": 1}]}
        out = gc.annotate_feature_studies(odd)
        self.assertTrue(out["features"][0]["data"]["rows"][0]["lowSample"])
        self.assertIn("takeaway", out["features"][0])
        self.assertEqual(out["features"][1:], ["junk", {"loopId": "L999", "x": 1}])

    def test_refresh_replaces_l141_in_place_and_stamps_the_run(self) -> None:
        games = gc.parse_game_log(aggregation_log())
        fresh = gc.refresh_feature_studies(None, games, AS_OF)
        self.assertEqual(list(fresh), ["generatedAt", "sampleSize", "features"])
        self.assertEqual(fresh["generatedAt"], "2026-10-12")
        self.assertEqual(fresh["sampleSize"], {"games": 5, "lakeLinks": 5})  # every fixture game has one lake line
        self.assertEqual([f["loopId"] for f in fresh["features"]], ["L141", "L139"])

        previous = {"generatedAt": "old", "sampleSize": {"games": 1, "lakeLinks": 1, "extra": 7}, "note": "keep",
                    "features": [L143_FIXTURE(), {"loopId": "L141", "visualType": "bar", "data": {"rows": []}}, {"loopId": "L999"}]}
        out = gc.refresh_feature_studies(previous, games, AS_OF)
        self.assertEqual(list(out), ["generatedAt", "sampleSize", "note", "features"])
        self.assertEqual(out["sampleSize"], {"games": 5, "lakeLinks": 5, "extra": 7})
        self.assertEqual([f["loopId"] for f in out["features"]], ["L143", "L141", "L999", "L139"])  # L139 appended when missing
        self.assertEqual(out["features"][1]["visualType"], "lakeClaim")
        self.assertIn("座位輪替", out["features"][0]["oneLineHook"])
        self.assertEqual(out["features"][2], {"loopId": "L999"})
        self.assertEqual(previous["features"][0]["oneLineHook"], "old")  # previous untouched

        committed = gc.refresh_feature_studies(self.section, games, AS_OF)
        self.assertEqual([f["loopId"] for f in committed["features"]], [f["loopId"] for f in self.section["features"]])


# ---------------------------------------------------------------------------
# The whole thing on the checked-in 牌譜 snapshot (shape and a few fixed numbers)
# ---------------------------------------------------------------------------

class SnapshotShapeTest(unittest.TestCase):
    """sheets_cache.json: 2146 games dated up to 2026-02-27, 63 with the 1900/01/01 placeholder."""

    AS_OF = dt.date(2026, 3, 1)  # the day after the snapshot's last game; February 2026 is "last month"

    @classmethod
    def setUpClass(cls) -> None:
        if not (SNAPSHOT.exists() and COMMITTED_CACHE.exists()):
            raise unittest.SkipTest("sheets_cache.json or analysis_cache.json not found")
        log = json.loads(SNAPSHOT.read_text(encoding="utf-8")).get("牌譜") or []
        cls.games = gc.parse_game_log(log)
        if len(cls.games) != 2146:
            raise unittest.SkipTest("sheets_cache.json is not the 2146-game snapshot")
        previous = json.loads(COMMITTED_CACHE.read_text(encoding="utf-8"))
        cls.committed_loop_ids = {f["loopId"] for f in (previous.get("featureStudies") or {}).get("features") or []}
        cls.cache, _ = gc.assemble_cache(
            gc.build_cache(cls.games, cls.AS_OF), previous,
            strength_builder=lambda players: {"perPlayer": {}}, placeholder_builders={}, games=cls.games, as_of=cls.AS_OF,
        )

    def test_pair_matrices_reproduce_the_sheet_tabs(self) -> None:
        """The four formula tabs of the snapshot stop at 流水號 1959. Over those games every cell agrees, but
        for one player's row / column in a game where their name is typed on both sides (1629). 1838 is
        an error value in the tabs' source columns: they leave it out."""
        tabs = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
        labels = [n for n in tabs["同贏"][0][1:] if n]
        games = [g for g in self.games if int(g.id) <= 1959 and g.id != "1838"]
        twice = {gc.player_name_key(n) for g in games if g.id == "1629" for n in g.seat_players.values()
                 if [gc.player_name_key(x) for x in g.seat_players.values()].count(gc.player_name_key(n)) > 1}
        self.assertEqual(len(twice), 1)
        ours = gc.compute_pair_matrices(labels, games)
        checked = 0
        for tab, key in zip(("同贏", "同輸", "贏相關", "同贏-同輸"), gc.CHEMISTRY_MATRICES):
            for i, row in enumerate(tabs[tab][1:]):
                self.assertEqual(row[0], labels[i])
                for j, cell in enumerate(row[1:]):
                    if {gc.player_name_key(labels[i]), gc.player_name_key(labels[j])} & twice:
                        continue
                    # counts exactly; the percentages are whole numbers in the tabs
                    self.assertAlmostEqual(ours[key]["values"][i][j], float(cell.replace("%", "")),
                                           delta=0.0 if key in ("coWin", "coLose") else 0.5)
                    checked += 1
        self.assertEqual(checked, 4 * 27 * 27)

    def test_overview_stages(self) -> None:
        ov = self.cache["overview"]
        self.assertEqual(ov["missionStage"], {"games": 2146, "threeRed": 971, "threeBlue": 1175, "redPct": 45.2, "bluePct": 54.8})
        self.assertEqual(ov["assassinationStage"], {"games": 1175, "merlinKilled": 516, "merlinSurvived": 659, "killPct": 43.9, "survivePct": 56.1})
        self.assertEqual(ov["final"], {"games": 2146, "redWins": 1487, "blueWins": 659, "redPct": 69.3, "bluePct": 30.7})
        self.assertEqual(list(ov["roleFinalWinRates"]), ROLE_ORDER)
        self.assertTrue(all(ov["roleFinalWinRates"][r] > 60 for r in RED_ROLES))
        self.assertEqual(len(ov["topPlayersByExcess"]), 10)
        self.assertTrue(all(t["games"] >= gc.MIN_GAMES_THRESHOLD for t in ov["topPlayersByExcess"]))
        self.assertEqual(list(ov["topPlayersByExcess"][0]), ["name", "excessWinRate", "finalWinRate", "expectedFinalWinRate", "games"])

    def test_player_rows(self) -> None:
        rows = self.cache["players"]["players"]
        role_rates = self.cache["overview"]["roleFinalWinRates"]
        self.assertTrue(all(list(r) == ALL_PLAYER_FIELDS for r in rows))
        self.assertEqual(gc.theory_mismatches(self.cache), [])
        for row in rows:
            self.assertTrue(row["firstPlayed"] <= row["lastPlayed"])
            self.assertEqual(row["excessWinRate"], rnd1(row["finalWinRate"] - row["expectedFinalWinRate"]))
            self.assertEqual(row["expectedFinalWinRate"],
                             rnd1(sum(row["rawRoleGames"][r] * role_rates[r] for r in ROLE_ORDER) / row["totalGames"]))
        self.assertEqual(self.cache["playerDetails"][rows[0]["name"]]["player"]["finalWinRate"], rows[0]["finalWinRate"])
        self.assertEqual(gc.validate_new_cache(self.cache, None), [])

    def test_leaderboard(self) -> None:
        lb = self.cache["leaderboard"]
        self.assertEqual(lb["dates"], {"parsed": 2083, "unparsed": 63, "earliest": "2017-02-13", "latest": "2026-02-27"})
        boards = {b["id"]: b for b in lb["boards"]}
        # 32 players active since 2025-12-02 (171 in all): 22 of them have full role windows (35 in all),
        # 23 have 100 career games, 18 have 250 (24 in all). One newcomer: first game 2025-09-12, before the
        # 90 days, but the 10th game on 2025-12-18 (Edward 2026-10-26: newcomers go by the day they reach 10).
        self.assertEqual(list(boards), ["main", "position", "overall", "theory", "improved", "assassin", "newcomers",
                                        "roleTitles"])
        self.assertEqual([(r["games"], r["firstPlayed"], r["qualifiedOn"]) for r in boards["newcomers"]["rows"]],
                         [(21, "2025-09-12", "2025-12-18")])
        rows = {p["name"]: p for p in self.cache["players"]["players"]}
        self.assertEqual(sum(p["theory"]["roleWindows"]["fullWindows"] for p in rows.values()), 35)
        for board_id in ("main", "position", "overall"):
            self.assertEqual(len(boards[board_id]["rows"]), 10)
            for r in boards[board_id]["rows"]:
                self.assertGreaterEqual(r["to"], "2025-12-02")  # active
        for r in boards["main"]["rows"]:
            rw = rows[r["name"]]["theory"]["roleWindows"]
            self.assertTrue(rw["fullWindows"])
            self.assertEqual((r["roleTheory"], r["games"], r["sparseRoles"]), (rw["roleTheory"], 100, 0))
        for r in boards["position"]["rows"]:
            self.assertEqual((r["games"], r["value"]), (100, rows[r["name"]]["theory"]["last100"]["positionTheory"]))
            self.assertGreaterEqual(r["careerGames"], 100)
        for r in boards["overall"]["rows"]:
            self.assertEqual(r["value"], rows[r["name"]]["theory"]["career"]["overallTheory"])
            self.assertGreaterEqual(r["careerGames"], 250)
        for r in boards["improved"]["rows"]:
            self.assertGreater(r["value"], 0)
            self.assertEqual((r["recentGames"], r["priorGames"]), (100, 100))
        for r in boards["assassin"]["rows"]:
            self.assertTrue(10 <= r["attempts"] <= 20)
            self.assertEqual(r["value"], pct(r["hits"], r["attempts"]))
        # 角色王 (ties 各給, 2026-10-14): 莫甘娜 and 莫德雷德 (18 of 20 each) and 忠臣 (9 of 20) have two
        # holders each -- until then the one with more games in the role won -- so 10 rows, 5 players.
        titles = boards["roleTitles"]["rows"]
        self.assertEqual([r["role"] for r in titles],
                         ["刺客", "莫甘娜", "莫甘娜", "莫德雷德", "莫德雷德", "奧伯倫", "派西維爾", "梅林", "忠臣", "忠臣"])
        self.assertEqual([r["value"] for r in titles], [90.0] * 6 + [45.0, 50.0, 45.0, 45.0])
        self.assertEqual(len({r["name"] for r in titles}), 5)
        for role in ROLE_ORDER:
            holders = [r for r in titles if r["role"] == role]
            self.assertEqual(len({r["value"] for r in holders}), 1)
            keys = [(-r["games"], -r["careerRoleGames"], r["name"]) for r in holders]
            self.assertEqual(keys, sorted(keys))
        ov = self.cache["overview"]
        top = ov["topPlayersByRoleTheory"]
        self.assertEqual(len(top), 10)
        self.assertTrue(all(t["careerGames"] >= 100 and t["games"] == 100 for t in top))
        self.assertTrue(all(t["careerGames"] >= 100 for t in ov["topPlayersByPositionTheory"]))
        self.assertTrue(all(t["careerGames"] >= 250 for t in ov["topPlayersByOverallTheory"]))
        self.assertEqual((len(ov["topPlayersByPositionTheory"]), len(ov["topPlayersByOverallTheory"])), (10, 10))
        # The population baseline: Σ deal probability x role final win rate ≈ 46%.
        ov = self.cache["overview"]
        baseline = sum(gc.ROLE_DEAL_TENTHS[r] * ov["roleFinalWinRates"][r] for r in ROLE_ORDER) / 10
        self.assertAlmostEqual(baseline, 46.1, delta=0.1)
        self.assertEqual(list(ov["seatFinalWinRates"]), [str(i) for i in range(1, 11)])

    def test_feature_studies(self) -> None:
        studies = self.cache["featureStudies"]
        self.assertEqual((studies["generatedAt"], studies["sampleSize"]["games"], studies["sampleSize"]["lakeLinks"]), ("2026-03-01", 2146, 4073))
        loop_ids = [f["loopId"] for f in studies["features"]]
        self.assertEqual(set(loop_ids), {"L141"} | self.committed_loop_ids)  # the committed order is kept, whatever it is
        self.assertEqual(len(loop_ids), len(set(loop_ids)))
        l141 = next(f for f in studies["features"] if f["loopId"] == "L141")
        rows = l141["data"]["rows"]
        self.assertEqual(sum(r["n"] for r in rows), 3990)
        self.assertEqual(l141["data"]["undeclared"], 83)
        self.assertFalse(any(r["lowSample"] for r in rows))
        first_red = next(r for r in rows if r["lake"] == "首湖" and r["declared"] == "紅")
        self.assertEqual((first_red["n"], first_red["hitRate"], first_red["ciLow"], first_red["ciHigh"]), (513, 70.8, 66.7, 74.5))
        holders = {(r["holder"], r["declared"]): r["hitRate"] for r in l141["data"]["holderRows"]}
        self.assertGreater(min(holders[("藍", "紅")], holders[("藍", "藍")]), 98.0)  # blue holders do not lie
        self.assertIn("首湖 70.8%（n=513）", l141["oneLineHook"])


class PlayerVotingTest(unittest.TestCase):
    """虛構三局：R3 每局四次有效提議加一次強制派隊，逐票手算。"""

    NAMES = ["Ilse Marr", "Fenn Pike", "Daro Yew", "Neri Moss", "Oren Vale",
             "Sela Brook", "Tovo Wren", "Jori Vale", "Quill Fen", "Vela Reed"]
    TEXT = "789\nooo\n1789 1- 0+\noooo\n1789\n7890\n1789 7- 0+\n7890 0-\n1789\noooo"

    def games(self, n: int = 3, text: str | None = None) -> list[gc.GameRow]:
        return gc.parse_game_log([LOG_HEADERS] + [
            log_row(str(i), "123456", "三藍活", self.NAMES, date="2026-01-02", text=text or self.TEXT)
            for i in range(n)])

    def test_hand_count_denominators_forced_fifth_and_pr(self) -> None:
        rows = gc.compute_player_voting(self.games())
        loyal = rows["Tovo Wren"]
        self.assertEqual(loyal["r3Reject"]["loyal"],
                         {"hits": 3, "votes": 12, "rate": 25.0, "pr": 62.5, "cohortPlayers": 4})
        self.assertEqual(rows["Ilse Marr"]["r3Reject"]["red"],
                         {"hits": 6, "votes": 12, "rate": 50.0, "pr": 12.5, "cohortPlayers": 4})
        for window, evil, good in (("r3Plus", (3, 6), (6, 6)), ("all", (3, 9), (9, 9))):
            self.assertEqual(tuple(loyal["teamComposition"][window]["evilTeamReject"][k] for k in ("hits", "votes")), evil)
            self.assertEqual(tuple(loyal["teamComposition"][window]["goodTeamApprove"][k] for k in ("hits", "votes")), good)
        self.assertEqual(rows["Sela Brook"]["r3Reject"]["loyal"]["votes"], 0)  # 梅林不混入忠臣
        self.assertEqual(rows["Oren Vale"]["r3Reject"]["loyal"]["votes"], 0)  # 派西維爾亦同

    def test_nine_and_ten_votes_threshold(self) -> None:
        games = self.games(10, "789\nooo\n1789\noooo\n1789\noooo")
        nine = gc.compute_player_voting(games[:9])["Tovo Wren"]["r3Reject"]["loyal"]
        ten = gc.compute_player_voting(games)["Tovo Wren"]["r3Reject"]["loyal"]
        self.assertEqual((nine["votes"], nine["rate"], nine["pr"]), (9, None, None))
        self.assertEqual((ten["votes"], ten["rate"], ten["pr"]), (10, 0.0, 37.5))

    def test_prefix_suffix_fullwidth_inline_and_old_lake(self) -> None:
        text = "７８９　００＋　ＯＯＯ\n０４Ｏ\n1789 -1+0 oooo\n1789 1-0+ oooo"
        proposals = gc.parse_voting_proposals(text)
        self.assertEqual(proposals, [(1, 1, "789", "7890"), (2, 1, "1789", "7890"), (3, 1, "1789", "7890")])

    def test_bad_round_is_omitted_without_shifting_round_or_forced_index(self) -> None:
        text = "789\nooo\n1789\noooo\n1789\n1789 7\n1789\n1789\n1789\noooo\n17890\nooooo"
        proposals = gc.parse_voting_proposals(text)
        self.assertEqual([p[0] for p in proposals], [1, 2, 4])
        self.assertEqual(gc.parse_voting_proposals("789 7-7+\nooo"), [])
        self.assertEqual(gc.parse_voting_proposals("778\nooo"), [])
        self.assertEqual(gc.parse_voting_proposals("789\n" * 6 + "ooo"), [])
        self.assertEqual(gc.parse_voting_proposals("789"), [])

    def test_cache_aliases_purity_and_legacy_fields(self) -> None:
        games = self.games()
        before = copy.deepcopy(games)
        once = gc.compute_player_voting(games)
        self.assertEqual(once, gc.compute_player_voting(games))
        self.assertEqual([g.voting_proposals for g in games], [g.voting_proposals for g in before])
        games[1].seat_players["7"] = "ｔｏｖｏ　ｗｒｅｎ"
        cache = gc.build_cache(games, as_of=AS_OF)
        rows = {p["name"]: p for p in cache["players"]["players"]}
        self.assertEqual(rows["Tovo Wren"]["voting"]["r3Reject"]["loyal"]["votes"], 12)
        self.assertEqual(rows["Tovo Wren"]["winRate"], 100)
        self.assertEqual(cache["playerDetails"]["Tovo Wren"]["player"]["voting"], rows["Tovo Wren"]["voting"])
class RawSheetsExportTest(unittest.TestCase):
    def test_raw_rows_follow_merge_decisions_and_align_headers(self) -> None:
        names = ["Tovo Wren"] + [""] * 9
        main = [LOG_HEADERS, log_row("T1", "123456", "三紅", names, text="123\nxxx")]
        # 本表既有的重複列仍保留；只沿用跨來源與匯入表內的既有去重規則。
        main.append(main[1][:])
        header = list(reversed(LOG_HEADERS)) + ["來源註記"]
        added = log_row("T2", "987654", "三藍活", names, text="456\nooo")
        extra = [header,
                 list(reversed(log_row("D1", "123456", "三紅", names, text="123\nxxx"))) + ["虛構重複列"],
                 list(reversed(added)) + ["虛構來源"],
                 list(reversed(added)) + ["虛構重複列"],
                 list(reversed(log_row("", "123456", "三紅", names))) + ["虛構無效列"]]
        merged = gc.merge_game_logs(main, extra)
        self.assertEqual((len(merged.games), merged.extra_added, merged.extra_duplicates), (3, 1, 2))
        self.assertEqual(merged.raw_rows, [LOG_HEADERS + ["來源註記"], main[1] + [""], main[2] + [""],
                                           added + ["虛構來源"]])
        def fields(g: gc.GameRow) -> dict:
            return {key: getattr(g, key) for key in gc.GameRow.__slots__}
        self.assertEqual([fields(g) for g in gc.parse_game_log(merged.raw_rows)], [fields(g) for g in merged.games])

    def test_export_is_atomic_private_and_logs_only_row_count(self) -> None:
        merged = gc.merge_game_logs([LOG_HEADERS, log_row("T1", "123456", "三紅", ["Tovo Wren"] + [""] * 9)], None)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "raw.json"
            path.write_text("{}", encoding="utf-8")
            path.chmod(0o644)
            out = io.StringIO()
            with redirect_stdout(out):
                gc.export_raw_sheets(merged, path)
            self.assertEqual(out.getvalue(), "牌譜暫存匯出：1 列\n")
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
            before = path.read_bytes()
            with mock.patch.object(gc.os, "replace", side_effect=OSError("虛構敏感路徑")):
                with self.assertRaises(gc.FatalError) as error:
                    gc.export_raw_sheets(merged, path)
            self.assertNotIn("虛構敏感路徑", str(error.exception))
            self.assertEqual(path.read_bytes(), before)
            self.assertEqual(list(Path(tmp).iterdir()), [path])

    def test_other_git_worktrees_and_symlinks_are_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            repo = root / "repo"
            repo.mkdir()
            (repo / ".git").write_text("gitdir: /fictional/path", encoding="utf-8")
            link = root / "link"
            link.symlink_to(repo, target_is_directory=True)
            for target in (repo / "raw.json", link / "raw.json"):
                with self.assertRaises(gc.FatalError):
                    gc.raw_sheets_export_path(target, root / "analysis.json", False)


# ---------------------------------------------------------------------------
# Game-level dataset (games_cache.json; 複合篩選, Edward 2026-10-14)
# ---------------------------------------------------------------------------

DATASET_HEADERS = LOG_HEADERS + ["場次", "note"]
# Free text that must never reach games_cache.json (invented: the note's 測試員丁 is nobody).
SECRET_NOTE = "[3-2]9家改為測試員丁代打。"
SECRET_TEXT = "1237 +4 -5 說他是紅的\nooo\n2>8 x 機密宣告\n2468 機密提案\noxo"
SECRET_TITLE = "秘密貼文標題"


def dataset_row(gid: str, config: str, outcome: str, names: list[str], date: str = "", slot: str = "", note: str = "",
                **cells: str) -> list[str]:
    """A 牌譜 row with the 場次 and note columns; `cells` overrides any column (e.g. 首湖="7o>1")."""
    row = log_row(gid, config, outcome, names, date=date, category=cells.pop("分類", "線瓦"),
                  text=cells.pop("文字記錄", DEFAULT_TEXT), kill=cells.pop("刺殺", ""))
    row += [slot, note]
    for column, value in cells.items():
        row[DATASET_HEADERS.index(column)] = value
    return row


def dataset_log() -> list[list[str]]:
    """leaderboard_log() (boards, timelines, undated games) with 場次 / note, plus odd cells the dataset must
    carry without changing any number: a stray character in 1-1, 局勢, 第一局 and 第一局成功失敗, a lake
    cell like 7o>1, a 分類 and a 結果 outside the lists, a two-character 刺殺, a full-width captain."""
    rows = [DATASET_HEADERS] + [row + [str(i % 7 + 1), ("S2", "古亭", "", "我旁觀")[i % 4]]
                                for i, row in enumerate(leaderboard_log()[1:])]
    rows += [
        dataset_row("X1", "123456", "三藍活", SEAT_NAMES, date="2026/07/26", slot="3", note=SECRET_NOTE,
                    **{"1-1": "1 5", "局勢": "", "第一局": "紅 ", "第一局成功失敗": "oox ", "首湖": "7o>1",
                       "分類": "比賽", "刺殺": "10", "文字記錄": "３457\nooo\n" + SECRET_TEXT}),
        dataset_row("X2", "654321", "平手", SEAT_NAMES, date="2026/07/27", note="測試員丁線瓦"),
        dataset_row("X3", "135790", "三紅", SEAT_NAMES, date="2026/07/27", note="Discopia星球[1-2]梅林踩拇指"),
    ]
    return rows


def run_like_games(log: list[list[str]], as_of: dt.date = TEST_AS_OF, extra: list[list[str]] | None = None) -> list:
    """與 run 相同：合併牌譜、檢查日期、合併名字並固定排序日期。"""
    games, _ = gc.drop_dates_after(gc.merge_game_logs(log, extra).games, as_of)
    games, _ = gc.canonicalize_player_names(games)
    return gc.assign_timeline_dates(games)


def dataset_and_cache(games: list, as_of: dt.date = TEST_AS_OF) -> tuple[dict, dict]:
    dataset = gc.encode_games_dataset(games)
    cache, _ = gc.assemble_cache(
        gc.build_cache(games, as_of, games_key=dataset["key"]), None,
        strength_builder=lambda players: {"perPlayer": {}}, placeholder_builders={}, games=games, as_of=as_of,
    )
    return dataset, json.loads(json.dumps(cache, ensure_ascii=False))


class NoteTagTest(unittest.TestCase):
    def test_whitelist_only(self) -> None:
        cases = {
            "S2": ("season:S2",), " 古亭週五 ": ("venue:古亭",), "九號": ("venue:九號",), "９號": ("venue:九號",),
            "台中家": ("venue:台中家",), "我旁觀": ("flag:spectated",), "旁觀": ("flag:spectated",),
            "不是我打的": ("flag:notRecorderGame",), "覆盤局": ("flag:review",), "爛局": ("flag:badGame",),
            "[2025/8/14 update]湖女": ("flag:lakeCorrected",),
            "Discopia星球[1-4]梅林踩拇指[2025/8/14 update]湖女": ("venue:Discopia星球", "flag:lakeCorrected", "flag:incident"),
            "[1-1]派西踩拇指": ("flag:incident",), SECRET_NOTE: ("flag:substitution", "flag:incident"),
            "測試員丁": (), "測試員丁線瓦": (), "古亭XYZ": (), "6家在1-5表壞": (), "S4": (), "": (), None: (),
        }
        for raw, tags in cases.items():
            with self.subTest(raw=raw):
                self.assertEqual(gc.parse_note_tags(raw), tags)
        self.assertEqual(len(gc.NOTE_TAG_VOCAB), len(set(gc.NOTE_TAG_VOCAB)))
        self.assertTrue(all(t.startswith(("season:", "venue:", "flag:")) for t in gc.NOTE_TAG_VOCAB))

    def test_slot(self) -> None:
        for raw, slot in {"3": 3, " 12 ": 12, "１２": 12, "": 0, None: 0, "3a": 0, "-1": 0}.items():
            self.assertEqual(gc.parse_slot(raw), slot)


class GamesDatasetTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.games = run_like_games(dataset_log())
        cls.dataset, cls.cache = dataset_and_cache(cls.games)
        cls.text = gc.dump_games_dataset(cls.dataset)

    def test_shape(self) -> None:
        ds = self.dataset
        self.assertEqual(list(ds), ["format", "version", "key", "cacheSchemaVersion", "config", "constants", "counts",
                                    "vocab", "players", "aliases", "fields", "games", "ruledOut", "asRecorded"])
        self.assertEqual((ds["ruledOut"], ds["asRecorded"]), ([], []))
        self.assertEqual((ds["format"], ds["version"], ds["cacheSchemaVersion"]), ("avalon-games", 3, 4))
        self.assertEqual(ds["counts"], {"games": 235, "fromSheet": 235, "fromDiscord": 0, "players": 21, "dated": 233, "undated": 2})
        self.assertEqual(ds["config"]["leaderboard"], gc.LEADERBOARD_CONFIG)
        self.assertEqual(ds["config"]["theoryWindows"], [100])
        self.assertEqual(ds["constants"]["roleDealTenths"]["忠臣"], 4)
        self.assertEqual(ds["players"][:3], ["甲", "乙", "丙"])
        self.assertEqual(ds["aliases"], {})
        self.assertEqual(self.cache["overview"]["gamesKey"], ds["key"])
        self.assertEqual(json.loads(self.text), ds)  # the file is the dataset
        # 每局一行，每日新增對局只需增加少量行數。
        self.assertEqual(sum(1 for line in self.text.splitlines() if line.startswith('    ["')), 235)

    def test_rows(self) -> None:
        ds = self.dataset
        fields = ds["fields"]
        rows = {r[0]: dict(zip(fields, r)) for r in ds["games"]}
        self.assertTrue(all(gid.startswith("H") and len(gid) == 11 for gid in rows))  # U0, Y0, S0...: hashed
        tiny = [LOG_HEADERS, log_row("1234", "123456", "三紅", SEAT_NAMES), log_row("1235", "123456", "三紅", SEAT_NAMES)]
        tiny[2][LOG_HEADERS.index("局勢")] = "紅藍?"  # not ^[紅藍]{1,5}$: "?" (a top-20 state then withholds, see below)
        small = gc.encode_games_dataset(gc.parse_game_log(tiny))
        self.assertEqual([r[0] for r in small["games"]], ["1234", "1235"])  # a plain 流水號 stays
        self.assertEqual(small["vocab"]["state"], ["藍紅藍", "?"])
        self.assertEqual([r[fields.index("state")] for r in small["games"]], [0, 1])
        x1 = next(dict(zip(fields, r)) for r in ds["games"] if r[fields.index("slot")] == 3 and r[fields.index("note")] == [
            gc.NOTE_TAG_VOCAB.index("flag:substitution"), gc.NOTE_TAG_VOCAB.index("flag:incident")])
        self.assertEqual(ds["vocab"]["category"][x1["cat"]], "其他")  # 比賽
        self.assertEqual(x1["kill"], "?")  # 10: not one seat character
        self.assertEqual(x1["firstTeam"], "1?5")
        self.assertEqual(x1["rounds"], "?RB--")
        self.assertEqual(x1["missions"], "oox?|oxo|ooo||")
        self.assertEqual(x1["state"], -1)  # blank
        self.assertEqual(x1["lakes"], "?1----")
        self.assertEqual(x1["captains"], "?12")  # ３457 (full-width), 1237, 2468
        self.assertEqual(x1["claims"], "28x")
        x2 = next(dict(zip(fields, r)) for r in ds["games"] if ds["vocab"]["outcome"][r[fields.index("outcome")]] == "其他")
        self.assertEqual(x2["note"], [])
        three_red_kills = [r[fields.index("kill")] for r in ds["games"] if r[fields.index("outcome")] == 0]
        self.assertEqual(set(three_red_kills), {""})  # 刺殺 only travels with 三藍 games

    def test_round_trip_reproduces_every_section(self) -> None:
        self.assertEqual(gc.games_dataset_problems(self.dataset, self.cache, self.games, TEST_AS_OF), [])
        decoded = gc.decode_games_dataset(json.loads(self.text))
        rebuilt = gc.build_cache(decoded, TEST_AS_OF, games_key=self.dataset["key"])
        for key in gc.GAMES_DATASET_SECTIONS:
            self.assertEqual(gc._canonical({"v": rebuilt[key]}), gc._canonical({"v": self.cache[key]}), key)
        self.assertEqual([g.timeline_date for g in decoded], [g.timeline_date for g in self.games])
        self.assertEqual([g.captains for g in decoded][-3:], [("?", "1", "2"), ("1", "2"), ("1", "2")])

    def test_nothing_but_structured_fields(self) -> None:
        for secret in ("測試員丁", "代打", "機密", "說他", "踩拇指", "比賽", "平手", "1 5"):
            self.assertNotIn(secret, self.text)
        self.assertEqual(gc.games_dataset_privacy_problems(self.dataset), [])
        tampered = copy.deepcopy(self.dataset)
        tampered["games"][0][gc.GAMES_DATASET_FIELDS.index("missions")] = "ooo 機密|||| "
        tampered["vocab"]["state"][0] = "機密"
        tampered["key"] = gc.games_dataset_key(tampered)
        problems = gc.games_dataset_privacy_problems(tampered)
        self.assertEqual(problems, ["vocab.state", "games[].missions: 1 row(s)"])
        self.assertFalse(any("機密" in p for p in problems))
        tampered["key"] = "0" * 16
        self.assertIn("key does not match the content", gc.games_dataset_privacy_problems(tampered))

    def test_knight_names_match_the_ts_fixture(self) -> None:
        # 站長 2026-11-26：百科AI 改名 AI騎士_{風格}_{##}；同一份表也給 @avalon/shared knights.ts 測（KnightNames.test.ts）
        cases = json.loads(KNIGHT_NAME_CASES.read_text(encoding="utf-8"))["cases"]
        for c in cases:
            with self.subTest(name=c["name"]):
                self.assertEqual(gc.knight_display_name(c["name"]), c["display"])
                self.assertEqual(gc.knight_stats_name(c["name"]), c["stats"])
                self.assertEqual(gc.is_pedia_bot_name(c["name"]), c["bot"])

    def test_knight_aliases_join_old_and_new_bot_names(self) -> None:
        # 新舊名字在戰績上是同一位；檔案裡「百科AI_n → 百科AI」的寫法也接得上（不改存下來的紀錄）
        aliases = gc.parse_player_aliases(gc.with_knight_aliases({"aliases": {"百科AI_1": "百科AI", "虛構甲2": "虛構甲"}}))
        ident = aliases.identity_key
        self.assertEqual(ident("百科AI_1"), ident("AI騎士_百科_01"))
        self.assertEqual(ident("百科AI"), ident("AI騎士_百科_27"))
        self.assertEqual(ident("百科ＡＩ_99"), gc.player_name_key("AI騎士_百科"))
        self.assertEqual(aliases.official[gc.player_name_key("AI騎士_百科")], "AI騎士_百科")
        self.assertEqual(ident("虛構甲2"), gc.player_name_key("虛構甲"))
        self.assertEqual(ident("AI騎士_穩健_01"), gc.player_name_key("AI騎士_穩健_01"))
        self.assertTrue(gc.is_pedia_bot_name("AI騎士_百科_03"))
        # 檔案沒寫的編號也有程式裡的別名；真的 player_aliases.json 載入時也接得上
        self.assertEqual(gc.parse_player_aliases(gc.with_knight_aliases({"aliases": {}})).identity_key("百科AI_5"), gc.player_name_key("AI騎士_百科"))
        real = gc.load_player_aliases(show_names=False)
        self.assertEqual(real.identity_key("百科AI_81"), real.identity_key("AI騎士_百科_81"))
        # 檔案本身不改：格式錯的照樣報錯
        self.assertEqual(gc.with_knight_aliases({"aliases": 3}), {"aliases": 3})

    def test_bot_games_are_counted_separately(self) -> None:
        # Edward 2026-11-03「有百科AI的另外算」：分類「百科AI」，或座位有百科AI 暱稱的局（名字都是虛構的）
        self.assertTrue(all(gc.is_pedia_bot_name(n) for n in ("百科AI_3", "百科ai_0", "百科ＡＩ_1", " 百科機器人A", "AI騎士_百科_03", "ＡＩ騎士_穩健_01")))
        self.assertFalse(any(gc.is_pedia_bot_name(n) for n in ("阿瓦隆百科", "測試3", "", None)))
        bot_names = ["百科AI_1"] + SEAT_NAMES[1:9] + ["百科ＡＩ_2"]
        header = DATASET_HEADERS + ["discord_post_id"]
        extra = [header,
                 dataset_row("D900", "246802", "三藍死", bot_names, date="2026/07/28") + ["900"],
                 dataset_row("D901", "864201", "三紅", SEAT_NAMES, date="2026/07/29", **{"分類": gc.BOT_CATEGORY}) + ["901"]]
        merged = gc.merge_game_logs(dataset_log(), extra)
        self.assertEqual([(g.id, g.category) for g in merged.bot_games], [("D900", gc.BOT_CATEGORY), ("D901", gc.BOT_CATEGORY)])
        self.assertEqual((len(merged.games), len(merged.raw_rows)), (235, 236))  # 暫存匯出（機器人訓練）也沒有它們
        self.assertIn(f"2 of them with 百科AI, counted separately (category {gc.BOT_CATEGORY}", merged.summary())
        # run 的流程：人類局照舊，百科AI 局用人類局的寫法、別名併成「百科AI」，接在資料集最後
        aliases = gc.parse_player_aliases(gc.with_knight_aliases({"aliases": {"百科AI_1": "百科AI", "百科AI_2": "百科AI"}}))
        human, _ = gc.drop_dates_after(merged.games, TEST_AS_OF)
        human, names = gc.canonicalize_player_names(human, aliases)
        human = gc.assign_timeline_dates(human)
        bots = gc.canonicalize_bot_games(merged.bot_games, names, aliases)
        # AI騎士（站長 2026-11-26）：舊名字 百科AI_n 併成 AI騎士_百科（程式裡的別名表，檔案指向「百科AI」的也改指它）
        self.assertEqual((bots[0].seat_players["1"], bots[0].seat_players["0"], bots[0].seat_players["2"]), ("AI騎士_百科", "AI騎士_百科", "乙"))
        dataset = gc.encode_games_dataset(human, names.aliases, bots)
        _, cache = dataset_and_cache(human)
        cache["overview"]["gamesKey"] = dataset["key"]
        self.assertEqual(gc.games_dataset_problems(dataset, cache, human, TEST_AS_OF), [])
        # 分析快取 = 沒有百科AI 局時的快取（gamesKey 以外）
        for section in gc.GAMES_DATASET_SECTIONS:
            if section != "overview":
                self.assertEqual(cache[section], self.cache[section], section)
        self.assertNotIn("百科AI", json.dumps(cache, ensure_ascii=False))
        cat, lineup = gc.GAMES_DATASET_FIELDS.index("cat"), gc.GAMES_DATASET_FIELDS.index("lineup")
        rows = dataset["games"]
        self.assertEqual(len(rows), 237)
        self.assertEqual([r[cat] for r in rows[-2:]], [gc.DATASET_CATEGORIES.index(gc.BOT_CATEGORY)] * 2)
        self.assertEqual([r[lineup] for r in rows[-2:]], [[], []])  # 不評陣容強度
        self.assertEqual([r[lineup] for r in rows[:-2]], [r[lineup] for r in self.dataset["games"]])  # 人類局的 Elo 不受影響
        self.assertEqual(dataset["players"][:len(self.dataset["players"])], self.dataset["players"])
        self.assertEqual(dataset["players"][-1], "AI騎士_百科")
        self.assertEqual([g.category for g in gc.decode_games_dataset(dataset)[-2:]], [gc.BOT_CATEGORY] * 2)
        # 守門：百科AI 局必須在最後、不能有陣容強度
        moved = copy.deepcopy(dataset)
        moved["games"].insert(0, moved["games"].pop())
        moved["key"] = gc.games_dataset_key(moved)
        self.assertIn("百科AI games are not all after the other games", gc.games_dataset_problems(moved, cache, human, TEST_AS_OF))
        scored = copy.deepcopy(dataset)
        scored["games"][-1][lineup] = [12, 500, [50] * 10, 0, [10000] * 10]
        scored["key"] = gc.games_dataset_key(scored)
        self.assertIn("1 百科AI game(s) have a lineup", gc.games_dataset_problems(scored, cache, human, TEST_AS_OF))
        self.assertIn("百科AI 2", gc.games_dataset_summary(dataset, []))

    def test_discord_rows(self) -> None:
        header = DATASET_HEADERS + ["discord_post_id", "discord_title"]
        extra = [header, dataset_row("D123456789", "246802", "三藍死", SEAT_NAMES, date="2026/07/28")
                 + ["123456789", SECRET_TITLE]]
        games = run_like_games(dataset_log(), extra=extra)
        dataset, cache = dataset_and_cache(games)
        text = gc.dump_games_dataset(dataset)
        self.assertNotIn(SECRET_TITLE, text)
        self.assertNotIn("123456789", text)
        self.assertEqual((dataset["counts"]["fromSheet"], dataset["counts"]["fromDiscord"]), (235, 1))
        last = dataset["games"][-1]
        self.assertTrue(last[0].startswith("D") and len(last[0]) == 11)
        self.assertEqual(last[1], gc.GAME_SOURCE_DISCORD)
        self.assertEqual(gc.games_dataset_problems(dataset, cache, games, TEST_AS_OF), [])

    def test_key(self) -> None:
        again = gc.encode_games_dataset(run_like_games(dataset_log()))
        self.assertEqual(again, self.dataset)
        self.assertRegex(self.dataset["key"], r"^[0-9a-f]{16}$")
        log = dataset_log()
        log[5][DATASET_HEADERS.index("分類")] = "面瓦"  # only a 分類: no section changes, the key does
        other = gc.encode_games_dataset(run_like_games(log))
        self.assertNotEqual(other["key"], self.dataset["key"])

    def test_withheld_when_the_round_trip_differs(self) -> None:
        """A 配置 with a letter turns into "?", like a lake holder "7o": both now name the same seat."""
        log = dataset_log()
        log.append(dataset_row("X9", "12a456", "三紅", SEAT_NAMES, date="2026/07/28", **{"首湖": "7o>1"}))
        games = run_like_games(log)
        dataset, cache = dataset_and_cache(games)
        problems = gc.games_dataset_problems(dataset, cache, games, TEST_AS_OF)
        self.assertEqual(len(problems), 1, problems)
        self.assertIn("round trip differs at", problems[0])
        self.assertIn("lake.perLake[0]", problems[0])
        stale = copy.deepcopy(cache)
        stale["overview"]["gamesKey"] = "0" * 16
        self.assertIn("overview.gamesKey is not the dataset's key", gc.games_dataset_problems(self.dataset, stale, self.games, TEST_AS_OF))

    def test_refactor_changes_no_number(self) -> None:
        """captains / lake_claims are 文字記錄 parsed once; timeline_date is player_timelines' own rule."""
        raw = gc.merge_game_logs(dataset_log(), None).games
        for g in raw:
            self.assertEqual(g.captains, tuple(gc._parse_captain_per_mission(g.text_record)[:5]))
            self.assertEqual(g.lake_claims, tuple(gc.parse_lake_claims(g.text_record)[:3]))
        plain = gc.build_cache(raw, TEST_AS_OF)
        fixed = gc.build_cache(gc.assign_timeline_dates(raw), TEST_AS_OF)
        self.assertEqual(gc._canonical(plain), gc._canonical(fixed))
        if sys.version_info < (3, 12):  # 3.12 compensates; _sum_ltr is the 3.11 behaviour CI runs
            values = [0.1 * i for i in range(1, 30)]
            self.assertEqual(gc._sum_ltr(values), sum(values))

    def test_timeline_of_a_subset_keeps_each_game_in_place(self) -> None:
        """甲 plays A0 (dated 03-02), A1 (undated: sorts with A0), A2 (03-01). Without A0 the plain rule would
        move A1 to the top; with timeline_date from all the games it stays after A2."""
        rows = [LOG_HEADERS,
                log_row("A0", "123456", "三紅", SEAT_NAMES, date="2026/03/02"),
                log_row("A1", "213456", "三紅", SEAT_NAMES),
                log_row("A2", "231456", "三紅", SEAT_NAMES, date="2026/03/01")]
        games = gc.assign_timeline_dates(gc.parse_game_log(rows))
        subset = games[1:]
        self.assertEqual([s.role for s in gc.player_timelines(subset)["甲"]], ["莫德雷德", "莫甘娜"])
        plain = gc.parse_game_log(rows)[1:]
        self.assertEqual([s.role for s in gc.player_timelines(plain)["甲"]], ["莫甘娜", "莫德雷德"])


class SnapshotDatasetTest(unittest.TestCase):
    """固定 2,146 局牌譜快照：每個支援區塊皆可由資料集完全重現。"""

    def test_snapshot_round_trip(self) -> None:
        if not SNAPSHOT.exists():
            self.skipTest("sheets_cache.json not found")
        log = json.loads(SNAPSHOT.read_text(encoding="utf-8")).get("牌譜") or []
        as_of = dt.date(2026, 2, 28)
        games = run_like_games(log, as_of)
        if len(games) != 2146:
            self.skipTest("sheets_cache.json is not the 2146-game snapshot")
        dataset, cache = dataset_and_cache(games, as_of)
        self.assertEqual(gc.games_dataset_problems(dataset, cache, games, as_of), [])
        self.assertEqual((dataset["counts"]["players"], dataset["counts"]["dated"]), (171, 2083))
        cats = Counter(r[gc.GAMES_DATASET_FIELDS.index("cat")] for r in dataset["games"])
        self.assertEqual([cats[i] for i in range(5)], [1373, 627, 146, 0, 0])
        self.assertLess(len(gc.dump_games_dataset(dataset).encode("utf-8")), 2_000_000)


def ruled_record(outcome: str = "三藍死", kill: str = "6") -> dict:
    """配置 123456（1–4 號紅、6 號梅林）的一局：第 1 局紅，後面三局藍。"""
    def rnd(team: str, mission: str, *votes: str) -> dict:
        return {"proposals": [{"team": "789", "votes": []}, {"team": team, "votes": list(votes)}], "mission": mission}
    rounds = [rnd("157", "oox"), rnd("5678", "oooo", "8-", "12+"), rnd("5679", "oooo"), rnd("56780", "ooooo")]
    for r, size in zip(rounds, (3, 4, 4, 5)):
        r["proposals"][0]["team"] = "567890"[:size]
    return {"config": "123456", "rounds": rounds, "assassination": kill, "outcome": outcome,
            "lakes": [{"after": 2, "holder": "0", "target": "1", "claim": "x"}, {"after": 3, "holder": "1", "target": "7", "claim": ""}]}


class OwnerRulingTest(unittest.TestCase):
    """game_db_corrections.json：裁定不要記的局不算戰績，更正過的局照更正後的紀錄算；試算表與牌譜紀錄都不動。"""

    setUp = EndToEndTest.setUp
    tearDown = EndToEndTest.tearDown
    run_main = EndToEndTest.run_main

    def start(self) -> None:
        for i, row in enumerate(self.tabs["牌譜"][1:], 1):
            row[0] = str(i)
        self.assertEqual(self.run_main()[0], 0)

    def rule(self, **entries: object) -> None:
        gc.CORRECTIONS_PATH.parent.mkdir(parents=True, exist_ok=True)
        gc.CORRECTIONS_PATH.write_text(json.dumps({"corrections": entries}), encoding="utf-8")

    def read(self) -> tuple[dict, dict]:
        return (json.loads(self.out.read_text(encoding="utf-8")),
                json.loads(self.out.with_name(gc.GAMES_OUTPUT_NAME).read_text(encoding="utf-8")))

    def test_a_game_ruled_out_counts_nowhere_but_can_still_be_found(self) -> None:
        self.start()
        before, dataset = self.read()
        self.rule(S2={"exclude": ["OWNER_EXCLUDE"]})
        rc, log = self.run_main()
        self.assertEqual(rc, 0, log)  # 守門知道少的那一局是裁定拿掉的
        self.assertIn("1 局裁定不記錄", log)
        after, ruled = self.read()
        self.assertEqual((before["overview"]["totalGames"], after["overview"]["totalGames"]), (4, 3))
        self.assertEqual({p["totalGames"] for p in after["players"]["players"]}, {3.0})
        self.assertEqual([r[0] for r in ruled["games"]], ["1", "3", "4"])
        self.assertEqual([r[0] for r in ruled["ruledOut"]], ["2"])
        self.assertEqual(ruled["counts"]["games"], 3)
        self.assertEqual([r[0] for r in gc.dataset_rows(ruled)], ["1", "3", "4", "2"])
        self.assertEqual(gc.dataset_rows(ruled)[3][5:-1], dataset["games"][1][5:-1])  # 原紀錄一字不差

        self.rule()  # 收回裁定：算回來
        self.assertEqual(self.run_main()[0], 0)
        self.assertEqual(self.read()[0]["overview"], {**before["overview"], "gamesKey": self.read()[1]["key"]})

    def test_the_guard_allows_only_the_ruled_games(self) -> None:
        self.start()
        self.rule(S2={"exclude": ["OWNER_EXCLUDE"]})
        lost = self.tabs["牌譜"].pop()  # 同時真的少了一列：照樣擋下
        self.assertEqual(self.run_main()[0], gc.EXIT_DATA)
        self.tabs["牌譜"].append(lost)
        self.assertEqual(self.run_main()[0], 0)
        self.tabs["牌譜"].pop()  # 額度只有一次
        self.assertEqual(self.run_main()[0], gc.EXIT_DATA)

    def test_a_corrected_game_counts_with_its_corrected_record(self) -> None:
        self.start()
        before, dataset = self.read()
        self.assertEqual(before["overview"]["outcomeBreakdown"]["threeRed"], 1)
        self.rule(S1={"set": ruled_record()})
        rc, log = self.run_main()
        self.assertEqual(rc, 0, log)
        self.assertIn("1 局用更正後的紀錄（1 局的結果不同）", log)
        after, fixed = self.read()
        self.assertEqual(after["overview"]["totalGames"], 4)
        self.assertEqual(after["overview"]["outcomeBreakdown"]["threeRed"], 0)
        row = dict(zip(fixed["fields"], fixed["games"][0]))
        self.assertEqual((row["missions"], row["rounds"], row["kill"], row["lakes"], row["claims"], row["captains"]),
                         ("oox|oooo|oooo|ooooo|", "RBBB-", "6", "0117--", "01x17-", "1555"))
        self.assertEqual(row["votes"][3], [2, 2, "5678", "12567"])
        self.assertEqual(row["seats"], dataset["games"][0][dataset["fields"].index("seats")])  # 玩家照舊
        original = gc.dataset_rows(fixed)[0]  # 總庫看到的還是原紀錄（局勢字串表多了一種，索引會往後移）
        state = fixed["fields"].index("state")
        self.assertEqual(original[:state] + original[state + 1:-1],
                         dataset["games"][0][:state] + dataset["games"][0][state + 1:-1])
        self.assertEqual(fixed["vocab"]["state"][original[state]], dataset["vocab"]["state"][dataset["games"][0][state]])
        self.assertEqual(self.run_main()[0], 0)
        self.assertEqual(self.read(), (after, fixed))

    def test_only_the_kill_and_the_outcome(self) -> None:
        self.start()
        self.rule(S3={"set": {"assassination": "4", "outcome": "三藍活"}}, S4={"set": {"rounds": []}})
        rc, log = self.run_main()
        self.assertEqual(rc, 0, log)
        self.assertIn("1 局的更正不是整局，照原紀錄", log)
        dataset = self.read()[1]
        row = dict(zip(dataset["fields"], dataset["games"][2]))
        self.assertEqual((row["kill"], dataset["vocab"]["outcome"][row["outcome"]]), ("4", "三藍活"))

    def test_an_unreadable_file_stops_the_run(self) -> None:
        self.start()
        for text in ("{", "[]", '{"corrections": {"S1": []}}', '{"corrections": {"S1": {"set": {"names": []}}}}'):
            gc.CORRECTIONS_PATH.parent.mkdir(parents=True, exist_ok=True)
            gc.CORRECTIONS_PATH.write_text(text, encoding="utf-8")
            self.assertEqual(self.run_main()[0], gc.EXIT_CONFIG, text)

    def test_a_discord_import_row_is_found_by_its_post_id(self) -> None:
        post = "1234567890123456789"
        tabs = fake_tabs(1)["牌譜"]
        extra = [tabs[0], ["D" + post, *tabs[1][1:]]]
        merged = gc.merge_game_logs(tabs[:1], extra)
        result = gc.apply_owner_rulings(merged, gc.OwnerRulings(ruled_out=frozenset({post})))
        self.assertEqual((result.ruled_out, len(merged.games), len(merged.ruled_games)), (1, 0, 1))
        self.assertEqual(len(merged.raw_rows), 1)
        # 這一局後來也記進 牌譜：用貼文 id 下的裁定照樣有效；更正則只改被指名的來源
        both = gc.merge_game_logs(tabs, extra)
        self.assertEqual(gc.apply_owner_rulings(both, gc.OwnerRulings(ruled_out=frozenset({post}))).ruled_out, 1)
        both = gc.merge_game_logs(tabs, extra)
        self.assertEqual(gc.apply_owner_rulings(both, gc.OwnerRulings(records={post: ruled_record()})).corrected, 0)

    def test_a_record_gives_the_same_fields_as_the_sheet(self) -> None:
        # 快照內的每一局（之後新增的列可能還沒拉公式）：從紀錄推出來的欄位，跟試算表公式算好的那幾欄一樣（讀不懂的湖除外）。
        import records_merge as rm
        doc = json.loads(gc.GAMES_OUTPUT_PATH.read_text(encoding="utf-8"))
        checked = 0
        for row, g in zip(doc["games"], gc.decode_games_dataset(doc)):
            record, _ = rm.sheet_game(row, doc)
            if not (row[0].isdigit() and int(row[0]) <= 2146):
                continue
            if record is None or len(record["lakes"]) != sum(lake is not None for lake in (g.lake1, g.lake2, g.lake3)):
                continue
            fixed = gc.with_record(g, {f: record[f] for f in gc.RECORD_FIELDS})
            for name in ("r11_seats", "rounds", "game_state", "lake1", "lake2", "lake3", "kill", "outcome", "red_win", "blue_win"):
                self.assertEqual(getattr(fixed, name), getattr(g, name), f"row {row[0]} {name}")
            self.assertEqual(fixed.round_results, [cell.lower() for cell in g.round_results])
            checked += 1
        self.assertGreater(checked, 2000)

    def test_the_committed_rulings(self) -> None:
        with mock.patch.object(gc, "CORRECTIONS_PATH", Path(gc.__file__).with_name("game_db_corrections.json")):
            rulings = gc.load_owner_rulings()
        self.assertLessEqual({"S20", "S58", "S270", "S386", "S673", "S1357", "S2005"}, rulings.ruled_out)
        self.assertFalse(rulings.ruled_out & set(rulings.records))


class DatasetEndToEndTest(unittest.TestCase):
    """以虛構試算表驗證兩份快取一起更新，以及資料集停寫時的退回行為。"""

    setUp = EndToEndTest.setUp
    tearDown = EndToEndTest.tearDown
    run_main = EndToEndTest.run_main
    files = EndToEndTest.files

    def games_file(self) -> Path:
        return self.out.with_name(gc.GAMES_OUTPUT_NAME)

    def test_written_together_and_bound_by_the_key(self) -> None:
        rc, log = self.run_main(summary=True)
        self.assertEqual(rc, 0, log)
        cache = json.loads(self.out.read_text(encoding="utf-8"))
        dataset = json.loads(self.games_file().read_text(encoding="utf-8"))
        self.assertEqual(cache["overview"]["gamesKey"], dataset["key"])
        self.assertEqual(len(dataset["games"]), cache["overview"]["totalGames"])
        self.assertIn("每局資料集：4 局、3 位", self.summary.read_text(encoding="utf-8"))
        self.assertIn("round-trip 通過", self.summary.read_text(encoding="utf-8"))
        first = (self.out.read_bytes(), self.games_file().read_bytes())

        rc, _ = self.run_main(as_of=(AS_OF + dt.timedelta(days=1)).isoformat())  # only the day: neither
        self.assertEqual(rc, 0)
        self.assertEqual((self.out.read_bytes(), self.games_file().read_bytes()), first)

        self.tabs["牌譜"][2][LOG_HEADERS.index("分類")] = "面瓦"  # no section changes, the dataset does
        rc, log = self.run_main()
        self.assertEqual(rc, 0, log)
        cache2 = json.loads(self.out.read_text(encoding="utf-8"))
        dataset2 = json.loads(self.games_file().read_text(encoding="utf-8"))
        self.assertNotEqual(dataset2["key"], dataset["key"])
        self.assertEqual(cache2["overview"]["gamesKey"], dataset2["key"])  # both rewritten
        self.assertEqual({k: v for k, v in cache2["overview"].items() if k != "gamesKey"},
                         {k: v for k, v in cache["overview"].items() if k != "gamesKey"})

        self.games_file().unlink()  # a missing dataset is written again even if the cache would not change
        rc, _ = self.run_main()
        self.assertEqual(rc, 0)
        self.assertEqual(json.loads(self.games_file().read_text(encoding="utf-8")), dataset2)

    def test_withheld_dataset_keeps_the_cache_going(self) -> None:
        self.assertEqual(self.run_main()[0], 0)
        old_dataset = self.games_file().read_bytes()
        row = self.tabs["牌譜"][1]
        row[LOG_HEADERS.index("配置")] = "12a456"  # round trip differs (see GamesDatasetTest)
        row[LOG_HEADERS.index("首湖")] = "7o>1"
        self.tabs["牌譜"].append(log_row("T9", "123456", "三紅", E2E_PLAYERS + [""] * 7))
        github_output = Path(self.tmp.name) / "github_output"
        env = {"GITHUB_ACTIONS": "true", "GITHUB_OUTPUT": str(github_output)}
        with mock.patch.dict(os.environ, env):
            rc, log = self.run_main(summary=True)
        self.assertEqual(rc, 0, log)
        cache = json.loads(self.out.read_text(encoding="utf-8"))
        self.assertEqual(cache["overview"]["totalGames"], 5)  # the cache moved on
        self.assertEqual(self.games_file().read_bytes(), old_dataset)  # the dataset did not
        self.assertNotEqual(cache["overview"]["gamesKey"], json.loads(old_dataset)["key"])  # -> filters off
        self.assertIn("games_dataset=withheld", github_output.read_text(encoding="utf-8"))
        self.assertIn("::error title=Games dataset withheld::", log)
        self.assertIn("暫停寫入", self.summary.read_text(encoding="utf-8"))
        for name in E2E_PLAYERS:  # public log: counts and paths only
            self.assertNotIn(name, log + self.summary.read_text(encoding="utf-8"))
        self.assertEqual(self.files(), ["analysis_cache.json", "games_cache.json", "github_output"])

        row[LOG_HEADERS.index("配置")] = "123456"  # fixed in the Sheet: both written again
        with mock.patch.dict(os.environ, env):
            rc, log = self.run_main()
        self.assertEqual(rc, 0, log)
        self.assertIn("games_dataset=ok", github_output.read_text(encoding="utf-8"))
        dataset = json.loads(self.games_file().read_text(encoding="utf-8"))
        self.assertEqual(json.loads(self.out.read_text(encoding="utf-8"))["overview"]["gamesKey"], dataset["key"])

    def test_compare_writes_neither(self) -> None:
        self.assertEqual(self.run_main()[0], 0)
        before = (self.out.read_bytes(), self.games_file().read_bytes())
        self.tabs["牌譜"].append(log_row("T9", "123456", "三紅", E2E_PLAYERS + [""] * 7))
        rc, log = self.run_main("--compare", summary=True)
        self.assertEqual(rc, 0, log)
        self.assertEqual((self.out.read_bytes(), self.games_file().read_bytes()), before)
        self.assertIn("每局資料集：5 局", self.summary.read_text(encoding="utf-8"))
        self.assertIn("nor games_cache.json", log)

    def test_games_output_flag(self) -> None:
        other = Path(self.tmp.name) / "sub"
        other.mkdir()
        rc, log = self.run_main("--games-output", str(other / "g.json"))
        self.assertEqual(rc, 0, log)
        self.assertTrue((other / "g.json").exists())
        self.assertFalse(self.games_file().exists())


class CachePairCliTest(unittest.TestCase):
    """Run the workflow's actual Python entry point with an offline Google client."""

    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.analysis = self.root / "analysis_cache.json"
        self.games = self.root / "games_cache.json"
        self.github_output = self.root / "github_output"
        self.sheet = self.root / "sheet.json"
        self.tabs = fake_tabs()
        # Only stub Google's auth and Sheet client. The CLI, parsers, guards, and disk writes are real.
        (self.root / "sitecustomize.py").write_text(
            '''import json
import os
import sys
from pathlib import Path
from types import SimpleNamespace

class WorksheetNotFound(Exception):
    pass

def worksheet(name):
    tabs = json.loads(Path(os.environ["AVALON_TEST_SHEET"]).read_text(encoding="utf-8"))
    if name not in tabs:
        raise WorksheetNotFound(name)
    return SimpleNamespace(get_all_values=lambda: tabs[name])

sys.modules["gspread"] = SimpleNamespace(
    exceptions=SimpleNamespace(WorksheetNotFound=WorksheetNotFound),
    authorize=lambda _: SimpleNamespace(open_by_key=lambda _: SimpleNamespace(worksheet=worksheet)),
)
sys.modules["google.oauth2.service_account"] = SimpleNamespace(
    Credentials=SimpleNamespace(from_service_account_info=lambda *args, **kwargs: object()),
)
''',
            encoding="utf-8",
        )

    def run_cli(self, *args: str, output: Path | None = None, as_of: dt.date = AS_OF
                ) -> tuple[subprocess.CompletedProcess[str], dict[str, str]]:
        self.sheet.write_text(json.dumps(self.tabs, ensure_ascii=False), encoding="utf-8")
        self.github_output.write_text("", encoding="utf-8")  # GitHub gives each step its own file.
        env = {k: v for k, v in os.environ.items() if k not in CI_ENV}
        env.update({"PYTHONPATH": str(self.root), "PYTHONUTF8": "1", "PYTHONDONTWRITEBYTECODE": "1",
                    "AVALON_TEST_SHEET": str(self.sheet), "GITHUB_ACTIONS": "true",
                    "GITHUB_OUTPUT": str(self.github_output), gc.ENV_CREDENTIALS_JSON: json.dumps(FAKE_KEY),
                    gc.ENV_AS_OF: as_of.isoformat()})
        result = subprocess.run(
            [sys.executable, gc.__file__, "--output", str(output or self.analysis),
             "--games-output", str(self.games), *args],
            env=env, capture_output=True, text=True, encoding="utf-8", timeout=30, check=False,
        )
        receipt = dict(line.split("=", 1) for line in self.github_output.read_text(encoding="utf-8").splitlines())
        return result, receipt

    def assert_cli(self, expected_rc: int, expected_receipt: dict[str, str], candidate_allowed: bool,
                   *args: str, output: Path | None = None, as_of: dt.date = AS_OF) -> None:
        result, receipt = self.run_cli(*args, output=output, as_of=as_of)
        self.assertEqual(result.returncode, expected_rc, result.stdout + result.stderr)
        self.assertEqual(receipt, expected_receipt)
        # Future caller's first gate; matching batch keys and TS parity are still separate checks.
        self.assertEqual(result.returncode == 0 and receipt.get("cache_pair") == "written", candidate_allowed)
        self.assertNotIn("SECRET-MARKER", result.stdout + result.stderr)

    def test_written_and_unchanged_pair(self) -> None:
        self.assert_cli(0, {"games_dataset": "ok", "cache_pair": "written"}, True)
        old = (self.analysis.read_bytes(), self.games.read_bytes())
        self.assertEqual(json.loads(old[0])["overview"]["gamesKey"], json.loads(old[1])["key"])

        self.assert_cli(0, {"games_dataset": "ok", "cache_pair": "unchanged"}, False,
                        as_of=AS_OF + dt.timedelta(days=1))
        self.assertEqual((self.analysis.read_bytes(), self.games.read_bytes()), old)

        self.tabs = fake_tabs(5)
        self.assert_cli(0, {"games_dataset": "ok", "cache_pair": "written"}, True)
        analysis = json.loads(self.analysis.read_bytes())
        games = json.loads(self.games.read_bytes())
        self.assertEqual((analysis["overview"]["totalGames"], len(games["games"])), (5, 5))
        self.assertEqual(analysis["overview"]["gamesKey"], games["key"])
        self.assertNotEqual(games["key"], json.loads(old[1])["key"])

    def test_withheld_pair_and_withheld_noop(self) -> None:
        self.assert_cli(0, {"games_dataset": "ok", "cache_pair": "written"}, True)
        old_games = self.games.read_bytes()
        self.tabs = fake_tabs(5)
        row = self.tabs["牌譜"][1]
        row[LOG_HEADERS.index("配置")] = "12a456"
        row[LOG_HEADERS.index("首湖")] = "7o>1"
        withheld = {"games_dataset": "withheld", "cache_pair": "withheld"}
        self.assert_cli(0, withheld, False)
        self.assertEqual(self.games.read_bytes(), old_games)
        analysis = self.analysis.read_bytes()
        self.assertEqual(json.loads(analysis)["overview"]["totalGames"], 5)
        self.assertNotEqual(json.loads(analysis)["overview"]["gamesKey"], json.loads(old_games)["key"])

        self.assert_cli(0, withheld, False, as_of=AS_OF + dt.timedelta(days=1))
        self.assertEqual((self.analysis.read_bytes(), self.games.read_bytes()), (analysis, old_games))

    def test_compare_and_guard_failure_do_not_attest(self) -> None:
        self.assert_cli(0, {"games_dataset": "ok", "cache_pair": "written"}, True)
        before = (self.analysis.read_bytes(), self.games.read_bytes())
        self.tabs = fake_tabs(5)
        self.assert_cli(0, {"cache_pair": "dry_run"}, False, "--compare")
        self.assertEqual((self.analysis.read_bytes(), self.games.read_bytes()), before)

        self.tabs = fake_tabs(3)
        self.assert_cli(gc.EXIT_DATA, {}, False)
        self.assertEqual((self.analysis.read_bytes(), self.games.read_bytes()), before)

    def test_analysis_write_failure_after_games_write_emits_no_pair_receipt(self) -> None:
        self.assert_cli(0, {"games_dataset": "ok", "cache_pair": "written"}, True)
        old_analysis, old_games = self.analysis.read_bytes(), self.games.read_bytes()
        self.tabs = fake_tabs(5)
        missing_parent = self.root / "missing" / "analysis_cache.json"
        self.assert_cli(1, {"games_dataset": "ok"}, False, output=missing_parent)
        self.assertFalse(missing_parent.exists())
        self.assertEqual(self.analysis.read_bytes(), old_analysis)
        games = json.loads(self.games.read_bytes())
        self.assertEqual(len(games["games"]), 5)  # first write really happened before the filesystem error
        self.assertNotEqual(games["key"], json.loads(old_games)["key"])

    def test_same_path_cannot_attest_to_two_files(self) -> None:
        self.assert_cli(gc.EXIT_CONFIG, {}, False, output=self.games)
        self.assertFalse(self.games.exists())


class RawSheetsExportTest(unittest.TestCase):
    def test_raw_rows_follow_merge_decisions_and_align_headers(self) -> None:
        names = ["Tovo Wren"] + [""] * 9
        main = [LOG_HEADERS, log_row("T1", "123456", "三紅", names, text="123\nxxx")]
        # 本表既有的重複列仍保留；只沿用跨來源與匯入表內的既有去重規則。
        main.append(main[1][:])
        header = list(reversed(LOG_HEADERS)) + ["來源註記"]
        added = log_row("T2", "987654", "三藍活", names, text="456\nooo")
        extra = [header,
                 list(reversed(log_row("D1", "123456", "三紅", names, text="123\nxxx"))) + ["虛構重複列"],
                 list(reversed(added)) + ["虛構來源"],
                 list(reversed(added)) + ["虛構重複列"],
                 list(reversed(log_row("", "123456", "三紅", names))) + ["虛構無效列"]]
        merged = gc.merge_game_logs(main, extra)
        self.assertEqual((len(merged.games), merged.extra_added, merged.extra_duplicates), (3, 1, 2))
        self.assertEqual(merged.raw_rows, [LOG_HEADERS + ["來源註記"], main[1] + [""], main[2] + [""],
                                           added + ["虛構來源"]])
        def fields(g: gc.GameRow) -> dict:
            return {key: getattr(g, key) for key in gc.GameRow.__slots__ if key != "source"}
        self.assertEqual([fields(g) for g in gc.parse_game_log(merged.raw_rows)], [fields(g) for g in merged.games])

    def test_export_is_atomic_private_and_logs_only_row_count(self) -> None:
        merged = gc.merge_game_logs([LOG_HEADERS, log_row("T1", "123456", "三紅", ["Tovo Wren"] + [""] * 9)], None)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "raw.json"
            path.write_text("{}", encoding="utf-8")
            path.chmod(0o644)
            out = io.StringIO()
            with redirect_stdout(out):
                gc.export_raw_sheets(merged, path)
            self.assertEqual(out.getvalue(), "牌譜暫存匯出：1 列\n")
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
            before = path.read_bytes()
            with mock.patch.object(gc.os, "replace", side_effect=OSError("虛構敏感路徑")):
                with self.assertRaises(gc.FatalError) as error:
                    gc.export_raw_sheets(merged, path)
            self.assertNotIn("虛構敏感路徑", str(error.exception))
            self.assertEqual(path.read_bytes(), before)
            self.assertEqual(list(Path(tmp).iterdir()), [path])

    def test_other_git_worktrees_and_symlinks_are_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            repo = root / "repo"
            repo.mkdir()
            (repo / ".git").write_text("gitdir: /fictional/path", encoding="utf-8")
            link = root / "link"
            link.symlink_to(repo, target_is_directory=True)
            for target in (repo / "raw.json", link / "raw.json"):
                with self.assertRaises(gc.FatalError):
                    gc.raw_sheets_export_path(target, root / "analysis.json", False)


class OverallTheoryTest(unittest.TestCase):
    """整體理論 = Σ P(role) × P(seat) × final win % as that role in that seat (Edward 2026-10-28)."""

    def test_hand_example(self) -> None:
        population = {r: {str(i): 50.0 for i in range(1, 11)} for r in ROLE_ORDER}
        loyal = [gc.PlayerSeat("忠臣", "1", "三藍活", "2026-01-01")] * 5  # 5 wins: a full cell
        # 0.04 x 100 + 0.96 x 50 = 52.0; 69 of 70 cells topped up, 96 % of the weight.
        self.assertEqual(gc.overall_theory(loyal, population, 5),
                         {"overallTheory": 52.0, "sparseCells": 69, "populationShare": 96.0})
        # + one lost game as 刺客 in seat 2: (0 + 4 x 50) / 5 = 40 at 0.01 -> 4 + 0.4 + 0.95 x 50 = 51.9;
        # the population's share: 95 + 0.01 x 4/5 x 100 = 95.8.
        mixed = loyal + [gc.PlayerSeat("刺客", "2", "三藍活", "2026-01-02")]
        self.assertEqual(gc.overall_theory(mixed, population, 5),
                         {"overallTheory": 51.9, "sparseCells": 69, "populationShare": 95.8})
        # Seat "0" is seat 10 (its population rate is unused once the cell is full); theory_window adds
        # the three keys only with the population table.
        ten = [gc.PlayerSeat("梅林", "0", "三藍活", "")] * 5
        odd = {**population, "梅林": {**population["梅林"], "10": 0.0}}
        self.assertEqual(gc.overall_theory(ten, odd, 5)["overallTheory"], 50.5)  # 0.01 x 100 + 0.99 x 50
        self.assertNotIn("overallTheory", gc.theory_window(ten, {}, {}, 5))
        self.assertEqual(gc.theory_window(ten, {}, {}, 5, role_seat_rates=population)["overallTheory"], 50.5)

    def test_mission_assassination(self) -> None:
        seats = [gc.PlayerSeat("刺客", "1", "三紅", ""), gc.PlayerSeat("刺客", "1", "三藍死", ""),
                 gc.PlayerSeat("梅林", "2", "三藍活", ""), gc.PlayerSeat("忠臣", "3", "三藍死", ""),
                 gc.PlayerSeat("忠臣", "3", "三紅", "")]
        # 任務: red 1 of 2 (三紅), blue 2 of 3 (三藍) -> 3/5; 刺殺: three 三藍 games -- 刺客 hit, 梅林
        # survived, 忠臣 with Merlin killed -> 2/3.
        self.assertEqual(gc.mission_assassination(seats), {
            "missionWinRate": 60.0, "missionRedWinRate": 50.0, "missionBlueWinRate": 66.7,
            "assassinWinRate": 66.7, "threeBlueGames": 3})
        self.assertEqual(gc.mission_assassination(seats[:1]), {
            "missionWinRate": 100.0, "missionRedWinRate": 100.0, "missionBlueWinRate": None,
            "assassinWinRate": None, "threeBlueGames": 0})


class RoleTitleWindowTest(unittest.TestCase):
    """角色王 (Edward 2026-10-28): the full window when at least half of the listed active players with a
    game in the role have it, else the fallback; qualifying = a full window."""

    @staticmethod
    def seats(**counts: int) -> list:
        return [gc.PlayerSeat(role, "1", "三紅", "2026-10-01") for role, n in counts.items() for _ in range(n)]

    def test_majority_rule(self) -> None:
        cfg = {"roleTitleGames": 3, "roleTitleFallbackGames": 2, "loyalTitleGames": 4, "loyalTitleFallbackGames": 1}
        active = {"A": self.seats(刺客=3, 忠臣=4), "B": self.seats(刺客=1, 忠臣=1), "C": self.seats(梅林=9),
                  "D": self.seats(刺客=5)}
        w = gc.role_title_windows(active, cfg)
        self.assertEqual(w["刺客"], 3)  # A and D of A, B, D have 3 (C never played it)
        self.assertEqual(w["忠臣"], 4)  # A of A, B: exactly half is enough
        self.assertEqual(w["梅林"], 3)  # C alone
        self.assertEqual(w["莫甘娜"], 3)  # nobody played it (the role has no title anyway)
        self.assertEqual(gc.role_title_windows(active, {**cfg, "roleTitleGames": 4})["刺客"], 2)  # only D of three

    def test_rotation_fixture(self) -> None:
        """Everyone has 26 games per special role and 104 as 忠臣: 30 is nobody's -> 26; 100 is everyone's."""
        cfg = {**gc.LEADERBOARD_CONFIG, "roleTitleGames": 30, "roleTitleFallbackGames": 26,
               "loyalTitleGames": 100, "loyalTitleFallbackGames": 50}
        games = gc.parse_game_log(rotation_log())
        board = next(b for b in gc.compute_leaderboard(games, TEST_AS_OF, cfg=cfg)["boards"] if b["id"] == "roleTitles")
        self.assertEqual(board["roleWindowGames"], {r: 100 if r == "忠臣" else 26 for r in ROLE_ORDER})
        self.assertEqual((board["period"], board["minGames"]), ("忠臣近 100 場、其他角色近 26 場", 26))
        self.assertIn("有出賽過該角色的人不到一半打滿時改用忠臣 50 場、其他角色 26 場", board["note"])
        for r in board["rows"]:
            self.assertEqual((r["games"], r["qualified"]), (100 if r["role"] == "忠臣" else 26, 10))
        self.assertEqual(gc.LEADERBOARD_CONFIG["roleTitleGames"], 20)  # the cfg argument leaves the config alone


class TheoryBoardTest(unittest.TestCase):
    """theory: every theory rate of a player in one table (Edward 2026-10-28)."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.games = gc.parse_game_log(rotation_log())
        cls.boards = {b["id"]: b for b in gc.compute_leaderboard(cls.games, TEST_AS_OF)["boards"]}

    def theory(self, **over: int) -> dict | None:
        cfg = {**gc.LEADERBOARD_CONFIG, **over}
        return next((b for b in gc.compute_leaderboard(self.games, TEST_AS_OF, cfg=cfg)["boards"] if b["id"] == "theory"),
                    None)

    def test_defaults_list_the_main_board(self) -> None:
        board, main, overall = self.boards["theory"], self.boards["main"], self.boards["overall"]
        self.assertEqual((board["windowGames"], board["overallMinGames"], board["requireRoleWindows"]), (100, 250, True))
        self.assertEqual([(r["name"], r["roleTheory"], r["positionTheory"], r["finalWinRate"]) for r in board["rows"]],
                         [(r["name"], r["roleTheory"], r["positionTheory"], r["finalWinRate"]) for r in main["rows"]])
        by_name = {r["name"]: r for r in overall["rows"]}
        for r in board["rows"]:
            self.assertEqual(r["overallTheory"], by_name[r["name"]]["overallTheory"])
            self.assertEqual((r["games"], r["careerGames"], r["roleGames"], r["fullWindows"]), (100, 260, 100, True))
            self.assertEqual({k: r[k] for k in OUTCOME_FIELDS},
                             rot_expected_outcomes(ROT_NAMES.index(r["name"]), range(160, 260)))

    def test_conditions(self) -> None:
        # 整體理論 below overallMinGames career games: None (—), not a number on fewer games.
        self.assertTrue(all(r["overallTheory"] is None and r["populationShare"] is None
                            for r in self.theory(overallMinGames=261)["rows"]))
        self.assertEqual(len(self.theory(theoryMinGames=260)["rows"]), 10)
        self.assertIsNone(self.theory(theoryMinGames=261))  # an empty board is left out
        # Role windows of 30 / 120: nobody's are full; with the rule off everyone is listed, flagged.
        self.assertIsNone(self.theory(roleWindowGames=30, loyalWindowGames=120))
        off = self.theory(roleWindowGames=30, loyalWindowGames=120, requireRoleWindows=0)
        self.assertEqual(len(off["rows"]), 10)
        self.assertTrue(all(r["fullWindows"] is False for r in off["rows"]))
        self.assertIn("沒打滿的變淡", off["note"])
        # mainGames 0 = the whole career for the last-N numbers.
        career = self.theory(mainGames=0)
        self.assertEqual({r["games"] for r in career["rows"]}, {260})
        self.assertEqual(career["period"], "角色理論：各角色近 10 場、忠臣近 40 場；其他：生涯全部場次")


# ---------------------------------------------------------------------------
# lineup: 陣容強度 (compute_lineups) and mistakes (detect_mistakes), Edward 2026-10-31. Invented names only.
# ---------------------------------------------------------------------------

# Small thresholds so a 36-game log has a pool: >= 5 games, played within 3 days (the window is off by default;
# on here so the tests cover it), pool >= 12, cap 30.
LINEUP_CFG = {**gc.RATING_CONFIG, "lineupMinGames": 5, "lineupActiveDays": 3, "lineupMinPool": 12,
              "lineupProvisionalCap": 30}


def hand_lineup(model: Any, day: str, names: list, cfg: dict) -> dict | None:
    """The rule written out again: mid-rank PR of each seat in the pool of the moment."""
    convert = model.snapshot()[0]
    window = cfg["lineupActiveDays"]
    pool = sorted(convert(p)[0] for p, n in model.games.items() if n >= cfg["lineupMinGames"] and (
        window is None or (dt.date.fromisoformat(day) - dt.date.fromisoformat(model.last_day[p])).days <= window))
    if len(pool) < cfg["lineupMinPool"]:
        return None
    prs, prov, elos = [], [], []
    for name in names:
        x = convert(name or "\0")[0]
        elos.append(x)
        pr = 100 * (sum(1 for e in pool if e < x) + 0.5 * sum(1 for e in pool if e == x)) / len(pool)
        p = not name or model.games[name] < cfg["lineupMinGames"]
        prs.append(int(math.floor((min(pr, cfg["lineupProvisionalCap"]) if p else pr) + 0.5)))
        prov.append(p)
    return {"pool": len(pool), "s": gc.rnd1(sum(prs) / 10), "prs": prs, "prov": prov, "elos": elos}


class LineupTest(unittest.TestCase):
    def test_config(self) -> None:
        cfg = gc.RATING_CONFIG
        self.assertEqual({k: cfg[k] for k in cfg if k.startswith("lineup")},
                         {"lineupMinGames": 30, "lineupActiveDays": None, "lineupMinPool": 20,
                          "lineupMinNamedSeats": 8, "lineupProvisionalCap": 50})

    def test_percentile_rank_is_mid_rank(self) -> None:
        pool = [1.0, 2.0, 2.0, 3.0]
        self.assertEqual([gc._percentile_rank(pool, x) for x in (0.5, 1.0, 2.0, 3.0, 4.0)], [0, 12.5, 50, 87.5, 100])

    def test_pre_game_replay(self) -> None:
        games = run_like_games(elo_log())
        lineups, _ = gc.compute_lineups(games, LINEUP_CFG)
        model = gc._RatingModel(LINEUP_CFG)
        scored = 0
        for g, lineup in zip(games, lineups):
            names = [g.seat_players.get(s) for s in gc.SEATS]
            self.assertEqual(lineup, hand_lineup(model, g.timeline_date, names, LINEUP_CFG), g.id)  # before the game
            scored += lineup is not None
            model.play(g, g.timeline_date)
        # Every player has 5 games after game 6 (10 of the 12 sit each game); from then on all 12 are in the pool.
        self.assertIsNone(lineups[0])
        self.assertEqual(scored, 29)
        last = lineups[-1]
        self.assertEqual(last["pool"], 12)
        self.assertEqual(last["s"], gc.rnd1(sum(last["prs"]) / 10))
        self.assertEqual(last["prov"], [False] * 10)
        # Two games on one day differ: the second one's ratings include the first.
        self.assertEqual(games[34].timeline_date, games[35].timeline_date)
        model = gc._RatingModel(LINEUP_CFG)
        for g in games[:35]:
            model.play(g, g.timeline_date)
        self.assertEqual(lineups[35], hand_lineup(model, games[35].timeline_date,
                                                  [games[35].seat_players[s] for s in gc.SEATS], LINEUP_CFG))
        # The default (no window) the same way.
        no_window = {**LINEUP_CFG, "lineupActiveDays": None}
        model = gc._RatingModel(no_window)
        for g, lineup in zip(games, gc.compute_lineups(games, no_window)[0]):
            self.assertEqual(lineup, hand_lineup(model, g.timeline_date, [g.seat_players.get(s) for s in gc.SEATS], no_window))
            model.play(g, g.timeline_date)

    def test_provisional_unnamed_inactive_and_not_scored(self) -> None:
        log = elo_log()
        late = (dt.date(2026, 3, 18)).isoformat()
        newcomer = [ELO_POOL[j] for j in range(9)] + ["新面孔"]
        log += [
            log_row("N1", "123456", "三紅", newcomer, date=late),                          # a first game: provisional
            log_row("N2", "123456", "三紅", ELO_POOL[:8] + ["", ""], date=late),           # 8 named: 2 unnamed seats
            log_row("N3", "123456", "三紅", ELO_POOL[:7] + ["", "", ""], date=late),       # 7 named: not scored
            log_row("N4", "123456", "三紅", ELO_POOL[:9] + [ELO_POOL[0]], date=late),      # one name twice
            log_row("N5", "123456", "三紅", ELO_POOL[:10]),                                # undated: takes N4's day
            log_row("N6", "123456", "三紅", ELO_POOL[:10], date="2026-03-30"),             # 12 days later
        ]
        games = run_like_games(log)
        lineups, _ = gc.compute_lineups(games, LINEUP_CFG)
        n1, n2, n3, n4, n5, n6 = lineups[36:]
        self.assertEqual(n1["prov"], [False] * 9 + [True])
        self.assertLessEqual(n1["prs"][9], 30)
        self.assertEqual(n2["prov"], [False] * 8 + [True, True])
        self.assertEqual(n2["prs"][8], n2["prs"][9])  # both seats are "a newcomer now"
        self.assertIsNone(n3)
        self.assertIsNone(n4)
        self.assertIsNotNone(n5)  # an undated game after a dated one uses that day
        # 12 days later nobody played within 3 days: the pool is empty.
        self.assertIsNone(n6)
        wide = {**LINEUP_CFG, "lineupActiveDays": 20, "lineupMinPool": 10}
        self.assertEqual(gc.compute_lineups(games, wide)[0][-1]["pool"], 12)
        # No window (the default, Edward 2026-10-31): everyone with enough games counts, however long ago they played.
        self.assertEqual(gc.compute_lineups(games, {**LINEUP_CFG, "lineupActiveDays": None})[0][-1]["pool"], 12)
        # Undated games at the very top are not scored (no day for the pool).
        top = run_like_games([LOG_HEADERS, log_row("U", "123456", "三紅", ELO_POOL[:10])] + elo_log()[1:])
        self.assertIsNone(gc.compute_lineups(top, LINEUP_CFG)[0][0])

    def test_queries_use_the_start_of_the_day(self) -> None:
        games = run_like_games(elo_log())
        names = [games[30].seat_players[s] for s in gc.SEATS]
        day = games[30].timeline_date
        lineups, answers = gc.compute_lineups(games, LINEUP_CFG, queries=[(day, names), ("2026-12-01", names),
                                                                          (day, names[:7] + [None] * 3)])
        self.assertEqual(answers[0], lineups[30])  # game 30 is the first of its day
        self.assertIsNone(answers[1])  # long after the last game: nobody is active
        self.assertIsNone(answers[2])

    def test_dataset_field(self) -> None:
        self.assertEqual(gc.encode_lineup(None), [])
        self.assertEqual(gc.encode_lineup({"pool": 21, "s": 55.5, "prs": [50] * 9 + [60], "prov": [True] + [False] * 8 + [True],
                                           "elos": [1500.04] * 9 + [1487.66]}),
                         [21, 555, [50] * 9 + [60], 1 | 1 << 9, [15000] * 9 + [14877]])
        games = run_like_games(elo_log())
        lineups, _ = gc.compute_lineups(games)  # real thresholds: 12 players never make a pool of 20
        self.assertEqual(lineups, [None] * 36)
        ds = gc.encode_games_dataset(games)
        at = gc.GAMES_DATASET_FIELDS.index("lineup")
        self.assertEqual({json.dumps(r[at]) for r in ds["games"]}, {"[]"})
        tampered = copy.deepcopy(ds)
        tampered["games"][0][at] = [21, 555, [50] * 9, 0, [15000] * 10]
        tampered["games"][1][at] = [21, 555, [101] * 10, 0, [15000] * 10]
        tampered["games"][2][at] = [21, 555, [50] * 10, 0]  # the version before the seats' Elo
        tampered["key"] = gc.games_dataset_key(tampered)
        self.assertEqual(gc.games_dataset_privacy_problems(tampered), ["games[].lineup: 3 row(s)"])

    def test_round_trip_checks_the_lineup(self) -> None:
        games = run_like_games(dataset_log())
        dataset, cache = dataset_and_cache(games)
        tampered = copy.deepcopy(dataset)
        tampered["games"][-1][gc.GAMES_DATASET_FIELDS.index("lineup")] = [25, 500, [50] * 10, 0, [15000] * 10]
        tampered["key"] = gc.games_dataset_key(tampered)
        cache = copy.deepcopy(cache)
        cache["overview"]["gamesKey"] = tampered["key"]
        problems = gc.games_dataset_problems(tampered, cache, games, TEST_AS_OF)
        self.assertEqual(len(problems), 1, problems)
        self.assertIn("games[].lineup", problems[0])

    def test_summary_has_counts_only(self) -> None:
        self.assertEqual(gc.lineup_summary([None, {"s": 70.0}, {"s": 40.0}]), "2 / 3 局有陣容強度；S ≥ 65 的 1 局")


# 配置 123456: 刺 1, 娜 2, 德 3, 奧 4, 派 5, 梅 6; 7, 8, 9, 0 忠臣. Reds = 1, 2, 3, 4.
MISTAKE_ROLES = gc.decode_config("123456")


class MistakeTest(unittest.TestCase):
    def detect(self, proposals, missions, lakes=()):
        return gc.detect_mistakes(MISTAKE_ROLES, proposals, missions, list(lakes))

    def test_proven_team_sent_and_approved(self) -> None:
        # R1 157 fails once (1 is red); R2 1570 holds all of 157: proven by the public record, and it goes.
        found = self.detect([(1, "157", "157890"), (2, "1570", "125670")], ["oox", "ooox"])
        self.assertEqual(found, [(gc.MISTAKE_SERIOUS, 0, ""), (gc.MISTAKE_BLUE_APPROVE, 2, "5670"),
                                 (gc.MISTAKE_PROVEN_SENT, 2, "1570")])

    def test_own_knowledge(self) -> None:
        # R1 256 fails once. For blue 5 (on that team) red is 2 or 6 -> 6 is Merlin, but 5 only knows "not me":
        # 2678 holds 2 and 6, the other two of the failed team: proven for 5, not for 6 or for the public.
        found = self.detect([(1, "256", "256789"), (2, "2678", "25678"), (2, "7890", "789012")], ["oox", "oooo"])
        self.assertEqual(found, [(gc.MISTAKE_BLUE_APPROVE, 2, "5")])

    def test_round_four_needs_two(self) -> None:
        one = self.detect([(1, "157", "157890"), (2, "5678", "567890"), (3, "5678", "567890"), (4, "15789", "157890")],
                          ["oox", "oooo", "oooo", "ooooo"])
        self.assertEqual(one, [])
        two = self.detect([(1, "567", "567890"), (2, "1256", "125678"), (3, "5789", "578906"),
                           (4, "12567", "125670")], ["ooo", "ooxx", "oooo", "ooxxo"])
        self.assertEqual(two, [(gc.MISTAKE_SERIOUS, 0, ""), (gc.MISTAKE_BLUE_APPROVE, 4, "5670"),
                               (gc.MISTAKE_PROVEN_SENT, 4, "12567")])

    def test_unreliable_votes_and_forced(self) -> None:
        # A rejected proposal with 6 approvals (anomalies missing) and the forced 5th (no vote) are not read.
        found = self.detect([(1, "157", "157890"), (2, "1570", "157089"), (2, "1578", None)], ["oox", ""])
        self.assertEqual(found, [])

    def test_leader(self) -> None:
        proposals = [(1, "136", "136"), (1, "246", "246"), (1, "348", "348"), (1, "456", "456"), (1, "125", None),
                     (2, "1256", "1256"), (2, "7890", "789012")]
        self.assertEqual(gc.derive_leaders([t for _, t, _ in proposals]), list("1234567"))
        found = self.detect(proposals, ["oox", "oooo"])
        self.assertEqual(found, [(gc.MISTAKE_SERIOUS, 0, ""), (gc.MISTAKE_BLUE_APPROVE, 2, "56"),
                                 (gc.MISTAKE_BLUE_LEADER, 2, "6")])
        self.assertIsNone(gc.derive_leaders(["123", "456", "789"]))  # too few to tell

    def test_lake(self) -> None:
        props = [(1, "567", "567890"), (2, "5678", "567890"), (3, "1789", "178906")]
        # 0 (忠臣) sees 1 red and says blue: 待查, not serious. Merlin (6) saying the opposite is a known play.
        found = self.detect(props, ["ooo", "oooo", "oooo"], [(2, "0", "1", "o"), (3, "1", "6", "x")])
        self.assertEqual(found, [(gc.MISTAKE_BLUE_APPROVE, 3, "0"), (gc.MISTAKE_LAKE_CLAIM, 2, "0")])
        merlin = self.detect(props[:2], ["ooo", "oooo"], [(2, "6", "1", "o")])
        self.assertEqual(merlin, [])

    def test_red_match_point(self) -> None:
        found = self.detect([(1, "157", "157890"), (2, "2567", "256789"), (3, "1789", "178906")],
                            ["oox", "ooox", "oooo"])
        self.assertEqual(found[-1], (gc.MISTAKE_RED_MATCH_POINT, 3, "1"))
        self.assertNotIn(gc.MISTAKE_RED_MATCH_POINT, gc.SERIOUS_MISTAKES)

    def test_game_row(self) -> None:
        text = "157 +8+9+0\noox\n1570 +2+6\nooox\n0>1 o\n3789\noooo"
        row = log_row("M1", "123456", "三紅", SEAT_NAMES, date="2026-05-01", text=text)
        for column, cell in (("第一局成功失敗", "oox"), ("第二局成功失敗", "ooox"), ("第三局成功失敗", "oooo"), ("首湖", "0>1")):
            row[LOG_HEADERS.index(column)] = cell
        g = run_like_games([LOG_HEADERS, row])[0]
        self.assertEqual(gc.game_row_mistakes(g)[:3], [(gc.MISTAKE_SERIOUS, 0, ""), (gc.MISTAKE_BLUE_APPROVE, 2, "5670"),
                                                       (gc.MISTAKE_PROVEN_SENT, 2, "1570")])



class TheoryBaselinesTest(unittest.TestCase):
    """rating.theoryBaselines (Edward 2026-11-10): 全體 and the three Elo-PR tiers, each pooled as one player."""

    FLAT_ROLE = {r: 50.0 for r in ROLE_ORDER}
    FLAT_SEAT = {str(i): 50.0 for i in range(1, 11)}
    FLAT_CELLS = {r: {str(i): 50.0 for i in range(1, 11)} for r in ROLE_ORDER}

    # Five pool players (>= 30 rated games): PR = 100 x (rank below + 0.5) / 5 -> 90, 70, 50, 30, 10.
    RATING = [
        {"name": "P1", "elo": 1600.0, "games": 40},  # PR 90 -> pr80plus
        {"name": "P2", "elo": 1550.0, "games": 40},  # PR 70 -> pr20to80
        {"name": "P3", "elo": 1500.0, "games": 40},  # PR 50 -> pr20to80
        {"name": "P4", "elo": 1450.0, "games": 40},  # PR 30 -> pr20to80
        {"name": "P5", "elo": 1400.0, "games": 40},  # PR 10 -> pr20minus
        {"name": "P6", "elo": 1700.0, "games": 5},   # provisional: no tier, outside the pool
    ]

    def baselines(self, timelines: dict) -> dict:
        # Top-up off (a cell with no game is the population rate, any game counts as is), flat 50% population.
        return gc.theory_baselines(timelines, self.RATING, self.FLAT_ROLE, self.FLAT_SEAT, self.FLAT_CELLS,
                                   min_cell=0, pool_min_games=30)

    def test_player_prs_follow_the_site_rule(self) -> None:
        self.assertEqual(gc.player_prs(self.RATING, 30), {"P1": 90, "P2": 70, "P3": 50, "P4": 30, "P5": 10})

    def test_hand_computed_tiers(self) -> None:
        timelines = {
            "P1": [seat("刺客", "1", "三紅")],                            # win
            "P2": [seat("忠臣", "2", "三紅")],                            # loss
            "P3": [seat("忠臣", "2", "三藍活")],                          # win
            "P4": [],
            "P5": [seat("梅林", "3", "三藍活"), seat("梅林", "3", "三藍活")],  # two wins
            "P6": [seat("莫甘娜", "4", "三藍活")],                        # loss
        }
        b = self.baselines(timelines)
        # pr80plus = P1 alone: 刺客 100, seat 1 100, cell (刺客, 1) 100, everything else 50:
        #   role 0.1 x 100 + 0.1 x 50 x 5 + 0.4 x 50 = 55; position 0.1 x 100 + 0.9 x 50 = 55; overall 0.01 x 100 + 0.99 x 50 = 50.5
        self.assertEqual(b["tiers"]["pr80plus"], {"role": 55.0, "position": 55.0, "overall": 50.5, "players": 1, "games": 1})
        # pr20to80 = P2 + P3 + P4 pooled: 忠臣 1 win in 2 games in seat 2 = 50 -> every cell 50.
        self.assertEqual(b["tiers"]["pr20to80"], {"role": 50.0, "position": 50.0, "overall": 50.0, "players": 3, "games": 2})
        # pr20minus = P5: 梅林 2/2 = 100 in seat 3 -> 55 / 55 / 50.5 like P1.
        self.assertEqual(b["tiers"]["pr20minus"], {"role": 55.0, "position": 55.0, "overall": 50.5, "players": 1, "games": 2})
        # all = every seat, P6 included: 刺客 100, 莫甘娜 0, 梅林 100, 忠臣 50, the rest 50:
        #   role 0.1 x (100 + 0 + 50 + 50 + 50 + 100) + 0.4 x 50 = 55
        #   position seats 1 100, 2 50, 3 100, 4 0, six more at 50 -> 550 / 10 = 55
        #   overall 50 + 0.01 x (100 - 50) + 0.01 x (100 - 50) + 0.01 x (0 - 50) = 50.5
        self.assertEqual(b["all"], {"role": 55.0, "position": 55.0, "overall": 50.5, "players": 5, "games": 6})
        self.assertEqual(b["rule"], {"poolMinGames": 30, "bounds": [20, 80]})

    def test_a_tier_without_games(self) -> None:
        b = self.baselines({"P1": [seat("刺客", "1", "三紅")]})
        self.assertEqual(b["tiers"]["pr20minus"], {"role": None, "position": None, "overall": None, "players": 1, "games": 0})

    def test_build_cache_puts_it_in_the_rating_section(self) -> None:
        games = gc.parse_game_log(rotation_log())
        overview = {"roleFinalWinRates": gc.compute_role_final_win_rates(games),
                    "seatFinalWinRates": gc.compute_seat_final_win_rates(games),
                    "roleSeatFinalWinRates": gc.compute_role_seat_final_win_rates(games)}
        rating = gc.with_theory_baselines(gc.compute_rating(games), games, overview)
        b = rating["theoryBaselines"]
        self.assertEqual(set(b), {"all", "tiers", "rule"})
        self.assertEqual(set(b["tiers"]), {"pr80plus", "pr20to80", "pr20minus"})
        self.assertEqual(b["all"]["games"], sum(len(v) for v in gc.player_timelines(games).values()))



# ---------------------------------------------------------------------------
# theoryTrend: 角色／位置／整體理論的走勢 (compute_theory_trend, Edward 2026-11-10). Invented names only.
# ---------------------------------------------------------------------------

def mixed_trend_log() -> list[list[str]]:
    """rotation_log (10 players, rotating roles, three games a day) with two undated games at the top, a 新人
    taking seat 10 in the last 12 games and one game without a result: windows fill at different times."""
    rows = rotation_log()
    rows[1:1] = [dated("U0", "", "三紅", ROT_NAMES), dated("U1", "", "三藍活", ROT_NAMES)]
    for row in rows[-12:]:
        row[LOG_HEADERS.index(gc.PLAYER_COLUMNS["0"])] = "新人"
    rows.insert(100, log_row("X0", rot_config(0), "平手", ROT_NAMES, date="2026-06-01"))
    return rows


class TheoryTrendTest(unittest.TestCase):
    def trend(self, log: list[list[str]]) -> tuple[list, dict]:
        games = run_like_games(log)
        return games, gc.compute_theory_trend(games)

    @staticmethod
    def days(trend: dict) -> dict[str, list]:
        """schemaVersion 1's per-day series, from the per-game points."""
        return {name: gc.theory_trend_days(entry) for name, entry in trend["players"].items()}

    @staticmethod
    def leaderboard_values(games: list, day: str) -> dict[str, list]:
        """The leaderboard pipeline (compute_player_stats → players[].theory) run on the games up to `day` only:
        name -> [career games, roleTheory, positionTheory, overallTheory, roleFull]."""
        prefix = [g for g in games if (g.timeline_date or "") <= day]
        key = gc.theory_key(gc.LEADERBOARD_CONFIG["mainGames"])
        return {
            r["name"]: [r["theory"]["career"]["games"], r["theory"]["roleWindows"]["roleTheory"],
                        r["theory"][key]["positionTheory"], r["theory"]["career"]["overallTheory"],
                        1 if r["theory"]["roleWindows"]["fullWindows"] else 0]
            for r in gc.compute_player_stats(prefix)
        }

    def test_sections_and_storage(self) -> None:
        self.assertIn("theoryTrend", gc.SHEET_SECTIONS)
        # Order-dependent like rating: never part of the filter engine's parity sections.
        self.assertNotIn("theoryTrend", gc.GAMES_DATASET_SECTIONS)
        log = mixed_trend_log()
        a = build_fresh(log, dt.date(2026, 10, 12))["theoryTrend"]
        b = build_fresh(log, dt.date(2026, 12, 31))["theoryTrend"]
        self.assertEqual(a, b)  # the as-of day does not matter
        self.assertEqual(json.loads(json.dumps(a)), a)
        self.assertEqual(a["schemaVersion"], 2)
        self.assertEqual(a["dayFields"], ["date", "games", "roleTheory", "positionTheory", "overallTheory", "roleFull"])
        self.assertEqual(a["config"], {"theoryMinCellGames": 5, "roleWindowGames": gc.role_window_games(),
                                       "positionGames": 100, "overallMinGames": 250})
        # Strings, so the cache's indent=2 keeps one line per field instead of one per number.
        entry = a["players"]["子"]
        self.assertEqual(set(entry), {"days", "role", "position", "overall", "roleFullFrom", "elo", "sigma"})
        for key in ("days", "role", "position", "overall", "elo", "sigma"):
            self.assertIsInstance(entry[key], str)
        text = json.dumps({"theoryTrend": a}, ensure_ascii=False, indent=2)
        self.assertLess(text.count("\n"), 12 * len(a["players"]) + 30)
        self.assertTrue(entry["days"].startswith(":2,2026-05-01:3,2026-05-02:3"))  # the two undated games first
        points = gc.theory_trend_games(entry)
        self.assertEqual([p["game"] for p in points], list(range(1, 263)))
        self.assertEqual([p["date"] for p in points[:3]], ["", "", "2026-05-01"])
        self.assertEqual(gc._trend_number(50.0), "50")
        self.assertEqual(gc._trend_number(45.3), "45.3")

    def test_every_day_is_the_leaderboard_on_the_games_up_to_that_day(self) -> None:
        games, trend = self.trend(mixed_trend_log())
        series = self.days(trend)
        days = sorted({p[0] for points in series.values() for p in points})
        self.assertEqual(len(days), 87)
        checked = 0
        for day in days:
            expected = self.leaderboard_values(games, day)
            for name, points in series.items():
                point = next((p for p in points if p[0] == day), None)
                if point is not None:
                    self.assertEqual(point[1:], expected[name], (name, day))
                    checked += 1
        self.assertEqual(checked, sum(len(v) for v in series.values()))

    def test_every_game_is_the_leaderboard_over_the_games_so_far(self) -> None:
        # Within a day: the player's own games up to that game, the population rates at the end of the day.
        games, trend = self.trend(mixed_trend_log())
        for name in ("子", "酉", "新人"):
            points = gc.theory_trend_games(trend["players"][name])
            for p in points[::5] + points[-6:]:
                day_end = p["date"] or ""
                prefix = [g for g in games if (g.timeline_date or "") <= day_end]
                seats = gc.player_timelines(prefix)[name][:p["game"]]
                rates = (gc.compute_role_final_win_rates(prefix), gc.compute_seat_final_win_rates(prefix),
                         gc.compute_role_seat_final_win_rates(prefix))
                ref = gc.theory_trend_point(p["date"], seats, *rates)
                self.assertEqual([p["game"], p["role"], p["position"], p["overall"], 1 if p["roleFull"] else 0],
                                 ref[1:], (name, p["game"]))

    def test_elo_per_game(self) -> None:
        log = mixed_trend_log()
        games, trend = self.trend(log)
        rating = gc.compute_rating(games)
        for name, day_points in rating["series"].items():
            points = gc.theory_trend_games(trend["players"][name])
            last_of_day = {p["date"]: p for p in points}
            for day, elo, sigma, _ in day_points:  # the day's last game = rating.series
                self.assertEqual((last_of_day[day]["elo"], last_of_day[day]["sigma"]), (elo, sigma), (name, day))
        # One game a day: every game is a rating.series point.
        one_a_day = [LOG_HEADERS] + [
            log_row(f"D{i}", rot_config(i), rot_outcome(i), ROT_NAMES,
                    date=(dt.date(2026, 5, 1) + dt.timedelta(days=i)).isoformat()) for i in range(40)]
        games, trend = self.trend(one_a_day)
        rating = gc.compute_rating(games)
        for name in ROT_NAMES:
            self.assertEqual([[p["date"], p["elo"], p["sigma"], p["game"]] for p in gc.theory_trend_games(trend["players"][name])],
                             rating["series"][name])
        # A game that is not rated (an empty seat) leaves the player's R alone; before any rated game: none.
        rows = [LOG_HEADERS, dated("A", "2026/06/01", "三紅", SEAT_NAMES[:9] + [""]), dated("B", "2026/06/02", "三藍活"),
                dated("C", "2026/06/03", "三紅", SEAT_NAMES[:9] + [""]), dated("D", "2026/06/03", "三紅", SEAT_NAMES[:9] + [""])]
        _, trend = self.trend(rows)
        first = gc.theory_trend_games(trend["players"]["甲"])
        self.assertEqual([p["game"] for p in first], [1, 2, 3, 4])
        self.assertIsNone(first[0]["elo"])
        self.assertIsNotNone(first[1]["elo"])
        self.assertEqual(first[2]["elo"], first[3]["elo"])
        self.assertEqual(trend["players"]["甲"]["elo"].split(",")[0], "")
        self.assertEqual(trend["players"]["癸"]["days"], "2026-06-02:1")  # named in B only

    def test_last_point_is_the_current_leaderboard(self) -> None:
        log = mixed_trend_log()
        cache = build_fresh(log)
        trend = cache["theoryTrend"]
        series = self.days(trend)
        self.assertEqual(trend["dataThrough"], "2026-07-26")
        on_last_day = 0
        for row in cache["players"]["players"]:
            last = series[row["name"]][-1]
            if row["name"] == "酉":  # replaced by 新人 for the last 4 days: the site joins it to the current value
                self.assertEqual((last[0], last[1]), ("2026-07-22", row["theory"]["career"]["games"]))
                continue
            on_last_day += 1
            self.assertEqual(last[0], trend["dataThrough"])
            self.assertEqual(last[1:5], [row["theory"]["career"]["games"], row["theory"]["roleWindows"]["roleTheory"],
                                         row["theory"]["last100"]["positionTheory"],
                                         row["theory"]["career"]["overallTheory"]], row["name"])
        self.assertEqual(on_last_day, 10)

    def test_later_games_never_move_earlier_points(self) -> None:
        log = mixed_trend_log()
        at = LOG_HEADERS.index("日期時間")
        _, short = self.trend([log[0]] + [r for r in log[1:] if r[at] < "2026-06-18"])  # whole days only
        _, full = self.trend(log)
        self.assertEqual(short["dataThrough"], "2026-06-17")
        for name, entry in short["players"].items():
            points = gc.theory_trend_games(entry)
            self.assertEqual(gc.theory_trend_games(full["players"][name])[:len(points)], points, name)

    def test_windows(self) -> None:
        _, trend = self.trend(mixed_trend_log())
        series = self.days(trend)
        points = series["子"]
        self.assertEqual(points[0][:2], ["2026-05-01", 5])  # the two undated games count, three games a day
        self.assertEqual(points[-1][1], 262)  # the game without a result is not counted
        # Rotating roles: every special role 10 times and 忠臣 40 times from game 100 + the 2 undated ones.
        full_from = trend["players"]["子"]["roleFullFrom"]
        self.assertGreaterEqual(full_from, 100)
        games = gc.theory_trend_games(trend["players"]["子"])
        self.assertEqual([p["roleFull"] for p in games], [k + 1 >= full_from for k in range(len(games))])
        self.assertEqual([p[1] for p in series["新人"]], [1, 4, 7, 10, 12])
        self.assertIsNone(trend["players"]["新人"]["roleFullFrom"])
        self.assertEqual(set(trend["players"]), set(ROT_NAMES) | {"新人"})

    def test_population_rates_match_the_overview(self) -> None:
        games = run_like_games(mixed_trend_log())
        population = gc._PopulationRates()
        for g in games:
            if g.outcome in gc.OUTCOMES:
                population.add(g)
        self.assertEqual(population.rates(), (gc.compute_role_final_win_rates(games),
                                              gc.compute_seat_final_win_rates(games),
                                              gc.compute_role_seat_final_win_rates(games)))
        self.assertEqual(gc._PopulationRates().rates()[0], {r: 0.0 for r in gc.ALL_ROLES})

    def test_weighted_theory_is_exact(self) -> None:
        # 0.5 × 50 % (2 of 4 topped up to 5 at 50.0) + 0.5 × 1/3 (exactly 33.33…): 41.666… → 41.7.
        self.assertEqual(gc._weighted_theory([(50, 2, 4, 50.0), (50, 2, 6, 0.0)], 5), 41.7)
        # Ties go to even like _round_exact: 0.25 × 100 + 0.75 × 0 + … = 25.25 → 25.2.
        self.assertEqual(gc._weighted_theory([(25, 101, 101, 0.0), (75, 0, 0, 0.0), (1, 25, 100, 0.0)], 0), 25.2)
        self.assertEqual(gc._weighted_theory([(100, 0, 0, 45.4)], 5), 45.4)
        self.assertEqual(gc._weighted_theory([], 5), 0.0)

    def test_committed_cache(self) -> None:
        # Shape only: every name is a players row; the last game number is the row's career games.
        if not COMMITTED_CACHE.exists():
            self.skipTest(f"{COMMITTED_CACHE.name} not found")
        cache = json.loads(COMMITTED_CACHE.read_text(encoding="utf-8"))
        trend = cache.get("theoryTrend")
        if not isinstance(trend, dict) or trend.get("schemaVersion", 1) < 2:
            self.skipTest("the committed cache predates theoryTrend schemaVersion 2")
        rows = {p["name"]: p for p in cache["players"]["players"]}
        for name, entry in trend["players"].items():
            self.assertIn(name, rows)
            points = gc.theory_trend_games(entry)
            self.assertEqual(len(points), rows[name]["theory"]["career"]["games"])
            dated = [p["date"] for p in points if p["date"]]
            self.assertEqual(dated, sorted(dated))

if __name__ == "__main__":
    unittest.main(verbosity=2)
