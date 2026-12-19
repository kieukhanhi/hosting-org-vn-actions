/**
 * ESC Microsoft 365 EN: native Insert Code replacement, one-field Page save,
 * and optional existing WordPress production build. No media writes, no
 * generated shortcode markup, no CAPTCHA handling, no admin artifacts.
 *
 * Usage: node scripts/wordpress-m365-en-publish.mjs --mode plan|apply|build|build-plan
 *   --guards scripts/data/m365-en-guards.json --copy scripts/data/m365-en-copy.json
 * Required: WP_ADMIN_URL, WP_ADMIN_USERNAME, WP_ADMIN_PASSWORD.
 * Apply guards the previously reviewed public Page/table projection hashes.
 * Build uses the existing vcs_trigger_build / vcs_check_build_status contract.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium, request } from 'playwright';

const ORIGIN = 'https://admin.esc.vn';
const PAGE_ID = 47068;
const VI_PAGE_ID = 47066;
const OLD_TABLE = 'microsoft365_00';
const NEW_TABLE = 'microsoft365_00_en';
const args = process.argv.slice(2);
function option(name, fallback) {
  const index = args.indexOf(name);
  return index < 0 ? fallback : args[index + 1];
}
const mode = option('--mode', args[0] && !args[0].startsWith('--') ? args[0] : 'plan');
assert.ok(['plan', 'apply', 'build', 'build-plan'].includes(mode), 'M365_MODE_INVALID');
const buildMode = mode === 'build' || mode === 'build-plan';
const guards = JSON.parse(readFileSync(option('--guards', 'scripts/data/m365-en-guards.json'), 'utf8'));
const copy = JSON.parse(readFileSync(option('--copy', 'scripts/data/m365-en-copy.json'), 'utf8'));
assert.equal(guards.schema_version, 1, 'M365_GUARD_SCHEMA');
const OLD_SUBTITLE = copy.source_subtitle;
const NEW_SUBTITLE = copy.subtitle;
assert.equal(OLD_SUBTITLE, 'Tìm gói Microsoft 365 phù hợp nhất cho doanh nghiệp của bạn', 'M365_SOURCE_SUBTITLE_GUARD');
assert.equal(NEW_SUBTITLE, 'Find the right Microsoft 365 plan for your business', 'M365_APPROVED_SUBTITLE_GUARD');
const sha = text => createHash('sha256').update(text, 'utf8').digest('hex');
function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort()
    .map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  return JSON.stringify(value);
}
function project(value, keys) { return Object.fromEntries(keys.map(key => [key, value[key] ?? null])); }
const pageHash = value => sha(canonical(project(value, ['id', 'slug', 'status', 'modified_gmt', 'content', 'acf'])));
const tableHash = value => sha(canonical(project(value,
  ['id', 'component', 'title', 'description', 'fields', 'items', 'settings', 'meta'])));
const language = value => typeof value.acf?.product_lang === 'object'
  ? value.acf.product_lang.value : value.acf?.product_lang;
const publicPagePath = id => `/wp-json/wp/v2/pages/${id}?context=view`;
const privatePagePath = `/wp-json/wp/v2/pages/${PAGE_ID}?context=edit`;
const tablePath = id => `/wp-json/tablepress/v1/table/${id}`;
const summary = { schema_version: 1, page_id: PAGE_ID, mode, phase: 'starting',
  changed: 0, skipped_unchanged: 0, temporary_created: 0, cleanup_remaining: 0 };
const output = process.env.M365_PUBLIC_STATUS_DIR;
function record() {
  if (!output) return;
  mkdirSync(output, { recursive: true });
  writeFileSync(`${output}/${buildMode ? 'build-status.json' : 'page-publish-status.json'}`, JSON.stringify(summary, null, 2));
}
function protectedPage(value) {
  const ignored = new Set(['content', 'excerpt', 'modified', 'modified_gmt', 'yoast_head', 'yoast_head_json', '_links']);
  return { ...Object.fromEntries(Object.entries(value).filter(([key]) => !ignored.has(key))),
    // WordPress derives rendered excerpts from content when raw is empty.
    excerpt: project(value.excerpt || {}, ['raw', 'protected']) };
}
function publicProjection(value) {
  return Object.fromEntries(['id', 'slug', 'status', 'title', 'content', 'acf', 'featured_media',
    'parent', 'menu_order', 'template', 'modified_gmt'].map(key => [key, value[key]]));
}
function requireIdentity(value, id, slug, locale) {
  assert.equal(value.id, id, 'M365_PAGE_ID_CHANGED');
  assert.equal(value.slug, slug, 'M365_SLUG_CHANGED');
  assert.equal(value.status, 'publish', 'M365_STATUS_CHANGED');
  assert.equal(language(value), locale, 'M365_LOCALE_CHANGED');
  if (id === PAGE_ID) assert.equal(Number(value.acf?.origin_page_id), VI_PAGE_ID, 'M365_ORIGIN_CHANGED');
}
function wrapperPattern(table) {
  assert.ok([OLD_TABLE, NEW_TABLE].includes(table));
  return new RegExp(`<div\\b(?=[^>]*\\bclass=["'][^"']*\\btablepress-preview-wrap\\b[^"']*["'])` +
    `(?=[^>]*\\bdata-table-id=["']${table}["'])[^>]*>[\\s\\S]*?<\\/div>`, 'g');
}
function extractWrapper(content, table) {
  const matches = content.match(wrapperPattern(table)) || [];
  assert.equal(matches.length, 1, 'M365_EXPECTED_ONE_TABLE_WRAPPER');
  return matches[0];
}
function alreadyTranslated(content) {
  return (content.match(wrapperPattern(NEW_TABLE)) || []).length === 1 &&
    !(content.match(wrapperPattern(OLD_TABLE)) || []).length &&
    content.includes(NEW_SUBTITLE) && !content.includes(OLD_SUBTITLE);
}

let browser;
let publicClient;
let context;
let page;
let nonce = '';
let postAttempted = false;
async function readJSON(client, path, authenticated = false) {
  const response = await client.get(ORIGIN + path, {
    headers: authenticated ? { 'X-WP-Nonce': nonce } : {}, timeout: 30000,
    maxRedirects: 0,
  });
  assert.equal(response.status(), 200, 'M365_REST_READ_FAILED');
  try { return await response.json(); }
  catch { throw new Error('M365_EXPECTED_JSON'); }
}
async function stopForChallenge() {
  const detected = await page.evaluate(() => {
    const fields = [...document.querySelectorAll('input, iframe, script')];
    if (fields.some(el => /captcha|turnstile|cf-chl|challenges\.cloudflare|two.?factor|authcode|one.?time.?code|\botp\b/i
      .test([el.id, el.getAttribute('name'), el.getAttribute('src')].filter(Boolean).join(' ')))) return true;
    if (/verify (?:that )?you are human|checking your browser/i.test(document.body.innerText)) return true;
    const form = document.querySelector('#loginform');
    return Boolean(form && /\b\d+\s*[+×*−-]\s*\d+\s*(?:=|\?)/.test(form.innerText));
  });
  assert.equal(detected, false, 'NEEDS_MANUAL_AUTH_CHALLENGE_DETECTED_NO_ATTEMPT');
}
async function login() {
  assert.ok(process.env.WP_ADMIN_URL && process.env.WP_ADMIN_USERNAME && process.env.WP_ADMIN_PASSWORD,
    'M365_CONFIGURED_CREDENTIALS_MISSING');
  assert.equal(new URL(process.env.WP_ADMIN_URL).origin, ORIGIN, 'M365_ADMIN_ORIGIN_MISMATCH');
  await page.goto(ORIGIN + '/wp-admin/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  assert.equal(new URL(page.url()).origin, ORIGIN, 'M365_LOGIN_REDIRECT_OUTSIDE_ORIGIN');
  await stopForChallenge();
  if (await page.locator('#user_login').isVisible()) {
    const ordinary = await page.locator('#loginform').evaluate(form => {
      const allowed = new Set(['log', 'pwd', 'rememberme', 'wp-submit', 'redirect_to', 'testcookie']);
      return new URL(form.action, location.origin).pathname === '/wp-login.php' &&
        [...form.querySelectorAll('input')].every(el => el.disabled || !el.name || el.type === 'hidden' || allowed.has(el.name));
    });
    assert.ok(ordinary, 'NEEDS_MANUAL_AUTH_ADDITIONAL_LOGIN_FIELD');
    await page.locator('#user_login').fill(process.env.WP_ADMIN_USERNAME);
    await page.locator('#user_pass').fill(process.env.WP_ADMIN_PASSWORD);
    await Promise.all([
      page.waitForURL(url => url.origin === ORIGIN && url.pathname.startsWith('/wp-admin/'), { timeout: 45000 }),
      page.locator('#wp-submit').click(),
    ]);
  }
  await stopForChallenge();
  assert.ok(new URL(page.url()).pathname.startsWith('/wp-admin/'), 'M365_STANDARD_LOGIN_FAILED');
  const response = await context.request.get(ORIGIN + '/wp-admin/admin-ajax.php?action=rest-nonce',
    { timeout: 20000, maxRedirects: 0 });
  nonce = (await response.text()).trim();
  assert.ok(response.ok() && /^[a-z0-9]{8,20}$/i.test(nonce), 'M365_REST_NONCE_UNAVAILABLE');
  console.log('M365_AUTH_READY');
}

async function nativeReplacement() {
  await page.goto(`${ORIGIN}/wp-admin/post.php?post=${PAGE_ID}&action=edit`,
    { waitUntil: 'domcontentloaded', timeout: 60000 });
  await stopForChallenge();
  const visualTab = page.locator('#content-tmce');
  if (await visualTab.isVisible()) await visualTab.click();
  await page.waitForFunction(() => window.tinymce?.get('content')?.initialized, null, { timeout: 30000 });
  const oldWrapper = page.frameLocator('#content_ifr')
    .locator(`.tablepress-preview-wrap[data-table-id="${OLD_TABLE}"]`);
  assert.equal(await oldWrapper.count(), 1, 'M365_NATIVE_EDITOR_OLD_TABLE_NOT_UNIQUE');
  // The native context menu opens the same Insert Code picker in replacement mode.
  await oldWrapper.click({ button: 'right', position: { x: 15, y: 15 } });
  await page.locator('#tp-acf-replace-link').click();
  const picker = page.frameLocator('#TB_iframeContent');
  const search = picker.locator('#tables_search-search-input');
  await search.fill(NEW_TABLE);
  await search.press('Enter');
  const chosen = picker.locator(`.insert-shortcode[title="[table id=${NEW_TABLE} /]"]`);
  await chosen.waitFor({ state: 'visible', timeout: 30000 });
  assert.equal(await chosen.count(), 1, 'M365_NATIVE_PICKER_TARGET_NOT_UNIQUE');
  await chosen.click();
  await page.waitForFunction(({ oldTable, newTable }) => {
    const editor = window.tinymce?.get('content');
    return editor && editor.getBody().querySelectorAll(`.tablepress-preview-wrap[data-table-id="${newTable}"]`).length === 1 &&
      !editor.getBody().querySelector(`.tablepress-preview-wrap[data-table-id="${oldTable}"]`);
  }, { oldTable: OLD_TABLE, newTable: NEW_TABLE }, { timeout: 30000 });
  // Use only the markup produced by the installed Insert Code implementation.
  const nativeHTML = await page.evaluate(() => window.tinymce.get('content').getContent({ format: 'html' }));
  let wrapper = extractWrapper(nativeHTML, NEW_TABLE);
  // This exact normalization is the deployed content_save_pre filter. Page IDs
  // belong to editor preview requests and must not persist in post_content.
  wrapper = wrapper.replace(/(\/wp-json\/api\/image\/tablepress\?id=[a-z0-9_%\-]+)&(?:amp;)?page_id=\d+/gi, '$1');
  assert.equal((wrapper.match(/<img\b/g) || []).length, 1, 'M365_NATIVE_PREVIEW_IMAGE_COUNT');
  assert.ok(wrapper.includes(`/wp-json/api/image/tablepress?id=${NEW_TABLE}`), 'M365_NATIVE_PREVIEW_SOURCE');
  assert.ok(!/data-mce-|https?:\/\/|<script\b/i.test(wrapper), 'M365_UNEXPECTED_NATIVE_WRAPPER');
  console.log('M365_NATIVE_INSERT_CODE_PASS');
  return wrapper;
}

async function publishPage() {
  const before = await readJSON(context.request, privatePagePath, true);
  const publicBefore = await readJSON(publicClient, publicPagePath(PAGE_ID));
  const viBefore = await readJSON(publicClient, publicPagePath(VI_PAGE_ID));
  requireIdentity(before, PAGE_ID, 'microsoft-365-en', 'en');
  requireIdentity(viBefore, VI_PAGE_ID, 'microsoft-365', 'vi');
  assert.equal(pageHash(viBefore), guards.source_page_sha256, 'M365_VI_PAGE_GUARD_MISMATCH');
  const sourceTable = await readJSON(publicClient, tablePath(OLD_TABLE));
  assert.equal(tableHash(sourceTable), guards.source_table_sha256, 'M365_SOURCE_TABLE_GUARD_MISMATCH');
  const raw = before.content?.raw;
  assert.equal(typeof raw, 'string', 'M365_PRIVATE_CONTENT_UNAVAILABLE');
  if (alreadyTranslated(raw)) {
    summary.phase = 'already_translated'; summary.skipped_unchanged = 1;
    console.log('M365_PAGE_UNCHANGED_ALREADY_TRANSLATED'); return;
  }
  assert.equal(pageHash(publicBefore), guards.target_page_sha256, 'M365_PAGE_CHANGED_REVIEW_REQUIRED');
  assert.equal(raw.split(OLD_SUBTITLE).length, 2, 'M365_SUBTITLE_NOT_UNIQUE');
  assert.ok(!raw.includes(NEW_SUBTITLE), 'M365_UNEXPECTED_PARTIAL_PAGE');
  const oldWrapper = extractWrapper(raw, OLD_TABLE);
  const tableBefore = await readJSON(publicClient, tablePath(NEW_TABLE));
  assert.ok(tableBefore.success === true && tableBefore.id === NEW_TABLE, 'M365_EN_TABLE_REQUIRED');
  assert.equal(tableBefore.meta?.image, sourceTable.meta?.image, 'M365_ORIGINAL_TABLE_PREVIEW_IMAGE_CHANGED');
  assert.equal(tableBefore.meta?.api, sourceTable.meta?.api, 'M365_TABLE_SOURCE_TYPE_CHANGED');
  const nativeWrapper = await nativeReplacement();
  const desired = raw.replace(oldWrapper, nativeWrapper).replace(OLD_SUBTITLE, NEW_SUBTITLE);
  assert.ok(alreadyTranslated(desired), 'M365_DESIRED_PAGE_INCOMPLETE');
  assert.equal(desired.replace(nativeWrapper, oldWrapper).replace(NEW_SUBTITLE, OLD_SUBTITLE), raw,
    'M365_CONTENT_OUTSIDE_APPROVED_REGIONS_CHANGED');
  summary.phase = 'native_plan_ready';
  if (mode === 'plan') { console.log('M365_NATIVE_PLAN_READY_NO_SAVE'); return; }
  const latest = await readJSON(context.request, privatePagePath, true);
  assert.equal(latest.content.raw, raw, 'M365_CONCURRENT_CONTENT_CHANGE');
  assert.deepEqual(protectedPage(latest), protectedPage(before), 'M365_CONCURRENT_METADATA_CHANGE');
  assert.deepEqual(publicProjection(await readJSON(publicClient, publicPagePath(VI_PAGE_ID))),
    publicProjection(viBefore), 'M365_VI_PAGE_CHANGED_BEFORE_SAVE');
  if (output) {
    mkdirSync(output, { recursive: true });
    const backup = { schema_version: 1, source_url: ORIGIN + publicPagePath(PAGE_ID),
      page: publicProjection(publicBefore) };
    const backupPath = `${output}/page-public-before.json`;
    if (existsSync(backupPath)) {
      assert.deepEqual(JSON.parse(readFileSync(backupPath, 'utf8')), backup,
        'M365_EXISTING_PUBLIC_BACKUP_DIFFERS');
    } else {
      writeFileSync(backupPath, JSON.stringify(backup, null, 2));
    }
  }
  postAttempted = true;
  summary.phase = 'page_save_attempted'; record();
  const saved = await context.request.post(`${ORIGIN}/wp-json/wp/v2/pages/${PAGE_ID}`, {
    headers: { 'X-WP-Nonce': nonce }, data: { content: desired }, timeout: 30000, maxRedirects: 0,
  });
  assert.equal(saved.status(), 200, 'M365_PAGE_SAVE_UNCERTAIN_STOP_NO_RETRY');
  const after = await readJSON(context.request, privatePagePath, true);
  assert.equal(after.content.raw, desired, 'M365_PAGE_CONTENT_READBACK_FAILED');
  assert.deepEqual(protectedPage(after), protectedPage(before), 'M365_PAGE_METADATA_CHANGED');
  assert.deepEqual(publicProjection(await readJSON(publicClient, publicPagePath(VI_PAGE_ID))),
    publicProjection(viBefore), 'M365_VI_PAGE_CHANGED');
  assert.deepEqual(await readJSON(publicClient, tablePath(NEW_TABLE)), tableBefore, 'M365_EN_TABLE_CHANGED_BY_PAGE_SAVE');
  assert.equal(tableHash(await readJSON(publicClient, tablePath(OLD_TABLE))), guards.source_table_sha256,
    'M365_SOURCE_TABLE_CHANGED_BY_PAGE_SAVE');
  summary.phase = 'cms_verified'; summary.changed = 1;
  console.log('M365_PAGE_CMS_PASS changed=1 skipped_unchanged=0 temporary_created=0 cleanup_remaining=0');
}

function safeBuildMessage(value) {
  if (typeof value !== 'string') return '';
  let result = value;
  for (const secret of [nonce, process.env.WP_ADMIN_USERNAME, process.env.WP_ADMIN_PASSWORD,
    process.env.SOURCE_REPO_PAT].filter(value => typeof value === 'string' && value.length)) {
    result = result.split(secret).join('[redacted]');
  }
  return result
    .replace(/<[^>]*>/g, ' ')
    .replace(/https?:\/\/\S+/gi, '[url]')
    .replace(/\b[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\b/gi, '[request-id]')
    .replace(/\b(?:authorization|bearer|cookie|nonce|password|token|secret|request[_ -]?id|lock[_ -]?token)\b\s*[:=]?\s*[^\s,;]+/gi, '[redacted]')
    .replace(/[A-Za-z0-9_+\/=-]{24,}/g, '[redacted]')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, 320);
}
function safeBuildState(value) {
  const data = value && typeof value === 'object' ? value : {};
  return {
    status: ['idle', 'loading', 'success', 'error', 'queued', 'running', 'failure'].includes(data.status)
      ? data.status : null,
    build_active: typeof data.build_active === 'boolean' ? data.build_active : null,
    pending_count: Number.isSafeInteger(data.pending_count) && data.pending_count >= 0 ? data.pending_count : null,
    started_at: Number.isSafeInteger(data.started_at) && data.started_at >= 0 ? data.started_at : null,
    transport: ['direct', 'github'].includes(data.transport) ? data.transport : null,
  };
}
async function buildAction(action, extra = {}) {
  assert.ok(['vcs_check_build_status', 'vcs_trigger_build'].includes(action), 'M365_BUILD_ACTION_INVALID');
  assert.ok(mode !== 'build-plan' || action === 'vcs_check_build_status', 'M365_BUILD_PLAN_TRIGGER_FORBIDDEN');
  let result;
  try {
    result = await page.evaluate(async ({ action, extra }) => {
      const config = globalThis.vcsBuild;
      if (!config?.ajax_url || !config.nonce || new URL(config.ajax_url, location.origin).origin !== location.origin) {
        return { http: 0, success: false, data: { code: 'config_unavailable', message: 'Native build configuration is unavailable.' } };
      }
      let response;
      try {
        response = await fetch(config.ajax_url, {
          method: 'POST', credentials: 'same-origin', signal: AbortSignal.timeout(30000),
          headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
          body: new URLSearchParams({ action, nonce: config.nonce, ...extra }),
        });
      } catch {
        return { http: 0, success: false, data: { code: 'transport_uncertain', message: 'The build request did not return a verifiable response; do not retry blindly.' } };
      }
      let payload;
      try { payload = await response.json(); }
      catch {
        return { http: response.status, success: false, data: { code: 'invalid_json', message: 'The build endpoint returned a non-JSON response.' } };
      }
      if (response.status === 200 && payload?.success === true) {
        return { http: response.status, success: true, data: payload.data };
      }
      const data = payload?.data && typeof payload.data === 'object' ? payload.data : {};
      let message = typeof data.message === 'string' ? data.message : '';
      for (const secret of [config.nonce, data.request_id, data.lock_token]
        .filter(value => typeof value === 'string' && value.length)) {
        message = message.split(secret).join('[redacted]');
      }
      return { http: response.status, success: false, data: {
        code: data.code, status: data.status, build_active: data.build_active,
        pending_count: data.pending_count, message,
      } };
    }, { action, extra });
  } catch {
    result = { http: 0, success: false, data: {
      code: 'browser_response_uncertain', message: 'The browser did not return a verifiable build response; do not retry blindly.',
    } };
  }
  if (result.http !== 200 || result.success !== true) {
    const data = result.data || {};
    const state = safeBuildState(data);
    summary.last_build_api_failure = {
      action, http: Number.isInteger(result.http) && result.http >= 0 && result.http <= 599 ? result.http : 0,
      code: typeof data.code === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(data.code) ? data.code : null,
      status: state.status, build_active: state.build_active, pending_count: state.pending_count,
      message: safeBuildMessage(data.message),
    };
    record();
    console.error('M365_BUILD_API_FAILURE ' + JSON.stringify(summary.last_build_api_failure));
    throw new Error('M365_BUILD_API_FAILURE_STOP_NO_RETRY');
  }
  return result.data;
}
async function readAstroHead() {
  const token = process.env.SOURCE_REPO_PAT;
  if (!token) return null;
  const response = await fetch('https://api.github.com/repos/ngocnhanvo/escvn-astro/git/ref/heads/master', {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28' },
    signal: AbortSignal.timeout(20000), redirect: 'error',
  });
  assert.equal(response.status, 200, 'M365_ASTRO_HEAD_READ_FAILED');
  const value = await response.json();
  assert.equal(value.ref, 'refs/heads/master', 'M365_ASTRO_BRANCH_MISMATCH');
  assert.ok(/^[a-f0-9]{40}$/.test(value.object?.sha || ''), 'M365_ASTRO_HEAD_INVALID');
  return value.object.sha;
}
async function readMatchedGitHubRun(runURL, startedAt) {
  if (!process.env.SOURCE_REPO_PAT) return null;
  const id = new URL(runURL).pathname.split('/').at(-1);
  const response = await fetch(`https://api.github.com/repos/webnvnesc/vps-buildweb/actions/runs/${id}`, {
    headers: { Authorization: `Bearer ${process.env.SOURCE_REPO_PAT}`, Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28' },
    signal: AbortSignal.timeout(20000), redirect: 'error',
  });
  assert.equal(response.status, 200, 'M365_MATCHED_BUILD_RUN_READ_FAILED');
  const run = await response.json();
  assert.equal(String(run.id), id, 'M365_MATCHED_BUILD_RUN_ID');
  assert.equal(run.path, '.github/workflows/build-esc.yml', 'M365_MATCHED_BUILD_WORKFLOW');
  assert.equal(run.event, 'repository_dispatch', 'M365_MATCHED_BUILD_EVENT');
  assert.equal(run.head_branch, 'main', 'M365_MATCHED_BUILD_BRANCH');
  assert.ok(Date.parse(run.created_at) >= startedAt * 1000, 'M365_BUILD_RUN_PREDATES_REQUEST');
  assert.ok(Number.isInteger(run.run_attempt) && run.run_attempt >= 1, 'M365_BUILD_ATTEMPT_INVALID');
  return { status: run.status, conclusion: run.conclusion, attempt: run.run_attempt };
}
async function prepareBuildRequest(previous, publicTarget) {
  assert.ok(Number.isSafeInteger(previous.pending_count) && previous.pending_count >= 0,
    'M365_BUILD_PENDING_COUNT_UNVERIFIED');
  assert.equal(previous.build_active, false, 'M365_EXISTING_BUILD_ACTIVE_NO_DUPLICATE_TRIGGER');
  const requireReadyGuard = previous.pending_count === 0 || guards.ready_page_sha256 !== undefined;
  if (requireReadyGuard) {
    assert.ok(/^[a-f0-9]{64}$/.test(guards.ready_page_sha256 || ''), 'M365_READY_PAGE_GUARD_REQUIRED');
    assert.equal(pageHash(publicTarget), guards.ready_page_sha256, 'M365_READY_PAGE_CHANGED');
    assert.notEqual(guards.ready_page_sha256, guards.target_page_sha256, 'M365_READY_PAGE_NOT_CHANGED');
    assert.ok(typeof publicTarget.modified_gmt === 'string'
      && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(publicTarget.modified_gmt),
    'M365_PAGE_MODIFIED_TIME_UNVERIFIED');
    const modified = Date.parse(publicTarget.modified_gmt + 'Z') / 1000;
    assert.ok(Number.isSafeInteger(modified) && modified > 0
      && Number.isSafeInteger(previous.started_at) && previous.started_at >= 0,
    'M365_BUILD_COMPARISON_TIME_UNVERIFIED');
    if (previous.pending_count === 0) {
      assert.ok(previous.started_at < modified, 'M365_LATER_BUILD_EXISTS_REVIEW_REQUIRED');
    }
    summary.page_modified_gmt = publicTarget.modified_gmt;
    summary.ready_page_sha256 = guards.ready_page_sha256;
  }
  if (previous.pending_count > 0) {
    summary.build_force = false;
    summary.build_reason = 'pending_changes';
    return {};
  }
  assert.equal(process.env.M365_ALLOW_UNTRACKED_CMS_BUILD, '1',
    'M365_BUILD_NO_PENDING_CHANGES_REVIEW_REQUIRED');
  // The existing native exception skips only the no-pending-log check. It
  // retains the same server-side permission, lock, queue and production path.
  const forceControl = page.locator('#vcs-force-build');
  assert.equal(await forceControl.count(), 1, 'M365_NATIVE_BUILD_EXCEPTION_UNAVAILABLE');
  assert.ok(await forceControl.isVisible() && await forceControl.isEnabled(),
    'M365_NATIVE_BUILD_EXCEPTION_DISABLED');
  const productionURL = 'https://esc.vn/microsoft-365-en';
  const response = await publicClient.get(productionURL, {
    timeout: 30000, maxRedirects: 0, headers: { 'Cache-Control': 'no-cache' },
  });
  assert.equal(response.status(), 200, 'M365_PRODUCTION_BEFORE_BUILD_UNAVAILABLE');
  const html = await response.text();
  assert.ok(html.includes(OLD_SUBTITLE) && !html.includes(NEW_SUBTITLE),
    'M365_PRODUCTION_OLD_MARKER_NOT_CONFIRMED');
  summary.production_before_build = {
    url: productionURL, http: 200, old_subtitle_present: true, new_subtitle_present: false,
    checked_at: new Date().toISOString(),
  };
  const latestPage = await readJSON(publicClient, publicPagePath(PAGE_ID));
  assert.equal(pageHash(latestPage), guards.ready_page_sha256, 'M365_READY_PAGE_CHANGED_BEFORE_BUILD');
  const latestState = await buildAction('vcs_check_build_status');
  assert.ok(['idle', 'success', 'error'].includes(latestState.status) && latestState.build_active === false,
    'M365_EXISTING_BUILD_ACTIVE_NO_DUPLICATE_TRIGGER');
  assert.equal(latestState.started_at, previous.started_at, 'M365_BUILD_CHANGED_BEFORE_TRIGGER');
  assert.equal(latestState.pending_count, 0, 'M365_PENDING_CHANGED_BEFORE_TRIGGER_REVIEW_REQUIRED');
  assert.ok(await forceControl.isEnabled(), 'M365_NATIVE_BUILD_EXCEPTION_DISABLED');
  await forceControl.check();
  assert.ok(await forceControl.isChecked(), 'M365_NATIVE_BUILD_EXCEPTION_NOT_SELECTED');
  summary.build_force = true;
  summary.build_reason = 'verified_changed_cms_missing_pending_log';
  summary.native_exception_control_verified = true;
  return { force_build: '1' };
}
async function productionBuild() {
  const target = await readJSON(context.request, privatePagePath, true);
  requireIdentity(target, PAGE_ID, 'microsoft-365-en', 'en');
  assert.ok(alreadyTranslated(target.content.raw), 'M365_PAGE_NOT_READY_FOR_BUILD');
  const publicTarget = await readJSON(publicClient, publicPagePath(PAGE_ID));
  requireIdentity(publicTarget, PAGE_ID, 'microsoft-365-en', 'en');
  summary.page_current_sha256 = pageHash(publicTarget);
  summary.page_original_guard_sha256 = guards.target_page_sha256;
  summary.page_changed_from_guard = summary.page_current_sha256 !== guards.target_page_sha256;
  summary.page_approved_translation_present = true;
  await page.goto(ORIGIN + '/wp-admin/admin.php?page=vcs-build-trigger',
    { waitUntil: 'domcontentloaded', timeout: 60000 });
  await stopForChallenge();
  await page.waitForFunction(() => Boolean(globalThis.vcsBuild?.nonce && globalThis.vcsBuild?.ajax_url),
    null, { timeout: 30000 });
  const previous = await buildAction('vcs_check_build_status');
  summary.previous_build = safeBuildState(previous);
  record();
  const sourceSHA = await readAstroHead();
  if (sourceSHA) summary.astro_master_sha = sourceSHA;
  if (mode === 'build-plan') {
    summary.phase = 'build_plan_read_only';
    summary.build_triggered = false;
    if (process.env.M365_EXPECTED_ASTRO_SHA) {
      summary.astro_expected_sha_matches = sourceSHA === process.env.M365_EXPECTED_ASTRO_SHA;
    }
    record();
    console.log('M365_BUILD_PLAN ' + JSON.stringify({
      ...summary.previous_build, page_changed_from_guard: summary.page_changed_from_guard,
      build_triggered: false, astro_master_sha: sourceSHA,
    }));
    return;
  }
  assert.ok(['idle', 'success', 'error'].includes(previous.status) && previous.build_active === false,
    'M365_EXISTING_BUILD_ACTIVE_NO_DUPLICATE_TRIGGER');
  if (process.env.M365_EXPECTED_ASTRO_SHA) {
    assert.ok(/^[a-f0-9]{40}$/.test(process.env.M365_EXPECTED_ASTRO_SHA), 'M365_EXPECTED_ASTRO_SHA_INVALID');
    assert.equal(sourceSHA, process.env.M365_EXPECTED_ASTRO_SHA, 'M365_ASTRO_CHANGED_BEFORE_BUILD_REVIEW_REQUIRED');
  }
  const triggerOptions = await prepareBuildRequest(previous, publicTarget);
  summary.build_trigger_attempted = true;
  summary.build_triggered = false;
  record();
  const start = Date.now();
  const accepted = await buildAction('vcs_trigger_build', triggerOptions);
  const direct = accepted.transport === 'direct';
  if (direct) assert.ok(/^[a-f0-9-]{36}$/i.test(accepted.request_id || ''), 'M365_DIRECT_REQUEST_ID_MISSING');
  assert.ok(Number.isInteger(accepted.started_at) && accepted.started_at > 0, 'M365_BUILD_IDENTITY_MISSING');
  assert.ok(accepted.started_at >= Math.floor(start / 1000) - 10 && accepted.started_at <= Math.floor(Date.now() / 1000) + 10,
    'M365_BUILD_IDENTITY_OUTSIDE_TRIGGER_WINDOW');
  const identity = accepted.started_at;
  summary.phase = 'build_triggered';
  summary.build_triggered = true;
  summary.build_transport = direct ? 'direct' : 'github';
  summary.build_started_at = identity;
  if (direct) summary.build_request_sha256 = sha(accepted.request_id);
  record();
  console.log(`M365_BUILD_TRIGGERED transport=${summary.build_transport} started_at=${identity}`);
  const deadline = start + 30 * 60 * 1000;
  let runURL = '';
  let runAttempt = null;
  let lastProgress = 0;
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 5000));
    const state = await buildAction('vcs_check_build_status');
    assert.equal(state.started_at, identity, 'M365_BUILD_IDENTITY_CHANGED_STOP');
    assert.ok(['loading', 'success', 'error'].includes(state.status), 'M365_UNKNOWN_BUILD_STATE');
    if (!direct && /\/actions\/runs\/\d+$/.test(state.dashboard_url || '')) {
      const url = new URL(state.dashboard_url);
      assert.equal(url.origin, 'https://github.com', 'M365_BUILD_RUN_ORIGIN');
      assert.ok(/^\/webnvnesc\/vps-buildweb\/actions\/runs\/\d+$/.test(url.pathname), 'M365_BUILD_RUN_SCOPE');
      if (runURL) assert.equal(state.dashboard_url, runURL, 'M365_BUILD_RUN_CHANGED');
      runURL = state.dashboard_url; summary.build_run_url = runURL;
      const matched = await readMatchedGitHubRun(runURL, identity);
      if (matched) {
        if (runAttempt !== null) assert.equal(matched.attempt, runAttempt, 'M365_BUILD_ATTEMPT_CHANGED');
        runAttempt = matched.attempt; summary.build_run_attempt = runAttempt;
        if (matched.status === 'completed') assert.equal(matched.conclusion, 'success', 'M365_GITHUB_BUILD_FAILED');
        if (state.status === 'success') assert.equal(matched.status, 'completed', 'M365_BUILD_SUCCESS_NOT_TERMINAL');
      }
    }
    if (Date.now() - lastProgress >= 30000 || state.status !== 'loading') {
      console.log(`M365_BUILD_STATUS state=${state.status} elapsed_seconds=${Math.floor((Date.now() - start) / 1000)}`);
      lastProgress = Date.now();
    }
    if (state.status === 'error') throw new Error('M365_BUILD_FAILED_SEE_MATCHED_BUILD_RUN');
    if (state.status === 'success') {
      assert.equal(state.build_active, false, 'M365_SUCCESS_WITH_ACTIVE_BUILD');
      if (!direct) assert.ok(runURL, 'M365_GITHUB_RUN_ID_NOT_RESOLVED');
      if (sourceSHA) assert.equal(await readAstroHead(), sourceSHA, 'M365_ASTRO_CHANGED_DURING_BUILD_REVIEW_REQUIRED');
      summary.phase = 'build_success'; record();
      console.log('M365_BUILD_SUCCESS_PUBLIC_QA_REQUIRED');
      return;
    }
  }
  throw new Error('M365_BUILD_TIMEOUT_NO_RETRIGGER');
}

try {
  browser = await chromium.launch();
  context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  publicClient = await request.newContext();
  page = await context.newPage();
  // No browser console, trace, screenshot, HTML, cookies or storage is exported.
  await login();
  if (buildMode) await productionBuild();
  else await publishPage();
} catch (error) {
  summary.phase = summary.phase.startsWith('build_') ? 'build_failed'
    : postAttempted ? 'stopped_after_save_attempt_review_required' : 'stopped';
  summary.error_code = /^M365_|^NEEDS_MANUAL_AUTH/.test(error.message)
    ? error.message.split('\n')[0] : 'M365_OPERATION_FAILED_PRIVATE_DETAILS_SUPPRESSED';
  console.error(summary.error_code);
  process.exitCode = 1;
} finally {
  record();
  if (publicClient) await publicClient.dispose();
  if (context) await context.close();
  if (browser) await browser.close();
}
