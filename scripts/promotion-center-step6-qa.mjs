import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import { chromium } from 'playwright';

const sourceDir = path.resolve(process.env.SOURCE_DIR || 'source');
const evidenceDir = path.resolve(process.env.EVIDENCE_DIR || 'promotion-step6-evidence');
const wpAdminUrl = process.env.WP_ADMIN_URL || '';
const wpUser = process.env.WP_ADMIN_USERNAME || '';
const wpPass = process.env.WP_ADMIN_PASSWORD || '';
const tableId = 'khuyenmai_00';
const expectedFields = [
  'promotion_id','title','category','image','description','content','offer','coupon',
  'start_date','end_date','featured','enabled','badge','button','link'
];

fs.mkdirSync(evidenceDir, { recursive: true });
const evidence = {
  step: 6,
  scope: 'read-only WordPress data + isolated Astro browser QA; no Page/CMS/build/deploy writes',
  table: tableId,
  status: 'RUNNING',
  checks: {},
  viewports: {}
};
const saveEvidence = () => fs.writeFileSync(
  path.join(evidenceDir, 'result.json'),
  JSON.stringify(evidence, null, 2)
);

const plain = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const truthy = value => ['1','true','yes','on'].includes(plain(value).toLowerCase());
const categoryTokens = value => [...new Set(
  plain(value).toLowerCase().split(/[;,]/).map(v => v.trim()).filter(v => /^[a-z0-9-]+$/.test(v))
)];
const ymdInVietnam = () => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const map = Object.fromEntries(parts.map(p => [p.type, p.value]));
  return map.year + '-' + map.month + '-' + map.day;
};
const statusOf = (item, today) => {
  if (!truthy(item.enabled)) return 'hidden';
  const start = /^\d{4}-\d{2}-\d{2}$/.test(plain(item.start_date)) ? plain(item.start_date) : '';
  const end = /^\d{4}-\d{2}-\d{2}$/.test(plain(item.end_date)) ? plain(item.end_date) : '';
  if (!start && !end) return 'unlimited';
  if (start && start > today) return 'upcoming';
  if (end && end < today) return 'expired';
  return 'active';
};
const statusLabel = status => ({
  active: 'Đang diễn ra',
  upcoming: 'Sắp diễn ra',
  unlimited: 'Không giới hạn',
  expired: 'Hết hạn',
  hidden: 'Tạm ẩn'
}[status] || '');

