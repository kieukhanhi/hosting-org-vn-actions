#!/usr/bin/env python3
"""Create the four genuine English Microsoft 365 translations in WordPress.

Uses the existing authenticated WordPress client, observed native WooCommerce
Duplicate links, and the registered product REST editor. Original commerce data
is never rewritten. Authentication and full commerce backups remain on private
runner disk. Public artifacts are projections read through a separate client.
"""
from __future__ import annotations

import argparse
import copy
import hashlib
import html
from html.parser import HTMLParser
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import urllib.parse
import urllib.request
import urllib.response


def load_helper():
    path = Path(__file__).with_name("wordpress-home-en-sync.py")
    spec = importlib.util.spec_from_file_location("esc_home_sync", path)
    if spec is None or spec.loader is None:
        raise RuntimeError("WORDPRESS_CLIENT_UNAVAILABLE")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


sync = load_helper()
require = sync.require
SOURCE_IDS = (1005, 1006, 1007, 1008)
# Provenance: native Woo Duplicate response recorded in Actions run 46795871230.
# This entry grants read-only diagnosis, never automatic adoption or a new copy.
INSPECT_PAIRS = {1005: 55832}
# Provenance: all four translations passed in Actions run 46798041773.
# These IDs authorize public read-only verification, never creation or adoption.
VERIFIED_PAIRS = {1005: 55832, 1006: 55833, 1007: 55834, 1008: 55835}
METADATA_FIELDS = "id,slug,status,title,excerpt,acf,price,featured_media"
PRODUCT_KEYS = (
    "id", "slug", "status", "modified_gmt", "title", "content", "excerpt", "acf",
    "featured_media", "featured_media_url", "price", "prices", "product_cat",
    "product_tag", "product_categories", "attributes", "tax_data",
)
COMMERCE_KEYS = (
    "type", "featured", "catalog_visibility", "description", "regular_price",
    "sale_price", "price", "date_on_sale_from", "date_on_sale_from_gmt",
    "date_on_sale_to", "date_on_sale_to_gmt", "virtual", "downloadable",
    "downloads", "download_limit", "download_expiry", "external_url",
    "button_text", "tax_status", "tax_class", "manage_stock", "stock_quantity",
    "backorders", "stock_status", "sold_individually", "weight", "dimensions",
    "shipping_class", "shipping_class_id", "reviews_allowed", "purchase_note",
    "categories", "tags", "images", "attributes", "default_attributes",
    "variations", "grouped_products", "upsell_ids", "cross_sell_ids", "menu_order",
)


def product_projection(value):
    return sync.project(value, PRODUCT_KEYS)


def product_hash(value):
    return sync.digest(product_projection(value))


