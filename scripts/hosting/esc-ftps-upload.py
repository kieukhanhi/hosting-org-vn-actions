#!/usr/bin/env python3
"""ESC production FTPS. Always authenticate the TLS server certificate.

probe performs an authenticated read-only connection; upload uses a checksum-
bound temporary archive, verifies size and lets signed PHP verify remote SHA256.
"""
from __future__ import annotations

import ftplib
import hashlib
import os
from pathlib import Path
import re
import ssl
import sys
import time
from urllib.parse import urlsplit


def target_from_env(raw: str) -> str:
    lines = [s.partition("=")[2].strip().strip("\"'") for s in raw.splitlines()
             if s.strip().startswith("WC_URL_CLIENT=")]
    if len(lines) != 1:
        raise ValueError("Missing unique frontend origin")
    url = urlsplit(lines[0])
    if (url.scheme != "https" or not url.hostname or url.path not in ("", "/")
            or url.query or url.fragment or url.username or url.password or url.port not in (None, 443)
            or not re.fullmatch(r"[a-z0-9.-]+", url.hostname.lower()) or ".." in url.hostname):
        raise ValueError("Invalid frontend origin")
    if url.hostname.lower() != "webnew.hosting.org.vn":
        raise ValueError("Refusing any FTP website except webnew.hosting.org.vn")
    return "/domains/webnew.hosting.org.vn/public_html/"


class FTPSCertificateError(RuntimeError):
    """Safe certificate diagnostics; never include secret hostnames or cert subjects."""


def certificate_reason(code: int | None) -> str:
    return {
        9: "certificate_not_yet_valid",
        10: "certificate_expired",
        18: "self_signed_certificate",
        19: "self_signed_certificate_in_chain",
        20: "issuer_certificate_missing_or_untrusted",
        21: "unable_to_verify_leaf_certificate",
        62: "hostname_mismatch",
        64: "ip_address_mismatch",
    }.get(code, "other_verification_failure")


class FTPSConfigurationError(RuntimeError):
    """Safe, actionable message about the format of the FTPS endpoint."""


def normalize_ftps_server(raw: str) -> str:
    # Accept a hostname, hostname:21, or an FTP/FTPS URL containing only
    # that hostname and optional explicit FTPS port. All connections still
    # negotiate and verify TLS with AUTH TLS; never use plaintext login.
    value = raw.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
        value = value[1:-1].strip()
    if not value or any(ch.isspace() or ord(ch) < 32 for ch in value):
        raise FTPSConfigurationError("FTP_SERVER must contain one hostname; no spaces or additional text")
    try:
        parsed = urlsplit(value if "://" in value else "//" + value)
        host = parsed.hostname
        port = parsed.port
    except ValueError:
        raise FTPSConfigurationError("FTP_SERVER is not a valid hostname or FTP URL") from None
    if parsed.scheme.lower() not in ("", "ftp", "ftps"):
        raise FTPSConfigurationError("FTP_SERVER must be a hostname or FTP/FTPS URL, not an HTTP or DirectAdmin URL")
    if parsed.username is not None or parsed.password is not None or parsed.query or parsed.fragment or parsed.path not in ("", "/"):
        raise FTPSConfigurationError("FTP_SERVER must not contain credentials, paths, queries or fragments")
    if port not in (None, 21):
        raise FTPSConfigurationError("FTP_SERVER must use explicit FTPS port 21; do not enter the DirectAdmin port or implicit FTPS port")
    if not host or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9.-]*", host) or ".." in host:
        raise FTPSConfigurationError("FTP_SERVER must contain a valid hostname")
    return host


def open_verified_ftps() -> ftplib.FTP_TLS:
    server = normalize_ftps_server(os.environ["FTP_SERVER"])
    ctx = ssl.create_default_context()
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    # Optional trusted CA PEM, never disable CA or hostname verification.
    extra_ca = os.environ.get("ESC_FTPS_CA_PEM", "")
    if extra_ca:
        ctx.load_verify_locations(cadata=extra_ca)
    ftp = ftplib.FTP_TLS(context=ctx, timeout=25)
    try:
        ftp.connect(server, 21, timeout=25)
        # Verify the server before sending a username/password.
        ftp.auth()
    except ssl.SSLCertVerificationError as exc:
        ftp.close()
        code = getattr(exc, "verify_code", None)
        raise FTPSCertificateError(
            "FTPS server TLS verification failed: " + certificate_reason(code) +
            " (verify_code=" + str(code) + "). No credentials were sent."
        ) from exc
    except BaseException:
        ftp.close()
        raise
    return ftp


