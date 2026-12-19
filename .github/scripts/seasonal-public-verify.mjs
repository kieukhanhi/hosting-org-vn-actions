import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const result={url:'https://esc.vn/',targetAstroSha:'3dc4164d39a7aa23f87a647f58828502499b702a',checks:{}};
const browser=await chromium.launch({headless:true});
try{
  const context=await browser.newContext({viewport:{width:1365,height:768}});
  const page=await context.newPage();
  const responses=[];
  page.on('response',r=>{
    if(r.url().includes('/wp-content/uploads/')||r.url().includes('/seasonal/')) responses.push({url:r.url(),status:r.status()});
  });
  await page.goto('https://esc.vn/',{waitUntil:'networkidle',timeout:90000});
  const header=page.locator('#main-header');
  await header.waitFor({state:'visible',timeout:30000});
  const style=await header.evaluate(el=>({
    backgroundImage:getComputedStyle(el).backgroundImage,
    backgroundSize:getComputedStyle(el).backgroundSize,
    backgroundPosition:getComputedStyle(el).backgroundPosition
  }));
  const hat=page.locator('.esc-xmas-hat');
  const menuMarker=page.locator('.esc-xmas-menu-bg');
  result.style=style;
  result.hatCount=await hat.count();
  result.menuMarkerCount=await menuMarker.count();
  result.assetResponses=responses;
  result.bodyHtmlHasCustom=await page.locator('body').evaluate(el=>el.innerHTML.includes('esc-noel-menu-responsive.webp'));
  result.checks.menuMarker=result.menuMarkerCount===1?'PASS':'FAIL';
  result.checks.customBackground=style.backgroundImage.includes('esc-noel-menu-responsive.webp')?'PASS':'FAIL';
  result.checks.customAssetLoaded=responses.some(x=>x.url.includes('esc-noel-menu-responsive.webp')&&x.status>=200&&x.status<300)?'PASS':'FAIL';
  result.checks.hat=result.hatCount===1?'PASS':'FAIL';
  async function verifyHat(p,expectedWidth){
    const logo=p.locator('#main-header [data-header-logo]');
    const h=logo.locator('.esc-xmas-hat');
    await h.waitFor({state:'visible',timeout:15000});
    assert.equal(await h.count(),1);
    const g=await h.evaluate(e=>{
      const s=getComputedStyle(e),b=e.getBoundingClientRect(),l=e.closest('[data-header-logo]').getBoundingClientRect();
      return {width:parseFloat(s.width),top:parseFloat(s.top),left:parseFloat(s.left),centerFromLogoLeft:b.x+b.width/2-l.x,topOffset:b.y-l.y,rightFromLogoLeft:b.right-l.x};
    });
    assert.equal(g.width,expectedWidth);
    assert.equal(g.top,-10);
    assert.equal(g.left,20);
    assert.ok(g.centerFromLogoLeft>=25&&g.centerFromLogoLeft<=43,'Hat center outside e region');
    assert.ok(g.topOffset<0&&g.rightFromLogoLeft<62,'Hat must sit above first glyph');
    return g;
  }
  async function verifySeasonalShadow(p){
    const header=p.locator('#main-header');
    const read=()=>header.evaluate(e=>({shadow:getComputedStyle(e).boxShadow,border:getComputedStyle(e).borderBottomColor,borderWidth:getComputedStyle(e).borderBottomWidth}));
    await p.evaluate(()=>scrollTo(0,0));
    await p.waitForFunction(()=>!document.getElementById('main-header').classList.contains('shadow-lg'));
    await p.waitForTimeout(400);
    const top=await read();
    assert.deepEqual(top,{shadow:'none',border:'rgb(226, 232, 240)',borderWidth:'1px'});
    await p.evaluate(()=>scrollTo(0,450));
    await p.waitForFunction(()=>document.getElementById('main-header').classList.contains('shadow-lg'));
    await p.waitForTimeout(400);
    const scrolled=await read();
    assert.deepEqual(scrolled,{shadow:'rgba(15, 23, 42, 0.08) 0px 1px 3px 0px',border:'rgb(226, 232, 240)',borderWidth:'1px'});
    await p.evaluate(()=>scrollTo(0,0));
    await p.waitForFunction(()=>!document.getElementById('main-header').classList.contains('shadow-lg'));
    await p.waitForTimeout(400);
    assert.deepEqual(await read(),top);
    return {top,scrolled};
  }
  result.desktopShadow=await verifySeasonalShadow(page);
  result.checks.desktopShadow='PASS';
  result.desktopHat=await verifyHat(page,36);
  result.checks.desktopHat='PASS';
  await page.screenshot({path:'seasonal-public-check.png',fullPage:false});
  const mobile=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  try{
    const p=await mobile.newPage();
    await p.goto('https://esc.vn/',{waitUntil:'domcontentloaded',timeout:60000});
    result.mobileShadow=await verifySeasonalShadow(p);
    result.checks.mobileShadow='PASS';
    result.mobileHat=await verifyHat(p,30);
    result.checks.mobileHat='PASS';
  }finally{await mobile.close();}
  assert.equal(result.checks.menuMarker,'PASS');
  assert.equal(result.checks.customBackground,'PASS');
  assert.equal(result.checks.customAssetLoaded,'PASS');
  const normal=await context.newPage();
  await normal.goto('https://esc.vn/hosting',{waitUntil:'domcontentloaded',timeout:60000});
  await normal.locator('#main-header').waitFor({state:'visible'});
  assert.equal(await normal.locator('.esc-xmas-menu-bg').count(),0,'Interior route should keep ordinary header');
  await normal.evaluate(()=>scrollTo(0,450));
  await normal.waitForFunction(()=>document.getElementById('main-header').classList.contains('shadow-lg'));
  await normal.waitForTimeout(400);
  result.normalShadow=await normal.locator('#main-header').evaluate(e=>getComputedStyle(e).boxShadow);
  assert.notEqual(result.normalShadow,'none');
  assert.notEqual(result.normalShadow,'rgba(15, 23, 42, 0.08) 0px 1px 3px 0px');
  result.checks.normalHeader='PASS';
  await normal.close();
  result.status='PASS';
  console.log('SEASONAL_PUBLIC_RESULT '+JSON.stringify(result));
}catch(e){
  result.status='FAIL';
  result.error=String((e&&e.message)||e).slice(0,700);
  console.log('SEASONAL_PUBLIC_RESULT '+JSON.stringify(result));
  process.exitCode=1;
}finally{await browser.close();}
