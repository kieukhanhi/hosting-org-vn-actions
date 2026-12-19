#!/usr/bin/env python3
"""Synchronize the approved ESC English homepage through WordPress HTTP APIs.

No browser, shell on the server, database access, credential export, or CAPTCHA
solver is used. The default mode only reads CMS content and prepares a plan.
Full authenticated snapshots stay on ephemeral runner disk and are never
uploaded. Only explicit projections from a separate unauthenticated REST client
may enter public-backup.json. Apply requires a matching private snapshot and an
explicit manifest checksum.

Hash contract used by the translation manifest:
  sha256(json.dumps(projection, ensure_ascii=False, sort_keys=True,
                    separators=(',', ':')).encode('utf-8'))
Tables project id/component/title/description/fields/items/settings/meta.
Pages project id/slug/status/modified_gmt/content/acf from context=view.
"""

from __future__ import annotations

import argparse
import copy
import hashlib
import html
from html.parser import HTMLParser
import http.cookiejar
import json
import os
from pathlib import Path
import re
import sys
import tempfile
from typing import Any
import urllib.error
import urllib.parse
import urllib.request


ORIGIN = "https://admin.esc.vn"
SOURCE_PAGE = 248
TARGET_PAGE = 257
TABLE_PAIRS = {**{f"home_{n:02d}_en": f"home_{n:02d}" for n in range(7)},
               "tool_listdomain_00_en": "tool_listdomain_00"}
TABLE_KEYS = ("id", "component", "title", "description", "fields", "items", "settings", "meta")
PAGE_KEYS = ("id", "slug", "status", "modified_gmt", "content", "acf")
MAX_RESPONSE_BYTES = 8_000_000
HASH_RE = re.compile(r"^[a-f0-9]{64}$")


class SyncError(RuntimeError):
    """A deliberately non-secret operational error."""


def require(condition: bool, message: str) -> None:
    if not condition:
        raise SyncError(message)


def canonical(value: Any) -> bytes:
    return json.dumps(value, ensure_ascii=False, sort_keys=True,
                      separators=(",", ":")).encode("utf-8")


def digest(value: Any) -> str:
    return hashlib.sha256(canonical(value)).hexdigest()


def project(value: dict, keys: tuple[str, ...]) -> dict:
    return {key: value.get(key) for key in keys}


def table_hash(value: dict | None) -> str | None:
    return None if value is None else digest(project(value, TABLE_KEYS))


def page_hash(value: dict) -> str:
    return digest(project(value, PAGE_KEYS))


def language(page: dict) -> str:
    value = page.get("acf", {}).get("product_lang")
    return value.get("value", "") if isinstance(value, dict) else str(value or "")


def safe_url(url: str) -> str:
    url = urllib.parse.urljoin(ORIGIN + "/", url)
    parsed = urllib.parse.urlsplit(url)
    require(parsed.scheme == "https" and parsed.netloc == "admin.esc.vn"
            and parsed.username is None and parsed.password is None,
            "REFUSED_CROSS_ORIGIN_OR_INSECURE_REQUEST")
    return url


class SameOriginRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return super().redirect_request(req, fp, code, msg, headers, safe_url(newurl))


class FormParser(HTMLParser):
    def __init__(self, document: str):
        super().__init__(convert_charrefs=True)
        self.forms: list[dict] = []
        self.current = None
        self.feed(document)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "form":
            self.current = {"attrs": attrs, "controls": []}
            self.forms.append(self.current)
        elif tag == "input" and self.current is not None:
            self.current["controls"].append(attrs)

    def handle_endtag(self, tag):
        if tag == "form":
            self.current = None

    def one(self, form_id: str) -> dict:
        matches = [f for f in self.forms if f["attrs"].get("id") == form_id]
        require(len(matches) == 1, "EXPECTED_FORM_UNAVAILABLE")
        return matches[0]


def challenge_present(document: str) -> bool:
    # Detect challenge controls/providers, rather than ordinary admin menu text.
    patterns = (
        r'(?:name|id|class)\s*=\s*["\'][^"\']*(?:captcha|turnstile|cf-chl)',
        r'<(?:iframe|script)[^>]+(?:recaptcha|hcaptcha|challenges\.cloudflare)',
        r'verify (?:that )?you are human|checking your browser|challenge-platform',
        r'<input[^>]+(?:name|id)=["\'][^"\']*(?:otp|two.factor|authcode)',
    )
    if any(re.search(pattern, document, re.I) for pattern in patterns):
        return True
    if 'id="loginform"' in document or "id='loginform'" in document:
        visible = html.unescape(re.sub(r"<[^>]+>", " ", document))
        return bool(re.search(r"\b\d+\s*[+×*]\s*\d+\s*(?:=|\?)", visible))
    return False


def custom_meta_fields(document: str) -> dict[str, str]:
    """Read the four official ESC editor inputs without executing its JavaScript.

    The theme emits these input tags in a JS template literal. Decode the simple
    backslash escapes before HTML entities, exactly as that literal does. Reject
    interpolation/complex escapes instead of executing or guessing them.
    """
    result = {}
    tags = re.findall(r'<input\b[^>]*\bid=["\']js_custom_(?:api|image|cols|rows)["\'][^>]*>',
                      document, re.I)
    for tag in tags:
        require("${" not in tag and "`" not in tag, "UNSUPPORTED_META_TEMPLATE")
        require(not re.search(r"\\(?:[0-9xu]|\r|\n)", tag), "UNSUPPORTED_META_ESCAPE")
        escapes = {"n": "\n", "r": "\r", "t": "\t", "b": "\b", "f": "\f", "v": "\v"}
        tag = re.sub(r"\\(.)", lambda m: escapes.get(m[1], m[1]), tag)
        form = FormParser('<form id="meta">' + tag + '</form>').one("meta")
        require(len(form["controls"]) == 1, "UNEXPECTED_META_INPUT")
        control = form["controls"][0]
        key = control.get("id", "").removeprefix("js_")
        require(key not in result, "DUPLICATE_META_INPUT")
        result[key] = control.get("value", "")
    require(set(result) == {"custom_api", "custom_image", "custom_cols", "custom_rows"},
            "COMPLETE_ESC_META_BACKUP_UNAVAILABLE")
    return result


