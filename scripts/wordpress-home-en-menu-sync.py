#!/usr/bin/env python3
"""Scoped ESC Header EN correction through the complete official menu form.

Plan/apply reuse the homepage updater's same-origin WordPress HTTP client.
Only public REST snapshots/status may be retained as external artifacts.
Nonce-free native controls and prepared payloads remain ephemeral runner state;
never upload --state-dir, raw admin HTML, cookies, or authentication values.
"""
from __future__ import annotations

import argparse
import copy
import hashlib
import html
from html.parser import HTMLParser
import importlib.util
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import urllib.parse
import urllib.request

_CLIENT_PATH = Path(__file__).with_name('wordpress-home-en-sync.py')
_spec = importlib.util.spec_from_file_location('esc_home_sync_client', _CLIENT_PATH)
_client = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_client)
WordPress, SyncError, require = _client.WordPress, _client.SyncError, _client.require
canonical, digest, write_json = _client.canonical, _client.digest, _client.write_json

MENU_ID, SOURCE_MENU_ID = 1675, 1674
FORM_PATH = '/wp-admin/nav-menus.php?menu=1675'
SAVE_PATH = '/wp-admin/nav-menus.php'
MENU_API = '/wp-json/esc-api/v1/menus'
URL_FIELD = 'esc-menu-item-custom-url[55315]'
DESCRIPTION_FIELD = 'esc-menu-item-description[55276]'
SENSITIVE_NAME = re.compile(r'nonce|password|passwd|token|secret|cookie|authorization', re.I)
HASH_RE = re.compile(r'^[a-f0-9]{64}$')


class PublicMenuWordPress(WordPress):
    """Explicitly anonymous, GET-only allowlist for public artifact provenance."""
    def __init__(self):
        self.opener = urllib.request.build_opener(_client.SameOriginRedirect())
        self.rest_nonce = ""
        self.private_values = []
        self.can_edit_table_ids = False

    def login(self):
        raise SyncError('PUBLIC_MENU_CLIENT_CANNOT_AUTHENTICATE')

    def request(self, path, *, form=None, body=None, authenticated=False, allow_missing=False):
        require(form is None and body is None and not authenticated and not allow_missing,
                'PUBLIC_MENU_CLIENT_IS_GET_ONLY')
        url = _client.safe_url(path)
        parsed = urllib.parse.urlsplit(url)
        allowed = {
            ('/wp-json/esc-api/v1/menus', ''),
            ('/wp-json/wp/v2/pages/46983', 'context=view'),
            ('/wp-json/wp/v2/pages/46985', 'context=view'),
        }
        require((parsed.path, parsed.query) in allowed and not parsed.fragment,
                'PUBLIC_MENU_ENDPOINT_NOT_ALLOWLISTED')
        return super().request(url)


def public_artifact(value, url):
    return {'source_url': url, 'retrieval': 'anonymous GET without cookies or authorization',
            'sha256': digest(value), 'projection': value}


def crlf(value):
    return str(value).replace('\r\n', '\n').replace('\r', '\n').replace('\n', '\r\n')


