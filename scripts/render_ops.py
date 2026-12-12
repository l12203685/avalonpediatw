#!/usr/bin/env python3
"""Operate the Render service behind 阿瓦隆百科 from GitHub Actions (render-ops.yml).

Edward [20261010] chose to hand Render to automation via a Render API key kept as
the GitHub secret RENDER_API_KEY, so nobody has to click through the dashboard.
The key can control the whole Render account, so this script deliberately does
very little:

  * it only ever touches the service named TARGET_NAME (default avalon-server-z6c0)
    and, for `suspend`, the stale duplicate named DUPLICATE_NAME (default avalonpediatw);
  * it never prints an environment-variable value. Every secret-looking value it
    handles is masked with ::add-mask:: first (see looks_like_secret; plain values
    such as "true" or "production" are not, so they stay readable elsewhere in the
    log), and outputs show keys, "set"/"missing" and shortened ids only.

Actions
  status   read-only: services, latest deploys, which env keys the target has,
           which bot secrets exist in GitHub, and which LINE groups wrote to the bot.
  apply    idempotent: copy bot secrets from GitHub secrets (only when they differ),
           copy the optional chat-export secret when present (the Google service-account
           JSON → GOOGLE_SERVICE_ACCOUNT_JSON), fill LOBBY_MIRROR_LINE_GROUP_ID from the
           "[LINE] event from group" log line when unset, delete retired keys (including
           ANTHROPIC_API_KEY of the removed paid digest; dormant keys such as
           GITHUB_ACCOUNTS_TOKEN are left alone), optionally rotate JWT_SECRET/ADMIN_SECRET,
           optionally suspend the duplicate, then deploy if anything changed and wait.
  logs     read-only: for a time window (--since/--until, ISO 8601 UTC), the service events
           (deploy started/ended, instance failed with exit code or out of memory, restarts) and
           the app log lines that look like errors, stack frames or process lifecycle. Every other
           line is dropped, and what is kept is scrubbed (quoted text, CJK runs, e-mail addresses
           and secret-looking tokens replaced) so no chat text, player name or secret reaches the
           job log. Used to find out why the server restarted.
  setenv   change ONE non-secret feature switch on the target (--key NAME --value VALUE, or
           --unset to delete it), then deploy unless --no-deploy. Only keys in SETENV_ALLOWLIST
           are accepted and any name containing KEY/TOKEN/SECRET/PASSWORD/CREDENTIAL/PRIVATE/
           AUTH/DSN/URL is refused even if listed. Uses the single-variable endpoint (never PUTs
           the whole list) and prints only that switch's old -> new value.
  check-image     read-only: is the target already an image-backed service pulling IMAGE_REPO
           (ghcr.io/l12203685/avalon-server)? Prints 「服務尚未切換」 when not and writes
           switched=true|false to $GITHUB_OUTPUT; exit 0 either way (build-server-image.yml uses it
           so a merge before the owner switches the source still ends green).
  deploy-image    --sha <40-hex commit>: deploy IMAGE_REPO:<sha> (the tag build-server-image.yml
           pushes), wait until live, then poll <service url>/api/version until it reports sha[:12]
           (the image bakes BUILD_HASH in; Dockerfile.server). Refused on a git-backed service.
           Also the rollback: run it with the last good sha — no build, no pipeline minutes.
  autodeploy-off  PATCH the target's autoDeployTrigger to "off" (stops the git auto-deploy that
           only burns pipeline minutes once they run out; an image-backed service has none).

Restarts by apply/setenv go through deploy_body(): a git-backed service redeploys with
clearCache=do_not_clear (a build option); an image-backed one redeploys the image of its latest
live deploy (so a rollback sticks), else IMAGE_REPO:main, and never sends clearCache.

Stdlib only. RENDER_API_BASE overrides the API URL (tests run against a fake server).
"""
from __future__ import annotations

import argparse
import json
import os
import re
import secrets
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

API_BASE = os.environ.get("RENDER_API_BASE", "https://api.render.com/v1").rstrip("/")
TARGET_NAME = os.environ.get("RENDER_TARGET_SERVICE", "avalon-server-z6c0")
DUPLICATE_NAME = os.environ.get("RENDER_DUPLICATE_SERVICE", "avalonpediatw")
# The prebuilt server image (build-server-image.yml pushes :<commit sha> and :main to GHCR).
IMAGE_REPO = os.environ.get("RENDER_IMAGE_REPO", "ghcr.io/l12203685/avalon-server").strip().lower()
EXPECTED_HEALTH_PATH = "/health"
SHA_RE = re.compile(r"^[0-9a-f]{40}$")

# Copied from GitHub secrets of the same name when set there.
BOT_SECRET_KEYS = (
    "DISCORD_BOT_TOKEN",
    "LINE_BOT_CHANNEL_ACCESS_TOKEN",
    "LINE_BOT_CHANNEL_SECRET",
    "LOBBY_MIRROR_LINE_GROUP_ID",
)
# Optional secret of the weekly chat-log export (2026-10-13, docs/COMMUNITY_FEEDBACK.md):
# Render key -> GitHub secrets to copy it from, first non-empty wins. Copied only when present;
# without the service-account JSON the export stays off (nothing is written to the sheet).
OPTIONAL_SECRET_SOURCES: dict[str, tuple[str, ...]] = {
    "GOOGLE_SERVICE_ACCOUNT_JSON": ("AVALON_STATS_SHEETS_CREDENTIALS_JSON", "GOOGLE_SHEETS_CREDENTIALS_JSON"),
}
OPTIONAL_SECRET_KEYS = tuple(OPTIONAL_SECRET_SOURCES)
# Every GitHub secret the workflow hands over as GH_<name>.
GITHUB_SECRET_NAMES = BOT_SECRET_KEYS + tuple(
    dict.fromkeys(name for names in OPTIONAL_SECRET_SOURCES.values() for name in names))
