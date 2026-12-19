import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

const ADMIN = 'https://admin.esc.vn';
const LIVE = 'https://esc.vn/';
const BASELINE = process.env.H07_BASELINE_URL || 'http://127.0.0.1:4173/';
const ACTIVE = process.env.H07_ACTIVE_URL || 'http://127.0.0.1:4174/';
const PAGE_ID = 248;
const TABLE = 'seasonal_theme_00';
const outDir = 'seasonal-h07-evidence';
mkdirSync(outDir, { recursive: true });

const ev = {
  scope: 'H07 read-only browser QA; no CMS write and no production deploy',
  checks: {},
  errors: [],
  firstPartyFailures: [],
};

function save() {
  writeFileSync(outDir + '/browser.json', JSON.stringify(ev, null, 2));
}

function wire(page, label) {
  page.on('pageerror', error => {
    ev.errors.push({ label, kind: 'pageerror', text: String(error.message || error).slice(0, 300) });
  });
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (/seasonal|christmas|xmas/i.test(text)) {
      ev.errors.push({ label, kind: 'seasonal-console', text: text.slice(0, 300) });
    }
  });
  page.on('requestfailed', request => {
    const url = request.url();
    if (/^(https?:\/\/(?:127\.0\.0\.1(?::\d+)?|esc\.vn|admin\.esc\.vn))(?:\/|$)/.test(url)) {
      ev.firstPartyFailures.push({
        label,
        url: url.slice(0, 240),
        error: request.failure()?.errorText || 'requestfailed',
      });
    }
  });
}

async function loginAdmin(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  wire(page, 'builder');
  await page.goto(ADMIN + '/wp-admin/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  if (await page.locator('#user_login').isVisible().catch(() => false)) {
    assert.ok(process.env.WP_ADMIN_USERNAME && process.env.WP_ADMIN_PASSWORD, 'WP secrets missing');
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
    const r = await fetch(admin + '/wp-admin/admin-ajax.php?action=rest-nonce', {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'text/plain' },
    });
    return { status: r.status, text: (await r.text()).trim() };
  }, ADMIN);
  assert.equal(result.status, 200);
  assert.match(result.text, /^[a-f0-9]{10}$/);
  return result.text;
}

async function builderReadOnly(browser) {
  const { context, page } = await loginAdmin(browser);
  try {
    await page.goto(ADMIN + '/wp-admin/edit.php?post_type=page&page=esc-visual-builder&esc_vb_page=' + PAGE_ID, {
      waitUntil: 'domcontentloaded',
      timeout: 60000,
    });
    const iframe = page.locator('#esc-vb-frame');
    await iframe.waitFor({ state: 'attached', timeout: 20000 });
    const src = await iframe.getAttribute('src');
    assert.ok(src, 'Builder preview iframe missing');
    const preview = new URL(src, 'https://esc.vn');
    const ticket = preview.searchParams.get('ticket');
    assert.match(ticket || '', /^[a-f0-9]{64}$/);

    const iframeHandle = await iframe.elementHandle();
    const previewFrame = await iframeHandle?.contentFrame();
    assert.ok(previewFrame, 'Builder preview frame missing');
    await previewFrame.waitForLoadState('domcontentloaded', { timeout: 60000 });
    assert.equal(new URL(previewFrame.url()).pathname, '/esc-builder/preview/' + PAGE_ID);
    ev.checks.QA02_builder_preview = 'PASS';

    const nonce = await getNonce(page);
    const result = await page.evaluate(async ({ admin, pageId, ticketValue, tableId, nonceValue }) => {
      const r = await fetch(admin + '/wp-json/esc-builder/v1/editable-text', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: {
          'X-WP-Nonce': nonceValue,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ page_id: pageId, ticket: ticketValue, table_id: tableId }),
      });
      let body = {};
      try { body = await r.json(); } catch {}
      return { status: r.status, body };
    }, { admin: ADMIN, pageId: PAGE_ID, ticketValue: ticket, tableId: TABLE, nonceValue: nonce });

    assert.equal(result.status, 200);
    assert.equal(result.body.table_id, TABLE);
    assert.ok(Array.isArray(result.body.rows));
    assert.equal(result.body.rows.length, 17);
    const byKey = new Map(result.body.rows.map(row => [row.key, row]));
    assert.equal(byKey.get('enabled')?.title, 'false');
    assert.equal(byKey.get('schema_version')?.editable, false);
    assert.equal(byKey.get('timezone')?.editable, false);
    assert.equal(byKey.get('performance.mobile_animation')?.editable, false);
    assert.equal(byKey.get('performance.reduced_motion')?.editable, false);
    assert.equal(result.body.rows.filter(row => row.editable === true).length, 13);
    assert.match(result.body.version || '', /^[a-f0-9]{64}$/);
    ev.checks.QA03_builder_readonly = 'PASS';
    ev.checks.QA04_source_mapping = 'PASS: 17 rows / 13 editable / enabled=false';
    await page.screenshot({ path: outDir + '/builder-admin.png', fullPage: true });
  } finally {
    await context.close();
  }
}

async function box(page, selector) {
  const target = page.locator(selector).first();
  await target.waitFor({ state: 'attached', timeout: 30000 });
  return target.boundingBox();
}

async function layoutSnapshot(page) {
  const selectors = ['#main-header', '[data-tablepress-preview="home_00"]', '.search-container', '[data-esc-hot-gift]'];
  const result = {};
  for (const selector of selectors) result[selector] = await box(page, selector);
  return result;
}

