#!/usr/bin/env python3
"""Signed ESC Astro deployment against existing WordPress unzip-v2.php.

check is read-only and fails closed; unpack requires SHA-bound release marker.
Never dump ENV_FILE or the bearer HMAC secret.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from zipfile import ZipFile

HOST = re.compile(r"[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?")
SHA = re.compile(r"[a-f0-9]{40}")


class RejectRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def value(env: str, key: str) -> str:
    found = []
    for line in env.splitlines():
        line = line.strip()
        if line.startswith("export "):
            line = line[7:].lstrip()
        if line.startswith(key + "="):
            v = line.split("=", 1)[1].strip()
            if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
                v = v[1:-1]
            found.append(v)
    if len(found) != 1 or not found[0]:
        raise ValueError("Invalid environment origin: " + key)
    return found[0]


def origin(value: str) -> tuple[str, str]:
    p = urlsplit(value)
    hostname = (p.hostname or "").lower()
    if (p.scheme != "https" or not HOST.fullmatch(hostname) or "." not in hostname
            or ".." in hostname or p.username or p.password or p.port not in (None, 443)
            or p.path not in ("", "/") or p.query or p.fragment):
        raise ValueError("Invalid HTTPS environment origin")
    return "https://" + hostname, hostname


def configuration() -> dict[str, str]:
    raw = os.environ["ENV_FILE"]
    backend, wp_host = origin(value(raw, "WC_URL"))
    approved_backend, _ = origin(os.environ["HOSTING_WP_ORIGIN"])
    if backend != approved_backend or not (wp_host == "hosting.org.vn" or wp_host.endswith(".hosting.org.vn")):
        raise ValueError("WordPress origin is not the approved hosting.org.vn backend")
    frontend, client_host = origin(value(raw, "WC_URL_CLIENT"))
    if frontend != "https://webnew.hosting.org.vn":
        raise ValueError("Refusing any frontend except webnew.hosting.org.vn")
    if wp_host == client_host:
        raise ValueError("WordPress and frontend hosts must differ")
    target = f"/domains/{client_host}/public_html/"
    if os.environ.get("ASTRO_FTP_TARGET", target) != target:
        raise ValueError("FTP target conflicts with WordPress frontend")
    token = os.environ["SOURCE_REPO_PAT"]
    if len(token) < 20:
        raise ValueError("Missing signed deploy secret")
    return {"backend": backend, "frontend": frontend,
            "host": client_host, "target": target, "token": token}


def http_request(url: str, body: bytes | None = None, headers: dict | None = None,
                 timeout: int = 30) -> tuple[int, bytes]:
    req = Request(url, data=body, headers=headers or {}, method="POST" if body is not None else "GET")
    opener = build_opener(RejectRedirect())
    try:
        with opener.open(req, timeout=timeout) as response:
            limit = 2 * 1024 * 1024 + 4096  # inventory plus its JSON envelope
            raw = response.read(limit + 1)
            if len(raw) > limit:
                raise RuntimeError("Signed deploy response exceeded size limit")
            return response.status, raw
    except HTTPError as error:
        raise RuntimeError(f"Signed deploy server returned HTTP {error.code}") from error
    except URLError as error:
        raise RuntimeError("Signed deploy endpoint unavailable") from error


def post(config: dict[str, str], data: dict) -> dict:
    raw = json.dumps(data, separators=(",", ":"), sort_keys=True).encode("utf-8")
    timestamp = str(int(time.time()))
    # Domain-separated HMAC secret installed outside WordPress webroot, never
    # the SOURCE_REPO_PAT itself. No PAT copied to shared hosting.
    key = hmac.new(config["token"].encode(), b"hosting-org-vn-wordpress-signed-unzip-v2",
                   hashlib.sha256).hexdigest().encode()
    signature = hmac.new(key, timestamp.encode() + b"\n" + raw,
                         hashlib.sha256).hexdigest()
    status, body = http_request(config["backend"] + "/unzip-v2.php", raw, {
        "Content-Type": "application/json", "Cache-Control": "no-store",
        "X-Esc-Deploy-Timestamp": timestamp,
        "X-Esc-Deploy-Signature": signature,
    }, timeout=300 if data["action"] == "unpack" else (60 if data.get("probe_dispatch") is True or data["action"] == "manifest" else 30))
    try:
        parsed = json.loads(body)
    except (ValueError, UnicodeError) as exc:
        raise RuntimeError("Signed deploy endpoint returned non-JSON") from exc
    if status != 200 or not isinstance(parsed, dict) or parsed.get("ok") is not True or parsed.get("protocol") != 2:
        raise RuntimeError("Signed deploy endpoint denied request")
    for field in ("host", "target"):
        if parsed.get(field) != config[field]:
            raise RuntimeError("Signed deploy endpoint disagrees on destination: " + field)
    return parsed


def release_zip(config: dict[str, str], path: Path, commit: str) -> str:
    if not SHA.fullmatch(commit):
        raise ValueError("Missing immutable Astro production SHA")
    if not path.is_file():
        raise ValueError("Missing release ZIP")
    with ZipFile(path) as z:
        members = set(z.namelist())
        if ".env" in members or any(n.startswith(".env/") for n in members):
            raise ValueError("Secret .env cannot be included in ZIP")
        for name in ("server/entry.mjs", "client/index.html", "esc-release.json"):
            if name not in members:
                raise ValueError("Release ZIP missing required item: " + name)
        marker = json.loads(z.read("esc-release.json"))
        if marker != {"branch": "main", "commit": commit, "target": config["host"]}:
            raise ValueError("Release ZIP source/target marker mismatch")
        if z.testzip() is not None:
            raise ValueError("Release ZIP CRC failure")
    digest = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def validate_wordpress_dispatch_receipt(result: dict) -> None:
    probe = result.get("dispatch_probe")
    if not isinstance(probe, dict):
        raise RuntimeError("WordPress runtime dispatch probe is not installed")
    if probe.get("ok") is True and probe.get("stage") == "repository_dispatch" and probe.get("status") == 204:
        print("HOSTING_WORDPRESS_RUNTIME_DISPATCH=PASS")
        return
    stage = probe.get("stage")
    reason = probe.get("reason")
    status = probe.get("status")
    if stage not in ("token_file", "runtime", "read_actions", "repository_dispatch"):
        stage = "unknown"
    if reason not in ("missing_or_unreadable", "probe_not_loaded", "connection_failed",
                       "invalid_token", "rate_limit", "permission_denied", "sso_required",
                       "non_github_or_proxy_denial", "github_forbidden", "repository_or_workflow_not_found",
                       "http_error"):
        reason = "unknown"
    if type(status) is not int or not 0 <= status <= 599:
        status = 0
    raise RuntimeError(f"WordPress runtime GitHub probe failed: stage={stage} HTTP={status} reason={reason}")


def main() -> None:
    if len(sys.argv) != 2 or sys.argv[1] not in ("check", "check-dispatch", "unpack"):
        raise ValueError("Usage: esc-signed-unzip.py check|check-dispatch|unpack")
    c = configuration()
    common = {"host": c["host"], "target": c["target"]}
    if sys.argv[1] in ("check", "check-dispatch"):
        status, marker = http_request(c["backend"] + "/unzip-v2.ready")
        if status != 200 or marker.strip() != b"ESC_ASTRO_UNZIP_PROTOCOL=2":
            raise RuntimeError("Existing WordPress signed unzip v2 marker missing")
        request = {"action": "check", **common}
        if sys.argv[1] == "check-dispatch":
            request["probe_dispatch"] = True
        result = post(c, request)
        if sys.argv[1] == "check-dispatch":
            validate_wordpress_dispatch_receipt(result)
        elif os.environ.get("RUNNER_TEMP"):
            epoch=result.get("hosting_live_epoch")
            groups=result.get("hosting_live_groups",[])
            tables=result.get("hosting_live_tables",[])
            if epoch is not None and (not isinstance(epoch,str) or not re.fullmatch("[a-f0-9]{32}",epoch)):
                raise RuntimeError("Invalid Hosting Live Build preflight epoch")
            if not isinstance(groups,list) or not isinstance(tables,list):
                raise RuntimeError("Invalid Hosting Live Build preflight scope")
            if any(type(i) is not int or i<=0 for i in groups) or any(not isinstance(i,str) or not re.fullmatch("[a-z0-9_-]{1,80}",i) for i in tables):
                raise RuntimeError("Invalid Hosting Live Build preflight scope")
            state=Path(os.environ["RUNNER_TEMP"])/"hosting-live-preflight.json"
            fd=os.open(state,os.O_WRONLY|os.O_CREAT|os.O_TRUNC,0o600)
            with os.fdopen(fd,"w") as out:
                json.dump({"epoch":epoch,"groups":groups,"tables":tables},out)

        print("ESC_SIGNED_UNZIP_PREFLIGHT=PASS")
        return
    path = Path(os.environ.get("ZIP_PATH", "source/upload/escvn.zip"))
    digest = release_zip(c, path, os.environ.get("ESC_DEPLOY_COMMIT", ""))
    expected_reuse = None
    with ZipFile(path) as archive:
        if "esc-delta-manifest.json" in archive.namelist():
            manifest = json.loads(archive.read("esc-delta-manifest.json"))
            expected_reuse = len(manifest["reuse"])
    result = post(c, {"action": "unpack", "sha256": digest, **common})
    if expected_reuse is not None:
        actual_reuse = result.get("delta_reused")
        if type(actual_reuse) is not int or actual_reuse != expected_reuse:
            raise RuntimeError("Signed delta receipt does not match expected reuse")
        print("HOSTING_DELTA_ACTIVATED=PASS reused_assets=" + str(actual_reuse))
    if result.get("sha256") != digest or result.get("files_activated", 0) < 2:
        raise RuntimeError("Signed deploy returned invalid release receipt")
    print("ESC_SIGNED_UNZIP=PASS sha_prefix=" + digest[:12])


if __name__ == "__main__":
    try:
        main()
    except (ValueError, RuntimeError, OSError, KeyError) as e:
        print("::error::HOSTING signed deploy failed (" + type(e).__name__ + "): " + str(e), file=sys.stderr)
        sys.exit(1)