# Features retired with website login / on-site games (2026-10-09/10), and the paid weekly
# community digest (2026-10-13: replaced by the free chat-log export, no Anthropic API any more).
# COMMUNITY_DIGEST_SHEET_ID is that digest's sheet: still read by the chat export as an old
# name, it would override the owner's choice of the 阿瓦隆百科 sheet (2026-10-13) — removed.
# (Its _SOURCE / _EXCLUDE_CHANNEL_IDS siblings are NOT retired: an exclusion must never vanish.)
RETIRED_KEYS = ("GITHUB_RECORDS_TOKEN", "ANTHROPIC_API_KEY", "COMMUNITY_DIGEST_SHEET_ID")
# Dormant, not retired (owner ruling, Issue #306, 2026-12-02: 「暫不設定 Render 的 GITHUB_ACCOUNTS_TOKEN／REPO，
# 等相關功能重新啟用時再處理」). Nobody sets it now — sim state and saves live in the private sheet — but
# 每日小觀念's state file, the private knight/quiz stores and the account store still read it, so the
# owner may set it again when one of those reopens. `apply` must not delete it then; `status` only reports it.
DORMANT_KEYS = ("GITHUB_ACCOUNTS_TOKEN",)
ROTATE_KEYS = ("JWT_SECRET", "ADMIN_SECRET")
REQUIRED_KEYS = ("JWT_SECRET",) + BOT_SECRET_KEYS

# `setenv`: the only keys the maintainer bot may change (all read in packages/server/src; non-secret
# on/off switches, modes and numeric tuning). Values are re-checked by SETENV_VALUE_RE.
SETENV_ALLOWLIST: dict[str, str] = {
    "SELFPLAY_ENABLED": "background self-play scheduler on/off (false = stop it; the restart-loop stopgap)",
    "SELFPLAY_GAMES_PER_BATCH": "self-play games per batch (1-20)",
    "SELFPLAY_STARTUP_DELAY_MS": "self-play wait after boot before the first batch, ms",
    "SELFPLAY_INTER_GAME_DELAY_MS": "self-play pause between games, ms",
    "SELFPLAY_BATCH_COOLDOWN_MS": "self-play pause between batches, ms",
    "SELFPLAY_YIELD_RETRY_MS": "self-play retry wait when it yields to live games, ms",
    "SELFPLAY_MEMORY_COOLDOWN_MS": "self-play wait when memory is above the cap, ms",
    "SELFPLAY_QUOTA_RETRY_MS": "self-play retry wait when the storage quota is hit, ms",
    "SELFPLAY_BACKOFF_BASE_MS": "self-play error backoff start, ms",
    "SELFPLAY_BACKOFF_MAX_MS": "self-play error backoff ceiling, ms",
    "SELFPLAY_MAX_RSS_MB": "self-play pauses above this process memory, MB",
    "SELFPLAY_MAX_HEAP_PCT": "self-play pauses when the V8 heap is this full, percent of its limit (30-95, default 70)",
    "MY_KNIGHT_SELF_MAX_HEAP_PCT": "same threshold for the my-knight self-games loop (30-95, default SELFPLAY_MAX_HEAP_PCT)",
    "SELFPLAY_MAX_GAMES_PER_HOUR": "self-play hourly game cap",
    "SELFPLAY_MAX_GAMES_PER_DAY": "self-play daily game cap",
    "AI_CORPUS_MAX_MEMORY_RECORDS": "AI learning corpus: records kept in memory",
    "AI_CORPUS_MAX_WRITES_PER_HOUR": "AI learning corpus: storage writes per hour cap",
    "AI_CORPUS_MAX_WRITES_PER_DAY": "AI learning corpus: storage writes per day cap",
    "AVALON_USE_SMART_LAKE": "AI lake-lady policy (0 = old behaviour)",
    "AVALON_EVIL_LAKE_BRING_FRIEND": "evil AI lake-lady bring-a-friend rule (0 = off)",
    "USE_EV_ACTION_PRIORS": "AI expected-value action priors on/off",
    "USE_HISTORICAL_PRIOR": "AI historical-game priors on/off (default on)",
    "MIRROR_BOT_REPLIES": "mirror bot replies into the lobby chat mirror (false = off)",
    "CHAT_MIRROR_USE_LEGACY_FORMAT": "chat mirror message format (true = legacy)",
    "STATS_LEADERBOARD_CHART": "/排行 answers with a chart (false/0/off/no = text only)",
    "FEEDBACK_COMMAND_ENABLED": "feedback chat command on/off",
    "LINE_BOT_COMMANDS_ENABLED": "LINE bot chat commands on/off",
    "LINE_STATS_COMMANDS_ENABLED": "LINE stats chat commands on/off",
    "SIM_COMMANDS_ENABLED": "simulation chat commands on/off",
}
# Refused outright, whatever SETENV_ALLOWLIST says.
SETENV_DENY_RE = re.compile(r"KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|PRIVATE|AUTH|DSN|URL", re.IGNORECASE)
SETENV_VALUE_RE = re.compile(r"^[A-Za-z0-9_.,:-]{1,64}$")

GROUP_ID_RE = re.compile(r"event from group (C[0-9a-f]{32})")
LIVE, FAILED = "live", ("build_failed", "update_failed", "canceled", "pre_deploy_failed", "deactivated")


class OpsError(Exception):
    pass


