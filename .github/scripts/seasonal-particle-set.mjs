import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const target=String(process.env.TARGET_PARTICLES||'');
assert.match(target,/^[0-8]$/);
const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage();
 await page.goto('https://admin.esc.vn/wp-admin/',{waitUntil:'domcontentloaded',timeout:60000});
 if(await page.locator('#user_login').isVisible().catch(()=>false)){
  await page.locator('#user_login').fill(process.env.WP_ADMIN_USERNAME||'');
  await page.locator('#user_pass').fill(process.env.WP_ADMIN_PASSWORD||'');
  await Promise.all([page.waitForNavigation({waitUntil:'domcontentloaded',timeout:60000}),page.locator('#wp-submit').click()]);
 }
 await page.goto('https://admin.esc.vn/wp-admin/edit.php?post_type=page&page=esc-visual-builder&esc_vb_page=248',{waitUntil:'domcontentloaded',timeout:60000});
 await page.locator('#esc-vb-seasonal-open').click();
 await page.locator('#esc-vb-seasonal-config').waitFor({state:'visible',timeout:20000});
 const input=page.locator('[data-seasonal-key="performance.max_particles"]');
 const before=await input.inputValue();
 if(before!==target){
  await input.fill(target);
  const save=page.locator('#esc-vb-seasonal-save');
  assert.equal(await save.isEnabled(),true);
  await save.click();
  await page.waitForTimeout(1600);
 }
 const after=await input.inputValue();
 assert.equal(after,target);
 console.log('SEASONAL_PARTICLE_SET '+JSON.stringify({before,after,target,status:'PASS'}));
}finally{await browser.close();}
