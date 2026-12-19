#!/usr/bin/env python3
"""Replace only page 257's three-domain CSS banner with the exact public VN block.

Uses the existing standard WordPress HTTP login; challenges stop the operation.
No table, menu, media, preview, source-page, or deployment writes are permitted.
Private edit-context backup stays on ephemeral runner disk. Uploaded artifacts
contain only public rendered content from a separate no-cookie client or fixed
status fields. Default mode is plan; apply requires a matching prepared snapshot.
"""

from __future__ import annotations

import argparse
import hashlib
from html.parser import HTMLParser
import importlib.util
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import urllib.parse


spec = importlib.util.spec_from_file_location(
    "homepage_sync", Path(__file__).with_name("wordpress-home-en-sync.py"))
sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync)
require, SyncError = sync.require, sync.SyncError
SOURCE_ID, TARGET_ID = 248, 257
BANNER_IMAGE = "/wp-content/uploads/2026/11/banner_ESC_bo_3_ten_mien_1280x200.webp"
BANNER_LINK = "https://member.esc.vn/domain/domainsearch.php"
METADATA_KEYS = ("id", "slug", "status", "type", "parent", "menu_order", "template",
                 "title", "acf", "featured_media", "author", "comment_status", "ping_status")
PHASES = {"plan_ready", "applying", "verified", "stopped_before_write",
          "stopped_review_before_retry"}


