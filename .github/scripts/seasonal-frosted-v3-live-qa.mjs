import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {mkdirSync,writeFileSync} from 'node:fs';
const host='https://admin.esc.vn', out='seasonal-frosted-v3-evidence';
mkdirSync(out,{recursive:true});
const result={source:'d1b4382d39ef7d22e3d5e14bce357405330d10eb',checks:{},mutationRequests:0};
const browser=await chromium.launch({headless:true});
try {
  const context=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'reduce'});
  const page=await context.newPage();
  page.on('request',req=>{
    if(/\/wp-json\/(esc-builder\/v1\/save-|tablepress\/v1\/table\/)/.test(req.url())&&req.method()!=='GET')result.mutationRequests++;
  });
  for(const path of ['/','/google-workspace','/khuyen-mai']){
    const pub=await context.newPage();
    const response=await pub.goto('https://esc.vn'+path,{waitUntil:'domcontentloaded',timeout:60000});
    assert.ok(response?.ok(),path);
    const layout=pub.locator('[data-esc-seasonal-layout]');
    await layout.waitFor({timeout:25000});
    assert.equal(await layout.count(),1,path);
    const info=await layout.evaluate(e=>{const b=e.querySelector('[data-esc-smart-banner]');return {marker:!!e.querySelector(':scope > .esc-xmas-frosted-bg'),main:!!e.querySelector(':scope > main#main-content'),banner:!!b,bannerFrosted:!!b&&getComputedStyle(b).backgroundImage.includes('data:image/svg+xml')}});
    assert.ok(info.main,path+' main layout');
    if(path==='/'&&info.marker&&info.banner)assert.ok(info.bannerFrosted,'Public promotion banner background missing Frosted');
    result.checks['public '+path]=info;
    await pub.close();
  }
  assert.ok(process.env.WP_ADMIN_USERNAME&&process.env.WP_ADMIN_PASSWORD,'WP credentials missing');
  await page.goto(host+'/wp-admin/',{waitUntil:'domcontentloaded',timeout:60000});
  if(await page.locator('#user_login').isVisible().catch(()=>false)){
    await page.locator('#user_login').fill(process.env.WP_ADMIN_USERNAME);
    await page.locator('#user_pass').fill(process.env.WP_ADMIN_PASSWORD);
    await Promise.all([page.waitForNavigation({waitUntil:'domcontentloaded',timeout:60000}),page.locator('#wp-submit').click()]);
  }
  assert.ok(new URL(page.url()).pathname.startsWith('/wp-admin/'),'WP login failed');
  async function rest(path){
    const response=await page.evaluate(async path=>{
      const n=await fetch('/wp-admin/admin-ajax.php?action=rest-nonce',{credentials:'same-origin',cache:'no-store'});
      const nonce=(await n.text()).trim();
      const r=await fetch(path,{credentials:'same-origin',cache:'no-store',headers:{'X-WP-Nonce':nonce,Accept:'application/json'}});
      return {status:r.status,body:await r.json()};
    },path);
    assert.equal(response.status,200,path);
    return response.body;
  }
  const tablePath='/wp-json/tablepress/v1/table/seasonal_theme_00';
  const before=await rest(tablePath);
  const go=async id=>{
    await page.goto(host+'/wp-admin/edit.php?post_type=page&page=esc-visual-builder&esc_vb_page='+id,{waitUntil:'domcontentloaded',timeout:60000});
    const f=page.frameLocator('#esc-vb-frame');
    await f.locator('[data-esc-seasonal-layout] > main#main-content').waitFor({timeout:30000});
    return f;
  };
  const home=await go(248);
  const homeMarker=home.locator('[data-esc-seasonal-draft-effect="frosted_background"] .esc-xmas-frosted-bg');
  const snap=async f=>f.locator('#main-content').evaluate(e=>{
    const get=n=>{if(!n)return null;const c=getComputedStyle(n);return {bg:c.backgroundColor,image:c.backgroundImage,w:n.offsetWidth,h:n.offsetHeight,font:c.fontSize,color:c.color}};
    return {main:get(e),hero:get(e.querySelector('[data-esc-frosted-surface="hero"]')),banner:get(e.querySelector('[data-esc-smart-banner]')),bannerImage:get(e.querySelector('[data-esc-smart-stage]')),header:get(document.querySelector('#main-header')),footer:get(document.querySelector('footer'))};
  });
  const initial=await snap(home);
  const open=page.locator('#esc-vb-seasonal-open');
  await open.click();
  await page.locator('#esc-vb-seasonal-config').waitFor({state:'visible',timeout:20000});
  const toggle=page.locator('[data-seasonal-key="effects.frosted_background"]');
  const enabled=page.locator('[data-seasonal-key="enabled"]');
  if(!await enabled.isChecked())await enabled.check();
  if(await toggle.isChecked())await toggle.uncheck();
  await home.locator('[data-esc-seasonal-preview-label]').waitFor({state:'visible',timeout:20000});
  await homeMarker.waitFor({state:'detached',timeout:15000});
  const off=await snap(home);
  await toggle.check();
  await homeMarker.waitFor({state:'attached',timeout:15000});
  const on=await snap(home);
  for(const k of ['main','hero','banner'])if(off[k])assert.ok(on[k].image.includes('data:image/svg+xml'),k+' Frosted missing');
  if(!off.banner){assert.ok(result.checks['public /'].banner&&result.checks['public /'].bannerFrosted,'Promotion banner missing in both preview and public');result.checks.banner='PASS on production; not rendered in builder fixture'}else result.checks.banner='PASS in builder';
  for(const k of ['main','hero','banner'])if(off[k]){assert.equal(on[k].w,off[k].w,k+' width');assert.equal(on[k].h,off[k].h,k+' height');assert.equal(on[k].font,off[k].font);assert.equal(on[k].color,off[k].color)}
  for(const k of ['bannerImage','header','footer'])assert.deepEqual(on[k],off[k],k+' changed');
  await page.screenshot({path:out+'/home-on.png'});
  await toggle.uncheck();await homeMarker.waitFor({state:'detached',timeout:15000});
  assert.deepEqual(await snap(home),off,'Off did not restore background');
  const reset=page.locator('#esc-vb-seasonal-reset');
  if(await reset.isEnabled())await reset.click();
  await open.click();
  await home.locator('[data-esc-seasonal-preview-label]').waitFor({state:'detached',timeout:15000});
  assert.deepEqual(await snap(home),initial,'Cancel did not restore public state');
  result.checks.homePreview='PASS';
  const candidates=await rest('/wp-json/wp/v2/pages?slug=google-workspace,khuyen-mai&per_page=10');
  const interiorPage=candidates.find(x=>x.slug==='google-workspace')||candidates.find(x=>x.slug==='khuyen-mai');
  assert.ok(interiorPage?.id,'Interior page not found');
  const inner=await go(interiorPage.id);
  assert.equal(await inner.locator('[data-esc-home-background]').count(),0);
  const marker=inner.locator('[data-esc-seasonal-draft-effect="frosted_background"] .esc-xmas-frosted-bg');
  const innerInitial=await snap(inner);
  const draft={schema_version:'1',enabled:'true',active_theme:'christmas',activation_mode:'manual',start_at:'',end_at:'',timezone:'Asia/Ho_Chi_Minh',display_scope:'homepage','effects.logo_hat':'false','effects.christmas_lights':'false','effects.menu_background':'false','effects.frosted_background':'true','effects.pine_decoration':'false','effects.snowfall':'false','effects.promotion_gift':'false','performance.mobile_animation':'false','performance.reduced_motion':'true','performance.max_particles':'8','performance.animation_duration':'5'};
  const iframeHandle=await page.locator('#esc-vb-frame').elementHandle();
  const liveFrame=await iframeHandle.contentFrame();
  assert.ok(liveFrame,'No authorized preview frame');
  await liveFrame.waitForLoadState('domcontentloaded');
  const targetOrigin=new URL(liveFrame.url()).origin;
  const expectedParent=await liveFrame.locator('#esc-vb-nav-context').getAttribute('data-parent-origin');
  assert.equal(expectedParent,new URL(page.url()).origin,'Preview parent origin mismatch');
  const send=async (type,values)=>page.locator('#esc-vb-frame').evaluate((el,args)=>el.contentWindow.postMessage({type:args.type,values:args.values},args.origin),{type,values,origin:targetOrigin});
  await page.evaluate(()=>{window.__frostedQaAck=null;window.addEventListener('message',e=>{if(e.source===document.querySelector('#esc-vb-frame')?.contentWindow&&e.data?.type==='esc-vb-seasonal-preview-applied')window.__frostedQaAck=e.data;});});
  // The iframe may render the main before its deferred Astro module registers.
  // Wait for an acknowledgment using only the authorized preview message.
  const sendDraft=async values=>{
    for(let i=0;i<3;i++){
      await page.evaluate(()=>window.__frostedQaAck=null);
      await send('esc-vb-seasonal-draft',values);
      try{await page.waitForFunction(()=>window.__frostedQaAck!==null,null,{timeout:5000});return;}catch(e){if(i===2)throw Error('No seasonal preview acknowledgment on interior route: parent='+expectedParent+' target='+targetOrigin);}
    }
  };
  await sendDraft(draft);
  await inner.locator('[data-esc-seasonal-preview-label]').waitFor({state:'visible',timeout:20000});
  assert.equal(await marker.count(),0);
  const innerOff=await snap(inner);
  assert.ok(!innerOff.main.image.includes('data:image/svg+xml'),'Homepage scope leaked');
  await sendDraft({...draft,display_scope:'sitewide'});
  await marker.waitFor({state:'attached',timeout:15000});
  const innerOn=await snap(inner);
  assert.ok(innerOn.main.image.includes('data:image/svg+xml'),'Sitewide did not paint neutral main');
  assert.equal(innerOn.main.w,innerOff.main.w);assert.equal(innerOn.main.h,innerOff.main.h);
  assert.deepEqual(innerOn.header,innerOff.header);assert.deepEqual(innerOn.footer,innerOff.footer);
  await page.screenshot({path:out+'/sitewide-on.png'});
  await sendDraft({...draft,display_scope:'sitewide','effects.frosted_background':'false'});
  await marker.waitFor({state:'detached',timeout:15000});
  assert.deepEqual(await snap(inner),innerOff,'Interior off did not restore');
  await send('esc-vb-seasonal-clear');
  await inner.locator('[data-esc-seasonal-preview-label]').waitFor({state:'detached',timeout:15000});
  assert.deepEqual(await snap(inner),innerInitial,'Interior cancel did not restore');
  result.checks.interiorScope='PASS';
  const after=await rest(tablePath);
  assert.deepEqual(after.items,before.items,'CMS table changed');
  assert.equal(result.mutationRequests,0);
  result.checks.noCmsWrite='PASS';result.status='PASS';
}catch(e){result.status='FAIL';result.error=String(e.message||e).slice(0,1000);process.exitCode=1}
finally{writeFileSync(out+'/result.json',JSON.stringify(result,null,2));console.log('FROSTED_V3_LIVE '+JSON.stringify(result));await browser.close()}
