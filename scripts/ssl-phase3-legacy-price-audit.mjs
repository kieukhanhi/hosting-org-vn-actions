import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const host='https://admin.esc.vn',base='https://member.esc.vn/domain/sslsearch.php';
const pairs=[
 {member:'SectigoPremiumSSLWildcard',old:'sectigo-premiumssl-wildcard',current:'sectigo-premiumssl-wildcard-ov',memberId:'101600'},
 {member:'SectigoSSLWildcard',old:'sectigo-ssl-wildcard',current:'sectigo-essential-wildcard-dv',memberId:'100900'},
 {member:'SectigoSSL',old:'sectigo-ssl',current:'sectigo-ssl-dv',memberId:'100800'}
];
const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage();
 const resp=await page.goto(base,{waitUntil:'domcontentloaded',timeout:45000});assert.equal(resp.status(),200);
 await page.waitForLoadState('networkidle',{timeout:10000}).catch(()=>{});
 const lines=(await page.locator('body').innerText()).split('\n').map(s=>s.trim()).filter(Boolean);
 async function wp(slug){
  const r=await page.request.get(host+'/wp-json/wp/v2/product?slug='+encodeURIComponent(slug)+'&status=publish&_fields=id,slug,title,acf,prices',{timeout:25000});assert.equal(r.status(),200);
  const q=await r.json();assert.equal(q.length,1,'unique slug '+slug);
  const p=q[0];return {id:p.id,slug:p.slug,price:Number(p.prices?.price_register_sale),member_id:String(p.acf?.member_product_id||'').trim()};
 }
 const out=[];
 for(const info of pairs){
  const occurrences=lines.map((s,i)=>s===info.member?i:-1).filter(i=>i>=0);
  console.log('MEMBER_PRICE_SOURCE_LINES '+JSON.stringify({code:info.member,windows:occurrences.map(i=>lines.slice(i,i+15))}));
  const prices=occurrences.map(i=>{
   const window=lines.slice(i+1,i+20);
   const nextProduct=window.indexOf('Chọn chứng chỉ này');
   const section=nextProduct>=0?window.slice(0,nextProduct):window.slice(0,9);
   const found=section.filter(x=>/^\d[\d.]+\s*vnđ\/năm$/i.test(x));
   return found.length===1?Number(found[0].replace(/[^0-9]/g,'')):null;
  });
  const old=await wp(info.old),current=await wp(info.current);
  assert.equal(occurrences.length,1,'Unique Member plan '+info.member);
  assert.equal(prices[0],current.price,'Current ESC price differs Member plan '+info.member);
  const match=old.member_id===info.memberId&&current.member_id===info.memberId;
  assert.ok(match,'Member ID mapping changed '+info.member);
  const record={label:info.member,member_id:info.memberId,member_occurrences:occurrences.length,member_prices:prices,old,current,
   old_price_same_as_current:old.price===current.price,
   exact_reseller_price_known:prices.length===1&&prices[0]!==null};
  out.push(record);console.log('LEGACY_PRICE_PAIR '+JSON.stringify(record));
 }
 const summary={checked:out.length,sharedMemberIDsVerified:out.filter(x=>x.old.member_id===x.current.member_id).length,
  priceConflicts:out.filter(x=>!x.old_price_same_as_current).length,
  private_orders_created:0,source_writes:0};
 console.log('LEGACY_PRICE_READ_ONLY_PASS '+JSON.stringify(summary));
}finally{await browser.close();}