class WordPress:
    def __init__(self):
        self.cookies = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(
            SameOriginRedirect(), urllib.request.HTTPCookieProcessor(self.cookies))
        self.rest_nonce = ""
        self.private_values = [os.environ.get("WP_ADMIN_PASSWORD", ""),
                               os.environ.get("WP_ADMIN_USERNAME", "")]
        self.can_edit_table_ids = False

    def request(self, path: str, *, form: dict | None = None,
                body: dict | None = None, authenticated: bool = False,
                allow_missing: bool = False) -> tuple[bytes, str, str]:
        require(not (form is not None and body is not None), "INVALID_HTTP_REQUEST")
        url = safe_url(path)
        headers = {"User-Agent": "ESC-Homepage-Content-Sync/1.0",
                   "Accept": "application/json, text/html;q=0.9"}
        data = None
        if form is not None:
            data = urllib.parse.urlencode(form).encode("utf-8")
            headers["Content-Type"] = "application/x-www-form-urlencoded; charset=UTF-8"
        elif body is not None:
            data = canonical(body)
            headers["Content-Type"] = "application/json; charset=UTF-8"
        if authenticated:
            require(bool(self.rest_nonce), "REST_AUTH_NOT_READY")
            headers["X-WP-Nonce"] = self.rest_nonce
        try:
            with self.opener.open(urllib.request.Request(url, data=data, headers=headers), timeout=45) as response:
                payload = response.read(MAX_RESPONSE_BYTES + 1)
                require(len(payload) <= MAX_RESPONSE_BYTES, "RESPONSE_TOO_LARGE")
                final_url = safe_url(response.url)
                content_type = response.headers.get("Content-Type", "")
        except urllib.error.HTTPError as error:
            error_body = error.read(MAX_RESPONSE_BYTES).decode("utf-8", errors="replace")
            require(not challenge_present(error_body),
                    "NEEDS_MANUAL_AUTH: CAPTCHA/challenge/second factor detected; no attempt made")
            if error.code == 404 and allow_missing:
                try:
                    error_json = json.loads(error_body)
                except ValueError:
                    error_json = {}
                # An HTML 404 from a proxy must never authorize creating a table.
                require(error_json.get("code") == "table_not_found", "MISSING_TABLE_NOT_CONFIRMED")
                return b"", url, "missing"
            raise SyncError(f"HTTP_{error.code}_STOP_NO_RETRY") from None
        except (urllib.error.URLError, TimeoutError, OSError):
            # A write may have reached the server. Never retry an ambiguous POST.
            raise SyncError("HTTP_TRANSPORT_FAILURE_STOP_NO_RETRY") from None
        if "text/html" in content_type or payload.lstrip().startswith((b"<!DOCTYPE", b"<html")):
            require(not challenge_present(payload.decode("utf-8", errors="replace")),
                    "NEEDS_MANUAL_AUTH: CAPTCHA/challenge/second factor detected; no attempt made")
        return payload, final_url, content_type

    def get_json(self, path: str, *, authenticated=False, allow_missing=False):
        raw, _, content_type = self.request(path, authenticated=authenticated,
                                             allow_missing=allow_missing)
        if content_type == "missing":
            return None
        try:
            return json.loads(raw)
        except (ValueError, UnicodeDecodeError):
            raise SyncError("EXPECTED_JSON_UNAVAILABLE") from None

    def get_html(self, path: str) -> str:
        raw, _, _ = self.request(path)
        document = raw.decode("utf-8", errors="strict")
        require(not challenge_present(document), "NEEDS_MANUAL_AUTH: challenge detected")
        return document

    def login(self):
        login_url = os.environ.get("WP_ADMIN_URL", "")
        username = os.environ.get("WP_ADMIN_USERNAME", "")
        password = os.environ.get("WP_ADMIN_PASSWORD", "")
        require(bool(login_url and username and password), "WP_ADMIN_CREDENTIALS_MISSING")
        safe_url(login_url if "://" in login_url else "https://" + login_url)
        # Existing automation treats WP_ADMIN_URL as the origin, not a fixed
        # wp-login.php URL. Let WordPress redirect the ordinary admin entry page.
        raw, current_url, _ = self.request("/wp-admin/")
        document = raw.decode("utf-8", errors="strict")
        require(not challenge_present(document), "NEEDS_MANUAL_AUTH: challenge detected before login")
        parser = FormParser(document)
        login_forms = [f for f in parser.forms if f["attrs"].get("id") == "loginform"]
        require(len(login_forms) == 1, "NEEDS_MANUAL_AUTH: standard WordPress login form unavailable")
        form = login_forms[0]
        require(form["attrs"].get("method", "post").lower() == "post", "UNEXPECTED_LOGIN_METHOD")
        allowed_visible = {"log", "pwd", "rememberme", "wp-submit", "redirect_to", "testcookie"}
        values = {}
        for control in form["controls"]:
            name = control.get("name")
            if not name or "disabled" in control:
                continue
            kind = control.get("type", "text").lower()
            require(kind == "hidden" or name in allowed_visible,
                    "NEEDS_MANUAL_AUTH: additional login verification field detected")
            if kind not in ("checkbox", "radio") or "checked" in control:
                values[name] = control.get("value", "")
        require(any(c.get("name") == "log" for c in form["controls"])
                and any(c.get("name") == "pwd" for c in form["controls"]), "UNEXPECTED_LOGIN_FIELDS")
        values.update({"log": username, "pwd": password, "testcookie": "1",
                       "redirect_to": ORIGIN + "/wp-admin/"})
        values.pop("rememberme", None)
        action = safe_url(urllib.parse.urljoin(current_url, form["attrs"].get("action") or current_url))
        require(urllib.parse.urlsplit(action).path == "/wp-login.php", "UNEXPECTED_LOGIN_ACTION")
        result, _, _ = self.request(action, form=values)
        response = result.decode("utf-8", errors="replace")
        require(not challenge_present(response), "NEEDS_MANUAL_AUTH: challenge detected after login")
        require(not re.search(r'<form[^>]+id=["\']loginform["\']', response, re.I),
                "AUTHENTICATION_FAILED_STOP_NO_RETRY")
        require(any(c.name.startswith("wordpress_logged_in_") for c in self.cookies),
                "AUTHENTICATED_COOKIE_UNAVAILABLE")
        self.private_values.extend(cookie.value for cookie in self.cookies)
        nonce, _, _ = self.request("/wp-admin/admin-ajax.php?action=rest-nonce")
        nonce = nonce.decode("ascii", errors="strict").strip()
        require(bool(re.fullmatch(r"[A-Za-z0-9]{8,20}", nonce)), "REST_NONCE_UNAVAILABLE")
        self.rest_nonce = nonce
        self.private_values.append(nonce)
        print("AUTHENTICATION_READY: standard WordPress session and REST nonce acquired")

    def public_page(self, page_id: int) -> dict:
        value = self.get_json(f"/wp-json/wp/v2/pages/{page_id}?context=view")
        require(isinstance(value, dict) and value.get("id") == page_id, "PAGE_READ_MISMATCH")
        return value

    def private_page(self, page_id: int) -> dict:
        value = self.get_json(f"/wp-json/wp/v2/pages/{page_id}?context=edit", authenticated=True)
        require(isinstance(value, dict) and value.get("id") == page_id
                and isinstance(value.get("content", {}).get("raw"), str), "PAGE_EDIT_READ_UNAVAILABLE")
        return value

    def table(self, table_id: str, *, allow_missing=False) -> dict | None:
        value = self.get_json("/wp-json/tablepress/v1/table/" + table_id,
                              allow_missing=allow_missing)
        if value is None:
            return None
        require(isinstance(value, dict) and value.get("success") is True
                and str(value.get("id")) == table_id, "TABLE_READ_MISMATCH: " + table_id)
        return value

    def form_nonce(self, action: str) -> str:
        require(action in {"export", "import"}, "FORM_ACTION_OUTSIDE_SCOPE")
        document = self.get_html("/wp-admin/admin.php?page=tablepress&action=" + action)
        form = FormParser(document).one("tablepress-page-form")
        require(safe_url(form["attrs"].get("action", "")) == ORIGIN + "/wp-admin/admin-post.php",
                "UNEXPECTED_TABLE_FORM_ACTION")
        controls = {c.get("name"): c.get("value", "") for c in form["controls"]}
        require(controls.get("action") == "tablepress_" + action, "TABLE_FORM_ACTION_MISMATCH")
        nonce = controls.get("_wpnonce", "")
        require(bool(re.fullmatch(r"[A-Za-z0-9]{8,20}", nonce)), "TABLE_FORM_NONCE_UNAVAILABLE")
        self.private_values.append(nonce)
        return nonce

    def export_table(self, table_id: str, nonce: str) -> dict:
        raw, _, _ = self.request("/wp-admin/admin-post.php", form={
            "action": "tablepress_export", "_wpnonce": nonce,
            "export[tables_list]": table_id, "export[format]": "json",
            "export[csv_delimiter]": ",", "export[zip_file]": "false"})
        try:
            value = json.loads(raw)
        except (ValueError, UnicodeDecodeError):
            raise SyncError("TABLE_EXPORT_UNAVAILABLE: " + table_id) from None
        require(isinstance(value, dict) and str(value.get("id")) == table_id
                and all(k in value for k in ("data", "options", "visibility", "name", "description")),
                "INCOMPLETE_TABLE_BACKUP: " + table_id)
        return value

    def edit_context(self, table_id: str) -> tuple[str, dict]:
        document = self.get_html("/wp-admin/admin.php?page=tablepress&action=edit&table_id=" + table_id)
        identity = re.search(r"tp\.table\s*=\s*\{\s*id:\s*'([^']+)'", document)
        nonce = re.search(r"tp\.nonces\s*=\s*\{\s*edit_table:\s*'([A-Za-z0-9]+)'", document)
        require(identity is not None and identity.group(1) == table_id
                and nonce is not None, "TABLE_EDIT_PERMISSION_UNAVAILABLE: " + table_id)
        if re.search(r"currentUserCanEditTableId:\s*true\b", document):
            self.can_edit_table_ids = True
        self.private_values.append(nonce.group(1))
        return nonce.group(1), custom_meta_fields(document)

    def save_table(self, table_id: str, desired: dict, nonce: str, custom_fields: dict):
        require(table_id in TABLE_PAIRS and desired["id"] == table_id, "WRITE_OUTSIDE_EN_ALLOWLIST")
        data = desired["data"]
        raw, _, _ = self.request("/wp-admin/admin-ajax.php", form={
            "action": "tablepress_save_table", "_ajax_nonce": nonce,
            "tablepress[id]": table_id, "tablepress[new_id]": table_id,
            "tablepress[name]": desired["name"], "tablepress[description]": desired["description"],
            "tablepress[data]": canonical(data).decode(),
            "tablepress[options]": canonical(desired["options"]).decode(),
            "tablepress[visibility]": canonical(desired["visibility"]).decode(),
            "tablepress[number][rows]": str(len(data)),
            "tablepress[number][columns]": str(len(data[0])),
            **custom_fields,
        })
        try:
            response = json.loads(raw)
        except (ValueError, UnicodeDecodeError):
            raise SyncError("TABLE_SAVE_RESPONSE_UNCERTAIN_STOP: " + table_id) from None
        require(response.get("success") is True and response.get("table_id") == table_id,
                "TABLE_SAVE_REJECTED_STOP: " + table_id)

    def add_table(self, table_id: str, desired: dict, nonce: str):
        require(table_id in TABLE_PAIRS and desired["id"] == table_id, "WRITE_OUTSIDE_EN_ALLOWLIST")
        _, final_url, _ = self.request("/wp-admin/admin-post.php", form={
            "action": "tablepress_import", "_wpnonce": nonce,
            "import[source]": "form-field", "import[form-field]": canonical(desired).decode(),
            "import[type]": "add", "import[existing_table]": "",
        })
        query = urllib.parse.parse_qs(urllib.parse.urlsplit(final_url).query)
        require(query.get("message") == ["success_import"] and query.get("table_id") == [table_id],
                "TABLE_IMPORT_RESULT_UNCERTAIN_STOP: " + table_id)

    def write_page_content(self, content: str):
        raw, _, _ = self.request(f"/wp-json/wp/v2/pages/{TARGET_PAGE}",
                                 body={"content": content}, authenticated=True)
        try:
            page = json.loads(raw)
        except (ValueError, UnicodeDecodeError):
            raise SyncError("PAGE_SAVE_RESPONSE_UNCERTAIN_STOP") from None
        require(page.get("id") == TARGET_PAGE, "PAGE_SAVE_REJECTED_STOP")