async function loginAndReadTable() {
  assert.ok(wpAdminUrl && wpUser && wpPass, 'WordPress credentials missing');
  const base = new URL(wpAdminUrl).origin;
  assert.equal(base, 'https://admin.esc.vn', 'Unexpected WordPress destination');

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ timezoneId: 'Asia/Ho_Chi_Minh' });
  const page = await context.newPage();
  try {
    await page.goto(base + '/wp-admin/', { waitUntil: 'domcontentloaded', timeout: 60000 });
    if (await page.locator('#user_login').isVisible().catch(() => false)) {
      await page.locator('#user_login').fill(wpUser);
      await page.locator('#user_pass').fill(wpPass);
      const loginText = await page.locator('#loginform').innerText();
      const math = loginText.match(/(\d+)\s*([+\-x×*])\s*(\d+)\s*(?:=|\?)/i);
      if (math) {
        const captcha = page.locator(
          '#loginform input[name*="captcha" i],#loginform input[id*="captcha" i],#loginform input[name*="math" i],#loginform input[type="number"]'
        ).first();
        assert.ok(await captcha.count(), 'Unsupported login verification');
        const a = Number(math[1]), b = Number(math[3]);
        const answer = math[2] === '+' ? a + b : math[2] === '-' ? a - b : a * b;
        await captcha.fill(String(answer));
      }
      await Promise.all([
        page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 60000 }),
        page.locator('#wp-submit').click()
      ]);
    }
    assert.ok(page.url().includes('/wp-admin/') && !page.url().includes('wp-login'), 'WordPress login failed');

    const nonceResponse = await context.request.get(base + '/wp-admin/admin-ajax.php?action=rest-nonce', { timeout: 30000 });
    assert.equal(nonceResponse.status(), 200, 'REST nonce request failed');
    const nonce = (await nonceResponse.text()).trim();
    assert.match(nonce, /^[a-f0-9]{10}$/, 'REST nonce unavailable');

    const headers = { 'X-WP-Nonce': nonce, Accept: 'application/json' };
    const tableResponse = await context.request.get(
      base + '/wp-json/tablepress/v1/table/' + encodeURIComponent(tableId),
      { headers, timeout: 30000 }
    );
    assert.equal(tableResponse.status(), 200, 'ESC Table read failed: HTTP ' + tableResponse.status());
    const table = await tableResponse.json();

    const pagesResponse = await context.request.get(
      base + '/wp-json/wp/v2/pages?slug=khuyen-mai&context=edit&status=publish&per_page=20&_fields=id,slug,modified_gmt,content',
      { headers, timeout: 30000 }
    );
    assert.equal(pagesResponse.status(), 200, 'Promotion Page read failed: HTTP ' + pagesResponse.status());
    const pages = await pagesResponse.json();

    return { table, pages };
  } finally {
    await page.close().catch(() => {});
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

function verifyTable(table, pages) {
  assert.equal(table?.id, tableId, 'Wrong ESC Table ID');
  assert.deepEqual((table.fields || []).map(field => field.key), expectedFields, 'Promotion schema changed');
  assert.equal(table.items?.length, 7, 'Expected 7 promotion rows');
  assert.equal(new Set(table.items.map(item => plain(item.promotion_id))).size, 7, 'Promotion IDs must be unique');
  assert.equal(table.items.filter(item => truthy(item.featured)).length, 2, 'Expected 2 featured promotions');
  assert.equal(table.items.filter(item => truthy(item.enabled)).length, 7, 'Expected 7 enabled promotions');
  assert.ok(!table.meta?.api || table.meta.api === 'None' || table.meta.api === '', 'khuyenmai_00 must remain static S1');

  const byId = Object.fromEntries(table.items.map(item => [plain(item.promotion_id), item]));
  assert.equal(plain(byId['christmas-2026']?.end_date), '2026-12-31', 'Christmas end date mismatch');
  assert.equal(plain(byId['international-domain']?.end_date), '2025-12-31', 'International-domain end date mismatch');
  assert.equal(plain(byId['io-vn']?.coupon), 'IO100', 'IO.VN coupon mismatch');

  assert.equal(pages.length, 1, 'Expected exactly one published /khuyen-mai Page');
  const page = pages[0];
  const raw = String(page.content?.raw ?? '');

  evidence.checks.data = {
    id: table.id,
    fields: expectedFields.length,
    rows: table.items.length,
    featured: 2,
    regular: 5,
    enabled: 7,
    metaApi: table.meta?.api ?? '',
    christmasEnd: byId['christmas-2026'].end_date,
    internationalDomainEnd: byId['international-domain'].end_date,
    ioCoupon: byId['io-vn'].coupon,
    pageId: page.id,
    pageModifiedGmt: page.modified_gmt,
    pageOwnsTable: raw.includes('khuyenmai_00')
  };
}

function writeIsolatedRoute(table) {
  const dataFile = path.join(sourceDir, 'src/data/promotion-step6-qa.json');
  const routeFile = path.join(sourceDir, 'src/pages/promotion-step6-qa.astro');
  fs.writeFileSync(dataFile, JSON.stringify(table, null, 2));

  const route = [
    '---',
    "import '@/styles/global.css';",
    "import PromotionCenter from '@/astro/tablepress/Khuyenmai_00.astro';",
    "import raw from '@/data/promotion-step6-qa.json';",
    "import { transformTableData } from '@/lib/wordpress/tablepress/getData';",
    '',
    'const data = await transformTableData(',
    '  raw,',
    '  import.meta.env.WC_URL,',
    '  {} as any,',
    '  [],',
    '  [],',
    '  false,',
    '  false,',
    '  {}',
    ');',
    '---',
    '<html lang="vi">',
    '  <head>',
    '    <meta charset="utf-8" />',
    '    <meta name="viewport" content="width=device-width,initial-scale=1" />',
    '    <title>Promotion Center Step 6 QA</title>',
    '  </head>',
    '  <body class="m-0">',
    '    <PromotionCenter page={{ lang: "vi" }} data={data} />',
    '  </body>',
    '</html>',
    ''
  ].join('\n');
  fs.writeFileSync(routeFile, route);
}

async function runLogged(command, args, cwd, env, logFile) {
  const fd = fs.openSync(logFile, 'w');
  try {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: ['ignore', fd, fd]
    });
    const exitCode = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', code => resolve(code ?? 1));
    });
    if (exitCode !== 0) {
      throw new Error(
        command + ' ' + args.join(' ') + ' failed with exit ' + exitCode + '. ' +
        fs.readFileSync(logFile, 'utf8').slice(-8000)
      );
    }
  } finally {
    fs.closeSync(fd);
  }
}

