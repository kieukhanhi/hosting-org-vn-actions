import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';

const SITE='https://esc.vn';
const EXPECTED_SHA='a99d799dee83f16681182035a3db549125a2cae6';
const REMOVED='Những chương trình đang được ESC ưu tiên giới thiệu tới khách hàng.';
const dir='promotion-layout-live-evidence';
fs.mkdirSync(dir,{recursive:true});
const result={status:'RUNNING',source_sha:EXPECTED_SHA,page:'/khuyen-mai'};
const save=()=>fs.writeFileSync(dir+'/result.json',JSON.stringify(result,null,2));

const browser=await chromium.launch({headless:true});
const context=await browser.newContext({viewport:{width:1440,height:1000},timezoneId:'Asia/Ho_Chi_Minh'});
const page=await context.newPage();
try{
  save();
  const release=await context.request.get(SITE+'/esc-release.json?layoutqa='+Date.now(),{
    headers:{'Cache-Control':'no-cache'},timeout:30000
  });
  assert.equal(release.status(),200,'release marker HTTP '+release.status());
  const marker=await release.json();
  assert.equal(marker.commit,EXPECTED_SHA,'production source SHA mismatch');

  const response=await page.goto(SITE+'/khuyen-mai?layoutqa='+Date.now(),{
    waitUntil:'domcontentloaded',timeout:60000
  });
  assert.equal(response.status(),200,'promotion page HTTP '+response.status());
  await page.locator('#esc-promotion-center').waitFor({state:'visible',timeout:30000});

  assert.equal(await page.getByText(REMOVED,{exact:true}).count(),0,'removed subtitle is still visible');

  const otherOffers=page.getByText('Ưu đãi khác',{exact:true});
  const filters=page.locator('[data-promotion-filters]');
  const regularList=page.locator('[data-promotion-regular-list]');
  const featuredList=page.locator('[data-promotion-featured-list]');
  await otherOffers.waitFor({state:'visible',timeout:20000});
  await filters.waitFor({state:'visible',timeout:20000});
  await regularList.waitFor({state:'visible',timeout:20000});

  const [featuredBox,headingBox,filterBox,regularBox]=await Promise.all([
    featuredList.boundingBox(),otherOffers.boundingBox(),filters.boundingBox(),regularList.boundingBox()
  ]);
  assert.ok(featuredBox&&headingBox&&filterBox&&regularBox,'required layout box missing');
  assert.ok(featuredBox.y + featuredBox.height < headingBox.y + 5,'Ưu đãi khác must remain below featured offers');
  assert.ok(filterBox.y > headingBox.y,'filter must be below Ưu đãi khác');
  assert.ok(filterBox.y + filterBox.height <= regularBox.y + 5,'filter must be before regular offer cards');

  const insideRegularGroup=await filters.evaluate(el=>Boolean(el.closest('[data-promotion-group="regular"]')));
  assert.equal(insideRegularGroup,false,'filter must stay outside hideable regular group');

  await page.screenshot({path:dir+'/khuyen-mai-layout.png',fullPage:true});
  result.status='PASS';
  result.subtitle_removed=true;
  result.filter_below_other_offers=true;
  result.positions={
    featuredBottom:Math.round(featuredBox.y+featuredBox.height),
    otherOffersY:Math.round(headingBox.y),
    filterY:Math.round(filterBox.y),
    regularCardsY:Math.round(regularBox.y)
  };
  save();
  console.log('PROMOTION_LAYOUT_LIVE_PASS '+JSON.stringify(result));
}catch(error){
  result.status='FAIL';
  result.error=String(error?.stack||error).slice(0,3000);
  save();
  console.error('PROMOTION_LAYOUT_LIVE_FAIL '+result.error);
  throw error;
}finally{
  await context.close();
  await browser.close();
}
