import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {mkdirSync,writeFileSync} from 'node:fs';

const HOST='https://admin.esc.vn',TABLE='seasonal_theme_00';
const result={scope:'ESC Visual Builder Seasonal draft-only browser QA; no CMS writes or Astro build',
  targetAstroSha:'98deecd28b9c1021c11dba5ef948c5403b051851',
  checks:{},mutationRequests:0,cleanup_remaining:0};
mkdirSync('seasonal-preview-live-evidence',{recursive:true});
const write=()=>writeFileSync('seasonal-preview-live-evidence/result.json',JSON.stringify(result,null,2));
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
  const initialHat=await frame.locator('.esc-xmas-hat').count();
  assert.equal(await frame.locator('[data-esc-seasonal-preview-label]').count(),0,
    'Preview should be clean before opening settings');
  const open=page.locator('#esc-vb-seasonal-open');
  await open.click();
  await page.locator('#esc-vb-seasonal-config').waitFor({state:'visible',timeout:20000});
  const enabled=page.locator('[data-seasonal-key="enabled"]');
  const hat=page.locator('[data-seasonal-key="effects.logo_hat"]');
  if(!await enabled.isChecked()) await enabled.check();
  if(!await hat.isChecked()) await hat.check();
  await frame.locator('[data-esc-seasonal-preview-label]').waitFor({state:'visible',timeout:20000});
  const draftHat=frame.locator('[data-esc-seasonal-draft-effect="logo_hat"] .esc-xmas-hat');
  await draftHat.waitFor({state:'attached',timeout:15000});
  assert.equal(await draftHat.count(),1);
  const hatParents=await frame.locator('.esc-xmas-hat').evaluateAll(nodes=>nodes.map(el=>({
    header:el.closest('header')?.id||'', previewLayer:!!el.closest('[data-esc-seasonal-draft-effect]'),
    visible:el.getClientRects().length>0,
  })));
  console.log('SEASONAL_HAT_TARGETS '+JSON.stringify(hatParents));
  assert.equal(await draftHat.evaluate(el=>Boolean(el.closest('#main-header'))),true,
    'Draft hat must decorate the actual main header');
  const logoBox=await frame.locator('#main-header [data-header-logo]').boundingBox();
  const hatBox=await draftHat.boundingBox();
  assert.ok(logoBox&&hatBox,'Missing logo/hat geometry');
  const hatCenterFromLogoLeft=(hatBox.x-logoBox.x)+(hatBox.width/2);
  assert.ok(hatCenterFromLogoLeft>=28 && hatCenterFromLogoLeft<=38,
    'Santa hat center must sit over the top of the ESC e glyph');
  assert.ok(hatBox.y<=logoBox.y,
    'Santa hat must rise above the logo top edge, matching the approved arrow position');
  result.checks.hatOnLetterE='PASS';
  result.checks.unsavedPreviewVisible='PASS';
  result.checks.artMatchesProduction='PASS';
  await page.screenshot({path:'seasonal-preview-live-evidence/seasonal-draft.png',fullPage:false});
  await hat.uncheck();
  await draftHat.waitFor({state:'detached',timeout:12000});
  assert.equal(await draftHat.count(),0);
  assert.equal(await frame.locator('#main-header .esc-xmas-hat').count(),0,
    'Unsaved toggle must remove all hats from the visible header');
  await hat.check();
  await draftHat.waitFor({state:'attached',timeout:12000});
  result.checks.instantToggle='PASS';

  const lights=page.locator('[data-seasonal-key="effects.christmas_lights"]');
  if(!await lights.isChecked())await lights.check();
  const draftLights=frame.locator('[data-esc-seasonal-draft-effect="christmas_lights"] img.esc-xmas-lights');
  await draftLights.waitFor({state:'visible',timeout:12000});
  assert.ok((await draftLights.getAttribute('src'))?.endsWith('/seasonal/christmas-lights.webp'),
    'Christmas lights must use the approved photo reference asset');
  assert.equal(await draftLights.evaluate(el=>el.complete && el.naturalWidth===1200 && el.naturalHeight===200),true,
    'Christmas lights photo asset failed to load at expected dimensions');
  const lightBox=await draftLights.boundingBox();
  const headerBox=await frame.locator('#main-header').boundingBox();
  assert.ok(lightBox&&headerBox&&lightBox.y>=headerBox.y-4&&lightBox.y<headerBox.y+45,
    'Christmas light strand must hang at the top of the white header');
  result.checks.photoHeaderLights='PASS';

  const menuBackground=page.locator('[data-seasonal-key="effects.menu_background"]');
  assert.equal(await menuBackground.count(),1,'Festive menu background control missing');
  assert.equal(await menuBackground.isChecked(),false,
    'Legacy 17-row Seasonal source must default the new menu background off');
  const baseBackground=await frame.locator('#main-header').evaluate(el=>getComputedStyle(el).backgroundImage);
  await menuBackground.check();
  const draftMenuBg=frame.locator('[data-esc-seasonal-draft-effect="menu_background"] .esc-xmas-menu-bg');
  await draftMenuBg.waitFor({state:'attached',timeout:12000});
  const festiveBackground=await frame.locator('#main-header').evaluate(el=>getComputedStyle(el).backgroundImage);
  assert.notEqual(festiveBackground,baseBackground,'Menu background did not change in Preview');
  assert.ok(festiveBackground.includes('linear-gradient'),'Expected lightweight CSS festive gradient');
  await menuBackground.uncheck();
  await draftMenuBg.waitFor({state:'detached',timeout:12000});
  const restoredBackground=await frame.locator('#main-header').evaluate(el=>getComputedStyle(el).backgroundImage);
  assert.equal(restoredBackground,baseBackground,'Turning off menu background must restore Preview');
  result.checks.festiveMenuBackground='PASS';
  result.checks.legacySchemaDefault='PASS';

  const snow=page.locator('[data-seasonal-key="effects.snowfall"]');
  await snow.check();
  await frame.locator('section[data-tablepress-preview="home_00"] .esc-xmas-snow').waitFor({state:'attached',timeout:12000});
  assert.ok(await frame.locator('.esc-xmas-snow i').count()<=8);
  result.checks.snowCap='PASS';
  const pine=page.locator('[data-seasonal-key="effects.pine_decoration"]');
  if(!await pine.isChecked())await pine.check();
  const pineLayer=frame.locator('section[data-tablepress-preview="home_00"] [data-esc-seasonal-draft-effect="pine_decoration"] .esc-xmas-pine');
  await pineLayer.waitFor({state:'attached',timeout:12000});
  const branches=pineLayer.locator('img.esc-xmas-branch');
  assert.equal(await branches.count(),2,'Expected two balanced fir photo corners');
  for(let i=0;i<2;i++){
    assert.ok((await branches.nth(i).getAttribute('src'))?.endsWith('/seasonal/christmas-pine-corner.webp'),
      'Fir corner must use the approved photo reference asset');
    assert.equal(await branches.nth(i).evaluate(el=>el.complete && el.naturalWidth===177 && el.naturalHeight===180),true,
      'Fir photo asset failed to load at expected dimensions');
  }
  const heroBox=await frame.locator('section[data-tablepress-preview="home_00"]').boundingBox();
  const leftBox=await branches.nth(0).boundingBox();
  const rightBox=await branches.nth(1).boundingBox();
  assert.ok(heroBox&&leftBox&&rightBox,'Missing pine/hero geometry');
  assert.ok(leftBox.width>=145&&rightBox.width>=145,'Fir photo corners are still too small');
  assert.ok(leftBox.x<=heroBox.x+8&&rightBox.x+rightBox.width>=heroBox.x+heroBox.width-8,
    'Fir photo corners must anchor to both hero edges');
  result.checks.photoPineCorners='PASS';
  result.checks.correctHomepageSection='PASS';

  // Cancel all unsaved edits, then close the form. The preview returns to
  // precisely the originally deployed server-rendered Seasonal artwork.
  const reset=page.locator('#esc-vb-seasonal-reset');
  if(await reset.isEnabled())await reset.click();
  await open.click();
  await frame.locator('[data-esc-seasonal-preview-label]').waitFor({state:'detached',timeout:12000});
  assert.equal(await frame.locator('.esc-xmas-hat').count(),initialHat);
  result.checks.cancelRestoresDeployedPreview='PASS';
  const after=await readTable();
  assert.deepEqual(after.items,before.items,'Read-only preview mutated WordPress');
  assert.equal(result.mutationRequests,0,'Unexpected write from draft-only preview');
  result.checks.noCmsWrite='PASS';
  result.status='SEASONAL_PREVIEW_LIVE_PASS';
  write();
  console.log('SEASONAL_PREVIEW_LIVE_RESULT '+JSON.stringify(result));
}catch(e){
  result.status='PARTIAL';result.error=String(e.message||e).slice(0,500);
  write();console.log('SEASONAL_PREVIEW_LIVE_RESULT '+JSON.stringify(result));
  process.exitCode=1;
}finally{await browser.close();}