class CompleteFormParser(HTMLParser):
    """Collect successful controls, retaining their order and repeated names.

    Raw admin HTML is never persisted. Javascript is not executed. The only
    decoded script value is the theme's JSON-encoded menu identity fragment.
    Disabled fieldsets are rejected rather than guessing legend exceptions.
    """
    def __init__(self, document):
        super().__init__(convert_charrefs=True)
        self.forms, self.controls, self.scripts = [], [], []
        self.current_form = None
        self.select = self.option = self.textarea = None
        self.script_parts = None
        self.optgroup_disabled = []
        self.fieldset_disabled = []
        self.feed(document)
        self.close()

    def owner(self, attrs):
        return attrs.get('form') or (self.current_form or {}).get('attrs', {}).get('id')

    def disabled(self, attrs):
        return 'disabled' in attrs or any(self.fieldset_disabled)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'script':
            self.script_parts = []
        elif tag == 'form':
            require(self.current_form is None, 'NESTED_FORM_REFUSED')
            self.current_form = {'attrs': attrs}
            self.forms.append(self.current_form)
        elif tag == 'fieldset':
            self.fieldset_disabled.append('disabled' in attrs)
            require(not ('disabled' in attrs and self.current_form and
                         self.current_form['attrs'].get('id') == 'update-nav-menu'),
                    'DISABLED_FIELDSET_REQUIRES_BROWSER_FORM_CAPTURE')
        elif tag == 'input':
            self.controls.append({'tag': tag, 'attrs': attrs, 'owner': self.owner(attrs),
                                  'disabled': self.disabled(attrs)})
        elif tag == 'textarea':
            require(self.textarea is None, 'NESTED_TEXTAREA_REFUSED')
            self.textarea = {'tag': tag, 'attrs': attrs, 'owner': self.owner(attrs),
                             'disabled': self.disabled(attrs), 'text': []}
            self.controls.append(self.textarea)
        elif tag == 'select':
            require(self.select is None, 'NESTED_SELECT_REFUSED')
            self.select = {'tag': tag, 'attrs': attrs, 'owner': self.owner(attrs),
                           'disabled': self.disabled(attrs), 'options': []}
            self.controls.append(self.select)
        elif tag == 'optgroup' and self.select is not None:
            self.optgroup_disabled.append('disabled' in attrs)
        elif tag == 'option' and self.select is not None:
            self.option = {'attrs': attrs, 'text': [],
                           'disabled': 'disabled' in attrs or any(self.optgroup_disabled)}
            self.select['options'].append(self.option)

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in ('input', 'img', 'br', 'hr', 'meta', 'link', 'source'):
            self.handle_endtag(tag)

    def handle_endtag(self, tag):
        if tag == 'script' and self.script_parts is not None:
            self.scripts.append(''.join(self.script_parts)); self.script_parts = None
        elif tag == 'form':
            self.current_form = None
        elif tag == 'fieldset' and self.fieldset_disabled:
            self.fieldset_disabled.pop()
        elif tag == 'textarea':
            self.textarea = None
        elif tag == 'option':
            self.option = None
        elif tag == 'optgroup' and self.optgroup_disabled:
            self.optgroup_disabled.pop()
        elif tag == 'select':
            self.select = self.option = None
            self.optgroup_disabled = []

    def handle_data(self, data):
        if self.script_parts is not None:
            self.script_parts.append(data)
        elif self.textarea is not None:
            self.textarea['text'].append(data)
        elif self.option is not None:
            self.option['text'].append(data)

    def successful(self, form_id):
        forms = [f for f in self.forms if f['attrs'].get('id') == form_id]
        require(len(forms) == 1, 'EXPECTED_NATIVE_FORM_UNAVAILABLE')
        pairs = []
        for item in self.controls:
            a = item['attrs']; name = a.get('name')
            if item['owner'] != form_id or not name or item['disabled']:
                continue
            if item['tag'] == 'input':
                kind = a.get('type', 'text').lower()
                if kind in ('submit', 'button', 'reset', 'image', 'file'):
                    require(kind != 'file' or not a.get('value'), 'FILE_CONTROL_REFUSED')
                    continue
                if kind in ('checkbox', 'radio') and 'checked' not in a:
                    continue
                pairs.append([name, crlf(a.get('value', 'on' if kind in ('checkbox', 'radio') else ''))])
            elif item['tag'] == 'textarea':
                value = ''.join(item['text']).replace('\r\n', '\n').replace('\r', '\n')
                if value.startswith('\n'):
                    value = value[1:]
                pairs.append([name, crlf(value)])
            else:
                options = item['options']
                selected = [o for o in options if 'selected' in o['attrs']]
                if 'multiple' not in a:
                    selected = selected[-1:] or next(([o] for o in options if not o['disabled']), [])
                for option in selected:
                    if option['disabled']:
                        continue
                    value = option['attrs'].get('value')
                    if value is None:
                        value = re.sub(r'[\t\n\f\r ]+', ' ', ''.join(option['text'])).strip(' \t\n\f\r')
                    pairs.append([name, crlf(value)])
        return forms[0]['attrs'], pairs

    def identity_pairs(self):
        matches = []
        for script in self.scripts:
            for match in re.finditer(r'const\s+html\s*=\s*("(?:\\.|[^"\\])*")\s*;', script):
                fragment = json.loads(match.group(1))
                if 'id="esc-menu-identity-fields"' in fragment:
                    wrapped = CompleteFormParser('<form id="esc-identity">' + fragment + '</form>')
                    matches.append(wrapped.successful('esc-identity')[1])
        require(len(matches) == 1, 'ESC_MENU_IDENTITY_FRAGMENT_UNAVAILABLE')
        require({p[0] for p in matches[0]} == {'esc_menu_code', 'esc_menu_lang', 'esc_menu_type'},
                'UNEXPECTED_MENU_IDENTITY_CONTROLS')
        return matches[0]