# What gets ::add-mask::'d. GitHub masks the exact string everywhere in the log afterwards, so
# masking plain values ("true", "production", "3000") blanks out ordinary output too (the bots
# status JSON showed *** for true/false). Only secret-looking values are masked: a known token
# prefix, 32+ characters of anything, 16+ with letters and digits mixed, or base64-ish with
# + / = in it. The two service names are never masked (they head most output lines).
_TOKEN_PREFIX_RE = re.compile(r"^(?:rnd_|gh[pousr]_|github_pat_|xox[abp]-|sk-|AIza|ya29\.|Bearer\s)", re.IGNORECASE)
_BASE64ISH_RE = re.compile(r"^[A-Za-z0-9+/=_.-]{16,}$")
_HAS_LETTER_RE, _HAS_DIGIT_RE = re.compile(r"[A-Za-z]"), re.compile(r"[0-9]")
_NEVER_MASK = frozenset({TARGET_NAME, DUPLICATE_NAME})


_URL_RE = re.compile(r"^(?:https?://|wss?://)[^\s]+$", re.IGNORECASE)


def looks_like_secret(value: str) -> bool:
    v = value.strip()
    if not v or v in _NEVER_MASK:
        return False
    # URLs (CORS_ORIGIN, WEB_BASE_URL, RENDER_EXTERNAL_URL, ...) are not secrets; masking them
    # would blank the service url in the status output as well.
    if _URL_RE.match(v) and "@" not in v:
        return False
    if _TOKEN_PREFIX_RE.match(v) or len(v) >= 32:
        return True
    if len(v) >= 16 and _HAS_LETTER_RE.search(v) and _HAS_DIGIT_RE.search(v):
        return True
    return bool(len(v) >= 16 and _BASE64ISH_RE.match(v) and any(c in v for c in "+/="))


def mask(value: str | None) -> None:
    """::add-mask:: each secret-looking line of `value` (a multi-line value, e.g. a PEM key, is
    masked line by line: GitHub reads one command per line)."""
    for line in (value or "").splitlines():
        if looks_like_secret(line):
            print(f"::add-mask::{line}", flush=True)


def short(value: str) -> str:
    return value if len(value) <= 10 else f"{value[:5]}…{value[-4:]}"


class Render:
    def __init__(self, api_key: str, base: str | None = None, sleep: Callable[[float], None] = time.sleep):
        self.api_key = api_key
        # RENDER_API_BASE is read here (not only at import) so a test can point main() at a fake server.
        self.base = (base or os.environ.get("RENDER_API_BASE") or API_BASE).rstrip("/")
        self.sleep = sleep

    def call(self, method: str, path: str, query: dict[str, Any] | None = None, body: Any = None,
             reveal_error: bool = False) -> Any:
        """reveal_error: show the error body even though a body was sent (only for bodies with no secret)."""
        url = self.base + path
        if query:
            url += "?" + urllib.parse.urlencode(query, doseq=True)
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(url, data=data, method=method, headers={
            "Authorization": f"Bearer {self.api_key}",
            "Accept": "application/json",
            **({"Content-Type": "application/json"} if data is not None else {}),
        })
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                raw = resp.read()
        except urllib.error.HTTPError as exc:
            # A response to a request that carried a value (PUT env-var) may echo it: withhold it.
            detail = "(response withheld: the request carried a value)" if data is not None and not reveal_error \
                else exc.read()[:300].decode(errors="replace")
            hint = " (RENDER_API_KEY wrong or revoked?)" if exc.code in (401, 403) else ""
            raise OpsError(f"Render API {method} {path} -> HTTP {exc.code}{hint}: {detail}") from None
        return json.loads(raw) if raw.strip() else None

    def services(self) -> list[dict]:
        return [row["service"] for row in self.call("GET", "/services", {"limit": 100}) or []]

    def env_vars(self, service_id: str) -> dict[str, str]:
        rows = self.call("GET", f"/services/{service_id}/env-vars", {"limit": 100}) or []
        env = {row["envVar"]["key"]: row["envVar"].get("value") or "" for row in rows}
        for value in env.values():
            mask(value)
        return env

    def put_env(self, service_id: str, key: str, value: str) -> None:
        mask(value)
        self.call("PUT", f"/services/{service_id}/env-vars/{urllib.parse.quote(key)}", body={"value": value})

    def get_env(self, service_id: str, key: str) -> str | None:
        """Value of one variable (single-variable endpoint), None when it does not exist."""
        try:
            row = self.call("GET", f"/services/{service_id}/env-vars/{urllib.parse.quote(key)}")
        except OpsError as exc:
            if "HTTP 404" in str(exc):
                return None
            raise
        return str((row or {}).get("value") or "")

    def delete_env(self, service_id: str, key: str) -> None:
        self.call("DELETE", f"/services/{service_id}/env-vars/{urllib.parse.quote(key)}")

    def deploys(self, service_id: str, limit: int = 3) -> list[dict]:
        return [row["deploy"] for row in self.call("GET", f"/services/{service_id}/deploys", {"limit": limit}) or []]

    def deploy(self, service_id: str, body: dict | None = None) -> dict:
        """Start a deploy. `body` comes from deploy_body() (git: clearCache; image: imageUrl)."""
        # Deploy bodies never carry a secret (clearCache / imageUrl), so a refusal is shown in full.
        return self.call("POST", f"/services/{service_id}/deploys",
                         body=body if body is not None else {"clearCache": "do_not_clear"}, reveal_error=True) or {}

    def set_auto_deploy_trigger(self, service_id: str, trigger: str) -> dict:
        # `autoDeploy` is deprecated in the API; autoDeployTrigger is commit | checksPass | off.
        return self.call("PATCH", f"/services/{service_id}", body={"autoDeployTrigger": trigger},
                         reveal_error=True) or {}

    def blueprint_of(self, service_id: str) -> str | None:
        """Name (and short id) of the Blueprint that manages the service, None when none does.
        Read-only; raises OpsError when the blueprint API is not readable."""
        for row in self.call("GET", "/blueprints", {"limit": 100}) or []:
            bp = (row.get("blueprint") or row) if isinstance(row, dict) else {}
            if not bp.get("id"):
                continue
            detail = self.call("GET", f"/blueprints/{bp['id']}") or {}
            resources = detail.get("resources") or []
            if any(isinstance(r, dict) and r.get("id") == service_id for r in resources):
                return f"{bp.get('name') or detail.get('name') or '-'} ({short(str(bp['id']))})"
        return None

    def suspend(self, service_id: str) -> None:
        self.call("POST", f"/services/{service_id}/suspend")

    def line_group_ids(self, service: dict, days: int = 6) -> list[str]:
        now = datetime.now(timezone.utc)
        query = {
            "ownerId": service["ownerId"], "resource": [service["id"]], "text": ["event from group"],
            "startTime": (now - timedelta(days=days)).isoformat(), "endTime": now.isoformat(),
            "direction": "backward", "limit": 100,
        }
        found: list[str] = []
        for entry in (self.call("GET", "/logs", query) or {}).get("logs", []):
            for gid in GROUP_ID_RE.findall(entry.get("message", "")):
                if gid not in found:
                    found.append(gid)
        return found

    def logs(self, service: dict, start: datetime, end: datetime, max_pages: int = 40) -> list[dict]:
        """App log entries of `service` between start and end, oldest first (pages of 100)."""
        out: list[dict] = []
        query: dict[str, Any] = {
            "ownerId": service["ownerId"], "resource": [service["id"]], "type": ["app"],
            "startTime": _ts(start), "endTime": _ts(end), "direction": "forward", "limit": 100,
        }
        for _ in range(max_pages):
            page = self.call("GET", "/logs", query) or {}
            out.extend(page.get("logs") or [])
            if not page.get("hasMore") or not page.get("nextStartTime"):
                break
            query = dict(query, startTime=page["nextStartTime"], endTime=page.get("nextEndTime") or query["endTime"])
        return out

    def events(self, service_id: str, start: datetime, end: datetime) -> list[dict]:
        """Service events (deploy, instance failed, restarts) between start and end."""
        rows = self.call("GET", f"/services/{service_id}/events", {
            "startTime": _ts(start), "endTime": _ts(end), "limit": 100}) or []
        return [row.get("event") or row for row in rows if isinstance(row, dict)]

    def memory(self, service_id: str, start: datetime, end: datetime) -> list[dict]:
        """Memory usage series (bytes) of the service's instances, one point a minute."""
        rows = self.call("GET", "/metrics/memory", {
            "resource": service_id, "startTime": _ts(start), "endTime": _ts(end), "resolutionSeconds": 60}) or []
        return [r for r in rows if isinstance(r, dict)] if isinstance(rows, list) else []

    def wait_for(self, service_id: str, deploy_id: str, timeout_s: int = 900, every_s: int = 15) -> str:
        waited = 0
        while True:
            status = next((d.get("status", "") for d in self.deploys(service_id, 5) if d.get("id") == deploy_id), "")
            if status == LIVE or status in FAILED:
                return status
            if waited >= timeout_s:
                return status or "unknown"
            self.sleep(every_s)
            waited += every_s


