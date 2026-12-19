import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdirSync,writeFileSync } from 'node:fs';

const site='https://esc.vn',admin='https://admin.esc.vn';
const old='tên miền phụ cùng một cấp (*.example.com, không gồm a.b.example.com; tên miền gốc khi có SAN)';
const replacement='tất cả tên miền phụ cùng cấp và tên miền gốc khi có SAN';
const mapping=[
 {id:778,slug:'globalsign-alpha-wildcard-ssl',listing:'/chung-chi-so-globalsign'},
 {id:947,slug:'globalsign-wildcard-dv-ssl',listing:'/chung-chi-so-globalsign'},
 {id:769,slug:'globalsign-ov-wildcard-ssl',listing:'/chung-chi-so-globalsign'},
 {id:944,slug:'sectigo-positivessl-wildcard-dv',listing:'/chung-chi-so-sectigo'},
 {id:954,slug:'sectigo-essential-wildcard-dv',listing:'/chung-chi-so-sectigo'},
 {id:952,slug:'sectigo-premiumssl-wildcard-ov',listing:'/chung-chi-so-sectigo'}
];
const dir='ssl-wildcard-wording-qa';mkdirSync(dir,{recursive:true});
const browser=await chromium.launch({headless:true});const evidence=[];
const clean=x=>String(x).replace(/\s+/g,' ').trim();
try{
 const ctx=await browser.newContext({viewport:{width:1366,height:900}});
 for(const row of mapping){
  const resp=await ctx.request.get(admin+'/wp-json/wp/v2/product/'+row.id+'?_fields=id,slug,status,content,excerpt',{timeout:30000});
  assert.equal(resp.status(),200);
  const json=await resp.json();assert.equal(json.slug,row.slug);
  for(const key of ['content','excerpt']){
   const text=clean(json[key]?.rendered);
   assert.ok(text.includes(replacement),'WordPress missing '+row.id+' '+key);
   assert.ok(!text.includes(old),'Old wording remains '+row.id+' '+key);
  }
  console.log('WILDCARD_SOURCE_QA_PASS id='+row.id+' fields=content,excerpt');
 }
 await ctx.close();
 for(const width of [1366,390]){
  const context=await browser.newContext({viewport:{width,height:900}});const page=await context.newPage();
  for(const listing of ['/chung-chi-so-globalsign','/chung-chi-so-sectigo']){
   const r=await page.goto(site+listing,{waitUntil:'domcontentloaded',timeout:50000});
   assert.equal(r.status(),200,'Listing '+listing);
   const rows=mapping.filter(p=>p.listing===listing);
   for(const item of rows){
    const card=page.locator('[data-esc-ssl-product-id="'+item.id+'"]');
    assert.equal(await card.count(),1,'Card id '+item.id+' '+listing);
    const text=clean(await card.innerText());
    assert.ok(text.includes(replacement),'Card new text missing '+item.id+' '+listing);
    assert.ok(!text.includes(old),'Card still old '+item.id);
    const a=card.locator('a[data-nav-link]').first();
    assert.equal(await a.getAttribute('href'),'/san-pham/'+item.slug);
   }
   console.log('WILDCARD_CATEGORY_QA_PASS '+listing+' width='+width+' products='+rows.length);
  }
  for(const item of mapping){
   const path='/san-pham/'+item.slug;
   const r=await page.goto(site+path,{waitUntil:'domcontentloaded',timeout:50000});
   assert.equal(r.status(),200);
   const text=clean(await page.locator('body').innerText());
   assert.ok(text.includes(replacement),'Detail new text missing '+item.slug+' width '+width);
   assert.ok(!text.includes(old),'Detail old text '+item.slug+' width '+width);
   const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+3);
   assert.equal(overflow,false,'Overflow '+item.slug+' width '+width);
   evidence.push({id:item.id,slug:item.slug,width,wording:'PASS',overflow:false});
   console.log('WILDCARD_DETAIL_QA_PASS '+item.slug+' width='+width);
  }
  await context.close();
 }
 writeFileSync(dir+'/qa.json',JSON.stringify(evidence,null,2)+'\n');
 console.log('WILDCARD_PUBLIC_QA_PASS '+JSON.stringify({products:6,sourceFields:12,listingPages:2,detailChecks:evidence.length,widths:[1366,390],cmsWrites:0,cartMutations:0}));
}finally{await browser.close();}
