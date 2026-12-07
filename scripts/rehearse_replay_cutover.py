"""Offline, opt-in stage-and-seal rehearsal. Never changes a repository or publishes."""

from __future__ import annotations

import argparse
import contextlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
from collections import Counter, defaultdict
from pathlib import Path
from typing import Callable, Sequence

ROOT = Path(__file__).resolve().parents[1]
REQUIRED = ("games_cache.json", "records_cache.json", "game_db_corrections.json")
OPTIONAL = ("sheets_cache.json", "sim_bank.json", "player_aliases.json")
MEMBERS = {
    "game_db.json": "packages/server/game_db.json",
    "game_db_report.md": "docs/data/game_db_report.md",
    "problem_games.json": "docs/data/problem_games.json",
}


class Refused(Exception):
    """Only fixed, payload-free messages may be posted by a rehearsal."""


def run_command(args: Sequence[str], modules: Path) -> int:
    # The public CLI uses --srv for data. Import the implementation from the pinned
    # checkout, not from that staging directory or an inherited PYTHONPATH.
    env = dict(os.environ, PYTHONPATH=str(modules), PYTHONDONTWRITEBYTECODE="1")
    # Child logs are quarantined, even if unexpected parser failures print data.
    return subprocess.run(args, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False).returncode


def _private_key(value) -> bool:
    if isinstance(value, list):
        return any(_private_key(item) for item in value)
    return isinstance(value, dict) and (
        bool(value.keys() & {"raw", "names", "namesRaw", "text_record", "forcedRounds", "stuckRounds"})
        or any(_private_key(item) for item in value.values())
    )


def preflight(staging: Path, source_sha: str) -> dict[str, bytes]:
    """Check the complete candidate; return these exact bytes for sealing."""
    try:
        payload = {name: (staging / name).read_bytes() for name in MEMBERS}
        db = json.loads(payload["game_db.json"])
        public = json.loads(payload["problem_games.json"])
        report = payload["game_db_report.md"].decode("utf-8")
        games, counts = db["games"], db["counts"]
        if (db["format"] != "avalon-game-db" or db["version"] != 1
                or not isinstance(games, list) or counts["games"] != len(games)
                or len({g["id"] for g in games}) != len(games)):
            raise Refused("database preflight failed")
        statuses: dict[str, Counter] = defaultdict(Counter)
        for game in games:
            statuses["external" if game.get("external") else game["kind"]][game["status"]] += 1
        if (counts["byStatus"] != statuses
                or counts["byKind"] != {kind: sum(group.values()) for kind, group in statuses.items()}):
            raise Refused("database status counts disagree")
        if (public["format"] != "public-problem-games" or public["version"] != 1
                or public["dbVersion"] != source_sha or not isinstance(public["records"], dict)
                or not isinstance(public["games"], list) or _private_key(public)):
            raise Refused("public list schema or privacy preflight failed")
        public_games = public["games"]
        if len({g["id"] for g in public_games}) != len(public_games):
            raise Refused("public list contains duplicate game IDs")
        db_ids = {g["id"] for g in games}
        excluded = [g for g in public_games if g["group"] == "excluded"]
        if any(g["id"] in db_ids for g in excluded) or any(
            g["id"] not in db_ids for g in public_games if g["group"] != "excluded"
        ):
            raise Refused("public list and database disagree on game inclusion")
        by_rule = Counter(rule for g in excluded for rule in g["rules"])
        expected = {rule: sum(kinds.values()) for rule, kinds in counts["excluded"].items() if kinds}
        if by_rule != expected:
            raise Refused("public list and database disagree on exclusion counts")
        if (not report.startswith("# 牌譜總庫：檢查報告\n")
                or f"\n多個來源合成一局的：{counts['merged']} 局。\n" not in report
                or f"\n## 錯誤局：不記錄（{len(excluded)}）\n" not in report):
            raise Refused("report and database disagree")
        return payload
    except Refused:
        raise
    except (OSError, ValueError, TypeError, KeyError, AttributeError):
        raise Refused("staged output is missing or unreadable") from None


