import { strict as assert } from 'node:assert';
import { chromium } from 'playwright';

const base = 'https://esc.vn';
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const catalogGlob = '**/data/cms-products.json?fresh=*';

try {
  const checkSnapshot = await fetch(base + '/data/cms-products.json?liveqa=' + Date.now(), {
    headers: { Accept: 'application/json' }, cache: 'no-store',
  });
  assert.equal(checkSnapshot.status, 200, 'Public Product JSON must return HTTP 200');
  const raw = await checkSnapshot.json();
  assert(Array.isArray(raw) && raw.length > 0, 'Published Product JSON must contain products');
  console.log('ESC_PRODUCT_LIVE_JSON=PASS count=' + raw.length);

  for (const entry of [
    {route:'/san-pham',language:'vi'},
    {route:'/products',language:'en'},
  ]) {
    const page = await browser.newPage();
    page.setDefaultTimeout(25000);
    let freshRequests = 0;
    page.on('request', request => {
      const url = new URL(request.url());
      if (url.pathname === '/data/cms-products.json' && url.searchParams.has('fresh')) {
        freshRequests += 1;
      }
    });
    const document = await page.goto(base + entry.route, {
      waitUntil: 'domcontentloaded', timeout: 45000,
    });
    assert.equal(document?.status(), 200, entry.route + ': HTML must return HTTP 200');
    const main = page.locator('#main-content');
    assert.equal(await main.getAttribute('data-product-source'), 'public-json');
    assert.equal(await main.getAttribute('data-language'), entry.language);
    assert.equal(await main.getAttribute('data-products'), null, 'Static HTML must not embed old Woo JSON');

    await page.locator('#product-load-status').waitFor({state:'hidden',timeout:45000});
    let rendered = await page.locator('#product-grid > div').count();
    assert(rendered > 0, entry.route + ': expected rendered Product cards');
    assert(freshRequests > 0, entry.route + ': browser did not fetch fresh Product JSON');
    const showing = await page.locator('#showing-count').innerText();
    assert(showing.includes('/ ' + raw.length), entry.route + ': Product total differs from published JSON');
    console.log('ESC_PRODUCT_LIVE_ROUTE=PASS route=' + entry.route +
      ' cards=' + rendered + ' fresh_requests=' + freshRequests);

    const dropdownTrigger = page.locator('#dropdown-trigger');
    if (await dropdownTrigger.isVisible()) {
      await dropdownTrigger.click();
      const first = page.locator('#dropdown-menu .category-option').nth(1);
      assert(await first.count() > 0, 'Expected at least one Product category');
      await first.click();
      rendered = await page.locator('#product-grid > div').count();
      assert(rendered > 0, 'Selected category should contain products');
      assert((await page.locator('#dropdown-label').innerText()).trim().length > 0);
      await dropdownTrigger.click();
      await page.locator('#dropdown-menu .category-option').first().click();
      console.log('ESC_PRODUCT_LIVE_CATEGORY=PASS route=' + entry.route);
    }

    const title = await page.locator('#product-grid > div h2').first().innerText();
    await page.locator('#search-input').fill(title.slice(0, Math.min(8, title.length)));
    await page.waitForTimeout(400);
    assert((await page.locator('#product-grid > div').count()) > 0,
      'Search should find an existing product');
    await page.locator('#search-input').fill('');
    await page.waitForTimeout(400);
    console.log('ESC_PRODUCT_LIVE_SEARCH=PASS route=' + entry.route);

    await page.route(catalogGlob, route => route.fulfill({
      status:503, contentType:'application/json', body:'{"error":"read-only-test"}',
    }));
    await page.reload({waitUntil:'domcontentloaded'});
    await page.locator('#product-retry-wrapper').waitFor({state:'visible',timeout:45000});
    assert.equal(await page.locator('#product-grid > div').count(),0,
      'Failed JSON must not leave stale Product cards');
    await page.unroute(catalogGlob);
    await page.locator('#product-retry').click();
    await page.locator('#product-load-status').waitFor({state:'hidden',timeout:45000});
    assert((await page.locator('#product-grid > div').count()) > 0,
      'Retry must recover directly from live JSON');
    console.log('ESC_PRODUCT_LIVE_RETRY=PASS route=' + entry.route);
    await page.close();
  }
  console.log('ESC_PRODUCT_CATALOG_LIVE_QA=PASS');
} finally {
  await browser.close();
}