def find(services: list[dict], name: str) -> dict | None:
    matches = [s for s in services if s.get("name") == name]
    if len(matches) > 1:
        raise OpsError(f"{len(matches)} Render services are named {name!r}; refusing to guess")
    return matches[0] if matches else None


def describe(service: dict) -> str:
    details = service.get("serviceDetails") or {}
    return (f"{service.get('name')} ({service.get('id')}) type={service.get('type')} "
            f"suspended={service.get('suspended')} url={details.get('url', '-')}")


def image_path(service: dict) -> str:
    """The image an image-backed service pulls ('' for a git-backed one). The API puts it at the
    top level (imagePath); older shapes nest it under serviceDetails / image."""
    details = service.get("serviceDetails") or {}
    for value in (service.get("imagePath"), details.get("imagePath"),
                  (service.get("image") or {}).get("imagePath") if isinstance(service.get("image"), dict) else None,
                  (details.get("image") or {}).get("imagePath") if isinstance(details.get("image"), dict) else None):
        if value:
            return str(value).strip()
    return ""


def image_repo(ref: str) -> str:
    """'ghcr.io/x/y:tag' / 'ghcr.io/x/y@sha256:…' -> 'ghcr.io/x/y' (lower case)."""
    ref = ref.strip().lower().split("@", 1)[0]
    slash, colon = ref.rfind("/"), ref.rfind(":")
    return ref[:colon] if colon > slash else ref


def is_image_backed(service: dict) -> bool:
    """serviceDetails.runtime / env decide when Render reports them (a service switched back to git
    may keep a stale imagePath); imagePath is only the fallback when neither field is there."""
    details = service.get("serviceDetails") or {}
    kinds = [details.get(k) for k in ("runtime", "env") if details.get(k)]
    if kinds:
        return "image" in kinds
    return bool(image_path(service))


def pulls_our_image(service: dict) -> bool:
    return is_image_backed(service) and image_repo(image_path(service)) == IMAGE_REPO


