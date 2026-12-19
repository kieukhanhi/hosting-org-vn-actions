import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

const ADMIN = 'https://admin.esc.vn';
const LIVE = 'https://esc.vn/';
const PAGE_ID = 248;
const TABLE = 'seasonal_theme_00';
const ASTRO_SHA = '8a5cb5f5fb46bac7765a19f23ec53299936fa924';
const START_AT = '2026-12-15T00:00:00+07:00';
const END_AT = '2026-12-27T00:00:00+07:00';
const outDir = 'seasonal-h08-evidence';
mkdirSync(outDir, { recursive: true });

const planned = new Map([
  ['active_theme', 'christmas'],
  ['start_at', START_AT],
  ['end_at', END_AT],
  ['activation_mode', 'scheduled'],
  ['display_scope', 'homepage'],
  ['effects.logo_hat', 'true'],
  ['effects.christmas_lights', 'true'],
  ['effects.pine_decoration', 'true'],
  ['effects.snowfall', 'false'],
  ['effects.promotion_gift', 'true'],
  ['performance.max_particles', '8'],
  ['performance.animation_duration', '5'],
]);

const ev = {
  scope: 'H08 production release: seasonal_theme_00 only + existing signed VPS Build Hub; no unrelated CMS writes',
  astro_sha: ASTRO_SHA,
  schedule: { start_at: START_AT, end_at: END_AT, timezone: 'Asia/Ho_Chi_Minh', end_exclusive: true },
  changed: [],
  checks: {},
  build: {},
  cleanup_remaining: 0,
};

function saveEvidence() {
  writeFileSync(outDir + '/release.json', JSON.stringify(ev, null, 2));
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function login(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  await page.goto(ADMIN + '/wp-admin/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  if (await page.locator('#user_login').isVisible().catch(() => false)) {
    assert.ok(process.env.WP_ADMIN_USERNAME && process.env.WP_ADMIN_PASSWORD, 'WP credentials missing');
    await page.locator('#user_login').fill(process.env.WP_ADMIN_USERNAME);
    await page.locator('#user_pass').fill(process.env.WP_ADMIN_PASSWORD);
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 60000 }),
      page.locator('#wp-submit').click(),
    ]);
  }
  assert.ok(new URL(page.url()).pathname.startsWith('/wp-admin/'), 'WordPress login failed');
  return { context, page };
}

async function getNonce(page) {
  const result = await page.evaluate(async admin => {
    const response = await fetch(admin + '/wp-admin/admin-ajax.php?action=rest-nonce', {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'text/plain' },
    });
    return { status: response.status, text: (await response.text()).trim() };
  }, ADMIN);
  assert.equal(result.status, 200);
  assert.match(result.text, /^[a-f0-9]{10}$/);
  return result.text;
}

async function builderTicket(page) {
  await page.goto(ADMIN + '/wp-admin/edit.php?post_type=page&page=esc-visual-builder&esc_vb_page=' + PAGE_ID, {
    waitUntil: 'domcontentloaded',
    timeout: 60000,
  });
  const frame = page.locator('#esc-vb-frame');
  await frame.waitFor({ state: 'attached', timeout: 20000 });
  const src = await frame.getAttribute('src');
  assert.ok(src, 'Builder preview iframe missing');
  const ticket = new URL(src, LIVE).searchParams.get('ticket');
  assert.match(ticket || '', /^[a-f0-9]{64}$/);
  return ticket;
}

async function postBuilder(page, nonce, path, data) {
  const result = await page.evaluate(async payload => {
    const response = await fetch(payload.admin + '/wp-json/esc-builder/v1/' + payload.path, {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        'X-WP-Nonce': payload.nonce,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload.data),
    });
    let body = {};
    try { body = await response.json(); } catch {}
    return { status: response.status, body };
  }, { admin: ADMIN, nonce, path, data });
  if (result.status !== 200) {
    throw new Error(path + ' HTTP ' + result.status + ': ' + String(result.body?.message || 'unknown'));
  }
  return result.body;
}

