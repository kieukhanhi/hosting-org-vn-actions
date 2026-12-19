import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
const targets=[
  [
    "geotrust-rapidssl",
    "RapidSSL",
    550000,
    510000
  ],
  [
    "geotrust-rapidssl-wildcard",
    "RapidSSLWildCard",
    2790000,
    4990000
  ],
  [
    "geotrust-quickssl-premium",
    "QuickSSLPremium",
    1470000,
    2690000
  ],
  [
    "geotrust-quickssl-premium-wildcard",
    "GeoTrustQuickSSLPremiumWildcard",
    6800000,
    7130000
  ],
  [
    "geotrust-true-businessid",
    "TrueBizID",
    2890000,
    3170000
  ],
  [
    "geotrust-true-businessid-wildcard",
    "TrueBizIDWildcard",
    11950000,
    11960000
  ],
  [
    "geotrust-true-businessid-with-ev",
    "TrueBizIDEV",
    5250000,
    5750000
  ],
  [
    "globalsign-dv-ssl",
    "GlobalSignDVSSL",
    6474000,
    4580000
  ],
  [
    "globalsign-wildcard-dv-ssl",
    "GlobalSignWildcardSSL",
    22074000,
    17230000
  ],
  [
    "globalsign-ov-ssl",
    "GlobalSignOVSSL",
    9074000,
    6880000
  ],
  [
    "globalsign-ov-wildcard-ssl",
    "GlobalSignOVWildcardSSL",
    24674000,
    19530000
  ],
  [
    "globalsign-ev-ssl",
    "GlobalSignEVSSL",
    23374000,
    21590000
  ],
  [
    "digicert-basic-ov-ssl",
    "DigicertBasicOVSSL",
    6100000,
    7790000
  ],
  [
    "digicert-basic-ov-ssl-wildcard",
    "DigicertBasicOVSSLWildcard",
    23580000,
    28152000
  ],
  [
    "digicert-basic-ev-ssl",
    "DigicertBasicEVSSL",
    10950000,
    11990000
  ],
  [
    "digicert-secure-site",
    "DigicertSecureSite",
    14904000,
    12690000
  ],
  [
    "digicert-secure-site-pro",
    "DigicertSecureSitePro",
    27400000,
    32990000
  ],
  [
    "digicert-secure-site-with-ev",
    "DigicertSecureSitewithEV",
    27250000,
    29890000
  ],
  [
    "digicert-secure-site-pro-with-ev",
    "DigicertSecureSiteProwithEV",
    40950000,
    46850000
  ]
];
const host='https://admin.esc.vn',pub='https://esc.vn',dir='ssl-member-price-evidence';
mkdirSync(dir,{recursive:true});
const save=(n,v)=>writeFileSync(dir+'/'+n+'.json',JSON.stringify(v,null,2));
const load=n=>JSON.parse(readFileSync(dir+'/'+n+'.json','utf8'));
const browser=await chromium.launch();
const ctx=await browser.newContext({viewport:{width:1440,height:1000}});
const page=await ctx.newPage();
async function auth(){
 assert.ok(process.env.WP_ADMIN_URL&&process.env.WP_ADMIN_USERNAME&&process.env.WP_ADMIN_PASSWORD,'Missing configured credentials');
 assert.equal(new URL(process.env.WP_ADMIN_URL).origin,host);
 await page.goto(host+'/wp-admin/',{waitUntil:'domcontentloaded',timeout:60000});
 if(await page.locator('#user_login').isVisible()){
  await page.locator('#user_login').fill(process.env.WP_ADMIN_USERNAME);
  await page.locator('#user_pass').fill(process.env.WP_ADMIN_PASSWORD);
  const m=(await page.locator('body').innerText()).match(/(\d+)\s*([+\-x×*])\s*(\d+)\s*(?:=|\?)/i);
  if(m){const a=m[2]==='+'?+m[1]+ +m[3]:m[2]==='-'?+m[1]-m[3]:+m[1]*+m[3];const f=page.locator('#loginform input[name*="captcha" i],#loginform input[id*="captcha" i],#loginform input[type="number"]').first();assert.ok(await f.count());await f.fill(String(a));}
  await Promise.all([page.waitForURL(u=>u.pathname.includes('/wp-admin'),{timeout:30000}),page.locator('#wp-submit').click()]);
 }
 assert.ok(page.url().startsWith(host+'/wp-admin/'),'Auth failed');
 const n=await ctx.request.get(host+'/wp-admin/admin-ajax.php?action=rest-nonce',{timeout:20000});
 const nonce=(await n.text()).trim();assert.ok(n.ok()&&/^[a-z0-9]{10}$/i.test(nonce),'Missing nonce');
 return {'X-WP-Nonce':nonce};
}
let headers;
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const eq=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const changedKeys=(a,b)=>[...new Set([...Object.keys(a),...Object.keys(b)])].filter(k=>!eq(a[k],b[k]));
function assertProtected(a,b,label){const changed=changedKeys(a,b);assert.ok(!changed.length,label+' fields='+changed.join(','));}
const protect=x=>Object.fromEntries(Object.entries(x).filter(([k])=>!['prices','price','modified','modified_gmt','yoast_head','yoast_head_json','_links','class_list'].includes(k)));
const wcProtect=x=>Object.fromEntries(Object.entries(x).filter(([k])=>!['regular_price','sale_price','price','on_sale','date_modified','date_modified_gmt','price_html','_links','related_ids','prices','yoast_head','yoast_head_json'].includes(k)));
async function read(path){const r=await ctx.request.get(host+path,{headers,timeout:25000});assert.equal(r.status(),200,'GET '+path+' HTTP '+r.status());return r.json();}
const wp=id=>read('/wp-json/wp/v2/product/'+id+'?context=edit');
const wc=id=>read('/wp-json/wc/v3/products/'+id+'?context=edit');
async function update(id,patch){const r=await ctx.request.put(host+'/wp-json/wc/v3/products/'+id,{headers,data:patch,timeout:30000});assert.equal(r.status(),200,'WC price update '+id+' HTTP '+r.status());}
const fmt=n=>new Intl.NumberFormat('vi-VN').format(n);
async function memberPrices(){
 const tab=await ctx.newPage();
 try{
  const r=await tab.goto('https://member.esc.vn/domain/sslsearch.php',{waitUntil:'domcontentloaded',timeout:45000});assert.equal(r.status(),200);
  await tab.waitForLoadState('networkidle',{timeout:10000}).catch(()=>{});
  const lines=(await tab.locator('body').innerText()).split('\n').map(s=>s.trim());
  const out={};
  for(const [slug,key,old,expected] of targets){
   const idx=lines.map((s,i)=>s===key?i:-1).filter(i=>i>=0);assert.equal(idx.length,1,'Member name '+key);
   const match=lines.slice(idx[0]+1,idx[0]+12).filter(s=>/^\d[\d.]+ vnđ\/năm$/i.test(s));
   assert.equal(match.length,1,'Member price '+key);
   const actual=Number(match[0].replace(/[^0-9]/g,''));assert.equal(actual,expected,'Member changed since approved comparison '+key);
   out[key]=actual;
  }
  save('member',out);return out;
 }finally{await tab.close();}
}
async function apply(){
 const member=await memberPrices();headers=await auth();const plan=[],originals=new Map();
 for(const [slug,key,reported,expected] of targets){
  const matches=await read('/wp-json/wp/v2/product?context=edit&slug='+encodeURIComponent(slug));assert.equal(matches.length,1,'Unique slug '+slug);
  const id=matches[0].id,x=await wp(id),y=await wc(id),lang=x.acf?.product_lang;
  assert.equal(x.status,'publish');assert.equal(x.slug,slug);assert.equal(typeof lang==='string'?lang:lang?.value,'vi','Locale '+slug);
  assert.equal(y.id,id);assert.equal(y.slug,slug);assert.equal(y.type,'simple','Not simple '+slug);
  assert.equal(x.prices.variations.length,0,'Variations '+slug);
  assert.equal(Number(y.price),Number(x.prices.price_register_sale),'WC active vs published price '+slug);
  assert.ok(!y.date_on_sale_from&&!y.date_on_sale_to,'Scheduled price needs review '+slug);
  const target=member[key], before={regular_price:y.regular_price,sale_price:y.sale_price};
  let after;
  if(Number(y.price)===target)after=before;
  else if(Number(y.sale_price)>0&&Number(y.regular_price)>target)after={regular_price:y.regular_price,sale_price:String(target)};
  else after={regular_price:String(target),sale_price:''};
  plan.push({id,slug,key,title:x.title.raw,reported,before,after,target,current:Number(y.price)});
  originals.set(id,{x,y});
  console.log('PRICE_PLAN',id,slug,Number(y.price),'->',target,'regular',before.regular_price,'->',after.regular_price,'sale',before.sale_price,'->',after.sale_price);
 }
 assert.equal(new Set(plan.map(p=>p.id)).size,19);save('plan',plan);
 const attempted=[],result=[];
 try{
  for(const p of plan){
   const {x,y}=originals.get(p.id);
   const current=await wc(p.id);assertProtected(wcProtect(current),wcProtect(y),'Concurrent WC change '+p.id);
   assert.equal(current.regular_price,p.before.regular_price,'Concurrent regular price '+p.id);assert.equal(current.sale_price,p.before.sale_price,'Concurrent sale price '+p.id);
   assertProtected(protect(await wp(p.id)),protect(x),'Concurrent WP change '+p.id);
   if(!eq(p.before,p.after)){
    attempted.push(p);
    const patch=Object.fromEntries(Object.entries(p.after).filter(([k,v])=>v!==p.before[k]));
    await update(p.id,patch);
   }
   const z=await wc(p.id),w=await wp(p.id);
   assert.equal(Number(z.price),p.target,'WC price '+p.id);
   assert.equal(Number(w.prices.price_register_sale),p.target,'WP price '+p.id);
   if(z.prices?.price_register_sale!==undefined)assert.equal(Number(z.prices.price_register_sale),p.target,'WC derived price '+p.id);
   assert.equal(z.regular_price,p.after.regular_price);assert.equal(z.sale_price,p.after.sale_price);
   assertProtected(wcProtect(z),wcProtect(y),'Protected Woo fields changed '+p.id);
   assertProtected(protect(w),protect(x),'Protected WP fields changed '+p.id);
   result.push({id:p.id,slug:p.slug,old:p.current,new:p.target,status:eq(p.before,p.after)?'UNCHANGED':'UPDATED'});
   save('result',result);console.log('CMS_READBACK_PASS',p.id,p.slug,p.target);
  }
  for(const p of plan){const z=await wc(p.id),w=await wp(p.id);assert.equal(Number(z.price),p.target,'Final WC price '+p.id);assert.equal(Number(w.prices.price_register_sale),p.target,'Final WP price '+p.id);assert.equal(z.regular_price,p.after.regular_price);assert.equal(z.sale_price,p.after.sale_price);console.log('FINAL_PRICE_PASS',p.id,p.slug,p.target);}
 }catch(e){
  const errors=[];
  for(const p of attempted.reverse())try{
   const y=await wc(p.id);
   if(y.regular_price===p.before.regular_price&&y.sale_price===p.before.sale_price)continue;
   assert.equal(y.regular_price,p.after.regular_price,'Refuse concurrent rollback');
   assert.equal(y.sale_price,p.after.sale_price,'Refuse concurrent rollback');
   await update(p.id,p.before);
   const z=await wc(p.id);assert.equal(z.regular_price,p.before.regular_price);assert.equal(z.sale_price,p.before.sale_price);
  }catch(err){errors.push({id:p.id,error:String(err.message)});}
  save('rollback',{error:String(e.message),errors});console.log('ROLLBACK',JSON.stringify({error:e.message,errors}));throw e;
 }
 writeFileSync(dir+'/changed.txt',String(result.filter(x=>x.status==='UPDATED').length));console.log('CMS_PASS count=19 changed='+attempted.length+' skipped_unchanged='+(plan.length-attempted.length)+' temporary_created=0 cleanup_remaining=0');
}
async function qa(){
 const plan=load('plan');
 for(const p of plan){
  const tab=await ctx.newPage();
  try{
   const url=pub+'/san-pham/'+p.slug;
   const r=await tab.goto(url,{waitUntil:'domcontentloaded',timeout:45000});assert.equal(r.status(),200);assert.equal(new URL(tab.url()).pathname,'/san-pham/'+p.slug);
   const info=await tab.evaluate(({title,price})=>{const txt=(document.querySelector('main')?.innerText||document.body.innerText).split('Sản phẩm tương tự')[0];return {heading:[...document.querySelectorAll('h1,h2,h3')].some(h=>h.textContent.trim()===title),price:txt.includes(price),excerpt:txt.slice(0,450)};},{title:p.title,price:fmt(p.target)});
   assert.ok(info.heading&&info.price,'Public detail '+p.slug+' '+JSON.stringify(info));
   console.log('DETAIL_PRICE_PASS',p.slug,p.target);
  }finally{await tab.close();}
 }
 const categories=[['geotrust','chung-chi-so-geotrust'],['globalsign','chung-chi-so-globalsign'],['digicert','chung-chi-so-digicert-2']];
 for(const [prefix,path] of categories){
  const tab=await ctx.newPage();
  try{
   const r=await tab.goto(pub+'/'+path,{waitUntil:'domcontentloaded',timeout:45000});assert.equal(r.status(),200);
   for(const p of plan.filter(x=>x.slug.startsWith(prefix))){
    const ok=await tab.evaluate(({slug,price})=>{const links=[...document.querySelectorAll('a[href]')].filter(a=>new URL(a.href,location.origin).pathname==='/san-pham/'+slug);for(const a of links){let e=a;for(let i=0;i<8&&e;i++,e=e.parentElement){const unique=new Set([...e.querySelectorAll('a[href]')].map(l=>new URL(l.href,location.origin).pathname).filter(v=>v.startsWith('/san-pham/')));if(unique.size>1)break;if((e.innerText||'').includes(price))return true;}}return false;},{slug:p.slug,price:fmt(p.target)});
    assert.ok(ok,'Category price '+p.slug+' '+p.target);console.log('CATEGORY_PRICE_PASS',p.slug,p.target);
   }
  }finally{await tab.close();}
 }
 console.log('PUBLIC_QA_PASS products=19 categories=3');
}
try{if(process.argv[2]==='apply')await apply();else if(process.argv[2]==='qa')await qa();else throw Error('Invalid mode');}finally{await browser.close();}
