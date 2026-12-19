#!/usr/bin/env python3
"""Stage only the independent ESC domain scope outside the public document root.
Uses the existing WordPress release administrator's verified FTPS transport.
Does not add WordPress constants, start a worker, or publish site content.
"""
import ftplib
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import secrets
from urllib.request import Request


def load(name):
    spec=importlib.util.spec_from_file_location(name,Path(__file__).with_name(name+".py"))
    module=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def verify_payload(raw,sha,expected_source):
    if (not re.fullmatch(r"[a-f0-9]{64}",sha) or not re.fullmatch(r"[a-f0-9]{40}",expected_source)
        or not 0<len(raw)<=8*1024*1024 or hashlib.sha256(raw).hexdigest()!=sha):
        raise ValueError("Scope artifact does not match the independently approved digest")
    body=json.loads(raw)
    if (body.get("site")!="esc" or body.get("schema")!=1 or body.get("source_sha")!=expected_source
        or body.get("kind_ready")!={"post":False,"product":True}
        or not isinstance(body.get("dependency_index",{}).get("product",{}).get("by_id"),dict)):
        raise ValueError("Scope artifact does not attest this exact ESC Product release")


def digest_remote(ftp,name):
    h=hashlib.sha256()
    ftp.retrbinary("RETR "+name,h.update)
    return h.hexdigest()


def present(ftp,path):
    try:
        ftp.size(path)
        return True
    except ftplib.error_perm as e:
        if str(e).startswith("550"): return False
        raise


def stage(ftp,raw,want,verify_live,*,pin=False,verify_after=None):
    root="/domains/admin.esc.vn/public_html/wp-content" if pin else "/domains/esc.vn"
    folder="mu-plugins" if pin else "private"
    dest=root+"/"+folder
    verify_after=verify_live if verify_after is None else verify_after
    ftp.cwd(root)
    if ftp.pwd().rstrip("/")!=root:
        raise ValueError("Incorrect independent frontend domain root")
    rows=[facts for item,facts in ftp.mlsd(root,facts=["type"]) if item==folder]
    if not rows and not pin:
        ftp.mkd(dest)
        rows=[facts for item,facts in ftp.mlsd(root,facts=["type"]) if item=="private"]
    if len(rows)!=1 or rows[0].get("type")!="dir":
        raise ValueError("Scope destination is not an ordinary private directory")
    ftp.cwd(dest)
    if ftp.pwd().rstrip("/")!=dest:
        raise ValueError("Refusing any scope outside the exact private directory")
    ftp.voidcmd("TYPE I")
    name="esc-mini-v6-production-pin.php" if pin else "esc-mini-v6-scope.json"
    token=secrets.token_hex(10)
    tmp=".esc-scope-"+token+".incoming"
    backup=".esc-scope-"+token+".backup"
    if present(ftp,tmp) or present(ftp,backup):
        raise ValueError("Unexpected preexisting private release file")
    old=present(ftp,name)
    original=digest_remote(ftp,name) if old else None
    if original==want:
        verify_after()
        return
    staged=False
    promoted=False
    try:
        staged=True
        ftp.storbinary("STOR "+tmp,io.BytesIO(raw))
        ftp.sendcmd("SITE CHMOD "+("644" if pin else "600")+" "+tmp)
        if digest_remote(ftp,tmp)!=want:
            raise ValueError("Private scope readback differs")
        verify_live()
        if old:
            ftp.rename(name,backup)
        promoted=True
        ftp.rename(tmp,name)
        if digest_remote(ftp,name)!=want:
            raise ValueError("Promoted private scope differs")
        verify_after()
    except BaseException:
        # Refuse to remove a pre-existing live scope unless its original bytes
        # are still available under the exact rollback name.
        if old and present(ftp,backup) and digest_remote(ftp,backup)==original:
            if present(ftp,name):
                ftp.delete(name)
            ftp.rename(backup,name)
            if digest_remote(ftp,name)!=original:
                raise RuntimeError("Private scope rollback not verified")
        elif old:
            if not present(ftp,name) or digest_remote(ftp,name)!=original:
                raise RuntimeError("Private scope rollback requires manual review")
        elif promoted and present(ftp,name):
            if digest_remote(ftp,name)!=want:
                raise RuntimeError("Another installer changed the private scope")
            ftp.delete(name)
        raise
    finally:
        if staged and present(ftp,tmp):
            ftp.delete(tmp)
    # Cleanup is strictly post-commit and cannot roll back valid new scope.
    if old:
        try:
            ftp.delete(backup)
        except ftplib.all_errors:
            print("ESC_SCOPED_SCOPE=RETAINED_BACKUP")


def main():
    transport=load("esc-ftps-upload")
    signed=load("esc-signed-unzip")
    cfg=signed.configuration()
    if (cfg["backend"]!="https://admin.esc.vn" or cfg["frontend"]!="https://esc.vn"
          or cfg["target"]!="/domains/esc.vn/public_html/"):
        raise ValueError("Unexpected signed release origins")
    path=Path(os.environ["SCOPE_ARTIFACT"])
    if path.is_symlink() or not path.is_file() or path.stat().st_size>8*1024*1024:
        raise ValueError("Invalid trusted scope file")
    raw=path.read_bytes()
    expected=os.environ["SCOPE_SHA256"]
    source=os.environ["SCOPE_ASTRO_SHA"]
    verify_payload(raw,expected,source)
    def verify_live():
        status,data=signed.http_request(cfg["frontend"]+"/esc-release.json")
        if status!=200 or json.loads(data)!={"branch":"master","commit":source,"target":"esc.vn"}:
            raise ValueError("ESC Astro baseline changed; do not stage this scope")
    verify_live()
    signed.post(cfg,{"action":"check","host":"esc.vn","target":cfg["target"]})
    ftp=transport.connect()
    try:
        stage(ftp,raw,expected,verify_live)
    finally:
        try:
            ftp.quit()
        except ftplib.all_errors:
            ftp.close()
    print("ESC_SCOPED_PRIVATE_SCOPE=PASS (staged only; no activation)")


if __name__=="__main__":
    main()
