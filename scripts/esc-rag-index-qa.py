#!/usr/bin/env python3
"""ESC.VN RAG bootstrap / verification using authenticated FTPS (no credentials logged).

Invokes the pre-existing WordPress WP-Cron endpoint to run the background batch,
never writes CMS content directly, and checks the actual private RAG index.
"""
import collections
import ftplib
import gzip
import io
import json
import os
import re
import ssl
import sys
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit

ROOT = '/domains/admin.esc.vn/.esc-rag-index'
ADMIN = 'https://admin.esc.vn/wp-admin/'
CRON = 'https://admin.esc.vn/wp-cron.php?doing_wp_cron'
CYCLES = 45
PAUSE_SECONDS = 8


def sanitized_http(url: str) -> int:
    if urlsplit(url).hostname != 'admin.esc.vn':
        raise RuntimeError('Refusing to call unexpected WordPress host')
    request = urllib.request.Request(url, headers={'User-Agent': 'ESC-RAG-Index-QA/1.0'})
    try:
        with urllib.request.urlopen(request, timeout=25) as response:
            return response.status
    except urllib.error.HTTPError as ex:
        return ex.code
    except (urllib.error.URLError, TimeoutError):
        return 0


def connect_ftp() -> ftplib.FTP_TLS:
    server = os.environ['FTP_SERVER'].strip()
    if not re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9.-]*', server):
        raise RuntimeError('Untrusted FTPS server')
    ctx = ssl.create_default_context()
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    if os.environ.get('ESC_FTPS_CA_PEM'):
        ctx.load_verify_locations(cadata=os.environ['ESC_FTPS_CA_PEM'])
    ftp = ftplib.FTP_TLS(context=ctx, timeout=25)
    ftp.connect(server, 21, timeout=25)
    ftp.login(os.environ['FTP_USERNAME'], os.environ['FTP_PASSWORD'])
    ftp.prot_p()
    ftp.set_pasv(True)
    ftp.voidcmd('TYPE I')
    ftp.cwd(ROOT)
    return ftp


def read_file(ftp: ftplib.FTP_TLS, name: str, limit: int = 1024 * 1024) -> bytes | None:
    if not re.fullmatch(r'[a-zA-Z0-9._-]+', name):
        raise RuntimeError('Unsafe index filename')
    buf = io.BytesIO()
    def put(chunk: bytes) -> None:
        if buf.tell() + len(chunk) > limit:
            raise RuntimeError('Unexpected oversized index file')
        buf.write(chunk)
    try:
        ftp.retrbinary('RETR ' + name, put, blocksize=32768)
    except ftplib.error_perm as ex:
        if str(ex).startswith('550'):
            return None
        raise
    return buf.getvalue()


def read_json(ftp: ftplib.FTP_TLS, name: str) -> dict | None:
    raw = read_file(ftp, name, 16384)
    if raw is None:
        return None
    data = json.loads(raw)
    if not isinstance(data, dict):
        raise RuntimeError('RAG index metadata is malformed')
    return data