def deploy_body(api: Render, service: dict) -> dict:
    """POST /deploys body for a restart by apply/setenv.

    Git-backed: clearCache=do_not_clear (a build option). Image-backed: no clearCache; redeploy the
    image of the latest live deploy when it is ours (a rollback via deploy-image stays put), else
    IMAGE_REPO:main. An image-backed service pulling some other image gets {} (its own image)."""
    if not is_image_backed(service):
        return {"clearCache": "do_not_clear"}
    if not pulls_our_image(service):
        return {}
    for d in api.deploys(service["id"], 10):
        if d.get("status") != LIVE:
            continue
        ref = str((d.get("image") or {}).get("ref") or "") if isinstance(d.get("image"), dict) else ""
        if ref and image_repo(ref) == IMAGE_REPO:
            return {"imageUrl": ref}
        break
    return {"imageUrl": f"{IMAGE_REPO}:main"}


def source_lines(api: Render, service: dict, env: dict[str, str]) -> list[str]:
    """What `status` says about where the target's code comes from (no values of env vars)."""
    details = service.get("serviceDetails") or {}
    out: list[str] = []
    if is_image_backed(service):
        path = image_path(service) or "-"
        match = "matches" if pulls_our_image(service) else f"does NOT match {IMAGE_REPO}"
        out.append(f"  source: image {path} ({match})")
    else:
        out.append(f"  source: git repo={service.get('repo') or '-'} branch={service.get('branch') or '-'} "
                   f"runtime={details.get('runtime') or details.get('env') or '-'} "
                   f"(not switched to {IMAGE_REPO} yet)")
    out.append(f"  autodeploy: autoDeployTrigger={service.get('autoDeployTrigger') or '-'} "
               f"autoDeploy={service.get('autoDeploy') or '-'}")
    health = details.get("healthCheckPath")
    note = "" if health == EXPECTED_HEALTH_PATH else f"  <- expected {EXPECTED_HEALTH_PATH}"
    out.append(f"  healthCheckPath: {health or '-'}{note}  region={details.get('region') or '-'} "
               f"plan={details.get('plan') or '-'}")
    try:
        bp = api.blueprint_of(service["id"])
        out.append(f"  blueprint: managed by {bp} — unlink it in the dashboard before switching the source"
                   if bp else "  blueprint: not managed by any Blueprint")
    except OpsError as exc:
        out.append(f"  blueprint: unknown ({exc})")
    if "BUILD_HASH" in env:
        out.append("  BUILD_HASH: set on Render — it overrides the image's baked-in value, /api/version "
                   "would never match a deployed sha; delete it")
    else:
        out.append("  BUILD_HASH: not set on Render (the image's value is used)")
    return out


def status(api: Render, github_env: dict[str, str]) -> int:
    services = api.services()
    print(f"Render services visible to the key: {len(services)}")
    for s in services:
        print("  " + describe(s))
    target = find(services, TARGET_NAME)
    if not target:
        raise OpsError(f"no Render service named {TARGET_NAME!r}")
    for d in api.deploys(target["id"]):
        commit = (d.get("commit") or {}).get("id", "")[:7]
        image = (d.get("image") or {}).get("ref", "") if isinstance(d.get("image"), dict) else ""
        print(f"deploy {d.get('id')} {d.get('status')} commit={commit or '-'}"
              + (f" image={image}" if image else "") + f" created={d.get('createdAt')}")
    env = api.env_vars(target["id"])
    print(f"{TARGET_NAME} source / deploy settings:")
    for line in source_lines(api, target, env):
        print(line)
    print(f"{TARGET_NAME} env keys: " + ", ".join(sorted(env)))
    for key in REQUIRED_KEYS:
        print(f"  {key}: {'set' if env.get(key) else 'MISSING'} on Render, "
              f"{'set' if github_env.get(key) else 'not set'} in GitHub secrets")
    for key, sources in OPTIONAL_SECRET_SOURCES.items():
        print(f"  {key} (optional, chat export): {'present' if env.get(key) else 'absent'} on Render, "
              f"{'present' if github_env.get(key) else 'absent'} in GitHub secrets ({' or '.join(sources)})")
    for key in RETIRED_KEYS:
        if key in env:
            print(f"  {key}: still on Render (retired — `apply` removes it)")
    for key in DORMANT_KEYS:
        print(f"  {key} (dormant, Issue #306): {'set' if env.get(key) else 'not set'} on Render — `apply` leaves it alone")
    ids = api.line_group_ids(target)
    print(f"LINE groups seen in the last 6 days of logs: {len(ids)}" + (f" ({', '.join(short(i) for i in ids)})" if ids else ""))
    return 0


def apply(api: Render, github_env: dict[str, str], rotate: bool, suspend_duplicate: bool,
          wait: bool = True, token_hex: Callable[[int], str] = secrets.token_hex) -> int:
    services = api.services()
    target = find(services, TARGET_NAME)
    if not target:
        raise OpsError(f"no Render service named {TARGET_NAME!r}")
    sid = target["id"]
    env = api.env_vars(sid)
    changed: list[str] = []

    for key in BOT_SECRET_KEYS + OPTIONAL_SECRET_KEYS:
        wanted = github_env.get(key, "").strip()
        if wanted and env.get(key) != wanted:
            api.put_env(sid, key, wanted)
            changed.append(f"{key} copied from GitHub secrets")
            env[key] = wanted

    if not env.get("LOBBY_MIRROR_LINE_GROUP_ID"):
        ids = api.line_group_ids(target)
        if len(ids) == 1:
            api.put_env(sid, "LOBBY_MIRROR_LINE_GROUP_ID", ids[0])
            changed.append(f"LOBBY_MIRROR_LINE_GROUP_ID set from logs ({short(ids[0])})")
        elif ids:
            print(f"::warning::{len(ids)} LINE groups wrote to the bot ({', '.join(short(i) for i in ids)}); "
                  "not choosing one — set the GitHub secret LOBBY_MIRROR_LINE_GROUP_ID")
        else:
            print("LOBBY_MIRROR_LINE_GROUP_ID still unknown: no '[LINE] event from group' in the last 6 days of logs "
                  "(needs the LINE token live, then one message in the group)")

    for key in RETIRED_KEYS:
        if key in env:
            api.delete_env(sid, key)
            changed.append(f"{key} removed (retired)")

    if rotate:
        for key in ROTATE_KEYS:
            value = token_hex(32)
            api.put_env(sid, key, value)
            changed.append(f"{key} rotated")

    if suspend_duplicate:
        dup = find(services, DUPLICATE_NAME)
        if dup and dup["id"] != sid and dup.get("suspended") != "suspended":
            api.suspend(dup["id"])
            print(f"suspended duplicate service {describe(dup)}")
        elif dup:
            print(f"duplicate {DUPLICATE_NAME} already suspended")

    if not changed:
        print(f"{TARGET_NAME}: nothing to change")
        return 0
    for line in changed:
        print(f"{TARGET_NAME}: {line}")
    deploy = api.deploy(sid, deploy_body(api, target))
    print(f"deploy {deploy.get('id')} started")
    if not wait or not deploy.get("id"):
        return 0
    final = api.wait_for(sid, deploy["id"])
    print(f"deploy {deploy['id']} -> {final}")
    if final != LIVE:
        print(f"::error::Render deploy {deploy['id']} ended {final}")
        return 1
    return 0


