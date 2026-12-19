#!/usr/bin/env python3
"""Recover the single reviewed Microsoft EN FAQ import: rename 136 -> 00_en.

No new TablePress table is created; only an existing reviewed import is updated.
Writes are limited to this one record. Original VN FAQ, Page VI and Page EN
must match pinned source content before and after.
"""
from __future__ import annotations
import copy, hashlib, importlib.util, json, os, sys, urllib.parse
from pathlib import Path

spec=importlib.util.spec_from_file_location("wp_sync","scripts/wordpress-home-en-sync.py")
sync=importlib.util.module_from_spec(spec)
sys.modules[spec.name]=sync
spec.loader.exec_module(sync)

VI_ID=47204
EN_ID=47206
SRC="banquyenmicrosoft_00"
IMPORTED="banquyenmicrosoft_136"
TARGET="banquyenmicrosoft_00_en"
VI_SHA="c945b8938077e87d9e58e9ca1c0398da2b4be782303c4dc40bb95d96e7148f70"
EN_SHA="808956c4c10c87d249d50fff42bbb157417e158c5594eeab5cbf80d5d6c13863"
VI_FAQ_SHA="809fc60659a41956d7941fb7a167ee015d0f079e3b3fb60a9c106a797e5d52e2"
def need(ok,msg):sync.require(ok,msg)
def digest(s):return hashlib.sha256(s.encode("utf-8")).hexdigest()
def canonical(v):return json.dumps(v,sort_keys=True,ensure_ascii=False)
def faq_snapshot(v):
    return {"id":str(v["id"]),"title":v["title"],"fields":v["fields"],
            "items":[{"question":x["question"],"answer":x["answer"]} for x in v["items"]]}

class RecoveryWP(sync.WordPress):
    def request(self,path,*,form=None,body=None,authenticated=False,allow_missing=False):
        parsed=urllib.parse.urlsplit(sync.safe_url(path))
        need(body is None,"RECOVERY_JSON_WRITES_NOT_ALLOWED")
        if form is not None:
            if parsed.path=="/wp-login.php":
                need(not parsed.query and not authenticated,"LOGIN_FORM_SCOPE")
            elif parsed.path=="/wp-admin/admin-post.php":
                need(not parsed.query and form.get("action")=="tablepress_export" and
                     form.get("export[tables_list]") in {SRC,IMPORTED,TARGET},"EXPORT_READ_SCOPE")
            elif parsed.path=="/wp-admin/admin-ajax.php":
                need(not parsed.query and form.get("action")=="tablepress_save_table" and
                     form.get("tablepress[id]")==IMPORTED and
                     form.get("tablepress[new_id]")==TARGET,"RECOVERY_WRITE_SCOPE")
            else:
                raise sync.SyncError("FORM_OUTSIDE_ONE_TABLE_RECOVERY")
        return super().request(path,form=form,authenticated=authenticated,allow_missing=allow_missing)

