from pathlib import Path
import json
import random
from tempfile import TemporaryDirectory
from unittest import TestCase, main
from zipfile import ZIP_DEFLATED, ZipFile

from delta_preview import MARKER, candidate


class HostingDeltaTest(TestCase):
    def test_changed_same_size_and_deleted_are_not_reused(self):
        with TemporaryDirectory() as folder:
            previous, current, output = (Path(folder) / f'{p}.zip' for p in ('old', 'new', 'delta'))
            unchanged = random.Random(42).randbytes(100_000)
            both = {'client/index.html': b'home', 'client/robots.txt': b'robots',
                    'server/entry.mjs': b'export {};', 'esc-release.json': b'{}',
                    'client/assets/large.webp': unchanged}
            old = dict(both, **{'client/p.html': b'old', 'client/gone.html': b'gone'})
            new = dict(both, **{'client/p.html': b'new', 'client/fresh.html': b'fresh'})
            for path, contents in ((previous, old), (current, new)):
                with ZipFile(path, 'w', ZIP_DEFLATED) as archive:
                    for name, value in contents.items():
                        archive.writestr(name, value)
            report = candidate(previous, current, output)
            self.assertEqual(1, report['reused_assets'])
            self.assertLess(report['candidate_zip_bytes'], report['full_zip_bytes'])
            with ZipFile(output) as archive:
                manifest = json.loads(archive.read(MARKER))
                self.assertEqual(['assets/large.webp'], manifest['reuse'])
                restored = {n: archive.read(n) for n in archive.namelist() if n != MARKER}
                restored.update({'client/' + n: old['client/' + n] for n in manifest['reuse']})
                self.assertEqual(new, restored)
            with self.assertRaises(FileExistsError):
                candidate(previous, current, output)
            self.assertTrue(output.is_file())

    def test_path_traversal_is_rejected(self):
        with TemporaryDirectory() as folder:
            invalid, current, output = (Path(folder) / f'{p}.zip' for p in ('old', 'new', 'delta'))
            with ZipFile(invalid, 'w') as archive:
                archive.writestr('client/../outside', b'unsafe')
            with ZipFile(current, 'w'):
                pass
            with self.assertRaises(ValueError):
                candidate(invalid, current, output)
            self.assertFalse(output.exists())


if __name__ == '__main__':
    main()
