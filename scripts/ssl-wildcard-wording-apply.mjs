import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

const HOST='https://admin.esc.vn';
const BEFORE='tên miền phụ cùng một cấp (*.example.com, không gồm a.b.example.com; tên miền gốc khi có SAN)';
const AFTER='tất cả tên miền phụ cùng cấp và tên miền gốc khi có SAN';
const PRODUCTS=[
 [778,'globalsign-alpha-wildcard-ssl'],
 [947,'globalsign-wildcard-dv-ssl'],
 [769,'globalsign-ov-wildcard-ssl'],
 [944,'sectigo-positivessl-wildcard-dv'],
 [954,'sectigo-essential-wildcard-dv'],
 [952,'sectigo-premiumssl-wildcard-ov']
];
const DIR='ssl-wildcard-wording-evidence';
mkdirSync(DIR,{recursive:true});
const save=(name,data)=>writeFileSync(DIR+'/'+name+'.json',JSON.stringify(data,null,2)+'\n');
const browser=await chromium.launch({headless:true});
const contentFields=x=>({content:x.content?.raw,excerpt:x.excerpt?.raw});
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const protectedFields=x=>Object.fromEntries(Object.entries(x).filter(([k])=>!['content','excerpt','modified','modified_gmt','yoast_head','yoast_head_json','_links','class_list'].includes(k)));
async function auth(){
 assert.ok(process.env.WP_ADMIN_URL&&process.env.WP_ADMIN_USERNAME&&process.env.WP_ADMIN_PASSWORD,'WordPress admin credentials unavailable');
 assert.equal(new URL(process.env.WP_ADMIN_URL).origin,HOST);
 const ctx=await browser.newContext(),page=await ctx.newPage();
 try{
  await page.goto(HOST+'/wp-admin/',{waitUntil:'domcontentloaded',timeout:60000});
  if(await page.locator('#user_login').isVisible()){
   await page.locator('#user_login').fill(process.env.WP_ADMIN_USERNAME);
   await page.locator('#user_pass').fill(process.env.WP_ADMIN_PASSWORD);
   const m=(await page.locator('body').innerText()).match(/(\d+)\s*([+\-x×*])\s*(\d+)\s*(?:=|\?)/i);
   if(m){
    const value=m[2]==='+'?+m[1]+ +m[3]:m[2]==='-'?+m[1]-m[3]:+m[1]*+m[3];
    const field=page.locator('#loginform input[name*="captcha" i],#loginform input[id*="captcha" i],#loginform input[type="number"]').first();
    assert.ok(await field.count(),'Login challenge not supported');
    await field.fill(String(value));
   }
   await Promise.all([page.waitForURL(u=>u.pathname.includes('/wp-admin'),{timeout:30000}),page.locator('#wp-submit').click()]);
  }
  assert.ok(page.url().startsWith(HOST+'/wp-admin/'),'WordPress login not confirmed');
  const r=await ctx.request.get(HOST+'/wp-admin/admin-ajax.php?action=rest-nonce');
  const nonce=(await r.text()).trim();assert.ok(r.ok()&&/^[a-z0-9]{10}$/i.test(nonce),'REST nonce unavailable');
  return {ctx,headers:{'X-WP-Nonce':nonce}};
 }finally{await page.close();}
}
async function apply(){
 const {ctx,headers}=await auth();
 const get=async id=>{
  const r=await ctx.request.get(HOST+'/wp-json/wp/v2/product/'+id+'?context=edit',{headers,timeout:35000});
  assert.equal(r.status(),200,'GET product '+id+' HTTP '+r.status());return r.json();
 };
 const post=async(id,patch)=>{
  const r=await ctx.request.post(HOST+'/wp-json/wp/v2/product/'+id,{headers,data:patch,timeout:35000});
  assert.equal(r.status(),200,'POST product '+id+' HTTP '+r.status());
 };
 const tasks=[],written=[];
 try{
  for(const [id,slug] of PRODUCTS){
   const x=await get(id);
   assert.equal(x.id,id);assert.equal(x.slug,slug);assert.equal(x.status,'publish');
   const locale=typeof x.acf?.product_lang==='string'?x.acf.product_lang:x.acf?.product_lang?.value;
   assert.equal(locale,'vi');
   const fields=contentFields(x),after={...fields};
   for(const key of ['content','excerpt']){
    assert.equal(typeof fields[key],'string','Missing editable '+key+' on '+id);
    const oldCount=fields[key].split(BEFORE).length-1,newCount=fields[key].split(AFTER).length-1;
    assert.ok((oldCount===1&&newCount===0)||(oldCount===0&&newCount===1),'Unexpected phrase count '+id+' '+key+' old='+oldCount+' new='+newCount);
    after[key]=fields[key].replace(BEFORE,AFTER);
   }
   tasks.push({id,slug,before:fields,after,original:x});
  }
  assert.equal(tasks.length,6);
  save('backup',tasks.map(t=>({id:t.id,slug:t.slug,before:t.before})));
  save('plan',tasks.map(t=>({id:t.id,slug:t.slug,fields:['content','excerpt'].filter(f=>t.before[f]!==t.after[f])})));
  console.log('WILDCARD_PLAN_PASS records=6 fields=12');
  for(const t of tasks){
   const current=await get(t.id);
   assert.ok(same(contentFields(current),t.before)&&same(protectedFields(current),protectedFields(t.original)),'Concurrent change '+t.id);
   const patch=Object.fromEntries(Object.entries(t.after).filter(([field,val])=>val!==t.before[field]));
   if(!Object.keys(patch).length){console.log('WILDCARD_SKIPPED_UNCHANGED id='+t.id);continue;}
   written.push(t);
   await post(t.id,patch);
   const y=await get(t.id);
   assert.ok(same(contentFields(y),t.after)&&same(protectedFields(y),protectedFields(t.original)),'Readback mismatch '+t.id);
   console.log('WILDCARD_CMS_READBACK_PASS id='+t.id+' fields='+Object.keys(patch).join(','));
  }
  for(const t of tasks){
   const y=await get(t.id);
   assert.ok(same(contentFields(y),t.after)&&same(protectedFields(y),protectedFields(t.original)),'Final readback mismatch '+t.id);
  }
  console.log('WILDCARD_CMS_PASS '+JSON.stringify({changed:written.length,skippedUnchanged:tasks.length-written.length,fieldsChanged:written.length*2,temporaryCreated:0,cleanupRemaining:0,protectedFields:'PASS'}));
  save('result',{changed:written.map(t=>({id:t.id,slug:t.slug})),skippedUnchanged:tasks.length-written.length,fieldsChanged:written.length*2,protectedFields:'PASS'});
 }catch(error){
  const failures=[];
  for(const t of written.reverse()){
   try{
    const x=await get(t.id);
    assert.ok(same(contentFields(x),t.after),'Concurrent change blocks rollback '+t.id);
    await post(t.id,t.before);
    const y=await get(t.id);
    assert.ok(same(contentFields(y),t.before)&&same(protectedFields(y),protectedFields(t.original)),'Rollback verification failed '+t.id);
    console.log('WILDCARD_ROLLBACK_PASS id='+t.id);
   }catch(err){failures.push({id:t.id,reason:String(err).slice(0,280)});}
  }
  save('rollback',{reason:String(error),failures});
  throw new Error('WILDCARD_APPLY_FAILED '+error+' ROLLBACK_FAILURES '+JSON.stringify(failures));
 }finally{await ctx.close();}
}
try{assert.equal(process.argv[2],'apply','Explicit apply argument required');await apply();}finally{await browser.close();}