async function freshState(page) {
  const nonce = await getNonce(page);
  const ticket = await builderTicket(page);
  const freshNonce = await getNonce(page);
  const state = await postBuilder(page, freshNonce, 'editable-text', {
    page_id: PAGE_ID,
    ticket,
    table_id: TABLE,
  });
  assert.equal(state.table_id, TABLE);
  assert.match(state.version || '', /^[a-f0-9]{64}$/);
  assert.ok(Array.isArray(state.rows));
  return { nonce: freshNonce, ticket, state };
}

async function saveKey(page, key, value) {
  const { nonce, ticket, state } = await freshState(page);
  const row = state.rows.find(item => item.key === key);
  assert.ok(row, 'Missing seasonal row: ' + key);
  assert.equal(row.editable, true, 'Seasonal row is readonly: ' + key);
  if (row.title === value) return { changed: false, value };
  const result = await postBuilder(page, nonce, 'save-text', {
    page_id: PAGE_ID,
    ticket,
    table_id: TABLE,
    row: String(row.row),
    field: row.field,
    expected_version: state.version,
    original_hash: row.hash,
    title: value,
  });
  assert.equal(result.saved, true, 'Save failed for ' + key);
  ev.changed.push({ key, from: row.title, to: value });
  return { changed: true, value };
}

async function tableRead(page) {
  const nonce = await getNonce(page);
  const result = await page.evaluate(async payload => {
    const response = await fetch(payload.admin + '/wp-json/tablepress/v1/table/' + payload.table, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'X-WP-Nonce': payload.nonce, Accept: 'application/json' },
    });
    let body = {};
    try { body = await response.json(); } catch {}
    return { status: response.status, body };
  }, { admin: ADMIN, table: TABLE, nonce });
  assert.equal(result.status, 200);
  return result.body;
}

function valuesOf(table) {
  return new Map((table.items || []).map(item => [String(item.key), String(item.value ?? '')]));
}