def text_html(value):
    return html.unescape(re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", value or ""))).strip()


def origin_id(value):
    raw = value.get("acf", {}).get("origin_product_id")
    if isinstance(raw, list):
        require(len(raw) <= 1, "AMBIGUOUS_PRODUCT_ORIGIN")
        raw = raw[0] if raw else 0
    try:
        return int(raw or 0)
    except (ValueError, TypeError):
        raise sync.SyncError("INVALID_PRODUCT_ORIGIN") from None


def acf_value(value, key):
    raw = value.get("acf", {}).get(key)
    return raw.get("value") if isinstance(raw, dict) else raw


class NativeControls(HTMLParser):
    def __init__(self, document, source_id):
        super().__init__(convert_charrefs=True)
        self.source_id = source_id
        self.duplicate_urls = []
        self.feed(document)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "a" and attrs.get("href"):
            parsed = urllib.parse.urlsplit(sync.safe_url(attrs["href"])) if "action=duplicate_product" in attrs["href"] else None
            if parsed is not None:
                query = urllib.parse.parse_qs(parsed.query)
                if (parsed.path == "/wp-admin/edit.php" and query.get("action") == ["duplicate_product"]
                        and query.get("post") == [str(self.source_id)]
                        and query.get("post_type") == ["product"]):
                    require(set(query) == {"action", "post", "post_type", "_wpnonce"},
                            "UNEXPECTED_NATIVE_DUPLICATE_PARAMETERS")
                    require(len(query["_wpnonce"]) == 1 and re.fullmatch(r"[A-Za-z0-9]{8,20}", query["_wpnonce"][0]),
                            "NATIVE_DUPLICATE_NONCE_UNAVAILABLE")
                    self.duplicate_urls.append(sync.safe_url(attrs["href"]))


class MetadataCounts(urllib.request.BaseHandler):
    """Capture only REST pagination counts from the ordinary authenticated client."""

    def __init__(self, owner):
        self.owner = owner

    def http_response(self, request, response):
        if urllib.parse.urlsplit(request.full_url).path == "/wp-json/wp/v2/product":
            self.owner.metadata_counts = (response.headers.get("X-WP-Total"),
                                          response.headers.get("X-WP-TotalPages"))
        return response

    https_response = http_response


def rest_error_projection(value, status, target_id, private_values):
    """Keep REST validation diagnostics useful without retaining response bodies."""
    def safe_message(value):
        if not isinstance(value, str):
            return ""
        for secret in private_values:
            if not secret:
                continue
            for representation in {secret, html.escape(secret), urllib.parse.quote(secret, safe="")}:
                value = value.replace(representation, "[redacted]")
        value = re.sub(r"https?://\S+", "[url]", value)
        value = re.sub(r"(?i)\b(?:authorization|cookie|set-cookie|password|passwd|pwd|nonce|_wpnonce|token|secret|credentials)\s*[:=]\s*[^,;\s]+", "[redacted]", value)
        value = re.sub(r"<[^>]*>", "", value)
        return re.sub(r"\s+", " ", value).strip()[:300]

    def safe_key(value):
        value = safe_message(value)
        return value if re.fullmatch(r"[A-Za-z0-9_.\[\]/:-]{1,100}", value) else "unrecognized"

    report = {"http_status": int(status), "target_id": int(target_id),
              "code": "non_json_error", "message": "", "param_keys": [], "detail_keys": [],
              "validation": []}
    if not isinstance(value, dict):
        return report
    report["code"] = safe_key(value.get("code", "unrecognized"))
    report["message"] = safe_message(value.get("message", ""))
    data = value.get("data") if isinstance(value.get("data"), dict) else {}
    params = data.get("params") if isinstance(data.get("params"), dict) else {}
    details = data.get("details") if isinstance(data.get("details"), dict) else {}
    report["param_keys"] = [safe_key(k) for k in list(params)[:20]]
    report["detail_keys"] = [safe_key(k) for k in list(details)[:20]]
    for key, message in list(params.items())[:8]:
        report["validation"].append({"param": safe_key(key), "message": safe_message(message)})
    for key, detail in list(details.items())[:8]:
        if not isinstance(detail, dict):
            continue
        item = {"param": safe_key(key), "code": safe_key(detail.get("code", "unrecognized")),
                "message": safe_message(detail.get("message", ""))}
        nested = detail.get("data") if isinstance(detail.get("data"), dict) else {}
        if isinstance(nested.get("param"), str):
            item["param_path"] = safe_key(nested["param"])
        report["validation"].append(item)
    return report


class RestErrorDiagnostics(urllib.request.BaseHandler):
    # Runs before urllib's HTTPErrorProcessor (1000). The original bytes are
    # restored so the shared client still detects auth challenges and stops.
    handler_order = 600

    def __init__(self, owner):
        self.owner = owner

    def http_response(self, request, response):
        match = re.fullmatch(r"/wp-json/wp/v2/product/(\d+)", urllib.parse.urlsplit(request.full_url).path)
        status = response.getcode()
        if (request.get_method() != "POST" or not match or int(match[1]) not in self.owner.target_ids
                or not isinstance(status, int) or not 400 <= status < 500):
            return response
        payload = response.read(sync.MAX_RESPONSE_BYTES + 1)
        require(len(payload) <= sync.MAX_RESPONSE_BYTES, "PRODUCT_REST_ERROR_TOO_LARGE_STOP_NO_RETRY")
        try:
            value = json.loads(payload)
        except (ValueError, UnicodeDecodeError):
            value = None
        report = rest_error_projection(value, status, int(match[1]), self.owner.private_values)
        self.owner.last_rest_error = report
        print("PRODUCT_REST_ERROR: " + json.dumps(report, ensure_ascii=False, sort_keys=True), flush=True)
        restored = urllib.response.addinfourl(io.BytesIO(payload), response.headers,
                                             response.url, status)
        restored.msg = getattr(response, "msg", "")
        response.close()
        return restored

    https_response = http_response


class ProductWordPress(sync.WordPress):
    def __init__(self):
        super().__init__()
        self.target_ids = set()
        self.native_duplicate_urls = set()
        self.native_duplicate_active = False
        self.inspect_only = False
        self.metadata_counts = (None, None)
        self.last_rest_error = None
        self.opener.add_handler(MetadataCounts(self))
        self.opener.add_handler(RestErrorDiagnostics(self))

    def request(self, path, *, form=None, body=None, authenticated=False, allow_missing=False):
        url = sync.safe_url(path)
        parsed = urllib.parse.urlsplit(url)
        query = urllib.parse.parse_qs(parsed.query)
        if form is not None:
            require(parsed.path == "/wp-login.php" and body is None,
                    "FORM_WRITE_OUTSIDE_LOGIN_SCOPE")
        elif body is not None:
            require(not self.inspect_only, "INSPECT_MODE_CANNOT_WRITE")
            self.last_rest_error = None
            match = re.fullmatch(r"/wp-json/wp/v2/product/(\d+)", parsed.path)
            require(match is not None and int(match[1]) in self.target_ids and not parsed.query and authenticated,
                    "PRODUCT_WRITE_OUTSIDE_EN_SCOPE")
            require(set(body) <= {"title", "excerpt", "slug", "status", "acf"},
                    "PRODUCT_WRITE_FIELDS_OUTSIDE_TRANSLATION_SCOPE")
            require(set(body.get("acf", {})) <= {"unit"},
                    "PRODUCT_ACF_WRITE_OUTSIDE_TRANSLATION_SCOPE")
        elif query.get("action") == ["duplicate_product"]:
            require(not self.inspect_only, "INSPECT_MODE_CANNOT_DUPLICATE")
            require(url in self.native_duplicate_urls and self.native_duplicate_active,
                    "DUPLICATE_MUST_USE_OBSERVED_NATIVE_CONTROL")
        else:
            product_path = re.fullmatch(r"/wp-json/(?:wp/v2/product|wc/v3/products)/(\d+)", parsed.path)
            if product_path:
                require(int(product_path[1]) in set(SOURCE_IDS) | self.target_ids,
                        "PRODUCT_READ_OUTSIDE_SCOPE")
            else:
                require(parsed.path in {"/wp-admin/", "/wp-login.php", "/wp-admin/admin-ajax.php",
                                        "/wp-admin/post.php", "/wp-admin/edit.php", "/wp-json/wp/v2/product"},
                        "REQUEST_OUTSIDE_PRODUCT_WORKFLOW")
                if parsed.path == "/wp-admin/admin-ajax.php":
                    require(query == {"action": ["rest-nonce"]}, "AJAX_OUTSIDE_NONCE_SCOPE")
                elif parsed.path == "/wp-admin/edit.php":
                    require(query.get("post_type") == ["product"] and len(query.get("p", [])) == 1
                            and int(query["p"][0]) in SOURCE_IDS, "LIST_READ_OUTSIDE_SOURCE_SCOPE")
                elif parsed.path == "/wp-admin/post.php":
                    require(query.get("action") == ["edit"] and len(query.get("post", [])) == 1
                            and int(query["post"][0]) in set(SOURCE_IDS) | self.target_ids,
                            "EDITOR_READ_OUTSIDE_SOURCE_SCOPE")
                elif parsed.path == "/wp-json/wp/v2/product":
                    require(set(query) == {"status", "context", "per_page", "page", "orderby", "order", "_fields"}
                            and query.get("status") == ["any"] and query.get("context") == ["edit"]
                            and query.get("_fields") == [METADATA_FIELDS]
                            and query.get("per_page") == ["100"] and query.get("orderby") == ["id"]
                            and query.get("order") == ["asc"] and len(query.get("page", [])) == 1
                            and query["page"][0].isdigit() and 1 <= int(query["page"][0]) <= 100
                            and authenticated,
                            "PRODUCT_COLLECTION_READ_OUTSIDE_SCOPE")
        return super().request(path, form=form, body=body, authenticated=authenticated,
                               allow_missing=allow_missing)

    def private_product(self, product_id):
        value = self.get_json(f"/wp-json/wp/v2/product/{product_id}?context=edit", authenticated=True)
        require(isinstance(value, dict) and value.get("id") == product_id
                and isinstance(value.get("excerpt", {}).get("raw"), str), "PRIVATE_PRODUCT_READ_UNAVAILABLE")
        return value

    def commerce(self, product_id):
        value = self.get_json(f"/wp-json/wc/v3/products/{product_id}?context=edit", authenticated=True)
        require(isinstance(value, dict) and value.get("id") == product_id,
                "COMMERCE_BACKUP_UNAVAILABLE")
        return value

    def native_translation(self, source_id, *, records=None):
        """Resolve the real translation relation from complete authenticated metadata.

        Admin presentation can differ by the deployed MU-plugin version. The
        registered product REST endpoint and stored ACF relation are authoritative.
        """
        require(source_id in SOURCE_IDS, "TRANSLATION_LOOKUP_OUTSIDE_SOURCE_SCOPE")
        records = self.matching_records() if records is None else records
        matches = [row for row in records if origin_id(row) == source_id and sync.language(row) == "en"]
        require(len(matches) <= 1,
                f"DUPLICATE_EN_TRANSLATIONS:source={source_id}:count={len(matches)}")
        target_id = matches[0]["id"] if matches else None
        if target_id:
            require(isinstance(target_id, int) and target_id > 0 and target_id not in SOURCE_IDS,
                    "TRANSLATION_ID_INVALID")
            self.target_ids.add(target_id)
        return target_id

    def prepare_duplicate(self, source_id):
        document = self.get_html(f"/wp-admin/post.php?post={source_id}&action=edit")
        urls = set(NativeControls(document, source_id).duplicate_urls)
        require(len(urls) == 1,
                f"NATIVE_DUPLICATE_CONTROL_UNAVAILABLE:source={source_id}:matching_controls={len(urls)}")
        url = urls.pop()
        self.native_duplicate_urls.add(url)
        self.private_values.append(urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)["_wpnonce"][0])
        return url

    def duplicate(self, source_id, native_url):
        require(native_url in self.native_duplicate_urls, "DUPLICATE_NOT_PREPARED")
        self.native_duplicate_active = True
        try:
            _, final_url, _ = self.request(native_url)
        finally:
            self.native_duplicate_active = False
            self.native_duplicate_urls.discard(native_url)
        parsed = urllib.parse.urlsplit(final_url)
        query = urllib.parse.parse_qs(parsed.query)
        require(parsed.path == "/wp-admin/post.php" and query.get("action") == ["edit"]
                and len(query.get("post", [])) == 1, "DUPLICATE_RESULT_UNCERTAIN_NO_RETRY")
        target_id = int(query["post"][0])
        require(target_id > 0 and target_id not in SOURCE_IDS, "DUPLICATE_RESULT_ID_INVALID")
        self.target_ids.add(target_id)
        return target_id

    def update_translation(self, target_id, body):
        raw, _, _ = self.request(f"/wp-json/wp/v2/product/{target_id}", body=body, authenticated=True)
        try:
            value = json.loads(raw)
        except (ValueError, UnicodeDecodeError):
            raise sync.SyncError("PRODUCT_SAVE_RESULT_UNCERTAIN_NO_RETRY") from None
        require(value.get("id") == target_id, "PRODUCT_SAVE_ID_MISMATCH")
        return value

    def matching_records(self):
        """Read all statuses with a limited projection; never log the record bodies."""
        result = []
        expected_total = None
        expected_pages = None
        seen = set()
        for page in range(1, 101):
            self.metadata_counts = (None, None)
            rows = self.get_json("/wp-json/wp/v2/product?status=any&context=edit"
                                 f"&per_page=100&page={page}&orderby=id&order=asc&_fields={METADATA_FIELDS}",
                                 authenticated=True)
            require(isinstance(rows, list) and len(rows) <= 100, "PRODUCT_METADATA_COLLECTION_UNAVAILABLE")
            total_text, pages_text = self.metadata_counts
            require(isinstance(total_text, str) and total_text.isdigit()
                    and isinstance(pages_text, str) and pages_text.isdigit(),
                    "PRODUCT_METADATA_PAGINATION_COUNTS_UNAVAILABLE")
            total, pages = int(total_text), int(pages_text)
            require(4 <= total <= 10000 and 1 <= pages <= 100 and pages == (total + 99) // 100,
                    "PRODUCT_METADATA_PAGINATION_COUNTS_INVALID")
            if page == 1:
                expected_total, expected_pages = total, pages
            require((total, pages) == (expected_total, expected_pages), "PRODUCT_METADATA_CHANGED_DURING_SCAN")
            ids = [row.get("id") for row in rows if isinstance(row, dict)]
            require(len(ids) == len(rows) and all(isinstance(x, int) and x > 0 for x in ids)
                    and ids == sorted(set(ids)) and not (set(ids) & seen)
                    and (not result or not ids or ids[0] > result[-1]["id"]),
                    "PRODUCT_METADATA_ORDER_OR_IDENTITY_MISMATCH")
            require(len(rows) == min(100, total - (page - 1) * 100), "PRODUCT_METADATA_PAGE_INCOMPLETE")
            seen.update(ids)
            result.extend(rows)
            if page == pages:
                require(len(result) == total and set(SOURCE_IDS).issubset(seen),
                        "PRODUCT_METADATA_COLLECTION_INCOMPLETE")
                print(f"PRODUCT_METADATA_SCAN_READY: records={len(result)} pages={pages}")
                return result
        raise sync.SyncError("PRODUCT_METADATA_SCAN_LIMIT")


