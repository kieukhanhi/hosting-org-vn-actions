import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const HOST='https://admin.esc.vn';
const browser=await chromium.launch({headless:true});
const out={};
try{
  const page=await browser.newPage();
  await page.goto(HOST+'/wp-admin/',{waitUntil:'domcontentloaded',timeout:60000});
  if(await page.locator('#user_login').isVisible().catch(()=>false)){
    await page.locator('#user_login').fill(process.env.WP_ADMIN_USERNAME||'');
    await page.locator('#user_pass').fill(process.env.WP_ADMIN_PASSWORD||'');
    await Promise.all([page.waitForNavigation({waitUntil:'domcontentloaded',timeout:60000}),page.locator('#wp-submit').click()]);
  }
  async function readValues(){
    return page.evaluate(async()=>{
      const n=await fetch('/wp-admin/admin-ajax.php?action=rest-nonce',{credentials:'same-origin',cache:'no-store'});
      const nonce=(await n.text()).trim();
      const r=await fetch('/wp-json/tablepress/v1/table/seasonal_theme_00',{credentials:'same-origin',cache:'no-store',headers:{'X-WP-Nonce':nonce,Accept:'application/json'}});
      if(!r.ok)throw new Error('TablePress '+r.status);
      const t=await r.json();
      return Object.fromEntries((t.items||[]).filter(x=>x&&typeof x.key==='string').map(x=>[x.key,x.value]));
    });
  }
  out.before=await readValues();
  assert.equal(out.before.enabled,'true','Seasonal Theme must start enabled');
  assert.equal(out.before['effects.menu_background'],'true','Menu background must remain enabled');
  assert.ok(String(out.before['assets.menu_background_url']||'').includes('esc-noel-menu-responsive.webp'),'Custom menu URL missing');

  await page.goto(HOST+'/wp-admin/edit.php?post_type=page&page=esc-visual-builder&esc_vb_page=248',{waitUntil:'domcontentloaded',timeout:60000});
  await page.locator('#esc-vb-seasonal-open').click();
  await page.locator('#esc-vb-seasonal-config').waitFor({state:'visible',timeout:20000});
  const enabled=page.locator('[data-seasonal-key="enabled"]');
  const save=page.locator('#esc-vb-seasonal-save');

  await enabled.uncheck();
  await save.click();
  await page.waitForTimeout(1200);
  let mid=await readValues();
  assert.equal(mid.enabled,'false','First touch save failed');

  await enabled.check();
  await save.click();
  await page.waitForTimeout(1200);
  out.after=await readValues();
  assert.equal(out.after.enabled,'true','Final Seasonal state not restored');
  assert.equal(out.after['effects.menu_background'],'true','Menu background changed during touch');
  assert.equal(out.after['assets.menu_background_url'],out.before['assets.menu_background_url'],'Menu URL changed during touch');
  for(const key of Object.keys(out.before)) assert.equal(out.after[key],out.before[key],'Unexpected final config change: '+key);
  out.status='PASS';
  console.log('SEASONAL_TOUCH_RESULT '+JSON.stringify(out));
}catch(e){
  out.status='FAIL';
  out.error=String((e&&e.message)||e).slice(0,700);
  console.log('SEASONAL_TOUCH_RESULT '+JSON.stringify(out));
  process.exitCode=1;
}finally{await browser.close();}
