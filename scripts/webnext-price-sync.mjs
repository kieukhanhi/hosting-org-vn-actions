import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
const host='https://admin.esc.vn',pub='https://esc.vn',dir='webnext-price-evidence',id='webnext_00';
mkdirSync(dir,{recursive:true});
const save=(n,v)=>writeFileSync(dir+'/'+n+'.json',JSON.stringify(v,null,2));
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

const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const eq=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
async function exportTable(){
 await page.goto(host+'/wp-admin/admin.php?page=tablepress&action=export',{waitUntil:'domcontentloaded',timeout:60000});
 const form=page.locator('#tablepress-page-form');assert.equal(await form.count(),1);
 const nonce=await form.locator('input[name="_wpnonce"]').inputValue();assert.match(nonce,/^[a-z0-9]+$/i);
 let result;
 for(let attempt=1;attempt<=3;attempt++){
  try{
   result=await page.evaluate(async({id,nonce})=>{
    const r=await fetch('/wp-admin/admin-post.php',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8'},body:new URLSearchParams({action:'tablepress_export',_wpnonce:nonce,'export[tables_list]':id,'export[format]':'json','export[csv_delimiter]':',','export[zip_file]':'false'}),signal:AbortSignal.timeout(30000)});
    return {status:r.status,data:await r.json()};
   },{id,nonce});
   if(result.status===200)break;
  }catch{console.log('READ_ONLY_EXPORT_RETRY '+attempt);}
  if(attempt<3)await page.waitForTimeout(1500);
 }
 assert.equal(result?.status,200,'export HTTP unavailable');
 const data=result.data;assert.equal(String(data.id),id);
 for(const k of ['data','options','visibility','name','description'])assert.ok(Object.hasOwn(data,k),'export field '+k);
 return data;
}
async function editContext(){
 await page.goto(host+'/wp-admin/admin.php?page=tablepress&action=edit&table_id='+id,{waitUntil:'domcontentloaded',timeout:60000});
 await page.waitForFunction(()=>globalThis.tp?.table?.id&&globalThis.tp?.nonces?.edit_table,null,{timeout:20000});
 const v=await page.evaluate(()=>({id:String(globalThis.tp.table.id),nonce:globalThis.tp.nonces.edit_table,fields:Object.fromEntries(['api','image','cols','rows'].map(k=>['custom_'+k,document.getElementById('js_custom_'+k)?.value]))}));
 assert.equal(v.id,id);assert.equal(Object.keys(v.fields).length,4);for(const v1 of Object.values(v.fields))assert.equal(typeof v1,'string','missing custom field');
 return v;
}
async function readREST(){const r=await ctx.request.get(host+'/wp-json/tablepress/v1/table/'+id+'?esc_price_check='+Date.now(),{timeout:30000});assert.equal(r.status(),200);const v=await r.json();assert.equal(v.id,id);assert.ok(Array.isArray(v.items));return v;}
const expected=[['WebNext Start','5.000.000 đ','12.000.000 đ'],['WebNext Business','8.000.000 đ','18.000.000 đ'],['WebNext Scale (Enterprise)','20.000.000 đ','35.000.000 đ']];
async function apply(){
 await auth();
 const before=await exportTable(), rest=await readREST(), ec=await editContext();
 const desired=structuredClone(before),d=desired.data,h=d[0];
 for(const k of ['type','name','transformPrice','createPrice'])assert.equal(h.filter(x=>x===k).length,1,'field '+k);
 const type=h.indexOf('type'),name=h.indexOf('name'),t=h.indexOf('transformPrice'),c=h.indexOf('createPrice');
 const locate=(names)=>{const rows=d.slice(2).filter(r=>r[type]==='plan'&&names.includes(r[name]));assert.equal(rows.length,1,'unique plan '+names.join('/'));return rows[0];};
 const business=locate(['WebNext Business']),scale=locate(['WebNext Enterprise','WebNext Scale (Enterprise)']);
 assert.ok(['19.000.000 đ','18.000.000 đ'].includes(business[c]),'Unexpected Business Create price');
 assert.ok(['Khảo sát & Báo giá riêng','20.000.000 đ'].includes(scale[t]),'Unexpected Enterprise Transform price');
 assert.ok(['Từ 20.000.000 đ','35.000.000 đ'].includes(scale[c]),'Unexpected Enterprise Create price');
 business[c]=expected[1][2];scale[name]=expected[2][0];scale[t]=expected[2][1];scale[c]=expected[2][2];
 const project=x=>Object.fromEntries(['id','name','description','data','options','visibility'].map(k=>[k,x[k]]));
 const diffs=[];for(let i=0;i<d.length;i++)for(let j=0;j<d[i].length;j++)if(d[i][j]!==before.data[i][j])diffs.push({row:i,field:h[j],before:before.data[i][j],after:d[i][j]});
 assert.ok(diffs.length<=4);
 save('changes',diffs);console.log('PLAN',JSON.stringify(diffs));
 if(diffs.length){
  const latest=await exportTable();assert.ok(eq(project(latest),project(before)),'Concurrent table change');
  const edit=await editContext();assert.ok(eq(edit.fields,ec.fields),'Concurrent custom fields change');
  const r=await ctx.request.post(host+'/wp-admin/admin-ajax.php',{form:{action:'tablepress_save_table',_ajax_nonce:edit.nonce,'tablepress[id]':id,'tablepress[new_id]':id,'tablepress[name]':before.name,'tablepress[description]':before.description,'tablepress[data]':JSON.stringify(d),'tablepress[options]':JSON.stringify(before.options),'tablepress[visibility]':JSON.stringify(before.visibility),'tablepress[number][rows]':String(d.length),'tablepress[number][columns]':String(h.length),...edit.fields},timeout:30000});
  assert.equal(r.status(),200);const v=await r.json();assert.equal(v.success,true);assert.equal(v.table_id,id);
 }
 const after=await exportTable();assert.ok(eq(project(after),project(desired)),'Persisted table differs from desired');
 const afterContext=await editContext();assert.ok(eq(afterContext.fields,ec.fields),'Unexpected ESC metadata change');
 const result=await readREST();
 for(const [n,tr,cr] of expected){const matches=result.items.filter(x=>x.type==='plan'&&x.name===n);assert.equal(matches.length,1,n);assert.equal(matches[0].transformPrice,tr);assert.equal(matches[0].createPrice,cr);}
 const oldItems=structuredClone(rest.items);for(const item of oldItems){if(item.type==='plan'&&item.name==='WebNext Business')item.createPrice=expected[1][2];if(item.type==='plan'&&['WebNext Enterprise',expected[2][0]].includes(item.name)){item.name=expected[2][0];item.transformPrice=expected[2][1];item.createPrice=expected[2][2];}}
 assert.ok(eq(oldItems,result.items),'Unexpected REST item changes');
 for(const k of ['fields','settings','meta','component','title','description'])assert.ok(eq(rest[k],result[k]),'Unexpected REST field '+k);
 writeFileSync(dir+'/changed.txt',diffs.length?'1':'0');console.log('CMS_PASS table='+id+' cells='+diffs.length+' temporary_created=0 cleanup_remaining=0');
}
async function qa(){
 for(const viewport of [{width:1440,height:1000},{width:390,height:844}]){
  await page.setViewportSize(viewport);
  const r=await page.goto(pub+'/thiet-ke-website-headless-wordpress-astro',{waitUntil:'domcontentloaded',timeout:45000});assert.equal(r.status(),200);
  const section=page.locator('[data-tablepress-preview="webnext_00"]');assert.equal(await section.count(),1);
  for(const [n,tr,cr] of expected){const card=section.locator('article').filter({has:page.getByRole('heading',{name:n,exact:true})});assert.equal(await card.count(),1,n);const txt=await card.innerText();assert.ok(txt.includes(tr)&&txt.includes(cr),n+' price mismatch');assert.ok(await card.getByRole('button',{name:'Nhận tư vấn gói này'}).isVisible());}
  console.log('PUBLIC_QA_PASS viewport='+viewport.width);
 }
}
try{if(process.argv[2]==='apply')await apply();else if(process.argv[2]==='qa')await qa();else throw Error('Invalid mode');}catch(e){console.error('STOP: '+(e.code==='ERR_ASSERTION'?String(e.message).split('\n')[0]:e.name+' (details withheld to protect session credentials)'));process.exitCode=1;}finally{await browser.close();}
