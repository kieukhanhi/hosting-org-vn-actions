#!/usr/bin/env python3
"""Publish only the signed, read-only image extension capability check."""
from pathlib import Path
import importlib.util, os, sys, time, json
HERE=Path(__file__).resolve().parent
def load(name,file):
    spec=importlib.util.spec_from_file_location(name,HERE/file)
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    return module
live=load("live_port","deploy-live-port.py")
signed=load("hosting_signed","esc-signed-unzip.py")
RECEIVER="unzip-v2.php"
live.FILES=(RECEIVER,)
live.NEW=()
def verify():
    cfg=signed.configuration()
    fields={"imagick","imagick_webp","gd","gd_webp"}
    for _ in range(4):
        try:
            data=signed.post(cfg,{"action":"check","host":cfg["host"],"target":cfg["target"],"probe_image_runtime":True})
            cap=data.get("image_runtime")
            if isinstance(cap,dict) and set(cap)==fields and all(type(v) is bool for v in cap.values()):
                print("HOSTING_IMAGE_RUNTIME="+json.dumps(cap,sort_keys=True),flush=True)
                return
        except RuntimeError:pass
        time.sleep(3)
    raise RuntimeError("Signed image runtime check not available")
def main():
    if os.environ.get("HOSTING_WP_ORIGIN")!="https://admin.hosting.org.vn":raise RuntimeError("Refusing unexpected origin")
    old={RECEIVER:(Path("image-old")/RECEIVER).read_bytes()}
    new={RECEIVER:(Path("image-new")/RECEIVER).read_bytes()}
    ftp=live.b.transport.connect()
    try:
        ftp.cwd(live.WP_ROOT);live.promote(ftp,old,new,verify)
    finally:ftp.close()
if __name__=="__main__":
    try:main()
    except Exception as e:
        print("::error::Image runtime probe failed: "+(str(e) if isinstance(e,RuntimeError) and not isinstance(e,OSError) else type(e).__name__),file=sys.stderr)
        sys.exit(1)
