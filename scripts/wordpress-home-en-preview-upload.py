#!/usr/bin/env python3
"""Upload eight reviewed public homepage WebPs through WordPress APIs only.

No browser, screenshots, media deletion, folder creation, or CAPTCHA solving.
The shared login client stops on challenges. All media are new attachments;
existing preview mappings change only after the uploaded original is verified.
Private preparation data stays in RUNNER_TEMP; public-status.json contains only
allowlisted IDs, public image URLs, image dimensions/hashes, and fixed statuses.
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request


spec = importlib.util.spec_from_file_location("homepage_sync", Path(__file__).with_name("wordpress-home-en-sync.py"))
sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync)
WordPress, PublicWordPress = sync.WordPress, sync.PublicWordPress
SyncError, require = sync.SyncError, sync.require
ORIGIN = sync.ORIGIN
PAGE_ID = 257
PAGE_URL = "https://esc.vn/home"
TABLE_IDS = set(sync.TABLE_PAIRS)
MAX_IMAGE_BYTES = 12_000_000


def webp_dimensions(data: bytes) -> tuple[int, int]:
    require(len(data) >= 30 and data[:4] == b"RIFF" and data[8:12] == b"WEBP"
            and int.from_bytes(data[4:8], "little") + 8 == len(data), "INVALID_WEBP_CONTAINER")
    offset, dimensions, codec = 12, None, None
    while offset + 8 <= len(data):
        kind = data[offset:offset + 4]
        size = int.from_bytes(data[offset + 4:offset + 8], "little")
        chunk = data[offset + 8:offset + 8 + size]
        require(len(chunk) == size, "TRUNCATED_WEBP")
        require(kind not in (b"ANIM", b"ANMF", b"VP8L"), "PREVIEW_MUST_BE_STATIC_LOSSY_WEBP")
        if kind == b"VP8X":
            require(size == 10 and not (chunk[0] & 2), "INVALID_OR_ANIMATED_WEBP")
            dimensions = (int.from_bytes(chunk[4:7], "little") + 1,
                          int.from_bytes(chunk[7:10], "little") + 1)
        elif kind == b"VP8 ":
            require(size >= 10 and chunk[3:6] == b"\x9d\x01\x2a" and codec is None,
                    "INVALID_WEBP_FRAME")
            codec = (int.from_bytes(chunk[6:8], "little") & 0x3fff,
                     int.from_bytes(chunk[8:10], "little") & 0x3fff)
        offset += 8 + size + (size % 2)
    require(offset == len(data) and codec is not None and (dimensions is None or dimensions == codec),
            "WEBP_DIMENSION_MISMATCH")
    require(0 < codec[0] <= 8192 and 0 < codec[1] <= 20000, "PREVIEW_DIMENSIONS_OUT_OF_BOUNDS")
    return codec


def validate_manifest(manifest: dict, directory: Path) -> dict[str, bytes]:
    require(isinstance(manifest, dict) and set(manifest) == {
        "schema_version", "page_id", "page_url", "format", "quality", "items"
    }, "PREVIEW_MANIFEST_FIELDS_INVALID")
    require(manifest["schema_version"] == 1 and manifest["page_id"] == PAGE_ID
            and manifest["page_url"] == PAGE_URL and manifest["format"] == "webp"
            and manifest["quality"] == 80, "PREVIEW_MANIFEST_SCOPE_INVALID")
    items = manifest["items"]
    require(isinstance(items, list) and len(items) == 8
            and {item.get("table_id") for item in items} == TABLE_IDS, "PREVIEW_TABLE_ALLOWLIST_MISMATCH")
    blobs = {}
    for item in items:
        require(set(item) == {"table_id", "file", "sha256", "width", "height"}, "PREVIEW_ITEM_FIELDS_INVALID")
        table_id = item["table_id"]
        require(item["file"] == f"{table_id}-page-{PAGE_ID}.webp"
                and isinstance(item["sha256"], str) and sync.HASH_RE.fullmatch(item["sha256"]) is not None
                and type(item["width"]) is int and type(item["height"]) is int, "PREVIEW_FILE_METADATA_INVALID")
        path = directory / item["file"]
        require(path.resolve().parent == directory.resolve() and path.is_file()
                and 0 < path.stat().st_size <= MAX_IMAGE_BYTES, "PREVIEW_FILE_OUT_OF_BOUNDS")
        data = path.read_bytes()
        require(hashlib.sha256(data).hexdigest() == item["sha256"], "PREVIEW_FILE_HASH_MISMATCH")
        require(webp_dimensions(data) == (item["width"], item["height"]), "PREVIEW_FILE_DIMENSIONS_MISMATCH")
        blobs[table_id] = data
    require(sum(map(len, blobs.values())) <= 64_000_000, "PREVIEW_TOTAL_SIZE_OUT_OF_BOUNDS")
    return blobs


def preview_path(table_id: str) -> str:
    require(table_id in TABLE_IDS, "PREVIEW_WRITE_OUTSIDE_ALLOWLIST")
    return f"/wp-json/api/tablepress/preview?id={table_id}&page_id={PAGE_ID}"


class PublicPreviewWordPress(PublicWordPress):
    def request(self, path, *, form=None, body=None, authenticated=False, allow_missing=False):
        require(form is None and body is None and authenticated is False, "PUBLIC_CLIENT_READ_ONLY")
        if path in {preview_path(table_id) for table_id in TABLE_IDS}:
            return WordPress.request(self, path)
        return super().request(path, allow_missing=allow_missing)


def public_snapshot(public: PublicPreviewWordPress) -> dict:
    en = public.public_page(PAGE_ID)
    require(en.get("slug") == "home" and en.get("status") == "publish" and sync.language(en) == "en",
            "PREVIEW_PAGE_IDENTITY_MISMATCH")
    tables = {table_id: public.table(table_id) for table_id in TABLE_IDS | set(sync.TABLE_PAIRS.values())}
    mappings = {table_id: public.get_json(preview_path(table_id)) for table_id in TABLE_IDS}
    for table_id, value in mappings.items():
        require(value.get("success") is True and value.get("id") == table_id
                and value.get("page_id") == PAGE_ID, "PREVIEW_MAPPING_READ_MISMATCH")
    return {"en_page_sha256": sync.page_hash(en),
            "vn_page_sha256": sync.page_hash(public.public_page(248)),
            "table_sha256": {key: sync.table_hash(value) for key, value in tables.items()},
            "mappings": mappings}


def read_existing_folder(wp: WordPress) -> int:
    user = wp.get_json("/wp-json/wp/v2/users/me?context=edit&_fields=capabilities", authenticated=True)
    require(all(user.get("capabilities", {}).get(capability) is True
                for capability in ("upload_files", "edit_pages", "manage_categories")),
            "PREVIEW_UPLOAD_OR_FOLDER_PERMISSION_UNAVAILABLE")
    taxonomy = wp.get_json("/wp-json/wp/v2/taxonomies/media_folder", authenticated=True)
    require(taxonomy.get("rest_base", "media_folder") == "media_folder"
            and "attachment" in taxonomy.get("types", []), "MEDIA_FOLDER_TAXONOMY_UNEXPECTED")
    terms = wp.get_json("/wp-json/wp/v2/media_folder?per_page=100&search=tablepress", authenticated=True)
    require(isinstance(terms, list), "MEDIA_FOLDER_READ_FAILED")
    matching = [term for term in terms if str(term.get("name", "")).casefold() == "tablepress"]
    require(len(matching) == 1 and type(matching[0].get("id")) is int and matching[0]["id"] > 0,
            "EXISTING_TABLEPRESS_FOLDER_NOT_UNIQUE")
    return matching[0]["id"]


class PreviewWordPress(WordPress):
    def upload_new_media(self, item: dict, data: bytes) -> dict:
        require(item["table_id"] in TABLE_IDS and bool(self.rest_nonce), "MEDIA_UPLOAD_OUTSIDE_SCOPE")
        filename = f"{item['table_id']}-page-{PAGE_ID}-{item['sha256'][:12]}.webp"
        request = urllib.request.Request(ORIGIN + "/wp-json/wp/v2/media", data=data, headers={
            "User-Agent": "ESC-Homepage-Preview-Upload/1.0",
            "Accept": "application/json",
            "Content-Type": "image/webp",
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-WP-Nonce": self.rest_nonce,
        })
        try:
            with self.opener.open(request, timeout=90) as response:
                sync.safe_url(response.url)
                raw = response.read(sync.MAX_RESPONSE_BYTES + 1)
                require(len(raw) <= sync.MAX_RESPONSE_BYTES, "MEDIA_RESPONSE_TOO_LARGE")
                require(response.status == 201, "MEDIA_CREATION_NOT_CONFIRMED_STOP")
        except urllib.error.HTTPError as error:
            body = error.read(sync.MAX_RESPONSE_BYTES).decode("utf-8", errors="replace")
            require(not sync.challenge_present(body), "NEEDS_MANUAL_AUTH")
            raise SyncError(f"MEDIA_UPLOAD_HTTP_{error.code}_STOP_NO_RETRY") from None
        except (urllib.error.URLError, TimeoutError, OSError):
            raise SyncError("MEDIA_UPLOAD_UNCERTAIN_STOP_NO_RETRY") from None
        require(not sync.challenge_present(raw.decode("utf-8", errors="replace")), "NEEDS_MANUAL_AUTH")
        try:
            media = json.loads(raw)
        except (ValueError, UnicodeDecodeError):
            raise SyncError("MEDIA_UPLOAD_RESPONSE_UNCERTAIN_STOP") from None
        require(type(media.get("id")) is int and media["id"] > 0
                and media.get("type") == "attachment" and media.get("mime_type") == "image/webp",
                "MEDIA_UPLOAD_RESPONSE_MISMATCH")
        return media


def public_asset_url(url: str) -> str:
    parsed = urllib.parse.urlsplit(sync.safe_url(url))
    require(parsed.path.startswith("/wp-content/uploads/") and parsed.path.lower().endswith(".webp")
            and not parsed.query and not parsed.fragment, "PUBLIC_MEDIA_URL_INVALID")
    return urllib.parse.urlunsplit(parsed)


def verify_original_image(media: dict, item: dict) -> tuple[str, tuple[int, int]]:
    source_url = public_asset_url(media.get("source_url", ""))
    details = media.get("media_details", {})
    require(type(details.get("width")) is int and type(details.get("height")) is int,
            "MEDIA_DIMENSIONS_UNAVAILABLE")
    original_name = details.get("original_image")
    if original_name:
        # Same rule as core wp_get_original_image_url(): dirname(attachment URL)
        # joined with the explicit original_image filename in attachment metadata.
        require(isinstance(original_name, str) and re.fullmatch(r"[A-Za-z0-9_.-]+\.webp", original_name)
                and ".." not in original_name, "ORIGINAL_IMAGE_METADATA_INVALID")
        image_url = public_asset_url(urllib.parse.urljoin(source_url, original_name))
    else:
        image_url = source_url
        require((details["width"], details["height"]) == (item["width"], item["height"]),
                "MEDIA_DIMENSIONS_CHANGED_WITHOUT_ORIGINAL_METADATA")
    opener = urllib.request.build_opener(sync.SameOriginRedirect())  # No cookies or authentication.
    try:
        with opener.open(urllib.request.Request(image_url, headers={"Accept": "image/webp"}), timeout=45) as response:
            public_asset_url(response.url)
            data = response.read(MAX_IMAGE_BYTES + 1)
    except (urllib.error.URLError, TimeoutError, OSError):
        raise SyncError("PUBLIC_ORIGINAL_IMAGE_UNAVAILABLE") from None
    require(len(data) <= MAX_IMAGE_BYTES and hashlib.sha256(data).hexdigest() == item["sha256"],
            "PUBLIC_ORIGINAL_IMAGE_HASH_MISMATCH")
    dimensions = webp_dimensions(data)
    require(dimensions == (item["width"], item["height"]), "PUBLIC_ORIGINAL_IMAGE_DIMENSIONS_MISMATCH")
    return image_url, (details["width"], details["height"])


def validate_status(status: dict):
    require(set(status) == {"schema_version", "manifest_sha256", "status", "page_id", "page_url", "items"}
            and status["schema_version"] == 1 and sync.HASH_RE.fullmatch(status["manifest_sha256"])
            and status["status"] in {"plan_ready", "applying", "verified", "stopped_review_before_retry"}
            and status["page_id"] == PAGE_ID and status["page_url"] == PAGE_URL
            and isinstance(status["items"], list) and len(status["items"]) == 8
            and {item.get("table_id") for item in status["items"]} == TABLE_IDS,
            "PUBLIC_STATUS_WHITELIST_FAILED")
    for item in status["items"]:
        require(set(item) <= {"table_id", "sha256", "width", "height", "phase", "attachment_id",
                             "image_url", "media_width", "media_height"}
                and {"table_id", "sha256", "width", "height", "phase"} <= set(item)
                and item.get("table_id") in TABLE_IDS
                and item.get("phase") in {"pending", "uploading", "uploaded", "mapping", "verified"}
                and sync.HASH_RE.fullmatch(str(item.get("sha256", ""))) is not None,
                "PUBLIC_STATUS_ITEM_INVALID")
        for key in ("width", "height", "attachment_id", "media_width", "media_height"):
            if key in item:
                require(type(item[key]) is int and item[key] > 0, "PUBLIC_STATUS_DIMENSION_INVALID")
        if "image_url" in item:
            public_asset_url(item["image_url"])


def write_status(path: Path, status: dict, private_values=()):
    validate_status(status)
    sync.write_json(path, status, private_values)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--manifest-sha256", default="")
    parser.add_argument("--mode", choices=("plan", "apply"))
    parser.add_argument("--request-file", type=Path)
    parser.add_argument("--workflow-config", action="store_true")
    parser.add_argument("--validate-only", action="store_true")
    parser.add_argument("--validate-public-output", action="store_true")
    parser.add_argument("--prepared", type=Path)
    parser.add_argument("--output-dir", type=Path, default=Path("artifacts/home-en-previews"))
    args = parser.parse_args()
    if args.request_file:
        require(args.mode is None and not args.manifest_sha256, "AMBIGUOUS_PREVIEW_REQUEST")
        request = sync.read_request(args.request_file)
        args.mode, args.manifest_sha256 = request["mode"], request["manifest_sha256"]
    args.mode = args.mode or "plan"
    manifest_bytes = args.manifest.read_bytes()
    manifest_sha = hashlib.sha256(manifest_bytes).hexdigest()
    manifest = json.loads(manifest_bytes)
    blobs = validate_manifest(manifest, args.manifest.parent)
    require(not args.manifest_sha256 or args.manifest_sha256 == manifest_sha, "PREVIEW_MANIFEST_CHECKSUM_MISMATCH")
    if args.workflow_config:
        require(bool(args.manifest_sha256) and os.environ.get("GITHUB_OUTPUT"), "WORKFLOW_CHECKSUM_OR_OUTPUT_MISSING")
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as stream:
            stream.write(f"mode={args.mode}\nmanifest_sha256={manifest_sha}\n")
        print("PREVIEW_CONFIG_VALID")
        return 0
    if args.validate_only:
        print("PREVIEW_MANIFEST_VALID: eight bounded WebP captures, checksums and dimensions")
        return 0
    if args.validate_public_output:
        status_path = args.output_dir / "public-status.json"
        if status_path.exists():
            status = json.loads(status_path.read_text(encoding="utf-8"))
            validate_status(status)
            require(status["manifest_sha256"] == manifest_sha, "PUBLIC_STATUS_MANIFEST_MISMATCH")
            expected = {item["table_id"]: item for item in manifest["items"]}
            require(all(all(item[key] == expected[item["table_id"]][key] for key in ("sha256", "width", "height"))
                        for item in status["items"]), "PUBLIC_STATUS_CAPTURE_MISMATCH")
            sync.assert_backup_safe(status, [])
        print("PUBLIC_PREVIEW_OUTPUT_VALID: eight reviewed captures and allowlisted status only")
        return 0
    require(args.mode != "apply" or (args.manifest_sha256 and args.prepared), "APPLY_REQUIRES_CHECKSUM_AND_PREPARED")
    prepared_path = args.prepared or Path(os.environ.get("RUNNER_TEMP", tempfile.gettempdir())) / "esc-home-en-preview" / "prepared.json"
    require(not prepared_path.resolve().is_relative_to(args.output_dir.resolve()), "PRIVATE_SNAPSHOT_OUTSIDE_ARTIFACTS_REQUIRED")
    public = PublicPreviewWordPress()
    before = public_snapshot(public)
    wp = PreviewWordPress()
    wp.login()
    folder_id = read_existing_folder(wp)
    require(public_snapshot(public) == before, "CMS_CHANGED_DURING_PREVIEW_PREFLIGHT")
    prepared = {"manifest_sha256": manifest_sha, "public": before, "folder_id": folder_id}
    status = {"schema_version": 1, "manifest_sha256": manifest_sha, "status": "plan_ready",
              "page_id": PAGE_ID, "page_url": PAGE_URL,
              "items": [{key: item[key] for key in ("table_id", "sha256", "width", "height")}
                        | {"phase": "pending"} for item in manifest["items"]]}
    status_path = args.output_dir / "public-status.json"
    if args.mode == "plan":
        sync.write_json(prepared_path, prepared, wp.private_values)
        write_status(status_path, status, wp.private_values)
        print("PREVIEW_PLAN_READY: existing folder and public mappings checked; no CMS content changed")
        return 0
    require(json.loads(prepared_path.read_text(encoding="utf-8")) == prepared, "PREVIEW_SNAPSHOT_CHANGED_REPLAN_REQUIRED")
    status["status"] = "applying"
    write_status(status_path, status, wp.private_values)
    try:
        for item, record in zip(manifest["items"], status["items"]):
            table_id = item["table_id"]
            require(public.get_json(preview_path(table_id)) == before["mappings"][table_id], "PREVIEW_MAPPING_CHANGED_BEFORE_UPLOAD")
            record["phase"] = "uploading"
            write_status(status_path, status, wp.private_values)
            media = wp.upload_new_media(item, blobs[table_id])
            record.update(attachment_id=media["id"], phase="uploaded")
            write_status(status_path, status, wp.private_values)
            media = wp.get_json(f"/wp-json/wp/v2/media/{media['id']}?context=edit", authenticated=True)
            existing_terms = media.get("media_folder")
            require(isinstance(existing_terms, list) and all(type(value) is int for value in existing_terms),
                    "MEDIA_FOLDER_ASSIGNMENT_FIELD_UNAVAILABLE")
            terms = sorted(set(existing_terms + [folder_id]))
            raw, _, _ = wp.request(f"/wp-json/wp/v2/media/{record['attachment_id']}", authenticated=True, body={
                "title": f"{table_id}-page-{PAGE_ID}", "alt_text": f"ESC Table {table_id} on English homepage",
                "caption": "", "description": f"Public section preview from {PAGE_URL}", "media_folder": terms,
            })
            media = json.loads(raw)
            require(media.get("id") == record["attachment_id"] and media.get("mime_type") == "image/webp"
                    and sorted(media.get("media_folder", [])) == terms, "MEDIA_FOLDER_ASSIGNMENT_NOT_VERIFIED")
            image_url, media_dimensions = verify_original_image(media, item)
            record.update(image_url=image_url, media_width=media_dimensions[0], media_height=media_dimensions[1], phase="mapping")
            write_status(status_path, status, wp.private_values)
            require(public.get_json(preview_path(table_id)) == before["mappings"][table_id], "PREVIEW_MAPPING_CHANGED_BEFORE_SAVE")
            wp.request("/wp-json/api/tablepress/preview", authenticated=True, body={
                "id": table_id, "page_id": PAGE_ID, "image": image_url,
                "attachment_id": record["attachment_id"], "width": item["width"], "height": item["height"],
                "page_url": PAGE_URL,
            })
            actual = public.get_json(preview_path(table_id))
            require(actual.get("page_specific") is True and actual.get("source") == "page"
                    and actual.get("attachment_id") == record["attachment_id"] and actual.get("image") == image_url
                    and actual.get("image_url") == image_url and actual.get("width") == item["width"]
                    and actual.get("height") == item["height"] and actual.get("page_url") == PAGE_URL,
                    "PUBLIC_PREVIEW_MAPPING_NOT_VERIFIED")
            record["phase"] = "verified"
            write_status(status_path, status, wp.private_values)
            print("PREVIEW_VERIFIED=" + table_id)
        after = public_snapshot(public)
        require(all(after[key] == before[key] for key in ("en_page_sha256", "vn_page_sha256", "table_sha256")),
                "PAGE_OR_TABLE_CONTENT_CHANGED_DURING_PREVIEW_UPDATE")
        status["status"] = "verified"
        write_status(status_path, status, wp.private_values)
        print("PREVIEW_APPLY_VERIFIED: eight public originals mapped; all page/table content hashes unchanged; old media retained")
        return 0
    except Exception:
        status["status"] = "stopped_review_before_retry"
        write_status(status_path, status, wp.private_values)
        raise


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except SyncError as error:
        print("STOP: " + str(error), file=sys.stderr)
        raise SystemExit(2)
    except Exception as error:
        print("STOP: PREVIEW_UNEXPECTED_" + type(error).__name__ + "_REVIEW_BEFORE_RETRY", file=sys.stderr)
        raise SystemExit(3)
