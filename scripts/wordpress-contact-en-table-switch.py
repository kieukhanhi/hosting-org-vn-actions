#!/usr/bin/env python3
"""Switch one English Contact form reference to the existing contact_00_en table.

The renderer consumes the outer preview wrapper's data-table-id, so the single
contact_00 wrapper is replaced by a plain EN shortcode. Everything outside that
wrapper stays byte-identical. No table, CTA, preview, other page, or deployment
is written. Authentication reuses the standard WordPress client, which stops
on challenges. Private backups remain in RUNNER_TEMP and never become artifacts.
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
import urllib.parse


spec = importlib.util.spec_from_file_location(
    "homepage_sync", Path(__file__).with_name("wordpress-home-en-sync.py"))
sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync)
require, SyncError = sync.require, sync.SyncError
PAGE_ID, VI_PAGE_ID = 47224, 47222
TABLE_IDS = {"contact_00", "contact_00_en"}
OLD_SHORTCODE, NEW_SHORTCODE = "[table id=contact_00 /]", "[table id=contact_00_en /]"
WRAPPER = re.compile(r'<div\b(?=[^>]*\bclass="[^"]*\btablepress-preview-wrap\b[^"]*")'
                     r'(?=[^>]*\bdata-table-id="contact_00")[^>]*>[\s\S]*?</div>')
SHORTCODES = re.compile(r"\[table\b[^\]]*\]")
METADATA_KEYS = ("id", "slug", "status", "type", "parent", "menu_order", "template",
                 "title", "acf", "featured_media", "author", "comment_status", "ping_status")
PHASES = {"plan_ready", "applying", "verified", "stopped_before_write",
          "stopped_review_before_retry"}


def text_hash(value):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def valid_hash(value):
    return isinstance(value, str) and sync.HASH_RE.fullmatch(value) is not None


def validate_manifest(manifest):
    require(isinstance(manifest, dict) and set(manifest) == {
        "schema_version", "target_page", "vietnamese_page_sha256", "table_sha256",
        "old_wrapper_html", "new_shortcode"
    } and manifest["schema_version"] == 1, "CONTACT_MANIFEST_FIELDS_INVALID")
    page = manifest["target_page"]
    require(isinstance(page, dict) and set(page) == {
        "id", "slug", "expected_sha256", "expected_content_sha256"
    } and page["id"] == PAGE_ID and page["slug"] == "contact"
            and valid_hash(page["expected_sha256"]) and valid_hash(page["expected_content_sha256"])
            and valid_hash(manifest["vietnamese_page_sha256"]), "CONTACT_PAGE_SCOPE_INVALID")
    tables = manifest["table_sha256"]
    require(isinstance(tables, dict) and set(tables) == TABLE_IDS
            and all(valid_hash(value) for value in tables.values()), "CONTACT_TABLE_GUARDS_INVALID")
    old = manifest["old_wrapper_html"]
    require(manifest["new_shortcode"] == NEW_SHORTCODE and isinstance(old, str)
            and 0 < len(old) <= 5000 and WRAPPER.fullmatch(old) is not None
            and len(re.findall(r"<div\b", old)) == 1 and old.count("</div>") == 1
            and SHORTCODES.findall(old) == [OLD_SHORTCODE] and "contact_01" not in old,
            "CONTACT_WRAPPER_SCOPE_INVALID")


def replace_wrapper(content, manifest):
    old = manifest["old_wrapper_html"]
    require(isinstance(content, str) and content.count(old) == 1
            and content.count(OLD_SHORTCODE) == 1 and NEW_SHORTCODE not in content
            and len(WRAPPER.findall(content)) == 1, "CONTACT_WRAPPER_OCCURRENCE_MISMATCH")
    prefix, suffix = content.split(old)
    desired = prefix + NEW_SHORTCODE + suffix
    require(desired.split(NEW_SHORTCODE) == [prefix, suffix]
            and SHORTCODES.findall(desired) == [NEW_SHORTCODE if value == OLD_SHORTCODE else value
                                              for value in SHORTCODES.findall(content)]
            and OLD_SHORTCODE not in desired, "CONTACT_CONTENT_OUTSIDE_REFERENCE_CHANGED")
    return desired


class PublicContactWordPress(sync.PublicWordPress):
    def request(self, path, *, form=None, body=None, authenticated=False, allow_missing=False):
        require(form is None and body is None and not authenticated and not allow_missing,
                "PUBLIC_CONTACT_CLIENT_READ_ONLY")
        parsed = urllib.parse.urlsplit(sync.safe_url(path))
        require((parsed.path in {f"/wp-json/wp/v2/pages/{PAGE_ID}",
                                 f"/wp-json/wp/v2/pages/{VI_PAGE_ID}"}
                 and parsed.query == "context=view")
                or (parsed.path in {"/wp-json/tablepress/v1/table/" + key for key in TABLE_IDS}
                    and not parsed.query), "PUBLIC_CONTACT_ENDPOINT_OUTSIDE_SCOPE")
        # PublicWordPress.__init__ creates an opener without cookies or credentials.
        return sync.WordPress.request(self, path)


class ContactWordPress(sync.WordPress):
    def request(self, path, *, form=None, body=None, authenticated=False, allow_missing=False):
        parsed = urllib.parse.urlsplit(sync.safe_url(path))
        if form is not None:
            require(parsed.path == "/wp-login.php" and not parsed.query and body is None
                    and not authenticated, "FORM_WRITE_OUTSIDE_STANDARD_LOGIN")
        elif body is not None:
            require(parsed.path == f"/wp-json/wp/v2/pages/{PAGE_ID}" and not parsed.query
                    and authenticated and isinstance(body, dict) and set(body) == {"content"}
                    and isinstance(body["content"], str), "WRITE_OUTSIDE_CONTACT_PAGE_CONTENT")
        else:
            require((parsed.path in {"/wp-admin/", "/wp-login.php"} and not authenticated)
                    or (parsed.path == "/wp-admin/admin-ajax.php" and parsed.query == "action=rest-nonce"
                        and not authenticated)
                    or (parsed.path == f"/wp-json/wp/v2/pages/{PAGE_ID}"
                        and parsed.query == "context=edit" and authenticated),
                    "PRIVATE_CONTACT_READ_OUTSIDE_SCOPE")
        return super().request(path, form=form, body=body, authenticated=authenticated,
                               allow_missing=allow_missing)

    def write_page_content(self, content):
        # The inherited homepage writer hardcodes257; never call it for Contact.
        raw, _, _ = self.request(f"/wp-json/wp/v2/pages/{PAGE_ID}",
                                 body={"content": content}, authenticated=True)
        try:
            result = json.loads(raw)
        except (ValueError, UnicodeDecodeError):
            raise SyncError("CONTACT_SAVE_RESPONSE_UNCERTAIN_STOP") from None
        require(result.get("id") == PAGE_ID, "CONTACT_SAVE_REJECTED_STOP")


def protected_hashes(public, manifest):
    vi = public.public_page(VI_PAGE_ID)
    require(vi.get("slug") == "lien-he" and vi.get("status") == "publish"
            and sync.language(vi) == "vi", "VI_CONTACT_IDENTITY_MISMATCH")
    result = {"vietnamese_page_sha256": sync.page_hash(vi),
              "table_sha256": {key: sync.table_hash(public.table(key)) for key in sorted(TABLE_IDS)}}
    require(result["vietnamese_page_sha256"] == manifest["vietnamese_page_sha256"]
            and result["table_sha256"] == manifest["table_sha256"],
            "VI_PAGE_OR_EXISTING_TABLE_CHANGED_REPLAN_REQUIRED")
    return result


def public_preflight(public, manifest):
    page = public.public_page(PAGE_ID)
    content = page.get("content", {}).get("rendered")
    require(page.get("slug") == "contact" and page.get("status") == "publish"
            and sync.language(page) == "en" and page.get("acf", {}).get("origin_page_id") == VI_PAGE_ID
            and isinstance(content, str) and page.get("content", {}).get("protected") is False,
            "CONTACT_PAGE_IDENTITY_MISMATCH")
    require(sync.page_hash(page) == manifest["target_page"]["expected_sha256"]
            and text_hash(content) == manifest["target_page"]["expected_content_sha256"],
            "CONTACT_PAGE_CHANGED_REPLAN_REQUIRED")
    replace_wrapper(content, manifest)
    return page, protected_hashes(public, manifest)


def build_public_backup(page, protected, manifest_sha):
    return {"schema_version": 1, "manifest_sha256": manifest_sha,
            "provenance": {"target_page": f"{sync.ORIGIN}/wp-json/wp/v2/pages/{PAGE_ID}?context=view",
                           "vietnamese_page": f"{sync.ORIGIN}/wp-json/wp/v2/pages/{VI_PAGE_ID}?context=view",
                           "tables": {key: f"{sync.ORIGIN}/wp-json/tablepress/v1/table/{key}"
                                      for key in sorted(TABLE_IDS)}},
            "target_page": {"id": PAGE_ID, "slug": "contact", "page_sha256": sync.page_hash(page),
                            "content_rendered": page["content"]["rendered"],
                            "content_sha256": text_hash(page["content"]["rendered"])},
            **protected}


def validate_public_backup(backup, manifest, manifest_sha):
    require(isinstance(backup, dict) and set(backup) == {
        "schema_version", "manifest_sha256", "provenance", "target_page",
        "vietnamese_page_sha256", "table_sha256"
    } and backup["schema_version"] == 1 and backup["manifest_sha256"] == manifest_sha,
            "CONTACT_PUBLIC_BACKUP_WHITELIST_FAILED")
    page, expected = backup["target_page"], manifest["target_page"]
    require(isinstance(page, dict) and set(page) == {
        "id", "slug", "page_sha256", "content_rendered", "content_sha256"
    } and page["id"] == PAGE_ID and page["slug"] == "contact"
            and page["page_sha256"] == expected["expected_sha256"]
            and page["content_sha256"] == expected["expected_content_sha256"]
            and isinstance(page["content_rendered"], str)
            and text_hash(page["content_rendered"]) == expected["expected_content_sha256"]
            and backup["vietnamese_page_sha256"] == manifest["vietnamese_page_sha256"]
            and backup["table_sha256"] == manifest["table_sha256"],
            "CONTACT_PUBLIC_CONTENT_OR_HASH_MISMATCH")
    provenance = {"target_page": f"{sync.ORIGIN}/wp-json/wp/v2/pages/{PAGE_ID}?context=view",
                  "vietnamese_page": f"{sync.ORIGIN}/wp-json/wp/v2/pages/{VI_PAGE_ID}?context=view",
                  "tables": {key: f"{sync.ORIGIN}/wp-json/tablepress/v1/table/{key}" for key in sorted(TABLE_IDS)}}
    require(backup["provenance"] == provenance, "CONTACT_PUBLIC_PROVENANCE_MISMATCH")
    sync.assert_backup_safe(backup, [])


def validate_status(status, manifest_sha):
    require(isinstance(status, dict) and set(status) == {
        "schema_version", "manifest_sha256", "page_id", "phase", "content_post_attempted"
    } and status["schema_version"] == 1 and status["manifest_sha256"] == manifest_sha
            and status["page_id"] == PAGE_ID and status["phase"] in PHASES
            and type(status["content_post_attempted"]) is bool, "CONTACT_PUBLIC_STATUS_WHITELIST_FAILED")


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
    parser.add_argument("--output-dir", type=Path, default=Path("artifacts/contact-en-table-switch"))
    args = parser.parse_args()
    if args.request_file:
        require(args.mode is None and not args.manifest_sha256, "AMBIGUOUS_CONTACT_REQUEST")
        request = sync.read_request(args.request_file)
        args.mode, args.manifest_sha256 = request["mode"], request["manifest_sha256"]
    args.mode = args.mode or "plan"
    data = args.manifest.read_bytes()
    manifest_sha, manifest = hashlib.sha256(data).hexdigest(), json.loads(data)
    validate_manifest(manifest)
    if args.manifest_sha256:
        require(valid_hash(args.manifest_sha256) and args.manifest_sha256 == manifest_sha,
                "CONTACT_MANIFEST_CHECKSUM_MISMATCH")
    if args.workflow_config:
        require(bool(args.manifest_sha256) and bool(os.environ.get("GITHUB_OUTPUT")),
                "CONTACT_WORKFLOW_CONFIG_REQUIRES_CHECKSUM_AND_OUTPUT")
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
            output.write(f"mode={args.mode}\nmanifest_sha256={manifest_sha}\n")
        print("CONTACT_CONFIG_VALID: page47224 reference only; " + args.mode)
        return 0
    if args.validate_only:
        print("CONTACT_MANIFEST_VALID: one wrapper to existing EN shortcode")
        return 0
    backup_path, status_path = args.output_dir / "public-backup.json", args.output_dir / "public-status.json"
    if args.validate_public_output:
        validate_public_backup(json.loads(backup_path.read_text()), manifest, manifest_sha)
        validate_status(json.loads(status_path.read_text()), manifest_sha)
        print("CONTACT_PUBLIC_OUTPUT_VALID: public content and fixed status only")
        return 0
    if args.mode == "apply":
        require(bool(args.manifest_sha256) and args.prepared is not None,
                "CONTACT_APPLY_REQUIRES_CHECKSUM_AND_PREPARED_PLAN")
    temporary_root = Path(os.environ.get("RUNNER_TEMP", tempfile.gettempdir())).resolve()
    private_path = args.prepared or temporary_root / "esc-contact-en-table-switch" / "prepared.json"
    require(private_path.resolve().is_relative_to(temporary_root)
            and not private_path.resolve().is_relative_to(args.output_dir.resolve()),
            "PRIVATE_SNAPSHOT_MUST_STAY_ON_EPHEMERAL_DISK")
    public = PublicContactWordPress()
    page, protected = public_preflight(public, manifest)
    backup = build_public_backup(page, protected, manifest_sha)
    validate_public_backup(backup, manifest, manifest_sha)
    if args.mode == "plan":
        sync.write_json(backup_path, backup)
    else:
        previous = json.loads(backup_path.read_text())
        validate_public_backup(previous, manifest, manifest_sha)
        require(previous == backup, "CONTACT_PUBLIC_BACKUP_CHANGED_REPLAN_REQUIRED")
    status = {"schema_version": 1, "manifest_sha256": manifest_sha, "page_id": PAGE_ID,
              "phase": "stopped_before_write", "content_post_attempted": False}
    wp = ContactWordPress()
    try:
        wp.login()
        original = wp.private_page(PAGE_ID)
        desired = replace_wrapper(original["content"]["raw"], manifest)
        snapshot = {"manifest_sha256": manifest_sha, "original_target_page": original,
                    "desired_content": desired}
        sync.assert_backup_safe(snapshot, wp.private_values)
        require(public_preflight(public, manifest) == (page, protected), "CONTACT_CHANGED_DURING_PREPARATION")
        if args.mode == "plan":
            sync.write_json(private_path, snapshot, wp.private_values)
            status["phase"] = "plan_ready"
            print("CONTACT_PLAN_READY: one form reference; all other content preserved")
        else:
            require(sync.digest(json.loads(private_path.read_text())) == sync.digest(snapshot),
                    "CONTACT_PRIVATE_SNAPSHOT_CHANGED_REPLAN_REQUIRED")
            require(sync.digest(wp.private_page(PAGE_ID)) == sync.digest(original),
                    "CONTACT_PAGE_CHANGED_BEFORE_WRITE")
            status.update(phase="applying", content_post_attempted=True)
            sync.write_json(status_path, status)
            wp.write_page_content(desired)
            after = wp.private_page(PAGE_ID)
            require(after.get("content", {}).get("raw") == desired,
                    "CONTACT_PERSISTED_CONTENT_MISMATCH")
            require(all(after.get(key) == original.get(key) for key in METADATA_KEYS),
                    "CONTACT_PAGE_METADATA_CHANGED_UNEXPECTEDLY")
            require(public.public_page(PAGE_ID).get("content", {}).get("rendered") ==
                    replace_wrapper(page["content"]["rendered"], manifest),
                    "CONTACT_PUBLIC_CONTENT_CHANGED_OUTSIDE_REFERENCE")
            require(protected_hashes(public, manifest) == protected, "CONTACT_PROTECTED_SOURCES_CHANGED")
            status["phase"] = "verified"
            print("CONTACT_APPLY_VERIFIED: EN form reference; remaining content, metadata, VI and tables unchanged")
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
        print("STOP: CONTACT_UNEXPECTED_FAILURE_NO_RETRY", file=sys.stderr)
        raise SystemExit(3)
