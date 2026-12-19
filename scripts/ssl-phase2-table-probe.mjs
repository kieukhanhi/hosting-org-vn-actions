import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const host='https://admin.esc.vn';
assert.ok(process.env.WP_ADMIN_URL&&process.env.WP_ADMIN_USERNAME&&process.env.WP_ADMIN_PASSWORD);
assert.equal(new URL(process.env.WP_ADMIN_URL).origin,host);
const browser=await chromium.launch();
try{
 const ctx=await browser.newContext(),p=await ctx.newPage();
 await p.goto(host+'/wp-admin/',{waitUntil:'domcontentloaded',timeout:60000});
 if(await p.locator('#user_login').isVisible()){
  await p.locator('#user_login').fill(process.env.WP_ADMIN_USERNAME);
  await p.locator('#user_pass').fill(process.env.WP_ADMIN_PASSWORD);
  const m=(await p.locator('body').innerText()).match(/(\d+)\s*([+\-x×*])\s*(\d+)\s*(?:=|\?)/i);
  if(m){const a=m[2]==='+'?+m[1]+ +m[3]:m[2]==='-'?+m[1]-m[3]:+m[1]*+m[3];const f=p.locator('#loginform input[name*="captcha" i],#loginform input[id*="captcha" i],#loginform input[type="number"]').first();assert.ok(await f.count());await f.fill(String(a));}
  await Promise.all([p.waitForURL(u=>u.pathname.includes('/wp-admin'),{timeout:30000}),p.locator('#wp-submit').click()]);
 }
 assert.ok(p.url().startsWith(host+'/wp-admin/'));
 const n=await ctx.request.get(host+'/wp-admin/admin-ajax.php?action=rest-nonce'),nonce=(await n.text()).trim();assert.ok(n.ok()&&/^[a-z0-9]{10}$/i.test(nonce));
 const headers={'X-WP-Nonce':nonce};
 for(const path of ['/wp-json/tablepress/v1/tables/ovssl_02','/wp-json/tablepress/v1/tables','/wp-json/tablepress/v1','/wp-json/esc-table/v1']){
  const resp=await ctx.request.fetch(host+path,{method:'OPTIONS',headers,timeout:20000});
  const body=(await resp.text()).slice(0,7000);
  let info;try{const x=JSON.parse(body);info={namespace:x.namespace,routes:x.routes?Object.keys(x.routes):undefined,endpoints:x.endpoints?.map(y=>({methods:y.methods,args:Object.keys(y.args||{})})),keys:Object.keys(x)}}catch{info={preview:body.slice(0,600)}}
  console.log('OPTIONS',JSON.stringify({path,status:resp.status(),allow:resp.headers()['allow'],info}));
 }
 const edit=await p.goto(host+'/wp-admin/admin.php?page=tablepress&action=edit&table_id=ovssl_02',{waitUntil:'domcontentloaded',timeout:40000});
 console.log('ADMIN',JSON.stringify({status:edit.status(),url:p.url(),title:await p.title(),forms:await p.locator('form').evaluateAll(els=>els.map(x=>({id:x.id,action:x.action,fields:[...x.querySelectorAll('input,textarea')].map(e=>({name:e.name,id:e.id,type:e.type})).filter(v=>!/nonce|password|user|auth|token/i.test(v.name)).slice(0,40)}))),scripts:await p.locator('script').count()}));
 const txt=await p.locator('body').innerText();
 console.log('ADMIN_BODY',txt.slice(0,1600).replace(/\s+/g,' '));
 const html=await p.content();
 const snippets=[...html.matchAll(/(?:_ajax_nonce|tablepress_edit_nonce|edit_nonce|new_edit_nonce|tablepressNonce)/ig)].slice(0,12).map(m=>html.slice(Math.max(0,m.index-90),m.index+110).replace(/value=["'][^"']{8,50}["']/g,'value=[REDACTED]'));
 console.log('NONCE_FIELD_CONTEXTS',JSON.stringify(snippets));

 for(const id of ['tongquanssl_00','dvssl_02','ovssl_02','evssl_02']){
  await p.goto(host+'/wp-admin/admin.php?page=tablepress&action=edit&table_id='+id,{waitUntil:'domcontentloaded',timeout:40000});
  await p.waitForFunction(()=>window.tp?.table?.data&&window.tp?.table?.id,{timeout:20000});
  const info=await p.evaluate(()=>({id:window.tp.table.id,rows:window.tp.table.data.length,first:window.tp.table.data.slice(0,2).map(r=>r.map(x=>String(x).slice(0,150))),meta:window.tp.table.meta,columns:window.tp.table.data[0]?.length}));
  const rest=await ctx.request.get(host+'/wp-json/tablepress/v1/tables/prefix/'+id.split('_')[0]+'?per_page=30',{timeout:30000});
  const list=await rest.json();const item=list.find(t=>t.id===id);
  console.log('TABLE_SHAPE',JSON.stringify({id,admin:info,restRows:item?.items?.length,restFirst:item?.items?.slice(0,2).map(v=>({question:String(v.question).slice(0,150),answer:String(v.answer).slice(0,150)})),fields:item?.fields}));
 }
 console.log('TABLE_EDITOR_READ_ONLY_PASS writes=0');
 await ctx.close();
}finally{await browser.close();}
