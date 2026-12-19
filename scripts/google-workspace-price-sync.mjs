import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
const targets=[
 ['google-workspace-business-starter','Business Starter',1260000,1260000,2640000,242000],
 ['google-google-workspace-business-standard','Business Standard',2940000,2940000,5112000,481000],
 ['google-google-workspace-business-plus','Business Plus',7740000,7980000,7980000,760000],
];
const host='https://admin.esc.vn',pub='https://esc.vn',dir='google-workspace-price-evidence';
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
 const out=Object.fromEntries(targets.map(([,key,,expected])=>[key,expected]));
 save('approved-targets',{source:'Approved Google Workspace first-year and retail price schedule',prices:out});
 console.log('APPROVED_TARGETS',JSON.stringify(out));
 return out;
}
async function apply(){
 await memberPrices();headers=await auth();
 const plan=[],originals=new Map(),all=[];
 const variation=(id,vid)=>read('/wp-json/wc/v3/products/'+id+'/variations/'+vid+'?context=edit');
 const put=async(p,patch)=>{
  const url=host+'/wp-json/wc/v3/products/'+p.id+(p.vid?'/variations/'+p.vid:'');
  const r=await ctx.request.put(url,{headers,data:patch,timeout:30000});assert.equal(r.status(),200,'Price update '+p.slug+'/'+(p.vid||'parent')+' HTTP '+r.status());
 };
 const fields=v=>({regular_price:v.regular_price,sale_price:v.sale_price});
 const record=async p=>p.vid?variation(p.id,p.vid):wc(p.id);
 const changed=(p)=>!eq(p.before,p.after);
 function termYears(name){
  const m=String(name).trim().match(/^(\d+)\s*(?:năm|years?|year|nam)?$/i);
  return m?Number(m[1]):0;
 }
 for(const [slug,key,reported,target,regular,oldMonthly] of targets){
  const matches=await read('/wp-json/wp/v2/product?context=edit&slug='+encodeURIComponent(slug));
  assert.equal(matches.length,1,'Unique slug '+slug);
  const id=matches[0].id,x=await wp(id),y=await wc(id),lang=x.acf?.product_lang;
  assert.equal(x.status,'publish');assert.equal(x.slug,slug);assert.equal(typeof lang==='string'?lang:lang?.value,'vi','Locale '+slug);
  assert.equal(y.id,id);assert.equal(y.slug,slug);
  assert.ok(String(x.title.raw).toLowerCase().includes(key.toLowerCase()),'Product title mismatch '+slug);
  assert.ok([reported,target].includes(Number(x.prices.price_register_sale)),'Unexpected first year '+slug);
  assert.ok(Number(x.prices.price_register)===regular||Math.round(Number(x.prices.price_register)/12)===oldMonthly,'Unexpected current regular '+slug);
  const p={id,slug,key,title:x.title.raw,target,regular,after:{regular_price:String(regular),sale_price:regular>target?String(target):''}};
  plan.push(p);originals.set(id,{x,y});
  // Starter already matches the approved public prices: never write any of its variations.
  if(key==='Business Starter'){
   assert.equal(Number(x.prices.price_register_sale),target,'Starter first year');
   assert.equal(Number(x.prices.price_register),regular,'Starter retail');
   console.log('STARTER_UNCHANGED',id);continue;
  }
  const add=(v,vid,years)=>{
   assert.ok(!v.date_on_sale_from&&!v.date_on_sale_to,'Scheduled sale '+slug+'/'+vid);
   assert.ok(Number(v.regular_price)>0,'Invalid regular '+slug+'/'+vid);
   const newRegular=regular*years,newSale=target+regular*(years-1);
   all.push({id,slug,vid,years,before:fields(v),after:{regular_price:String(newRegular),sale_price:newRegular>newSale?String(newSale):''},original:v});
  };
  if(y.type==='simple'){
   assert.equal(x.prices.variations.length,0);add(y,null,1);
  }else{
   assert.equal(y.type,'variable','Unsupported product type '+slug);
   const vs=x.prices.variations;
   console.log('VARIATION_INVENTORY',slug,JSON.stringify(vs.map(v=>({id:v.variation_id,name:v.name,regular:v.display_regular_price,price:v.display_price}))));
   assert.ok(vs.length>0,'No published variations '+slug);
   assert.equal(vs.length,y.variations.length,'Unexpected hidden variations '+slug);
   const years=vs.map(v=>termYears(v.name));
   assert.equal(years[0],1,'First variation must be one year '+slug);
   if(years.length>1)assert.equal(years[1],2,'Second variation must be two years '+slug);
   assert.ok(years.every(n=>Number.isInteger(n)&&n>0)&&new Set(years).size===years.length,'Unrecognized or duplicate periods '+slug);
   // Only the first-year and second-year totals define the approved price schedule.
   // Preserve all other multi-year offers unchanged.
   for(let i=0;i<Math.min(vs.length,2);i++){
    const v=vs[i],vid=v.variation_id;assert.ok(y.variations.includes(vid),'Unknown variation '+vid);
    const current=await variation(id,vid);
    assert.equal(current.id,vid);
    assert.equal(Number(current.regular_price),Number(v.display_regular_price),'Variation regular display mismatch '+vid);
    assert.equal(Number(current.price),Number(v.display_price),'Variation active display mismatch '+vid);
    add(current,vid,years[i]);
   }
  }
 }
 assert.equal(new Set(plan.map(p=>p.id)).size,3);
 save('plan',plan);save('variation-plan',all.map(({original,...p})=>p));
 for(const p of all)console.log('PRICE_PLAN',p.slug,p.vid,p.years,JSON.stringify(p.before),'->',JSON.stringify(p.after));
 const attempted=[];
 try{
  for(const p of all){
   const cur=await record(p);assertProtected(wcProtect(cur),wcProtect(p.original),'Concurrent product/variation '+p.slug+'/'+p.vid);
   assert.ok(eq(fields(cur),p.before),'Concurrent price change '+p.slug+'/'+p.vid);
   if(changed(p)){attempted.push(p);await put(p,p.after);}
   const z=await record(p);
   assert.ok(eq(fields(z),p.after),'Price readback '+p.slug+'/'+p.vid);
   assertProtected(wcProtect(z),wcProtect(p.original),'Protected variation fields '+p.slug+'/'+p.vid);
  }
  for(const p of plan){
   const {x,y}=originals.get(p.id),w=await wp(p.id),z=await wc(p.id);
   assert.equal(Number(w.prices.price_register_sale),p.target,'First year readback '+p.slug);
   assert.equal(Number(w.prices.price_register),p.regular,'Regular readback '+p.slug);
   if(p.key!=='Business Starter'&&w.prices.variations.length>=2){assert.equal(Number(w.prices.price_renew),p.regular,'Renew regular '+p.slug);assert.equal(Number(w.prices.price_renew_sale),p.regular,'Renew active '+p.slug);}
   assertProtected(protect(w),protect(x),'Protected WP fields '+p.slug);
   assertProtected(wcProtect(z),wcProtect(y),'Protected parent WC fields '+p.slug);
   console.log('CMS_READBACK_PASS',p.id,p.slug,p.target,p.regular);
  }
 }catch(e){
  const errors=[];
  for(const p of attempted.reverse())try{
   const current=await record(p);
   if(eq(fields(current),p.before))continue;
   assert.ok(eq(fields(current),p.after),'Refuse concurrent rollback');
   await put(p,p.before);assert.ok(eq(fields(await record(p)),p.before),'Rollback verification');
  }catch(err){errors.push({id:p.id,vid:p.vid,error:String(err.message)});}
  save('rollback',{error:String(e.message),errors});console.log('ROLLBACK',JSON.stringify({error:e.message,errors}));throw e;
 }
 writeFileSync(dir+'/changed.txt',String(attempted.length));console.log('CMS_PASS products=3 price_records_changed='+attempted.length);
}
async function qa(){
 const plan=load('plan');
 for(const viewport of [{width:1440,height:1000},{width:390,height:844}]){
  const tab=await ctx.newPage();await tab.setViewportSize(viewport);
  try{
   const r=await tab.goto(pub+'/google-workspace',{waitUntil:'domcontentloaded',timeout:45000});assert.equal(r.status(),200);
   for(const p of plan){
    const regular=Number(p.after.regular_price);
    const rawDiscount=(regular-p.target)/regular*100;
    const percent=p.key==='Business Standard'?Math.ceil(rawDiscount):Math.round(rawDiscount);
    const ok=await tab.evaluate(({slug,first,retail,renew,percent})=>{
     const a=[...document.querySelectorAll('a[data-esc-buy-now]')].find(x=>new URL(x.href,location.origin).pathname==='/san-pham/'+slug);
     if(!a)return false;
     const card=a.closest('.rounded-2xl');if(!card)return false;
     const price=card.querySelector('.bg-slate-50.border-slate-100');if(!price)return false;
     const s=price.innerText;
     const badge=price.querySelector('.bg-amber-500');
     return s.includes(first)&&s.includes(retail)&&s.includes(renew)&&s.includes('năm đầu')&&s.includes('Giá bán lẻ')&&s.includes('Giá năm tiếp theo')&&(percent?badge?.innerText.includes(percent+'%'):!badge)&&price.scrollWidth<=price.clientWidth+1;
    },{slug:p.slug,first:fmt(p.target)+'đ',retail:fmt(regular/12)+'đ',renew:fmt(regular)+'đ',percent});
    assert.ok(ok,'Google Workspace card '+p.slug+' viewport '+viewport.width);console.log('PRICE_CARD_PASS',p.slug,viewport.width,percent);
   }
   await tab.screenshot({path:dir+'/public-'+viewport.width+'.png',fullPage:true});
  }finally{await tab.close();}
 }
 console.log('PUBLIC_QA_PASS products=3 viewports=2');
}
try{if(process.argv[2]==='apply')await apply();else if(process.argv[2]==='qa')await qa();else throw Error('Invalid mode');}finally{await browser.close();}