def one(pairs, name):
    values = [v for n, v in pairs if n == name]
    require(len(values) == 1, 'MISSING_OR_DUPLICATE_CONTROL: ' + name)
    return values[0]


def replace_one(pairs, name, old, new):
    require(one(pairs, name) == old, 'CONTROL_PRECONDITION_CHANGED: ' + name)
    return [[n, new if n == name else v] for n, v in pairs]


def flatten(items, parent=0):
    result = []
    for row in items:
        result.append((row, parent))
        result.extend(flatten(row.get('children', []), row['id']))
    return result


def menu_maps(public):
    require(public.get('success') is True, 'PUBLIC_MENU_READ_FAILED')
    header = public.get('menus', {}).get('Header', {})
    require(header.get('vi', {}).get('id') == SOURCE_MENU_ID and
            header.get('en', {}).get('id') == MENU_ID, 'MENU_IDENTITY_CHANGED')
    return header['vi'], header['en']


def description_projection(page):
    return {'id': page['id'], 'slug': page['slug'], 'acf': page.get('acf'),
            'description': page.get('yoast_head_json', {}).get('description', '')}


def validate_manifest(manifest):
    require(manifest.get('schema_version') == 1 and manifest.get('menu_id') == MENU_ID,
            'UNEXPECTED_MENU_SCOPE')
    require(set(manifest.get('mutations', {})) == {URL_FIELD, DESCRIPTION_FIELD}, 'MUTATION_SCOPE_REFUSED')
    require(manifest['mutations'][URL_FIELD] == '/dich-vu-thiet-ke-website-chuyen-nghiep',
            'UNEXPECTED_WEB_DESIGN_TARGET')
    require(len(manifest.get('expected_item_ids', [])) == 76 and
            len(set(manifest['expected_item_ids'])) == 76, 'EXPECTED_COMPLETE_ITEM_SET_REQUIRED')
    require(set(manifest.get('price_pages', {})) == {'46983', '46985'}, 'PRICE_SOURCE_SCOPE_REFUSED')
    for key, evidence in manifest['price_pages'].items():
        require(set(evidence) == {'projection', 'expected_sha256'} and
                set(evidence['projection']) == {'id', 'slug', 'acf', 'description'} and
                evidence['projection']['id'] == int(key) and
                digest(evidence['projection']) == evidence['expected_sha256'],
                'INVALID_PUBLIC_PRICE_EVIDENCE: ' + key)
    for key in ['expected_public_sha256']:
        require(re.fullmatch(r'[a-f0-9]{64}', manifest.get(key, '')) is not None, 'EXPECTED_PUBLIC_HASH_REQUIRED')
    vn = manifest['price_pages']['46983']['projection']['description']
    en = manifest['price_pages']['46985']['projection']['description']
    require('22.000 VNĐ/tháng' in vn and en.count('50,000 VND/month') == 1, 'PRICE_EVIDENCE_CHANGED')
    require(manifest['mutations'][DESCRIPTION_FIELD] == en.replace('50,000 VND/month', '22,000 VND/month'),
            'PRICE_COPY_MUST_ONLY_CHANGE_CONFIRMED_AMOUNT')


def public_preflight(wp, manifest):
    public = wp.get_json(MENU_API)
    require(digest(public) == manifest['expected_public_sha256'], 'PUBLIC_MENU_HASH_CHANGED')
    _, target = menu_maps(public)
    require(sorted(r['id'] for r, _ in flatten(target['items'])) == manifest['expected_item_ids'],
            'PUBLIC_ITEM_SET_CHANGED')
    prices = {}
    for key, evidence in manifest['price_pages'].items():
        page = wp.public_page(int(key)); projection = description_projection(page)
        require(digest(projection) == evidence['expected_sha256'], 'PRICE_SOURCE_DESCRIPTION_CHANGED: ' + key)
        prices[key] = projection
    return public, prices


