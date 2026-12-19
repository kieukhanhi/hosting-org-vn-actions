import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';

const SITE='https://esc.vn';
const SHA='b0fba6cdd554eda47ad9ccbf53cd1c23b5578f90';
const dir='promotion-description-break-evidence';
fs.mkdirSync(dir,{recursive:true});
const result={status:'RUNNING',source_sha:SHA,page:'/khuyen-mai',title:'Miễn phí .BIZ.VN'};
const save=()=>fs.writeFileSync(dir+'/result.json',JSON.stringify(result,null,2));

const browser=await chromium.launch({headless:true});
const context=await browser.newContext({viewport:{width:1440,height:1000},timezoneId:'Asia/Ho_Chi_Minh'});
const page=await context.newPage();
try{
  save();
  const release=await context.request.get(SITE+'/esc-release.json?descqa='+Date.now(),{headers:{'Cache-Control':'no-cache'},timeout:30000});
  assert.equal(release.status(),200);
  const marker=await release.json();
  assert.equal(marker.commit,SHA,'source SHA mismatch');

  const res=await page.goto(SITE+'/khuyen-mai?descqa='+Date.now(),{waitUntil:'domcontentloaded',timeout:60000});
  assert.equal(res.status(),200);

  const card=page.locator('[data-promotion-card]').filter({has:page.getByRole('heading',{name:'Miễn phí .BIZ.VN',exact:true})}).first();
  await card.waitFor({state:'visible',timeout:30000});
  const desc=card.locator('h3 + p').first();
  await desc.waitFor({state:'visible',timeout:10000});

  const state=await desc.evaluate(el=>({
    textContent:el.textContent||'',
    innerText:el.innerText||'',
    whiteSpace:getComputedStyle(el).whiteSpace,
    html:el.innerHTML
  }));

  assert.ok(!state.textContent.includes('<br>')&&!state.html.includes('&lt;br&gt;'),'literal <br> is still visible');
  assert.equal(state.whiteSpace,'pre-line','description is not using pre-line whitespace');
  assert.ok(state.textContent.includes('\n'),'description has no line break text node');
  const lines=state.innerText.split(/\n+/).map(x=>x.trim()).filter(Boolean);
  assert.ok(lines.length>=4,'expected at least 4 rendered description lines');

  result.status='PASS';
  result.lines=lines;
  result.whiteSpace=state.whiteSpace;
  save();
  await page.screenshot({path:dir+'/bizvn-description.png',fullPage:false});
  console.log('PROMOTION_DESCRIPTION_BREAK_PASS '+JSON.stringify(result));
}catch(error){
  result.status='FAIL';result.error=String(error?.stack||error).slice(0,2500);save();throw error;
}finally{
  await context.close();await browser.close();
}
