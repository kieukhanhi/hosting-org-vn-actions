#!/usr/bin/env python3
"""Scoped Hosting Live Build installation; no credential rotation, no frontend deployment."""
from __future__ import annotations
import hashlib, io, os, secrets, sys, importlib.util
from pathlib import Path
import bootstrap as b
PLUGIN="wp-content/plugins/github-trigger/"
NEW=tuple(PLUGIN+x for x in ("hosting-live-fence.php","hosting-live-products.php","hosting-live-publish.php","hosting-live-scope.php","hosting-live-setting.php","hosting-live-spool.php","hosting-live-worker.php"))
# Add dependencies before loading hook; the signed endpoint is activated last.
FILES=NEW+(PLUGIN+"vcs-mini-events.php",PLUGIN+"vcs-hook.php",PLUGIN+"vcs-build-trigger.php","esc-delta.php","unzip-v2.php")
WP_ROOT="/domains/admin.hosting.org.vn"
LIVE=WP_ROOT+"/public_html/"
def sha(content):return hashlib.sha256(content).hexdigest()
def current(ftp,path):return b.remote_sha(ftp,path) if b.exists(ftp,path) else None
def promote(ftp, old, new, verify):
    tag=secrets.token_hex(12);stages={};backups={};changed=[]
    try:
        for name in FILES:
            dest=LIVE+name
            installed=current(ftp,dest)
            allowed=(sha(old[name]) if old[name] is not None else None,sha(new[name]))
            if installed not in allowed:raise RuntimeError("Installed source differs: "+Path(name).name+" SHA="+str(installed))
        for name in FILES:
            if current(ftp,LIVE+name)==sha(new[name]):continue
            stage=WP_ROOT+"/.hosting-live-"+tag+"-"+Path(name).name+".incoming"
            backup=WP_ROOT+"/.hosting-live-"+tag+"-"+Path(name).name+".rollback"
            if b.exists(ftp,stage) or b.exists(ftp,backup):raise RuntimeError("Unexpected release collision")
            stages[name]=stage;backups[name]=backup
            ftp.storbinary("STOR "+stage,io.BytesIO(new[name]),blocksize=65536)
            if current(ftp,stage)!=sha(new[name]):raise RuntimeError("Staging checksum mismatch")
        for name in FILES:
            if name not in stages:continue
            dest=LIVE+name
            expected=sha(old[name]) if old[name] is not None else None
            if current(ftp,dest)!=expected:raise RuntimeError("Installed source changed during staging")
            if expected is not None:ftp.rename(dest,backups[name])
            changed.append(name)
            ftp.rename(stages[name],dest)
            if current(ftp,dest)!=sha(new[name]):raise RuntimeError("Promotion checksum mismatch")
        for name in FILES:
            if current(ftp,LIVE+name)!=sha(new[name]):raise RuntimeError("Final source checksum mismatch")
        verify()
        print("HOSTING_LIVE_PHP_INSTALLED=PASS files="+str(len(FILES)))
    except BaseException:
        for name in reversed(changed):
            try:
                dest=LIVE+name
                if b.exists(ftp,dest):ftp.delete(dest)
                if old[name] is not None:
                    ftp.rename(backups[name],dest)
                    if current(ftp,dest)!=sha(old[name]):raise RuntimeError("Rollback checksum mismatch")
                elif b.exists(ftp,dest):raise RuntimeError("Rollback new file still exists")
            except Exception:print("::error::HOSTING_LIVE_ROLLBACK=MANUAL_REVIEW_REQUIRED "+Path(name).name)
        raise
    else:
        for name in changed:
            if old[name] is not None:
                try:ftp.delete(backups[name])
                except Exception:print("::warning::Verified rollback copy retained outside public_html")
    finally:
        for stage in stages.values():
            try:
                if b.exists(ftp,stage):ftp.delete(stage)
            except Exception:print("::warning::Staging cleanup incomplete")
def verify_signed():
    spec=importlib.util.spec_from_file_location("hosting_signed",Path(__file__).with_name("esc-signed-unzip.py"))
    signed=importlib.util.module_from_spec(spec);spec.loader.exec_module(signed)
    cfg=signed.configuration()
    receipt=signed.post(cfg,{"action":"check","host":cfg["host"],"target":cfg["target"]})
    if receipt.get("hosting_live_epoch_version")!=1 or receipt.get("hosting_live_epoch") is not None:
        raise RuntimeError("Live Build initial receiver fence is not ready")
    print("HOSTING_LIVE_FENCE_READBACK=PASS",flush=True)
    receipt=signed.post(cfg,{"action":"live_worker_wake","host":cfg["host"],"target":cfg["target"]})
    if receipt.get("status")!="off":raise RuntimeError("Live Build must remain off for baseline release")
    print("HOSTING_LIVE_WORKER_OFF=PASS",flush=True)
def main():
    if os.environ.get("HOSTING_WP_ORIGIN")!="https://admin.hosting.org.vn":raise RuntimeError("Refusing unexpected origin")
    old={}
    for name in FILES:
        if name in NEW:old[name]=None
        elif name=="unzip-v2.php":old[name]=(Path("backend-receiver")/name).read_bytes()
        elif name==PLUGIN+"vcs-build-trigger.php":old[name]=(Path("backend-installed-ui")/name).read_bytes()
        else:old[name]=(Path("backend-original")/name).read_bytes()
    new={name:(Path("backend-live")/name).read_bytes() for name in FILES}
    if any(not x or len(x)>1024*1024 for x in list(new.values())+[x for x in old.values() if x is not None]):
        raise RuntimeError("Invalid scoped source file")
    ftp=b.transport.connect()
    try:
        ftp.cwd(WP_ROOT);promote(ftp,old,new,verify_signed)
    finally:ftp.close()
if __name__=="__main__":
    try:main()
    except Exception as e:
        print("::error::Hosting Live Build PHP release failed: "+(str(e) if isinstance(e,RuntimeError) and not isinstance(e,OSError) else type(e).__name__),file=sys.stderr)
        sys.exit(1)