def collect_native(wp, public, manifest):
    document = wp.get_html(FORM_PATH)
    parser = CompleteFormParser(document)
    attrs, pairs = parser.successful('update-nav-menu')
    require(attrs.get('method', '').lower() == 'post', 'UNEXPECTED_NATIVE_METHOD')
    if attrs.get('action'):
        action = _client.safe_url(urllib.parse.urljoin(_client.ORIGIN + FORM_PATH, attrs['action']))
        require(urllib.parse.urlsplit(action).path == '/wp-admin/nav-menus.php', 'UNEXPECTED_NATIVE_ACTION')
    identities = parser.identity_pairs()
    for name, value in identities:
        existing = [v for n, v in pairs if n == name]
        require(not existing or existing == [value], 'MENU_IDENTITY_CONFLICT')
        if not existing:
            pairs.append([name, value])
    require(one(pairs, 'action') == 'update' and one(pairs, 'menu') == str(MENU_ID), 'NATIVE_MENU_SCOPE_CHANGED')
    require(one(pairs, 'esc_menu_code') == 'Header' and one(pairs, 'esc_menu_lang') == 'en' and
            one(pairs, 'esc_menu_type') == 'mega', 'NATIVE_MENU_IDENTITY_CHANGED')
    nonce = one(pairs, 'update-nav-menu-nonce')
    require(re.fullmatch(r'[A-Za-z0-9]{8,20}', nonce) is not None, 'NATIVE_NONCE_UNAVAILABLE')
    _, target = menu_maps(public)
    records = flatten(target['items'])
    db_ids = []
    for name, value in pairs:
        match = re.fullmatch(r'menu-item-db-id\[(\d+)\]', name)
        if match:
            require(str(int(match[1])) == value, 'MENU_DB_ID_VALUE_MISMATCH')
            db_ids.append(int(value))
    require(sorted(db_ids) == manifest['expected_item_ids'] and len(set(db_ids)) == len(db_ids),
            'NATIVE_FORM_INCOMPLETE_OR_EXTRA_ITEMS_REFUSED')
    native_fields = ['menu-item-object-id', 'menu-item-object', 'menu-item-parent-id',
                     'menu-item-position', 'menu-item-type', 'menu-item-title']
    esc_fields = ['esc-menu-item-link-type', 'esc-menu-item-page-id', 'esc-menu-item-post-id',
                  'esc-menu-item-label', 'esc-menu-item-key', 'esc-menu-item-custom-url',
                  'esc-menu-item-position', 'esc-menu-item-column-count']
    for row, parent in records:
        item_id = row['id']
        for field in native_fields + esc_fields:
            one(pairs, f'{field}[{item_id}]')
        require(one(pairs, f'menu-item-title[{item_id}]').strip() != '', 'EMPTY_NATIVE_TITLE_REFUSED')
        require(one(pairs, f'menu-item-parent-id[{item_id}]') == str(parent), 'PARENT_TREE_CHANGED')
        require(one(pairs, f'esc-menu-item-link-type[{item_id}]') == row['linkMode'], 'LINK_MODE_CHANGED')
        if parent:
            one(pairs, f'esc-menu-item-description[{item_id}]')
        else:
            for column in range(4):
                for kind in ['text', 'img', 'alt', 'width', 'height']:
                    one(pairs, f'esc-menu-item-mega-header-{kind}[{item_id}][{column}]')
    sensitive = [(n, v) for n, v in pairs if SENSITIVE_NAME.search(n)]
    wp.private_values.extend(v for _, v in sensitive if v)
    clean = [[n, v] for n, v in pairs if not SENSITIVE_NAME.search(n) and n != 'nav-menu-data']
    return pairs, clean


def expected_public(public, manifest):
    result = copy.deepcopy(public)
    _, target = menu_maps(result)
    index = {r['id']: r for r, _ in flatten(target['items'])}
    design = index[55315]
    require(design['key'] == 'webdesign' and design['linkMode'] == 'custom' and
            design['href'] == 'http://dich-vu-thiet-ke-website-chuyen-nghiep', 'WEB_DESIGN_PRECONDITION_CHANGED')
    require('description' not in index[55276] and index[55276]['key'] == 'ecloudhosting',
            'HOSTING_MENU_OVERRIDE_ALREADY_PRESENT')
    design.update({'href': 'dich-vu-thiet-ke-website-chuyen-nghiep',
                   'slug': 'dich-vu-thiet-ke-website-chuyen-nghiep', 'linkType': 'internal'})
    index[55276]['description'] = manifest['mutations'][DESCRIPTION_FIELD]
    return result