class PublicProducts(sync.WordPress):
    def __init__(self):
        self.opener = urllib.request.build_opener(sync.SameOriginRedirect())
        self.rest_nonce = ""
        self.private_values = []
        self.allowed_ids = set(SOURCE_IDS)

    def request(self, path, *, form=None, body=None, authenticated=False, allow_missing=False):
        require(form is None and body is None and not authenticated, "PUBLIC_PRODUCTS_READ_ONLY")
        parsed = urllib.parse.urlsplit(sync.safe_url(path))
        match = re.fullmatch(r"/wp-json/wp/v2/product/(\d+)", parsed.path)
        require(match is not None and int(match[1]) in self.allowed_ids and parsed.query == "context=view",
                "PUBLIC_PRODUCT_ENDPOINT_OUTSIDE_SCOPE")
        return super().request(path)

    def product(self, product_id):
        value = self.get_json(f"/wp-json/wp/v2/product/{product_id}?context=view")
        require(isinstance(value, dict) and value.get("id") == product_id
                and value.get("status") == "publish", "PUBLIC_PRODUCT_READ_UNAVAILABLE")
        return value


def assert_commerce_preserved(source, target):
    require(source.get("type") == "simple" and not source.get("variations"),
            "EXPECTED_SIMPLE_PRODUCTS_ONLY")
    for key in COMMERCE_KEYS:
        require(source.get(key) == target.get(key), "COMMERCE_CHANGED:" + key)
    source_meta = {m.get("key"): m.get("value") for m in source.get("meta_data", [])}
    target_meta = {m.get("key"): m.get("value") for m in target.get("meta_data", [])}
    for key in ("member_product_id", "tld", "currency"):
        require(source_meta.get(key) == target_meta.get(key), "COMMERCE_META_CHANGED:" + key)


