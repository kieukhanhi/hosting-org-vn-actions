#!/usr/bin/env python3
"""Scoped Microsoft Licenses EN FAQ sync. plan/apply-table/verify; no VI writes."""
from __future__ import annotations
import argparse
import copy
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import sys
import urllib.parse

spec=importlib.util.spec_from_file_location("esc_sync","scripts/wordpress-home-en-sync.py")
sync=importlib.util.module_from_spec(spec)
sys.modules[spec.name]=sync
spec.loader.exec_module(sync)
SRC,DEST="banquyenmicrosoft_00","banquyenmicrosoft_00_en"
VI_ID,EN_ID=47204,47206
VI_SHA="c945b8938077e87d9e58e9ca1c0398da2b4be782303c4dc40bb95d96e7148f70"
EN_OLD_SHA="808956c4c10c87d249d50fff42bbb157417e158c5594eeab5cbf80d5d6c13863"
EN_DRAFT_SHA="073e980df120e037a141d4eca127e52781b98f7c588927e8537de761ea178c1d"
SRC_FAQ_SHA="809fc60659a41956d7941fb7a167ee015d0f079e3b3fb60a9c106a797e5d52e2"
sync.TABLE_PAIRS={DEST:SRC}
sync.SOURCE_PAGE=VI_ID
sync.TARGET_PAGE=EN_ID

class ScopedWordPress(sync.WordPress):
    """The underlying shared sync helper has generic writers; narrow their transport here."""
    def request(self,path,*,form=None,body=None,authenticated=False,allow_missing=False):
        parsed=urllib.parse.urlsplit(sync.safe_url(path))
        if body is not None:
            raise sync.SyncError("STAGE3_REST_PAGE_WRITE_ONLY_ALLOWED_BY_SEPARATE_NATIVE_EDITOR_STEP")
        if form is not None:
            if parsed.path=="/wp-login.php":
                sync.require(not parsed.query and not authenticated,"LOGIN_FORM_OUTSIDE_SCOPE")
            elif parsed.path=="/wp-admin/admin-post.php":
                sync.require(not parsed.query and form.get("action") in {"tablepress_export","tablepress_import"},"TABLE_FORM_SCOPE")
                if form["action"]=="tablepress_export":
                    sync.require(form.get("export[tables_list]") in {SRC,DEST},"TABLE_EXPORT_SCOPE")
                if form["action"]=="tablepress_import":
                    value=json.loads(form.get("import[form-field]","{}"))
                    sync.require(value.get("id")==DEST and form.get("import[type]")=="add","TABLE_IMPORT_SCOPE")
            elif parsed.path=="/wp-admin/admin-ajax.php":
                sync.require(not parsed.query and form.get("action")=="tablepress_save_table" and form.get("tablepress[id]")==DEST and form.get("tablepress[new_id]")==DEST,"TABLE_SAVE_SCOPE")
            else:
                raise sync.SyncError("WRITE_FORM_OUTSIDE_SCOPE")
        return super().request(path,form=form,authenticated=authenticated,allow_missing=allow_missing)

def sha(value): return hashlib.sha256(value.encode("utf-8")).hexdigest()
def jp(value): return json.dumps(value,sort_keys=True,ensure_ascii=False)
def require(condition,message): sync.require(condition,message)
def locale(page):
    value=page.get("acf",{}).get("product_lang") or ""
    return value.get("value") if isinstance(value,dict) else value
def faq_projection(t):
    return {"id":str(t["id"]),"title":t["title"],"fields":t["fields"],
            "items":[{"question":x["question"],"answer":x["answer"]} for x in t["items"]]}
