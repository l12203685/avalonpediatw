"""
Patch analysis_cache.json with the `playstyle` (Panel C) section, from games_cache.json.

Inputs (both committed next to this folder, read-only):
- packages/server/games_cache.json      per-game dataset written by generate_cache.py every day
- packages/server/analysis_cache.json   the players to write rows for (playerDetails) and players.aliases

Until 2026-12 the counts came from a TSV that scripts/analyze_panel_c_playstyle.ts extracted from the
production Firestore on the owner's PC; that extractor and its helper are gone, the counts are now taken
from the same per-game fields as every other section (generate_cache.assassin_attempts,
proposal_pairs, game_leaders), so this runs anywhere without credentials. Bot games
(generate_cache.BOT_CATEGORY) are left out, like everywhere else.

Output (top-level key `playstyle`):

  playstyle:
    perPlayer: {
      <playerName>: {
        r3RejectRate: { red: null, blue: null }                    # retired: players[].voting replaced it
        r3RejectPercentile: { red: null, blue: null }              # (docs/stats/two_stage_outcome.md)
        assassinTopSeats: [int, ...] | null                        # top-3 target seats (10 = seat 0), only if assassinAttempts >= 3
        assassinAttempts: int                                      # games as 刺客 that reached the assassination with a target
        captainStickiness: float|null                              # 0-100: of the proposals this player led right after
                                                                   # another one of the same round, % that re-proposed its team
        captainStickinessPercentile: float|null
        sampleSize: int                                            # games played (bot games left out)
        hasData: bool                                              # true if either metric is non-null
      }
    }
    cohort: {
      r3Red:  { n: 0, mean: null, std: null }
      r3Blue: { n: 0, mean: null, std: null }
      captainStickiness: { n: int, mean: float|null, std: float|null }
      assassinAttempts: { n: int }                                 # players with attempts>=3
    }
    thresholds: { r3MinVotes, assassinMinAttempts, captainMinProposals }
    labels: { r3RejectRedLabel, r3RejectBlueLabel, assassinTargetLabel, captainStickinessLabel }

Run (dry run by default: prints counts only, writes nothing; --apply writes analysis_cache.json):
  python3 packages/server/scripts/build_panel_c_playstyle.py [--apply]

generate_cache.py (the daily refresh) carries `playstyle` over unchanged and adds
playstyle_placeholder() rows for players new since the last run of this script.
"""

from __future__ import annotations

import argparse
import json
import re
import statistics
import sys
import unicodedata
from collections import Counter
from pathlib import Path
from typing import Any, Dict, Iterable, List, Mapping, Optional

ROOT = Path(__file__).resolve().parents[1]
CACHE_PATH = ROOT / "analysis_cache.json"
GAMES_PATH = ROOT / "games_cache.json"

R3_MIN_VOTES = 10              # kept in thresholds for the API shape; the r3 fields are retired
ASSASSIN_MIN_ATTEMPTS = 3      # min assassin attempts to show top seats
CAPTAIN_MIN_PROPOSALS = 5      # min leader proposals to show stickiness


def _gc():
    """generate_cache, imported on use: generate_cache itself loads this file (playstyle_placeholder)."""
    if str(ROOT) not in sys.path:
        sys.path.insert(0, str(ROOT))
    import generate_cache  # noqa: PLC0415

    return generate_cache


def percentile_rank(value: float, sorted_values: List[float]) -> float:
    n = len(sorted_values)
    if n == 0:
        return 50.0
    less = sum(1 for v in sorted_values if v < value)
    equal = sum(1 for v in sorted_values if v == value)
    return round(((less + 0.5 * equal) / n) * 100, 1)


def cohort_stats(values: List[float]) -> Dict[str, Optional[float]]:
    if not values:
        return {"n": 0, "mean": None, "std": None}
    if len(values) == 1:
        return {"n": 1, "mean": round(values[0], 1), "std": 0.0}
    return {
        "n": len(values),
        "mean": round(statistics.mean(values), 1),
        "std": round(statistics.pstdev(values), 1),
    }


