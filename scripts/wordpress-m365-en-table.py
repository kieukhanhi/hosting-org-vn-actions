#!/usr/bin/env python3
"""Create the English Microsoft 365 table from its verified Vietnamese source.

Only microsoft365_00_en is writable. Product references, ordering, options,
visibility and the existing preview image are retained. Product translations
are managed separately; this script never writes products, pages or media.
"""
from __future__ import annotations

import argparse
import copy
import importlib.util
import json
import os
from pathlib import Path
import sys
import urllib.parse

spec = importlib.util.spec_from_file_location(
    "m365_table_sync", Path(__file__).with_name("wordpress-home-en-sync.py"))
sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync)
require, SyncError = sync.require, sync.SyncError
SOURCE, TARGET = "microsoft365_00", "microsoft365_00_en"
SOURCE_PAGE, TARGET_PAGE = 47066, 47068
PRODUCT_IDS = [1005, 1006, 1007, 1008]
RECORDED_IMPORT = "microsoft365_133"
sync.TABLE_PAIRS = {TARGET: SOURCE}
sync.SOURCE_PAGE, sync.TARGET_PAGE = SOURCE_PAGE, TARGET_PAGE


class PublicTableWordPress(sync.PublicWordPress):
    def request(self, path, *, form=None, body=None, authenticated=False, allow_missing=False):
        parsed = urllib.parse.urlsplit(sync.safe_url(path))
        if parsed.path == "/wp-json/tablepress/v1/table/" + RECORDED_IMPORT:
            require(form is None and body is None and not authenticated and not parsed.query,
                    "IMPORTED_TABLE_PUBLIC_READ_ONLY")
            return sync.WordPress.request(self, path, allow_missing=allow_missing)
        return super().request(path, form=form, body=body, authenticated=authenticated,
                               allow_missing=allow_missing)


class TableWordPress(sync.WordPress):
    def __init__(self, recovery_id=None):
        super().__init__()
        require(recovery_id in (None, RECORDED_IMPORT), "UNRECORDED_TABLE_RECOVERY")
        self.recovery_id = recovery_id
        self.recovery_verified = False

    def request(self, path, *, form=None, body=None, authenticated=False,
                allow_missing=False):
        parsed = urllib.parse.urlsplit(sync.safe_url(path))
        require(body is None, "M365_TABLE_JSON_WRITES_FORBIDDEN")
        if form is not None:
            if parsed.path == "/wp-login.php":
                require(not parsed.query and not authenticated,
                        "UNEXPECTED_LOGIN_REQUEST")
            elif parsed.path == "/wp-admin/admin-post.php":
                require(not parsed.query, "UNEXPECTED_TABLE_FORM_QUERY")
                action = form.get("action")
                if action == "tablepress_export":
                    require(form.get("export[tables_list]") in {SOURCE, TARGET, self.recovery_id},
                            "TABLE_EXPORT_OUTSIDE_SCOPE")
                elif action == "tablepress_import":
                    require(self.recovery_id is None and form.get("import[type]") == "add"
                            and json.loads(form.get("import[form-field]", "{}" )).get("id") == TARGET,
                            "TABLE_IMPORT_OUTSIDE_SCOPE")
                else:
                    raise SyncError("UNEXPECTED_TABLE_FORM_ACTION")
            elif parsed.path == "/wp-admin/admin-ajax.php":
                allowed_old = form.get("tablepress[id]") == TARGET
                allowed_old |= (self.recovery_verified and self.recovery_id is not None
                                and form.get("tablepress[id]") == self.recovery_id)
                require(not parsed.query and form.get("action") == "tablepress_save_table"
                        and allowed_old and form.get("tablepress[new_id]") == TARGET,
                        "TABLE_SAVE_OUTSIDE_EN_SCOPE")
            else:
                raise SyncError("TABLE_WRITE_OUTSIDE_SCOPE")
        else:
            admin_read = parsed.path in {"/wp-admin/", "/wp-login.php"}
            admin_read |= (parsed.path == "/wp-admin/admin-ajax.php"
                           and parsed.query == "action=rest-nonce")
            query = urllib.parse.parse_qs(parsed.query)
            table_editor = (parsed.path == "/wp-admin/admin.php"
                            and query.get("page") == ["tablepress"]
                            and query.get("action") in (["export"], ["import"], ["edit"]))
            if table_editor and query.get("action") == ["edit"]:
                require(query.get("table_id") in ([SOURCE], [TARGET], [self.recovery_id]),
                        "TABLE_EDITOR_OUTSIDE_SCOPE")
            public_read = (parsed.path in {"/wp-json/tablepress/v1/table/" + x for x in (SOURCE, TARGET, self.recovery_id) if x}
                           and not parsed.query)
            public_read |= (parsed.path in {f"/wp-json/wp/v2/pages/{x}" for x in (SOURCE_PAGE, TARGET_PAGE)}
                            and parsed.query == "context=view")
            require(admin_read or table_editor or public_read, "TABLE_READ_OUTSIDE_SCOPE")
        return super().request(path, form=form, authenticated=authenticated,
                               allow_missing=allow_missing)

    def finish_import(self, desired, nonce, custom_fields):
        require(self.recovery_id == RECORDED_IMPORT and self.recovery_verified
                and desired["id"] == TARGET, "TABLE_RECOVERY_NOT_VERIFIED")
        data = desired["data"]
        raw, _, _ = self.request("/wp-admin/admin-ajax.php", form={
            "action": "tablepress_save_table", "_ajax_nonce": nonce,
            "tablepress[id]": self.recovery_id, "tablepress[new_id]": TARGET,
            "tablepress[name]": desired["name"], "tablepress[description]": desired["description"],
            "tablepress[data]": sync.canonical(data).decode(),
            "tablepress[options]": sync.canonical(desired["options"]).decode(),
            "tablepress[visibility]": sync.canonical(desired["visibility"]).decode(),
            "tablepress[number][rows]": str(len(data)),
            "tablepress[number][columns]": str(len(data[0])), **custom_fields})
        try:
            response = json.loads(raw)
        except (ValueError, UnicodeDecodeError):
            raise SyncError("TABLE_RECOVERY_RESPONSE_UNCERTAIN_STOP") from None
        require(response.get("success") is True
                and response.get("message") == "success_save_success_id_change"
                and response.get("table_id") == TARGET,
                "TABLE_RECOVERY_RESULT_UNCERTAIN_STOP")