def verify_vnnic_index(ftp: ftplib.FTP_TLS) -> bool:
    ready = read_json(ftp, 'vnnic-ready.json')
    if ready is None:
        state_raw = read_file(ftp, 'vnnic-build.json', 8 * 1024 * 1024)
        state = json.loads(state_raw) if state_raw is not None else None
        if state is not None and not isinstance(state, dict):
            raise RuntimeError('VNNIC build metadata is malformed')
        if state is not None:
            print(
                'ESC_VNNIC_INDEX_STATUS=PENDING '
                f"processed={int(state.get('processed', 0))} "
                f"documents={len(state.get('documents', {})) if isinstance(state.get('documents'), dict) else 0} "
                f"errors={int(state.get('errors', 0))}",
                flush=True,
            )
        else:
            print('ESC_VNNIC_INDEX_STATUS=PENDING bootstrap_not_ready', flush=True)
        return False
    if ready.get('provider') != 'VNNIC':
        raise RuntimeError('VNNIC ready metadata provider mismatch')
    documents = int(ready.get('documents', 0))
    expected_chunks = int(ready.get('chunks', 0))
    if documents <= 0 or expected_chunks <= 0:
        print('ESC_VNNIC_INDEX_STATUS=PENDING ready_metadata_empty', flush=True)
        return False
    blob = read_file(ftp, 'vnnic-search.json.gz', 16 * 1024 * 1024)
    if not blob:
        raise RuntimeError('Published VNNIC index data missing')
    decoded = gzip.decompress(blob)
    if len(decoded) > 64 * 1024 * 1024:
        raise RuntimeError('Decoded VNNIC index unexpectedly large')
    index = json.loads(decoded)
    if index.get('provider') != 'VNNIC':
        raise RuntimeError('VNNIC index provider mismatch')
    chunks = index.get('chunks', {})
    postings = index.get('postings', {})
    if not isinstance(chunks, dict) or not isinstance(postings, dict) or len(chunks) != expected_chunks:
        raise RuntimeError('Invalid VNNIC index chunk inventory')
    urls = set()
    searchable = 0
    regulatory = 0
    for chunk_id, chunk in chunks.items():
        if not isinstance(chunk, dict):
            raise RuntimeError('Malformed VNNIC index chunk')
        url = str(chunk.get('url', ''))
        if not url.startswith('https://www.vnnic.vn/'):
            raise RuntimeError('VNNIC index contains an untrusted source URL')
        urls.add(url)
        if any(chunk_id in refs for refs in postings.values() if isinstance(refs, dict)):
            searchable += 1
        text = (str(chunk.get('title', '')) + ' ' + str(chunk.get('text', ''))).lower()
        if any(term in text for term in ('thông tư', 'nghị định', 'quy định', 'địa giới', 'tên miền được bảo vệ')):
            regulatory += 1
    if len(urls) != documents:
        raise RuntimeError('VNNIC document count does not match indexed source URLs')
    if searchable <= 0 or regulatory <= 0:
        raise RuntimeError('VNNIC index lacks searchable regulatory evidence')
    print(
        f'ESC_VNNIC_INDEX_STATUS=PASS documents={documents} chunks={expected_chunks} '
        f'urls={len(urls)} searchable={searchable} regulatory_chunks={regulatory}',
        flush=True,
    )
    return True

def verify_index(ftp: ftplib.FTP_TLS, ready: dict) -> bool:
    documents = int(ready.get('documents', 0))
    locales = ready.get('locales', {})
    if not isinstance(locales, dict):
        raise RuntimeError('Missing locale breakdown')
    vi_count = int(locales.get('vi', 0))
    print(f'ESC_RAG_READINESS documents={documents} vi_chunks={vi_count} locales={len(locales)}', flush=True)
    if documents <= 0 or vi_count <= 0:
        print('ESC_RAG_INDEX_STATUS=PENDING ready_metadata_empty', flush=True)
        return False
    blob = read_file(ftp, 'search-vi.json.gz', 25 * 1024 * 1024)
    if not blob:
        raise RuntimeError('Published Vietnamese index data missing')
    decoded = gzip.decompress(blob)
    if len(decoded) > 96 * 1024 * 1024:
        raise RuntimeError('Decoded RAG index unexpectedly large')
    index = json.loads(decoded)
    if index.get('locale') != 'vi':
        raise RuntimeError('Index locale mismatch')
    chunks = index.get('chunks', {})
    postings = index.get('postings', {})
    if not isinstance(chunks, dict) or not isinstance(postings, dict) or len(chunks) != vi_count:
        raise RuntimeError('Invalid RAG index chunk inventory')
    kinds = collections.Counter()
    examples = {}
    for chunk in chunks.values():
        if chunk.get('lang') != 'vi' or not str(chunk.get('url', '')).startswith('https://esc.vn/'):
            raise RuntimeError('RAG source URL/locale validation failed')
        kind = str(chunk.get('type', 'unknown'))
        kinds[kind] += 1
        examples.setdefault(kind, chunk)
    # Verify that a genuine indexed document has a searchable title term.
    for kind, chunk in examples.items():
        chunk_id = str(chunk.get('id', ''))
        term_found = any(chunk_id in refs for refs in postings.values() if isinstance(refs, dict))
        if not term_found:
            raise RuntimeError('RAG postings cannot find sample indexed chunk')
        print(f'ESC_RAG_SOURCE_QA type={kind} chunks={kinds[kind]} searchable=PASS', flush=True)
    table_chunks = sum('Bảng TablePress ' in str(chunk.get('text', '')) for chunk in chunks.values())
    print(f'ESC_RAG_TABLEPRESS_QA indexed_chunks={table_chunks}', flush=True)
    if table_chunks < 1:
        print('ESC_RAG_TABLEPRESS_QA=PENDING awaiting TablePress source reindex', flush=True)
        return False
    print('ESC_RAG_TABLEPRESS_QA=PASS', flush=True)
    print(f'ESC_RAG_INDEX_STATUS=PASS documents={documents} vi_chunks={vi_count} verified_index=1', flush=True)
    if not verify_vnnic_index(ftp):
        return False
    return True


