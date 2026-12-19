#!/usr/bin/env python3
"""Reconcile delivery of the verified Microsoft 365 Page and table changes.

Uses only the temporary, scope-bound native admin form and its WordPress nonce.
No post/table/content saves, build triggers, authentication export, or retries.
The workflow owns staging/removal of the helper and the later native build.
"""
from __future__ import annotations

import argparse
import hashlib
from html.parser import HTMLParser
import importlib.util
import json
from pathlib import Path
import re
import sys
import urllib.parse
import urllib.request

spec = importlib.util.spec_from_file_location(
    "m365_event_sync", Path(__file__).with_name("wordpress-home-en-sync.py"))
sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync)
require = sync.require
PAGE, SOURCE_PAGE = 47068, 47066
TABLE, SOURCE_TABLE = "microsoft365_00_en", "microsoft365_00"
FORM_PATH = "/wp-admin/tools.php?page=esc-m365-en-sync-once"
PAGE_SHA = "91a5598be5e40be43bf7a6ca3214ebf966a228fb702e270d9a728139c6275b23"
CONTENT_SHA = "c6a5fb6355509ca1530836242da97af42122d4f7e6b02d10cd70c193cbc3ac23"
TABLE_SHA = "5afeca8d5ab1df0b0832c780cc2e529f112b91c9fabe6791e9d15341d311ad10"
SOURCE_PAGE_SHA = "04314870ece9cbe087f50fe0e807b57955e52ef4eed2cfb7605fcbb66706a8be"
SOURCE_TABLE_SHA = "c0ce927259fa097706108892393b2b4972c5084029195b2ee59fc6a319dd3d32"
HASH_FIELDS = {"page_content_sha256", "table_public_sha256", "native_table_sha256", "protected_sha256", "queue_sha256"}
FORM_FIELDS = HASH_FIELDS | {"page_id", "table_post_id", "before_count", "_wpnonce", "_wp_http_referer", "esc_m365_sync_once"}


class ResultParser(HTMLParser):
    def __init__(self, document):
        super().__init__(convert_charrefs=True)
        self.blocks, self.active = [], False
        self.feed(document)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "script" and attrs.get("id") == "esc-m365-sync-result":
            require(attrs.get("type") == "application/json" and not self.active, "M365_SYNC_RESULT_FORMAT")
            self.active = True
            self.blocks.append("")

    def handle_data(self, data):
        if self.active:
            self.blocks[-1] += data

    def handle_endtag(self, tag):
        if tag == "script":
            self.active = False

    def result(self, required=False):
        require(len(self.blocks) <= 1 and (self.blocks or not required), "M365_SYNC_RESULT_UNAVAILABLE")
        if not self.blocks:
            return None
        try:
            value = json.loads(self.blocks[0])
        except (ValueError, TypeError):
            raise sync.SyncError("M365_SYNC_RESULT_INVALID") from None
        require(isinstance(value, dict), "M365_SYNC_RESULT_INVALID")
        if value.get("status") == "STOP":
            code = value.get("code", "")
            require(isinstance(code, str) and re.fullmatch(r"M365_SYNC_[A-Z0-9_]{1,100}", code), "M365_SYNC_RESULT_INVALID")
            raise sync.SyncError(code)
        return value


