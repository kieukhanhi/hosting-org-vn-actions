#!/usr/bin/env python3
"""Publish only the Hosting Build admin UI pair; no frontend deploy or secrets rotation."""
from __future__ import annotations

import hashlib
import io
import os
import secrets
import sys
import time
from pathlib import Path
from urllib.request import Request, build_opener, HTTPRedirectHandler

import bootstrap as b

FILES = ("wp-content/plugins/github-trigger/vcs-build-trigger.js",
         "wp-content/plugins/github-trigger/vcs-build-trigger.php")
WP_ORIGIN = "https://admin.hosting.org.vn"
WP_ROOT = "/domains/admin.hosting.org.vn"
LIVE = WP_ROOT + "/public_html/"


class RejectRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def verify_public_js(expected: bytes) -> None:
    url = WP_ORIGIN + "/" + FILES[0] + "?ver=1.4.4&qa=" + secrets.token_hex(8)
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        try:
            with build_opener(RejectRedirect()).open(Request(url, headers={"Cache-Control":"no-cache"}), timeout=8) as r:
                if r.status == 200 and r.read(2*1024*1024) == expected:
                    print("HOSTING_BUILD_UI_HTTP_READBACK=PASS")
                    return
        except OSError:
            pass
        time.sleep(2)
    raise RuntimeError("Public build status JavaScript differs from pinned source")


def promote(ftp, old: dict, new: dict, verify) -> None:
    tag = secrets.token_hex(12)
    stages, backups, changed = {}, {}, []
    try:
        # Fails closed if someone changed production after the expected base.
        for name in FILES:
            dest = LIVE + name
            installed_sha = b.remote_sha(ftp, dest)
            if installed_sha not in (sha(old[name]), sha(new[name])):
                raise RuntimeError("Installed status source differs: " + Path(name).name + " sha256=" + installed_sha)
        for name in FILES:
            dest = LIVE + name
            if b.remote_sha(ftp, dest) == sha(new[name]):
                continue
            stage = WP_ROOT + "/.build-ui-" + tag + "-" + Path(name).name + ".incoming"
            backup = WP_ROOT + "/.build-ui-" + tag + "-" + Path(name).name + ".rollback"
            if b.exists(ftp, stage) or b.exists(ftp, backup):
                raise RuntimeError("Unexpected staging collision")
            stages[name], backups[name] = stage, backup
            ftp.storbinary("STOR " + stage, io.BytesIO(new[name]), blocksize=65536)
            if b.remote_sha(ftp, stage) != sha(new[name]):
                raise RuntimeError("Status staging checksum mismatch")
        for name in FILES:
            if name not in stages:
                continue
            dest = LIVE + name
            if b.remote_sha(ftp, dest) != sha(old[name]):
                raise RuntimeError("Status source changed during staging")
            ftp.rename(dest, backups[name])
            changed.append(name)
            ftp.rename(stages[name], dest)
            if b.remote_sha(ftp, dest) != sha(new[name]):
                raise RuntimeError("Status promotion checksum mismatch")
        for name in FILES:
            if b.remote_sha(ftp, LIVE + name) != sha(new[name]):
                raise RuntimeError("Final status file checksum mismatch")
        verify(new[FILES[0]])
        print("HOSTING_BUILD_UI_RELEASE=PASS files=2")
    except BaseException:
        for name in reversed(changed):
            try:
                dest = LIVE + name
                if b.exists(ftp, dest):
                    ftp.delete(dest)
                ftp.rename(backups[name], dest)
                if b.remote_sha(ftp, dest) != sha(old[name]):
                    raise RuntimeError("rollback mismatch")
            except Exception:
                print("::error::HOSTING_BUILD_UI_ROLLBACK=MANUAL_REVIEW_REQUIRED")
        raise
    else:
        for name in changed:
            try:
                ftp.delete(backups[name])
            except Exception:
                print("::warning::Previous UI rollback copy retained outside public_html")
    finally:
        for stage in stages.values():
            try:
                if b.exists(ftp, stage):
                    ftp.delete(stage)
            except Exception:
                print("::warning::UI staging cleanup incomplete")


def main() -> None:
    if os.environ.get("HOSTING_WP_ORIGIN") != WP_ORIGIN:
        raise ValueError("Refusing unexpected admin origin")
    old = {name: (Path("backend-base")/name).read_bytes() for name in FILES}
    new = {name: (Path("backend-ui")/name).read_bytes() for name in FILES}
    if any(not content or len(content)>1024*1024 for content in (*old.values(),*new.values())):
        raise ValueError("Invalid status UI asset")
    ftp = b.transport.connect()
    try:
        ftp.cwd(WP_ROOT)
        promote(ftp, old, new, verify_public_js)
    finally:
        ftp.close()


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print("::error::Hosting build status UI release failed: " + (str(e) if isinstance(e, RuntimeError) and not isinstance(e, OSError) else type(e).__name__), file=sys.stderr)
        sys.exit(1)
