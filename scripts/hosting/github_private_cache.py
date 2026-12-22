#!/usr/bin/env python3
"""Hosting-only GitHub cache transport. Only authenticated ciphertext is cached.

The FTPS account holds a small signed pointer to the exact verified cache key.
Never restore by prefix: an older snapshot can miss already-acknowledged WP edits.
"""
from __future__ import annotations

import ftplib
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import uuid
import zipfile

import persistent_cache as p

POINTER = "github-cache-v3.pointer"
POINTER_PREVIOUS = "github-cache-v3.previous"
KEY_PATTERN = re.compile(r"hosting-private-v3-[a-f0-9]{32}")
MAX_POINTER = 4096
MAX_CIPHER = p.MAX_ARCHIVE + 128


def derive(key: bytes, label: bytes) -> bytes:
    return hmac.digest(key, b"hosting-github-cache-v3/" + label, "sha256")


def new_pointer(key: bytes, context: dict, fingerprint: str) -> dict:
    return {"format": 3, "context": context, "fingerprint": fingerprint,
            "cache_key": "hosting-private-v3-" + uuid.uuid4().hex}


def encode_pointer(key: bytes, pointer: dict) -> bytes:
    payload = json.dumps(pointer, sort_keys=True, separators=(",", ":")).encode()
    return hmac.digest(derive(key, b"pointer"), payload, "sha256") + payload


def decode_pointer(key: bytes, context: dict, raw: bytes) -> dict:
    if not 32 < len(raw) <= MAX_POINTER:
        raise ValueError("Invalid pointer size")
    tag, payload = raw[:32], raw[32:]
    if not hmac.compare_digest(tag, hmac.digest(derive(key, b"pointer"), payload, "sha256")):
        raise ValueError("Invalid pointer authentication")
    data = json.loads(payload)
    if (not isinstance(data, dict) or data.get("format") != 3 or data.get("context") != context
            or not isinstance(data.get("cache_key"), str)
            or not KEY_PATTERN.fullmatch(data["cache_key"])
            or not isinstance(data.get("fingerprint"), str)
            or not re.fullmatch(r"[a-f0-9]{64}", data["fingerprint"])):
        raise ValueError("Invalid pointer identity")
    return data


def openssl(src: Path, dest: Path, key: bytes, decrypt: bool = False) -> None:
    # Independent encryption/MAC keys. Random salt; PBKDF2-derived key/IV;
    # password is passed on stdin, never in argv, env, cache, or logs.
    cmd = ["openssl", "enc", "-aes-256-cbc", "-pbkdf2", "-iter", "100000",
           "-salt", "-pass", "stdin", "-in", str(src), "-out", str(dest)]
    if decrypt:
        cmd.append("-d")
    subprocess.run(cmd, input=derive(key, b"encryption").hex().encode()+b"\n",
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                   check=True, timeout=60)


def build_encrypted(root: Path, dest: Path, key: bytes, pointer: dict) -> None:
    with tempfile.TemporaryDirectory(prefix="hosting-encrypt-", dir=dest.parent) as tmp:
        bundle, cipher = Path(tmp)/"raw.bundle", Path(tmp)/"cipher"
        p.create_bundle(root, bundle, key, pointer)
        openssl(bundle, cipher, key)
        if cipher.stat().st_size + 32 > MAX_CIPHER:
            raise ValueError("Oversized encrypted cache")
        mac = hmac.new(derive(key, b"ciphertext"), digestmod="sha256")
        with cipher.open("rb") as stream:
            for chunk in iter(lambda: stream.read(1024*1024), b""):
                mac.update(chunk)
        with dest.open("wb") as out, cipher.open("rb") as stream:
            out.write(mac.digest())
            shutil.copyfileobj(stream, out)
        os.chmod(dest, 0o600)


def open_encrypted(blob: Path, root: Path, key: bytes, pointer: dict) -> None:
    if blob.is_symlink() or not 32 < blob.stat().st_size <= MAX_CIPHER:
        raise ValueError("Invalid encrypted cache size")
    with tempfile.TemporaryDirectory(prefix="hosting-decrypt-", dir=root.parent) as tmp:
        tmp = Path(tmp)
        cipher, bundle, staging = tmp/"cipher", tmp/"raw.bundle", tmp/"staging"
        mac = hmac.new(derive(key, b"ciphertext"), digestmod="sha256")
        with blob.open("rb") as src, cipher.open("wb") as out:
            tag = src.read(32)
            for chunk in iter(lambda: src.read(1024*1024), b""):
                mac.update(chunk)
                out.write(chunk)
        if not hmac.compare_digest(tag, mac.digest()):
            raise ValueError("Encrypted cache authentication failed")
        openssl(cipher, bundle, key, decrypt=True)
        p.restore_bundle(bundle, staging, key, pointer)
        if p.snapshot_fingerprint(staging) != pointer["fingerprint"]:
            raise ValueError("Restored cache fingerprint mismatch")
        if root.exists() or root.is_symlink():
            raise ValueError("Expected clean cache destination")
        staging.rename(root)


def needs_save(root: Path, restored: dict | None) -> bool:
    return restored is None or p.snapshot_fingerprint(root) != restored["fingerprint"]


def output(**values):
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as out:
        for key, value in values.items():
            out.write(f"{key}={value}\n")