class EventWordPress(sync.WordPress):
    def __init__(self):
        super().__init__()
        self.prepared_form = None
        self.post_attempted = False

    def request(self, path, *, form=None, body=None, authenticated=False, allow_missing=False):
        url = sync.safe_url(path)
        parsed = urllib.parse.urlsplit(url)
        require(body is None and not allow_missing, "M365_SYNC_JSON_OR_MISSING_FORBIDDEN")
        if form is not None:
            if parsed.path == "/wp-login.php":
                require(not parsed.query and not authenticated, "M365_SYNC_LOGIN_SCOPE")
            else:
                require(url == sync.safe_url(FORM_PATH) and not authenticated
                        and self.prepared_form is not None and form == self.prepared_form
                        and set(form) == FORM_FIELDS and not self.post_attempted,
                        "M365_SYNC_FORM_WRITE_OUTSIDE_SCOPE")
                self.post_attempted = True
        else:
            require(url == sync.safe_url(FORM_PATH)
                    or parsed.path in {"/wp-admin/", "/wp-login.php"} and not parsed.query
                    or parsed.path == "/wp-admin/admin-ajax.php" and parsed.query == "action=rest-nonce",
                    "M365_SYNC_ADMIN_READ_OUTSIDE_SCOPE")
        return super().request(path, form=form, authenticated=authenticated)

    def prepare(self, page, table):
        document = self.get_html(FORM_PATH)
        ResultParser(document).result()
        form = sync.FormParser(document).one("esc-m365-sync-form")
        require(form["attrs"].get("method", "").lower() == "post"
                and sync.safe_url(form["attrs"].get("action", "")) == sync.safe_url(FORM_PATH),
                "M365_SYNC_NATIVE_FORM_CHANGED")
        values = {}
        for control in form["controls"]:
            name = control.get("name")
            require(name in FORM_FIELDS and name not in values and control.get("type") == "hidden"
                    and "disabled" not in control, "M365_SYNC_NATIVE_FORM_FIELD_CHANGED")
            values[name] = control.get("value", "")
        require(set(values) == FORM_FIELDS and values["page_id"] == str(PAGE)
                and values["table_post_id"].isdigit() and int(values["table_post_id"]) > 0
                and int(values["table_post_id"]) not in {PAGE, SOURCE_PAGE, 1005, 1006, 1007, 1008, 55832, 55833, 55834, 55835}
                and values["before_count"].isdigit() and int(values["before_count"]) <= 10000
                and values["esc_m365_sync_once"] == "1"
                and values["_wp_http_referer"] == FORM_PATH
                and re.fullmatch(r"[A-Za-z0-9]{8,20}", values["_wpnonce"]),
                "M365_SYNC_NATIVE_FORM_IDENTITY_CHANGED")
        require(all(sync.HASH_RE.fullmatch(values[key]) for key in HASH_FIELDS), "M365_SYNC_NATIVE_HASH_INVALID")
        require(values["page_content_sha256"] == hashlib.sha256(page["content"]["rendered"].encode()).hexdigest() == CONTENT_SHA
                and values["table_public_sha256"] == sync.table_hash(table) == TABLE_SHA,
                "M365_SYNC_NATIVE_PUBLIC_STATE_DISAGREES")
        self.private_values.append(values["_wpnonce"])
        self.prepared_form = values
        return values

    def reconcile(self):
        require(self.prepared_form is not None, "M365_SYNC_FORM_NOT_PREPARED")
        raw, _, _ = self.request(FORM_PATH, form=self.prepared_form)
        result = ResultParser(raw.decode("utf-8", errors="strict")).result(required=True)
        require(result.get("status") == "PASS" and result.get("phase") == "native_events_reconciled"
                and result.get("page_id") == PAGE and result.get("table_id") == TABLE
                and result.get("table_post_id") == int(self.prepared_form["table_post_id"])
                and result.get("protected_sha256") == self.prepared_form["protected_sha256"],
                "M365_SYNC_SERVER_RESULT_MISMATCH")
        require(type(result.get("changed")) is int and 0 <= result["changed"] <= 2
                and result.get("skipped_unchanged") == 2 - result["changed"]
                and result.get("before_count") == int(self.prepared_form["before_count"])
                and type(result.get("after_count")) is int
                and result["after_count"] >= result["before_count"] + result["changed"]
                and result.get("temporary_created") == 0 and result.get("content_writes") == 0,
                "M365_SYNC_SERVER_COUNTS_INVALID")
        return result


class PublicEvents(sync.WordPress):
    def __init__(self):
        self.opener = urllib.request.build_opener(sync.SameOriginRedirect())
        self.rest_nonce, self.private_values = "", []

    def request(self, path, *, form=None, body=None, authenticated=False, allow_missing=False):
        allowed = {f"/wp-json/wp/v2/pages/{pid}?context=view" for pid in (PAGE, SOURCE_PAGE)}
        allowed |= {f"/wp-json/tablepress/v1/table/{tid}" for tid in (TABLE, SOURCE_TABLE)}
        allowed |= {"/wp-json/astro/v1/get-page-logs", "/wp-json/astro/v1/get-tablepress-logs"}
        require(form is None and body is None and not authenticated and not allow_missing
                and sync.safe_url(path) in {sync.safe_url(item) for item in allowed},
                "M365_SYNC_PUBLIC_READ_OUTSIDE_SCOPE")
        return super().request(path)

    def snapshot(self):
        return {"page": self.get_json(f"/wp-json/wp/v2/pages/{PAGE}?context=view"),
                "source_page": self.get_json(f"/wp-json/wp/v2/pages/{SOURCE_PAGE}?context=view"),
                "table": self.get_json(f"/wp-json/tablepress/v1/table/{TABLE}"),
                "source_table": self.get_json(f"/wp-json/tablepress/v1/table/{SOURCE_TABLE}")}

    def events(self, table_post_id, snapshot, required=False):
        output = {}
        for kind, endpoint, expected_id, payload_key in (
                ("page", "get-page-logs", PAGE, "page"),
                ("table", "get-tablepress-logs", table_post_id, "table")):
            rows = self.get_json("/wp-json/astro/v1/" + endpoint)
            require(isinstance(rows, list) and all(isinstance(row, dict) for row in rows), "M365_SYNC_PUBLIC_EVENTS_INVALID")
            matches = [row for row in rows if row.get("id") == expected_id]
            require(len(matches) <= 1 and (matches or not required), "M365_SYNC_EXPECTED_EVENT_MISSING_OR_DUPLICATE")
            if not matches:
                output[kind] = None
                continue
            event = matches[0]
            require(event.get("type") in ({"page"} if kind == "page" else {"table", "tablepress"})
                    and event.get("action") == "modify" and isinstance(event.get(payload_key), dict),
                    "M365_SYNC_PUBLIC_EVENT_CONFLICT")
            keys = sync.PAGE_KEYS if kind == "page" else sync.TABLE_KEYS
            expected = sync.project(snapshot[kind], keys)
            require(sync.project(event[payload_key], keys) == expected, "M365_SYNC_EVENT_PAYLOAD_MISMATCH")
            output[kind] = {**sync.project(event, ("id", "type", "action", "date")), payload_key: expected}
        return output