def assert_translation(source, target, desired, status):
    require(target.get("status") == status and sync.language(target) == "en"
            and origin_id(target) == source["id"], "TRANSLATION_IDENTITY_MISMATCH")
    require(html.unescape(target.get("title", {}).get("rendered", "")) == desired["title"]
            and target.get("slug") == desired["slug"], "TRANSLATION_TITLE_OR_SLUG_MISMATCH")
    require(text_html(target.get("excerpt", {}).get("rendered")) == text_html(desired["excerpt"]),
            "TRANSLATION_FEATURES_MISMATCH")
    require(acf_value(target, "unit") == "en_nam", "TRANSLATION_UNIT_MISMATCH")
    for key in ("price", "prices", "featured_media", "featured_media_url", "product_cat", "product_tag",
                "product_categories", "attributes", "tax_data", "content"):
        # Private content includes raw/block_version; compare its public HTML only.
        actual = target.get(key)
        expected = source.get(key)
        if key == "content":
            actual, expected = (actual or {}).get("rendered"), (expected or {}).get("rendered")
        require(actual == expected, "SOURCE_PRODUCT_DATA_NOT_PRESERVED:" + key)
    for key in ("member_product_id", "tld", "currency"):
        require(target.get("acf", {}).get(key) == source.get("acf", {}).get(key),
                "SOURCE_ACF_DATA_NOT_PRESERVED:" + key)


