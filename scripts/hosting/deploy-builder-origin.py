#!/usr/bin/env python3
"""Scoped configuration of the Hosting Builder origin; no frontend build."""
from pathlib import Path
import importlib.util, os, sys, time
HERE=Path(__file__).resolve().parent
def load(name,file):
    spec=importlib.util.spec_from_file_location(name,HERE/file)
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    return module
live=load("live_port","deploy-live-port.py")
signed=load("hosting_signed","esc-signed-unzip.py")
MU="wp-content/mu-plugins/esc-hosting-builder-origin.php"
PLUGIN="wp-content/plugins/esc-visual-builder/esc-visual-builder.php"
HELPER="wp-content/plugins/esc-visual-builder/includes/frontend-origin.php"
live.FILES=(HELPER,PLUGIN,MU)
live.NEW=(HELPER,)
def verify():
    cfg=signed.configuration()
    last=None
    for _ in range(4):
        try:
            data=signed.post(cfg,{"action":"check","host":cfg["host"],"target":cfg["target"],"probe_builder_origin":True})
            last=(data.get("builder_origin"),data.get("builder_parent"))
            if last==("https://webnew.hosting.org.vn","https://admin.hosting.org.vn"):
                print("HOSTING_BUILDER_ORIGIN_READBACK=PASS frontend=webnew.hosting.org.vn parent=admin.hosting.org.vn",flush=True)
                return
        except RuntimeError:
            pass
        time.sleep(3)
    raise RuntimeError("Builder origin runtime readback did not match approved Hosting frontend and admin")
def main():
    if os.environ.get("HOSTING_WP_ORIGIN")!="https://admin.hosting.org.vn":raise RuntimeError("Refusing unexpected origin")
    old={HELPER:None,PLUGIN:(Path("builder-old")/PLUGIN).read_bytes(),MU:(Path("builder-old")/MU).read_bytes()}
    new={p:(Path("builder-new")/p).read_bytes() for p in live.FILES}
    ftp=live.b.transport.connect()
    try:
        ftp.cwd(live.WP_ROOT);live.promote(ftp,old,new,verify)
    finally:ftp.close()
if __name__=="__main__":
    try:main()
    except Exception as e:
        print("::error::Hosting Builder origin release failed: "+(str(e) if isinstance(e,RuntimeError) and not isinstance(e,OSError) else type(e).__name__),file=sys.stderr)
        sys.exit(1)
