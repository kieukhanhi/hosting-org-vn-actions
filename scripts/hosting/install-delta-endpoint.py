#!/usr/bin/env python3
"""Promote one pinned PHP file on the existing verified Hosting transport."""
from __future__ import annotations

import ftplib
import hashlib
import importlib.util
import io
import secrets
import sys
from pathlib import Path

from bootstrap import exists, remote_sha, transport

ROOT = '/domains/admin.hosting.org.vn/'
LIVE = ROOT + 'public_html/unzip-v2.php'


def signed_client():
    spec = importlib.util.spec_from_file_location('signed', Path(__file__).with_name('esc-signed-unzip.py'))
    signed = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(signed)
    return signed


def verify(signed, config, common):
    check = signed.post(config, {'action': 'check', **common})
    if check.get('hosting_delta_manifest_version') != 1:
        raise RuntimeError('Signed PHP capability not present')
    report = signed.post(config, {'action': 'manifest', **common})
    assets = report.get('files')
    if report.get('format') != 1 or not isinstance(assets, dict) or not assets:
        raise RuntimeError('Signed inventory is empty or invalid')
    print(f'HOSTING_SIGNED_LIVE_MANIFEST=PASS assets={len(assets)}')


def main():
    signed = signed_client()
    config = signed.configuration()
    if config['backend'] != 'https://admin.hosting.org.vn' or config['host'] != 'webnew.hosting.org.vn':
        raise ValueError('Refusing unapproved Hosting destination')
    common = {'host': config['host'], 'target': config['target']}
    signed.post(config, {'action':'check', **common})
    prior = Path('hosting-old/unzip-v2.php').read_bytes()
    new = Path('hosting-new/unzip-v2.php').read_bytes()
    if not prior or not new or prior == new or len(new) > 65536:
        raise ValueError('Invalid pinned receiver payload')
    old_hash, new_hash = (hashlib.sha256(data).hexdigest() for data in (prior, new))
    nonce = secrets.token_hex(10)
    stage = ROOT + '.hosting-delta-' + nonce + '.incoming'
    backup = ROOT + '.hosting-delta-' + nonce + '.rollback'
    attempted = False
    release_ok = False
    rollback_ok = False
    ftp = transport.connect()
    try:
        actual = remote_sha(ftp, LIVE)
        if actual == new_hash:
            verify(signed, config, common)
            print('HOSTING_DELTA_ENDPOINT=PASS already_installed=true')
            return
        if actual != old_hash:
            raise RuntimeError('Live receiver does not match the approved starting revision; no file changed')
        if exists(ftp, stage) or exists(ftp, backup):
            raise RuntimeError('Unexpected private staging path')
        for remote, payload, sha in ((backup, prior, old_hash), (stage, new, new_hash)):
            ftp.storbinary('STOR ' + remote, io.BytesIO(payload))
            if remote_sha(ftp, remote) != sha:
                raise RuntimeError('Private staging checksum mismatch')
        if remote_sha(ftp, LIVE) != old_hash:
            raise RuntimeError('Live receiver changed during preparation')
        attempted = True
        # Require server-side rename over the existing file; never delete the live endpoint first.
        ftp.rename(stage, LIVE)
        if remote_sha(ftp, LIVE) != new_hash:
            raise RuntimeError('Installed receiver checksum mismatch')
        verify(signed, config, common)
        release_ok = True
        print('HOSTING_DELTA_ENDPOINT=PASS installed=true')
    except BaseException:
        if attempted:
            try:
                ftp.close()
                ftp = transport.connect()
                actual = remote_sha(ftp, LIVE)
                if actual == new_hash:
                    ftp.rename(backup, LIVE)
                elif actual != old_hash:
                    raise RuntimeError('Unexpected live receiver revision during rollback')
                if remote_sha(ftp, LIVE) != old_hash:
                    raise RuntimeError('Prior receiver checksum not restored')
                signed.post(config, {'action': 'check', **common})
                rollback_ok = True
                print('HOSTING_DELTA_ENDPOINT_ROLLBACK=PASS')
            except Exception:
                print('::error::HOSTING_DELTA_ENDPOINT_ROLLBACK=MANUAL_REVIEW_REQUIRED', file=sys.stderr)
        raise
    finally:
        for path in (stage, backup):
            try:
                if path == backup and attempted and not (release_ok or rollback_ok):
                    continue
                if exists(ftp, path):
                    ftp.delete(path)
            except (OSError, *ftplib.all_errors):
                pass
        ftp.close()


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, RuntimeError, KeyError, *ftplib.all_errors) as exc:
        detail = str(exc) if isinstance(exc, RuntimeError) else type(exc).__name__
        print('::error::Hosting PHP manifest installation failed: ' + detail[:180], file=sys.stderr)
        sys.exit(1)