_INVISIBLE_CHARS_RE = re.compile("[\u200b\u200c\u200d\u2060\ufeff]")


def player_name_key(name: str) -> str:
    """generate_cache.player_name_key: NFKC, zero-width characters dropped, whitespace collapsed,
    lower case. The cache counts 'Nova', 'NOVA' and 'ｎｏｖａ' as one player (2026-10-13)."""
    text = _INVISIBLE_CHARS_RE.sub("", unicodedata.normalize("NFKC", name or ""))
    return " ".join(text.split()).lower()


def alias_keys(cache: Mapping[str, Any]) -> Dict[str, str]:
    """The cache's players.aliases (generate_cache.py, from player_aliases.json: old spelling ->
    official name) by player_name_key: an old name's games belong to the official name's player."""
    raw = (cache.get("players") or {}).get("aliases") or {}
    return {player_name_key(s): player_name_key(t) for s, t in raw.items() if isinstance(s, str) and isinstance(t, str)}


def playstyle_placeholder(total_games: float) -> Dict[str, object]:
    """playstyle.perPlayer row for a player without data (UI shows 資料不足)."""
    return {
        "r3RejectRate":               {"red": None, "blue": None},
        "r3RejectPercentile":         {"red": None, "blue": None},
        "assassinTopSeats":           None,
        "assassinAttempts":           0,
        "captainStickiness":          None,
        "captainStickinessPercentile": None,
        "sampleSize":                 int(total_games or 0),
        "hasData":                    False,
    }


def player_counts(games: Iterable[Any], aliases: Optional[Mapping[str, str]] = None) -> Dict[str, Dict[str, Any]]:
    """Per player_name_key (an old name in `aliases`: its official name's key): totalGames,
    assassinAttempts + assassinTargetSeatHist (target seat number -> count, 10 = seat 0),
    leaderProposals / leaderProposalsSame (proposals this player led right after another proposal of
    the same round / of those, the ones that re-proposed the previous team as a set: the choice is
    this captain's). Leaders come from generate_cache.game_leaders; a game where they cannot be
    derived adds no leader proposals. Seats without a name are skipped."""
    gc = _gc()
    games = [g for g in games if g.category != gc.BOT_CATEGORY]
    out: Dict[str, Dict[str, Any]] = {}

    def row(name: Optional[str]) -> Dict[str, Any]:
        """The player's counts; a throwaway row for a seat without a name (or one that folds to '')."""
        key = player_name_key(name or "")
        if not key:
            return {"totalGames": 0, "assassinAttempts": 0, "assassinTargetSeatHist": Counter(),
                    "leaderProposals": 0, "leaderProposalsSame": 0}
        key = (aliases or {}).get(key, key)
        return out.setdefault(key, {"totalGames": 0, "assassinAttempts": 0, "assassinTargetSeatHist": Counter(),
                                    "leaderProposals": 0, "leaderProposalsSame": 0})

    for g in games:
        for name in g.seat_players.values():
            row(name)["totalGames"] += 1
        leaders = gc.game_leaders(g)
        if leaders is None:
            continue
        for k, a, b in gc.proposal_pairs(g):
            r = row(g.seat_players.get(leaders[k + 1]))
            r["leaderProposals"] += 1
            r["leaderProposalsSame"] += set(str(a[2])) == set(str(b[2]))
    for g, assassin, target in gc.assassin_attempts(games):
        r = row(g.seat_players.get(assassin))
        r["assassinAttempts"] += 1
        r["assassinTargetSeatHist"][10 if target == "0" else int(target)] += 1
    return out