def summary(ftp: ftplib.FTP_TLS, cycle: int) -> tuple[bool, str]:
    ready = read_json(ftp, 'ready.json')
    if ready is not None:
        if verify_index(ftp, ready):
            return True, 'ready'
        return False, 'ready_empty'
    state = read_json(ftp, 'build.json')
    if state is not None:
        offset = int(state.get('offset', 0))
        indexed = int(state.get('indexed', 0))
        skipped = int(state.get('skipped', 0))
        print(f'ESC_RAG_INDEX_PROGRESS cycle={cycle} offset={offset} indexed={indexed} skipped={skipped}', flush=True)
        return False, f'build:{offset}/{indexed}'
    print(f'ESC_RAG_INDEX_PROGRESS cycle={cycle} bootstrap_pending', flush=True)
    return False, 'not_started'


def safely_close(ftp: ftplib.FTP_TLS | None) -> None:
    if ftp is None:
        return
    try:
        ftp.quit()
    except ftplib.all_errors:
        ftp.close()


def main() -> int:
    # WordPress init must run once to register an initial build event.
    first_http = sanitized_http(ADMIN)
    print('ESC_RAG_WP_INIT_HTTP=' + str(first_http), flush=True)
    if first_http not in (200, 301, 302, 303):
        print('::error::WordPress init did not respond normally', flush=True)
        return 1
    ftp = None
    last = None
    no_progress = 0
    try:
        for cycle in range(1, CYCLES + 1):
            if ftp is None:
                try:
                    ftp = connect_ftp()
                except ftplib.error_perm:
                    print('::error::ESC_RAG_INDEX_BLOCKED private_directory_not_visible_to_FTPS', flush=True)
                    return 1
            try:
                done, state = summary(ftp, cycle)
            except ftplib.all_errors:
                safely_close(ftp)
                ftp = None
                continue
            if done:
                return 0
            if state == last:
                no_progress += 1
            else:
                no_progress = 0
            last = state
            if cycle >= 8 and no_progress >= 6:
                print(f'ESC_RAG_NO_PROGRESS state={state} cycles={no_progress}', flush=True)
            code = sanitized_http(CRON)
            print(f'ESC_RAG_WP_CRON_HTTP={code} cycle={cycle}', flush=True)
            if code not in (200, 204):
                print('::error::ESC_RAG_INDEX_BLOCKED wp_cron_http=' + str(code), flush=True)
                return 1
            time.sleep(PAUSE_SECONDS)
        print(f'::error::ESC_RAG_INDEX_PENDING_AFTER_CRON last_state={last}', flush=True)
        return 1
    finally:
        safely_close(ftp)


if __name__ == '__main__':
    sys.exit(main())
