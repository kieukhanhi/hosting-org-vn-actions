import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import github_private_cache as c
import persistent_cache as p
from test_persistent_cache import FakeFTP

class PrivateGitHubCacheTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dir = Path(self.tmp.name)
        self.cache = self.dir / "cache"
        self.cache.mkdir()
        (self.cache / "pages.json").write_text("PRIVATE synthetic WordPress text")
        (self.cache / ".env").write_text("NEVER CACHE")
        key = bytes(range(32))
        self.key = key
        self.context = {"schema": 1, "origin": "fixture", "source": "fixture"}
    def test_roundtrip_no_plaintext_and_no_secrets(self):
        blob = self.dir / "snapshot.enc"
        pointer = c.new_pointer(self.key, self.context, p.snapshot_fingerprint(self.cache))
        c.build_encrypted(self.cache, blob, self.key, pointer)
        self.assertNotIn(b"PRIVATE synthetic WordPress text", blob.read_bytes())
        self.assertNotIn(b"NEVER CACHE", blob.read_bytes())
        root = self.dir / "restored"
        c.open_encrypted(blob, root, self.key, pointer)
        self.assertEqual(p.snapshot_index(root), p.snapshot_index(self.cache))
        self.assertFalse((root / ".env").exists())
    def test_tampered_wrong_key_or_wrong_pointer_never_restored(self):
        blob = self.dir / "snapshot.enc"
        pointer = c.new_pointer(self.key, self.context, p.snapshot_fingerprint(self.cache))
        c.build_encrypted(self.cache, blob, self.key, pointer)
        for key, item in [(b"x"*32, pointer), (self.key, c.new_pointer(self.key, self.context, pointer["fingerprint"]))]:
            with self.assertRaises(ValueError):
                c.open_encrypted(blob, self.dir / "restored", key, item)
            self.assertFalse((self.dir / "restored").exists())
        blob.write_bytes(blob.read_bytes()[:-1] + bytes([blob.read_bytes()[-1] ^ 1]))
        with self.assertRaises(ValueError):
            c.open_encrypted(blob, self.dir / "restored", self.key, pointer)
        self.assertFalse((self.dir / "restored").exists())
    def test_pointer_authentication_context_and_exact_key(self):
        pointer = c.new_pointer(self.key, self.context, p.snapshot_fingerprint(self.cache))
        raw = c.encode_pointer(self.key, pointer)
        self.assertEqual(c.decode_pointer(self.key, self.context, raw), pointer)
        with self.assertRaises(ValueError):
            c.decode_pointer(self.key, {"source": "wrong"}, raw)
        with self.assertRaises(ValueError):
            c.decode_pointer(self.key, self.context, raw[:-1] + b"!")
        self.assertRegex(pointer["cache_key"], r"^hosting-private-v3-[a-f0-9]{32}$")
    def test_unchanged_only_if_authenticated_restore(self):
        pointer = c.new_pointer(self.key, self.context, p.snapshot_fingerprint(self.cache))
        self.assertFalse(c.needs_save(self.cache, pointer))
        self.assertTrue(c.needs_save(self.cache, None))
        (self.cache / "pages.json").write_text("new")
        self.assertTrue(c.needs_save(self.cache, pointer))
    def test_pointer_not_advanced_until_verified_cache_readback(self):
        work = self.dir / "work"
        work.mkdir()
        fake = FakeFTP()
        fake.data.clear()
        fake.data[p.STATE] = b"legacy snapshot pointer"
        fake.close = lambda: None
        src = self.dir / "source"
        src.mkdir()
        self.cache.rename(src / ".cache")
        self.cache = src / ".cache"
        outputs = self.dir / "outputs"
        with patch.object(p, "SOURCE", src), patch.dict(os.environ, {"GITHUB_OUTPUT": str(outputs)}), \
             patch.object(p, "connection", return_value=fake), patch.object(p, "private_directory"):
            c.prepare_save(self.key, self.context, work)
            with self.assertRaises(FileNotFoundError):
                c.publish_pointer(self.key, self.context, work)
            self.assertNotIn(c.POINTER, fake.data)
            c.verify_saved(self.key, self.context, work)
            c.publish_pointer(self.key, self.context, work)
            original = fake.data[c.POINTER]
            self.assertNotIn(p.STATE, fake.data)
            self.assertIn(b"legacy snapshot pointer", fake.data.values())
            self.assertLess(len(original), c.MAX_POINTER)
            c.read_pointer(self.key, self.context, work)
            pointer = c.decode_pointer(self.key, self.context, original)
            self.assertIn(pointer["cache_key"], outputs.read_text())
            # Only the exact, verified cache may qualify for unchanged reuse.
            self.cache.rename(src / ".old")
            with patch.object(p, "ensure_menu_fresh"), patch.dict(os.environ, {"RUNNER_TEMP": str(work)}):
                c.restore(self.key, self.context, work)
            self.assertEqual(p.snapshot_index(self.cache), p.snapshot_index(src / ".old"))
            c.prepare_save(self.key, self.context, work)
            self.assertTrue(outputs.read_text().endswith("save_required=false\n"))
            # A damaged cache cannot publish a changed pointer.
            (self.cache / "pages.json").write_text("changed")
            c.prepare_save(self.key, self.context, work)
            blob = work / "snapshot.enc"
            blob.write_bytes(b"corrupt")
            with self.assertRaises(ValueError):
                c.verify_saved(self.key, self.context, work)
            with self.assertRaises(FileNotFoundError):
                c.publish_pointer(self.key, self.context, work)
            self.assertEqual(fake.data[c.POINTER], original)
    def test_workflow_exact_cache_no_plaintext_and_save_before_deploy(self):
        workflow = (Path(__file__).parents[2] / ".github/workflows/build-hosting.yml").read_text()
        self.assertIn("actions/cache/restore@v4", workflow)
        self.assertIn("actions/cache/save@v4", workflow)
        self.assertNotIn("restore-keys:", workflow)
        self.assertNotIn("path: source/.cache", workflow)
        self.assertIn("fail-on-cache-miss: true", workflow)
        self.assertLess(workflow.index("Publish verified GitHub cache pointer"), workflow.index("Deploy protected runtime environment"))
        self.assertIn("timeout --signal=TERM --kill-after=5s 45s", workflow)
if __name__ == "__main__":
    unittest.main()