def main():
    out=Path("artifacts/microsoft-licenses-stage3-recover")
    out.mkdir(parents=True,exist_ok=True)
    en_translation=json.loads(Path("scripts/data/microsoft-licenses-faq-en-stage3.json").read_text("utf-8"))
    need(en_translation.get("target_id")==TARGET and en_translation.get("source_id")==SRC and len(en_translation["items"])==5,"TRANSLATION_IDENTITY")
    wp=RecoveryWP()
    wp.login()
    vi=wp.private_page(VI_ID)
    en=wp.private_page(EN_ID)
    need(vi["slug"]=="ban-quyen-microsoft" and vi.get("acf",{}).get("key")=="microsoft" and digest(vi["content"]["raw"])==VI_SHA,"VI_PAGE_CHANGED")
    need(en["slug"]=="microsoft-licenses" and en.get("acf",{}).get("key")=="microsoft" and digest(en["content"]["raw"])==EN_SHA,"EN_PAGE_CHANGED")
    source=wp.table(SRC)
    need(source is not None and digest(canonical(faq_snapshot(source)))==VI_FAQ_SHA,"SOURCE_FAQ_CHANGED")
    imported=wp.table(IMPORTED,allow_missing=True)
    target=wp.table(TARGET,allow_missing=True)
    expected=copy.deepcopy(sync.project(source,sync.TABLE_KEYS))
    expected.update({"id":TARGET,"title":en_translation["title"],"fields":en_translation["fields"],"items":en_translation["items"]})
    if target is not None:
        need(imported is None,"DUPLICATE_TARGET_AND_TEMP_STOP")
        need(sync.project(target,sync.TABLE_KEYS)==expected,"EXISTING_TARGET_DIFFERS")
        print("STAGE3_RECOVERY_ALREADY_VERIFIED target="+TARGET)
        return
    need(imported is not None,"REVIEWED_IMPORT_RECORD_MISSING")
    need(imported["id"]==IMPORTED and imported["title"]==en_translation["title"] and
         imported["fields"]==en_translation["fields"] and imported["items"]==en_translation["items"] and
         imported["component"]==source["component"] and imported["settings"]==source["settings"],"IMPORTED_RECORD_NOT_APPROVED")
    need(imported.get("meta")=={"api":"","image":""},"IMPORTED_RECORD_META_UNEXPECTED")
    need(source["meta"].get("image"),"VI_SOURCE_FAQ_PREVIEW_IMAGE_MISSING")
    export_nonce=wp.form_nonce("export")
    raw_source=wp.export_table(SRC,export_nonce)
    raw_import=wp.export_table(IMPORTED,export_nonce)
    keys=[f["key"] for f in source["fields"]]
    expected_data=[keys,[f["label"] for f in en_translation["fields"]]]+[[x[k] for k in keys] for x in en_translation["items"]]
    need(raw_import.get("data")==expected_data and raw_import.get("name")==en_translation["title"],"IMPORTED_RAW_DATA_NOT_APPROVED")
    _,source_custom=wp.edit_context(SRC)
    need(source_custom["custom_image"]==source["meta"]["image"] and source_custom["custom_api"]==source["meta"]["api"],"SOURCE_CUSTOM_META_NOT_MATCH")
    wp.can_edit_table_ids=False
    nonce,import_custom=wp.edit_context(IMPORTED)
    need(wp.can_edit_table_ids,"NO_PERMISSION_FOR_IMPORTED_ID_CHANGE")
    need(import_custom["custom_api"]=="" and import_custom["custom_image"]=="","IMPORT_CUSTOM_META_CHANGED")
    before={
        "mode":"SINGLE_RECORD_RENAME",
        "source_id":SRC,"imported_id":IMPORTED,"target_id":TARGET,
        "page_vi_hash":VI_SHA,"page_en_hash":EN_SHA,
        "source_public":sync.project(source,sync.TABLE_KEYS),
        "imported_public":sync.project(imported,sync.TABLE_KEYS),
        "preview_source":source_custom["custom_image"]
    }
    sync.write_json(out/"before.json",before,wp.private_values)
    private=Path(os.environ.get("RUNNER_TEMP","/tmp"))/"esc-microsoft-licenses-stage3"
    private.mkdir(parents=True,exist_ok=True)
    sync.write_json(private/"imported-136-before.json",raw_import,wp.private_values)
    need(wp.table(TARGET,allow_missing=True) is None,"TARGET_APPEARED")
    need(sync.project(wp.table(IMPORTED),sync.TABLE_KEYS)==sync.project(imported,sync.TABLE_KEYS),"IMPORT_CHANGED_CONCURRENTLY")
    need(digest(wp.private_page(VI_ID)["content"]["raw"])==VI_SHA and digest(wp.private_page(EN_ID)["content"]["raw"])==EN_SHA,"PAGE_CHANGED_BEFORE_RENAME")
    print("STAGE3_RECOVERY_PRECHECK_PASS imported="+IMPORTED+" target="+TARGET)
    # Precisely one legitimate action on the already-imported record, no record creation.
    table_name=raw_import["name"]
    data=raw_import["data"]
    form={
        "action":"tablepress_save_table",
        "_ajax_nonce":nonce,
        "tablepress[id]":IMPORTED,
        "tablepress[new_id]":TARGET,
        "tablepress[name]":table_name,
        "tablepress[description]":raw_import["description"],
        "tablepress[data]":sync.canonical(data).decode(),
        "tablepress[options]":sync.canonical(raw_import["options"]).decode(),
        "tablepress[visibility]":sync.canonical(raw_import["visibility"]).decode(),
        "tablepress[number][rows]":str(len(data)),
        "tablepress[number][columns]":str(len(data[0])),
        **source_custom,
    }
    print("STAGE3_RECOVERY_RENAME_ATTEMPT one_existing_table="+IMPORTED)
    raw,_,_=wp.request("/wp-admin/admin-ajax.php",form=form)
    try: response=json.loads(raw)
    except (ValueError,UnicodeDecodeError): raise sync.SyncError("RECOVERY_RESPONSE_AMBIGUOUS_READBACK_REQUIRED") from None
    need(response.get("success") is True and response.get("table_id")==TARGET and
         response.get("message")=="success_save_success_id_change","RECOVERY_RESPONSE_UNEXPECTED_READBACK_REQUIRED")
    after=wp.table(TARGET)
    need(sync.project(after,sync.TABLE_KEYS)==expected,"TARGET_PUBLIC_READBACK_MISMATCH")
    need(wp.table(IMPORTED,allow_missing=True) is None,"OLD_NUMERIC_IMPORT_STILL_PRESENT")
    _,new_custom=wp.edit_context(TARGET)
    need(new_custom==source_custom,"TABLE_META_IMAGE_NOT_PRESERVED")
    exported=wp.export_table(TARGET,export_nonce)
    need(exported["data"]==expected_data and exported["name"]==table_name,"TABLE_RAW_READBACK_DIFFERS")
    need(digest(wp.private_page(VI_ID)["content"]["raw"])==VI_SHA,"VI_PAGE_CHANGED_DURING_RECOVERY")
    need(digest(wp.private_page(EN_ID)["content"]["raw"])==EN_SHA,"EN_PAGE_CHANGED_DURING_RECOVERY")
    need(digest(canonical(faq_snapshot(wp.table(SRC))))==VI_FAQ_SHA,"VI_FAQ_CHANGED_DURING_RECOVERY")
    status={"status":"PASS","changed":1,"new_records_created":0,"temporary_created_previous_run":1,
            "cleanup_remaining":0,"from":IMPORTED,"to":TARGET,"qa_faq_count":5,
            "meta_image_preserved":source_custom["custom_image"],
            "vi_page_unchanged":True,"en_page_pending":True}
    sync.write_json(out/"result.json",status,wp.private_values)
    print("STAGE3_RECOVERY_PASS "+canonical(status))

if __name__=="__main__":
    try:main()
    except sync.SyncError as e:
        print("STAGE3_RECOVERY_STOP "+str(e),file=sys.stderr)
        sys.exit(2)
    except Exception as e:
        print("STAGE3_RECOVERY_UNEXPECTED_STOP "+type(e).__name__+": "+str(e)[:130],file=sys.stderr)
        sys.exit(3)
