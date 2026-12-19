import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';

const HOST='https://admin.esc.vn', PUBLIC='https://esc.vn', MEMBER='https://member.esc.vn/domain/sslsearch.php';
const OUT='ssl-phase3-evidence';
const known=[
'geotrust-quickssl-premium','geotrust-quickssl-premium-wildcard','geotrust-rapidssl','geotrust-rapidssl-wildcard','geotrust-true-businessid','geotrust-true-businessid-wildcard','geotrust-true-businessid-with-ev',
'digicert-basic-ev-ssl','digicert-basic-ov-ssl','digicert-basic-ov-ssl-wildcard','digicert-secure-site','digicert-secure-site-pro','digicert-secure-site-pro-with-ev','digicert-secure-site-with-ev',
'globalsign-alpha-wildcard-ssl','globalsign-alphassl','globalsign-dv-ssl','globalsign-ev-ssl','globalsign-ov-ssl','globalsign-ov-wildcard-ssl','globalsign-wildcard-dv-ssl',
'sectigo-essential-wildcard-dv','sectigo-ev-multi-domain-ssl-3-domains','sectigo-ev-ssl','sectigo-multi-domain-ssl-ov','sectigo-positive-ev-ssl','sectigo-positivessl-dv','sectigo-positivessl-multi-domain-dv','sectigo-positivessl-multi-domain-ev','sectigo-positivessl-wildcard-dv','sectigo-premiumssl-ov','sectigo-premiumssl-wildcard-ov','sectigo-ssl-dv'];
const provider=JSON.parse(readFileSync('scripts/data/member-products.json','utf8'));
const memberIndex=new Map(provider.map(x=>[String(x.product_id),x]));
const nameIndex=new Map(provider.map(x=>[String(x.product_name).toLowerCase(),x]));
const browser=await chromium.launch({headless:true});
mkdirSync(OUT,{recursive:true});
const save=(name,data)=>writeFileSync(OUT+'/'+name+'.json',JSON.stringify(data,null,2)+'\n');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function request(ctx,path,{headers={},optional=false}={}){
 let last;
 for(let tryNo=1;tryNo<=3;tryNo++){
  try{
   const r=await ctx.request.get(HOST+path,{headers,timeout:25000});
   if(!r.ok()){
    if(optional)return {error:'HTTP '+r.status()};
    throw new Error('HTTP '+r.status()+' '+path);
   }
   return r.json();
  }catch(e){last=e;if(tryNo===3)throw e;console.log('READ_RETRY '+path.split('?')[0]+' attempt='+tryNo);await sleep(1000*tryNo);}
 }
 throw last;
}
async function admin(ctx){
 assert.ok(process.env.WP_ADMIN_URL&&process.env.WP_ADMIN_USERNAME&&process.env.WP_ADMIN_PASSWORD,'WP admin variables missing');
 assert.equal(new URL(process.env.WP_ADMIN_URL).origin,HOST);
 const page=await ctx.newPage();
 try{
  await page.goto(HOST+'/wp-admin/',{waitUntil:'domcontentloaded',timeout:60000});
  if(await page.locator('#user_login').isVisible()){
   await page.locator('#user_login').fill(process.env.WP_ADMIN_USERNAME);
   await page.locator('#user_pass').fill(process.env.WP_ADMIN_PASSWORD);
   const m=(await page.locator('body').innerText()).match(/(\d+)\s*([+\-x×*])\s*(\d+)\s*(?:=|\?)/i);
   if(m){
    const n=m[2]==='+'?+m[1]+ +m[3]:m[2]==='-'?+m[1]-m[3]:+m[1]*+m[3];
    const field=page.locator('#loginform input[name*="captcha" i],#loginform input[id*="captcha" i],#loginform input[type="number"]').first();
    assert.ok(await field.count());await field.fill(String(n));
   }
   await Promise.all([page.waitForURL(u=>u.pathname.includes('/wp-admin'),{timeout:30000}),page.locator('#wp-submit').click()]);
  }
  assert.ok(page.url().startsWith(HOST+'/wp-admin/'),'WP admin login failed');
  const r=await ctx.request.get(HOST+'/wp-admin/admin-ajax.php?action=rest-nonce');
  const nonce=(await r.text()).trim();
  assert.ok(r.ok()&&/^[a-z0-9]{10}$/i.test(nonce),'REST nonce unavailable');
  return {'X-WP-Nonce':nonce};
 }finally{await page.close();}
}
const norm=x=>String(x??'').replace(/\s+/g,' ').trim();
const acfValue=x=>typeof x==='object'&&x!==null&&'value' in x?x.value:x;
const safeNum=x=>Number(x??0)||0;
async function pageSnapshot(p,url){
 const response=await p.goto(url,{waitUntil:'domcontentloaded',timeout:45000});
 assert.equal(response.status(),200,'Public URL '+url);
 await p.waitForLoadState('networkidle',{timeout:9000}).catch(()=>{});
 return p.evaluate(()=>{
  const buy=[...document.querySelectorAll('a[data-esc-buy-now]')].map(a=>({
   label:a.textContent.trim(),href:a.getAttribute('href'),member_id:a.getAttribute('data-esc-member-id'),
   member_type:a.getAttribute('data-esc-member-type'),is_domain:a.getAttribute('data-esc-is-domain'),
   product_ref:a.closest('[data-esc-builder-product-id]')?.getAttribute('data-esc-builder-product-id')||null,
   card_summary:a.closest('article,li,[data-esc-product-card]')?.textContent?.replace(/\s+/g,' ').slice(0,150)||''
  }));
  const detail=document.querySelector('[data-member-product-id]');
  const related=[...document.querySelectorAll('a[href*="/san-pham/"]')].map(a=>({
   title:a.textContent.trim().replace(/\s+/g,' ').slice(0,100),href:a.getAttribute('href')
  })).filter(x=>x.href&&x.title);
  return {title:document.title,pathname:location.pathname,heading:[...document.querySelectorAll('h1')].map(x=>x.textContent.trim()),buy,
    detail:detail?{member_id:detail.getAttribute('data-member-product-id'),member_type:detail.getAttribute('data-member-service-type')}:null,
    related:related.slice(0,25),
    text:document.body.innerText.replace(/\s+/g,' ').slice(0,5000)};
 });
}
try{
 const ctx=await browser.newContext({viewport:{width:1366,height:900}});
 const hdr=await admin(ctx);
 const snapshots=[];
 for(const slug of known){
  const rows=await request(ctx,'/wp-json/wp/v2/product?slug='+encodeURIComponent(slug)+'&context=edit',{headers:hdr});
  assert.equal(rows.length,1,'Cannot uniquely resolve '+slug);
  const x=rows[0];assert.equal(x.slug,slug);
  const acf=x.acf||{};
  const mem=norm(acfValue(acf.member_product_id));
  const tld=norm(acfValue(acf.tld));
  const ref=memberIndex.get(mem);
  const byName=nameIndex.get(tld.toLowerCase());
  const wc=await request(ctx,'/wp-json/wc/v3/products/'+x.id+'?context=edit',{headers:hdr,optional:true});
  const raw=x.content?.raw||'',short=x.excerpt?.raw||'';
  const warranties=[...raw.matchAll(/(?:Chính sách bảo hiểm|bảo hành|warranty|bảo hiểm)\s*[:：]?\s*(?:<[^>]+>)?\s*([0-9.,]+\s*(?:\$|USD|đồng)?)/gi)].map(z=>z[1]);
  const identifiers={
   wp_id:x.id,slug:x.slug,title:norm(x.title?.raw||x.title?.rendered),wp_status:x.status,lang:acfValue(acf.product_lang),
   woo_sku:wc?.sku??null,woo_status:wc?.status??null,catalog_visibility:wc?.catalog_visibility??null,
   woo_purchasable:wc?.purchasable??null,wc_query_error:wc?.error??null,
   member_product_id:mem||null,acf_tld:tld||null,member_type:acfValue(acf.member_service_type)||null,
   member_id_exists:!!ref,member_product_name:ref?.product_name||null,tld_member_id:byName?.product_id||null,
   mapping_state:!mem?'MISSING_ID':!ref?'ID_NOT_IN_MEMBER_EXPORT':tld&&ref.product_name.toLowerCase()!==tld.toLowerCase()?'ID_TLD_MISMATCH':'MATCHED',
   price_register_sale:safeNum(x.prices?.price_register_sale),price_register:safeNum(x.prices?.price_register),
   warranties,has_san_note:/Tên miền bổ sung \(SAN\)/i.test(raw),
   multi_domain:/multi.domain|multi domain|ucc|san/i.test(slug),related_to_legacy:false,
  };
  snapshots.push(identifiers);
  console.log('SSL_PRODUCT '+JSON.stringify(identifiers));
 }
 const search=await request(ctx,'/wp-json/wp/v2/product?search=sectigo&status=publish&per_page=100&context=edit',{headers:hdr});
 assert.ok(Array.isArray(search));
 const sectigoAll=search.map(x=>({id:x.id,slug:x.slug,name:norm(x.title?.raw||x.title?.rendered),status:x.status,
  price:safeNum(x.prices?.price_register_sale),tld:norm(acfValue(x.acf?.tld)),member_product_id:norm(acfValue(x.acf?.member_product_id)),
  in_33:known.includes(x.slug)}));
 const legacy=sectigoAll.filter(x=>!x.in_33);
 console.log('SECTIGO_CATALOG '+JSON.stringify({total:sectigoAll.length,legacy}));
 save('woo-member-inventory',snapshots);save('sectigo-catalog',sectigoAll);
 const test=await ctx.newPage();
 const memberResp=await test.goto(MEMBER,{waitUntil:'domcontentloaded',timeout:45000});
 assert.equal(memberResp.status(),200,'Member public catalogue');
 await test.waitForLoadState('networkidle',{timeout:10000}).catch(()=>{});
 const memberHtml=await test.evaluate(()=>{
  const rows=[...document.querySelectorAll('tr')].map(x=>x.innerText.replace(/\s+/g,' ').trim()).filter(x=>x);
  const select=[...document.querySelectorAll('select')].map(s=>({name:s.name,options:[...s.options].map(o=>({label:o.text,value:o.value}))}));
  const lines=document.body.innerText.split('\n').map(x=>x.trim()).filter(Boolean);
  return {title:document.title,rows:rows.filter(x=>/SSL|Cert|GlobalSign|DigiCert|TrueBiz|Sectigo|Rapid/i.test(x)).slice(0,100),
   select:select.filter(s=>/ssl|cert|brand/i.test(s.name)).slice(0,10),lines:lines.filter((x,i)=>/SSL|Cert|GlobalSign|DigiCert|TrueBiz|Sectigo|Rapid/i.test(x)).slice(0,140)};
 });
 save('member-public-catalog',memberHtml);
 console.log('MEMBER_PUBLIC '+JSON.stringify({title:memberHtml.title,sslRows:memberHtml.rows.slice(0,25),sslLabels:memberHtml.lines.slice(0,50)}));
 const publicPage=await pageSnapshot(test,PUBLIC+'/chung-chi-so-sectigo');
 save('sectigo-category-cta',publicPage);
 console.log('SECTIGO_PAGE '+JSON.stringify({buy:publicPage.buy,related:publicPage.related}));
 const detailInfo=[];
 const sampleSlugs=['sectigo-positivessl-multi-domain-dv','sectigo-multi-domain-ssl-ov','sectigo-ev-ssl','geotrust-true-businessid','digicert-secure-site'];
 for(const slug of sampleSlugs){
  const x=await pageSnapshot(test,PUBLIC+'/san-pham/'+slug);
  detailInfo.push({slug,...x});
  console.log('DETAIL_CTA '+JSON.stringify({slug,member:x.detail,buy:x.buy,related:x.related.slice(0,12)}));
 }
 for(const p of legacy.slice(0,12)){
  const url=PUBLIC+'/san-pham/'+p.slug;
  try{
   const x=await pageSnapshot(test,url);
   detailInfo.push({slug:p.slug,...x});
   console.log('LEGACY_PUBLIC '+JSON.stringify({slug:p.slug,status:200,member:x.detail,heading:x.heading,price:p.price,related:x.related.slice(0,7)}));
  }catch(e){console.log('LEGACY_PUBLIC_ERROR '+JSON.stringify({slug:p.slug,error:String(e).slice(0,180)}));}
 }
 save('detail-cta',detailInfo);
 const total=snapshots.length,withMember=snapshots.filter(x=>x.mapping_state==='MATCHED').length,
       missing=snapshots.filter(x=>x.mapping_state!=='MATCHED'),legacyPublished=legacy.length;
 const summary={timestamp:new Date().toISOString(),total_ssl:total,member_mapping_exact:withMember,
  member_mapping_not_exact:missing.map(x=>({slug:x.slug,status:x.mapping_state,member_product_id:x.member_product_id,acf_tld:x.acf_tld})),
  woocommerce_sku_filled:snapshots.filter(x=>x.woo_sku).length,woocommerce_sku_absent:snapshots.filter(x=>!x.woo_sku).length,
  supplier_sku_confirmed:0,
  sectigo_catalog_total:sectigoAll.length,sectigo_legacy_published:legacyPublished,
  member_public_page_retrieved:true,
  php_or_cms_writes:0,cart_orders_created:0,member_cart_mutations:0,
  caveat:'Member product ID is not a CA/distributor certificate SKU. Provider warranty and SAN commercial terms require current distributor SKU/pricelist and policy.'};
 save('summary',summary);
 console.log('PHASE3_READ_ONLY_PASS '+JSON.stringify(summary));
 await ctx.close();
}finally{await browser.close();}
