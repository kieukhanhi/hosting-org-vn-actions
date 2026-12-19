#!/usr/bin/env python3
"""Stage and remove this run's exact temporary Microsoft 365 admin helper.

Certificate-verified FTPS is the established deployment transport. The helper
is uploaded under a non-PHP name, read back, then renamed into place. A private
intent marker is written before upload so cleanup covers ambiguous failures.
No credentials or FTP responses enter logs or evidence artifacts.
"""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys


REMOTE_ROOT = '/domains/admin.esc.vn/public_html/wp-content/mu-plugins'
SOURCE = Path('scripts/esc-m365-en-sync-once.php')
PREFIX = 'esc-m365-en-sync-once-'


class StageError(RuntimeError):
    pass


def require(condition, message):
    if not condition:
        raise StageError(message)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--mode', choices=('stage', 'cleanup'), required=True)
    parser.add_argument('--output-dir', default='artifacts/m365-en/reconciliation')
    args = parser.parse_args()
    run_id = os.environ.get('GITHUB_RUN_ID', '')
    attempt = os.environ.get('GITHUB_RUN_ATTEMPT', '')
    require(bool(re.fullmatch(r'[0-9]+', run_id)), 'INVALID_RUN_ID')
    require(bool(re.fullmatch(r'[0-9]+', attempt)), 'INVALID_RUN_ATTEMPT')
    private_root = Path(os.environ['RUNNER_TEMP']) / 'esc-m365-en' / 'ftps'
    private_root.mkdir(parents=True, exist_ok=True, mode=0o700)
    marker_path = private_root / 'helper-state.json'
    public_root = Path(args.output_dir)
    public_root.mkdir(parents=True, exist_ok=True)
    final_name = f'{PREFIX}{run_id}-{attempt}.php'
    temp_name = f'{PREFIX}{run_id}-{attempt}.upload'
    readback = private_root / 'helper-readback'

    def save_marker(value):
        temporary = marker_path.with_suffix('.new')
        temporary.write_text(json.dumps(value, sort_keys=True))
        temporary.chmod(0o600)
        temporary.replace(marker_path)

    def evidence(value):
        (public_root / f'ftps-{args.mode}.json').write_text(
            json.dumps(value, indent=2, sort_keys=True) + '\n')

    def ftp(commands):
        server = os.environ.get('FTP_SERVER', '')
        user = os.environ.get('FTP_USERNAME', '')
        password = os.environ.get('FTP_PASSWORD', '')
        protocol = os.environ.get('FTP_PROTOCOL', '') or 'ftp'
        require(server and user and password, 'FTP_SECRETS_UNAVAILABLE')
        require(protocol in ('ftp', 'ftps'), 'UNSUPPORTED_FTP_PROTOCOL')
        require(not re.search(r'[\s/@]', server) and '://' not in server,
                'UNEXPECTED_FTP_SERVER_FORMAT')
        # No shell is involved; all FTP paths and commands are fixed by this file.
        script = '\n'.join([
            'set cmd:fail-exit yes',
            'set ftp:ssl-force yes',
            'set ftp:ssl-protect-data yes',
            'set ssl:verify-certificate yes',
            'set net:max-retries 1',
            'set net:timeout 20',
            'set cache:enable no',
            *commands, 'bye', '',
        ])
        try:
            result = subprocess.run(
                ['lftp', '-u', f'{user},{password}', f'{protocol}://{server}'],
                input=script, text=True, capture_output=True, timeout=100,
                check=False)
        except (OSError, subprocess.TimeoutExpired):
            raise StageError('FTPS_TRANSPORT_FAILURE_REVIEW_STATE') from None
        require(result.returncode == 0, 'FTPS_OPERATION_FAILED_REVIEW_STATE')
        return result.stdout

    def listing():
        names = ftp([f'cls -1 "{REMOTE_ROOT}/"']).splitlines()
        return {Path(name.strip().rstrip('/')).name for name in names if name.strip()}

    def download(name):
        # Both the local and remote names are generated from numeric run IDs.
        require(name in (final_name, temp_name), 'UNSCOPED_REMOTE_FILENAME')
        readback.unlink(missing_ok=True)
        ftp([f'get "{REMOTE_ROOT}/{name}" -o "{readback}"'])
        return digest(readback)

    if args.mode == 'stage':
        require(SOURCE.is_file(), 'APPROVED_HELPER_MISSING')
        require(not marker_path.exists(), 'EXISTING_STAGE_STATE_REQUIRES_CLEANUP')
        source_hash = digest(SOURCE)
        names = listing()
        require(not any(name.startswith('esc-m365-en-sync-once') for name in names),
                'PREEXISTING_M365_HELPER_REQUIRES_REVIEW')
        state = {'schema_version': 1, 'run_id': run_id, 'attempt': attempt,
                 'final_name': final_name, 'temp_name': temp_name,
                 'sha256': source_hash, 'phase': 'upload_intent'}
        save_marker(state)
        ftp([f'put "{SOURCE}" -o "{REMOTE_ROOT}/{temp_name}"'])
        require(download(temp_name) == source_hash, 'STAGED_UPLOAD_CHECKSUM_MISMATCH')
        state['phase'] = 'activate_intent'
        save_marker(state)
        ftp([f'mv "{REMOTE_ROOT}/{temp_name}" "{REMOTE_ROOT}/{final_name}"'])
        require(download(final_name) == source_hash, 'ACTIVE_HELPER_CHECKSUM_MISMATCH')
        state['phase'] = 'staged'
        save_marker(state)
        evidence({'status': 'PASS', 'helper': final_name, 'sha256': source_hash,
                  'certificate_verification': True, 'readback_verified': True})
        print('M365_HELPER_STAGED: exact source verified over FTPS')
        return

    if not marker_path.exists():
        evidence({'status': 'NOT_STAGED', 'cleanup_remaining': 0})
        print('M365_HELPER_CLEANUP: no upload was attempted')
        return
    state = {}
    try:
        state = json.loads(marker_path.read_text())
        require(isinstance(state, dict) and state.get('run_id') == run_id and state.get('attempt') == attempt
                and state.get('final_name') == final_name and state.get('temp_name') == temp_name
                and re.fullmatch(r'[a-f0-9]{64}', state.get('sha256', '')),
                'CLEANUP_FAILED: unexpected ownership marker')
        names = listing()
        ambiguous_removals = 0
        if final_name in names:
            require(download(final_name) == state['sha256'],
                    'CLEANUP_FAILED: active helper changed; refused deletion')
            try:
                ftp([f'rm "{REMOTE_ROOT}/{final_name}"'])
            except StageError:
                ambiguous_removals += 1
        if temp_name in names:
            # Initial absence plus intent proves ownership even for partial uploads.
            try:
                ftp([f'rm "{REMOTE_ROOT}/{temp_name}"'])
            except StageError:
                ambiguous_removals += 1
        # A failed transport may still have removed the file. Read actual state;
        # never infer either success or residue from the command's exit alone.
        remaining = listing().intersection({final_name, temp_name})
        require(not remaining, 'CLEANUP_FAILED: temporary helper remains')
        state['phase'] = 'removed_verified'
        save_marker(state)
        evidence({'status': 'PASS', 'helper': final_name, 'sha256': state['sha256'],
                  'cleanup_remaining': 0, 'remote_absence_verified': True,
                  'ambiguous_removals_resolved': ambiguous_removals})
        readback.unlink(missing_ok=True)
        print('M365_HELPER_CLEANUP_PASS: remote absence verified; cleanup_remaining=0')
    except (StageError, KeyError, ValueError, OSError) as error:
        code = str(error) if isinstance(error, StageError) else 'LOCAL_CLEANUP_STATE_ERROR'
        ownership = {'run_id': run_id, 'attempt': attempt,
                     'final_name': final_name, 'temp_name': temp_name}
        if isinstance(state, dict):
            if re.fullmatch(r'[a-f0-9]{64}', str(state.get('sha256', ''))):
                ownership['sha256'] = state['sha256']
            if state.get('phase') in ('upload_intent', 'activate_intent', 'staged', 'removed_verified'):
                ownership['phase'] = state['phase']
        evidence({'status': 'FAIL', 'helper': final_name, 'cleanup_remaining': 'unknown',
                  'remote_absence_verified': False, 'code': code, 'ownership': ownership})
        raise


if __name__ == '__main__':
    try:
        main()
    except (StageError, KeyError, ValueError, OSError) as error:
        # Only deliberately non-secret messages are emitted.
        label = str(error) if isinstance(error, StageError) else 'LOCAL_STAGE_STATE_ERROR'
        print(('CLEANUP_FAILED: ' if '--mode' in sys.argv and 'cleanup' in sys.argv else '')
              + label, file=sys.stderr)
        sys.exit(1)