async function liveSmoke(browser, label) {
  for (const [name, width] of [['desktop', 1440], ['mobile', 390]]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    const failures = [];
    page.on('requestfailed', request => {
      const url = request.url();
      if (/^https:\/\/(?:esc\.vn)(?:\/|$)/.test(url)) failures.push({ url, error: request.failure()?.errorText || '' });
    });
    await page.goto(LIVE, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.locator('.search-container').waitFor({ state: 'visible', timeout: 30000 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    assert.equal(await page.locator('.esc-xmas-hat,.esc-xmas-lights,.esc-xmas-pine,.esc-xmas-snow,.esc-xmas-gift').count(), 0,
      'Upcoming schedule must not render seasonal effects before start_at');
    await page.locator('.search-input').fill('h08-test.vn');
    assert.equal(await page.locator('.search-button').isEnabled(), true);
    const gift = page.locator('[data-esc-hot-gift]');
    await gift.waitFor({ state: 'visible', timeout: 30000 });
    await gift.locator('[data-esc-hot-gift-open]').click();
    await page.locator('[data-esc-hot-promotion-popup]').waitFor({ state: 'visible', timeout: 10000 });
    await page.locator('[data-esc-hot-promotion-close]').click();
    assert.equal(failures.length, 0, JSON.stringify(failures));
    await page.screenshot({ path: outDir + '/' + label + '-' + name + '.png', fullPage: false });
    await context.close();
  }
}

async function waitDirectBuild(page) {
  await page.goto(ADMIN + '/wp-admin/admin.php?page=vcs-build-trigger', {
    waitUntil: 'domcontentloaded',
    timeout: 60000,
  });
  await page.waitForFunction(() => window.vcsBuild && window.vcsBuild.nonce, null, { timeout: 20000 });
  const buildNonce = await page.evaluate(() => window.vcsBuild.nonce);
  assert.match(buildNonce || '', /^[a-f0-9]{10}$/);
  const started = Date.now();
  const deadline = started + 10 * 60 * 1000;
  let last = null;
  while (Date.now() < deadline) {
    last = await page.evaluate(async payload => {
      const body = new URLSearchParams({ action: 'vcs_check_build_status', nonce: payload.nonce });
      const response = await fetch(payload.admin + '/wp-admin/admin-ajax.php', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', Accept: 'application/json' },
        body: body.toString(),
      });
      let json = {};
      try { json = await response.json(); } catch {}
      return { status: response.status, json };
    }, { admin: ADMIN, nonce: buildNonce });
    assert.equal(last.status, 200);
    assert.equal(last.json?.success, true, JSON.stringify(last.json));
    const data = last.json.data || {};
    ev.build.last_status = data.status || '';
    ev.build.elapsed_seconds = Math.round((Date.now() - started) / 1000);
    saveEvidence();
    if (data.status === 'success') {
      assert.equal(data.latest_build?.transport, 'direct');
      assert.equal(data.latest_build?.source_sha, ASTRO_SHA);
      assert.equal(data.latest_build?.terminal, true);
      ev.build = {
        status: 'success',
        transport: data.latest_build.transport,
        source_sha: data.latest_build.source_sha,
        source_short: data.latest_build.source_short,
        triggered_by: data.latest_build.triggered_by,
        elapsed_seconds: data.latest_build.elapsed_seconds,
        phase_ms: data.latest_build.phase_ms || {},
      };
      return;
    }
    if (data.status === 'error') {
      throw new Error('Direct production build failed: ' + String(data.message || 'unknown'));
    }
    await sleep(5000);
  }
  throw new Error('Direct production build timed out after 10 minutes');
}

async function verifyReleaseMarker() {
  const response = await fetch(LIVE + 'esc-release.json', { cache: 'no-store' });
  assert.equal(response.status, 200);
  const marker = await response.json();
  assert.equal(marker.branch, 'master');
  assert.equal(marker.commit, ASTRO_SHA);
  assert.equal(marker.target, 'esc.vn');
  ev.checks.release_marker = 'PASS';
}

const browser = await chromium.launch({ headless: true });
let context;
try {
  await liveSmoke(browser, 'pre-release');
  ev.checks.pre_release_live = 'PASS';

  const loginResult = await login(browser);
  context = loginResult.context;
  const page = loginResult.page;

  const initial = await tableRead(page);
  const initialValues = valuesOf(initial);
  assert.equal(initialValues.get('enabled'), 'false', 'H08 requires the pre-release Emergency Off state');
  assert.equal(initialValues.get('timezone'), 'Asia/Ho_Chi_Minh');
  assert.equal(initialValues.get('performance.mobile_animation'), 'false');
  assert.equal(initialValues.get('performance.reduced_motion'), 'true');
  ev.checks.initial_config = 'PASS';

  // Configure the final schedule while Emergency Off remains active. No build
  // is requested until the explicit Emergency Off verification below.
  for (const [key, value] of planned) {
    await saveKey(page, key, value);
  }
  await saveKey(page, 'enabled', 'true');

  let table = await tableRead(page);
  let values = valuesOf(table);
  assert.equal(values.get('enabled'), 'true');
  for (const [key, value] of planned) assert.equal(values.get(key), value);
  ev.checks.schedule_staged = 'PASS';

  // Production Emergency Off test: this transition must queue the existing
  // signed direct VPS worker. It also publishes the latest Astro master while
  // rendering the non-seasonal state, so no preview/test pipeline is invented.
  await saveKey(page, 'enabled', 'false');
  await waitDirectBuild(page);
  ev.checks.emergency_off_build = 'PASS';

  await verifyReleaseMarker();

  // Restore final upcoming schedule. Because start_at is in the future, this
  // must not request another build; the scheduled boundary owns activation.
  await saveKey(page, 'enabled', 'true');
  table = await tableRead(page);
  values = valuesOf(table);
  assert.equal(values.get('enabled'), 'true');
  for (const [key, value] of planned) assert.equal(values.get(key), value);
  assert.equal(values.get('effects.snowfall'), 'false');
  ev.checks.final_schedule_readback = 'PASS';

  await liveSmoke(browser, 'post-release');
  ev.checks.post_release_live = 'PASS';
  ev.status = 'H08_RELEASE_PASS';
  saveEvidence();
} catch (error) {
  ev.status = 'H08_RELEASE_FAIL';
  ev.error = String(error?.stack || error).slice(0, 2500);
  ev.cleanup_remaining = ev.changed.length > 0 ? 1 : 0;
  saveEvidence();
  process.exitCode = 1;
} finally {
  if (context) await context.close();
  await browser.close();
  console.log('SEASONAL_H08_RELEASE ' + JSON.stringify(ev));
}