def desired_controls(clean, manifest):
    result = replace_one(clean, URL_FIELD, 'http://dich-vu-thiet-ke-website-chuyen-nghiep', manifest['mutations'][URL_FIELD])
    return replace_one(result, DESCRIPTION_FIELD, '', manifest['mutations'][DESCRIPTION_FIELD])


def submit_full_menu(wp, pairs, manifest):
    desired = replace_one(pairs, URL_FIELD, 'http://dich-vu-thiet-ke-website-chuyen-nghiep', manifest['mutations'][URL_FIELD])
    desired = replace_one(desired, DESCRIPTION_FIELD, '', manifest['mutations'][DESCRIPTION_FIELD])
    # Mirror WordPress's own serializeArray -> nav-menu-data expansion. Explicit
    # scalar fields also preserve pre-expansion routing and ESC admin_init checks.
    serialized = [{'name': n, 'value': v} for n, v in desired if n != 'nav-menu-data']
    first = ['action', 'menu', 'menu-name', 'update-nav-menu-nonce',
             'esc_menu_code', 'esc_menu_lang', 'esc_menu_type']
    outer = [(name, one(desired, name)) for name in first]
    outer.append(('nav-menu-data', json.dumps(serialized, ensure_ascii=False, separators=(',', ':'))))
    outer.extend((name, value) for name, value in desired if name not in first and name != 'nav-menu-data')
    # urllib.urlencode in the shared client accepts a sequence of pairs, so
    # duplicate successful names remain intact, just as in the native form.
    wp.request(SAVE_PATH, form=outer)


def read_request(path):
    def strict_object(pairs):
        result = {}
        for key, value in pairs:
            require(key not in result, 'DUPLICATE_REQUEST_KEY')
            result[key] = value
        return result
    request = json.loads(path.read_text(encoding='utf-8'), object_pairs_hook=strict_object)
    require(isinstance(request, dict) and set(request) == {'mode', 'manifest_sha256'},
            'UNEXPECTED_REQUEST_FIELDS')
    require(request['mode'] in ('plan', 'apply') and isinstance(request['manifest_sha256'], str)
            and HASH_RE.fullmatch(request['manifest_sha256']) is not None, 'INVALID_MENU_REQUEST')
    return request