def setenv(api: Render, key: str, value: str | None, deploy: bool = True, wait: bool = True) -> int:
    """Set (value) or delete (value None) ONE allowlisted switch on the target, then deploy."""
    key = key.strip()
    if SETENV_DENY_RE.search(key):
        raise OpsError(f"{key!r} looks like a secret/URL setting; setenv refuses it")
    if key not in SETENV_ALLOWLIST:
        raise OpsError(f"{key!r} is not in SETENV_ALLOWLIST ({', '.join(sorted(SETENV_ALLOWLIST))})")
    if value is not None and not SETENV_VALUE_RE.match(value):
        raise OpsError("value must be 1-64 characters of letters, digits and _ . , : -")
    target = find(api.services(), TARGET_NAME)
    if not target:
        raise OpsError(f"no Render service named {TARGET_NAME!r}")
    sid = target["id"]
    old = api.get_env(sid, key)
    show = lambda v: "(unset)" if v is None else v  # noqa: E731
    print(f"{TARGET_NAME}: {key}: {show(old)} -> {show(value)}")
    if old == value:
        print("nothing to change")
        return 0
    if value is None:
        api.delete_env(sid, key)
    else:
        api.put_env(sid, key, value)
    if not deploy:
        print("not deploying (--no-deploy): the change applies at the next deploy")
        return 0
    dep = api.deploy(sid, deploy_body(api, target))
    print(f"deploy {dep.get('id')} started")
    if not wait or not dep.get("id"):
        return 0
    final = api.wait_for(sid, dep["id"])
    print(f"deploy {dep['id']} -> {final}")
    if final != LIVE:
        print(f"::error::Render deploy {dep['id']} ended {final}")
        return 1
    return 0


NOT_SWITCHED = "服務尚未切換"


def _github_output(name: str, value: str) -> None:
    path = os.environ.get("GITHUB_OUTPUT", "").strip()
    if path:
        with open(path, "a", encoding="utf-8") as fh:
            fh.write(f"{name}={value}\n")


def check_image(api: Render) -> int:
    """Read-only: is the target image-backed and pulling IMAGE_REPO? Always exit 0 (no error)."""
    target = find(api.services(), TARGET_NAME)
    if not target:
        raise OpsError(f"no Render service named {TARGET_NAME!r}")
    switched = pulls_our_image(target)
    if switched:
        print(f"{TARGET_NAME}: image-backed, pulls {image_path(target)} — deploy-image can run")
    elif is_image_backed(target):
        print(f"{NOT_SWITCHED}：{TARGET_NAME} is image-backed but pulls {image_path(target) or '-'}, "
              f"not {IMAGE_REPO}; not deploying")
    else:
        print(f"{NOT_SWITCHED}：{TARGET_NAME} still builds from git; only the image was pushed. "
              f"Owner: Render → {TARGET_NAME} → Settings → Update Source → {IMAGE_REPO}:main")
    _github_output("switched", "true" if switched else "false")
    return 0


