"""Single-source Avalon paipu (牌譜) parser.

Pure Python 3.9+ standard-library module with zero external dependencies.
Unifies seat normalization, mission result evaluation, proposal/vote anomaly
parsing, Lady of the Lake chain parsing, and assassination parsing across
``generate_cache.py``, ``voting_stats.py``, and ``discord_records_import.py``.

Active caller migration:
- ``voting_stats.parse_voting_proposals`` now delegates directly to
  ``paipu_parser.parse_voting_proposals`` (0 differences across all 2,146 raw
  ``sheets_cache.json`` records and 3,045 ``game_db.json`` entries; identical
  SHA-256 on ``compute_player_voting`` and ``generate_cache.build_cache``).

與被取代之舊版 ``voting_stats.parse_voting_proposals`` 及其他既有解析器之差異清單：

+--------------------------------------+--------------------------------------+
| 算修正（Deliberate Fixes）           | 保持原樣（Preserved Behavior）       |
+======================================+======================================+
| 1. 局中出現 ``遊戲結果: …``（雜訊 b）| 1. 真實原始牌譜（2,146 筆            |
|    統一歸類為終局 metadata 行，略過  |    ``sheets_cache.json`` 與 3,045 局 |
|    且不作廢該局投票；修正舊版        |    ``game_db.json``）投票輸出 0 差異 |
|    ``voting_stats`` 未將其視為收尾   |    ，既有快取與統計數字完全不變。    |
|    資料而誤作廢該局的不一致行為      | 2. 局中出現 ``刺客: 3``（雜訊 a）：  |
|    （2,146 筆真實原始牌譜中為 0 筆） |    統一歸類為終局 metadata 行（與    |
|    。                                |    ``刺客刺殺:``／``刺殺對象:`` 同類 |
| 2. 孤立 ``\\r`` 換行：以             |    ），略過且不作廢該局投票（維持舊  |
|    ``\\r\\n|\\r|\\n`` 切行，修正舊版 |    版 ``voting_stats`` 照算行為；純  |
|    ``generate_cache`` 漏切問題。     |    聊天句如「刺客這局藏很好」仍視為  |
| 3. 重複／孤立任務結果行（變形 1，    |    雜訊作廢該局）。                  |
|    vs ``generate_cache``）：空回合遇 | 3. 重複／孤立任務結果行（變形 1，    |
|    任務行不推 ``None``、不推進       |    vs ``voting_stats``）：空回合不推 |
|    ``round_no``，避免第 4 局保護局錯 |    進 ``round_no``，保護局不錯位。   |
|    位。                              | 4. 一般局中雜訊行（變形 2：聊天字、  |
| 4. 全形數字與符號（變形 3，          |    殘缺座位、壞票 token、尾隨文字湖  |
|    vs ``generate_cache``）：NFKC 與  |    行）：作廢該局投票並於收尾時推進  |
|    ``×/○/＞`` 正規化後正確解析隊長與 |    ``round_no``，不污染下一局。      |
|    湖宣稱。                          | 5. 全形數字與符號（變形 3，          |
| 5. 2023 同行任務（變形 4：``147      |    vs ``voting_stats``）：NFKC 與符  |
|    OOO``）與 2023 舊湖（變形 5：     |    號正規化行為一致。                |
|    ``04O``）（vs ``generate_cache``）| 6. 2023 同行任務（變形 4）與 2023 舊 |
|    ：完整支援隊長、任務與湖宣稱解析  |    湖（變形 5）（vs ``voting_stats`` |
|    ，並跳過名單／配置／刺殺／結果行  |    ）：投票解析行為完全一致。        |
|    。                                | 7. 正常回合、提議序號與第 5 輪強制派 |
| 6. 座位顯示標籤（``SEAT_LABELS``／   |    隊（P5 贊成座位固定為空），以及   |
|    ``seat_label``）：統一採用台灣慣  |    ``seat_to_number("0") == 10``。   |
|    例 ``1家``..``9家``、``0家``（絕  | 8. 標準 ``H>T`` 湖行解析與           |
|    不顯示 ``10``）。                 |    ``generate_cache.parse_lake_claims``|
| 7. 寬容分析模式（vs                  |    對齊。                            |
|    ``discord_records_import``）：不  |                                      |
|    拋 ``SkipPost``，改記 ``warnings``|                                      |
|    、``valid_voting=False``、        |                                      |
|    ``validate_lake_chain()`` 與      |                                      |
|    ``infer_outcome() == ""``。       |                                      |
+--------------------------------------+--------------------------------------+
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from typing import Any, Mapping, Sequence

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

# 10-player Avalon table order; "0" represents seat 10 (displayed as "0家").
SEATS: tuple[str, ...] = ("1", "2", "3", "4", "5", "6", "7", "8", "9", "0")
SEAT_SET: frozenset[str] = frozenset(SEATS)
SEAT_LABELS: Mapping[str, str] = {s: f"{s}家" for s in SEATS}

TEAM_SIZES: tuple[int, ...] = (3, 4, 4, 5, 5)
# 0-based index of Round 4 (protected mission in 10-player Avalon: requires 2 fails).
PROTECTED_ROUND_INDEX: int = 3

CONFIG_ROLE_ORDER: tuple[str, ...] = ("刺客", "莫甘娜", "莫德雷德", "奧伯倫", "派西維爾", "梅林")
RED_ROLES: frozenset[str] = frozenset(("刺客", "莫甘娜", "莫德雷德", "奧伯倫"))
BLUE_ROLES: frozenset[str] = frozenset(("派西維爾", "梅林", "忠臣"))

OUTCOME_THREE_RED = "三紅"
OUTCOME_BLUE_DEAD = "三藍死"
OUTCOME_BLUE_ALIVE = "三藍活"
OUTCOMES: tuple[str, ...] = (OUTCOME_THREE_RED, OUTCOME_BLUE_DEAD, OUTCOME_BLUE_ALIVE)

RESULT_LINE_WORDS: Mapping[str, str] = {
    OUTCOME_THREE_RED: OUTCOME_THREE_RED,
    OUTCOME_BLUE_DEAD: OUTCOME_BLUE_DEAD,
    OUTCOME_BLUE_ALIVE: OUTCOME_BLUE_ALIVE,
    "三藍被刀": OUTCOME_BLUE_DEAD,
    "三藍躲刺": OUTCOME_BLUE_ALIVE,
}

# Normalization tables & regexes
_INVISIBLE_CHARS_RE = re.compile("[\u200b\u200c\u200d\u2060\ufeff]")
_SYMBOLS = str.maketrans({
    "−": "-", "–": "-", "—": "-",  # minus sign, en/em dash
    "×": "x", "✕": "x", "✗": "x", "✘": "x",
    "○": "o", "◯": "o",
})
_MARKDOWN_EDGES = "`*_~|"

_SEAT_RAW_RE = re.compile(r"^(10|[0-9])\s*[號家]?$")
_MISSION_RE = re.compile(r"^[oxOX](?: ?[oxOX]){0,4}$")
_LAKE_RE = re.compile(r"^([0-9]) ?> ?([0-9])(?: ?([oxOX?]))?$")
_OLD_LAKE_RE = re.compile(r"^([0-9])([0-9]) ?([oxOX])$")  # 2023 style: "04O"
_LAKE_LOOSE_RE = re.compile(r"^([0-9])\s*>\s*([0-9])(?!\d)\s*(.*)$")
_PROPOSAL_RE = re.compile(r"^([0-9]{1,10})((?:[+\-][0-9]+)*)((?: [0-9+\-]+)*)(?: ?([oxOX]{1,5}))?$")
_SUFFIX_TOKEN_RE = re.compile(r"^(?:[0-9]+[+\-])+$")  # e.g. 7+, 57-6+
_PREFIX_TOKEN_RE = re.compile(r"^(?:[+\-][0-9]+)+$")  # e.g. +7, -5, +7-5
_CONFIG_RE = re.compile(r"^[0-9]{6}$")
_ASSASSIN_RE = re.compile(r"^(?:(?:刺客?刺殺|刺殺對象) ?:?|刺客 ?:) ?(.*)$")
_NO_TARGET_RE = re.compile(r"^(?:[xX]|無|-)$")
_RESULT_LINE_RE = re.compile(r"^遊戲結果 ?:? ?(.*)$")
_NAME_LINE_RE = re.compile(r"^(?:10|[0-9])\s*[.、:]")

# Type alias matching voting_stats.VotingProposal: (round_no, attempt, team, approved_seats)
VotingProposal = tuple[int, int, str, str]


# ---------------------------------------------------------------------------
# Seat & line normalization
# ---------------------------------------------------------------------------

def normalize_line(raw: object) -> str:
    """Normalize a raw paipu line: strip invisible chars, NFKC, symbols, markdown edges, whitespace."""
    if raw is None:
        return ""
    text = _INVISIBLE_CHARS_RE.sub("", str(raw))
    text = unicodedata.normalize("NFKC", text).translate(_SYMBOLS)
    text = text.strip().strip(_MARKDOWN_EDGES).strip()
    return " ".join(text.split())


def normalize_seat(raw: object) -> str | None:
    """Normalize a seat representation to canonical single-char ``'1'..'9'`` or ``'0'`` (seat 10).

    Supports ints (0..10), ASCII or full-width digits, ``'10'``, optional ``號``/``家``
    suffix, and surrounding whitespace. Returns ``None`` for invalid input.
    """
    if isinstance(raw, bool) or raw is None:
        return None
    if isinstance(raw, int):
        if raw == 10 or raw == 0:
            return "0"
        if 1 <= raw <= 9:
            return str(raw)
        return None
    text = unicodedata.normalize("NFKC", _INVISIBLE_CHARS_RE.sub("", str(raw))).strip()
    if not text:
        return None
    m = _SEAT_RAW_RE.match(text)
    if not m:
        return None
    token = m.group(1)
    return "0" if token == "10" else token


def seat_to_number(seat: str) -> int:
    """Return 1..10 for a canonical (or normalizable) seat string; ``'0'`` -> ``10``."""
    norm = normalize_seat(seat)
    if norm is None:
        raise ValueError(f"Invalid seat: {seat!r}")
    return 10 if norm == "0" else int(norm)


def seat_label(seat: str) -> str:
    """Return Taiwan Avalon display label ``'1家'..'9家'`` or ``'0家'`` (never ``'10'``)."""
    norm = normalize_seat(seat)
    if norm is None:
        raise ValueError(f"Invalid seat: {seat!r}")
    return SEAT_LABELS[norm]


def normalize_seat_sequence(raw: object, *, deduplicate: bool = False, sort: bool = False) -> str:
    """Normalize a string of seat digits (supports full-width digits and whitespace).

    Non-digit whitespace is stripped; returns empty string if non-digit noise is present.
    """
    if raw is None:
        return ""
    text = unicodedata.normalize("NFKC", _INVISIBLE_CHARS_RE.sub("", str(raw)))
    compact = "".join(text.split())
    if not compact or not all(ch in SEAT_SET for ch in compact):
        return ""
    seats = list(compact)
    if deduplicate:
        seats = list(dict.fromkeys(seats))
    if sort:
        seats.sort(key=seat_to_number)
    return "".join(seats)


def decode_config(config: str) -> dict[str, str]:
    """Decode a 6-digit role config (刺/娜/德/奧/派/梅) into ``{seat: role}`` for all 10 seats."""
    norm = normalize_seat_sequence(config)
    seat_role: dict[str, str] = {}
    for i, digit in enumerate(norm):
        if i < len(CONFIG_ROLE_ORDER):
            seat_role[digit] = CONFIG_ROLE_ORDER[i]
    for s in SEATS:
        if s not in seat_role:
            seat_role[s] = "忠臣"
    return seat_role


# ---------------------------------------------------------------------------
# Structured data models
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class VoteBreakdown:
    """Structured vote breakdown for a single team proposal."""

    team: str
    tokens: tuple[str, ...]
    approved: tuple[str, ...]          # 白球 (all approving seats in table order)
    rejected: tuple[str, ...]          # 黑球 (all rejecting seats in table order)
    outside_approves: tuple[str, ...]  # 外白 (approved seats outside team)
    inside_rejects: tuple[str, ...]    # 內黑 (team seats who rejected)
    is_forced: bool = False            # True on attempt 5 (no vote)
    valid: bool = True                 # False if malformed/contradictory vote tokens

    @property
    def approved_str(self) -> str:
        return "".join(self.approved)

    @property
    def rejected_str(self) -> str:
        return "".join(self.rejected)

    @property
    def outside_approve_str(self) -> str:
        return "".join(self.outside_approves)

    @property
    def inside_reject_str(self) -> str:
        return "".join(self.inside_rejects)

    def render_tokens(self) -> str:
        return " ".join(self.tokens)


@dataclass(frozen=True)
class ProposalRecord:
    """A single team proposal within a mission round."""

    round_no: int
    attempt: int
    captain: str
    team: str
    votes: VoteBreakdown
    line_no: int = 0

    def render(self) -> str:
        return " ".join((self.team, *self.votes.tokens)) if self.votes.tokens else self.team


@dataclass(frozen=True)
class MissionResult:
    """Structured result of a completed mission round."""

    round_no: int
    raw: str
    successes: int
    fails: int
    total: int
    required_fails: int
    is_red: bool

    @property
    def winner(self) -> str:
        return "紅" if self.is_red else "藍"


@dataclass(frozen=True)
class RoundRecord:
    """A mission round with its proposals and optional completed mission result."""

    round_no: int
    proposals: tuple[ProposalRecord, ...]
    mission: MissionResult | None
    captain: str | None
    valid_voting: bool = True


@dataclass(frozen=True)
class LakeRecord:
    """A single Lady of the Lake check."""

    index: int        # 1-based (1=首湖, 2=二湖, 3=三湖)
    after_round: int  # completed rounds before this lake line appeared
    holder: str       # canonical seat char
    target: str       # canonical seat char
    raw_claim: str    # "o", "x", "?", or ""
    claim: str        # "藍", "紅", or ""
    line_no: int = 0

    def render(self) -> str:
        return f"{self.holder}>{self.target}" + (f" {self.raw_claim}" if self.raw_claim else "")


@dataclass(frozen=True)
class AssassinationRecord:
    """Assassination line parsed from paipu text."""

    target: str = ""
    explicit_none: bool = False
    line_no: int = 0


@dataclass(frozen=True)
class ParsedPaipu:
    """Complete structured parse of an Avalon paipu text."""

    rounds: tuple[RoundRecord, ...]
    lakes: tuple[LakeRecord, ...]
    assassination: AssassinationRecord | None = None
    config: str = ""
    declared_outcome: str = ""
    warnings: tuple[str, ...] = ()

    @property
    def missions(self) -> tuple[MissionResult, ...]:
        return tuple(r.mission for r in self.rounds if r.mission is not None)

    @property
    def mission_results(self) -> tuple[str, ...]:
        return tuple(m.raw for m in self.missions)

    @property
    def red_wins(self) -> int:
        return sum(1 for m in self.missions if m.is_red)

    @property
    def blue_wins(self) -> int:
        return sum(1 for m in self.missions if not m.is_red)

    @property
    def game_state(self) -> str:
        return "".join(m.winner for m in self.missions)

    @property
    def captains(self) -> tuple[str | None, ...]:
        return tuple(r.captain for r in self.rounds if r.mission is not None)[:5]

    @property
    def lake_claims(self) -> tuple[tuple[str, str, str], ...]:
        return tuple((lk.holder, lk.target, lk.claim) for lk in self.lakes)

    @property
    def voting_proposals(self) -> tuple[VotingProposal, ...]:
        out: list[VotingProposal] = []
        for rnd in self.rounds:
            if not rnd.valid_voting or rnd.mission is None or rnd.round_no > 5:
                continue
            for prop in rnd.proposals:
                out.append((
                    rnd.round_no,
                    prop.attempt,
                    prop.team,
                    "" if prop.attempt >= 5 else prop.votes.approved_str,
                ))
        return tuple(out)

    def validate_lake_chain(self) -> bool:
        """Return True iff lake chain has valid seats, round positions (2..4), and continuity."""
        completed_rounds = len(self.missions)
        prev_after = 0
        prev_target: str | None = None
        for lk in self.lakes:
            if lk.holder == lk.target:
                return False
            if lk.holder not in SEAT_SET or lk.target not in SEAT_SET:
                return False
            if not (2 <= lk.after_round <= 4) or lk.after_round <= prev_after:
                return False
            if lk.after_round >= completed_rounds:
                return False
            if prev_target is not None and lk.holder != prev_target:
                return False
            prev_after = lk.after_round
            prev_target = lk.target
        return True

    def infer_outcome(self, config: str = "") -> str:
        """Infer game outcome (``三紅`` / ``三藍死`` / ``三藍活`` / ``''``) from missions & assassination.

        Returns ``""`` (undetermined) intentionally in two cases:
        1. Incomplete / in-progress games where neither side has reached 3 mission wins
           (e.g. ``sim`` puzzles in ``game_db.json``).
        2. 3-blue games where both the assassination target (or ``explicit_none`` with
           a 6-digit ``config``) and ``declared_outcome`` (``遊戲結果:``) are absent.
           Without knowing the assassination outcome, ``三藍死`` vs ``三藍活`` cannot be
           distinguished (e.g. 28 legacy ``status="warn"`` real games in ``game_db.json``
           whose ``assassination`` field is empty: 26 ``三藍活`` and 2 ``三藍死``).
        """
        if self.red_wins >= 3:
            return OUTCOME_THREE_RED
        if self.blue_wins >= 3:
            cfg = normalize_seat_sequence(config or self.config)
            merlin = cfg[5:6] if len(cfg) >= 6 else ""
            target = self.assassination.target if self.assassination else ""
            if target and merlin:
                return OUTCOME_BLUE_DEAD if target == merlin else OUTCOME_BLUE_ALIVE
            if self.declared_outcome:
                return self.declared_outcome
            if merlin and self.assassination and self.assassination.explicit_none:
                return OUTCOME_BLUE_ALIVE
        return ""

    def to_text(self) -> str:
        """Render parsed rounds and lakes back into canonical one-item-per-line paipu text."""
        lakes_by_round: dict[int, list[LakeRecord]] = {}
        for lk in self.lakes:
            lakes_by_round.setdefault(lk.after_round, []).append(lk)
        lines: list[str] = []
        for rnd in self.rounds:
            for prop in rnd.proposals:
                lines.append(prop.render())
            if rnd.mission is not None:
                lines.append(rnd.mission.raw)
            for lk in lakes_by_round.get(rnd.round_no, ()):
                lines.append(lk.render())
        return "\n".join(lines)


# ---------------------------------------------------------------------------
# Component parsers
# ---------------------------------------------------------------------------

def count_mission_fails(raw: str) -> int:
    """Count mission fail cards (``x`` / ``X`` / ``×`` etc.)."""
    if not raw:
        return 0
    norm = normalize_line(raw).lower()
    return norm.count("x")


def is_mission_red(raw: str, round_no: int) -> bool:
    """Return True if mission failed (round 4 in 10-player Avalon requires 2 fails)."""
    required = 2 if round_no == PROTECTED_ROUND_INDEX + 1 else 1
    return count_mission_fails(raw) >= required


def parse_mission_result(raw: str, round_no: int) -> MissionResult | None:
    """Parse a mission result string (e.g. ``'ooo'``, ``'ooox'``, ``'O O X'``)."""
    norm = normalize_line(raw)
    if not norm or not _MISSION_RE.fullmatch(norm):
        return None
    compact = norm.replace(" ", "").lower()
    fails = compact.count("x")
    successes = compact.count("o")
    required = 2 if round_no == PROTECTED_ROUND_INDEX + 1 else 1
    return MissionResult(
        round_no=round_no,
        raw=compact,
        successes=successes,
        fails=fails,
        total=len(compact),
        required_fails=required,
        is_red=fails >= required,
    )


def canonicalize_vote_token(token: str) -> str | None:
    """Convert vote anomaly token to canonical sign-last form (``'+7'`` -> ``'7+'``), or ``None``."""
    norm = normalize_line(token)
    if not norm:
        return None
    if _SUFFIX_TOKEN_RE.fullmatch(norm):
        return norm
    if _PREFIX_TOKEN_RE.fullmatch(norm):
        return "".join(seats + sign for sign, seats in re.findall(r"([+\-])([0-9]+)", norm))
    return None


def parse_vote_breakdown(
    team: str,
    tokens: Sequence[str],
    *,
    is_forced: bool = False,
) -> VoteBreakdown:
    """Parse team and vote anomaly tokens into full approve/reject/外白/內黑 sets."""
    norm_team = normalize_seat_sequence(team)
    team_set = set(norm_team)
    approved = set(team_set)
    seen: dict[str, str] = {}
    canonical_tokens: list[str] = []
    valid = bool(norm_team) and len(team_set) == len(norm_team)

    for raw_tok in tokens:
        tok = normalize_line(raw_tok)
        if not tok:
            continue
        if _SUFFIX_TOKEN_RE.fullmatch(tok):
            groups = re.findall(r"([0-9]+)([+\-])", tok)
            canonical_tokens.append(tok)
        elif _PREFIX_TOKEN_RE.fullmatch(tok):
            groups = [(digits, sign) for sign, digits in re.findall(r"([+\-])([0-9]+)", tok)]
            canonical_tokens.append("".join(digits + sign for digits, sign in groups))
        else:
            valid = False
            continue
        for digits, sign in groups:
            for seat in digits:
                if seat in seen and seen[seat] != sign:
                    valid = False
                seen[seat] = sign
                if sign == "+":
                    approved.add(seat)
                else:
                    approved.discard(seat)

    if is_forced:
        return VoteBreakdown(
            team=norm_team,
            tokens=tuple(canonical_tokens),
            approved=(),
            rejected=(),
            outside_approves=(),
            inside_rejects=(),
            is_forced=True,
            valid=valid,
        )

    approved_tuple = tuple(s for s in SEATS if s in approved)
    rejected_tuple = tuple(s for s in SEATS if s not in approved)
    outside_approves = tuple(s for s in SEATS if s in approved and s not in team_set)
    inside_rejects = tuple(s for s in SEATS if s in team_set and s not in approved)

    return VoteBreakdown(
        team=norm_team,
        tokens=tuple(canonical_tokens),
        approved=approved_tuple,
        rejected=rejected_tuple,
        outside_approves=outside_approves,
        inside_rejects=inside_rejects,
        is_forced=False,
        valid=valid,
    )


def parse_lake_cell(lake_str: str) -> tuple[str, str] | None:
    """Parse a sheet lake cell (e.g. ``'0>5'`` or ``'0>5x'``) into ``(holder, target)``.

    Mirrors ``generate_cache.parse_lake`` while tolerating full-width digits.
    """
    if not lake_str:
        return None
    cleaned = unicodedata.normalize("NFKC", lake_str).replace("x", "").replace("X", "")
    if ">" not in cleaned:
        return None
    parts = cleaned.split(">")
    if len(parts) == 2:
        h = normalize_seat(parts[0])
        t = normalize_seat(parts[1])
        if h is not None and t is not None:
            return (h, t)
        return (parts[0].strip(), parts[1].strip())
    return None


def parse_lake_line(raw: str) -> tuple[str, str, str] | None:
    """Parse a lake line into ``(holder, target, raw_claim)`` where ``raw_claim`` is ``o/x/?/''``."""
    line = normalize_line(raw)
    if not line:
        return None
    m = _LAKE_RE.fullmatch(line) or _OLD_LAKE_RE.fullmatch(line)
    if m:
        return (m.group(1), m.group(2), (m.group(3) or "").lower())
    m = _LAKE_LOOSE_RE.match(line)
    if m:
        suffix = m.group(3).strip().lower()
        claim = suffix[:1] if suffix and suffix[:1] in ("o", "x", "?") else ""
        return (m.group(1), m.group(2), claim)
    return None


def _claim_label(raw_claim: str) -> str:
    return {"x": "紅", "o": "藍"}.get(raw_claim, "")


def parse_lake_claims(text: str) -> list[tuple[str, str, str]]:
    """Return ``[(holder, target, '紅'|'藍'|''), ...]`` for every lake line in ``text``.

    Matches ``generate_cache.parse_lake_claims`` on standard ``H>T`` lines and also
    supports 2023-style compact lake lines (``04O``) and Unicode symbols (``×``, ``○``).
    """
    out: list[tuple[str, str, str]] = []
    for raw in re.split(r"\r\n|\r|\n", text or ""):
        line = normalize_line(raw)
        if not line:
            continue
        m = _LAKE_LOOSE_RE.match(line)
        if m:
            suffix = m.group(3).strip().lower()
            raw_claim = suffix[:1] if suffix else ""
            out.append((m.group(1), m.group(2), _claim_label(raw_claim)))
            continue
        m_old = _OLD_LAKE_RE.fullmatch(line)
        if m_old:
            out.append((m_old.group(1), m_old.group(2), _claim_label(m_old.group(3).lower())))
    return out


def parse_assassination_line(raw: str, *, line_no: int = 0) -> AssassinationRecord | None:
    """Parse an assassination line (``刺客刺殺: 3``, ``刺客: 3``, ``刺殺對象: 10``, ``刺客刺殺: x``)."""
    line = normalize_line(raw)
    if not line:
        return None
    m = _ASSASSIN_RE.match(line)
    if not m:
        return None
    val = m.group(1).strip()
    if not val:
        return AssassinationRecord(target="", explicit_none=False, line_no=line_no)
    if _NO_TARGET_RE.fullmatch(val):
        return AssassinationRecord(target="", explicit_none=True, line_no=line_no)
    seat = normalize_seat(val)
    if seat is not None:
        return AssassinationRecord(target=seat, explicit_none=False, line_no=line_no)
    return None


def parse_captains_per_mission(text: str) -> list[str | None]:
    """Return the captain seat char (first digit of last proposal) for each completed mission.

    Follows ``generate_cache._parse_captain_per_mission`` (lake lines reset candidate)
    while also supporting normalized full-width digits, 2023 inline missions (``147 OOO``),
    and skipping footer/name lines. Note: unlike ``parse_game_text().captains``, this
    low-level helper still preserves legacy behavior on lone ``\\r`` and orphan mission lines.
    """
    missions: list[str | None] = []
    last_captain: str | None = None
    for raw_line in re.split(r"\r?\n", (text or "").strip()):
        line = normalize_line(raw_line)
        if not line:
            continue
        if _LAKE_RE.fullmatch(line) or _OLD_LAKE_RE.fullmatch(line) or _LAKE_LOOSE_RE.match(line):
            last_captain = None
            continue
        if _MISSION_RE.fullmatch(line):
            missions.append(last_captain)
            last_captain = None
            continue
        if _ASSASSIN_RE.match(line) or _RESULT_LINE_RE.match(line) or _NAME_LINE_RE.match(line):
            continue
        m = _PROPOSAL_RE.fullmatch(line)
        if m:
            team = m.group(1)
            inline_mission = m.group(4)
            last_captain = team[0] if team else None
            if inline_mission:
                missions.append(last_captain)
                last_captain = None
        elif line[0] in SEAT_SET and not _CONFIG_RE.fullmatch(line):
            last_captain = line[0]
    return missions


def parse_voting_proposals(text: str) -> list[VotingProposal]:
    """Return ``[(round_no, attempt, team, approved_seats), ...]`` for valid rounds.

    Single-source implementation delegated to by ``voting_stats.parse_voting_proposals``.
    Preserves valid rounds, attempt numbering, forced P5 handling, and round advancement
    (empty duplicate mission lines do not advance ``round_no``; corrupted rounds with
    noise/invalid lines do advance), and treats footer metadata lines (6-digit config,
    player roster, ``刺客:/刺客刺殺:/刺殺對象:``, ``遊戲結果:``) uniformly without
    invalidating voting. Verified with 0 differences across ``sheets_cache.json`` (2,146)
    and ``game_db.json`` (3,045).
    """
    return list(parse_game_text(text).voting_proposals)


# ---------------------------------------------------------------------------
# Main unified paipu parser
# ---------------------------------------------------------------------------

def parse_game_text(text: str) -> ParsedPaipu:
    """Parse raw paipu text into a complete structured ``ParsedPaipu`` object.

    Handles:
    - Full-width digits/symbols, markdown wrappers, irregular spacing, lone ``\\r`` breaks
    - Standard proposals (``147``, ``389 +7``, ``469 57-6+``, glued ``389+7``)
    - 2023-style inline mission results (``569 OOX``) and spaced results (``o o x``)
    - Lake lines (``0>8 o``, ``0>8 x``, ``0>8 ?``, ``0>8``, 2023-style ``04O``)
    - Protected Round 4 rule (2 fails required for red); duplicate/orphan mission lines
      on an empty round are ignored with a warning so Round 4 is never shifted
    - Assassination lines (same line or next line: ``刺客刺殺: 3``, ``刺殺對象: 無``)
    - Optional 6-digit config and ``遊戲結果:`` lines

    Lenient mode (unlike ``discord_records_import.parse_post`` which raises ``SkipPost``):
    structural or metadata defects are recorded in ``warnings`` / ``valid_voting=False`` /
    ``validate_lake_chain() == False`` rather than raising exceptions.
    """
    if not text or not str(text).strip():
        return ParsedPaipu(rounds=(), lakes=())

    rounds: list[RoundRecord] = []
    lakes: list[LakeRecord] = []
    warnings: list[str] = []

    pending_proposals: list[tuple[str, list[str], int]] = []
    round_no = 1
    round_invalid = False
    last_captain: str | None = None

    config = ""
    declared_outcome = ""
    assassination: AssassinationRecord | None = None
    awaiting_assassin_target = False

    def close_round(mission_raw: str, line_no: int) -> None:
        nonlocal pending_proposals, round_no, round_invalid, last_captain
        mission = parse_mission_result(mission_raw, round_no)
        if mission is None:
            warnings.append(f"line {line_no}: unparseable mission result")
            round_invalid = True
            return

        expected_size = TEAM_SIZES[round_no - 1] if 1 <= round_no <= 5 else 0
        built: list[ProposalRecord] = []
        all_votes_valid = not round_invalid and bool(pending_proposals) and 1 <= len(pending_proposals) <= 5
        if expected_size and mission.total != expected_size:
            all_votes_valid = False

        for attempt, (team, tokens, prop_line) in enumerate(pending_proposals, 1):
            vb = parse_vote_breakdown(team, tokens, is_forced=(attempt == 5))
            if not vb.valid:
                all_votes_valid = False
            if expected_size and len(team) != expected_size:
                all_votes_valid = False
            built.append(ProposalRecord(
                round_no=round_no,
                attempt=attempt,
                captain=team[0] if team else "",
                team=team,
                votes=vb,
                line_no=prop_line,
            ))

        rounds.append(RoundRecord(
            round_no=round_no,
            proposals=tuple(built),
            mission=mission,
            captain=last_captain,
            valid_voting=all_votes_valid,
        ))
        round_no += 1
        pending_proposals = []
        round_invalid = False
        last_captain = None

    raw_lines = re.split(r"\r\n|\r|\n", str(text))
    for line_no, raw in enumerate(raw_lines, 1):
        line = normalize_line(raw)
        if not line:
            continue

        # Handle target on the line immediately following an empty "刺客刺殺:"
        if awaiting_assassin_target:
            awaiting_assassin_target = False
            if _NO_TARGET_RE.fullmatch(line):
                assassination = AssassinationRecord(target="", explicit_none=True, line_no=line_no)
                continue
            seat = normalize_seat(line)
            if seat is not None:
                assassination = AssassinationRecord(target=seat, explicit_none=False, line_no=line_no)
                continue

        # Footer / metadata lines: assassination, result, config, player names
        m_ass = _ASSASSIN_RE.match(line)
        if m_ass:
            val = m_ass.group(1).strip()
            if not val:
                awaiting_assassin_target = True
                if assassination is None:
                    assassination = AssassinationRecord(target="", explicit_none=False, line_no=line_no)
            elif _CONFIG_RE.fullmatch(val):
                if not config:
                    config = val
            else:
                parsed_ass = parse_assassination_line(line, line_no=line_no)
                if parsed_ass is not None:
                    assassination = parsed_ass
                else:
                    warnings.append(f"line {line_no}: unparseable assassination value")
            continue

        m_res = _RESULT_LINE_RE.match(line)
        if m_res:
            word = m_res.group(1).strip()
            if word in RESULT_LINE_WORDS:
                declared_outcome = RESULT_LINE_WORDS[word]
            continue

        if _NAME_LINE_RE.match(line):
            continue

        if _CONFIG_RE.fullmatch(line):
            if not config:
                config = line
            continue

        # Mission result line
        if _MISSION_RE.fullmatch(line):
            if round_no <= 5:
                if not pending_proposals and not round_invalid:
                    # Empty round (duplicate/orphan mission line): ignore without advancing
                    # round_no so protected Round 4 is never misjudged as Round 5.
                    warnings.append(f"line {line_no}: mission result without preceding proposal (ignored)")
                else:
                    close_round(line, line_no)
            continue

        # Lake line
        strict_lake = bool(_LAKE_RE.fullmatch(line) or _OLD_LAKE_RE.fullmatch(line))
        parsed_lake = parse_lake_line(line)
        if parsed_lake is not None:
            holder, target, raw_claim = parsed_lake
            lakes.append(LakeRecord(
                index=len(lakes) + 1,
                after_round=len(rounds),
                holder=holder,
                target=target,
                raw_claim=raw_claim,
                claim=_claim_label(raw_claim),
                line_no=line_no,
            ))
            last_captain = None
            if not strict_lake and round_no <= 5:
                # Non-standard trailing text on lake line (e.g. glued proposal):
                # keep the lake claim like generate_cache, invalidate voting like voting_stats.
                round_invalid = True
                warnings.append(f"line {line_no}: non-standard trailing text on lake line")
            continue

        # Proposal line (possibly with 2023-style inline mission result)
        m_prop = _PROPOSAL_RE.fullmatch(line)
        if m_prop and round_no <= 5:
            team, glued, rest, inline_mission = m_prop.groups()
            tokens = ([glued] if glued else []) + rest.split()
            if len(team) < 3 or len(team) > 5:
                round_invalid = True
            pending_proposals.append((team, tokens, line_no))
            last_captain = team[0] if team else None
            if inline_mission:
                close_round(inline_mission, line_no)
            continue

        # Unrecognized line inside active game
        if round_no <= 5:
            round_invalid = True
            warnings.append(f"line {line_no}: unrecognized line")

    # Preserve any trailing proposals without a mission result (e.g., incomplete record)
    if pending_proposals:
        built_trailing: list[ProposalRecord] = []
        for attempt, (team, tokens, prop_line) in enumerate(pending_proposals, 1):
            vb = parse_vote_breakdown(team, tokens, is_forced=(attempt == 5))
            built_trailing.append(ProposalRecord(
                round_no=round_no,
                attempt=attempt,
                captain=team[0] if team else "",
                team=team,
                votes=vb,
                line_no=prop_line,
            ))
        rounds.append(RoundRecord(
            round_no=round_no,
            proposals=tuple(built_trailing),
            mission=None,
            captain=last_captain,
            valid_voting=False,
        ))
        warnings.append("trailing proposals without mission result")

    return ParsedPaipu(
        rounds=tuple(rounds),
        lakes=tuple(lakes),
        assassination=assassination,
        config=config,
        declared_outcome=declared_outcome,
        warnings=tuple(warnings),
    )


# ---------------------------------------------------------------------------
# Game DB bridge helper (pure, no player names)
# ---------------------------------------------------------------------------

def render_game_db_entry_to_text(game_obj: Mapping[str, Any], *, include_outcome: bool = False) -> str:
    """Render a ``game_db.json`` ``entry['game']`` dict into canonical paipu text."""
    rounds = game_obj.get("rounds") or []
    lakes = game_obj.get("lakes") or []
    lakes_by_after: dict[int, list[Mapping[str, Any]]] = {}
    for lk in lakes:
        after = int(lk.get("after", 0))
        lakes_by_after.setdefault(after, []).append(lk)

    lines: list[str] = []
    for round_idx, rnd in enumerate(rounds, 1):
        for prop in rnd.get("proposals") or ():
            team = str(prop.get("team", ""))
            votes = [str(v) for v in (prop.get("votes") or ()) if v]
            lines.append(" ".join((team, *votes)) if votes else team)
        mission = str(rnd.get("mission", "")).strip()
        if mission:
            lines.append(mission)
        for lk in lakes_by_after.get(round_idx, ()):
            holder = str(lk.get("holder", ""))
            target = str(lk.get("target", ""))
            claim = str(lk.get("claim", "")).strip()
            lines.append(f"{holder}>{target}" + (f" {claim}" if claim else ""))

    assassination = str(game_obj.get("assassination") or "").strip()
    if assassination:
        lines.append(f"刺客刺殺: {assassination}")
    if include_outcome:
        outcome = str(game_obj.get("outcome") or "").strip()
        if outcome:
            lines.append(f"遊戲結果: {outcome}")
    config = str(game_obj.get("config") or "").strip()
    if config:
        lines.append(config)
    return "\n".join(lines)
