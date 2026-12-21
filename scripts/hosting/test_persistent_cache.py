import hashlib
import io
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile
import ftplib
import persistent_cache as p


class CacheTest(unittest.TestCase):
    def test_flags(self):
        self.assertEqual(p.flags("WC_URL=https://example.org\n")["cachePage"], "true")
        result = p.flags("env:\n  cachePage: 'false'\ncacheMenu=\"false\" # test\n")
        self.assertEqual(result["cachePage"], "false")
        self.assertEqual(result["cacheMenu"], "false")
        self.assertEqual(result["cacheAll"], "false")
        for invalid in ("cacheAll=true", "cachePage=maybe", "cacheMenu=true\ncacheMenu=false"):
            with self.assertRaises(ValueError):
                p.flags(invalid)

    def test_allowlist(self):
        for name in ("pages.json", "product-categories.version", "images/pages/logo-80w.webp"):
            self.assertTrue(p.allowed(name))
        for name in (".env", "data.json", "../pages.json", "images/../pages.json", "/images/x.png",
                     "images/x.php", "images/.secret.png", "images//x.png", "images\\x.png"):
            self.assertFalse(p.allowed(name), name)

    def test_roundtrip_and_no_secrets(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "old"
            (root / "images/pages").mkdir(parents=True)
            (root / ".env").write_text("secret", encoding="utf-8")
            (root / "pages.json").write_text("[1]", encoding="utf-8")
            (root / "images/pages/logo.webp").write_bytes(b"webp")
            bundle = Path(tmp) / "snapshot"
            out = Path(tmp) / "new"
            key = b"test key"
            context = {"source": "abc"}
            self.assertEqual(p.create_bundle(root, bundle, key, context), 2)
            with zipfile.ZipFile(bundle) as z:
                self.assertNotIn(".env", z.namelist())
            with self.assertRaises(ValueError):
                p.restore_bundle(bundle, out, key, {"source": "different"})
            self.assertFalse(out.exists())
            self.assertEqual(p.restore_bundle(bundle, out, key, context), 2)
            self.assertEqual((out / "images/pages/logo.webp").read_bytes(), b"webp")
            with bundle.open("r+b") as f:
                f.seek(p.HEADER + 20)
                f.write(b"tamper")
            with self.assertRaises(ValueError):
                p.restore_bundle(bundle, Path(tmp) / "tampered", key, context)
            self.assertFalse((Path(tmp) / "tampered").exists())

    def test_authenticated_traversal(self):
        with tempfile.TemporaryDirectory() as tmp:
            bundle = Path(tmp) / "bundle"
            key = b"test"
            with bundle.open("wb") as f:
                f.write(b"0" * 64 + b"\n")
                with zipfile.ZipFile(f, "w") as z:
                    z.writestr("manifest.json", "{}")
                    z.writestr("../outside", "invalid")
            with bundle.open("r+b") as f:
                f.write(p.mac_payload(bundle, key))
            with self.assertRaises(ValueError):
                p.restore_bundle(bundle, Path(tmp) / "restored", key, {})
            self.assertFalse((Path(tmp) / "outside").exists())

    def test_images_and_stale_guard(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(p, "SOURCE", Path(tmp)):
            cache = p.SOURCE / ".cache/images/pages"
            cache.mkdir(parents=True)
            (cache / "old.webp").write_bytes(b"old")
            (cache / "new.webp").write_bytes(b"old version")
            dist = p.SOURCE / "dist/client/images/pages"
            dist.mkdir(parents=True)
            (dist / "new.webp").write_bytes(b"new version")
            log = p.SOURCE / "build.log"
            log.write_text("Page source=processed-cache changed=0\n", encoding="utf-8")
            p.verify_build(log)
            self.assertEqual((dist / "old.webp").read_bytes(), b"old")
            self.assertEqual((dist / "new.webp").read_bytes(), b"new version")
            for warning in ("Page snapshot lỗi, giữ processed Page cache cũ:",
                            "Product logs lỗi, rebuild từ raw Product cache cũ:",
                            "Menu log API trả về HTTP 503; giữ menu cache cũ.",
                            "Redirect logs lỗi, giữ redirects.json cũ:",
                            "Full refresh product categories cũng lỗi, giữ cache cũ:"):
                log.write_text(warning, encoding="utf-8")
                with self.assertRaises(ValueError):
                    p.verify_build(log)


class FakeFTP:
    def __init__(self, fail_stage=False):
        self.data = {p.CURRENT: b"previous good"}
        self.fail_stage = fail_stage

    def size(self, name):
        if name not in self.data:
            raise ftplib.error_perm("550 missing")
        return len(self.data[name])

    def storbinary(self, cmd, f, **kwargs):
        self.data[cmd.split()[1]] = f.read()

    def retrbinary(self, cmd, callback, **kwargs):
        callback(self.data[cmd.split()[1]])

    def sendcmd(self, cmd):
        return "200 OK"

    def rename(self, old, new):
        if new in self.data or (self.fail_stage and old.startswith("incoming-")):
            raise ftplib.error_perm("550 refused")
        self.data[new] = self.data.pop(old)

    def delete(self, name):
        self.data.pop(name)


class PublishTest(unittest.TestCase):
    def test_replacement_and_rollback(self):
        with tempfile.TemporaryDirectory() as tmp:
            bundle = Path(tmp) / "bundle"
            bundle.write_bytes(b"new good")
            ftp = FakeFTP()
            p.publish(ftp, bundle)
            self.assertEqual(ftp.data, {p.CURRENT: b"new good"})
            failed = FakeFTP(fail_stage=True)
            with self.assertRaises(ftplib.error_perm):
                p.publish(failed, bundle)
            self.assertEqual(failed.data, {p.CURRENT: b"previous good"})


if __name__ == "__main__":
    unittest.main()