def fetch_version(base_url: str, timeout: int = 20) -> str | None:
    """`version` from <base_url>/api/version (public, no credentials sent), None when unreadable."""
    req = urllib.request.Request(base_url.rstrip("/") + "/api/version", headers={"Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read() or b"{}")
    except (urllib.error.URLError, OSError, ValueError):
        return None
    version = data.get("version") if isinstance(data, dict) else None
    return str(version) if version else None


def deploy_image(api: Render, sha: str, wait: bool = True, version_timeout_s: int = 300, every_s: int = 15,
                 fetch: Callable[[str], str | None] = fetch_version,
                 clock: Callable[[], float] = time.monotonic) -> int:
    sha = sha.strip().lower()
    if not SHA_RE.match(sha):
        raise OpsError("--sha must be the full 40-character commit sha (the image tag build-server-image.yml pushes)")
    target = find(api.services(), TARGET_NAME)
    if not target:
        raise OpsError(f"no Render service named {TARGET_NAME!r}")
    if not pulls_our_image(target):
        raise OpsError(f"{NOT_SWITCHED}: {TARGET_NAME} is not an image-backed service pulling {IMAGE_REPO} "
                       f"(source: {image_path(target) or 'git'}); switch the source first (docs/RENDER_FREE_DEPLOY.md)")
    sid, url = target["id"], f"{IMAGE_REPO}:{sha}"
    dep = api.deploy(sid, {"imageUrl": url})
    print(f"deploy {dep.get('id')} started: {url}")
    if not wait or not dep.get("id"):
        return 0
    final = api.wait_for(sid, dep["id"])
    print(f"deploy {dep['id']} -> {final}")
    if final != LIVE:
        print(f"::error::Render deploy {dep['id']} of {url} ended {final}")
        return 1
    base = os.environ.get("PUBLIC_SERVER_URL", "").strip() or (target.get("serviceDetails") or {}).get("url", "")
    if not base:
        print("::warning::no service url to read /api/version from; deploy is live, version not checked")
        return 0
    # Elapsed time comes from the clock, so slow /api/version fetches (up to 20 s each) count too.
    want, last_seen, start = sha[:12], None, clock()
    while True:
        seen = fetch(base)
        if seen == want:
            print(f"/api/version = {seen} (matches {want})")
            return 0
        if seen is not None:
            last_seen = seen
        if clock() - start >= version_timeout_s:
            break
        api.sleep(every_s)
    elapsed = int(clock() - start)
    if last_seen is None:
        print(f"::error::could not read {base.rstrip('/')}/api/version for {elapsed}s after the deploy went live "
              f"(expected {want}); the service may not be answering")
    else:
        print(f"::error::/api/version is {last_seen} after {elapsed}s, expected {want} — version mismatch "
              "(BUILD_HASH set on Render overrides the image's value — see `status`)")
    return 1


def autodeploy_off(api: Render) -> int:
    target = find(api.services(), TARGET_NAME)
    if not target:
        raise OpsError(f"no Render service named {TARGET_NAME!r}")
    if is_image_backed(target):
        print(f"{TARGET_NAME}: image-backed ({image_path(target) or '-'}) — no git auto-deploy to turn off")
        return 0
    before = target.get("autoDeployTrigger") or "-"
    if before == "off":
        print(f"{TARGET_NAME}: autoDeployTrigger already off — nothing to change")
        return 0
    after = (api.set_auto_deploy_trigger(target["id"], "off") or {}).get("autoDeployTrigger")
    if not after:  # response without the field: read the service back
        after = (find(api.services(), TARGET_NAME) or {}).get("autoDeployTrigger") or "?"
    print(f"{TARGET_NAME}: autoDeployTrigger {before} -> {after}")
    if after != "off":
        print("::error::Render did not report autoDeployTrigger=off after the PATCH")
        return 1
    return 0


# `logs`: only lines that look like an error, a stack frame or process lifecycle are printed.
KEEP_LINE_RE = re.compile(
    r"(error|exception|unhandled|rejection|fatal|uncaught|traceback|throw|crash|panic|abort|"
    r"exit(ed)?\b|exit code|status \d|SIGTERM|SIGKILL|SIGINT|heap|out of memory|\boom\b|memory|"
    r"\[live-state\]|server running on port|bootstrap|Practice room \S+ closed|knight claim not saved|^\s*at\s|^\s*\^|"
    r"node:internal|\.(?:js|ts|mjs|cjs):\d+)", re.IGNORECASE)
_QUOTED_RE = re.compile(r"(['\"`「“])(?:(?!\1).){1,400}?(?:\1|[」”])")
_NON_ASCII_RUN_RE = re.compile(r"[^\x00-\x7f]+")
_EMAIL_RE = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
_TOKEN_RE = re.compile(r"[A-Za-z0-9+/=_.:-]{16,}")
MAX_LINE = 400


_IDENT_RE = re.compile(r"^[A-Za-z_$][\w$.]{0,40}$")


def _quoted(m: re.Match) -> str:
    """Quoted text goes, except a short code identifier (the property in a TypeError)."""
    q, inner = m.group(1), m.group(0)[1:-1]
    return m.group(0) if _IDENT_RE.match(inner) else f"{q}...{q}"


def scrub(message: str) -> str:
    """A log line with anything that could be chat text, a name or a secret replaced."""
    line = message.replace("\r", " ").replace("\n", " ")
    line = _QUOTED_RE.sub(_quoted, line)
    line = _EMAIL_RE.sub("<email>", line)
    line = _NON_ASCII_RUN_RE.sub(lambda m: f"<{len(m.group(0))}>", line)

    def tok(m: re.Match) -> str:
        t = m.group(0)
        # file paths with line numbers and stack frames stay readable
        if "/" in t and re.search(r"\.(?:js|ts|mjs|cjs)(?::\d+){0,2}$", t):
            return t
        return "***" if looks_like_secret(t) else t
    line = _TOKEN_RE.sub(tok, line)
    return line if len(line) <= MAX_LINE else line[:MAX_LINE] + "…"


def _label(entry: dict, name: str) -> str:
    for lab in entry.get("labels") or []:
        if isinstance(lab, dict) and lab.get("name") == name:
            return str(lab.get("value") or "")
    return ""


def _ts(t: datetime) -> str:
    """Render's query parsers want 2026-12-09T03:43:00Z (a '+00:00' offset arrives as a space)."""
    return t.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _parse_time(value: str) -> datetime:
    t = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    return t if t.tzinfo else t.replace(tzinfo=timezone.utc)


def _safe_details(details: Any) -> str:
    """Event details are Render metadata (exit codes, deploy ids, reasons); scrubbed and capped anyway."""
    if not details:
        return ""
    return scrub(json.dumps(details, ensure_ascii=True, sort_keys=True))


def logs(api: Render, since: str, until: str) -> int:
    start, end = _parse_time(since), _parse_time(until)
    if end <= start:
        raise OpsError("--until must be after --since")
    if end - start > timedelta(hours=6):
        raise OpsError("window longer than 6 hours; narrow --since/--until")
    target = find(api.services(), TARGET_NAME)
    if not target:
        raise OpsError(f"no Render service named {TARGET_NAME!r}")
    print(f"{TARGET_NAME}: {start.isoformat()} .. {end.isoformat()}")
    try:
        evs = api.events(target["id"], start, end)
    except OpsError as exc:
        evs = []
        print(f"events not readable: {exc}")
    print(f"service events: {len(evs)}")
    for ev in sorted(evs, key=lambda e: str(e.get("timestamp", ""))):
        print(f"  {ev.get('timestamp', '-')} {ev.get('type', '-')} {_safe_details(ev.get('details'))}".rstrip())
    try:
        series = api.memory(target["id"], start, end)
    except OpsError as exc:
        series = []
        print(f"memory metrics not readable: {exc}")
    for i, ser in enumerate(series, 1):
        labels = {str(lab.get("field") or lab.get("name")): str(lab.get("value")) for lab in ser.get("labels") or []
                  if isinstance(lab, dict)}
        points = [f"{str(v.get('timestamp', ''))[11:16]}={float(v.get('value') or 0) / 1048576:.0f}MB"
                  for v in ser.get("values") or [] if isinstance(v, dict)]
        tag = labels.get("instance", f"series{i}")
        print(f"memory {short(tag)} ({ser.get('unit', 'bytes')}): {' '.join(points) or '-'}")
    entries = api.logs(target, start, end)
    entries.sort(key=lambda e: str(e.get("timestamp", "")))
    instances: dict[str, str] = {}
    kept = 0
    last_line, repeats, last_ts = "", 0, ""

    def flush_repeats() -> None:
        if repeats:
            print(f"    (same line {repeats} more times, last {last_ts})")

    for entry in entries:
        msg = str(entry.get("message") or "")
        inst = _label(entry, "instance")
        if inst and inst not in instances:
            instances[inst] = f"i{len(instances) + 1}"
        if not KEEP_LINE_RE.search(msg):
            continue
        kept += 1
        level = _label(entry, "level") or "-"
        line = f"{instances.get(inst, '-')} {level} {scrub(msg)}"
        ts = str(entry.get("timestamp", "-"))
        if line == last_line:
            repeats, last_ts = repeats + 1, ts
            continue
        flush_repeats()
        last_line, repeats = line, 0
        print(f"  {ts} {line}")
    flush_repeats()
    print(f"app log lines in window: {len(entries)}, printed (error/lifecycle only): {kept}, "
          f"instances seen: {len(instances)}")
    return 0


def github_secrets(environ: dict[str, str]) -> dict[str, str]:
    """Render key -> value from the GH_<secret> variables the workflow sets (masked first).

    Bot secrets keep their own name; each optional key takes the first non-empty of its
    sources (the service-account JSON: AVALON_STATS_SHEETS_CREDENTIALS_JSON, else
    GOOGLE_SHEETS_CREDENTIALS_JSON)."""
    raw = {name: environ.get(f"GH_{name}", "") for name in GITHUB_SECRET_NAMES}
    for value in raw.values():
        mask(value)
    found = {key: raw[key] for key in BOT_SECRET_KEYS}
    for key, sources in OPTIONAL_SECRET_SOURCES.items():
        found[key] = next((raw[name] for name in sources if raw[name].strip()), "")
    return found


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("action", choices=("status", "apply", "logs", "setenv",
                                           "check-image", "deploy-image", "autodeploy-off"))
    parser.add_argument("--sha", default="", help="deploy-image: full 40-character commit sha (image tag)")
    parser.add_argument("--since", default="", help="logs: window start, ISO 8601 (UTC when no offset)")
    parser.add_argument("--until", default="", help="logs: window end (default: since + 30 min, or now)")
    parser.add_argument("--rotate-app-secrets", action="store_true")
    parser.add_argument("--suspend-duplicate", action="store_true")
    parser.add_argument("--no-wait", action="store_true")
    parser.add_argument("--key", default="", help="setenv: switch name (must be in SETENV_ALLOWLIST)")
    parser.add_argument("--value", default=None, help="setenv: new value")
    parser.add_argument("--unset", action="store_true", help="setenv: delete the variable instead of setting it")
    parser.add_argument("--no-deploy", action="store_true", help="setenv: change the variable but do not deploy")
    args = parser.parse_args(argv)

    if args.action == "setenv" and not args.key.strip():
        parser.error("setenv needs --key")
    if args.action == "setenv" and args.unset == (args.value is not None):
        parser.error("setenv needs exactly one of --value or --unset")
    if args.action == "deploy-image" and not args.sha.strip():
        parser.error("deploy-image needs --sha")

    api_key = os.environ.get("RENDER_API_KEY", "").strip()
    if not api_key:
        print("::error::GitHub secret RENDER_API_KEY is not set (Render → Account Settings → API Keys)")
        return 2
    github_env = github_secrets(dict(os.environ))
    api = Render(api_key)
    try:
        if args.action == "status":
            return status(api, github_env)
        if args.action == "logs":
            now = datetime.now(timezone.utc)
            since = args.since.strip() or (now - timedelta(minutes=30)).isoformat()
            until = args.until.strip() or min(now, _parse_time(since) + timedelta(minutes=30)).isoformat()
            return logs(api, since, until)
        if args.action == "setenv":
            return setenv(api, args.key, None if args.unset else args.value,
                          deploy=not args.no_deploy, wait=not args.no_wait)
        if args.action == "check-image":
            return check_image(api)
        if args.action == "deploy-image":
            return deploy_image(api, args.sha, wait=not args.no_wait)
        if args.action == "autodeploy-off":
            return autodeploy_off(api)
        return apply(api, github_env, args.rotate_app_secrets, args.suspend_duplicate, wait=not args.no_wait)
    except OpsError as exc:
        print(f"::error::{exc}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
