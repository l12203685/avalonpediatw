"""Runner-private evidence for the game database, paired with one successful stats refresh."""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import secrets
import tempfile
from pathlib import Path
from typing import Any, Callable, Mapping, Sequence

FIELDS = {"version", "scope", "batch", "datasetKey", "eligibleRows", "forcedRounds", "stuckRounds"}
SCOPE = "unstructured-sheet-records"
VERSION = 2
# A proposal line contains at least three characters plus a line break; a Sheet cell is at most 50,000 characters.
MAX_PROPOSALS = 12_500


class FactsError(ValueError):
    """Fixed messages only: safe in the public job log."""


def produce(
    doc: Mapping[str, Any], primary_rows: Sequence[Sequence[str]], path: Path, *,
    eligible: set[str], sheet_game_id: Callable[[str], str],
    raw_sheet_facts: Callable[[str], tuple[list[int], list[int] | None]],
) -> tuple[str, str]:
    if not primary_rows:
        raise FactsError("primary worksheet is missing")
    header = [col.strip() for col in primary_rows[0]]
    if header.count("流水號") != 1 or header.count("文字記錄") != 1:
        raise FactsError("primary worksheet source columns are missing or duplicated")
    id_col, record_col = header.index("流水號"), header.index("文字記錄")
    flags: dict[str, list[int]] = {}
    stuck: dict[str, list[int]] = {}
    seen: set[str] = set()
    for row in primary_rows[1:]:
        if len(row) <= id_col or not (raw_id := row[id_col].strip()):
            continue
        gid = sheet_game_id(raw_id)
        if gid not in eligible:
            continue
        if gid in seen or len(row) <= record_col:
            raise FactsError("an eligible row is duplicated or lacks its record cell")
        seen.add(gid)
        rounds, suspect = raw_sheet_facts(row[record_col])
        if rounds:
            flags[gid] = rounds
        elif suspect is not None:
            stuck[gid] = suspect
    if seen != eligible:
        raise FactsError("an eligible record is missing from the primary worksheet")
    batch = secrets.token_hex(16)
    envelope = {"version": VERSION, "scope": SCOPE, "batch": batch, "datasetKey": doc["key"],
                "eligibleRows": len(eligible), "forcedRounds": flags, "stuckRounds": stuck}
    payload = (json.dumps(envelope, sort_keys=True, separators=(",", ":")) + "\n").encode("ascii")
    fd, tmp = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(payload)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    finally:
        Path(tmp).unlink(missing_ok=True)
    return batch, hashlib.sha256(payload).hexdigest()


def consume(
    doc: Mapping[str, Any], path: Path, *, eligible: set[str], batch: str, digest: str, rounds_count: int,
    forced_attempt: int, max_mission_size: int,
) -> tuple[dict[str, list[int]], dict[str, list[int]]]:
    if not re.fullmatch(r"[0-9a-f]{32}", batch) or not re.fullmatch(r"[0-9a-f]{64}", digest):
        raise FactsError("missing or malformed producer attestations")
    payload = path.read_bytes()
    if not hmac.compare_digest(hashlib.sha256(payload).hexdigest(), digest):
        raise FactsError("artifact digest does not match the producer")
    try:
        data = json.loads(payload)
    except (UnicodeError, ValueError):
        raise FactsError("artifact cannot be decoded") from None
    if (not isinstance(data, dict) or set(data) != FIELDS
            or type(data["version"]) is not int or data["version"] != VERSION
            or data["scope"] != SCOPE or data["batch"] != batch
            or data["datasetKey"] != doc["key"]
            or type(data["eligibleRows"]) is not int or data["eligibleRows"] != len(eligible)):
        raise FactsError("artifact does not match this version, scope, batch or dataset")
    flags = data["forcedRounds"]
    if not isinstance(flags, dict) or flags.keys() - eligible:
        raise FactsError("artifact includes an ineligible game")
    for rounds in flags.values():
        if (not isinstance(rounds, list) or not rounds
                or any(type(n) is not int or not 1 <= n <= rounds_count for n in rounds)
                or rounds != sorted(set(rounds))):
            raise FactsError("artifact contains invalid round numbers")
    stuck = data["stuckRounds"]
    if not isinstance(stuck, dict) or stuck.keys() - eligible or stuck.keys() & flags.keys():
        raise FactsError("artifact has ineligible or conflicting suspected stuck records")
    for values in stuck.values():
        if not isinstance(values, list) or len(values) != 4 or any(type(n) is not int for n in values):
            raise FactsError("artifact has malformed suspected stuck counts")
        r, proposals, size, total = values
        if not (1 <= r < rounds_count and forced_attempt < proposals <= MAX_PROPOSALS
                and 1 <= size <= max_mission_size and r <= total <= rounds_count):
            raise FactsError("artifact has out-of-range suspected stuck counts")
    return flags, stuck
