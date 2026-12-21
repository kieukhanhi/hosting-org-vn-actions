import hashlib
import random
import tempfile
import unittest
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


if __name__ == '__main__':
    unittest.main()
