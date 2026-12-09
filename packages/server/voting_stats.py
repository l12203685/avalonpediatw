"""牌譜投票的純函式；只傳出座位與票數，不保留文字記錄。"""

from __future__ import annotations

import re
from typing import Any, Iterable

try:
    from .paipu_parser import (
        VotingProposal,
        _SYMBOLS,
        parse_voting_proposals as _parse_voting_proposals,
    )
except ImportError:
    from paipu_parser import (
        VotingProposal,
        _SYMBOLS,
        parse_voting_proposals as _parse_voting_proposals,
    )

MIN_VOTES = 10
SEATS = "1234567890"
RED_ROLES = frozenset(("刺客", "莫甘娜", "莫德雷德", "奧伯倫"))
OUTCOMES = frozenset(("三紅", "三藍死", "三藍活"))
TEAM_SIZES = (3, 4, 4, 5, 5)
# 保留供 game_db.py / console_export.py 向後相容參照（與 _SYMBOLS 一同匯出）。
_PROPOSAL = re.compile(r"^([0-9]{3,5})((?:[+-][0-9]+)*)((?: [0-9+-]+)*)(?: ?([oxOX]{1,5}))?$")
__all__ = [
    "MIN_VOTES",
    "SEATS",
    "RED_ROLES",
    "OUTCOMES",
    "TEAM_SIZES",
    "VotingProposal",
    "parse_voting_proposals",
    "compute_player_voting",
    "_PROPOSAL",
    "_SYMBOLS",
]


def parse_voting_proposals(text: str) -> list[VotingProposal]:
    """只採用完整可解析的回合；委託 ``paipu_parser.parse_voting_proposals`` 單一來源實作。"""
    return _parse_voting_proposals(text)


def _cell() -> dict[str, Any]:
    return {"hits": 0, "votes": 0, "rate": None, "pr": None, "cohortPlayers": 0}


def _empty() -> dict[str, Any]:
    return {"version": 1, "minVotes": MIN_VOTES,
            "r3Reject": {"loyal": _cell(), "red": _cell()},
            "teamComposition": {window: {"evilTeamReject": _cell(), "goodTeamApprove": _cell()}
                                for window in ("all", "r3Plus")}}


def compute_player_voting(games: Iterable[Any]) -> dict[str, dict[str, Any]]:
    """輸入已合併別名的 GameRow；分母是一位玩家的一張有效票，PR 只比同指標滿 10 票者。"""
    rows: dict[str, dict[str, Any]] = {}
    for game in games:
        if game.outcome not in OUTCOMES:
            continue
        for name in game.seat_players.values():
            rows.setdefault(name, _empty())
        proposals = getattr(game, "voting_proposals", None)
        if proposals is None:
            proposals = parse_voting_proposals(getattr(game, "text_record", ""))
        for round_no, attempt, team, approved in proposals:
            if attempt >= 5:
                continue
            roles = [game.seat_roles.get(seat) for seat in team]
            if any(role not in RED_ROLES | {"梅林", "派西維爾", "忠臣"} for role in roles):
                continue
            evil_team = any(role in RED_ROLES for role in roles)
            for seat, name in game.seat_players.items():
                row = rows[name]
                reject = seat not in approved
                role = game.seat_roles.get(seat)
                perspective = "red" if role in RED_ROLES else "loyal" if role == "忠臣" else None
                cells = []
                if round_no >= 3 and perspective:
                    cells.append((row["r3Reject"][perspective], reject))
                metric = "evilTeamReject" if evil_team else "goodTeamApprove"
                for window in ("all", "r3Plus") if round_no >= 3 else ("all",):
                    cells.append((row["teamComposition"][window][metric], reject if evil_team else not reject))
                for cell, hit in cells:
                    cell["votes"] += 1
                    cell["hits"] += int(hit)
    paths = [("r3Reject", p) for p in ("loyal", "red")] + [
        ("teamComposition", w, m) for w in ("all", "r3Plus") for m in ("evilTeamReject", "goodTeamApprove")]
    for path in paths:
        cells = []
        for row in rows.values():
            cell = row
            for key in path:
                cell = cell[key]
            if cell["votes"] >= MIN_VOTES:
                cell["rate"] = round(cell["hits"] / cell["votes"] * 100 * 10) / 10
            cells.append(cell)
        values = [cell["rate"] for cell in cells if cell["rate"] is not None]
        for cell in cells:
            cell["cohortPlayers"] = len(values)
            if cell["rate"] is not None:
                less = sum(v < cell["rate"] for v in values)
                equal = sum(v == cell["rate"] for v in values)
                cell["pr"] = round((less + equal / 2) / len(values) * 100 * 10) / 10
    return rows