def _seal(payload: dict[str, bytes], output: Path) -> None:
    fd, name = tempfile.mkstemp(prefix=".replay-packet-", dir=output.parent)
    intermediate = Path(name)
    try:
        with os.fdopen(fd, "wb") as f:
            with tarfile.open(fileobj=f, mode="w") as archive:
                for name, target in MEMBERS.items():
                    item = tarfile.TarInfo(target)
                    item.size = len(payload[name])
                    item.mode = 0o644
                    archive.addfile(item, io.BytesIO(payload[name]))
            f.flush()
            os.fsync(f.fileno())
        # One atomic, no-clobber operation. No source outputs are replaced by this script.
        os.link(intermediate, output)
    finally:
        # Private inputs are already gone. Any duplicate temporary file here would
        # contain only the validated three-file bundle, never the inputs or proof.
        with contextlib.suppress(OSError):
            intermediate.unlink()


def rehearse(repo: Path, server: Path, output: Path, proof: Path, *, batch: str, digest: str,
             source_sha: str, dataset_status: str, opt_in: bool,
             execute: Callable[[Sequence[str], Path], int] = run_command) -> None:
    if not opt_in or dataset_status != "ok":
        raise Refused("requires explicit rehearsal opt-in and an accepted current dataset")
    if (not re.fullmatch(r"[0-9a-f]{40}", source_sha)
            or not re.fullmatch(r"[0-9a-f]{32}", batch) or not re.fullmatch(r"[0-9a-f]{64}", digest)):
        raise Refused("producer status or attestations are incomplete")
    destination = output.parent.resolve() / output.name
    if (not destination.parent.is_dir() or os.path.lexists(destination)
            or destination.is_relative_to(repo.resolve()) or destination.is_relative_to(server.resolve())):
        raise Refused("use a new bundle path outside the source directories")
    try:
        with tempfile.TemporaryDirectory(prefix=".replay-cutover-", dir=destination.parent) as td:
            stage = Path(td)
            for name in REQUIRED + OPTIONAL:
                root_input = server / name
                if name in REQUIRED or root_input.exists():
                    shutil.copyfile(root_input, stage / name)
            sealed_proof = stage / "proof.json"
            shutil.copyfile(proof, sealed_proof)
            flags = ["--forced-facts", str(sealed_proof), "--forced-facts-batch", batch, "--forced-facts-sha256", digest]
            modules = repo / "packages/server"
            db_rc = execute([
                sys.executable, str(repo / "packages/server/game_db.py"), "--games", str(stage / "games_cache.json"),
                "--records", str(stage / "records_cache.json"), "--snapshot", str(stage / "sheets_cache.json"),
                "--aliases", str(stage / "player_aliases.json"), "--sim-bank", str(stage / "sim_bank.json"),
                "--corrections", str(stage / "game_db_corrections.json"), "--output", str(stage / "game_db.json"),
                "--check-report", str(stage / "game_db_report.md"), *flags,
            ], modules)
            if db_rc:
                raise Refused("database/report generation failed")
            if execute([
                sys.executable, str(repo / "scripts/public_problem_games.py"), "--srv", str(stage), "--sha", source_sha,
                "--out", str(stage / "problem_games.json"), *flags,
            ], modules):
                raise Refused("public list generation failed")
            payload = preflight(stage, source_sha)
        _seal(payload, destination)  # private inputs were removed before exposing the candidate
    except OSError:
        raise Refused("could not stage inputs or seal the candidate; no replacement attempted") from None


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--rehearse-same-batch", action="store_true")
    p.add_argument("--server", type=Path, default=ROOT / "packages/server")
    p.add_argument("--bundle", type=Path, required=True, help="new local archive path outside the source tree")
    p.add_argument("--forced-facts", type=Path, required=True)
    p.add_argument("--forced-facts-batch", required=True)
    p.add_argument("--forced-facts-sha256", required=True)
    p.add_argument("--source-sha", required=True)
    p.add_argument("--dataset-status", required=True)
    a = p.parse_args(argv)
    try:
        rehearse(ROOT, a.server, a.bundle, a.forced_facts, batch=a.forced_facts_batch, digest=a.forced_facts_sha256,
                 source_sha=a.source_sha, dataset_status=a.dataset_status, opt_in=a.rehearse_same_batch)
    except Refused as exc:
        print(f"Replay cutover rehearsal refused: {exc}", file=sys.stderr)
        return 1
    print("Replay cutover rehearsal passed: sealed 3 outputs; source files untouched.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