class PublicWordPress(WordPress):
    """Read public REST endpoints without reading credentials or storing cookies."""

    def __init__(self):
        self.opener = urllib.request.build_opener(SameOriginRedirect())
        self.rest_nonce = ""
        self.private_values = []

    def request(self, path: str, *, form=None, body=None, authenticated=False,
                allow_missing=False):
        require(form is None and body is None and authenticated is False,
                "PUBLIC_CLIENT_READ_ONLY")
        parsed = urllib.parse.urlsplit(safe_url(path))
        page_paths = {f"/wp-json/wp/v2/pages/{page_id}" for page_id in (SOURCE_PAGE, TARGET_PAGE)}
        table_paths = {"/wp-json/tablepress/v1/table/" + table_id
                       for table_id in set(TABLE_PAIRS) | set(TABLE_PAIRS.values())}
        require((parsed.path in page_paths and parsed.query == "context=view")
                or (parsed.path in table_paths and not parsed.query), "PUBLIC_ENDPOINT_OUTSIDE_SCOPE")
        return super().request(path, allow_missing=allow_missing)

    def login(self):
        raise SyncError("PUBLIC_CLIENT_CANNOT_AUTHENTICATE")


def validate_manifest(manifest: dict):
    require(manifest.get("schema_version") == 1, "UNSUPPORTED_MANIFEST_VERSION")
    for key, page_id in (("source_page", SOURCE_PAGE), ("target_page", TARGET_PAGE)):
        page = manifest.get(key, {})
        require(page.get("id") == page_id and bool(HASH_RE.fullmatch(str(page.get("expected_sha256", "")))),
                "INVALID_MANIFEST_PAGE_SCOPE")
    content = manifest["target_page"].get("content")
    require(isinstance(content, str) and bool(content.strip()), "TARGET_PAGE_CONTENT_NOT_PREPARED")
    require(not re.search(r"<\s*(?:script|iframe)\b|\bon\w+\s*=|javascript\s*:", content, re.I),
            "ACTIVE_CONTENT_OUTSIDE_SYNC_SCOPE")
    shortcodes = re.findall(r"\[table\s+id=([^\s\]]+)\s*/\]", content)
    expected = ["home_00_en", "home_01_en", "home_06_en", "home_02_en",
                "home_03_en", "home_04_en", "home_05_en"]
    require(shortcodes == expected, "UNEXPECTED_EN_HOMEPAGE_SECTION_ORDER")
    entries = manifest.get("tables")
    require(isinstance(entries, list) and len(entries) == len(TABLE_PAIRS), "INCOMPLETE_TABLE_MANIFEST")
    require({e.get("target_id") for e in entries} == set(TABLE_PAIRS), "TABLE_ALLOWLIST_MISMATCH")
    for entry in entries:
        target = entry["target_id"]
        require(entry.get("source_id") == TABLE_PAIRS[target], "SOURCE_TABLE_MISMATCH")
        require(bool(HASH_RE.fullmatch(str(entry.get("expected_source_sha256", "")))), "SOURCE_HASH_MISSING")
        target_hash = entry.get("expected_target_sha256")
        require(target_hash is None or bool(HASH_RE.fullmatch(str(target_hash))), "TARGET_HASH_INVALID")
        require(isinstance(entry.get("name"), str) and isinstance(entry.get("description"), str),
                "TABLE_METADATA_NOT_PREPARED")
        data = entry.get("data")
        require(isinstance(data, list) and len(data) >= 3 and isinstance(data[0], list)
                and len(data[0]) > 0, "TABLE_DATA_NOT_PREPARED")
        width = len(data[0])
        require(all(isinstance(row, list) and len(row) == width
                    and all(isinstance(cell, str) for cell in row) for row in data), "INVALID_TABLE_CELLS")
        require(len(set(data[0])) == width and all(data[0]), "INVALID_TABLE_FIELD_KEYS")