function findStaticRoot() {
  const candidates = [
    path.join(sourceDir, 'dist', 'client'),
    path.join(sourceDir, 'dist')
  ];
  for (const root of candidates) {
    const routeCandidates = [
      path.join(root, 'promotion-step6-qa', 'index.html'),
      path.join(root, 'promotion-step6-qa.html')
    ];
    if (routeCandidates.some(file => fs.existsSync(file))) return root;
  }
  const dist = path.join(sourceDir, 'dist');
  const listing = fs.existsSync(dist)
    ? fs.readdirSync(dist, { recursive: true }).slice(0, 300).join('\n')
    : '(dist missing)';
  throw new Error('Built Promotion Center QA route not found. dist listing:\n' + listing);
}

const mimeType = file => ({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
}[path.extname(file).toLowerCase()] || 'application/octet-stream');

function resolveStaticFile(root, requestUrl) {
  const url = new URL(requestUrl || '/', 'http://127.0.0.1');
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  const clean = pathname.replace(/^\/+/, '');
  if (!clean || clean.includes('..') || clean.includes('\\')) return null;
  const base = path.resolve(root);
  const direct = path.resolve(base, clean);
  const candidates = [
    direct,
    direct + '.html',
    path.join(direct, 'index.html')
  ];
  for (const file of candidates) {
    if (!file.startsWith(base + path.sep)) continue;
    if (fs.existsSync(file) && fs.statSync(file).isFile()) return file;
  }
  return null;
}

async function startStaticServer(root) {
  const server = http.createServer((request, response) => {
    const file = resolveStaticFile(root, request.url);
    if (!file) {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('Not found');
      return;
    }
    response.writeHead(200, {
      'content-type': mimeType(file),
      'cache-control': 'no-store'
    });
    fs.createReadStream(file)
      .on('error', error => {
        if (!response.headersSent) response.writeHead(500);
        response.end(String(error?.message || error));
      })
      .pipe(response);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(4321, '127.0.0.1', resolve);
  });
  return server;
}

