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
FILES=["includes/site-config.php","includes/change-index.php","includes/text-editor.php","includes/item-manager.php","includes/text-editor-ui.php","includes/image-editor-ui.php","includes/item-section-ui.php","esc-visual-builder.php"]
UNCHANGED=["includes/section-order.php","includes/image-editor.php","includes/page-text.php","includes/page-image.php","includes/key-value-seed.php"]
EXPECTED={"includes/site-config.php":"ce0c36d15dad9326a323abce6312acdbe4e2f1876d8bbc79cec15590a417d7b0","includes/change-index.php":"19c6c1fe1f711019b43d676a2e10b9b1f6779674b14ea950142b88f72e25afe5","includes/text-editor.php":"96088603ce0690364009675b1f6223007097356fbd401086790c8be375238e9e","includes/item-manager.php":"e2fed72822199a677510bdb9b0c76dc50fffdafb3fcd462ab0cd9053d7be1ce0","includes/text-editor-ui.php":"2c5496654da72a84f5aeb9ed54b78969a3e881cbe3ef8f25031a14b1d6c016c9","includes/image-editor-ui.php":"c2e88f0e20d33ebac09560d90f2cf60ef87a3e7b3d50029755304f41c6cf45dc","includes/item-section-ui.php":"f51cac17479bb76a2b9ec2d215e5454dfb7804e8716ff5e383cd9f27af554b8d","esc-visual-builder.php":"3d24022e3c7ff1cf23274aea000ce5694bba370edd72e92d1e9fee4dfc818268","includes/section-order.php":"11f81ea9135d8decc0a434d80214048268c8a9de20524db6891f57d641f0b6b1","includes/image-editor.php":"b25d6106a3dfefea211a000ea2cdea20825ea8878761dedd9dabd35c394375ab","includes/page-text.php":"c69e1a45c74ea986223ddeba6fae1920caf76d50494b40018aa947c96962ca53","includes/page-image.php":"497ea4cd79c9210fa6cb752d63230cc30025f8584033588a5e8304fa90ad9ff7","includes/key-value-seed.php":"b836deda99acaccdb1fb7f2b25404161b70dee92bb7d432b9a562dacf82e34b1"}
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
