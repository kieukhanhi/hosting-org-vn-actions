#!/usr/bin/env python3
"""Build, package and verify only the cloned hosting.org.vn website."""
from __future__ import annotations

import importlib.util
import json
import os
from pathlib import Path
import re
import stat
import sys
import time
from urllib.request import Request
from zipfile import ZipFile, ZIP_DEFLATED

BASE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("hosting_signed", BASE / "esc-signed-unzip.py")
signed = importlib.util.module_from_spec(spec)
spec.loader.exec_module(signed)


def prepare() -> None:
    c = signed.configuration()
    if c["host"] != "webnew.hosting.org.vn":
        raise RuntimeError("Unexpected target")
    path = Path("source/.env")
    raw = os.environ["ENV_FILE"]
    if not raw or len(raw.encode()) > 262144 or "\x00" in raw or len(c["token"]) < 20:
        raise ValueError("Invalid build environment")
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as out:
        out.write(raw.rstrip("\r\n") + "\n")
    os.chmod(path, 0o600)
    print("HOSTING_BUILD_ENV=PASS (website and WordPress origin verified)")


def release_id() -> str:
    run, attempt = os.environ["GITHUB_RUN_ID"], os.environ["GITHUB_RUN_ATTEMPT"]
    if not re.fullmatch(r"[0-9]+", run) or not re.fullmatch(r"[0-9]+", attempt):
        raise ValueError("Invalid release run identity")
    return run + "." + attempt


def package() -> None:
    config = signed.configuration()
    commit = os.environ["ESC_DEPLOY_COMMIT"]
    if not re.fullmatch(r"[a-f0-9]{40}", commit):
        raise ValueError("Missing immutable source revision")
    root = Path("source/dist")
    for file in ("client/index.html", "server/entry.mjs"):
        if not (root / file).is_file() or (root / file).stat().st_size == 0:
            raise RuntimeError("Missing Astro output: " + file)
    marker = "<!-- hosting-build:" + commit + " -->"
    # Public, nonvisual marker proves the deployed homepage belongs to this run.
    with (root / "client/index.html").open("a", encoding="utf-8") as f:
        f.write("\n" + marker + "\n<!-- hosting-release:" + release_id() + " -->\n")
    preflight=Path(os.environ["RUNNER_TEMP"])/"hosting-live-preflight.json"
    if not preflight.is_file():
        raise RuntimeError("Hosting Live Build preflight is missing")
    live_epoch=json.loads(preflight.read_text())["epoch"]
    (root/"client"/"hosting-live-release.json").write_text(json.dumps({
        "commit":commit,"release_id":release_id(),"live_epoch":live_epoch
    },sort_keys=True))
    archive = Path(os.environ["ZIP_PATH"])
    archive.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(archive, "w", ZIP_DEFLATED, compresslevel=6) as z:
        for part in ("client", "server"):
            for path in sorted((root / part).rglob("*")):
                relative = path.relative_to(root)
                if path.is_symlink() or not (path.is_dir() or path.is_file()):
                    raise RuntimeError("Unsafe Astro output entry")
                if any(p == ".env" or p.startswith(".env.") or p in (".htpasswd", "private-runtime") for p in relative.parts):
                    raise RuntimeError("Unexpected private file in Astro output")
                if path.is_file():
                    z.write(path, relative.as_posix())
        z.writestr("esc-release.json", json.dumps({"branch": "main", "commit": commit, "target": config["host"]}, sort_keys=True))
    signed.release_zip(config, archive, commit)
    print("HOSTING_PACKAGE=PASS bytes=" + str(archive.stat().st_size))


def smoke() -> None:
    commit = os.environ["ESC_DEPLOY_COMMIT"]
    if not re.fullmatch(r"[a-f0-9]{40}", commit):
        raise ValueError("Invalid release marker")
    expected = ("<!-- hosting-build:" + commit + " -->").encode()
    release = release_id()
    expected_release = ("<!-- hosting-release:" + release + " -->").encode()
    url = "https://webnew.hosting.org.vn/?hosting-build=" + commit + "&hosting-release=" + release
    opener = signed.build_opener(signed.RejectRedirect())
    deadline = time.monotonic() + 180
    attempts = 0
    while time.monotonic() < deadline:
        attempts += 1
        try:
            with opener.open(Request(url, headers={"Cache-Control": "no-cache", "User-Agent": "Hosting-Build-QA"}), timeout=min(20, max(0.1, deadline-time.monotonic()))) as response:
                body = response.read(8 * 1024 * 1024)
                if response.status == 200 and expected in body and expected_release in body:
                    print("HOSTING_LIVE=PASS commit=" + commit[:12] + " release=" + release)
                    return
        except OSError:
            pass
        # Quick readiness retries during the normal restart window, then
        # return to the existing low-rate polling if activation is delayed.
        time.sleep(min(2 if attempts <= 4 else 5, max(0, deadline-time.monotonic())))
    raise RuntimeError("Archive activated but live homepage has not returned this exact release; inspect Node.js restart/cache")


if __name__ == "__main__":
    try:
        if len(sys.argv) != 2 or sys.argv[1] not in ("prepare", "package", "smoke"):
            raise ValueError("Expected prepare, package or smoke")
        {"prepare": prepare, "package": package, "smoke": smoke}[sys.argv[1]]()
    except (OSError, RuntimeError, ValueError, KeyError) as exc:
        print("::error::" + str(exc), file=sys.stderr)
        sys.exit(1)