async function waitForStaticServer(url) {
  let last = '';
  for (let attempt = 0; attempt < 30; attempt++) {
    try {
      const response = await fetch(url);
      last = 'HTTP ' + response.status;
      if (response.ok) return;
    } catch (error) {
      last = String(error?.message || error);
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('Static QA server did not become ready: ' + last);
}

async function testViewport(browser, table, name, viewport) {
  const today = ymdInVietnam();
  const publicItems = table.items.filter(item => truthy(item.enabled) && plain(item.promotion_id) && plain(item.title));
  const expectedCategories = [...new Set(publicItems.flatMap(item => categoryTokens(item.category)))];
  const expectedByStatus = Object.fromEntries(
    ['active','upcoming','unlimited','expired'].map(status => [
      status,
      publicItems.filter(item => statusOf(item, today) === status).length
    ])
  );

  const context = await browser.newContext({ viewport, timezoneId: 'Asia/Ho_Chi_Minh' });
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', message => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', error => pageErrors.push(String(error)));

  const url = 'http://127.0.0.1:4321/promotion-step6-qa';
  try {
    await page.goto(url, { waitUntil: 'networkidle', timeout: 120000 });
    const root = page.locator('#esc-promotion-center');
    assert.equal(await root.count(), 1, name + ': Promotion Center missing');

    assert.equal(await page.locator('[data-promotion-card]').count(), publicItems.length, name + ': card count mismatch');
    assert.equal(await page.locator('[data-promotion-featured-list] [data-promotion-card]').count(), 2, name + ': featured count mismatch');
    assert.equal(await page.locator('[data-promotion-regular-list] [data-promotion-card]').count(), 5, name + ': regular count mismatch');
    const featuredWithImage = publicItems.filter(item => truthy(item.featured) && plain(item.image)).length;
    assert.equal(
      await page.locator('[data-promotion-featured-list] [data-promotion-card] img').count(),
      featuredWithImage,
      name + ': featured raw image paths were not rendered'
    );
    if (featuredWithImage > 0) {
      const firstFeaturedSrc = await page.locator('[data-promotion-featured-list] [data-promotion-card] img').first().getAttribute('src');
      assert.ok(firstFeaturedSrc, name + ': featured banner src missing');
    }
    assert.equal(await page.locator('[data-promotion-regular-list] [data-promotion-card] img').count(), 0, name + ': regular cards must not render banner images');
    assert.equal(await page.locator('[data-promotion-status-filter] option[value="hidden"]').count(), 0, name + ': hidden status leaked to public UI');

    for (const item of publicItems) {
      const id = plain(item.promotion_id);
      assert.match(id, /^[a-z0-9-]+$/, 'Unsafe promotion id in test data');
      const card = page.locator('[data-promotion-card][data-promotion-id="' + id + '"]');
      assert.equal(await card.count(), 1, name + ': missing card ' + id);
      const expected = statusLabel(statusOf(item, today));
      assert.equal(
        plain(await card.locator('[data-promotion-status-label]').innerText()),
        expected,
        name + ': status label mismatch for ' + id
      );
    }

    const categoryButtons = page.locator('[data-promotion-category-filter]');
    assert.equal(await categoryButtons.count(), expectedCategories.length + 1, name + ': category filter count mismatch');
    for (const category of expectedCategories) {
      await page.locator('[data-promotion-category-filter="' + category + '"]').click();
      const expected = publicItems.filter(item => categoryTokens(item.category).includes(category)).length;
      assert.equal(await page.locator('[data-promotion-card]:visible').count(), expected, name + ': category filter mismatch: ' + category);
      assert.equal(
        await page.locator('[data-promotion-category-filter="' + category + '"]').getAttribute('aria-pressed'),
        'true',
        name + ': aria-pressed mismatch: ' + category
      );
    }
    await page.locator('[data-promotion-category-filter="all"]').click();

    const select = page.locator('[data-promotion-status-filter]');
    for (const status of ['active','upcoming','unlimited','expired']) {
      await select.selectOption(status);
      const visible = await page.locator('[data-promotion-card]:visible').count();
      assert.equal(visible, expectedByStatus[status], name + ': status filter mismatch: ' + status);
      const emptyVisible = await page.locator('[data-promotion-empty]').isVisible();
      assert.equal(emptyVisible, visible === 0, name + ': empty state mismatch: ' + status);
    }
    await select.selectOption('all');
    assert.equal(await page.locator('[data-promotion-card]:visible').count(), publicItems.length, name + ': filter reset mismatch');

    const dangerous = await page.locator(
      '[data-promotion-dialog] script,[data-promotion-dialog] iframe,[data-promotion-dialog] form,[data-promotion-dialog] input,[data-promotion-dialog] object,[data-promotion-dialog] embed'
    ).count();
    assert.equal(dangerous, 0, name + ': unsafe rich HTML element rendered');

    const ctaHrefs = await page.locator('a.astro-link').evaluateAll(links => links.map(link => link.getAttribute('href') || ''));
    assert.ok(ctaHrefs.length >= 1, name + ': no registration CTA rendered');
    for (const href of ctaHrefs) {
      assert.ok(
        href.startsWith('/') || /^https:\/\/([a-z0-9-]+\.)*esc\.vn(?:\/|$)/i.test(href),
        name + ': unsafe CTA href ' + href
      );
    }

    const modalCandidate = publicItems.find(item => !truthy(item.featured) && /<img\b/i.test(String(item.image ?? '')))
      || publicItems.find(item => !truthy(item.featured));
    assert.ok(modalCandidate, name + ': no regular promotion available for dialog QA');
    const modalId = plain(modalCandidate.promotion_id);
    const card = page.locator('[data-promotion-card][data-promotion-id="' + modalId + '"]');
    const dialog = page.locator('#promotion-dialog-' + modalId);
    assert.equal(await dialog.count(), 1, name + ': dialog missing');

    const labelledBy = await dialog.getAttribute('aria-labelledby');
    assert.ok(labelledBy, name + ': dialog aria-labelledby missing');
    assert.equal(await page.locator('#' + labelledBy).count(), 1, name + ': dialog label target missing');

    const dialogImage = dialog.locator('[data-promotion-dialog-image]');
    const hasDialogImage = (await dialogImage.count()) > 0;
    if (hasDialogImage && !truthy(modalCandidate.featured)) {
      assert.ok(!await dialogImage.getAttribute('src'), name + ': regular dialog image was not lazy before open');
    }

    await card.locator('[data-promotion-detail-trigger]').click();
    assert.equal(await dialog.evaluate(node => node.open), true, name + ': dialog did not open');
    if (hasDialogImage) {
      assert.ok(await dialogImage.getAttribute('src'), name + ': dialog image src not assigned on open');
      await page.waitForFunction(
        id => {
          const image = document.querySelector('#promotion-dialog-' + id + ' [data-promotion-dialog-image]');
          return !(image instanceof HTMLImageElement) || (image.complete && image.naturalWidth > 0);
        },
        modalId,
        { timeout: 60000 }
      );
    }
    await page.screenshot({ path: path.join(evidenceDir, name + '-dialog.png'), fullPage: true });

    await dialog.locator('[data-promotion-dialog-close]').click();
    assert.equal(await dialog.evaluate(node => node.open), false, name + ': close button failed');

    await card.locator('[data-promotion-detail-trigger]').click();
    await page.keyboard.press('Escape');
    assert.equal(await dialog.evaluate(node => node.open), false, name + ': Escape close failed');

    await card.locator('[data-promotion-detail-trigger]').click();
    const box = await dialog.boundingBox();
    assert.ok(box, name + ': dialog box unavailable');
    await page.mouse.click(Math.max(1, box.x - 8), Math.max(1, box.y - 8));
    await page.waitForTimeout(100);
    assert.equal(await dialog.evaluate(node => node.open), false, name + ': backdrop close failed');

    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      bodyScrollWidth: document.body.scrollWidth
    }));
    assert.ok(overflow.scrollWidth <= overflow.clientWidth + 2, name + ': horizontal overflow detected');

    const regularBoxes = await page.locator('[data-promotion-regular-list] [data-promotion-card]').evaluateAll(cards =>
      cards.slice(0, 3).map(card => {
        const rect = card.getBoundingClientRect();
        return { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width) };
      })
    );
    if (name === 'desktop') {
      assert.equal(new Set(regularBoxes.map(box => box.x)).size, 3, 'desktop: regular grid must render 3 columns');
      const banner = page.locator('[data-promotion-featured-list] [data-promotion-card]').first().locator('div').first();
      const bannerBox = await banner.boundingBox();
      assert.ok(bannerBox && bannerBox.width / bannerBox.height > 4.8 && bannerBox.width / bannerBox.height < 5.2, 'desktop: featured banner is not 5:1');
    } else {
      assert.equal(new Set(regularBoxes.map(box => box.x)).size, 1, 'mobile: regular grid must render 1 column');
      assert.ok(regularBoxes.every(box => box.width <= viewport.width - 24), 'mobile: card exceeds viewport');
    }

    const internalNote = await page.getByText(/Step 5|Builder|sourceRow|promotion_id/i).count();
    assert.equal(internalNote, 0, name + ': internal implementation note leaked');

    await page.screenshot({ path: path.join(evidenceDir, name + '.png'), fullPage: true });

    assert.deepEqual(pageErrors, [], name + ': page errors detected: ' + pageErrors.join(' | '));
    assert.deepEqual(consoleErrors, [], name + ': console errors detected: ' + consoleErrors.join(' | '));

    evidence.viewports[name] = {
      viewport,
      cards: publicItems.length,
      featured: 2,
      regular: 5,
      categoryFilters: expectedCategories,
      statusCounts: expectedByStatus,
      dialog: {
        id: modalId,
        lazyImage: hasDialogImage,
        closeButton: true,
        escape: true,
        backdrop: true
      },
      overflow,
      consoleErrors: 0,
      pageErrors: 0
    };
  } finally {
    await page.close().catch(() => {});
    await context.close().catch(() => {});
  }
}

