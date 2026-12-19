import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

const HOST = 'https://admin.esc.vn';
const TABLE = 'seasonal_theme_00';
const EXPECTED = '[table id=seasonal_theme_00 /]';
const ev = {
  scope: 'Bind seasonal_theme_00 to canonical VI Home Page 248 using native Insert Code',
  changed: 0,
  temporary_created: 0,
  cleanup_remaining: 0,
  checks: {},
};

mkdirSync('seasonal-owner-evidence', { recursive: true });
const save = () => writeFileSync('seasonal-owner-evidence/result.json', JSON.stringify(ev, null, 2));
const lf = (s) => String(s ?? '').replace(/\r\n?/g, '\n');
const count = (s, token) => String(s ?? '').split(token).length - 1;

const browser = await chromium.launch({ headless: true });
try {
  const { WP_ADMIN_URL, WP_ADMIN_USERNAME, WP_ADMIN_PASSWORD } = process.env;
  assert.ok(WP_ADMIN_URL && WP_ADMIN_USERNAME && WP_ADMIN_PASSWORD, 'Missing WordPress credentials');
  assert.equal(new URL(WP_ADMIN_URL.includes('://') ? WP_ADMIN_URL : 'https://' + WP_ADMIN_URL).origin, HOST);

  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(HOST + '/wp-admin/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  if (await page.locator('#user_login').isVisible().catch(() => false)) {
    await page.locator('#user_login').fill(WP_ADMIN_USERNAME);
    await page.locator('#user_pass').fill(WP_ADMIN_PASSWORD);
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 60000 }),
      page.locator('#wp-submit').click(),
    ]);
  }
  assert.ok(new URL(page.url()).pathname.startsWith('/wp-admin/'), 'Authentication incomplete');

  const nonceResponse = await context.request.get(HOST + '/wp-admin/admin-ajax.php?action=rest-nonce');
  assert.equal(nonceResponse.status(), 200);
  const nonce = (await nonceResponse.text()).trim();
  assert.match(nonce, /^[a-f0-9]{10}$/);

  async function get(pathname) {
    const response = await context.request.get(HOST + pathname, {
      headers: { 'X-WP-Nonce': nonce, Accept: 'application/json' },
      maxRedirects: 0,
      timeout: 30000,
    });
    assert.equal(response.status(), 200, 'GET failed: ' + pathname + ' HTTP ' + response.status());
    return { body: await response.json(), pages: Number(response.headers()['x-wp-totalpages'] || 1) };
  }

  const table = (await get('/wp-json/tablepress/v1/table/' + TABLE)).body;
  assert.equal(table.id, TABLE);
  assert.equal(table.items.find((row) => row.key === 'enabled')?.value, 'false', 'Seasonal table must stay disabled');

  const inventory = [];
  let pageNumber = 1;
  while (true) {
    const result = await get('/wp-json/wp/v2/pages?context=edit&status=publish&per_page=100&page=' + pageNumber + '&_fields=id,slug,status,title,acf,content,modified');
    inventory.push(...result.body);
    if (pageNumber >= result.pages) break;
    pageNumber += 1;
    assert.ok(pageNumber <= 50, 'Page inventory too large');
  }

  const language = (record) => record.acf?.product_lang?.value || record.acf?.product_lang || 'vi';
  const homes = inventory.filter((record) => record.acf?.key === 'home' && language(record) === 'vi' && !record.acf?.origin_page_id);
  assert.equal(homes.length, 1, 'Canonical VI home must be unique');
  const owner = homes[0];
  assert.equal(owner.id, 248);
  ev.ownerPageId = owner.id;
  ev.ownerSlug = owner.slug;

  const references = inventory.filter((record) => String(record.content?.raw ?? '').includes(TABLE));
  assert.ok(references.every((record) => record.id === owner.id), 'Another Page already owns seasonal_theme_00');

  const readOwner = async () => (await get('/wp-json/wp/v2/pages/248?context=edit')).body;
  const original = await readOwner();
  const raw = original.content.raw;
  assert.equal(original.status, 'publish');
  assert.equal(original.acf.key, 'home');
  assert.equal(language(original), 'vi');

  if (raw.includes(TABLE)) {
    assert.equal(count(raw, EXPECTED), 1, 'Existing seasonal shortcode is not unique');
    ev.checks.nativeInsert = 'ALREADY_BOUND';
    ev.skipped_unchanged = 1;
  } else {
    await page.goto(HOST + '/wp-admin/post.php?post=248&action=edit', { waitUntil: 'domcontentloaded', timeout: 60000 });
    assert.equal(await page.locator('input[name=post_ID]').inputValue(), '248');

    const textarea = page.locator('#content');
    await textarea.waitFor({ state: 'attached', timeout: 15000 });
    const editorSource = await textarea.inputValue();
    ev.checks.editorSourceLength = editorSource.length;
    ev.checks.restSourceLength = raw.length;

    const available = await page.evaluate(() => typeof window.tablepress_open_shortcode_thickbox === 'function');
    assert.equal(available, true, 'Native ESC Table Insert Code tool unavailable');

    // Capture the exact payload produced by the official Insert Code picker.
    // We keep WordPress' native picker/button flow, but avoid TinyMCE selection
    // APIs because this Page's editor preview leaves TinyMCE without a valid range.
    await page.evaluate(() => {
      window.wpActiveEditor = 'content';
      window.__escSeasonalOriginalSendToEditor = window.send_to_editor;
      window.__escSeasonalPickerPayload = '';
      window.send_to_editor = function (html) {
        const payload = String(html ?? '');
        window.__escSeasonalPickerPayload = payload;
        const element = document.getElementById('content');
        const at = element.value.length;
        element.setRangeText(payload, at, at, 'end');
        element.dispatchEvent(new Event('input', { bubbles: true }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
        window.tb_remove?.();
      };
      window.tablepress_open_shortcode_thickbox();
    });

    const frame = page.locator('#TB_iframeContent');
    await frame.waitFor({ state: 'visible', timeout: 15000 });
    const source = await frame.getAttribute('src');
    assert.ok(source, 'Insert Code iframe URL missing');
    const filtered = new URL(source, HOST);
    assert.equal(filtered.origin, HOST);
    filtered.searchParams.set('s', TABLE);
    await frame.evaluate((element, url) => { element.src = url; }, filtered.toString());

    const picker = page.frameLocator('#TB_iframeContent').locator('.insert-shortcode[title="[table id=seasonal_theme_00 /]"]').first();
    await picker.waitFor({ state: 'visible', timeout: 20000 });
    await picker.click();

    await page.waitForFunction(() =>
      String(window.__escSeasonalPickerPayload || '').includes('seasonal_theme_00'),
      undefined,
      { timeout: 15000 },
    );

    const pickerPayload = await page.evaluate(() => {
      const payload = String(window.__escSeasonalPickerPayload || '');
      const original = window.__escSeasonalOriginalSendToEditor;
      if (typeof original === 'function') window.send_to_editor = original;
      delete window.__escSeasonalOriginalSendToEditor;
      delete window.__escSeasonalPickerPayload;
      window.tb_remove?.();
      return payload;
    });

    const tokens = pickerPayload.match(/\[table\s+id=seasonal_theme_00\s*\/\]/gi) || [];
    assert.equal(tokens.length, 1, 'Insert Code did not generate one unique seasonal shortcode');
    const pickerToken = tokens[0];
    assert.equal(pickerToken.toLowerCase(), EXPECTED.toLowerCase());
    ev.checks.pickerGenerated = true;
    ev.checks.pickerPayloadLength = pickerPayload.length;

    // Remove the rich editor only after the native picker has generated its
    // payload. Then the canonical REST HTML becomes the sole POST source.
    const editorDetached = await page.evaluate(() => {
      const editor = window.tinymce?.get?.('content');
      if (editor) {
        try { window.tinymce.remove(editor); } catch {}
      }
      const remaining = window.tinymce?.get?.('content');
      const element = document.getElementById('content');
      element.removeAttribute('aria-hidden');
      element.style.display = 'block';
      const wrap = document.getElementById('wp-content-wrap');
      wrap?.classList.remove('tmce-active');
      wrap?.classList.add('html-active');
      window.wpActiveEditor = 'content';
      return !remaining || remaining.isHidden();
    });
    assert.equal(editorDetached, true, 'Unable to detach TinyMCE safely');

    // Restore canonical REST HTML and append ONLY the token generated by Insert Code.
    // This removes editor-only preview wrappers / data-mce-* normalization without
    // hand-authoring a shortcode.
    const desired = lf(raw) + '\n\n' + pickerToken;
    assert.equal(lf(desired).slice(0, lf(raw).length), lf(raw));
    assert.equal(count(desired, pickerToken), 1);

    await textarea.evaluate((element, value) => {
      window.wpActiveEditor = 'content';
      element.value = value;
      element.dispatchEvent(new Event('input', { bubbles: true }));
      element.dispatchEvent(new Event('change', { bubbles: true }));
      element.focus();
    }, desired);

    assert.equal(await textarea.inputValue(), desired);
    const latestBeforeSave = await readOwner();
    assert.equal(latestBeforeSave.modified, original.modified, 'Home Page changed concurrently');
    assert.equal(latestBeforeSave.content.raw, raw, 'Home Page changed before controlled Save');

    ev.checks.oldContentPreservedBeforeSave = true;
    save();

    const update = page.locator('#publish');
    await update.waitFor({ state: 'visible', timeout: 15000 });
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 60000 }),
      update.click(),
    ]);
    ev.changed = 1;

    const after = await readOwner();
    assert.equal(count(after.content.raw, EXPECTED), 1, 'Persisted shortcode is missing or duplicated');
    assert.equal(lf(after.content.raw).slice(0, lf(raw).length), lf(raw), 'Existing Home content changed');
    assert.equal(lf(after.content.raw).slice(lf(raw).length).trim(), EXPECTED, 'Only seasonal shortcode may be appended');
    assert.deepEqual(after.acf, original.acf);
    assert.equal(after.title.raw, original.title.raw);
    assert.equal(after.slug, original.slug);
    assert.equal(after.status, original.status);
    assert.ok(after.content.rendered.includes(TABLE), 'Rendered Page does not expose seasonal table ownership');

    ev.checks.nativeInsert = 'PASS';
    ev.checks.readback = 'PASS';
    ev.checks.existingHomeContentUnchanged = true;
  }

  const finalOwner = await readOwner();
  assert.equal(count(finalOwner.content.raw, EXPECTED), 1);
  const tableReadback = (await get('/wp-json/tablepress/v1/table/' + TABLE)).body;
  assert.deepEqual(tableReadback.items, table.items);
  assert.equal(tableReadback.items.find((row) => row.key === 'enabled')?.value, 'false');
  ev.checks.tableUnchanged = true;
  ev.checks.enabledStillFalse = true;
  ev.status = 'OWNER_READBACK_PASS';
  save();
  console.log('SEASONAL_OWNER_RESULT ' + JSON.stringify(ev));
} catch (error) {
  ev.status = 'PARTIAL';
  ev.error = String(error?.message || error).slice(0, 500);
  save();
  console.log('SEASONAL_OWNER_RESULT ' + JSON.stringify(ev));
  process.exitCode = 1;
} finally {
  await browser.close();
}