def connect() -> ftplib.FTP_TLS:
    # Validate destination before sending credentials or connecting.
    target = target_from_env(os.environ["ENV_FILE"])
    if os.environ.get("ASTRO_FTP_TARGET") != target:
        raise ValueError("Remote FTP target mismatch")
    if not os.environ.get("FTP_USERNAME") or not os.environ.get("FTP_PASSWORD"):
        raise ValueError("Missing FTP credentials")
    ftp = open_verified_ftps()
    try:
        ftp.login(os.environ["FTP_USERNAME"], os.environ["FTP_PASSWORD"])
        ftp.prot_p()
        ftp.set_pasv(True)
        ftp.cwd(target)
        ftp.voidcmd("TYPE I")
    except BaseException:
        ftp.close()
        raise
    return ftp


def size(ftp: ftplib.FTP_TLS, path: str) -> int:
    try:
        found = ftp.size(path)
    except ftplib.error_perm as ex:
        if str(ex).startswith("550"):
            return 0
        raise
    if found is None:
        raise RuntimeError("FTP SIZE response missing")
    return int(found)


def upload(ftp: ftplib.FTP_TLS, path: Path) -> None:
    expected = path.stat().st_size
    if expected <= 0:
        raise ValueError("Archive must not be empty")
    sha = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            sha.update(chunk)
    temporary = ".escvn-stage-" + sha.hexdigest() + ".zip"
    current = size(ftp, temporary)
    if current > expected:
        ftp.delete(temporary)
        current = 0
    if current < expected:
        with path.open("rb") as f:
            f.seek(current)
            ftp.storbinary("STOR " + temporary, f, blocksize=262144,
                           rest=current if current else None)
    if size(ftp, temporary) != expected:
        raise RuntimeError("FTPS archive size mismatch")
    try:
        ftp.rename(temporary, "escvn.zip")
    except ftplib.error_perm:
        if size(ftp, "escvn.zip") <= 0:
            raise
        ftp.delete("escvn.zip")
        ftp.rename(temporary, "escvn.zip")
    if size(ftp, "escvn.zip") != expected:
        raise RuntimeError("FTPS final archive size mismatch")
    print("ESC_VERIFIED_FTPS=PASS bytes=" + str(expected) + " sha_prefix=" + sha.hexdigest()[:12])


def main() -> None:
    mode = sys.argv[1] if len(sys.argv) == 2 else ""
    if mode not in ("probe", "upload", "tls-preflight"):
        raise ValueError("Usage: esc-ftps-upload.py probe|upload|tls-preflight")
    ftp = None
    try:
        start = time.monotonic()
        if mode == "tls-preflight":
            ftp = open_verified_ftps()
            print("HOSTING_FTPS_TLS=PASS (certificate and hostname verified; no login)")
            return
        ftp = connect()
        if mode == "probe":
            print("ESC_VERIFIED_FTPS_PROBE=PASS elapsed_ms=" + str(int((time.monotonic() - start) * 1000)))
            return
        filename = Path(os.environ.get("ZIP_PATH", "source/upload/escvn.zip"))
        if not filename.is_file():
            raise ValueError("Archive not found")
        upload(ftp, filename)
    finally:
        if ftp:
            try:
                ftp.quit()
            except ftplib.all_errors:
                ftp.close()


if __name__ == "__main__":
    try:
        main()
    except (FTPSCertificateError, FTPSConfigurationError) as e:
        print("::error::" + str(e), file=sys.stderr)
        sys.exit(1)
    except (ValueError, RuntimeError, OSError, ssl.SSLError, *ftplib.all_errors) as e:
        print("::error::ESC verified FTPS failed (" + type(e).__name__ + ")", file=sys.stderr)
        sys.exit(1)
