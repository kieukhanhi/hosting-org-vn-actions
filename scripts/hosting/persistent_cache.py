#!/usr/bin/env python3
"""Private, authenticated incremental cache for the hosting.org.vn build only."""
from __future__ import annotations
import ftplib
import hashlib
import hmac
import importlib.util
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import sys
import tempfile
import uuid
import zipfile
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener

FLAGS = ("cacheAll", "cachePage", "cacheProduct", "cacheTablePress",
         "cacheRedirect", "cacheMenu", "cacheProductCategory")
RAW = {"pages.json", "pages-processed.json", "info.json", "products.json",
       "products-processed.json", "tablepress.json", "tablepress-processed.json",
       "icons.json", "menus.json", "redirects.json", "product-categories.json",
       "product-categories.version", "hosting-live-epoch.json"}
IMAGE_SUFFIXES = {".webp", ".png", ".jpg", ".jpeg", ".gif", ".avif", ".svg", ".ico"}
PRIVATE = "/domains/webnew.hosting.org.vn/.hosting-incremental-cache-v1"
CURRENT = "current.bundle"
PREVIOUS = "previous.bundle"
STATE = "state-v2.bundle"
STATE_PREVIOUS = "state-v2.previous"
MAX_DELTA = 12 * 1024 * 1024
MAX_ARCHIVE = 512 * 1024 * 1024
MAX_EXPANDED = 2 * 1024 * 1024 * 1024
MAX_FILES = 100000
HEADER = 65
SOURCE = Path("source")
SCHEMA = 1


def flags(raw: str) -> dict[str, str]:
    result = {}
    legacy = False
    pattern = re.compile(r"^\s*(?:export\s+)?(" + "|".join(FLAGS) + r")\s*([=:])\s*(.*?)\s*$")
    for line in raw.splitlines():
        match = pattern.match(line)
        if not match:
            continue
        key, separator, value = match.groups()
        parsed = re.fullmatch(r"""(?:"(true|false)"|'(true|false)'|(true|false))(?:\s+#.*)?""", value, re.I)
        if not parsed:
            raise ValueError("Invalid boolean for " + key)
        value = next(v for v in parsed.groups() if v is not None).lower()
        if key in result and result[key] != value:
            raise ValueError("Conflicting values for " + key)
        result[key] = value
        legacy |= separator == ":"
    if legacy:
        print("::notice::Legacy cache YAML entries recognized; use dotenv key=true instead.")
    values = {key: result.get(key, "false" if key == "cacheAll" else "true") for key in FLAGS}
    if values["cacheAll"] != "false":
        raise ValueError("cacheAll must be false: WordPress changes must always be checked")
    return values


def configure() -> None:
    values = flags((SOURCE / ".env").read_text(encoding="utf-8"))
    with open(os.environ["GITHUB_ENV"], "a", encoding="utf-8") as out:
        for key, value in values.items():
            out.write(f"{key}={value}\n")
    print("HOSTING_CACHE_FLAGS " + " ".join(f"{k}={v}" for k, v in values.items()))


def allowed(name: str) -> bool:
    path = PurePosixPath(name)
    if (path.is_absolute() or path.as_posix() != name or "\\" in name or
            any(p in ("", ".", "..") or p.startswith(".") for p in path.parts)):
        return False
    if len(path.parts) == 1:
        return name in RAW
    return (path.parts[0] == "images" and path.suffix.lower() in IMAGE_SUFFIXES)


def identity() -> tuple[bytes, dict]:
    # Derive separate HMAC domains; never store/log the token or dotenv.
    token = os.environ["SOURCE_REPO_PAT"].encode()
    if len(token) < 20:
        raise ValueError("Missing cache authentication key")
    key = hmac.digest(token, b"hosting-org-vn-private-cache-v1", "sha256")
    sha = os.environ["ESC_DEPLOY_COMMIT"]
    if not re.fullmatch(r"[a-f0-9]{40}", sha):
        raise ValueError("Invalid source revision")
    env = (SOURCE / ".env").read_bytes()
    return key, {"schema": SCHEMA, "source": sha,
                 "environment": hmac.new(key, b"env\x00" + env, "sha256").hexdigest(),
                 "origin": "https://admin.hosting.org.vn",
                 "frontend": "https://webnew.hosting.org.vn"}


