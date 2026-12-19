import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
const targets=[
 {slug:'sectigo-positivessl-multi-domain-dv',title:'Sectigo PositiveSSL Multi-Domain DV',price:1150000,id:945},
 {slug:'sectigo-multi-domain-ssl-ov',title:'Sectigo Multi-Domain SSL OV',price:3220000,id:950},
 {slug:'sectigo-positivessl-multi-domain-ev',title:'Sectigo PositiveSSL Multi-Domain EV',price:7910000},
 {slug:'sectigo-ev-multi-domain-ssl-3-domains',title:'Sectigo EV Multi-Domain SSL (3 domains)',price:10350000,id:955}
];
const san='Tên miền bổ sung (SAN): liên hệ ESC để xác nhận khả năng mua thêm, điều kiện cấp và chi phí theo gói';
const host='https://admin.esc.vn',pub='https://esc.vn',dir='ssl-multidomain-evidence';
const mode=process.argv[2];
mkdirSync(dir,{recursive:true});
const save=(name,data)=>writeFileSync(dir+'/'+name+'.json',JSON.stringify(data,null,2));
const load=name=>JSON.parse(readFileSync(dir+'/'+name+'.json','utf8'));
const trim=s=>String(s??'').replace(/\s+/g,' ').trim();
const norm=s=>trim(s).toLocaleLowerCase('vi');
const browser=await chromium.launch();
const ctx=await browser.newContext({viewport:{width:1440,height:1000}});
const page=await ctx.newPage();
const endpoint=p=>host+'/wp-json/wp/v2/product/'+p.id;
const content=x=>({content:x.content?.raw,excerpt:x.excerpt?.raw});
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const protectedFields=x=>Object.fromEntries(Object.entries(x).filter(([k])=>!['content','excerpt','modified','modified_gmt','yoast_head','yoast_head_json','_links','class_list'].includes(k)));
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
async function get(p){
 const r=await ctx.request.get(endpoint(p)+'?context=edit',{headers,timeout:20000});
 assert.equal(r.status(),200,'Read '+p.id);
 const x=await r.json();assert.equal(x.id,p.id);assert.equal(x.slug,p.slug);assert.equal(x.status,'publish');assert.equal(x.title?.raw,p.title);
 assert.equal(x.prices?.price_register_sale,p.price,'Price baseline differs '+p.id);
 return x;
}
async function post(p,data){
 const r=await ctx.request.post(endpoint(p)+'?context=edit',{headers,data,timeout:25000});
 assert.equal(r.status(),200,'Update '+p.id+' HTTP '+r.status());
}