def assert_backup_safe(value: Any, private_values: list[str]):
    serialized = canonical(value).decode("utf-8")
    require(not any(secret and len(secret) >= 8 and secret in serialized for secret in private_values),
            "BACKUP_CONTAINS_AUTH_VALUE_REFUSED")
    def inspect(obj):
        if isinstance(obj, dict):
            for key, child in obj.items():
                if re.search(r"^(?:password|passwd|pwd|nonce|_wpnonce|token|secret|cookie|authorization|credentials)$", str(key), re.I):
                    require(child in (None, "", [], {}), "BACKUP_HAS_SECRET_FIELD_REFUSED")
                inspect(child)
        elif isinstance(obj, list):
            for child in obj:
                inspect(child)
    inspect(value)


def write_json(path: Path, value: Any, private_values=()):
    assert_backup_safe(value, list(private_values))
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    with open(temporary, "w", encoding="utf-8") as stream:
        os.chmod(temporary, 0o600)
        json.dump(value, stream, ensure_ascii=False, indent=2, sort_keys=True)
        stream.write("\n")
    temporary.replace(path)


def public_provenance() -> dict:
    return {
        "source_page": f"{ORIGIN}/wp-json/wp/v2/pages/{SOURCE_PAGE}?context=view",
        "target_page": f"{ORIGIN}/wp-json/wp/v2/pages/{TARGET_PAGE}?context=view",
        "source_tables": {table_id: f"{ORIGIN}/wp-json/tablepress/v1/table/{table_id}"
                          for table_id in TABLE_PAIRS.values()},
        "target_tables": {table_id: f"{ORIGIN}/wp-json/tablepress/v1/table/{table_id}"
                          for table_id in TABLE_PAIRS},
    }


