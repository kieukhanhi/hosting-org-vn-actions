#!/usr/bin/env python3
"""Use the confirmed frontend origin without changing stored credentials.

ENV_FILE contains private configuration. Do not print it, write it to
GITHUB_ENV, or pass it on a command line. Child processes receive it only
through their environment. The existing destination checks remain active.
"""
from __future__ import annotations

import importlib.util
import os
from pathlib import Path
import re
import sys

BASE = Path(__file__).resolve().parent
BACKEND = "https://admin.hosting.org.vn"
FRONTEND = "https://webnew.hosting.org.vn"
TARGET = "/domains/webnew.hosting.org.vn/public_html/"
spec = importlib.util.spec_from_file_location("signed", BASE / "esc-signed-unzip.py")
signed = importlib.util.module_from_spec(spec)
spec.loader.exec_module(signed)
FRONTEND_LINE = re.compile(r"^\s*(?:export +)?WC_URL_CLIENT=")
ALLOWED = {
    ("install-delta-endpoint.py",), ("select-delta.py",), ("select-delta.py", "prefetch"),
    ("deploy-build-ui.py",), ("deploy-live-port.py",), ("deploy-builder-origin.py",), ("deploy-image-runtime-probe.py",), ("deploy-builder-panel.py",), ("deploy-esc-port-phase1.py",), ("deploy-esc-port-live.py",),
    ("prepare.py", "prepare"), ("prepare.py", "package"),
    ("esc-signed-unzip.py", "check"), ("esc-signed-unzip.py", "unpack"),
    ("esc-ftps-upload.py", "probe"), ("esc-ftps-upload.py", "upload"),
    ("esc-runtime-env-ftps.py",), ("bootstrap.py",),
    ("persistent_cache.py", "restore"), ("persistent_cache.py", "save"),
    ("github_private_cache.py", "read-pointer"), ("github_private_cache.py", "restore"),
    ("github_private_cache.py", "prepare-save"), ("github_private_cache.py", "verify-saved"),
    ("github_private_cache.py", "publish-pointer"), ("chat-resource-rag-readback.py",),
}


def normalize(raw: str, backend: str, target: str) -> str:
    if not raw or len(raw.encode("utf-8")) > 262144 or "\x00" in raw:
        raise ValueError("Invalid ENV_FILE")
    if backend != BACKEND or target != TARGET:
        raise ValueError("Refusing an unapproved WordPress or deployment path")
    if signed.origin(signed.value(raw, "WC_URL"))[0] != BACKEND:
        raise ValueError("ENV_FILE WC_URL must be https://admin.hosting.org.vn")
    # Require one syntactically valid existing frontend, even when it is old.
    # Replace only this non-secret field, leaving all other values unchanged.
    signed.origin(signed.value(raw, "WC_URL_CLIENT"))
    lines = raw.splitlines(keepends=True)
    matches = [i for i, line in enumerate(lines) if FRONTEND_LINE.match(line)]
    if len(matches) != 1:
        raise ValueError("ENV_FILE must contain one WC_URL_CLIENT entry")
    i = matches[0]
    line = lines[i]
    newline = "\r\n" if line.endswith("\r\n") else ("\n" if line.endswith("\n") else ("\r" if line.endswith("\r") else ""))
    lines[i] = "WC_URL_CLIENT=" + FRONTEND + newline
    return "".join(lines)


def main() -> None:
    args = tuple(sys.argv[1:])
    if args not in ALLOWED:
        raise ValueError("Unapproved hosting command")
    env = os.environ.copy()
    env["ENV_FILE"] = normalize(env["ENV_FILE"], env["HOSTING_WP_ORIGIN"], env["ASTRO_FTP_TARGET"])
    # Recheck the resulting dotenv with the signed-deploy guard before any
    # child can contact WordPress or FTPS. No secret content is logged.
    os.environ["ENV_FILE"] = env["ENV_FILE"]
    signed.configuration()
    print("HOSTING_ENV_ORIGINS=PASS", flush=True)
    os.execve(sys.executable, [sys.executable, str(BASE / args[0]), *args[1:]], env)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError) as exc:
        print("::error::Hosting environment validation failed: " + str(exc), file=sys.stderr)
        sys.exit(1)