function updateCount(raw,id){
 assert.equal(typeof raw,'string');
 const re=/Số domain được bảo mật:\s*(?:&lt;=\s*3|<=\s*3|≤\s*3|3)(?=\s*(?:<br\s*\/?\s*>|[-–]|$))/gi;
 const matches=[...raw.matchAll(re)];
 assert.equal(matches.length,1,'Unrecognized domain count in '+id);
 return raw.replace(re,'Số domain được bảo mật: 3');
}
function planFor(p,x){
 const old=content(x);
 let next={content:updateCount(old.content,p.id),excerpt:updateCount(old.excerpt,p.id)};
 if(p.id===950&&!next.content.includes(san)){
  assert.ok(!/tên miền bổ sung|mua thêm|SAN\s*thêm/i.test(next.content),'Existing SAN terms require review');
  assert.match(next.content,/ - Thời gian phát hành:/);
  next.content=next.content.replace(' - Thời gian phát hành:',' - '+san+' - Thời gian phát hành:');
 }
 return next;
}
async function resolve(t){
 const url=host+'/wp-json/wp/v2/product?context=edit&slug='+encodeURIComponent(t.slug);
 const r=await ctx.request.get(url,{headers,timeout:20000});assert.equal(r.status(),200);
 const rows=await r.json();assert.equal(rows.length,1,'Slug not unique '+t.slug);
 const x=rows[0];if(t.id)assert.equal(x.id,t.id);
 const p={...t,id:x.id};assert.equal(x.slug,p.slug);assert.equal(x.status,'publish');assert.equal(x.title?.raw,p.title);assert.equal(x.prices?.price_register_sale,p.price);
 const lang=x.acf?.product_lang;assert.equal(typeof lang==='string'?lang:lang?.value,'vi','Unexpected locale '+p.id);
 return p;
}
async function publicCheck(p,width,phase){
 const tab=await ctx.newPage();
 try{
  await tab.setViewportSize({width,height:1000});
  const path='/san-pham/'+p.slug;
  const r=await tab.goto(pub+path,{waitUntil:'domcontentloaded',timeout:45000});
  assert.equal(r.status(),200);assert.equal(new URL(tab.url()).pathname,path);
  await tab.getByText(p.title,{exact:true}).first().waitFor({timeout:15000});
  const info=await tab.evaluate(({title,price})=>({title:document.title,canonical:document.querySelector('link[rel=canonical]')?.href||'',heading:[...document.querySelectorAll('h1,h2,h3')].some(h=>h.textContent.trim()===title),price:document.body.innerText.includes(price),detail:document.body.innerText.split('Sản phẩm tương tự')[0].replace(/\s+/g,' '),overflow:document.documentElement.scrollWidth>innerWidth+2}),{title:p.title,price:new Intl.NumberFormat('vi-VN').format(p.price)});
  assert.ok(info.heading&&info.price,'Heading or price mismatch '+p.id);
  if(phase==='after'){
   assert.match(info.detail,/Số domain được bảo mật:\s*3(?:\s|$)/i);
   if(p.id===950)assert.ok(info.detail.includes(san),'SAN note missing');
   if(p.id===945)assert.ok(!/tên doanh nghiệp trên khóa/i.test(info.detail),'DV browser display regression');
   const old=load('public-'+p.id+'-'+width);
   for(const k of ['title','canonical','heading','price'])assert.equal(info[k],old[k]);
   assert.ok(!info.overflow||old.overflow,'New horizontal overflow');
  }
  await tab.screenshot({path:dir+'/'+phase+'-'+p.id+'-'+width+'.png',fullPage:true,timeout:20000});
  delete info.detail;return info;
 }finally{await tab.close();}
}
async function categoryQA(plan){
 for(const width of [1440,390]){
  const tab=await ctx.newPage();
  try{
   await tab.setViewportSize({width,height:1000});
   const r=await tab.goto(pub+'/chung-chi-so-sectigo',{waitUntil:'domcontentloaded',timeout:45000});assert.equal(r.status(),200);
   for(const p of plan){
    const card=await tab.evaluate(({slug,price})=>{
     const links=[...document.querySelectorAll('a[href]')].filter(a=>new URL(a.href,location.origin).pathname==='/san-pham/'+slug);
     for(const a of links){let e=a;for(let i=0;i<5&&e;i++,e=e.parentElement){const t=(e.innerText||'').replace(/\s+/g,' ');const productLinks=new Set([...e.querySelectorAll('a[href]')].map(l=>new URL(l.href,location.origin).pathname).filter(v=>v.startsWith('/san-pham/')));if(productLinks.size>1)break;if(/Số domain được bảo mật:\s*3(?:\s|$)/i.test(t)&&t.includes(price))return true;}}
     return false;
    },{slug:p.slug,price:new Intl.NumberFormat('vi-VN').format(p.price)});
    assert.ok(card,'Card QA failed '+p.id+' '+width);
   }
   await tab.screenshot({path:dir+'/category-'+width+'.png',fullPage:true,timeout:20000});
  }finally{await tab.close();}
 }
}
try{
 if(mode==='apply'){
  headers=await auth();
  const plan=[], originals=new Map();
  for(const t of targets){const p=await resolve(t);const x=await get(p);const next=planFor(p,x);plan.push({...p,before:content(x),after:next});originals.set(p.id,x);}
  assert.equal(new Set(plan.map(p=>p.id)).size,4);
  save('plan',plan);
  save('backup',plan.map(p=>({id:p.id,slug:p.slug,prices:originals.get(p.id).prices,...p.before})));
  for(const p of plan)for(const width of [1440,390])save('public-'+p.id+'-'+width,await publicCheck(p,width,'before'));
  const attempted=[],results=[];
  try{
   for(const p of plan){
    const old=originals.get(p.id),x=await get(p);
    assert.ok(eq(content(x),p.before)&&eq(protectedFields(x),protectedFields(old)),'Concurrent change '+p.id);
    if(eq(p.before,p.after)){results.push({id:p.id,status:'UNCHANGED'});continue;}
    const patch=Object.fromEntries(Object.entries(p.after).filter(([k,v])=>v!==p.before[k]));
    attempted.push(p);await post(p,patch);const after=await get(p);
    assert.ok(eq(content(after),p.after),'Readback mismatch '+p.id);
    assert.ok(eq(protectedFields(after),protectedFields(old)),'Protected fields changed '+p.id);
    results.push({id:p.id,status:'UPDATED',fields:Object.keys(patch)});
    console.log('CMS_READBACK_PASS id='+p.id+' fields='+Object.keys(patch).join(','));
   }
   for(const p of plan){const x=await get(p);assert.ok(eq(content(x),p.after)&&eq(protectedFields(x),protectedFields(originals.get(p.id))),'Final parity '+p.id);}
  }catch(e){
   const errors=[];
   for(const p of attempted.reverse())try{
    const x=await get(p);if(eq(content(x),p.before))continue;
    assert.ok(eq(content(x),p.after),'Unexpected content; refusing overwrite '+p.id);
    await post(p,Object.fromEntries(Object.entries(p.before).filter(([k,v])=>v!==p.after[k])));
    assert.ok(eq(content(await get(p)),p.before),'Rollback mismatch '+p.id);
   }catch(err){errors.push({id:p.id,error:String(err.message)});}
   save('rollback',{error:String(e.message),errors});throw Error('CMS batch failed: '+e.message+'; rollback errors='+errors.length);
  }
  save('result',results);const count=results.filter(x=>x.status==='UPDATED').length;
  writeFileSync(dir+'/changed.txt',String(count));
  console.log('CMS_PASS changed='+count+' skipped_unchanged='+(results.length-count)+' temporary_created=0 cleanup_remaining=0');
 }else if(mode==='qa'){
  const plan=load('plan');for(const p of plan)for(const width of [1440,390])await publicCheck(p,width,'after');
  await categoryQA(plan);console.log('PUBLIC_QA_PASS products=4 categories=1 widths=1440,390');
 }else throw Error('Unknown mode');
}finally{await browser.close();}
