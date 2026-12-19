import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {mkdirSync,writeFileSync} from 'node:fs';
const base='https://esc.vn',path='/chung-chi-so-sectigo';
const browser=await chromium.launch({headless:true}),output='ssl-phase3-cta-qa';
mkdirSync(output,{recursive:true});
const evidence=[];
try{
 for(const width of [1366,390]){
  const ctx=await browser.newContext({viewport:{width,height:900}});
  const p=await ctx.newPage();
  const check=async(rel)=>{
   const r=await p.goto(base+rel,{waitUntil:'domcontentloaded',timeout:45000});
   assert.equal(r.status(),200,'Route '+rel);
  };
  await check(path);
  const unmapped=p.locator('a[href="/san-pham/sectigo-positivessl-multi-domain-ev"]');
  assert.equal(await unmapped.count(),1);
  assert.equal(await unmapped.getAttribute('data-esc-buy-now'),null,'Missing Member mapping should not be cart CTA');
  assert.match(await unmapped.innerText(),/Xem chi tiết|Tư vấn/);
  const mapped=p.locator('a[data-esc-buy-now][href="/san-pham/sectigo-ev-multi-domain-ssl-3-domains"]');
  assert.equal(await mapped.count(),1,'Valid Member cart CTA removed');
  assert.equal(await mapped.getAttribute('data-esc-member-id'),'101400');
  assert.equal(await mapped.getAttribute('data-esc-member-type'),'ssl');
  console.log('CATEGORY_CTA_QA_PASS '+width);
  await p.screenshot({path:output+'/sectigo-'+width+'.png',fullPage:true,timeout:25000});
  await check('/san-pham/sectigo-positivessl-multi-domain-ev');
  const product=p.locator('#data-content-wrapper');
  assert.equal(await product.getAttribute('data-member-product-id'),'');
  assert.equal(await product.getAttribute('data-member-service-type'),'ssl');
  assert.equal(await p.locator('#main-action-btn').count(),0,'Unmapped product should not present Add to cart');
  const contact=p.locator('#data-content-wrapper').getByRole('link',{name:/Liên hệ tư vấn|Contact for advice/});
  assert.equal(await contact.count(),1);
  const href=await contact.getAttribute('href');
  assert.ok(href&&href.startsWith('/')&&!href.includes('san-pham/'),'Contact link must be an internal real page');
  assert.match(await p.locator('body').innerText(),/Gói này chưa có mã đăng ký trực tuyến|Online Member registration is not configured/);
  const linkCheck=await p.request.get(base+href,{timeout:20000});
  assert.equal(linkCheck.status(),200,'Contact route');
  await p.screenshot({path:output+'/unmapped-'+width+'.png',fullPage:true,timeout:25000});
  evidence.push({width,category_missing_id_cta:'consultation',category_valid_cta:'101400',detail_cta:href});
  console.log('DETAIL_CONTACT_QA_PASS '+width+' '+href);
  await check('/san-pham/sectigo-multi-domain-ssl-ov');
  assert.equal(await p.locator('#data-content-wrapper').getAttribute('data-member-product-id'),'101900');
  assert.equal(await p.locator('#main-action-btn').count(),1,'Valid product purchase button removed');
  console.log('EXISTING_MEMBER_CTA_QA_PASS '+width);
  await ctx.close();
 }
 writeFileSync(output+'/qa.json',JSON.stringify(evidence,null,2));
 console.log('PHASE3_CTA_PUBLIC_QA_PASS widths=1366,390 writes=0 cart_mutations=0 orders_created=0');
}finally{await browser.close();}
