#!/usr/bin/env python3
"""Read-only QA of a real public ESC article in the private RAG index.

No user/session content or credentials are printed; only safe counts/ranks.
"""
import gzip
import importlib.util
import json
import math
from pathlib import Path

spec = importlib.util.spec_from_file_location('rag_index_qa', Path(__file__).with_name('esc-rag-index-qa.py'))
assert spec is not None and spec.loader is not None
qa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(qa)
slug = 'hon-500-ten-mien-quoc-gia-vn-duoc-dang-ky-thanh-cong-chi-sau-1-gio-mo-cap-3-khong-gian-ten-mien-moi'
ftp = None
try:
    ftp = qa.connect_ftp()
    blob = qa.read_file(ftp, 'search-vi.json.gz', 25 * 1024 * 1024)
    if not blob:
        raise RuntimeError('Vietnamese index unavailable')
    raw = gzip.decompress(blob)
    if len(raw) > 96 * 1024 * 1024:
        raise RuntimeError('Oversized Vietnamese index')
    index = json.loads(raw)
    chunks = index.get('chunks', {})
    postings = index.get('postings', {})
    article = [x for x in chunks.values() if slug in str(x.get('url', ''))]
    row = [x for x in article if '.ad.vn' in x.get('text', '').lower() and '50.000' in x.get('text', '') and '100.000' in x.get('text', '')]
    print(f'ESC_RAG_REAL_ARTICLE indexed_chunks={len(article)} fee_rows_in_same_chunk={len(row)}', flush=True)
    if article:
        print('ESC_RAG_REAL_ARTICLE_LOCALE=' + str(article[0].get('lang')), flush=True)
    if not article or not row:
        raise RuntimeError('Published RAG index does not contain the article fee row: investigate source extraction')
    # Mirror baseline PHP BM25 ranking for the short user question, without LLM or SQL.
    terms = ('ad', 'vn', 'tien')
    total = len(chunks)
    average = max(1.0, float(index.get('avgdl', 1)))
    scores = {}
    matched = {}
    for term in terms:
        refs = postings.get(term, {})
        n = len(refs)
        if not n:
            continue
        idf = math.log(1 + (total - n + 0.5) / (n + 0.5))
        for identifier, frequency in refs.items():
            if identifier not in chunks:
                continue
            doclen = chunks[identifier].get('dl', 1)
            denom = frequency + 1.2 * (0.25 + 0.75 * doclen / average)
            scores[identifier] = scores.get(identifier, 0) + idf * (frequency * 2.2 / denom)
            matched[identifier] = matched.get(identifier, 0) + 1
    seen = set()
    ranked_urls = []
    for identifier in sorted(scores, key=scores.get, reverse=True):
        hit = chunks[identifier]
        url = hit['url']
        if matched.get(identifier, 0) < 2 or url in seen:
            continue
        seen.add(url)
        ranked_urls.append(url)
        if len(ranked_urls) == 20:
            break
    rank = next((i + 1 for i, url in enumerate(ranked_urls) if slug in url), 0)
    print(f'ESC_RAG_BASELINE_QUERY rank_in_first_20={rank} inspected_docs={len(ranked_urls)}', flush=True)
except Exception as ex:
    print('::error::ESC RAG indexed article QA failed: ' + type(ex).__name__, flush=True)
    raise
finally:
    qa.safely_close(ftp)
