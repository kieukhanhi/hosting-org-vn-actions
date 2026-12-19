import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';

const SITE='https://esc.vn';
const EXPECTED_SHA='9064af9f84c53616a7b3c42f6208ae3faaa484c5';
const dir='promotion-image-live-evidence';
fs.mkdirSync(dir,{recursive:true});
const result={status:'RUNNING',source_sha:EXPECTED_SHA,page:'/khuyen-mai',promotion_id:'christmas-2026'};
const save=()=>fs.writeFileSync(dir+'/result.json',JSON.stringify(result,null,2));

const browser=await chromium.launch({headless:true});
const context=await browser.newContext({viewport:{width:1440,height:1000},timezoneId:'Asia/Ho_Chi_Minh'});
const page=await context.newPage();
try{
  save();
  const release=await context.request.get(SITE+'/esc-release.json?imageqa='+Date.now(),{headers:{'Cache-Control':'no-cache'},timeout:30000});
  assert.equal(release.status(),200,'release marker HTTP '+release.status());
  const marker=await release.json();
  assert.equal(marker.commit,EXPECTED_SHA,'production source SHA mismatch');

  const response=await page.goto(SITE+'/khuyen-mai?imageqa='+Date.now(),{waitUntil:'domcontentloaded',timeout:60000});
  assert.equal(response.status(),200,'promotion page HTTP '+response.status());

  const card=page.locator('[data-promotion-card][data-promotion-id="christmas-2026"]');
  await card.waitFor({state:'visible',timeout:30000});
  const image=card.locator('img').first();
  assert.equal(await image.count(),1,'Christmas featured banner image is missing');

  await page.waitForFunction(()=>{
    const img=document.querySelector('[data-promotion-card][data-promotion-id="christmas-2026"] img');
    return img instanceof HTMLImageElement && img.complete && img.naturalWidth>0 && img.naturalHeight>0;
  },null,{timeout:60000});

  const imageState=await image.evaluate(img=>({
    src:img.currentSrc||img.getAttribute('src')||'',
    srcAttr:img.getAttribute('src')||'',
    srcset:img.getAttribute('srcset')||'',
    naturalWidth:img.naturalWidth,
    naturalHeight:img.naturalHeight,
    complete:img.complete,
    alt:img.getAttribute('alt')||''
  }));
  assert.ok(imageState.src,'banner image src empty');
  assert.ok(imageState.naturalWidth>0&&imageState.naturalHeight>0,'banner image failed to decode');

  const fallbackText=await card.locator('text=ESC Promotion').count();
  assert.equal(fallbackText,0,'fallback banner still rendered for christmas promotion');

  await page.screenshot({path:dir+'/khuyen-mai-banner-live.png',fullPage:false});
  result.status='PASS';
  result.image=imageState;
  result.fallback=false;
  save();
  console.log('PROMOTION_IMAGE_LIVE_PASS '+JSON.stringify(result));
}catch(error){
  result.status='FAIL';
  result.error=String(error?.stack||error).slice(0,3000);
  save();
  console.error('PROMOTION_IMAGE_LIVE_FAIL '+result.error);
  throw error;
}finally{
  await context.close();
  await browser.close();
}