def validate_public_artifacts(directory, manifest, manifest_sha, phase):
    """Independent offline gate: exact public hashes, provenance and status keys.

    The before hash is pinned in the reviewed manifest. The after hash is
    derived solely from that public before snapshot and the two allowed edits.
    Neither admin controls nor a private prepared snapshot are accepted here.
    """
    def artifact(filename, url, expected_hash):
        value = json.loads((directory / filename).read_text(encoding='utf-8'))
        check(value, url, expected_hash)
        return value['projection']

    def check(value, url, expected_hash):
        require(isinstance(value, dict) and
                set(value) == {'source_url', 'retrieval', 'sha256', 'projection'},
                'PUBLIC_ARTIFACT_FIELDS_NOT_ALLOWLISTED')
        require(value['source_url'] == url and
                value['retrieval'] == 'anonymous GET without cookies or authorization',
                'PUBLIC_ARTIFACT_PROVENANCE_MISMATCH')
        require(value['sha256'] == expected_hash and digest(value['projection']) == expected_hash,
                'PUBLIC_ARTIFACT_HASH_MISMATCH')

    before = artifact('public-menu-before.json', _client.ORIGIN + MENU_API,
                      manifest['expected_public_sha256'])
    evidence = json.loads((directory / 'public-price-evidence.json').read_text(encoding='utf-8'))
    require(isinstance(evidence, dict) and set(evidence) == {'46983', '46985'},
            'PUBLIC_PRICE_ARTIFACT_SCOPE_MISMATCH')
    for key, value in evidence.items():
        check(value, _client.ORIGIN + '/wp-json/wp/v2/pages/' + key + '?context=view',
              manifest['price_pages'][key]['expected_sha256'])
    status = json.loads((directory / 'status.json').read_text(encoding='utf-8'))
    common = {'status', 'menu_id', 'item_ids_changed', 'manifest_sha256'}
    plan_fields = common | {'items_preserved', 'external_artifacts'}
    require(isinstance(status, dict) and status.get('menu_id') == MENU_ID and
            status.get('item_ids_changed') == [55315, 55276] and
            status.get('manifest_sha256') == manifest_sha, 'PUBLIC_STATUS_SCOPE_MISMATCH')
    if phase == 'before':
        require(set(status) == plan_fields and status['status'] == 'plan_ready' and
                status['items_preserved'] == 76 and
                status['external_artifacts'] == 'public REST and status only',
                'PUBLIC_PLAN_STATUS_NOT_ALLOWLISTED')
        require(not (directory / 'public-menu-after.json').exists(), 'UNEXPECTED_AFTER_ARTIFACT')
    else:
        require(set(status) == common and status['status'] in
                ('applying', 'verified', 'stopped_review_runtime_backup_no_automatic_retry'),
                'PUBLIC_RESULT_STATUS_NOT_ALLOWLISTED')
        if status['status'] == 'verified':
            artifact('public-menu-after.json', _client.ORIGIN + MENU_API,
                     digest(expected_public(before, manifest)))
        else:
            require(not (directory / 'public-menu-after.json').exists(),
                    'UNVERIFIED_AFTER_ARTIFACT_REFUSED')
    return status['status']


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--manifest', type=Path, required=True)
    parser.add_argument('--mode', choices=['plan', 'apply'])
    parser.add_argument('--manifest-sha256', default='')
    parser.add_argument('--request-file', type=Path)
    parser.add_argument('--workflow-config', action='store_true')
    parser.add_argument('--validate-only', action='store_true')
    parser.add_argument('--validate-public-artifacts', type=Path)
    parser.add_argument('--artifact-stage', choices=['before', 'result'], default='before')
    parser.add_argument('--prepared', type=Path)
    parser.add_argument('--state-dir', type=Path, default=Path(os.environ.get('RUNNER_TEMP') or tempfile.gettempdir()) / 'esc-home-en-menu-private')
    parser.add_argument('--output-dir', type=Path, default=Path('artifacts/home-en-menu-public'))
    args = parser.parse_args()
    if args.request_file:
        require(args.mode is None and not args.manifest_sha256, 'AMBIGUOUS_MENU_REQUEST')
        request = read_request(args.request_file)
        args.mode, args.manifest_sha256 = request['mode'], request['manifest_sha256']
    args.mode = args.mode or 'plan'
    require(not args.state_dir.resolve().is_relative_to(args.output_dir.resolve()) and
            not args.output_dir.resolve().is_relative_to(args.state_dir.resolve()),
            'PRIVATE_STATE_AND_PUBLIC_ARTIFACTS_MUST_NOT_OVERLAP')
    data = args.manifest.read_bytes(); manifest_sha = hashlib.sha256(data).hexdigest(); manifest = json.loads(data)
    validate_manifest(manifest)
    if args.manifest_sha256:
        require(HASH_RE.fullmatch(args.manifest_sha256) is not None and
                args.manifest_sha256 == manifest_sha, 'MANIFEST_CHECKSUM_MISMATCH')
    if args.workflow_config:
        require(bool(args.manifest_sha256), 'WORKFLOW_REQUIRES_MANIFEST_CHECKSUM')
        output_path = os.environ.get('GITHUB_OUTPUT', '')
        require(bool(output_path), 'GITHUB_OUTPUT_UNAVAILABLE')
        with open(output_path, 'a', encoding='utf-8') as stream:
            stream.write(f'mode={args.mode}\nmanifest_sha256={manifest_sha}\n')
        print('MENU_CONFIG_VALID: ' + args.mode + '; two EN controls in complete Header EN')
        return 0
    if args.validate_only:
        print('MENU_MANIFEST_VALID: 76 preserved items; URL 55315 and price description 55276 only')
        return 0
    require(bool(args.manifest_sha256), 'PLAN_AND_APPLY_REQUIRE_EXACT_MANIFEST_CHECKSUM')
    if args.validate_public_artifacts:
        status = validate_public_artifacts(args.validate_public_artifacts, manifest, manifest_sha,
                                           args.artifact_stage)
        output_path = os.environ.get('GITHUB_OUTPUT', '')
        if output_path:
            with open(output_path, 'a', encoding='utf-8') as stream:
                stream.write('verified=' + ('true' if status == 'verified' else 'false') + '\n')
        print('MENU_PUBLIC_ARTIFACTS_VALID: exact public hashes, provenance and status whitelist')
        return 0
    prepared_path = args.prepared or args.state_dir / 'prepared.json'
    require(prepared_path.resolve().is_relative_to(args.state_dir.resolve()),
            'PREPARED_STATE_MUST_BE_INSIDE_EPHEMERAL_STATE_DIR')
    if args.mode == 'apply':
        require(args.prepared is not None, 'APPLY_REQUIRES_EPHEMERAL_PREPARED_STATE')
        require(args.prepared.resolve().is_relative_to(args.state_dir.resolve()),
                'PREPARED_STATE_MUST_BE_INSIDE_EPHEMERAL_STATE_DIR')
    wp = WordPress()
    public_wp = PublicMenuWordPress()
    public, prices = public_preflight(public_wp, manifest)
    desired_public = expected_public(public, manifest)
    wp.login()
    pairs, clean = collect_native(wp, public, manifest)
    desired = desired_controls(clean, manifest)
    require(public_preflight(public_wp, manifest) == (public, prices), 'CMS_CHANGED_DURING_PREFLIGHT')
    snapshot = {'schema_version': 1, 'manifest_sha256': manifest_sha,
                'native_controls': clean, 'desired_controls': desired,
                'public': public, 'price_pages': prices, 'expected_public': desired_public}
    # Full admin controls are private even without nonce fields. Never upload.
    if args.mode == 'plan':
        write_json(args.state_dir / 'original-native-controls.json', {'controls': clean}, wp.private_values)
        write_json(prepared_path, snapshot, wp.private_values)
        write_json(args.output_dir / 'public-menu-before.json', public_artifact(public, _client.ORIGIN + MENU_API))
        write_json(args.output_dir / 'public-price-evidence.json', {key: public_artifact(value, _client.ORIGIN + '/wp-json/wp/v2/pages/' + key + '?context=view') for key, value in prices.items()})
        write_json(args.output_dir / 'status.json', {'status': 'plan_ready', 'menu_id': MENU_ID,
                   'item_ids_changed': [55315, 55276], 'items_preserved': 76,
                   'manifest_sha256': manifest_sha, 'external_artifacts': 'public REST and status only'})
        print('MENU_PLAN_READY: complete menu and private controls captured; no CMS content changed')
        return 0
    prepared = json.loads(args.prepared.read_text(encoding='utf-8'))
    require(digest(prepared) == digest(snapshot), 'PREPARED_STATE_CHANGED_REPLAN_REQUIRED')
    # Re-read fresh native state immediately before the one permitted POST.
    require(public_preflight(public_wp, manifest) == (public, prices), 'CMS_CHANGED_BEFORE_WRITE')
    pairs_now, clean_now = collect_native(wp, public, manifest)
    require(digest(clean_now) == digest(clean), 'NATIVE_CONTROLS_CHANGED_BEFORE_WRITE')
    journal = {'status': 'applying', 'menu_id': MENU_ID, 'item_ids_changed': [55315, 55276],
               'manifest_sha256': manifest_sha}
    write_json(args.output_dir / 'status.json', journal)
    try:
        submit_full_menu(wp, pairs_now, manifest)
        after = public_wp.get_json(MENU_API)
        require(digest(after) == digest(desired_public), 'PUBLIC_MENU_AFTER_SAVE_MISMATCH')
        _, after_clean = collect_native(wp, after, manifest)
        require(digest(after_clean) == digest(desired), 'UNEXPECTED_NATIVE_CONTROL_CHANGE')
        for key, evidence in manifest['price_pages'].items():
            require(digest(description_projection(public_wp.public_page(int(key)))) == evidence['expected_sha256'],
                    'CHILD_PAGE_DESCRIPTION_CHANGED: ' + key)
        write_json(args.output_dir / 'public-menu-after.json', public_artifact(after, _client.ORIGIN + MENU_API))
        journal['status'] = 'verified'
        write_json(args.output_dir / 'status.json', journal)
        print('MENU_APPLY_VERIFIED: two EN controls changed; all other menu output and VI menu unchanged')
        return 0
    except Exception:
        journal['status'] = 'stopped_review_runtime_backup_no_automatic_retry'
        write_json(args.output_dir / 'status.json', journal)
        raise


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except SyncError as error:
        print('STOP: ' + str(error), file=sys.stderr)
        raise SystemExit(2)
    except Exception as error:
        print('STOP: unexpected ' + type(error).__name__ + '; no automatic retry', file=sys.stderr)
        raise SystemExit(3)