def expected_table(source,translation):
    out=copy.deepcopy(sync.project(source,sync.TABLE_KEYS))
    out["id"]=DEST
    out["title"]=translation["title"]
    out["fields"]=translation["fields"]
    out["items"]=translation["items"]
    return out

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--mode",choices=["plan","apply-table","verify"],required=True)
    p.add_argument("--output-dir",default="artifacts/microsoft-licenses-stage3")
    a=p.parse_args()
    out=Path(a.output_dir)
    out.mkdir(parents=True,exist_ok=True)
    payload=Path("scripts/data/microsoft-licenses-en-stage3.html").read_text("utf-8")
    faq=json.loads(Path("scripts/data/microsoft-licenses-faq-en-stage3.json").read_text("utf-8"))
    require(sha(payload)==EN_DRAFT_SHA,"DRAFT_SHA_INVALID")
    require(len(faq.get("items",[]))==5 and [f["key"] for f in faq["fields"]]==["question","answer"],"EN_FAQ_STRUCTURE_INVALID")
    require(faq["source_id"]==SRC and faq["target_id"]==DEST and faq["source_sha256"]==SRC_FAQ_SHA,"FAQ_SCOPE_OR_HASH_MISMATCH")
    require(payload.count("banquyenmicrosoft_00_en")==6 and "[table id=banquyenmicrosoft_00_en /]" in payload,"EN_SHORTCODE_INVALID")
    require(payload.count('href="/contact"')==11,"EN_CTA_INVALID")
    require(payload.count('href="/lien-he"')==0,"EN_VI_CTA_REMAINING")
    require(payload.count('/wp-content/uploads/2026/08/')==6,"IMAGE_ORIGIN_COUNT_INVALID")
    wp=ScopedWordPress()
    wp.login()
    pages={}
    for name,pid,slug,lang in (("vi",VI_ID,"ban-quyen-microsoft","vi"),("en",EN_ID,"microsoft-licenses","en")):
        pg=wp.private_page(pid)
        require(pg["id"]==pid and pg["slug"]==slug and pg["status"]=="publish" and locale(pg)==lang,"PAGE_IDENTITY_INVALID_"+name)
        acf=pg.get("acf") or {}
        require(acf.get("action")=="PublicPage" and acf.get("key")=="microsoft","PAGE_ACTION_INVALID_"+name)
        if lang=="en":require(int(acf.get("origin_page_id") or 0)==VI_ID,"EN_ORIGIN_INVALID")
        pages[name]=pg
    raw_vi=pages["vi"]["content"]["raw"]
    raw_en=pages["en"]["content"]["raw"]
    require(sha(raw_vi)==VI_SHA,"VI_SOURCE_CONTENT_CHANGED")
    en_sha=sha(raw_en)
    require(en_sha==EN_OLD_SHA or "banquyenmicrosoft_00_en" in raw_en,"EN_CONTENT_CHANGED_REVIEW_REQUIRED")
    if en_sha!=EN_OLD_SHA:
        require("Perpetual Microsoft Licenses" in raw_en and raw_en.count('href="/contact"')==11,"UNEXPECTED_EN_CHANGED_PAGE")
    src=wp.table(SRC)
    require(src is not None and len(src.get("items",[]))==5,"SOURCE_FAQ_MISSING")
    require(sha(jp(faq_projection(src)))==SRC_FAQ_SHA,"VI_FAQ_CHANGED")
    require(src.get("component")=="" and src.get("meta",{}).get("api","")=="","SOURCE_TABLE_COMPONENT_CHANGED")
    require(len(src["fields"])==2 and [x["key"] for x in src["fields"]]==["question","answer"],"SOURCE_FAQ_FIELDS_CHANGED")
    source_img=src.get("meta",{}).get("image")
    target=wp.table(DEST,allow_missing=True)
    expected=expected_table(src,faq)
    if target is not None: require(sync.project(target,sync.TABLE_KEYS)==expected,"EXISTING_EN_FAQ_DIFFERS")
    if a.mode=="verify":
        require(target is not None,"EN_TABLE_NOT_CREATED")
        require("banquyenmicrosoft_00_en" in raw_en and "Perpetual Microsoft Licenses" in raw_en,"EN_PAGE_NOT_UPDATED")
        require(raw_en.count('href="/contact"')==11 and 'href="/lien-he"' not in raw_en,"EN_CTA_READBACK_FAILED")
        require(len(re.findall(r'/wp-content/uploads/2026/08/',raw_en))==6,"EN_IMAGES_READBACK_FAILED")
        status={"stage":"cms_readback","status":"PASS","source_page_id":VI_ID,"target_page_id":EN_ID,"table_id":DEST,"faq_count":5,"images":6,"ctas":11,"source_sha":VI_SHA,"target_sha":en_sha}
        sync.write_json(out/"verify.json",status,wp.private_values)
        print("STAGE3_CMS_VERIFY_PASS "+jp(status))
        return
    require(en_sha==EN_OLD_SHA or target is not None,"EN_PAGE_PARTIAL_STATE_UNVERIFIED")
    # Public approved snapshots, no cookies/nonces/token headers.
    sync.write_json(out/"before.json",{
        "vi_page_id":VI_ID,"en_page_id":EN_ID,
        "vi_sha256":sha(raw_vi),"en_sha256":sha(raw_en),
        "source_faq":sync.project(src,sync.TABLE_KEYS),
        "target_faq":None if target is None else sync.project(target,sync.TABLE_KEYS)
    },wp.private_values)
    (out/"page-before.html").write_text(raw_en,encoding="utf-8")
    require(not any(secret and len(secret)>=8 and secret in raw_en for secret in wp.private_values),"BACKUP_AUTH_VALUE_FORBIDDEN")
    if target is not None:
        print("STAGE3_TABLE_ALREADY_VERIFIED: no new records")
        return
    export_nonce=wp.form_nonce("export")
    source_raw=wp.export_table(SRC,export_nonce)
    _,custom=wp.edit_context(SRC)
    require(wp.can_edit_table_ids,"TABLE_ID_EDIT_PERMISSION_REQUIRED")
    require(custom["custom_api"]==src["meta"].get("api","") and custom["custom_image"]==src["meta"].get("image",""),"TABLE_META_MISMATCH")
    keys=[x["key"] for x in src["fields"]]
    source_rows=[keys,[x["label"] for x in src["fields"]]] + [[item[k] for k in keys] for item in src["items"]]
    require(source_raw["data"]==source_rows,"SOURCE_EXPORT_DIFFERENT_FROM_REST")
    desired=copy.deepcopy(source_raw)
    desired["id"]=DEST
    desired["name"]=faq["title"]
    desired["data"]=[keys,[x["label"] for x in faq["fields"]]]+[[item[k] for k in keys] for item in faq["items"]]
    for key in ("last_modified","new_id","is_corrupted","meta","author","created"): desired.pop(key,None)
    desired["options"].pop("last_editor",None)
    private=Path(os.environ.get("RUNNER_TEMP","/tmp"))/"esc-microsoft-licenses-stage3"
    private.mkdir(parents=True,exist_ok=True)
    sync.write_json(private/"table-source-before.json",source_raw,wp.private_values)
    sync.write_json(private/"table-target-desired.json",desired,wp.private_values)
    if a.mode=="plan":
        print("STAGE3_PLAN_PASS: source and target hash match, native table ID editable; NO_CMS_WRITES")
        return
    require(a.mode=="apply-table","MODE_UNEXPECTED")
    # Recheck source and target immediately before create.
    require(sha(wp.private_page(VI_ID)["content"]["raw"])==VI_SHA,"VI_PAGE_CHANGED_BEFORE_IMPORT")
    require(sha(jp(faq_projection(wp.table(SRC))))==SRC_FAQ_SHA,"FAQ_SOURCE_CHANGED_BEFORE_IMPORT")
    require(wp.table(DEST,allow_missing=True) is None,"TARGET_APPEARED_BEFORE_CREATE")
    import_nonce=wp.form_nonce("import")
    wp.add_table(DEST,desired,import_nonce)
    actual_after_import=wp.table(DEST)
    require(actual_after_import is not None,"IMPORT_ID_NOT_RESOLVED_STOP_AND_INSPECT")
    edit_nonce,_=wp.edit_context(DEST)
    wp.save_table(DEST,desired,edit_nonce,custom)
    after=wp.table(DEST)
    require(sync.project(after,sync.TABLE_KEYS)==expected,"EN_FAQ_READBACK_MISMATCH")
    exported=wp.export_table(DEST,export_nonce)
    for field in ("id","name","description","data","visibility"):
        require(exported.get(field)==desired.get(field),"EN_FAQ_EXPORT_MISMATCH_"+field)
    _,custom_read=wp.edit_context(DEST)
    require(custom_read==custom,"EN_FAQ_CUSTOM_META_MISMATCH")
    require(sha(wp.private_page(VI_ID)["content"]["raw"])==VI_SHA,"VI_CHANGED_DURING_TABLE_WRITE")
    sync.write_json(out/"table-status.json",{"changed":1,"skipped_unchanged":0,"temporary_created":0,"cleanup_remaining":0,"table_id":DEST,"source_img":source_img,"faq_count":5},wp.private_values)
    print("STAGE3_TABLE_WRITE_PASS: target="+DEST+" changed=1 faq=5 cleanup_remaining=0")

if __name__=="__main__":
    try: main()
    except sync.SyncError as e:
        print("STAGE3_STOP "+str(e),file=sys.stderr)
        sys.exit(2)
    except Exception as e:
        print("STAGE3_UNEXPECTED_STOP "+type(e).__name__+": "+str(e)[:120],file=sys.stderr)
        sys.exit(3)