def files(root: Path):
    if root.is_symlink():
        raise ValueError("Unsafe cache root")
    for path in sorted(root.rglob("*")):
        if path.is_symlink():
            raise ValueError("Unsafe cache symlink")
        if path.is_file() and allowed(path.relative_to(root).as_posix()):
            yield path


def mac_payload(path: Path, key: bytes) -> bytes:
    digest = hmac.new(key, b"bundle\x00", "sha256")
    with path.open("rb") as f:
        f.seek(HEADER)
        for block in iter(lambda: f.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest().encode()


def create_bundle(root: Path, bundle: Path, key: bytes, context: dict,
                  selected: set[str] | None = None) -> int:
    entries = [p for p in files(root) if selected is None or p.relative_to(root).as_posix() in selected]
    if (selected is None and not entries) or len(entries) > MAX_FILES:
        raise ValueError("Empty or oversized cache")
    if selected is not None and len(entries) != len(selected):
        raise ValueError("Cache changed during packaging")
    if sum(p.stat().st_size for p in entries) > MAX_EXPANDED:
        raise ValueError("Cache exceeds size limit")
    with bundle.open("wb") as f:
        f.write(b"0" * 64 + b"\n")
        with zipfile.ZipFile(f, "w", zipfile.ZIP_DEFLATED, compresslevel=3) as z:
            z.writestr("manifest.json", json.dumps(context, sort_keys=True))
            for p in entries:
                z.write(p, p.relative_to(root).as_posix())
    if bundle.stat().st_size > MAX_ARCHIVE:
        raise ValueError("Cache bundle exceeds size limit")
    digest = mac_payload(bundle, key)
    with bundle.open("r+b") as f:
        f.write(digest)
    return len(entries)


def extract_bundle(bundle: Path, root: Path, key: bytes, context: dict | None) -> tuple[int, dict]:
    if bundle.stat().st_size > MAX_ARCHIVE:
        raise ValueError("Cache bundle exceeds size limit")
    with bundle.open("rb") as f:
        header = f.read(HEADER)
    if len(header) != HEADER or not hmac.compare_digest(header, mac_payload(bundle, key) + b"\n"):
        raise ValueError("Cache authentication failed")
    with zipfile.ZipFile(bundle) as z:
        entries = z.infolist()
        names = [e.filename for e in entries]
        if (len(names) != len(set(names)) or len(names) > MAX_FILES + 1 or
                sum(e.file_size for e in entries) > MAX_EXPANDED):
            raise ValueError("Invalid cache index")
        if "manifest.json" not in names or z.getinfo("manifest.json").file_size > 8 * 1024 * 1024:
            raise ValueError("Invalid cache manifest")
        manifest = json.loads(z.read("manifest.json"))
        if not isinstance(manifest, dict) or (context is not None and manifest != context):
            raise ValueError("Cache context changed")
        for e in entries:
            if e.filename == "manifest.json":
                continue
            if not allowed(e.filename) or e.is_dir() or stat.S_ISLNK(e.external_attr >> 16):
                raise ValueError("Unexpected cache entry")
        # Only expose the restored snapshot after ALL entries passed validation.
        with tempfile.TemporaryDirectory(prefix=".cache-restore-", dir=root.parent) as tmp:
            staging = Path(tmp) / "cache"
            staging.mkdir()
            for e in entries:
                if e.filename == "manifest.json":
                    continue
                dest = staging / e.filename
                dest.parent.mkdir(parents=True, exist_ok=True)
                with z.open(e) as src, dest.open("xb") as out:
                    shutil.copyfileobj(src, out)
            if root.exists() or root.is_symlink():
                raise ValueError("Expected clean cache destination")
            staging.rename(root)
    return len(entries) - 1, manifest


def restore_bundle(bundle: Path, root: Path, key: bytes, context: dict) -> int:
    return extract_bundle(bundle, root, key, context)[0]


def connection():
    spec = importlib.util.spec_from_file_location("hosting_ftps", Path(__file__).with_name("esc-ftps-upload.py"))
    transport = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(transport)
    return transport.connect()


def private_directory(ftp, create: bool) -> None:
    try:
        ftp.cwd(PRIVATE)
    except ftplib.error_perm:
        if not create:
            raise
        ftp.mkd(PRIVATE)
        ftp.cwd(PRIVATE)
    # Fixed sibling of public_html, not a web-accessible directory.
    # Fail closed if the FTPS account cannot enforce private permissions.
    ftp.sendcmd("SITE CHMOD 700 " + PRIVATE)


def remote_size(ftp, name: str) -> int:
    try:
        return int(ftp.size(name) or 0)
    except ftplib.error_perm as ex:
        if str(ex).startswith("550"):
            return 0
        raise


def get_bundle(ftp, name: str, dest: Path, limit: int = MAX_ARCHIVE) -> None:
    expected = remote_size(ftp, name)
    if not 0 < expected <= limit:
        raise ValueError("Cache absent or oversized")
    with dest.open("wb") as out:
        def write(data):
            if out.tell() + len(data) > limit:
                raise ValueError("Remote cache exceeds size limit")
            out.write(data)
        ftp.retrbinary("RETR " + name, write, blocksize=262144)
    if dest.stat().st_size != expected:
        raise ValueError("Cache transfer mismatch")


def file_hash(p: Path) -> str:
    with p.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def publish(ftp, bundle: Path, current: str = CURRENT, previous: str | None = PREVIOUS) -> None:
    stage = "incoming-" + uuid.uuid4().hex + ".bundle"
    moved = False
    try:
        with bundle.open("rb") as f:
            ftp.storbinary("STOR " + stage, f, blocksize=262144)
        ftp.sendcmd("SITE CHMOD 600 " + stage)
        if remote_size(ftp, stage) != bundle.stat().st_size:
            raise ValueError("Cache transfer size mismatch")
        digest = hashlib.sha256()
        ftp.retrbinary("RETR " + stage, digest.update, blocksize=262144)
        if not hmac.compare_digest(digest.hexdigest(), file_hash(bundle)):
            raise ValueError("Cache transfer checksum mismatch")
        try:
            # Atomic replacement on servers supporting overwrite by rename.
            ftp.rename(stage, current)
        except ftplib.error_perm:
            if previous is None or not remote_size(ftp, current):
                raise
            if remote_size(ftp, previous):
                ftp.delete(previous)
            ftp.rename(current, previous)
            moved = True
            ftp.rename(stage, current)
        if moved:
            try:
                ftp.delete(previous)
            except ftplib.all_errors:
                print("::notice::Private cache backup retained")
    except BaseException:
        if moved:
            try:
                if not remote_size(ftp, current):
                    ftp.rename(previous, current)
            except ftplib.all_errors:
                # Restore also accepts previous if current is absent.
                print("::warning::Previous private snapshot retained")
        raise
    finally:
        try:
            if remote_size(ftp, stage):
                ftp.delete(stage)
        except ftplib.all_errors:
            pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def ensure_menu_fresh(root: Path, marker: Path) -> None:
    """Older Hosting PHP may not register the dirty-menu route yet.

    A missing route is not evidence that the menu has not changed.
    Drop only the menu snapshot so Astro uses its normal full Menu API.
    """
    menu = root / "menus.json"
    if os.environ.get("cacheMenu") != "true" or not menu.is_file():
        return
    url = "https://admin.hosting.org.vn/wp-json/astro/v1/get-menu-logs"
    try:
        with build_opener(NoRedirect()).open(
                Request(url, headers={"Accept": "application/json"}), timeout=10):
            return
    except HTTPError as exc:
        code = exc.code
        exc.close()
        if code != 404:
            # The existing Astro stale-fallback guard handles other errors.
            return
    except (URLError, OSError):
        return

    # When the menu log API is not installed, a full menu refresh is cheaper
    # and safer than holding stale data or invalidating all the other caches.
    marker.write_text("full-refresh-required\n", encoding="utf-8")
    menu.unlink()
    print("HOSTING_CACHE_MENU=FULL_REFRESH (menu log endpoint returned HTTP 404)")


def snapshot_index(root: Path) -> dict[str, str]:
    return {p.relative_to(root).as_posix(): file_hash(p) for p in files(root)}


def index_fingerprint(index: dict[str, str]) -> str:
    digest = hashlib.sha256()
    for name, checksum in sorted(index.items()):
        digest.update(name.encode("utf-8") + b"\x00")
        digest.update(bytes.fromhex(checksum))
    return digest.hexdigest()


def snapshot_fingerprint(root: Path) -> str:
    return index_fingerprint(snapshot_index(root))


def base_name(checksum: str) -> str:
    if not isinstance(checksum, str) or not re.fullmatch(r"[a-f0-9]{64}", checksum):
        raise ValueError("Invalid cache base identifier")
    return "base-" + checksum + ".bundle"


def restore_snapshot(ftp, root: Path, tmp: Path, key: bytes, context: dict) -> dict:
    tmp = Path(tempfile.mkdtemp(prefix="restore-", dir=tmp))
    base_file = tmp / "base.bundle"
    base_root = tmp / "base"
    state_name = STATE if remote_size(ftp, STATE) else STATE_PREVIOUS
    legacy = None
    delta_root = tmp / "changes"
    transferred = 0
    if remote_size(ftp, state_name):
        delta_file = tmp / "state.bundle"
        get_bundle(ftp, state_name, delta_file, MAX_DELTA)
        transferred = delta_file.stat().st_size
        _, state = extract_bundle(delta_file, delta_root, key, None)
        if type(state.get("format")) is not int or state["format"] != 2 or state.get("context") != context:
            raise ValueError("Cache state context changed")
        base_id = state.get("base")
        get_bundle(ftp, base_name(base_id), base_file)
        if not hmac.compare_digest(file_hash(base_file), base_id):
            raise ValueError("Cache base does not match its authenticated index")
    else:
        legacy = CURRENT if remote_size(ftp, CURRENT) else PREVIOUS
        get_bundle(ftp, legacy, base_file)
        base_id = file_hash(base_file)
        state = None

    restore_bundle(base_file, base_root, key, context)
    base_index = snapshot_index(base_root)
    if state is not None:
        deletions = state.get("removed")
        if (not isinstance(deletions, list) or len(deletions) > MAX_FILES or
                any(not isinstance(n, str) or n not in base_index for n in deletions) or
                len(deletions) != len(set(deletions))):
            raise ValueError("Invalid cache removals")
        changes = list(files(delta_root))
        combined = dict(base_index)
        removed_set = set(deletions)
        for name in deletions:
            old = base_root / name
            old.unlink()
            parent = old.parent
            while parent != base_root and not any(parent.iterdir()):
                parent.rmdir()
                parent = parent.parent
            del combined[name]
        for changed in changes:
            relative = changed.relative_to(delta_root)
            name = relative.as_posix()
            if name in removed_set:
                raise ValueError("Cache file is both removed and changed")
            dest = base_root / relative
            dest.parent.mkdir(parents=True, exist_ok=True)
            os.replace(changed, dest)
            combined[name] = file_hash(dest)
        if (not combined or len(combined) > MAX_FILES or
                sum((base_root / name).stat().st_size for name in combined) > MAX_EXPANDED or
                state.get("result") != index_fingerprint(combined)):
            raise ValueError("Cache overlay does not reconstruct the expected snapshot")
    else:
        combined = base_index

    if root.exists() or root.is_symlink():
        raise ValueError("Expected clean cache destination")
    # Keep extraction private until both authenticated bundles fully validate.
    base_root.rename(root)
    return {"base": base_id, "base_index": base_index, "effective": index_fingerprint(combined),
            "legacy": legacy, "bytes": base_file.stat().st_size + transferred,
            "base_bytes": base_file.stat().st_size, "count": len(combined)}


def prune_bases(ftp, active: str) -> None:
    # No file outside the cache directory or outside our fixed naming scheme.
    # A retained pointer backup may still reference an earlier valid base.
    try:
        if remote_size(ftp, STATE_PREVIOUS):
            return
        candidates = [n for n in ftp.nlst() if re.fullmatch(r"base-[a-f0-9]{64}\.bundle", n)]
        for name in sorted(candidates)[:16]:
            if name != base_name(active):
                ftp.delete(name)
    except ftplib.all_errors:
        print("::notice::Some obsolete private cache files were retained")


def publish_snapshot(ftp, root: Path, tmp: Path, key: bytes, context: dict,
                     state: dict | None, current_index: dict[str, str]) -> tuple[str, int, int, int]:
    if (not current_index or len(current_index) > MAX_FILES or
            sum((root / name).stat().st_size for name in current_index) > MAX_EXPANDED):
        raise ValueError("Empty or oversized cache")
    result = index_fingerprint(current_index)
    overlay = tmp / "overlay.bundle"
    changed = set()
    removed = []
    if state is not None:
        base_id = state["base"]
        prior = state["base_index"]
        changed = {name for name, checksum in current_index.items() if prior.get(name) != checksum}
        removed = sorted(set(prior) - current_index.keys())
        # Never create a large patch only to discard it afterward.
        expanded = sum((root / path).stat().st_size for path in changed)
        if expanded <= MAX_DELTA * 2 and len(changed) + len(removed) <= MAX_FILES:
            manifest = {"format": 2, "context": context, "base": base_id,
                        "removed": removed, "result": result}
            create_bundle(root, overlay, key, manifest, changed)
            if overlay.stat().st_size <= min(MAX_DELTA, state["base_bytes"] // 2):
                if state["legacy"] is not None:
                    # Existing verified full bundle becomes the immutable base,
                    # without another 43 MB transfer. Old clients must cold-fetch
                    # rather than accept that stale legacy snapshot after downgrade.
                    name = base_name(base_id)
                    if remote_size(ftp, name):
                        # A failed earlier migration may have left an exact prior base.
                        check = tmp / "existing.bundle"
                        get_bundle(ftp, name, check)
                        if not hmac.compare_digest(file_hash(check), base_id):
                            raise ValueError("Existing cache base checksum mismatch")
                        ftp.delete(state["legacy"])
                    else:
                        ftp.rename(state["legacy"], name)
                else:
                    if remote_size(ftp, base_name(base_id)) != state["base_bytes"]:
                        raise ValueError("Verified cache base is no longer present")
                for legacy in (CURRENT, PREVIOUS):
                    if remote_size(ftp, legacy):
                        ftp.delete(legacy)
                publish(ftp, overlay, STATE, STATE_PREVIOUS)
                return "delta", overlay.stat().st_size, len(changed), len(removed)

    full = tmp / "full.bundle"
    create_bundle(root, full, key, context)
    base_id = file_hash(full)
    name = base_name(base_id)
    if remote_size(ftp, name):
        check = tmp / "existing-full.bundle"
        get_bundle(ftp, name, check)
        if not hmac.compare_digest(file_hash(check), base_id):
            raise ValueError("Existing cache base checksum mismatch")
        base_sent = 0
    else:
        publish(ftp, full, name, None)
        base_sent = full.stat().st_size
    # Only change the pointer after a full base has been uploaded and read back.
    manifest = {"format": 2, "context": context, "base": base_id,
                "removed": [], "result": result}
    create_bundle(root, overlay, key, manifest, set())
    for legacy in (CURRENT, PREVIOUS):
        if remote_size(ftp, legacy):
            ftp.delete(legacy)
    publish(ftp, overlay, STATE, STATE_PREVIOUS)
    prune_bases(ftp, base_id)
    return "full", base_sent + overlay.stat().st_size, len(current_index), 0


def transfer(mode: str) -> None:
    root = SOURCE / ".cache"
    key, context = identity()
    marker = Path(os.environ["RUNNER_TEMP"]) / "hosting-cache-state-v2.json"
    ftp = None
    try:
        with tempfile.TemporaryDirectory(prefix=".hosting-cache-", dir=root.parent) as directory:
            tmp = Path(directory)
            if mode == "restore":
                marker.unlink(missing_ok=True)
                ftp = connection()
                private_directory(ftp, create=False)
                state = restore_snapshot(ftp, root, tmp, key, context)
                marker.write_text(json.dumps(state), encoding="utf-8")
                print(f"HOSTING_CACHE_RESTORE=HIT files={state['count']} bytes={state['bytes']}")
                ensure_menu_fresh(root, Path(os.environ["RUNNER_TEMP"]) / "hosting-menu-full-refresh")
                return
            state = json.loads(marker.read_text(encoding="utf-8")) if marker.is_file() else None
            current_index = snapshot_index(root)
            if state is not None and state["effective"] == index_fingerprint(current_index):
                print("HOSTING_CACHE_SAVE=PASS unchanged=true (verified snapshot reused)")
                return
            ftp = connection()
            private_directory(ftp, create=True)
            method, sent, changed, removed = publish_snapshot(ftp, root, tmp, key, context, state, current_index)
            print(f"HOSTING_CACHE_SAVE=PASS mode={method} files={len(current_index)} "
                  f"upload_bytes={sent} changed_from_base={changed} removed_from_base={removed}")
    except (ValueError, RuntimeError, KeyError, zipfile.BadZipFile, *ftplib.all_errors) as exc:
        if mode == "restore":
            print("HOSTING_CACHE_RESTORE=MISS reason=" + type(exc).__name__ + " (fresh WordPress fetch)")
        else:
            raise RuntimeError("Private cache save failed: " + type(exc).__name__) from None
    finally:
        if ftp:
            try:
                ftp.quit()
            except ftplib.all_errors:
                ftp.close()


# Detect existing stale-fallback contracts without changing preview/runtime behavior.
STALE = re.compile(r"giữ [^\n]*(?:cache cũ|redirects\.json cũ)|"
                   r"rebuild từ raw Product cache cũ|dùng cache/fallback|"
                   r"source[=: ]+stale-cache", re.IGNORECASE)


def verify_build(log: Path) -> None:
    with log.open(encoding="utf-8", errors="replace") as stream:
        if any(STALE.search(line) for line in stream):
            raise ValueError("WordPress delta fetch used stale fallback; retry before saving or deploying")
    # A processed-cache hit may not process/copy its referenced images again.
    # Restore only missing image files; never overwrite newly generated assets.
    root = SOURCE / ".cache"
    marker = Path(os.environ.get("RUNNER_TEMP", str(log.parent))) / "hosting-menu-full-refresh"
    if marker.exists():
        menus = root / "menus.json"
        if not menus.is_file():
            raise ValueError("Required full WordPress menu refresh did not produce a menu")
        rows = json.loads(menus.read_text(encoding="utf-8"))
        if not isinstance(rows, list) or not rows:
            raise ValueError("Required full WordPress menu refresh returned no menu")
        print("HOSTING_CACHE_MENU=PASS (fresh menu loaded)")
    images = SOURCE / "dist/client/images"
    count = 0
    for path in files(root):
        relative = path.relative_to(root)
        if relative.parts[0] != "images":
            continue
        dest = images.joinpath(*relative.parts[1:])
        if not dest.exists():
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, dest)
            count += 1
    print(f"HOSTING_CACHE_IMAGES=PASS restored_missing={count}")


def main() -> None:
    mode = sys.argv[1]
    if mode == "configure":
        configure()
    elif mode in ("restore", "save"):
        transfer(mode)
    elif mode == "verify-build":
        verify_build(Path(sys.argv[2]))
    else:
        raise ValueError("Invalid cache command")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, RuntimeError, OSError, KeyError) as exc:
        print("::error::" + str(exc), file=sys.stderr)
        sys.exit(1)

