#!/usr/bin/env python3
"""Guarded deployment of the verified Hosting Builder panel.
Keep actual older plugin sources in a private backup archive.
"""
from pathlib import Path
import importlib.util, os, sys, io, json, hashlib, secrets, zipfile, time
HERE=Path(__file__).resolve().parent
def load(name,file):
    spec=importlib.util.spec_from_file_location(name,HERE/file)
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    return module
live=load("live_port","deploy-live-port.py")
signed=load("hosting_signed","esc-signed-unzip.py")
ROOT="wp-content/plugins/esc-visual-builder/"
FILES=["includes/item-section-ui.php"]
UNCHANGED=[]
# Exact predecessor was installed and verified by run 50997064455.
# Hash its immutable GitHub file in the release job rather than trusting a
# broad allowlist or overwriting a customized production copy.
EXPECTED={p:hashlib.sha256((Path("backend-panel-base")/ROOT/p).read_bytes()).hexdigest() for p in FILES}
live.FILES=tuple(ROOT+p for p in FILES)
live.NEW=()
def sha(data):return hashlib.sha256(data).hexdigest()
def verify():
    cfg=signed.configuration()
    for _ in range(3):
        try:
            data=signed.post(cfg,{"action":"check","host":cfg["host"],"target":cfg["target"],"probe_builder_origin":True})
            if data.get("builder_origin")=="https://webnew.hosting.org.vn" and data.get("builder_parent")=="https://admin.hosting.org.vn":
                print("HOSTING_BUILDER_RUNTIME_READBACK=PASS",flush=True)
                return
        except RuntimeError:pass
        time.sleep(2)
    raise RuntimeError("Builder runtime origin did not verify")
def main():
    if os.environ.get("HOSTING_WP_ORIGIN")!="https://admin.hosting.org.vn":raise RuntimeError("Refusing unexpected origin")
    new={p:(Path("backend-panel")/p).read_bytes() for p in live.FILES}
    ftp=live.b.transport.connect()
    try:
        ftp.cwd(live.WP_ROOT)
        old={}
        for path in FILES+UNCHANGED:
            dest=live.LIVE+ROOT+path
            buffer=io.BytesIO()
            ftp.retrbinary("RETR "+dest,buffer.write)
            content=buffer.getvalue()
            if sha(content)!=EXPECTED[path] and (ROOT+path not in new or sha(content)!=sha(new[ROOT+path])):
                raise RuntimeError("Installed Builder changed since audit: "+path)
            if path in FILES:old[ROOT+path]=content
        # Preserve prior live UI source (not present in Git history) outside webroot.
        backup=io.BytesIO()
        with zipfile.ZipFile(backup,"w",zipfile.ZIP_DEFLATED) as archive:
            for p,value in old.items():archive.writestr(p,value)
            archive.writestr("manifest.json",json.dumps({p:sha(value) for p,value in old.items()},sort_keys=True))
        payload=backup.getvalue()
        tag=secrets.token_hex(8)
        destination=live.WP_ROOT+"/.hosting-builder-panel-backup-"+tag+".zip"
        if live.b.exists(ftp,destination):raise RuntimeError("Unexpected backup collision")
        ftp.storbinary("STOR "+destination,io.BytesIO(payload),blocksize=65536)
        if live.b.remote_sha(ftp,destination)!=sha(payload):raise RuntimeError("Original Builder backup checksum mismatch")
        print("HOSTING_BUILDER_PRIVATE_BACKUP=PASS id="+tag,flush=True)
        live.promote(ftp,old,new,verify)
        print("HOSTING_BUILDER_PANEL_RELEASE=PASS files="+str(len(FILES)),flush=True)
    finally:ftp.close()
if __name__=="__main__":
    try:main()
    except Exception as e:
        print("::error::Hosting Builder panel release failed: "+(str(e) if isinstance(e,RuntimeError) and not isinstance(e,OSError) else type(e).__name__),file=sys.stderr)
        sys.exit(1)
