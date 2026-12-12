"""Offline rehearsal of the daily stats generator and database consumer; no live access."""

from __future__ import annotations

import io
import json
import os
import stat
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock

import game_db as gd
import generate_cache as gc
import test_generate_cache as fixture


class DailyProducerTest(unittest.TestCase):
    def setUp(self) -> None:
        fixture.EndToEndTest.setUp(self)
        # Some restricted runners mount an empty /tmp/.git as a write-protection marker.
        # It is not a checkout; scope the exception strictly to this test process.
        marker = self.out.parent.parent / ".git"
        exists = Path.exists
        if marker.is_dir() and not any(marker.iterdir()):
            self.patches.append(mock.patch.object(Path, "exists", lambda p: p != marker and exists(p)))
            self.patches[-1].start()

    tearDown = fixture.EndToEndTest.tearDown
    run_main = fixture.EndToEndTest.run_main

    def set_unfinished(self, n: int) -> None:
        text = "\n".join(("123", "234", "345", "456", "567")[:n])
        row = fixture.log_row("999999", "123456", "", [], text=text + "\nTEST ONLY; never copy into evidence")
        for k in fixture.ROUND_RESULT_COLS:
            row[fixture.LOG_HEADERS.index(k)] = ""
        data = self.tabs["牌譜"]
        if data[-1][0] == row[0]:
            data[-1] = row
        else:
            data.append(row)

    def produce(self, number: int, *extra: str) -> tuple[int, str, Path, dict[str, str]]:
        p = self.out.parent / f"facts-{number}.json"
        meta = self.out.parent / f"producer-{number}.txt"
        with mock.patch.dict(os.environ, {"GITHUB_OUTPUT": str(meta)}):
            rc, log = self.run_main(*extra, "--forced-facts-output", str(p), actions=True)
        outputs = dict(s.split("=", 1) for s in meta.read_text().splitlines()) if meta.exists() else {}
        for phrase in (str(p), "TEST ONLY", *fixture.E2E_PLAYERS):
            self.assertNotIn(phrase, log)
        return rc, log, p, outputs

    def rebuild(self, p: Path, outputs: dict[str, str]) -> tuple[int, str]:
        root = self.out.parent
        records = root / "records_cache.json"
        records.write_text('{"posts":[]}', encoding="utf-8")
        with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()) as log:
            rc = gd.main(["--games", str(self.out.with_name(gc.GAMES_OUTPUT_NAME)), "--records", str(records),
                          "--snapshot", str(root / "missing-snapshot.json"), "--corrections", str(root / "missing.json"),
                          "--aliases", str(gc.ALIASES_PATH), "--sim-bank", str(root / "missing.json"),
                          "--output", str(root / "game_db.json"), "--check-report", str(root / "report.md"),
                          "--forced-facts", str(p), "--forced-facts-batch", outputs.get("forced_facts_batch", ""),
                          "--forced-facts-sha256", outputs.get("forced_facts_sha256", "")])
        return rc, log.getvalue()

    def preserved(self) -> tuple[bytes, bytes]:
        return tuple((self.out.parent / p).read_bytes() for p in ("game_db.json", "report.md"))

    def test_raw_only_change_flows_through_unchanged_daily_producer(self) -> None:
        self.set_unfinished(4)
        rc, log, a, ea = self.produce(1)
        self.assertEqual(rc, 0, log)
        self.assertEqual(ea["games_dataset"], "ok")
        self.assertFalse(json.loads(a.read_bytes())["forcedRounds"])
        self.assertEqual(stat.S_IMODE(a.stat().st_mode), 0o600)
        self.assertEqual(self.rebuild(a, ea)[0], 0)
        before = self.preserved()
        self.assertNotIn("尾派（第 5 次提議）沒有出任務", before[1].decode())
        structured = tuple(p.read_bytes() for p in (self.out, self.out.with_name(gc.GAMES_OUTPUT_NAME)))

        self.set_unfinished(5)
        rc, log, b, eb = self.produce(2)
        self.assertEqual(rc, 0, log)
        self.assertIn("not written, nothing to commit", log)
        self.assertEqual(tuple(p.read_bytes() for p in (self.out, self.out.with_name(gc.GAMES_OUTPUT_NAME))), structured)
        self.assertNotEqual(ea["forced_facts_batch"], eb["forced_facts_batch"])
        self.assertEqual(json.loads(b.read_bytes())["forcedRounds"], {"999999": [1]})
        self.assertNotIn(b"TEST ONLY", b.read_bytes())
        # Use the expected new nonce with the old correctly hashed payload, then tamper the new payload.
        stale = {**ea, "forced_facts_batch": eb["forced_facts_batch"]}
        self.assertEqual(self.rebuild(a, stale)[0], 1)
        self.assertEqual(self.preserved(), before)
        payload = b.read_bytes()
        b.write_bytes(payload + b" ")
        self.assertEqual(self.rebuild(b, eb)[0], 1)
        self.assertEqual(self.preserved(), before)
        b.write_bytes(payload)
        self.assertEqual(self.rebuild(b, eb)[0], 0)
        after = self.preserved()
        self.assertNotEqual(after, before)
        self.assertNotIn("S999999", {g["id"] for g in json.loads(after[0])["games"]})
        self.assertEqual(json.loads(after[0])["counts"]["excluded"]["FORCED_NOT_RUN"]["real"], 1)

        self.set_unfinished(4)
        rc, log, c, ec = self.produce(3)
        self.assertEqual(rc, 0, log)
        self.assertEqual(self.rebuild(c, ec)[0], 0)
        self.assertEqual(self.preserved(), before, "a removed flag must not be inherited from the prior batch")

    def test_withheld_and_guard_failure_publish_no_facts(self) -> None:
        self.set_unfinished(5)
        rc, log, a, ea = self.produce(1)
        self.assertEqual(rc, 0, log)
        self.assertEqual(self.rebuild(a, ea)[0], 0)
        before = self.preserved()
        old_dataset = self.out.with_name(gc.GAMES_OUTPUT_NAME).read_bytes()
        row = self.tabs["牌譜"][1]
        row[fixture.LOG_HEADERS.index("配置")] = "12a456"
        row[fixture.LOG_HEADERS.index("首湖")] = "7o>1"
        rc, log, b, eb = self.produce(2)
        self.assertEqual(rc, 0, log)
        self.assertEqual(eb, {"games_dataset": "withheld"})
        self.assertFalse(b.exists())
        self.assertEqual(self.out.with_name(gc.GAMES_OUTPUT_NAME).read_bytes(), old_dataset)
        self.assertEqual(self.rebuild(a, eb)[0], 1, "a previous artifact is not a fallback")
        self.assertEqual(self.preserved(), before)
        self.tabs["牌譜"] = self.tabs["牌譜"][:1]
        rc, log, b, eb = self.produce(3)
        self.assertEqual(rc, gc.EXIT_DATA, log)
        self.assertFalse(b.exists())
        self.assertFalse(eb)

    def test_missing_primary_record_column_cannot_borrow_discord_header(self) -> None:
        self.set_unfinished(5)
        col = fixture.LOG_HEADERS.index("文字記錄")
        self.tabs["牌譜"] = [[*row[:col], *row[col + 1:]] for row in self.tabs["牌譜"]]
        self.tabs[gc.DISCORD_IMPORT_TAB] = [fixture.LOG_HEADERS]
        rc, log, b, eb = self.produce(1)
        self.assertEqual(rc, 0, log)
        self.assertEqual(eb, {"games_dataset": "ok"})
        self.assertFalse(b.exists())
        self.assertIn("Fresh private evidence could not be sealed", log)

    def test_preview_and_default_leave_sidecar_unwritten(self) -> None:
        p = self.out.parent / "facts.json"
        rc, log = self.run_main("--compare", "--forced-facts-output", str(p), actions=True)
        self.assertEqual(rc, gc.EXIT_CONFIG, log)
        self.assertFalse(p.exists())
        rc, log = self.run_main(actions=True)
        self.assertEqual(rc, 0, log)
        self.assertFalse(p.exists())


if __name__ == "__main__":
    unittest.main()