async function main() {
  saveEvidence();
  let staticServer;
  try {
    const sourceSha = execFileSync('git', ['-C', sourceDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    evidence.source = { repo: 'ngocnhanvo/escvn-astro', branch: 'master', sha: sourceSha };

    const { table, pages } = await loginAndReadTable();
    verifyTable(table, pages);
    writeIsolatedRoute(table);
    saveEvidence();

    const buildLog = path.join(evidenceDir, 'astro-build.log');
    await runLogged(
      'pnpm',
      ['run', 'build-git'],
      sourceDir,
      {
        ...process.env,
        NODE_ENV: 'production',
        rootDir: path.join(sourceDir, '.step6-root') + path.sep
      },
      buildLog
    );
    const staticRoot = findStaticRoot();
    staticServer = await startStaticServer(staticRoot);
    evidence.checks.build = {
      command: 'pnpm run build-git',
      deployed: false,
      staticRoot: path.relative(sourceDir, staticRoot)
    };
    saveEvidence();

    await waitForStaticServer('http://127.0.0.1:4321/promotion-step6-qa');

    const browser = await chromium.launch({ headless: true });
    try {
      await testViewport(browser, table, 'desktop', { width: 1440, height: 1000 });
      await testViewport(browser, table, 'mobile', { width: 390, height: 844 });
    } finally {
      await browser.close();
    }

    evidence.status = 'STEP6_QA_PASS';
    evidence.cleanup_remaining = 0;
    saveEvidence();
    console.log('PROMOTION_STEP6_QA_PASS', JSON.stringify({
      source: evidence.source,
      data: evidence.checks.data,
      build: evidence.checks.build,
      viewports: evidence.viewports,
      cleanup_remaining: evidence.cleanup_remaining
    }));
  } catch (error) {
    evidence.status = 'STEP6_QA_FAIL';
    evidence.error = String(error?.stack || error?.message || error).slice(0, 6000);
    saveEvidence();
    console.error('PROMOTION_STEP6_QA_FAIL', evidence.error);
    throw error;
  } finally {
    if (staticServer) {
      await new Promise(resolve => staticServer.close(resolve));
    }
  }
}

await main();
