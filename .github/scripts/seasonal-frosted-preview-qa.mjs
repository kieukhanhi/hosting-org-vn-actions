import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {mkdirSync,writeFileSync} from 'node:fs';

const HOST='https://admin.esc.vn',TABLE='seasonal_theme_00';
const result={scope:'Frosted Christmas draft-only browser QA; no CMS writes or Astro build',
  targetAstroSha:'b816766a225d90fec1f57d68f8c2c25f98610e37',
  checks:{},mutationRequests:0,cleanup_remaining:0};
mkdirSync('seasonal-frosted-preview-evidence',{recursive:true});
const write=()=>writeFileSync('seasonal-frosted-preview-evidence/result.json',JSON.stringify(result,null,2));
const browser=await chromium.launch({headless:true});
try {
  assert.ok(process.env.WP_ADMIN_USERNAME && process.env.WP_ADMIN_PASSWORD,'Missing WP credentials');
  const context=await browser.newContext({viewport:{width:1600,height:1000},reducedMotion:'no-preference'});
  const page=await context.newPage();
  page.on('request',req=>{
    if(/\/wp-json\/(esc-builder\/v1\/save-|tablepress\/v1\/table\/)/.test(req.url()) &&
      req.method()!=='GET') result.mutationRequests++;
  });
  await page.goto(HOST+'/wp-admin/',{waitUntil:'domcontentloaded',timeout:60000});
  if(await page.locator('#user_login').isVisible().catch(()=>false)){
    await page.locator('#user_login').fill(process.env.WP_ADMIN_USERNAME);
    await page.locator('#user_pass').fill(process.env.WP_ADMIN_PASSWORD);
    await Promise.all([
      page.waitForNavigation({waitUntil:'domcontentloaded',timeout:60000}),
      page.locator('#wp-submit').click()
    ]);
  }
  assert.ok(new URL(page.url()).pathname.startsWith('/wp-admin/'),'WordPress login denied');
  async function readTable(){
    const response=await page.evaluate(async()=>{
      const n=await fetch('/wp-admin/admin-ajax.php?action=rest-nonce',{credentials:'same-origin',cache:'no-store'});
      const nonce=(await n.text()).trim();
      const r=await fetch('/wp-json/tablepress/v1/table/seasonal_theme_00',{
        credentials:'same-origin',cache:'no-store',headers:{'X-WP-Nonce':nonce,Accept:'application/json'}});
      return {status:r.status,body:await r.json()};
    });
    assert.equal(response.status,200,'TablePress read failed');
    return response.body;
  }
  const before=await readTable();
  await page.goto(HOST+'/wp-admin/edit.php?post_type=page&page=esc-visual-builder&esc_vb_page=248',
    {waitUntil:'domcontentloaded',timeout:60000});
  const frame=page.frameLocator('#esc-vb-frame');
  await frame.locator('section[data-tablepress-preview="home_00"]').waitFor({timeout:30000});
  const hero=frame.locator('section[data-tablepress-preview="home_00"]');
  const marker=frame.locator('[data-esc-seasonal-draft-effect="frosted_background"] .esc-xmas-frosted-bg');
  const state=()=>hero.evaluate(e=>({color:getComputedStyle(e).backgroundColor,image:getComputedStyle(e).backgroundImage,blobs:[...e.querySelectorAll(':scope > [class~="md:animate-blob"]')].map(n=>getComputedStyle(n).display),height:e.getBoundingClientRect().height,inputs:e.querySelectorAll('input').length,forms:e.querySelectorAll('form').length}));
  const publicInitial=await state();
  assert.notEqual(publicInitial.color,'rgb(229, 241, 250)','Frosted must default off');
  assert.equal(await frame.locator('.esc-xmas-frosted-bg').count(),0);
  const open=page.locator('#esc-vb-seasonal-open');
  await open.click();
  await page.locator('#esc-vb-seasonal-config').waitFor({state:'visible',timeout:20000});
  const toggle=page.locator('[data-seasonal-key="effects.frosted_background"]');
  assert.equal(await toggle.count(),1);
  assert.equal(await toggle.isChecked(),false);
  const enabled=page.locator('[data-seasonal-key="enabled"]');
  if(!await enabled.isChecked())await enabled.check();
  await frame.locator('[data-esc-seasonal-preview-label]').waitFor({state:'visible',timeout:20000});
  const base=await state();
  assert.ok(base.blobs.length>=1,'Existing background layers missing');
  await toggle.check();
  await marker.waitFor({state:'attached',timeout:15000});
  const on=await state();
  assert.equal(on.color,'rgb(229, 241, 250)');
  assert.ok(on.image.includes('radial-gradient'));
  assert.ok(on.blobs.every(x=>x==='none'));
  assert.equal(on.height,base.height);
  assert.equal(on.inputs,base.inputs);
  assert.equal(on.forms,base.forms);
  await page.screenshot({path:'seasonal-frosted-preview-evidence/frosted-on.png'});
  result.checks.defaultOff='PASS';result.checks.instantPreview='PASS';result.checks.noLayoutChange='PASS';
  await toggle.uncheck();
  await marker.waitFor({state:'detached',timeout:15000});
  assert.deepEqual(await state(),base,'Off must restore existing background');
  result.checks.offRestores='PASS';
  const reset=page.locator('#esc-vb-seasonal-reset');
  if(await reset.isEnabled())await reset.click();
  await open.click();
  await frame.locator('[data-esc-seasonal-preview-label]').waitFor({state:'detached',timeout:15000});
  assert.deepEqual(await state(),publicInitial);
  result.checks.cancelRestores='PASS';
  const after=await readTable();
  assert.deepEqual(after.items,before.items,'Preview mutated WordPress table');
  assert.equal(result.mutationRequests,0);
  result.checks.noCmsWrite='PASS';
  const publicPage=await context.newPage();
  await publicPage.goto('https://esc.vn/',{waitUntil:'domcontentloaded',timeout:60000});
  await publicPage.locator('section[data-tablepress-preview="home_00"]').waitFor({timeout:30000});
  assert.equal(await publicPage.locator('.esc-xmas-frosted-bg').count(),0);
  result.checks.publicDefaultOff='PASS';
  result.status='FROSTED_PREVIEW_LIVE_PASS';
  write();console.log('FROSTED_PREVIEW_LIVE_RESULT '+JSON.stringify(result));
}catch(e){
  result.status='PARTIAL';result.error=String(e.message||e).slice(0,500);
  write();console.log('FROSTED_PREVIEW_LIVE_RESULT '+JSON.stringify(result));process.exitCode=1;
}finally{await browser.close();}
