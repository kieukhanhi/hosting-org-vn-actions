#!/usr/bin/env python3
"""Offline Hosting delta candidate. Never contacts WordPress or FTPS."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import re
import stat
from zipfile import ZIP_DEFLATED, ZipFile

MARKER = 'esc-delta-manifest.json'
REQUIRED = {'client/index.html', 'server/entry.mjs', 'esc-release.json'}
ALWAYS = {'index.html', 'robots.txt', 'sitemap.xml', 'llms.txt', 'hosting-live-release.json'}
ASSET = re.compile(r'\.(?:html|css|js|json|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|eot|pdf|webmanifest)$')
PART = re.compile(r'[A-Za-z0-9_-][A-Za-z0-9_.-]*')


def eligible(name: str) -> bool:
    return (name not in ALWAYS and len(name) <= 260 and ASSET.search(name) is not None
            and all(PART.fullmatch(part) for part in name.split('/')))


def entries(archive: ZipFile) -> dict:
    result = {}
    for info in archive.infolist():
        name = info.filename
        parts = name.split('/')
        if (name in result or info.is_dir() or '\\' in name or '\x00' in info.orig_filename
                or any(part in {'', '.', '..'} for part in parts)
                or stat.S_ISLNK(info.external_attr >> 16)
                or any(p == '.env' or p.startswith('.env.') or p in {'.htpasswd', 'private-runtime'} for p in parts)
                or (name != 'esc-release.json' and not name.startswith(('client/', 'server/')))):
            raise ValueError('Input must be a safe, full Hosting release ZIP')
        result[name] = info
    if not REQUIRED <= result.keys():
        raise ValueError('Missing required Hosting release entries')
    return result


def metadata(archive: ZipFile, info) -> dict:
    digest = hashlib.sha256()
    with archive.open(info) as fp:
        for block in iter(lambda: fp.read(1024 * 1024), b''):
            digest.update(block)
    return {'size': info.file_size, 'sha256': digest.hexdigest()}


def candidate(previous: Path, current: Path, output: Path) -> dict:
    if output.resolve() == previous.resolve():
        raise ValueError('Output must differ from both inputs')
    with ZipFile(previous) as old:
        old_entries = entries(old)

        def previous_metadata(name, size):
            old_info = old_entries.get('client/' + name)
            return metadata(old, old_info) if old_info is not None and old_info.file_size == size else None

        return make_candidate(current, output, previous_metadata)


def make_candidate(current: Path, output: Path, previous_metadata) -> dict:
    if output.resolve() == current.resolve():
        raise ValueError('Output must differ from both inputs')
    created = False
    try:
        with ZipFile(current) as new:
            new_entries = entries(new)
            files, reuse = {}, []
            total = 0
            for full, info in sorted(new_entries.items()):
                name = full.removeprefix('client/')
                if not full.startswith('client/') or not eligible(name):
                    continue
                total += info.file_size
                if len(files) >= 10000 or info.file_size > 41943040 or total > 805306368:
                    raise ValueError('Hosting receiver inventory bounds exceeded')
                meta = files[name] = metadata(new, info)
                if previous_metadata(name, info.file_size) == meta:
                    reuse.append(name)
            payload = json.dumps({'format': 1, 'files': files, 'reuse': reuse},
                                 separators=(',', ':')).encode()
            if len(payload) > 2097152:
                raise ValueError('Hosting receiver manifest size exceeded')
            omitted = {'client/' + name for name in reuse}
            with output.open('xb') as target:
                created = True
                with ZipFile(target, 'w', ZIP_DEFLATED, compresslevel=6) as candidate_zip:
                    for name, info in new_entries.items():
                        if name in omitted:
                            continue
                        with new.open(info) as src, candidate_zip.open(name, 'w', force_zip64=info.file_size >= 2**31 - 1) as dst:
                            for block in iter(lambda: src.read(1024 * 1024), b''):
                                dst.write(block)
                    candidate_zip.writestr(MARKER, payload)
            with ZipFile(output) as checked:
                if checked.testzip() is not None:
                    raise ValueError('Invalid candidate ZIP CRC')
    except Exception:
        if created:
            output.unlink()
        raise
    return {'reused_assets': len(reuse), 'full_zip_bytes': current.stat().st_size,
            'candidate_zip_bytes': output.stat().st_size}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for field in ('previous', 'current', 'output'):
        parser.add_argument(field, type=Path)
    args = parser.parse_args()
    print(json.dumps(candidate(args.previous, args.current, args.output), sort_keys=True))

