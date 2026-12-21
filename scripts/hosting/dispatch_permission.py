#!/usr/bin/env python3
"""Verify WordPress GitHub API permissions without running a website build."""
from __future__ import annotations

import json
import os
import sys
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener

BASE = "https://api.github.com/repos/kieukhanhi/hosting-org-vn-actions"
# build-hosting.yml listens only for wp_trigger_build; this probe does not
# match any active workflow and carries no WordPress data.
PROBE_EVENT = "hosting_wp_dispatch_permission_probe"


class RejectRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class DispatchPermissionError(RuntimeError):
    pass


def verify(token: str) -> None:
    token = token.strip()
    if len(token) < 20 or any(ch.isspace() for ch in token):
        raise DispatchPermissionError("WP_BUILD_DISPATCH_TOKEN is missing or invalid")
    opener = build_opener(RejectRedirect())
    headers = {"Authorization": "Bearer " + token, "Accept": "application/vnd.github+json",
               "User-Agent": "hosting-build-permission-check", "X-GitHub-Api-Version": "2022-11-28"}
    for stage, suffix, expected, body in (
        ("read_actions", "/actions/workflows/build-hosting.yml", 200, None),
        ("repository_dispatch", "/dispatches", 204, json.dumps({"event_type": PROBE_EVENT}).encode()),
    ):
        try:
            with opener.open(Request(BASE + suffix, data=body, headers={**headers, "Content-Type": "application/json"},
                                     method="POST" if body else "GET"), timeout=25) as response:
                status = response.status
                if status != expected:
                    raise DispatchPermissionError(f"WP_BUILD_DISPATCH_TOKEN {stage} returned HTTP {status}")
        except HTTPError as exc:
            # Never echo API response bodies or header values.
            if exc.code == 403 and exc.headers and exc.headers.get("X-RateLimit-Remaining") == "0":
                hint = "GitHub API rate limit exceeded"
            elif exc.code == 403 and stage == "repository_dispatch":
                hint = "requires Contents: Read and write on hosting-org-vn-actions; verify token access and approval"
            elif exc.code == 403:
                hint = "requires Actions: Read on hosting-org-vn-actions"
            elif exc.code == 401:
                hint = "token invalid or expired"
            else:
                hint = "verify token repository access and configuration"
            raise DispatchPermissionError(f"WP_BUILD_DISPATCH_TOKEN {stage} HTTP {exc.code}: {hint}") from None
        except URLError:
            raise DispatchPermissionError(f"GitHub API connection failed at {stage}") from None
        print("HOSTING_WP_TOKEN_" + stage.upper() + "=PASS", flush=True)


if __name__ == "__main__":
    try:
        verify(os.environ.get("WP_BUILD_DISPATCH_TOKEN", ""))
    except DispatchPermissionError as exc:
        print("::error::" + str(exc), file=sys.stderr)
        sys.exit(1)