def expected_table(source, translated):
    require([int(item["key"]) for item in source["items"]] == PRODUCT_IDS,
            "VI_PRODUCT_ORDER_CHANGED")
    require(source.get("meta", {}).get("api") == "Product"
            and source.get("component") == ""
            and source.get("settings") == {"columns": 4}, "UNEXPECTED_TABLE_SCHEMA")
    result = copy.deepcopy(sync.project(source, sync.TABLE_KEYS))
    result["id"] = TARGET
    result["title"] = "MICROSOFT 365 (EN)"
    titles = {entry["source_id"]: entry["title"] for entry in translated["products"]}
    require(set(titles) == set(PRODUCT_IDS), "COPY_PRODUCT_SCOPE_MISMATCH")
    mappings = {"api-title": "itemName.vi", "api-price1": "itemPrice.vi",
                "api-price2": "variations.vi.[1].price", "api-price3": "variations.vi.[2].price",
                "api-features": "itemDescriptionShort.vi"}
    for item in result["items"]:
        for field, value in mappings.items():
            require(item.get(field) == value, "UNEXPECTED_VI_PRODUCT_MAPPING")
            item[field] = value.replace(".vi", ".en")
        item["tld"] = titles[int(item["key"])]
    return result


def assert_source_unchanged(public, guards):
    source = public.table(SOURCE)
    require(sync.table_hash(source) == guards["source_table_sha256"], "VI_TABLE_CHANGED")
    require(sync.page_hash(public.public_page(SOURCE_PAGE)) == guards["source_page_sha256"],
            "VI_PAGE_CHANGED")
    return source


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--copy", type=Path, required=True)
    parser.add_argument("--guards", type=Path, required=True)
    parser.add_argument("--mode", choices=("plan", "apply"), default="plan")
    parser.add_argument("--output-dir", type=Path, default=Path("artifacts/m365-en"))
    args = parser.parse_args()
    translated = json.loads(args.copy.read_text())
    guards = json.loads(args.guards.read_text())
    recovery = guards.get("import_recovery")
    if recovery is not None:
        require(set(recovery) == {"table_id", "public_sha256", "run_id"}
                and recovery["table_id"] == RECORDED_IMPORT
                and recovery["run_id"] == 46798041773
                and sync.HASH_RE.fullmatch(recovery["public_sha256"]),
                "TABLE_RECOVERY_PROVENANCE_MISMATCH")
    require(translated["source_page_id"] == SOURCE_PAGE and translated["target_page_id"] == TARGET_PAGE
            and translated["source_table_id"] == SOURCE and translated["target_table_id"] == TARGET,
            "M365_COPY_IDENTITY_MISMATCH")
    public = PublicTableWordPress()
    source = assert_source_unchanged(public, guards)
    expected = expected_table(source, translated)
    target = public.table(TARGET, allow_missing=True)
    if target is not None and sync.project(target, sync.TABLE_KEYS) == expected:
        if recovery is not None:
            require(public.table(RECORDED_IMPORT, allow_missing=True) is None,
                    "RECORDED_IMPORT_STILL_EXISTS")
        print("M365_TABLE_SKIPPED_UNCHANGED: existing English table verified")
        sync.write_json(args.output_dir / "table-status.json", {
            "status": "verified", "table_id": TARGET, "changed": 0,
            "skipped_unchanged": 1, "temporary_created": 0, "cleanup_remaining": 0,
            "image": source["meta"]["image"], "sha256": sync.table_hash(target)})
        return
    require(target is None and guards["expected_target_table_sha256"] is None,
            "EXISTING_EN_TABLE_DIFFERS_REVIEW_REQUIRED")
    require(sync.page_hash(public.public_page(TARGET_PAGE)) == guards["target_page_sha256"],
            "EN_PAGE_CHANGED_BEFORE_TABLE_PREPARATION")
    imported = public.table(RECORDED_IMPORT) if recovery is not None else None
    if recovery is not None:
        require(sync.table_hash(imported) == recovery["public_sha256"], "IMPORTED_TABLE_GUARD_CHANGED")
        expected_import = copy.deepcopy(expected)
        expected_import.update(id=RECORDED_IMPORT, meta={"api": "", "image": ""})
        require(sync.project(imported, sync.TABLE_KEYS) == expected_import,
                "IMPORTED_TABLE_CONTENT_MISMATCH")
    wp = TableWordPress(RECORDED_IMPORT if recovery is not None else None)
    wp.login()
    export_nonce = wp.form_nonce("export")
    source_raw = wp.export_table(SOURCE, export_nonce)
    _, source_custom = wp.edit_context(SOURCE)
    require(wp.can_edit_table_ids, "TABLE_ID_PERMISSION_NOT_CONFIRMED")
    require(source_custom["custom_api"] == source["meta"]["api"]
            and source_custom["custom_image"] == source["meta"]["image"],
            "VI_TABLE_META_MISMATCH")
    keys = [field["key"] for field in source["fields"]]
    labels = [field["label"] for field in source["fields"]]
    require(source_raw["data"] == [keys, labels] + [
        [item[key] for key in keys] for item in source["items"]], "VI_RAW_TABLE_MISMATCH")
    desired = copy.deepcopy(source_raw)
    desired.update({"id": TARGET, "name": expected["title"],
                    "description": expected["description"],
                    "data": [keys, labels] + [[item[key] for key in keys] for item in expected["items"]]})
    for key in ("last_modified", "new_id", "is_corrupted", "meta", "author", "created"):
        desired.pop(key, None)
    desired["options"].pop("last_editor", None)
    imported_raw = None
    if recovery is not None:
        imported_raw = wp.export_table(RECORDED_IMPORT, export_nonce)
        for key in ("name", "description", "data", "visibility"):
            require(imported_raw.get(key) == desired.get(key), "IMPORTED_RAW_TABLE_MISMATCH:" + key)
        for key, value in desired["options"].items():
            require(imported_raw["options"].get(key) == value, "IMPORTED_TABLE_OPTION_MISMATCH:" + key)
        wp.can_edit_table_ids = False
        wp.edit_context(RECORDED_IMPORT)
        require(wp.can_edit_table_ids, "IMPORTED_TABLE_ID_PERMISSION_NOT_CONFIRMED")
    private_dir = Path(os.environ.get("RUNNER_TEMP", "/tmp")) / "esc-m365-en"
    require(not private_dir.resolve().is_relative_to(args.output_dir.resolve()),
            "PRIVATE_BACKUP_ARTIFACT_REFUSED")
    sync.write_json(private_dir / "table-before.json", {
        "source_export": source_raw, "source_custom": source_custom,
        "target_before": None, "desired": desired, "imported_before": imported_raw}, wp.private_values)
    sync.write_json(args.output_dir / "table-public-before.json", {
        "source_url": sync.ORIGIN + "/wp-json/tablepress/v1/table/" + SOURCE,
        "source": sync.project(source, sync.TABLE_KEYS), "target_before": None,
        "imported_before": sync.project(imported, sync.TABLE_KEYS) if imported else None}, wp.private_values)
    if args.mode == "plan":
        print("M365_TABLE_PLAN_READY: one EN table; original image and VI data retained")
        return
    assert_source_unchanged(public, guards)
    require(public.table(TARGET, allow_missing=True) is None, "EN_TABLE_APPEARED_BEFORE_WRITE")
    if recovery is not None:
        require(sync.table_hash(public.table(RECORDED_IMPORT)) == recovery["public_sha256"],
                "IMPORTED_TABLE_CHANGED_BEFORE_SAVE")
        wp.can_edit_table_ids = False
        edit_nonce, _ = wp.edit_context(RECORDED_IMPORT)
        require(wp.can_edit_table_ids, "IMPORTED_TABLE_ID_PERMISSION_NOT_CONFIRMED")
        wp.recovery_verified = True
        sync.write_json(args.output_dir / "table-operation.json", {
            "phase": "native_rename_pending", "from": RECORDED_IMPORT, "to": TARGET})
        wp.finish_import(desired, edit_nonce, source_custom)
        require(public.table(RECORDED_IMPORT, allow_missing=True) is None,
                "IMPORTED_TABLE_ID_STILL_PRESENT")
    else:
        import_nonce = wp.form_nonce("import")
        wp.add_table(TARGET, desired, import_nonce)
        edit_nonce, _ = wp.edit_context(TARGET)
        wp.save_table(TARGET, desired, edit_nonce, source_custom)
    actual_raw = wp.export_table(TARGET, export_nonce)
    for key in ("id", "name", "description", "data", "visibility"):
        require(actual_raw.get(key) == desired.get(key), "EN_TABLE_READBACK_MISMATCH:" + key)
    for key, value in desired["options"].items():
        require(actual_raw["options"].get(key) == value, "EN_TABLE_OPTION_CHANGED:" + key)
    _, actual_custom = wp.edit_context(TARGET)
    require(actual_custom == source_custom, "EN_TABLE_META_READBACK_MISMATCH")
    actual = public.table(TARGET)
    require(sync.project(actual, sync.TABLE_KEYS) == expected, "EN_TABLE_PUBLIC_READBACK_MISMATCH")
    assert_source_unchanged(public, guards)
    if recovery is not None:
        sync.write_json(args.output_dir / "table-operation.json", {
            "phase": "verified", "from": RECORDED_IMPORT, "to": TARGET,
            "old_id_absent": True, "additional_tables_created": 0})
    sync.write_json(args.output_dir / "table-status.json", {
        "status": "verified", "table_id": TARGET, "changed": 1,
        "skipped_unchanged": 0, "temporary_created": 0, "cleanup_remaining": 0,
        "image": source["meta"]["image"], "sha256": sync.table_hash(actual)})
    print("M365_TABLE_VERIFIED: English mappings; prices, ordering and original image preserved")


if __name__ == "__main__":
    try:
        main()
    except SyncError as exc:
        print("STOP: " + str(exc), file=sys.stderr)
        raise SystemExit(2)
    except Exception as exc:
        print("STOP: unexpected " + type(exc).__name__ + "; inspect source and status before retry", file=sys.stderr)
        raise SystemExit(3)
