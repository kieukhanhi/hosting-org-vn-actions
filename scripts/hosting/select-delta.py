#!/usr/bin/env python3
"""Use Hosting's authenticated live inventory to select a release archive."""
from __future__ import annotations

import importlib.util
import os
from pathlib import Path
import re
import sys
import time
from zipfile import BadZipFile

from delta_preview import eligible, make_candidate

MIN_SAVING = 1024 * 1024


def signed_client():
    spec = importlib.util.spec_from_file_location('signed', Path(__file__).with_name('esc-signed-unzip.py'))
    signed = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(signed)
    return signed


def inventory(response):
    files = response.get('files')
    if type(response.get('format')) is not int or response['format'] != 1 or not isinstance(files, dict) or len(files) > 10000:
        raise ValueError('Invalid live delta manifest')
    total = 0
    for name, item in files.items():
        if not eligible(name) or not isinstance(item, dict) or set(item) != {'size', 'sha256'}:
            raise ValueError('Invalid live delta entry')
        size, sha = item['size'], item['sha256']
        if type(size) is not int or not 0 <= size <= 41943040 or not isinstance(sha, str) or not re.fullmatch(r'[a-f0-9]{64}', sha):
            raise ValueError('Invalid live delta metadata')
        total += size
        if total > 805306368:
            raise ValueError('Live delta inventory too large')
    return files


def select(full, config, signed, commit, *, apply, force=False):
    if force:
        return 'FULL_FORCED', None
    # Leave the already verified full ZIP untouched unless a smaller candidate independently passes.
    common = {'host': config['host'], 'target': config['target']}
    temp = full.with_name('escvn.delta.tmp.zip')
    try:
        check = signed.post(config, {'action': 'check', **common})
        if check.get('hosting_delta_manifest_version') != 1:
            return 'FULL_NO_CAPABILITY', None
        remote = inventory(signed.post(config, {'action': 'manifest', **common}))
        if not remote:
            return 'FULL_NO_BASELINE', None
        stats = make_candidate(full, temp, lambda name, size: remote.get(name))
        saving = stats['full_zip_bytes'] - stats['candidate_zip_bytes']
        if stats['reused_assets'] == 0 or saving < MIN_SAVING:
            return 'FULL_INSUFFICIENT_SAVINGS', stats
        signed.release_zip(config, temp, commit)
        if not apply:
            return 'PREVIEW_ONLY', stats
        temp.replace(full)
        return 'DELTA', stats
    except (BadZipFile, OSError, RuntimeError, ValueError, KeyError, TypeError) as error:
        # No transfer/activation occurred. Do not print remote or private response values.
        print('HOSTING_DELTA_DIAGNOSTIC=' + type(error).__name__)
        return 'FULL_PREUPLOAD_FALLBACK', None
    finally:
        temp.unlink(missing_ok=True)


def main():
    signed = signed_client()
    config = signed.configuration()
    if config['backend'] != 'https://admin.hosting.org.vn' or config['host'] != 'webnew.hosting.org.vn':
        raise ValueError('Refusing non-Hosting release target')
    full = Path(os.environ['ZIP_PATH'])
    if not full.is_file():
        raise ValueError('Missing prevalidated full release')
    started = time.monotonic()
    how, stats = select(full, config, signed, os.environ['ESC_DEPLOY_COMMIT'],
                        apply=os.environ.get('HOSTING_APPLY_DELTA') == 'true',
                        force=os.environ.get('HOSTING_FORCE_FULL_ZIP') == 'true')
    suffix = ' '.join(f'{key}={value}' for key, value in (stats or {}).items())
    line = f'HOSTING_RELEASE_ARCHIVE={how} {suffix} elapsed_ms={int((time.monotonic()-started)*1000)}'
    print(line)
    if os.environ.get('GITHUB_STEP_SUMMARY'):
        with open(os.environ['GITHUB_STEP_SUMMARY'], 'a', encoding='utf-8') as handle:
            handle.write('\n' + line + '\n')


if __name__ == '__main__':
    try:
        main()
    except (OSError, RuntimeError, ValueError, KeyError) as exc:
        print('::error::Hosting archive selection failed: ' + type(exc).__name__, file=sys.stderr)
        sys.exit(1)