def validate_public_backup(backup: dict, manifest: dict):
    """Reject any extra field, including raw REST content and editor metadata."""
    require(isinstance(backup, dict) and set(backup) == {
        "schema_version", "provenance", "source_page", "target_page", "source_tables", "target_tables"
    }, "PUBLIC_BACKUP_TOP_LEVEL_WHITELIST_FAILED")
    require(backup["schema_version"] == 1 and backup["provenance"] == public_provenance(),
            "PUBLIC_BACKUP_PROVENANCE_MISMATCH")
    for key, page_id in (("source_page", SOURCE_PAGE), ("target_page", TARGET_PAGE)):
        page = backup[key]
        require(isinstance(page, dict) and set(page) == set(PAGE_KEYS)
                and page["id"] == page_id, "PUBLIC_BACKUP_PAGE_WHITELIST_FAILED")
        require(all(isinstance(page[name], str) for name in ("slug", "status", "modified_gmt")),
                "PUBLIC_BACKUP_PAGE_TYPES_INVALID")
        require(isinstance(page["content"], dict) and set(page["content"]) == {"rendered", "protected"}
                and isinstance(page["content"]["rendered"], str) and page["content"]["protected"] is False,
                "PUBLIC_BACKUP_CONTENT_NOT_PUBLIC_VIEW")
        acf = page["acf"]
        require(isinstance(acf, dict) and set(acf) == {
            "action", "key", "product_lang", "origin_page_id", "cssmore"
        }, "PUBLIC_BACKUP_ACF_WHITELIST_FAILED")
        require(all(isinstance(acf[name], str) for name in ("action", "key", "cssmore"))
                and type(acf["origin_page_id"]) in (str, int)
                and isinstance(acf["product_lang"], dict)
                and set(acf["product_lang"]) == {"value", "label"}
                and all(isinstance(value, str) for value in acf["product_lang"].values()),
                "PUBLIC_BACKUP_ACF_TYPES_INVALID")
        require(page_hash(page) == manifest[key]["expected_sha256"], "PUBLIC_BACKUP_PAGE_HASH_MISMATCH")
    manifest_entries = {entry["target_id"]: entry for entry in manifest["tables"]}
    for group, ids in (("source_tables", set(TABLE_PAIRS.values())), ("target_tables", set(TABLE_PAIRS))):
        tables = backup[group]
        require(isinstance(tables, dict) and set(tables) == ids, "PUBLIC_BACKUP_TABLE_SCOPE_MISMATCH")
        for table_id, table in tables.items():
            target_id = table_id if group == "target_tables" else table_id + "_en"
            entry = manifest_entries[target_id]
            expected_hash = entry["expected_target_sha256" if group == "target_tables" else "expected_source_sha256"]
            if table is None:
                require(group == "target_tables" and expected_hash is None, "PUBLIC_BACKUP_UNEXPECTED_MISSING_TABLE")
                continue
            require(isinstance(table, dict) and set(table) == set(TABLE_KEYS)
                    and table["id"] == table_id, "PUBLIC_BACKUP_TABLE_WHITELIST_FAILED")
            require(all(isinstance(table[name], str) for name in ("id", "component", "title", "description")),
                    "PUBLIC_BACKUP_TABLE_TYPES_INVALID")
            fields = table["fields"]
            require(isinstance(fields, list) and bool(fields) and all(
                isinstance(field, dict) and set(field) == {"key", "label"}
                and isinstance(field["key"], str) and isinstance(field["label"], str) for field in fields
            ), "PUBLIC_BACKUP_FIELDS_WHITELIST_FAILED")
            field_keys = {field["key"] for field in fields}
            require(len(field_keys) == len(fields) and isinstance(table["items"], list) and all(
                isinstance(item, dict) and set(item) == field_keys
                and all(isinstance(value, str) for value in item.values()) for item in table["items"]
            ), "PUBLIC_BACKUP_ITEMS_WHITELIST_FAILED")
            require(isinstance(table["settings"], dict) and set(table["settings"]) == {"columns"}
                    and type(table["settings"]["columns"]) is int, "PUBLIC_BACKUP_SETTINGS_WHITELIST_FAILED")
            require(isinstance(table["meta"], dict) and set(table["meta"]) == {"api", "image"}
                    and all(isinstance(value, str) for value in table["meta"].values()),
                    "PUBLIC_BACKUP_META_WHITELIST_FAILED")
            require(table_hash(table) == expected_hash, "PUBLIC_BACKUP_TABLE_HASH_MISMATCH")
    assert_backup_safe(backup, [])