function assertLayoutSame(before, after) {
  for (const key of Object.keys(before)) {
    const a = before[key], b = after[key];
    assert.ok(a && b, 'Missing layout box: ' + key);
    for (const prop of ['x', 'y', 'width', 'height']) {
      const delta = Math.abs(a[prop] - b[prop]);
      assert.ok(delta <= 0.75, key + ' ' + prop + ' changed by ' + delta);
    }
  }
}

async function publicSmoke(browser) {
  for (const [name, width] of [['desktop', 1440], ['mobile', 390]]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    wire(page, 'live-' + name);
    await page.goto(LIVE, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.locator('.search-container').waitFor({ state: 'visible', timeout: 30000 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    await page.locator('.search-input').fill('h07-test.vn');
    assert.equal(await page.locator('.search-button').isEnabled(), true);
    const gift = page.locator('[data-esc-hot-gift]');
    await gift.waitFor({ state: 'visible', timeout: 30000 });
    await gift.locator('[data-esc-hot-gift-open]').click();
    const dialog = page.locator('[data-esc-hot-promotion-popup]');
    await dialog.waitFor({ state: 'visible', timeout: 10000 });
    const visibleItems = await page.locator('[data-esc-hot-item]:visible').count();
    assert.ok(visibleItems >= 1 && visibleItems <= 3);
    await page.locator('[data-esc-hot-promotion-close]').click();
    await page.screenshot({ path: outDir + '/live-' + name + '.png', fullPage: false });
    await context.close();
  }
  ev.checks.QA08_domain_search = 'PASS';
  ev.checks.QA09_promotion_popup = 'PASS';
  ev.checks.QA10_live_responsive = 'PASS';
}

async function compareLocal(browser) {
  const baselineContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const baselinePage = await baselineContext.newPage();
  wire(baselinePage, 'baseline');
  await baselinePage.goto(BASELINE, { waitUntil: 'networkidle', timeout: 90000 });
  const baselineLayout = await layoutSnapshot(baselinePage);
  assert.equal(await baselinePage.locator('.esc-xmas-hat,.esc-xmas-lights,.esc-xmas-pine,.esc-xmas-snow,.esc-xmas-gift').count(), 0);
  await baselinePage.screenshot({ path: outDir + '/baseline-desktop.png', fullPage: false });

  const activeContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference' });
  const activePage = await activeContext.newPage();
  wire(activePage, 'active-desktop');
  const activeRequests = [];
  activePage.on('request', r => activeRequests.push(r.url()));
  await activePage.goto(ACTIVE, { waitUntil: 'networkidle', timeout: 90000 });
  const activeLayout = await layoutSnapshot(activePage);
  assertLayoutSame(baselineLayout, activeLayout);
  assert.equal(await activePage.locator('.esc-xmas-hat').count(), 1);
  assert.equal(await activePage.locator('.esc-xmas-lights').count(), 1);
  assert.equal(await activePage.locator('.esc-xmas-pine').count(), 1);
  assert.equal(await activePage.locator('.esc-xmas-gift').count(), 1);
  assert.equal(await activePage.locator('.esc-xmas-snow').count(), 1);
  assert.equal(await activePage.locator('.esc-xmas-snow').isVisible(), true);
  assert.equal(activeRequests.some(url => /seasonal|christmas|xmas/i.test(url)), false);
  assert.equal(await activePage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
  await activePage.screenshot({ path: outDir + '/active-desktop.png', fullPage: false });
  await activeContext.close();

  const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const mobilePage = await mobileContext.newPage();
  wire(mobilePage, 'active-mobile');
  await mobilePage.goto(ACTIVE, { waitUntil: 'networkidle', timeout: 90000 });
  assert.equal(await mobilePage.locator('.esc-xmas-hat').count(), 1);
  assert.equal(await mobilePage.locator('.esc-xmas-lights').count(), 1);
  assert.equal(await mobilePage.locator('.esc-xmas-pine').count(), 1);
  assert.equal(await mobilePage.locator('.esc-xmas-gift').count(), 1);
  assert.equal(await mobilePage.locator('.esc-xmas-snow').isVisible(), false);
  assert.equal(await mobilePage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
  await mobilePage.screenshot({ path: outDir + '/active-mobile.png', fullPage: false });
  await mobileContext.close();

  const reducedContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const reducedPage = await reducedContext.newPage();
  wire(reducedPage, 'active-reduced-motion');
  await reducedPage.goto(ACTIVE, { waitUntil: 'networkidle', timeout: 90000 });
  assert.equal(await reducedPage.locator('.esc-xmas-snow').count(), 1);
  assert.equal(await reducedPage.locator('.esc-xmas-snow').isVisible(), false);
  await reducedContext.close();

  await baselineContext.close();
  ev.checks.QA05_desktop_effects = 'PASS';
  ev.checks.QA06_mobile_static = 'PASS';
  ev.checks.QA07_reduced_motion = 'PASS';
  ev.checks.QA15_zero_seasonal_requests = 'PASS';
  ev.checks.QA16_layout_geometry = 'PASS';
}

const browser = await chromium.launch({ headless: true });
try {
  await builderReadOnly(browser);
  await publicSmoke(browser);
  await compareLocal(browser);
  assert.equal(ev.errors.filter(x => x.kind === 'pageerror' || x.kind === 'seasonal-console').length, 0, JSON.stringify(ev.errors));
  assert.equal(ev.firstPartyFailures.length, 0, JSON.stringify(ev.firstPartyFailures));
  ev.checks.QA17_console_network = 'PASS';
  ev.status = 'H07_BROWSER_PASS';
} catch (error) {
  ev.status = 'H07_BROWSER_FAIL';
  ev.failure = String(error?.stack || error).slice(0, 2000);
  process.exitCode = 1;
} finally {
  save();
  console.log('SEASONAL_H07_BROWSER ' + JSON.stringify(ev));
  await browser.close();
}