def text_hash(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def valid_hash(value) -> bool:
    return isinstance(value, str) and sync.HASH_RE.fullmatch(value) is not None


class SourceBanner(HTMLParser):
    def __init__(self, document):
        super().__init__()
        self.tags, self.ends = [], []
        self.feed(document)

    def handle_starttag(self, tag, attrs):
        require(tag in {"div", "a", "img"}, "SOURCE_BANNER_TAG_OUTSIDE_SCOPE")
        values = dict(attrs)
        require(not any(key.lower().startswith("on") for key in values),
                "SOURCE_BANNER_EVENT_HANDLER_REFUSED")
        if tag == "a":
            require(values.get("href") == BANNER_LINK, "SOURCE_BANNER_LINK_MISMATCH")
        if tag == "img":
            require(values.get("src") == BANNER_IMAGE, "SOURCE_BANNER_IMAGE_MISMATCH")
        self.tags.append(tag)

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag != "img":
            self.handle_endtag(tag)

    def handle_endtag(self, tag):
        self.ends.append(tag)

    def handle_data(self, data):
        require(not data.strip(), "SOURCE_BANNER_NOT_IMAGE_ONLY")


def validate_manifest(manifest):
    require(isinstance(manifest, dict) and set(manifest) == {
        "schema_version", "source_page", "target_page", "source_banner_html", "target_banner_html"
    } and manifest["schema_version"] == 1, "BANNER_MANIFEST_FIELDS_INVALID")
    for role, page_id, slug in (("source_page", SOURCE_ID, "trang-chu"),
                                ("target_page", TARGET_ID, "home")):
        page = manifest[role]
        require(isinstance(page, dict) and set(page) == {
            "id", "slug", "expected_sha256", "expected_content_sha256"
        } and page["id"] == page_id and page["slug"] == slug
                and valid_hash(page["expected_sha256"])
                and valid_hash(page["expected_content_sha256"]), "BANNER_PAGE_SCOPE_INVALID")
    source, target = manifest["source_banner_html"], manifest["target_banner_html"]
    require(isinstance(source, str) and 0 < len(source) <= 4096
            and isinstance(target, str) and 0 < len(target) <= 30000
            and "[table" not in source.lower() and "[table" not in target.lower(),
            "BANNER_FRAGMENT_SCOPE_INVALID")
    parsed = SourceBanner(source)
    require(parsed.tags == ["div", "a", "img"] and parsed.ends == ["a", "div"],
            "SOURCE_BANNER_STRUCTURE_MISMATCH")
    require(re.fullmatch(r'<section\s+class="esc-home-en-domain-launch"[^>]*>[\s\S]*</section>', target)
            is not None and target.count("<section") == 1 and target.count("</section>") == 1,
            "TARGET_BANNER_NOT_SINGLE_EXPECTED_SECTION")


class PublicBannerWordPress(sync.PublicWordPress):
    def request(self, path, *, form=None, body=None, authenticated=False, allow_missing=False):
        parsed = urllib.parse.urlsplit(sync.safe_url(path))
        require(parsed.path in {f"/wp-json/wp/v2/pages/{SOURCE_ID}",
                                f"/wp-json/wp/v2/pages/{TARGET_ID}"}
                and parsed.query == "context=view", "PUBLIC_BANNER_ENDPOINT_OUTSIDE_SCOPE")
        return super().request(path, form=form, body=body, authenticated=authenticated,
                               allow_missing=allow_missing)


class BannerWordPress(sync.WordPress):
    def request(self, path, *, form=None, body=None, authenticated=False, allow_missing=False):
        parsed = urllib.parse.urlsplit(sync.safe_url(path))
        if form is not None:
            require(parsed.path == "/wp-login.php" and not parsed.query and body is None
                    and not authenticated, "FORM_WRITE_OUTSIDE_STANDARD_LOGIN")
        elif body is not None:
            require(parsed.path == f"/wp-json/wp/v2/pages/{TARGET_ID}" and not parsed.query
                    and authenticated and isinstance(body, dict) and set(body) == {"content"}
                    and isinstance(body["content"], str), "WRITE_OUTSIDE_PAGE257_CONTENT")
        else:
            require((parsed.path in {"/wp-admin/", "/wp-login.php"} and not authenticated)
                    or (parsed.path == "/wp-admin/admin-ajax.php" and parsed.query == "action=rest-nonce"
                        and not authenticated)
                    or (parsed.path == f"/wp-json/wp/v2/pages/{TARGET_ID}"
                        and parsed.query == "context=edit" and authenticated),
                    "PRIVATE_BANNER_READ_OUTSIDE_SCOPE")
        return super().request(path, form=form, body=body, authenticated=authenticated,
                               allow_missing=allow_missing)


def replace_banner(content, manifest):
    old, new = manifest["target_banner_html"], manifest["source_banner_html"]
    require(isinstance(content, str) and content.count(old) == 1 and new not in content,
            "TARGET_BANNER_OCCURRENCE_MISMATCH")
    before, after = content.split(old)
    desired = before + new + after
    require(desired.split(new) == [before, after]
            and re.findall(r"\[table\b[^\]]*\]", content) == re.findall(r"\[table\b[^\]]*\]", desired),
            "CONTENT_OUTSIDE_BANNER_CHANGED")
    return desired


def public_preflight(public, manifest):
    pages = {}
    for role, expected_language in (("source_page", "vi"), ("target_page", "en")):
        expected = manifest[role]
        page = public.public_page(expected["id"])
        content = page.get("content", {}).get("rendered")
        require(page.get("slug") == expected["slug"] and page.get("status") == "publish"
                and sync.language(page) == expected_language and isinstance(content, str)
                and page.get("content", {}).get("protected") is False,
                "PUBLIC_PAGE_IDENTITY_MISMATCH")
        require(sync.page_hash(page) == expected["expected_sha256"]
                and text_hash(content) == expected["expected_content_sha256"],
                "PUBLIC_PAGE_CHANGED_REPLAN_REQUIRED")
        pages[role] = page
    require(pages["source_page"]["content"]["rendered"].count(manifest["source_banner_html"]) == 1,
            "SOURCE_BANNER_NOT_EXACT_CURRENT_VI_BLOCK")
    replace_banner(pages["target_page"]["content"]["rendered"], manifest)
    return pages


def build_public_backup(pages, manifest_sha):
    backup = {"schema_version": 1, "manifest_sha256": manifest_sha, "provenance": {}}
    for role, page in pages.items():
        content = page["content"]["rendered"]
        backup[role] = {"id": page["id"], "slug": page["slug"], "status": "publish",
                        "page_sha256": sync.page_hash(page), "content_rendered": content,
                        "content_sha256": text_hash(content)}
        backup["provenance"][role] = f"{sync.ORIGIN}/wp-json/wp/v2/pages/{page['id']}?context=view"
    return backup


def validate_public_backup(backup, manifest, manifest_sha):
    require(isinstance(backup, dict) and set(backup) == {
        "schema_version", "manifest_sha256", "provenance", "source_page", "target_page"
    } and backup["schema_version"] == 1 and backup["manifest_sha256"] == manifest_sha
            and set(backup["provenance"]) == {"source_page", "target_page"},
            "PUBLIC_BACKUP_WHITELIST_FAILED")
    for role in ("source_page", "target_page"):
        value, expected = backup[role], manifest[role]
        require(isinstance(value, dict) and set(value) == {
            "id", "slug", "status", "page_sha256", "content_rendered", "content_sha256"
        } and value["id"] == expected["id"] and value["slug"] == expected["slug"]
                and value["status"] == "publish" and isinstance(value["content_rendered"], str)
                and value["page_sha256"] == expected["expected_sha256"]
                and value["content_sha256"] == expected["expected_content_sha256"]
                and text_hash(value["content_rendered"]) == expected["expected_content_sha256"]
                and backup["provenance"][role] ==
                    f"{sync.ORIGIN}/wp-json/wp/v2/pages/{expected['id']}?context=view",
                "PUBLIC_BACKUP_CONTENT_HASH_OR_WHITELIST_FAILED")
    sync.assert_backup_safe(backup, [])


def validate_status(status, manifest_sha):
    require(isinstance(status, dict) and set(status) == {
        "schema_version", "manifest_sha256", "page_id", "phase", "content_post_attempted"
    } and status["schema_version"] == 1 and status["manifest_sha256"] == manifest_sha
            and status["page_id"] == TARGET_ID and status["phase"] in PHASES
            and type(status["content_post_attempted"]) is bool, "PUBLIC_STATUS_WHITELIST_FAILED")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--manifest-sha256", default="")
    parser.add_argument("--mode", choices=("plan", "apply"))
    parser.add_argument("--request-file", type=Path)
    parser.add_argument("--workflow-config", action="store_true")
    parser.add_argument("--validate-only", action="store_true")
    parser.add_argument("--validate-public-output", action="store_true")
    parser.add_argument("--prepared", type=Path)
    parser.add_argument("--output-dir", type=Path, default=Path("artifacts/home-en-banner"))
    args = parser.parse_args()
    if args.request_file:
        require(args.mode is None and not args.manifest_sha256, "AMBIGUOUS_BANNER_REQUEST")
        request = sync.read_request(args.request_file)
        args.mode, args.manifest_sha256 = request["mode"], request["manifest_sha256"]
    args.mode = args.mode or "plan"
    data = args.manifest.read_bytes()
    manifest_sha = hashlib.sha256(data).hexdigest()
    manifest = json.loads(data)
    validate_manifest(manifest)
    if args.manifest_sha256:
        require(valid_hash(args.manifest_sha256) and args.manifest_sha256 == manifest_sha,
                "BANNER_MANIFEST_CHECKSUM_MISMATCH")
    if args.workflow_config:
        require(bool(args.manifest_sha256) and bool(os.environ.get("GITHUB_OUTPUT")),
                "WORKFLOW_CONFIG_REQUIRES_CHECKSUM_AND_OUTPUT")
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
            output.write(f"mode={args.mode}\nmanifest_sha256={manifest_sha}\n")
        print("BANNER_CONFIG_VALID: page257 banner only; " + args.mode)
        return 0
    if args.validate_only:
        print("BANNER_MANIFEST_VALID: exact VN image block; one EN section")
        return 0
    backup_path = args.output_dir / "public-backup.json"
    status_path = args.output_dir / "public-status.json"
    if args.validate_public_output:
        validate_public_backup(json.loads(backup_path.read_text()), manifest, manifest_sha)
        validate_status(json.loads(status_path.read_text()), manifest_sha)
        print("BANNER_PUBLIC_OUTPUT_VALID: public rendered content and fixed status only")
        return 0
    if args.mode == "apply":
        require(bool(args.manifest_sha256) and args.prepared is not None,
                "BANNER_APPLY_REQUIRES_CHECKSUM_AND_PREPARED_PLAN")
    temporary_root = Path(os.environ.get("RUNNER_TEMP", tempfile.gettempdir())).resolve()
    private_path = args.prepared or temporary_root / "esc-home-en-banner" / "prepared.json"
    require(private_path.resolve().is_relative_to(temporary_root)
            and not private_path.resolve().is_relative_to(args.output_dir.resolve()),
            "PRIVATE_SNAPSHOT_MUST_STAY_ON_EPHEMERAL_DISK")
    public = PublicBannerWordPress()
    pages = public_preflight(public, manifest)
    backup = build_public_backup(pages, manifest_sha)
    validate_public_backup(backup, manifest, manifest_sha)
    if args.mode == "plan":
        sync.write_json(backup_path, backup)
    else:
        previous = json.loads(backup_path.read_text())
        validate_public_backup(previous, manifest, manifest_sha)
        require(previous == backup, "PUBLIC_BACKUP_CHANGED_REPLAN_REQUIRED")
    status = {"schema_version": 1, "manifest_sha256": manifest_sha, "page_id": TARGET_ID,
              "phase": "stopped_before_write", "content_post_attempted": False}
    wp = BannerWordPress()
    try:
        wp.login()
        original = wp.private_page(TARGET_ID)
        desired = replace_banner(original["content"]["raw"], manifest)
        snapshot = {"manifest_sha256": manifest_sha, "original_target_page": original,
                    "desired_content": desired}
        sync.assert_backup_safe(snapshot, wp.private_values)
        require(public_preflight(public, manifest) == pages, "PAGE_CHANGED_DURING_PREPARATION")
        if args.mode == "plan":
            sync.write_json(private_path, snapshot, wp.private_values)
            status["phase"] = "plan_ready"
            print("BANNER_PLAN_READY: one section; exact VN image; all other EN bytes preserved")
        else:
            require(sync.digest(json.loads(private_path.read_text())) == sync.digest(snapshot),
                    "PRIVATE_SNAPSHOT_CHANGED_REPLAN_REQUIRED")
            require(sync.digest(wp.private_page(TARGET_ID)) == sync.digest(original),
                    "TARGET_PAGE_CHANGED_BEFORE_WRITE")
            status.update(phase="applying", content_post_attempted=True)
            sync.write_json(status_path, status)
            wp.write_page_content(desired)
            after = wp.private_page(TARGET_ID)
            require(after.get("content", {}).get("raw") == desired,
                    "PERSISTED_BANNER_CONTENT_MISMATCH")
            require(all(after.get(key) == original.get(key) for key in METADATA_KEYS),
                    "PAGE_METADATA_CHANGED_UNEXPECTEDLY")
            public_after = public.public_page(TARGET_ID)
            require(public_after.get("content", {}).get("rendered") ==
                    replace_banner(pages["target_page"]["content"]["rendered"], manifest),
                    "PUBLIC_CONTENT_CHANGED_OUTSIDE_BANNER")
            require(sync.page_hash(public.public_page(SOURCE_ID)) == manifest["source_page"]["expected_sha256"],
                    "VIETNAMESE_SOURCE_CHANGED")
            status["phase"] = "verified"
            print("BANNER_APPLY_VERIFIED: exact VN banner; other EN content and VN page unchanged")
        validate_status(status, manifest_sha)
        sync.write_json(status_path, status)
        return 0
    except Exception:
        status["phase"] = ("stopped_review_before_retry" if status["content_post_attempted"]
                           else "stopped_before_write")
        validate_status(status, manifest_sha)
        sync.write_json(status_path, status)
        raise


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except SyncError as error:
        print("STOP: " + str(error), file=sys.stderr)
        raise SystemExit(2)
    except Exception:
        print("STOP: BANNER_UNEXPECTED_FAILURE_NO_RETRY", file=sys.stderr)
        raise SystemExit(3)