def build_public_backup(public: dict, manifest: dict) -> dict:
    # This function is called before any authenticated client is constructed.
    backup = {
        "schema_version": 1,
        "provenance": public_provenance(),
        "source_page": copy.deepcopy(project(public["source_page"], PAGE_KEYS)),
        "target_page": copy.deepcopy(project(public["target_page"], PAGE_KEYS)),
        "source_tables": {key: copy.deepcopy(project(value, TABLE_KEYS))
                          for key, value in public["source_tables"].items()},
        "target_tables": {key: None if value is None else copy.deepcopy(project(value, TABLE_KEYS))
                          for key, value in public["target_tables"].items()},
    }
    validate_public_backup(backup, manifest)
    return backup


def write_journal(path: Path, journal: dict):
    require(set(journal) == {"manifest_sha256", "status", "completed_tables", "page_updated"}
            and isinstance(journal["manifest_sha256"], str)
            and HASH_RE.fullmatch(journal["manifest_sha256"]) is not None
            and journal["status"] in {"applying", "verified", "stopped_review_public_backup_and_journal_before_retry"}
            and isinstance(journal["completed_tables"], list)
            and all(isinstance(table_id, str) and table_id in TABLE_PAIRS for table_id in journal["completed_tables"])
            and len(set(journal["completed_tables"])) == len(journal["completed_tables"])
            and type(journal["page_updated"]) is bool, "JOURNAL_WHITELIST_FAILED")
    write_json(path, journal)


def public_preflight(wp: WordPress, manifest: dict) -> dict:
    source_page = wp.public_page(SOURCE_PAGE)
    target_page = wp.public_page(TARGET_PAGE)
    require(source_page.get("status") == "publish" and language(source_page) == "vi"
            and source_page.get("acf", {}).get("key") == "home", "SOURCE_PAGE_IDENTITY_MISMATCH")
    require(target_page.get("slug") == "home" and target_page.get("status") == "publish"
            and language(target_page) == "en"
            and int(target_page.get("acf", {}).get("origin_page_id", 0)) == SOURCE_PAGE,
            "TARGET_PAGE_IDENTITY_MISMATCH")
    require(page_hash(source_page) == manifest["source_page"]["expected_sha256"], "SOURCE_PAGE_CHANGED")
    require(page_hash(target_page) == manifest["target_page"]["expected_sha256"], "TARGET_PAGE_CHANGED")
    sources, targets = {}, {}
    for entry in manifest["tables"]:
        source, target = entry["source_id"], entry["target_id"]
        sources[source] = wp.table(source)
        targets[target] = wp.table(target, allow_missing=True)
        require(table_hash(sources[source]) == entry["expected_source_sha256"], "SOURCE_TABLE_CHANGED: " + source)
        require(table_hash(targets[target]) == entry["expected_target_sha256"], "TARGET_TABLE_CHANGED: " + target)
        source_keys = [f["key"] for f in sources[source]["fields"]]
        require(entry["data"][0] == source_keys, "TABLE_FIELDS_DO_NOT_MATCH_VN: " + target)
        require(len(entry["data"]) - 2 == len(sources[source]["items"]), "TABLE_ROW_COUNT_DOES_NOT_MATCH_VN: " + target)
    return {"source_page": source_page, "target_page": target_page,
            "source_tables": sources, "target_tables": targets}


def authenticated_snapshot(wp: WordPress, manifest: dict) -> tuple[dict, dict]:
    wp.login()
    page = wp.private_page(TARGET_PAGE)
    require(page.get("status") == "publish" and page.get("slug") == "home"
            and language(page) == "en", "TARGET_EDIT_CONTEXT_MISMATCH")
    export_nonce = wp.form_nonce("export")
    import_nonce = wp.form_nonce("import")
    raw_sources, raw_targets, nonces, custom_fields = {}, {}, {}, {}
    for entry in manifest["tables"]:
        source, target = entry["source_id"], entry["target_id"]
        raw_sources[source] = wp.export_table(source, export_nonce)
        if entry["expected_target_sha256"] is None:
            raw_targets[target] = None
            custom_fields[target] = None
        else:
            raw_targets[target] = wp.export_table(target, export_nonce)
            nonces[target], custom_fields[target] = wp.edit_context(target)
    if any(value is None for value in raw_targets.values()):
        require(wp.can_edit_table_ids, "NEW_TABLE_ID_PERMISSION_NOT_CONFIRMED")
    return ({"target_page": page, "source_tables": raw_sources, "target_tables": raw_targets,
             "target_custom_fields": custom_fields},
            {"export": export_nonce, "import": import_nonce, "edit": nonces})


def prepared_payload(entry: dict, raw: dict) -> dict:
    target, source = entry["target_id"], entry["source_id"]
    current = raw["target_tables"][target]
    base = copy.deepcopy(current if current is not None else raw["source_tables"][source])
    base.update({"id": target, "name": entry["name"], "description": entry["description"],
                 "data": entry["data"]})
    rows, columns = len(entry["data"]), len(entry["data"][0])
    visibility = raw["source_tables"][source]["visibility"]
    base["visibility"] = {"rows": (visibility.get("rows", []) + [1] * rows)[:rows],
                          "columns": (visibility.get("columns", []) + [1] * columns)[:columns]}
    # Runtime/editor bookkeeping is assigned by WordPress, never transplanted.
    for key in ("last_modified", "new_id", "is_corrupted", "meta"):
        base.pop(key, None)
    if current is None:
        base.pop("author", None)
        base.pop("created", None)
    base["options"].pop("last_editor", None)
    return base