def build_playstyle(cache: Mapping[str, Any], games: Iterable[Any]) -> Dict[str, Any]:
    """The playstyle section for every player in cache.playerDetails, from `games` (GameRow, e.g.
    generate_cache.decode_games_dataset of games_cache.json). Pure: `cache` is not changed."""
    counts = player_counts(games, alias_keys(cache))
    stickiness: List[float] = []
    assassin_eligible = 0
    raw: Dict[str, Dict[str, Any]] = {}
    for key, row in counts.items():
        stk: Optional[float] = None
        if row["leaderProposals"] >= CAPTAIN_MIN_PROPOSALS:
            stk = round(row["leaderProposalsSame"] / row["leaderProposals"] * 100, 1)
            stickiness.append(stk)
        top_seats: Optional[List[int]] = None
        if row["assassinAttempts"] >= ASSASSIN_MIN_ATTEMPTS:
            ranked = sorted(row["assassinTargetSeatHist"].items(), key=lambda t: (-t[1], t[0]))
            top_seats = [seat for seat, _ in ranked[:3]]
            assassin_eligible += 1
        raw[key] = {"stk": stk, "topSeats": top_seats, "attempts": row["assassinAttempts"], "games": row["totalGames"]}

    sorted_stk = sorted(stickiness)
    per_player: Dict[str, Dict[str, object]] = {}
    for name, detail in (cache.get("playerDetails") or {}).items():
        agg = raw.get(player_name_key(name))
        if agg is None:
            per_player[name] = playstyle_placeholder(((detail or {}).get("player") or {}).get("totalGames", 0))
            continue
        stk = agg["stk"]
        per_player[name] = {
            **playstyle_placeholder(agg["games"]),
            "assassinTopSeats":           agg["topSeats"],
            "assassinAttempts":           agg["attempts"],
            "captainStickiness":          stk,
            "captainStickinessPercentile": percentile_rank(stk, sorted_stk) if stk is not None else None,
            "hasData":                    stk is not None or agg["topSeats"] is not None,
        }
    return {
        "perPlayer": per_player,
        "cohort": {
            "r3Red":             cohort_stats([]),
            "r3Blue":            cohort_stats([]),
            "captainStickiness": cohort_stats(stickiness),
            "assassinAttempts":  {"n": assassin_eligible},
        },
        "thresholds": {
            "r3MinVotes":          R3_MIN_VOTES,
            "assassinMinAttempts": ASSASSIN_MIN_ATTEMPTS,
            "captainMinProposals": CAPTAIN_MIN_PROPOSALS,
        },
        "labels": {
            "r3RejectRedLabel":      "舊版紅方 R3+ 反對率（停止展示）",
            "r3RejectBlueLabel":     "舊版藍方 R3+ 反對率（停止展示）",
            "assassinTargetLabel":   "刺客目標座位偏好",
            "captainStickinessLabel": "隊長 stickiness",
        },
    }


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0].strip())
    parser.add_argument("--apply", action="store_true", help="write analysis_cache.json (default: dry run)")
    parser.add_argument("--cache", type=Path, default=CACHE_PATH)
    parser.add_argument("--games", type=Path, default=GAMES_PATH)
    args = parser.parse_args(argv)
    for path in (args.cache, args.games):
        if not path.exists():
            raise SystemExit(f"not found: {path}")
    cache = json.loads(args.cache.read_text(encoding="utf-8"))
    games = _gc().decode_games_dataset(json.loads(args.games.read_text(encoding="utf-8")))
    section = build_playstyle(cache, games)
    rows = section["perPlayer"].values()
    # Counts only: no names in the log.
    print(f"[panel_c] games: {len(games)}; perPlayer: {len(section['perPlayer'])}, "
          f"hasData: {sum(1 for r in rows if r['hasData'])}; cohort captainStickiness n={section['cohort']['captainStickiness']['n']} "
          f"mean={section['cohort']['captainStickiness']['mean']}; assassin>={ASSASSIN_MIN_ATTEMPTS}: "
          f"{section['cohort']['assassinAttempts']['n']}")
    if not args.apply:
        print("[panel_c] dry run: analysis_cache.json not written (pass --apply)")
        return 0
    cache["playstyle"] = section
    _gc().write_cache_atomically(cache, args.cache)  # the daily refresh's format
    print(f"[panel_c] wrote {args.cache.name}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
