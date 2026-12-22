import hashlib
import io
import os
from pathlib import Path
import tempfile
import unittest
import random
from unittest.mock import patch
import zipfile
import ftplib
from urllib.error import HTTPError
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

    def test_fingerprint_ignores_mtime_but_not_content(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            target = root / "pages.json"
            target.write_text("[1]", encoding="utf-8")
            before = p.snapshot_fingerprint(root)
            os.utime(target, (10, 10))
            self.assertEqual(before, p.snapshot_fingerprint(root))
            target.write_text("[2]", encoding="utf-8")
            self.assertNotEqual(before, p.snapshot_fingerprint(root))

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

    def test_missing_menu_route_refetches_only_menu(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {"cacheMenu": "true", "RUNNER_TEMP": tmp}), patch.object(p, "SOURCE", Path(tmp)):
            cache = p.SOURCE / ".cache"
            cache.mkdir()
            (cache / "menus.json").write_text("[1]", encoding="utf-8")
            (cache / "pages.json").write_text("[2]", encoding="utf-8")
            marker = Path(tmp) / "hosting-menu-full-refresh"
            opener = unittest.mock.Mock()
            opener.open.side_effect = HTTPError("https://admin.hosting.org.vn", 404, "missing", {}, None)
            with patch.object(p, "build_opener", return_value=opener):
                p.ensure_menu_fresh(cache, marker)
            self.assertTrue(marker.exists())
            self.assertFalse((cache / "menus.json").exists())
            self.assertTrue((cache / "pages.json").exists())
            log = Path(tmp) / "build.log"
            log.write_text("build complete", encoding="utf-8")
            with self.assertRaises(ValueError):
                p.verify_build(log)
            (cache / "menus.json").write_text("[3]", encoding="utf-8")
            p.verify_build(log)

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
        self.written = []

    def size(self, name):
        if name not in self.data:
            raise ftplib.error_perm("550 missing")
        return len(self.data[name])

    def storbinary(self, cmd, f, **kwargs):
        self.data[cmd.split()[1]] = f.read()
        self.written.append(len(self.data[cmd.split()[1]]))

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

    def nlst(self):
        return list(self.data)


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


class DeltaSnapshotTest(unittest.TestCase):
    key = b"synthetic fixture key"
    context = {"source": "fixture", "schema": 1}

    def test_legacy_migration_delta_deletion_and_cumulative_restore(self):
        with tempfile.TemporaryDirectory() as root_dir:
            d = Path(root_dir)
            root = d / "legacy"
            (root / "images").mkdir(parents=True)
            # Synthetic, poorly compressible sizes comparable to the live cache.
            large = random.Random(41).randbytes(43 * 1024 * 1024)
            (root / "images/image.webp").write_bytes(large)
            (root / "pages.json").write_text('["old page"]')
            (root / "menus.json").write_text('["menu"]')
            old = d / "old.bundle"
            p.create_bundle(root, old, self.key, self.context)
            ftp = FakeFTP()
            ftp.data[p.CURRENT] = old.read_bytes()
            restored = d / "cache"
            work = d / "work"
            work.mkdir()
            state = p.restore_snapshot(ftp, restored, work, self.key, self.context)
            (restored / "pages.json").write_text('["new page"]')
            (restored / "menus.json").unlink()
            service = p.publish_snapshot(ftp, restored, work, self.key, self.context, state, p.snapshot_index(restored))
            self.assertEqual((service[0], service[2], service[3]), ("delta", 1, 1))
            self.assertEqual(ftp.written, [service[1]], "unchanged 43 MiB base must not be uploaded")
            self.assertLess(ftp.written[0], 4096)
            self.assertNotIn(p.CURRENT, ftp.data)
            self.assertEqual(ftp.data[p.base_name(state["base"])], old.read_bytes())
            next_root = d / "next"
            state2 = p.restore_snapshot(ftp, next_root, work, self.key, self.context)
            self.assertEqual(p.snapshot_index(restored), p.snapshot_index(next_root))
            (next_root / "redirects.json").write_text("[]")
            p.publish_snapshot(ftp, next_root, work, self.key, self.context, state2, p.snapshot_index(next_root))
            final = d / "final"
            p.restore_snapshot(ftp, final, work, self.key, self.context)
            self.assertEqual(p.snapshot_index(next_root), p.snapshot_index(final))
            self.assertEqual((final / "images/image.webp").read_bytes(), large)
            print(f"SYNTHETIC_CACHE_TRANSFER full={old.stat().st_size} changed={service[1]}")

    def test_pointer_failure_cannot_replace_previous_valid_snapshot(self):
        with tempfile.TemporaryDirectory() as root_dir:
            d = Path(root_dir)
            root = d / "cache"
            root.mkdir()
            (root / "pages.json").write_text('["baseline"]')
            (root / "info.json").write_bytes(random.Random(6).randbytes(8192))
            work = d / "work"
            work.mkdir()
            ftp = FakeFTP()
            ftp.data.clear()
            p.publish_snapshot(ftp, root, work, self.key, self.context, None, p.snapshot_index(root))
            restored = d / "attempt"
            state = p.restore_snapshot(ftp, restored, work, self.key, self.context)
            (restored / "pages.json").write_text('["after"]')
            ftp.fail_stage = True
            with self.assertRaises(ftplib.error_perm):
                p.publish_snapshot(ftp, restored, work, self.key, self.context, state, p.snapshot_index(restored))
            p.restore_snapshot(ftp, d / "after-failure", work, self.key, self.context)
            self.assertEqual((d / "after-failure/pages.json").read_text(), '["baseline"]')

    def test_corrupt_overlay_and_source_change_never_restore_stale_base(self):
        with tempfile.TemporaryDirectory() as root_dir:
            d = Path(root_dir)
            root = d / "cache"
            root.mkdir()
            (root / "pages.json").write_text("[]")
            work = d / "work"
            work.mkdir()
            ftp = FakeFTP()
            ftp.data.clear()
            p.publish_snapshot(ftp, root, work, self.key, self.context, None, p.snapshot_index(root))
            with self.assertRaises(ValueError):
                p.restore_snapshot(ftp, d / "wrong-source", work, self.key, {"source": "different"})
            good = ftp.data[p.STATE]
            ftp.data[p.STATE] = good[:-1] + bytes([good[-1] ^ 1])
            with self.assertRaises(ValueError):
                p.restore_snapshot(ftp, d / "corrupt", work, self.key, self.context)
            self.assertFalse((d / "corrupt").exists())
            self.assertFalse((d / "wrong-source").exists())


if __name__ == "__main__":
    unittest.main()