def expected_public_table(entry: dict, public: dict, raw: dict) -> dict:
    target = entry["target_id"]
    current = public["target_tables"][target]
    if current is None:
        base = {"id": target, "component": "", "settings": {"columns": 4},
                "meta": {"api": "", "image": ""}}
        source = public["source_tables"][entry["source_id"]]
        require(all(source.get(key) == base[key] for key in ("component", "settings", "meta")),
                "NEW_TABLE_REQUIRES_UNSUPPORTED_META_COPY: " + target)
    else:
        base = project(current, TABLE_KEYS)
        # The existing theme save hook only accepts api/image/cols/rows. It
        # cannot preserve non-default component/columns, so refuse that case.
        require(base.get("component") == "" and base.get("settings") == {"columns": 4},
                "UNSUPPORTED_NONDEFAULT_TABLE_META: " + target)
        custom = raw["target_custom_fields"][target]
        require(base.get("meta") == {"api": custom["custom_api"], "image": custom["custom_image"]},
                "ESC_META_BACKUP_MISMATCH: " + target)
    base.update({"title": entry["name"], "description": entry["description"],
                 "fields": [{"key": key, "label": label} for key, label in zip(entry["data"][0], entry["data"][1])],
                 "items": [dict(zip(entry["data"][0], row)) for row in entry["data"][2:]]})
    return base


def verify_table(wp: WordPress, public_wp: PublicWordPress, entry: dict, desired: dict, expected_public: dict,
                 custom_fields: dict | None, export_nonce: str):
    target = entry["target_id"]
    actual_raw = wp.export_table(target, export_nonce)
    for key in ("id", "name", "description", "data", "visibility"):
        require(actual_raw.get(key) == desired.get(key), "PERSISTED_TABLE_MISMATCH: " + target + ":" + key)
    for key, value in desired["options"].items():
        require(actual_raw["options"].get(key) == value, "PERSISTED_TABLE_OPTION_MISMATCH: " + target)
    for key in ("author", "created"):
        if key in desired:
            require(actual_raw.get(key) == desired[key], "TABLE_OWNERSHIP_CHANGED: " + target)
    actual = public_wp.table(target)
    require(project(actual, TABLE_KEYS) == expected_public, "PUBLIC_TABLE_FIELDS_MISMATCH: " + target)
    if custom_fields is not None:
        _, actual_custom = wp.edit_context(target)
        require(actual_custom == custom_fields, "PERSISTED_ESC_META_MISMATCH: " + target)


def verify_vietnamese_unchanged(wp: WordPress, manifest: dict):
    require(page_hash(wp.public_page(SOURCE_PAGE)) == manifest["source_page"]["expected_sha256"],
            "VIETNAMESE_PAGE_CHANGED")
    for entry in manifest["tables"]:
        require(table_hash(wp.table(entry["source_id"])) == entry["expected_source_sha256"],
                "VIETNAMESE_TABLE_CHANGED: " + entry["source_id"])


