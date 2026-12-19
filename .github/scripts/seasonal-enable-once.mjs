import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const HOST='https://admin.esc.vn';
const out={scope:'Enable Seasonal Theme only',before:{},after:{},changedKeys:[]};
const browser=await chromium.launch({headless:true});

try {
  const page=await browser.newPage();
  await page.goto(HOST+'/wp-admin/',{waitUntil:'domcontentloaded',timeout:60000});
  if (await page.locator('#user_login').isVisible().catch(()=>false)) {
    await page.locator('#user_login').fill(process.env.WP_ADMIN_USERNAME||'');
    await page.locator('#user_pass').fill(process.env.WP_ADMIN_PASSWORD||'');
    await Promise.all([
      page.waitForNavigation({waitUntil:'domcontentloaded',timeout:60000}),
      page.locator('#wp-submit').click()
    ]);
  }
  assert.ok(new URL(page.url()).pathname.startsWith('/wp-admin/'),'WP login failed');

  async function readValues() {
    return page.evaluate(async()=>{
      const n=await fetch('/wp-admin/admin-ajax.php?action=rest-nonce',{credentials:'same-origin',cache:'no-store'});
      const nonce=(await n.text()).trim();
      const r=await fetch('/wp-json/tablepress/v1/table/seasonal_theme_00',{
        credentials:'same-origin',
        cache:'no-store',
        headers:{'X-WP-Nonce':nonce,Accept:'application/json'}
      });
      if(!r.ok) throw new Error('TablePress '+r.status);
      const t=await r.json();
      return Object.fromEntries((t.items||[]).filter(x=>x&&typeof x.key==='string').map(x=>[x.key,x.value]));
    });
  }

  out.before=await readValues();
  assert.equal(out.before.enabled,'false','Expected Seasonal Theme disabled before change');

  await page.goto(HOST+'/wp-admin/edit.php?post_type=page&page=esc-visual-builder&esc_vb_page=248',{waitUntil:'domcontentloaded',timeout:60000});
  await page.locator('#esc-vb-seasonal-open').click();
  await page.locator('#esc-vb-seasonal-config').waitFor({state:'visible',timeout:20000});
  const enabled=page.locator('[data-seasonal-key="enabled"]');
  assert.equal(await enabled.isChecked(),false,'UI enabled state does not match WordPress');
  await enabled.check();

  const save=page.locator('#esc-vb-seasonal-save');
  assert.equal(await save.isEnabled(),true,'Save button not enabled after toggle');
  await save.click();
  await page.waitForTimeout(1800);

  out.after=await readValues();
  const keys=new Set([...Object.keys(out.before),...Object.keys(out.after)]);
  out.changedKeys=[...keys].filter(k=>out.before[k]!==out.after[k]);
  assert.deepEqual(out.changedKeys,['enabled'],'Only enabled may change');
  assert.equal(out.after.enabled,'true','Seasonal Theme enable did not persist');
  out.status='PASS';
  console.log('SEASONAL_ENABLE_RESULT '+JSON.stringify(out));
} catch(e) {
  out.status='FAIL';
  out.error=String((e&&e.message)||e).slice(0,700);
  console.log('SEASONAL_ENABLE_RESULT '+JSON.stringify(out));
  process.exitCode=1;
} finally {
  await browser.close();
}
