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

FIELDS = {"version", "scope", "batch", "datasetKey", "eligibleRows", "forcedRounds"}
SCOPE = "unstructured-sheet-records"
VERSION = 1


class FactsError(ValueError):
    """Fixed messages only: safe in the public job log."""


def produce(
    doc: Mapping[str, Any], primary_rows: Sequence[Sequence[str]], path: Path, *,
    eligible: set[str], sheet_game_id: Callable[[str], str], raw_forced_rounds: Callable[[str], list[int]],
) -> tuple[str, str]:
    if not primary_rows:
        raise FactsError("primary worksheet is missing")
    header = [col.strip() for col in primary_rows[0]]
    if header.count("流水號") != 1 or header.count("文字記錄") != 1:
        raise FactsError("primary worksheet source columns are missing or duplicated")
    id_col, record_col = header.index("流水號"), header.index("文字記錄")
    flags: dict[str, list[int]] = {}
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
        if rounds := raw_forced_rounds(row[record_col]):
            flags[gid] = rounds
    if seen != eligible:
        raise FactsError("an eligible record is missing from the primary worksheet")
    batch = secrets.token_hex(16)
    envelope = {"version": VERSION, "scope": SCOPE, "batch": batch, "datasetKey": doc["key"],
                "eligibleRows": len(eligible), "forcedRounds": flags}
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
) -> dict[str, list[int]]:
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
    return flags
