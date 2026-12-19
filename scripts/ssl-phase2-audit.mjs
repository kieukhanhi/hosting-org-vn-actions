import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {mkdirSync,writeFileSync} from 'node:fs';
const host='https://admin.esc.vn';
const dir='ssl-phase2-audit-evidence';
const pages=[['overview',47118,'chungchiso-ssl'],['dv',47146,'dvssl'],['ov',47150,'ovssl'],['ev',47154,'evssl'],['sectigo',47129,'chung-chi-so-sectigo'],['geotrust',47137,'chung-chi-so-geotrust'],['globalsign',47126,'chung-chi-so-globalsign']];
const digi=[['digicert-basic-ev-ssl',1355],['digicert-basic-ov-ssl',1353],['digicert-basic-ov-ssl-wildcard',1354],['digicert-secure-site',1366],['digicert-secure-site-pro',1367],['digicert-secure-site-pro-with-ev',1368],['digicert-secure-site-with-ev',1425]];
const additional=[
['geotrust-true-businessid-with-ev',758],['globalsign-ev-ssl',774],['globalsign-ov-ssl',773],['globalsign-ov-wildcard-ssl',769],['globalsign-alpha-wildcard-ssl',778],['globalsign-wildcard-dv-ssl',947],
['sectigo-ev-ssl',756],['sectigo-positive-ev-ssl',948],['sectigo-positivessl-multi-domain-ev',949],['sectigo-ev-multi-domain-ssl-3-domains',955],['sectigo-premiumssl-wildcard-ov',952],['sectigo-essential-wildcard-dv',954],['sectigo-positivessl-wildcard-dv',944]];
const tables=['tongquanssl','dvssl','ovssl','evssl'];
const suspicious=/Domain Validation|thanh địa chỉ|thanh xanh|màu xanh|bảo mật cao nhất|bảo mật cao hơn|tất cả (?:tên miền|subdomain)|hết hạn|không được mã hóa|1 đến 2 năm|1-2 năm|2048|SHA.?256|trên (?:khóa|ổ khóa)|1 đến 3 năm|mức độ bảo mật/gi;
function contexts(s,limit=70){const out=[];let m; suspicious.lastIndex=0;while((m=suspicious.exec(s))&&out.length<limit){out.push({at:m.index,match:m[0],near:s.slice(Math.max(0,m.index-140),Math.min(s.length,m.index+220)).replace(/\s+/g,' ')});}return out;}
async function auth(browser){
  assert.ok(process.env.WP_ADMIN_URL&&process.env.WP_ADMIN_USERNAME&&process.env.WP_ADMIN_PASSWORD,'Missing WP Admin secrets');
  assert.equal(new URL(process.env.WP_ADMIN_URL).origin,host);
  const ctx=await browser.newContext();const page=await ctx.newPage();
  await page.goto(host+'/wp-admin/',{waitUntil:'domcontentloaded',timeout:60000});
  if(await page.locator('#user_login').isVisible()){
    await page.locator('#user_login').fill(process.env.WP_ADMIN_USERNAME);
    await page.locator('#user_pass').fill(process.env.WP_ADMIN_PASSWORD);
    const m=(await page.locator('body').innerText()).match(/(\d+)\s*([+\-x×*])\s*(\d+)\s*(?:=|\?)/i);
    if(m){
      const a=m[2]==='+'?+m[1]+ +m[3]:m[2]==='-'?+m[1]-m[3]:+m[1]*+m[3];
      const f=page.locator('#loginform input[name*="captcha" i],#loginform input[id*="captcha" i],#loginform input[type="number"]').first();
      assert.ok(await f.count());await f.fill(String(a));
    }
    await Promise.all([page.waitForURL(u=>u.pathname.includes('/wp-admin'),{timeout:30000}),page.locator('#wp-submit').click()]);
  }
  assert.ok(page.url().startsWith(host+'/wp-admin/'),'WP login failed');
  const n=await ctx.request.get(host+'/wp-admin/admin-ajax.php?action=rest-nonce');
  const nonce=(await n.text()).trim();assert.ok(n.ok()&&/^[a-z0-9]{10}$/i.test(nonce));
  return {ctx,headers:{'X-WP-Nonce':nonce}};
}
const browser=await chromium.launch();mkdirSync(dir,{recursive:true});
try{
  const {ctx,headers}=await auth(browser);
  const get=async path=>{const r=await ctx.request.get(host+path,{headers,timeout:30000});assert.equal(r.status(),200,'GET '+path+' '+r.status());return r.json();};
  const data={pages:[],products:[],tables:[]};
  for(const [kind,id,slug] of pages){
    const x=await get('/wp-json/wp/v2/pages/'+id+'?context=edit');
    assert.equal(x.slug,slug);assert.equal(x.status,'publish');assert.equal(x.id,id);
    const lang=x.acf?.product_lang;assert.equal(typeof lang==='string'?lang:lang?.value,'vi');
    const raw=x.content?.raw;assert.equal(typeof raw,'string');
    const item={kind,id,slug,raw,excerpt:x.excerpt?.raw||''};
    data.pages.push(item);
    console.log('PAGE',JSON.stringify({kind,id,slug,length:raw.length,begin:raw.slice(0,450),contexts:contexts(raw)}));
  }
  for(const [slug,id] of [...digi,...additional]){
    const x=await get('/wp-json/wp/v2/product/'+id+'?context=edit');
    assert.equal(x.slug,slug);assert.equal(x.status,'publish');assert.equal(x.id,id);
    const lang=x.acf?.product_lang;assert.equal(typeof lang==='string'?lang:lang?.value,'vi');
    const raw=x.content?.raw;const excerpt=x.excerpt?.raw;assert.equal(typeof raw,'string');assert.equal(typeof excerpt,'string');
    data.products.push({id,slug,content:raw,excerpt});
    console.log('PRODUCT',JSON.stringify({id,slug,content:raw.slice(0,1200),excerpt:excerpt.slice(0,650)}));
  }
  for(const prefix of tables){
    const raw=await get('/wp-json/tablepress/v1/tables/prefix/'+prefix+'?per_page=30');
    assert.ok(Array.isArray(raw)&&raw.length);
    data.tables.push(...raw);
    for(const t of raw){
      console.log('TABLE',JSON.stringify({id:t.id,meta:t.meta,fields:t.fields,rows:t.items?.length}));
      if(String(t.id).endsWith('_02')||String(t.id)==='tongquanssl_00'){
        for(let i=0;i<(t.items?.length||0);i++){
          const row=t.items[i];console.log('FAQ',JSON.stringify({table:t.id,row:i,question:String(row.question||'').slice(0,200),answer:String(row.answer||'').slice(0,1400)}));
        }
      }
    }
  }
  writeFileSync(dir+'/source.json',JSON.stringify(data,null,2));
  console.log('PHASE2_READ_ONLY_PASS pages='+data.pages.length+' products='+data.products.length+' tables='+data.tables.length+' writes=0');
  await ctx.close();
} finally {await browser.close();}
