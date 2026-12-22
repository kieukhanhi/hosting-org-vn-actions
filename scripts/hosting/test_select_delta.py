import hashlib
import random
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile
from importlib.util import module_from_spec, spec_from_file_location

spec = spec_from_file_location('select_delta', Path(__file__).with_name('select-delta.py'))
mod = module_from_spec(spec)
spec.loader.exec_module(mod)


class SignedFixture:
    def __init__(self, data, capable=True, fail=False):
        self.data, self.capable, self.fail = data, capable, fail

    def post(self, config, request):
        if request['action'] == 'check':
            return {'hosting_delta_manifest_version': 1 if self.capable else 0}
        if self.fail:
            raise RuntimeError('fixture unavailable')
        return {'format': 1, 'files': {'asset.webp': {
            'size': len(self.data), 'sha256': hashlib.sha256(self.data).hexdigest()}}}

    def release_zip(self, config, path, commit):
        with ZipFile(path) as z:
            assert {'server/entry.mjs', 'client/index.html', 'esc-release.json'} <= set(z.namelist())
            assert not z.testzip()


class TestSelection(unittest.TestCase):
    def test_preview_fallback_and_opt_in(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'escvn.zip'
            data = random.Random(13).randbytes(1200000)
            with ZipFile(path, 'w', ZIP_DEFLATED) as z:
                for n, b in {'client/index.html': b'home', 'server/entry.mjs': b'export {}',
                             'esc-release.json': b'{}', 'client/asset.webp': data,
                             'client/robots.txt': b'robots'}.items():
                    z.writestr(n, b)
            baseline = path.read_bytes()
            c = {'host': 'fixture', 'target': '/fixture/'}
            for fixture, apply, force, reason in (
                (SignedFixture(data), False, False, 'PREVIEW_ONLY'),
                (SignedFixture(data, capable=False), True, False, 'FULL_NO_CAPABILITY'),
                (SignedFixture(data, fail=True), True, False, 'FULL_PREUPLOAD_FALLBACK'),
                (SignedFixture(b'x' + data[1:]), True, False, 'FULL_INSUFFICIENT_SAVINGS'),
                (SignedFixture(data), True, True, 'FULL_FORCED')):
                name, _ = mod.select(path, c, fixture, 'c'*40, apply=apply, force=force)
                self.assertEqual(reason, name)
                self.assertEqual(baseline, path.read_bytes())
            name, stats = mod.select(path, c, SignedFixture(data), 'c'*40, apply=True)
            self.assertEqual('DELTA', name)
            self.assertEqual(1, stats['reused_assets'])
            with ZipFile(path) as archive:
                self.assertNotIn('client/asset.webp', archive.namelist())
                self.assertIn('client/robots.txt', archive.namelist())
                self.assertIn('esc-delta-manifest.json', archive.namelist())

    def test_strict_manifest(self):
        with self.assertRaises(ValueError):
            mod.inventory({'format': True, 'files': {}})
        with self.assertRaises(ValueError):
            mod.inventory({'format': 1, 'files': {'asset.webp': {'size': True, 'sha256': 'a'*64}}})

    def test_prefetch_exact_inventory_avoids_duplicate_network(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            path = root / 'escvn.zip'
            pointer = root / 'inventory.json'
            data = random.Random(13).randbytes(1200000)
            with ZipFile(path, 'w', ZIP_DEFLATED) as z:
                for n, b in {'client/index.html': b'home', 'server/entry.mjs': b'export {}',
                             'esc-release.json': b'{}', 'client/asset.webp': data}.items():
                    z.writestr(n, b)
            cfg = {'backend':'https://admin.hosting.org.vn','host':'webnew.hosting.org.vn',
                   'target':'/fixture/','token':'synthetic-fixture-secret-key'}
            with patch.dict('os.environ', {'GITHUB_RUN_ID':'123','GITHUB_RUN_ATTEMPT':'1'}):
                mod.prefetch(pointer, cfg, SignedFixture(data), 'c'*40)
                ready = mod.read_prefetch(pointer, cfg, 'c'*40)
                self.assertIsNotNone(ready)
                fixture=SignedFixture(data)
                with patch.object(fixture, 'post', side_effect=AssertionError("unexpected duplicate network request")):
                    name, stats = mod.select(path,cfg,fixture,'c'*40,apply=False,prefetched=ready)
                self.assertEqual('PREVIEW_ONLY', name)
                self.assertEqual(1,stats['reused_assets'])
                self.assertIsNone(mod.read_prefetch(pointer,cfg,'d'*40))
                with patch.dict('os.environ', {'GITHUB_RUN_ATTEMPT':'2'}):
                    self.assertIsNone(mod.read_prefetch(pointer,cfg,'c'*40))
                raw=pointer.read_bytes()
                pointer.write_bytes(raw[:-1]+bytes([raw[-1]^1]))
                self.assertIsNone(mod.read_prefetch(pointer,cfg,'c'*40))

    def test_prefetch_failure_remains_full_fallback(self):
        with tempfile.TemporaryDirectory() as folder, patch.dict('os.environ',
            {'GITHUB_RUN_ID':'123','GITHUB_RUN_ATTEMPT':'1'}):
            path=Path(folder)/'inventory.json'
            cfg={'backend':'https://admin.hosting.org.vn','host':'webnew.hosting.org.vn',
                'target':'/fixture/','token':'synthetic-fixture-secret-key'}
            mod.prefetch(path,cfg,SignedFixture(b'data',fail=True),'c'*40)
            state=mod.read_prefetch(path,cfg,'c'*40)
            self.assertEqual('FULL_PREUPLOAD_FALLBACK',state['decision'])
            with patch.object(SignedFixture, 'post', side_effect=AssertionError("unexpected retry")):
                result,_=mod.select(Path(folder)/'unused.zip',cfg,SignedFixture(b'data'),'c'*40,apply=True,prefetched=state)
            self.assertEqual('FULL_PREUPLOAD_FALLBACK',result)


if __name__ == '__main__':
    unittest.main()