def read_request(path: Path) -> dict:
    def strict_object(pairs):
        result = {}
        for key, value in pairs:
            require(key not in result, "DUPLICATE_REQUEST_KEY")
            result[key] = value
        return result
    request = json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=strict_object)
    require(isinstance(request, dict) and set(request) == {"mode", "manifest_sha256"},
            "UNEXPECTED_REQUEST_FIELDS")
    require(request["mode"] in ("plan", "apply")
            and isinstance(request["manifest_sha256"], str)
            and HASH_RE.fullmatch(request["manifest_sha256"]) is not None, "INVALID_SYNC_REQUEST")
    return request


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--mode", choices=("plan", "apply"))
    parser.add_argument("--manifest-sha256", default="")
    parser.add_argument("--request-file", type=Path)
    parser.add_argument("--workflow-config", action="store_true",
                        help="Validate scope/checksum and write non-secret GitHub step outputs; no network")
    parser.add_argument("--prepared", type=Path)
    parser.add_argument("--output-dir", type=Path, default=Path("artifacts/home-en-sync"))
    parser.add_argument("--validate-only", action="store_true")
    parser.add_argument("--validate-public-backup", type=Path,
                        help="Validate the exact public artifact whitelist and hashes without network")
    args = parser.parse_args()
    if args.request_file:
        require(args.mode is None and not args.manifest_sha256, "AMBIGUOUS_SYNC_REQUEST")
        request = read_request(args.request_file)
        args.mode, args.manifest_sha256 = request["mode"], request["manifest_sha256"]
    args.mode = args.mode or "plan"
    file_bytes = args.manifest.read_bytes()
    manifest_sha = hashlib.sha256(file_bytes).hexdigest()
    manifest = json.loads(file_bytes)
    validate_manifest(manifest)
    if args.manifest_sha256:
        require(HASH_RE.fullmatch(args.manifest_sha256) is not None
                and args.manifest_sha256 == manifest_sha, "MANIFEST_CHECKSUM_MISMATCH")
    if args.workflow_config:
        require(bool(args.manifest_sha256), "WORKFLOW_REQUIRES_MANIFEST_CHECKSUM")
        output_path = os.environ.get("GITHUB_OUTPUT", "")
        require(bool(output_path), "GITHUB_OUTPUT_UNAVAILABLE")
        with open(output_path, "a", encoding="utf-8") as stream:
            stream.write(f"mode={args.mode}\nmanifest_sha256={manifest_sha}\n")
        print("CONFIG_VALID: " + args.mode + "; one English homepage and eight English tables")
        return 0
    if args.validate_only:
        print("MANIFEST_VALID: 1 English page, 8 allowlisted English tables")
        return 0
    if args.validate_public_backup:
        validate_public_backup(json.loads(args.validate_public_backup.read_text(encoding="utf-8")), manifest)
        print("PUBLIC_BACKUP_VALID: only approved unauthenticated REST projections and fixed provenance URLs")
        return 0
    if args.mode == "apply":
        require(bool(args.manifest_sha256) and args.prepared is not None, "APPLY_REQUIRES_PREPARED_SNAPSHOT_AND_CHECKSUM")
    private_path = args.prepared or Path(os.environ.get("RUNNER_TEMP", tempfile.gettempdir())) / "esc-home-en-sync" / "prepared.json"
    require(not private_path.resolve().is_relative_to(args.output_dir.resolve()),
            "PRIVATE_SNAPSHOT_MUST_STAY_OUTSIDE_ARTIFACT_DIRECTORY")
    public_wp = PublicWordPress()
    public = public_preflight(public_wp, manifest)
    public_backup = build_public_backup(public, manifest)
    public_backup_path = args.output_dir / "public-backup.json"
    if args.mode == "plan":
        write_json(public_backup_path, public_backup)
    else:
        saved_public_backup = json.loads(public_backup_path.read_text(encoding="utf-8"))
        validate_public_backup(saved_public_backup, manifest)
        require(saved_public_backup == public_backup, "PUBLIC_BACKUP_CHANGED_REPLAN_REQUIRED")
    print("PUBLIC_PREFLIGHT_VERIFIED: all Vietnamese and English page/table hashes match")
    wp = WordPress()
    raw, nonces = authenticated_snapshot(wp, manifest)
    print("PRIVATE_SNAPSHOT_CAPTURED: English page/table details remain only on ephemeral runner disk")
    # Ensure no edit occurred while authenticated backups were being read.
    require(public_preflight(public_wp, manifest) == public, "CMS_CHANGED_DURING_PREFLIGHT")
    payloads = {e["target_id"]: prepared_payload(e, raw) for e in manifest["tables"]}
    expected_public = {e["target_id"]: expected_public_table(e, public, raw) for e in manifest["tables"]}
    snapshot = {"schema_version": 1, "manifest_sha256": manifest_sha,
                "public": public, "raw": raw, "payloads": payloads, "expected_public": expected_public}
    assert_backup_safe(snapshot, wp.private_values)
    assert_backup_safe(public_backup, wp.private_values)
    if args.mode == "plan":
        write_json(private_path, snapshot, wp.private_values)
        print("PLAN_READY: public content backup prepared; full snapshot is ephemeral only; no CMS content changed")
        print("MANIFEST_SHA256=" + manifest_sha)
        return 0
    prepared = json.loads(private_path.read_text(encoding="utf-8"))
    require(prepared.get("manifest_sha256") == manifest_sha and digest(prepared) == digest(snapshot),
            "PREPARED_SNAPSHOT_CHANGED_REPLAN_REQUIRED")
    journal = {"manifest_sha256": manifest_sha, "status": "applying", "completed_tables": [], "page_updated": False}
    journal_path = args.output_dir / "apply-journal.json"
    write_journal(journal_path, journal)
    try:
        for entry in manifest["tables"]:
            target = entry["target_id"]
            require(table_hash(public_wp.table(target, allow_missing=True)) == entry["expected_target_sha256"],
                    "TARGET_CHANGED_BEFORE_WRITE: " + target)
            if raw["target_tables"][target] is None:
                wp.add_table(target, payloads[target], nonces["import"])
            else:
                require(digest(wp.export_table(target, nonces["export"])) == digest(raw["target_tables"][target]),
                        "TARGET_RAW_CHANGED_BEFORE_WRITE: " + target)
                _, current_custom = wp.edit_context(target)
                require(current_custom == raw["target_custom_fields"][target],
                        "TARGET_META_CHANGED_BEFORE_WRITE: " + target)
                wp.save_table(target, payloads[target], nonces["edit"][target], current_custom)
            verify_table(wp, public_wp, entry, payloads[target], expected_public[target],
                         raw["target_custom_fields"][target], nonces["export"])
            journal["completed_tables"].append(target)
            write_journal(journal_path, journal)
            print("TABLE_VERIFIED=" + target)
        require(page_hash(public_wp.public_page(TARGET_PAGE)) == manifest["target_page"]["expected_sha256"],
                "TARGET_PAGE_CHANGED_BEFORE_WRITE")
        require(digest(wp.private_page(TARGET_PAGE)) == digest(raw["target_page"]), "TARGET_RAW_PAGE_CHANGED_BEFORE_WRITE")
        wp.write_page_content(manifest["target_page"]["content"])
        after = wp.private_page(TARGET_PAGE)
        require(after.get("content", {}).get("raw") == manifest["target_page"]["content"], "PERSISTED_PAGE_CONTENT_MISMATCH")
        for key in ("id", "slug", "status", "type", "parent", "menu_order", "template", "acf"):
            require(after.get(key) == raw["target_page"].get(key), "UNEXPECTED_PAGE_METADATA_CHANGE: " + key)
        journal["page_updated"] = True
        verify_vietnamese_unchanged(public_wp, manifest)
        journal["status"] = "verified"
        write_journal(journal_path, journal)
        print("APPLY_VERIFIED: English page/tables persisted; Vietnamese source hashes unchanged; deployment not triggered")
        return 0
    except Exception:
        journal["status"] = "stopped_review_public_backup_and_journal_before_retry"
        write_journal(journal_path, journal)
        raise


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except SyncError as error:
        print("STOP: " + str(error), file=sys.stderr)
        raise SystemExit(2)
    except Exception as error:
        # Do not emit request bodies, cookies, password values, HTML or tracebacks.
        print("STOP: unexpected " + type(error).__name__ + "; inspect code and saved journal before retry", file=sys.stderr)
        raise SystemExit(3)