def workdir() -> Path:
    work = Path(os.environ["RUNNER_TEMP"]) / "hosting-cache-v3"
    work.mkdir(mode=0o700, exist_ok=True)
    return work


def load_pointer(path: Path, key: bytes, context: dict) -> dict:
    return decode_pointer(key, context, path.read_bytes())


def read_pointer(key: bytes, context: dict, work: Path) -> None:
    pointer = work/"restore.pointer"
    pointer.unlink(missing_ok=True)
    (work/"restored.pointer").unlink(missing_ok=True)
    ftp = None
    try:
        ftp = p.connection()
        p.private_directory(ftp, create=False)
        p.get_bundle(ftp, POINTER, pointer, MAX_POINTER)
        data = load_pointer(pointer, key, context)
        print("HOSTING_CACHE_POINTER=PASS")
        output(cache_key=data["cache_key"])
    except (ValueError, RuntimeError, *ftplib.all_errors) as exc:
        pointer.unlink(missing_ok=True)
        print("HOSTING_CACHE_POINTER=MISS reason=" + type(exc).__name__)
    finally:
        if ftp:
            ftp.close()


def restore(key: bytes, context: dict, work: Path) -> None:
    restored = work/"restored.pointer"
    restored.unlink(missing_ok=True)
    root = p.SOURCE/".cache"
    blob = work/"snapshot.enc"
    pointer = work/"restore.pointer"
    if root.exists() or root.is_symlink():
        raise ValueError("Expected clean cache destination")
    if not blob.is_file() or not pointer.is_file():
        print("HOSTING_CACHE_RESTORE=MISS (fresh WordPress fetch)")
        return
    try:
        data = load_pointer(pointer, key, context)
        open_encrypted(blob, root, key, data)
        shutil.copyfile(pointer, restored)
        print(f"HOSTING_CACHE_RESTORE=HIT transport=github files={len(p.snapshot_index(root))} bytes={blob.stat().st_size}")
    except (ValueError, OSError, RuntimeError, zipfile.BadZipFile, subprocess.SubprocessError) as exc:
        print("HOSTING_CACHE_RESTORE=MISS reason=" + type(exc).__name__ + " (fresh WordPress fetch)")
        return
    p.ensure_menu_fresh(root, Path(os.environ["RUNNER_TEMP"])/"hosting-menu-full-refresh")


def prepare_save(key: bytes, context: dict, work: Path) -> None:
    root = p.SOURCE/".cache"
    (work/"verified.pointer").unlink(missing_ok=True)
    (work/"pending.pointer").unlink(missing_ok=True)
    restored = work/"restored.pointer"
    data = load_pointer(restored, key, context) if restored.is_file() else None
    if not needs_save(root, data):
        output(save_required="false")
        print("HOSTING_CACHE_SAVE=PASS unchanged=true transport=github")
        return
    pointer = new_pointer(key, context, p.snapshot_fingerprint(root))
    build_encrypted(root, work/"snapshot.enc", key, pointer)
    (work/"pending.pointer").write_bytes(encode_pointer(key, pointer))
    output(save_required="true", cache_key=pointer["cache_key"])
    print(f"HOSTING_CACHE_ENCRYPT=PASS bytes={(work/'snapshot.enc').stat().st_size}")


def verify_saved(key: bytes, context: dict, work: Path) -> None:
    pending = work/"pending.pointer"
    pointer = load_pointer(pending, key, context)
    with tempfile.TemporaryDirectory(prefix="hosting-cache-readback-", dir=work) as tmp:
        open_encrypted(work/"snapshot.enc", Path(tmp)/"cache", key, pointer)
    if pointer["fingerprint"] != p.snapshot_fingerprint(p.SOURCE/".cache"):
        raise ValueError("Saved snapshot no longer matches verified build")
    shutil.copyfile(pending, work/"verified.pointer")
    print("HOSTING_CACHE_READBACK=PASS")


def publish_pointer(key: bytes, context: dict, work: Path) -> None:
    pointer = work/"verified.pointer"
    load_pointer(pointer, key, context)
    ftp = p.connection()
    try:
        p.private_directory(ftp, create=True)
        # Retire only legacy pointer names, not their contents. An accidental
        # old-pipeline restore must not load a snapshot older than future ACKs.
        # Rename is reversible; a failure blocks this deployment.
        for legacy in (p.CURRENT, p.PREVIOUS, p.STATE, p.STATE_PREVIOUS):
            if p.remote_size(ftp, legacy):
                ftp.rename(legacy, "retired-" + uuid.uuid4().hex + "-" + legacy)
        p.publish(ftp, pointer, POINTER, POINTER_PREVIOUS)
        print(f"HOSTING_CACHE_SAVE=PASS transport=github pointer_bytes={pointer.stat().st_size}")
    finally:
        ftp.close()


def main():
    key, context = p.identity()
    work = workdir()
    modes = {"read-pointer": read_pointer, "restore": restore, "prepare-save": prepare_save,
             "verify-saved": verify_saved, "publish-pointer": publish_pointer}
    modes[sys.argv[1]](key, context, work)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, RuntimeError, KeyError, subprocess.SubprocessError, *ftplib.all_errors) as exc:
        # Do not leak exception strings from network or cryptographic paths.
        print("::error::Hosting GitHub private cache failed: " + type(exc).__name__, file=sys.stderr)
        sys.exit(1)