def inspect_projection(source, target, source_commerce, target_commerce):
    """Only identifiers, bounded identity labels, hashes and comparison booleans."""
    def identity(value):
        status = value.get("status", "")
        lang = sync.language(value)
        title = value.get("title", {}).get("raw", value.get("title", {}).get("rendered", ""))
        excerpt = value.get("excerpt", {}).get("raw", value.get("excerpt", {}).get("rendered", ""))
        return {"id": value["id"],
                "status": status if status in {"draft", "publish", "private", "pending", "future", "trash", "auto-draft"} else "unrecognized",
                "lang": lang if lang in {"vi", "en", ""} else "unrecognized",
                "origin_product_id": origin_id(value),
                "name_sha256": hashlib.sha256(title.encode("utf-8")).hexdigest(),
                "excerpt_sha256": hashlib.sha256(excerpt.encode("utf-8")).hexdigest()}

    source_meta = {m.get("key"): m.get("value") for m in source_commerce.get("meta_data", [])}
    target_meta = {m.get("key"): m.get("value") for m in target_commerce.get("meta_data", [])}
    return {"phase": "inspected_read_only", "source": identity(source), "target": identity(target),
            "source_is_simple": source_commerce.get("type") == "simple",
            "target_is_simple": target_commerce.get("type") == "simple",
            "commerce_preserved": {key: source_commerce.get(key) == target_commerce.get(key) for key in COMMERCE_KEYS},
            "public_fields_preserved": {key: source.get(key) == target.get(key) for key in (
                "price", "prices", "featured_media", "featured_media_url", "product_cat", "product_tag",
                "product_categories", "attributes", "tax_data")},
            "commerce_meta_preserved": {key: source_meta.get(key) == target_meta.get(key) for key in (
                "member_product_id", "tld", "currency")},
            "excerpt_text_preserved": text_html(source.get("excerpt", {}).get("rendered")) == text_html(target.get("excerpt", {}).get("rendered")),
            "source_sku_preserved": source_commerce.get("sku") == target_commerce.get("sku")}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mode", choices=("plan", "apply", "inspect", "verify"), default="plan")
    parser.add_argument("--copy", type=Path, default=Path("scripts/data/m365-en-copy.json"))
    parser.add_argument("--guards", type=Path, default=Path("scripts/data/m365-en-guards.json"))
    parser.add_argument("--expected-copy-sha256")
    parser.add_argument("--expected-guards-sha256")
    parser.add_argument("--out-dir", "--output-dir", dest="out_dir", type=Path,
                        default=Path("artifacts/m365-en/products"))
    parser.add_argument("--private-dir", type=Path)
    parser.add_argument("--inspect-source-id", type=int)
    parser.add_argument("--inspect-target-id", type=int)
    args = parser.parse_args()
    copy_bytes = args.copy.read_bytes()
    guards_bytes = args.guards.read_bytes()
    copy_data = json.loads(copy_bytes)
    guards = json.loads(guards_bytes)
    copy_digest = hashlib.sha256(copy_bytes).hexdigest()
    guards_digest = hashlib.sha256(guards_bytes).hexdigest()
    if args.mode == "apply":
        require(args.expected_copy_sha256 == copy_digest and args.expected_guards_sha256 == guards_digest,
                "EXPLICIT_COPY_AND_GUARDS_CHECKSUMS_REQUIRED")
    require(copy_data.get("schema_version") == 1 and guards.get("schema_version") == 1,
            "UNSUPPORTED_M365_SCHEMA")
    entries = copy_data.get("products", [])
    require(tuple(e.get("source_id") for e in entries) == SOURCE_IDS, "PRODUCT_WRITE_SCOPE_MISMATCH")
    hashes = {e["source_id"]: e["expected_source_sha256"] for e in guards.get("products", [])}
    require(set(hashes) == set(SOURCE_IDS) and all(sync.HASH_RE.fullmatch(x) for x in hashes.values()),
            "SOURCE_PRODUCT_HASHES_REQUIRED")
    public = PublicProducts()
    sources = {source_id: public.product(source_id) for source_id in SOURCE_IDS}
    for entry in entries:
        source = sources[entry["source_id"]]
        require(product_hash(source) == hashes[source["id"]], "SOURCE_PRODUCT_GUARD_CHANGED")
        require(sync.language(source) == "vi" and not origin_id(source)
                and source["slug"] == entry["source_slug"], "SOURCE_PRODUCT_IDENTITY_MISMATCH")
        require(source.get("price") == entry["price"] and source.get("featured_media") == entry["featured_media"]
                and source.get("featured_media_url") == entry["image"], "COPY_SOURCE_COMMERCE_MISMATCH")
        expected_slug = "microsoft-365-apps-for-business-en" if source["id"] == 1008 else source["slug"] + "-en"
        require(entry["slug"] == expected_slug and entry["features"] and len(entry["features"]) == len(re.findall(r"<p\b", entry["excerpt"])),
                "INVALID_TRANSLATED_COPY")
        require(not re.search(r"<\s*(?:script|iframe|img)\b|\bon\w+\s*=|javascript\s*:", entry["excerpt"], re.I),
                "ACTIVE_OR_IMAGE_CONTENT_OUTSIDE_COPY_SCOPE")

    if args.mode == "verify":
        require(tuple(VERIFIED_PAIRS) == SOURCE_IDS, "VERIFIED_PRODUCT_SCOPE_MISMATCH")
        public.allowed_ids.update(VERIFIED_PAIRS.values())
        outputs = []
        verified = []
        for entry in entries:
            source_id = entry["source_id"]
            target_id = VERIFIED_PAIRS[source_id]
            target = public.product(target_id)
            assert_translation(sources[source_id], target, entry, "publish")
            outputs.append(product_projection(target))
            verified.append({"source_id": source_id, "target_id": target_id})
            print(f"PRODUCT_PUBLIC_VERIFIED: source={source_id} target={target_id}", flush=True)
        for source_id in SOURCE_IDS:
            require(product_hash(public.product(source_id)) == hashes[source_id],
                    "VI_SOURCE_CHANGED_AT_PUBLIC_VERIFICATION")
        result = {"status": "PASS", "mode": "verify", "verified": len(verified),
                  "changed": 0, "created": 0, "writes": 0, "authenticated_reads": 0,
                  "source_verified_before": len(sources), "source_verified_after": len(SOURCE_IDS),
                  "temporary_created": 0, "cleanup_remaining": 0,
                  "copy_sha256": copy_digest, "guards_sha256": guards_digest,
                  "products": verified, "vi_unchanged": True,
                  "public_commerce_and_images_preserved": True}
        sync.write_json(args.out_dir / "public-source.json", {
            "provenance": "Unauthenticated WordPress context=view product projections",
            "products": [product_projection(sources[x]) for x in SOURCE_IDS]}, [])
        sync.write_json(args.out_dir / "public-products.json", {
            "provenance": "Unauthenticated WordPress context=view product projections",
            "products": outputs}, [])
        sync.write_json(args.out_dir / "result.json", result, [])
        print("PRODUCT_TRANSLATIONS_PASS: verified=4 writes=0 authentication=none; VI unchanged; public media and commerce preserved")
        return 0

    wp = ProductWordPress()
    wp.login()
    if args.mode == "inspect":
        require(INSPECT_PAIRS.get(args.inspect_source_id) == args.inspect_target_id
                and args.inspect_source_id in INSPECT_PAIRS,
                "INSPECT_PAIR_NOT_IN_LOGGED_NATIVE_PROVENANCE")
        wp.inspect_only = True
        wp.target_ids.add(args.inspect_target_id)
        report = inspect_projection(wp.private_product(args.inspect_source_id),
                                    wp.private_product(args.inspect_target_id),
                                    wp.commerce(args.inspect_source_id),
                                    wp.commerce(args.inspect_target_id))
        sync.write_json(args.out_dir / "inspect-status.json", report, wp.private_values)
        print("PRODUCT_INSPECT_RESULT: " + json.dumps(report, ensure_ascii=False, sort_keys=True), flush=True)
        return 0
    private_dir = args.private_dir or Path(os.environ.get("RUNNER_TEMP", tempfile.gettempdir())) / "esc-m365-en/products"
    private_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
    os.chmod(private_dir, 0o700)
    require(args.out_dir.resolve() not in private_dir.resolve().parents
            and args.out_dir.resolve() != private_dir.resolve(), "PRIVATE_BACKUP_MUST_NOT_BE_PUBLIC_ARTIFACT")
    private = {source_id: wp.private_product(source_id) for source_id in SOURCE_IDS}
    commerce = {source_id: wp.commerce(source_id) for source_id in SOURCE_IDS}
    records = wp.matching_records()
    native = {source_id: wp.native_translation(source_id, records=records) for source_id in SOURCE_IDS}
    before = {"sources": private, "commerce": commerce, "targets": {}}
    duplicate_links = {}
    plan = []
    for entry in entries:
        source_id = entry["source_id"]
        target_id = native[source_id]
        linked = [r for r in records if origin_id(r) == source_id and sync.language(r) == "en"]
        require(len(linked) <= 1 and (not linked and target_id is None or len(linked) == 1 and linked[0]["id"] == target_id),
                "PRODUCT_TRANSLATION_METADATA_IDENTITY_DISAGREES")
        collisions = [r for r in records if r.get("slug") == entry["slug"] and r.get("id") != target_id]
        require(not collisions, "EN_SLUG_ALREADY_USED_BY_DIFFERENT_RECORD")
        orphans = [r for r in records if r.get("id") not in SOURCE_IDS and not origin_id(r)
                   and sync.language(r) == "vi" and r.get("price") == sources[source_id].get("price")
                   and r.get("featured_media") == sources[source_id].get("featured_media")
                   and text_html(r.get("excerpt", {}).get("rendered")) == text_html(sources[source_id].get("excerpt", {}).get("rendered"))]
        require(not orphans, "UNLINKED_MATCHING_COPY_EXISTS_STOP_NO_DUPLICATE")
        if target_id:
            target = wp.private_product(target_id)
            before["targets"][target_id] = {"product": target, "commerce": wp.commerce(target_id)}
            assert_commerce_preserved(commerce[source_id], before["targets"][target_id]["commerce"])
            require(sync.language(target) == "en" and origin_id(target) == source_id,
                    "EXISTING_TARGET_IDENTITY_MISMATCH")
            desired_ready = target.get("status") == "publish" and target.get("slug") == entry["slug"] and acf_value(target, "unit") == "en_nam" and text_html(target.get("excerpt", {}).get("rendered")) == text_html(entry["excerpt"]) and html.unescape(target.get("title", {}).get("rendered", "")) == entry["title"]
            action = "unchanged" if desired_ready else "update_translation"
        else:
            duplicate_links[source_id] = wp.prepare_duplicate(source_id)
            action = "create_translation"
        plan.append({"source_id": source_id, "target_id": target_id, "action": action, "slug": entry["slug"]})
    sync.write_json(private_dir / "before.json", before, wp.private_values)
    sync.write_json(args.out_dir / "plan.json", {"mode": args.mode, "copy_sha256": copy_digest,
                    "guards_sha256": guards_digest, "products": plan}, wp.private_values)
    sync.write_json(args.out_dir / "public-source.json", {
        "provenance": "Unauthenticated WordPress context=view product projections",
        "products": [product_projection(sources[x]) for x in SOURCE_IDS]}, wp.private_values)
    print("PRODUCT_PLAN_READY: 4 sources; complete REST locale identity and commerce backups verified")
    if args.mode == "plan":
        return 0

    changed = 0
    created = []
    outputs = []
    state = {"copy_sha256": copy_digest, "guards_sha256": guards_digest, "completed": [], "created": []}
    operation = {"phase": "apply_started", "products": [], "created_count": 0,
                 "changed_count": 0, "verified_count": 0, "failed_count": 0}

    def operation_checkpoint():
        sync.write_json(args.out_dir / "operation-status.json", operation, wp.private_values)

    operation_checkpoint()
    try:
        for entry, item in zip(entries, plan):
            source_id = entry["source_id"]
            current = {"source_id": source_id, "target_id": item["target_id"], "phase": "preflight"}
            operation["products"].append(current)
            operation_checkpoint()
            require(product_hash(public.product(source_id)) == hashes[source_id], "SOURCE_CHANGED_BEFORE_WRITE")
            require(wp.native_translation(source_id) == item["target_id"], "TRANSLATION_CHANGED_BEFORE_WRITE")
            target_id = item["target_id"]
            if item["action"] == "create_translation":
                state["pending_native_duplicate"] = source_id
                sync.write_json(private_dir / "state.json", state, wp.private_values)
                current["phase"] = "native_duplicate_pending"
                operation_checkpoint()
                target_id = wp.duplicate(source_id, duplicate_links[source_id])
                print(f"PRODUCT_NATIVE_DRAFT_CREATED: source={source_id} target={target_id}", flush=True)
                current.update(target_id=target_id, phase="native_draft_created")
                operation["created_count"] += 1
                operation_checkpoint()
                created.append(target_id)
                state["created"].append({"source_id": source_id, "target_id": target_id})
                state.pop("pending_native_duplicate", None)
                sync.write_json(private_dir / "state.json", state, wp.private_values)
                target = wp.private_product(target_id)
                target_status = target.get("status", "")
                target_lang = sync.language(target)
                target_origin = origin_id(target)
                safe_status = target_status if target_status in {"draft", "publish", "private", "pending", "future", "trash", "auto-draft"} else "unrecognized"
                safe_lang = target_lang if target_lang in {"vi", "en", ""} else "unrecognized"
                print(f"PRODUCT_NATIVE_COPY_IDENTITY: source={source_id} target={target_id} status={safe_status} lang={safe_lang} origin={target_origin}", flush=True)
                # The deployed theme's woocommerce_product_duplicate hook creates
                # the real EN relation before redirecting to the native draft.
                require(target_status == "draft" and target_lang == "en" and target_origin == source_id,
                        "NEW_NATIVE_COPY_TRANSLATION_IDENTITY_MISMATCH")
                assert_commerce_preserved(commerce[source_id], wp.commerce(target_id))
            if item["action"] != "unchanged":
                # Native duplication already established the verified EN identity.
                # Translate content and unit only; preserve the stored relation.
                current["phase"] = "translation_draft_save_pending"
                operation_checkpoint()
                wp.update_translation(target_id, {"title": entry["title"], "slug": entry["slug"],
                    "excerpt": entry["excerpt"], "status": "draft",
                    "acf": {"unit": "en_nam"}})
                current["phase"] = "translation_draft_saved"
                operation_checkpoint()
                assert_translation(sources[source_id], wp.private_product(target_id), entry, "draft")
                assert_commerce_preserved(commerce[source_id], wp.commerce(target_id))
                current["phase"] = "publish_pending"
                operation_checkpoint()
                wp.update_translation(target_id, {"status": "publish"})
                changed += 1
                operation["changed_count"] = changed
                current["phase"] = "published_pending_readback"
                operation_checkpoint()
            public.allowed_ids.add(target_id)
            target_public = public.product(target_id)
            assert_translation(sources[source_id], target_public, entry, "publish")
            assert_commerce_preserved(commerce[source_id], wp.commerce(target_id))
            require(wp.native_translation(source_id) == target_id, "SAVED_TRANSLATION_METADATA_MISMATCH")
            require(product_hash(public.product(source_id)) == hashes[source_id], "VI_SOURCE_CHANGED_AFTER_WRITE")
            outputs.append(product_projection(target_public))
            state["completed"].append({"source_id": source_id, "target_id": target_id})
            sync.write_json(private_dir / "state.json", state, wp.private_values)
            current["phase"] = "verified"
            operation["verified_count"] += 1
            operation_checkpoint()
            print(f"PRODUCT_TRANSLATION_VERIFIED: source={source_id} target={target_id} action={item['action']}")
        for source_id in SOURCE_IDS:
            require(product_hash(public.product(source_id)) == hashes[source_id], "VI_SOURCE_CHANGED_AT_FINAL_READBACK")
            stable_keys = COMMERCE_KEYS + ("name", "slug", "sku", "status")
            require(sync.project(wp.commerce(source_id), stable_keys) == sync.project(commerce[source_id], stable_keys),
                    "VI_COMMERCE_CHANGED_AT_FINAL_READBACK")
        operation["phase"] = "verified"
        operation_checkpoint()
    except Exception:
        operation["phase"] = "failed"
        operation["failed_count"] = 1
        operation_checkpoint()
        if wp.last_rest_error is not None:
            sync.write_json(args.out_dir / "rest-error.json", wp.last_rest_error, wp.private_values)
        raise
    result = {"status": "PASS", "changed": changed, "created": len(created),
              "skipped_unchanged": 4 - changed, "temporary_created": 0, "cleanup_remaining": 0,
              "copy_sha256": copy_digest, "guards_sha256": guards_digest,
              "products": state["completed"], "vi_unchanged": True, "commerce_and_images_preserved": True}
    sync.write_json(args.out_dir / "public-products.json", {"provenance": "Unauthenticated WordPress context=view product projections", "products": outputs}, wp.private_values)
    sync.write_json(args.out_dir / "result.json", result, wp.private_values)
    print("PRODUCT_TRANSLATIONS_PASS: changed=" + str(changed) + " created=" + str(len(created)) + " VI unchanged; original media and commerce preserved")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except sync.SyncError as error:
        # SyncError carries controlled codes only. Never print response bodies,
        # tracebacks, authentication values, native nonce URLs, or private paths.
        print("PRODUCT_TRANSLATIONS_STOP: " + str(error), file=sys.stderr)
        raise SystemExit(1)
    except Exception:
        print("PRODUCT_TRANSLATIONS_STOP: UNEXPECTED_FAILURE_PRIVATE_STATE_REVIEW_REQUIRED", file=sys.stderr)
        raise SystemExit(1)