def assert_snapshot(snapshot):
    require(sync.page_hash(snapshot["page"]) == PAGE_SHA
            and sync.page_hash(snapshot["source_page"]) == SOURCE_PAGE_SHA
            and sync.table_hash(snapshot["table"]) == TABLE_SHA
            and sync.table_hash(snapshot["source_table"]) == SOURCE_TABLE_SHA,
            "M365_SYNC_APPROVED_PUBLIC_STATE_CHANGED")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mode", choices=("plan", "apply"), default="plan")
    parser.add_argument("--copy", type=Path, required=True)
    parser.add_argument("--guards", type=Path, required=True)
    parser.add_argument("--expected-copy-sha256")
    parser.add_argument("--expected-guards-sha256")
    parser.add_argument("--output-dir", type=Path, default=Path("artifacts/m365-en/reconciliation"))
    args = parser.parse_args()
    report = {"schema_version": 1, "mode": args.mode, "status": "RUNNING", "phase": "preflight",
              "page_id": PAGE, "table_id": TABLE, "content_writes": 0, "temporary_created": 0,
              "helper_cleanup_required": True, "post_attempted": False}
    def record():
        sync.write_json(args.output_dir / "reconcile-status.json", report)
    try:
        copy_bytes, guards_bytes = args.copy.read_bytes(), args.guards.read_bytes()
        manifest, guards = json.loads(copy_bytes), json.loads(guards_bytes)
        copy_sha, guards_sha = hashlib.sha256(copy_bytes).hexdigest(), hashlib.sha256(guards_bytes).hexdigest()
        require(manifest.get("schema_version") == guards.get("schema_version") == 1
                and manifest.get("source_page_id") == SOURCE_PAGE and manifest.get("target_page_id") == PAGE
                and manifest.get("source_table_id") == SOURCE_TABLE and manifest.get("target_table_id") == TABLE
                and manifest.get("subtitle") == "Find the right Microsoft 365 plan for your business"
                and guards.get("ready_page_sha256") == PAGE_SHA
                and guards.get("source_page_sha256") == SOURCE_PAGE_SHA
                and guards.get("source_table_sha256") == SOURCE_TABLE_SHA,
                "M365_SYNC_MANIFEST_SCOPE_CHANGED")
        if args.mode == "apply":
            require(args.expected_copy_sha256 == copy_sha and args.expected_guards_sha256 == guards_sha,
                    "M365_SYNC_EXPLICIT_FILE_CHECKSUMS_REQUIRED")
        report.update(copy_sha256=copy_sha, guards_sha256=guards_sha)
        record()
        public = PublicEvents()
        before = public.snapshot()
        assert_snapshot(before)
        wp = EventWordPress()
        wp.login()
        form = wp.prepare(before["page"], before["table"])
        table_post_id = int(form["table_post_id"])
        before_events = public.events(table_post_id, before)
        report.update(phase="native_form_verified", table_post_id=table_post_id,
                      before_count=int(form["before_count"]), planned_changed=sum(event is None for event in before_events.values()))
        record()
        if args.mode == "plan":
            report.update(status="PASS", phase="plan_verified", changed=0, post_attempted=False)
            record()
            print("M365_EVENT_PLAN_PASS: verified Page/table; no event writes")
            return 0
        # Recheck public source immediately before submitting the observed form.
        assert_snapshot(public.snapshot())
        report.update(phase="native_event_post_pending", post_attempted=True)
        record()
        result = wp.reconcile()
        report.update(result, phase="native_events_recorded_pending_readback")
        record()
        after = public.snapshot()
        assert_snapshot(after)
        after_events = public.events(table_post_id, after, required=True)
        sync.write_json(args.output_dir / "public-event-readback.json", {
            "provenance": "Unauthenticated native Page/Table delta responses; exact approved public projections",
            "events": after_events, "page_sha256": sync.page_hash(after["page"]),
            "table_sha256": sync.table_hash(after["table"])})
        report.update(status="PASS", phase="public_events_verified", verified_events=2,
                      source_unchanged=True, public_payloads_match=True)
        record()
        print(f"M365_EVENT_RECONCILIATION_PASS: changed={result['changed']} skipped={result['skipped_unchanged']} verified=2 content_writes=0")
        return 0
    except sync.SyncError as error:
        report.update(status="STOP", phase="failed", code=str(error))
        record()
        raise
    except Exception:
        report.update(status="STOP", phase="failed", code="M365_SYNC_UNEXPECTED_STOP_NO_RETRY")
        record()
        raise sync.SyncError("M365_SYNC_UNEXPECTED_STOP_NO_RETRY") from None


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except sync.SyncError as error:
        print("M365_EVENT_RECONCILIATION_STOP: " + str(error), file=sys.stderr)
        raise SystemExit(1)
