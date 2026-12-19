import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';

const ADMIN='https://admin.esc.vn', PAGE_ID=606, TABLE_ID='khuyenmai_00', MARK='[QA STEP7]';
const dir='promotion-step7-cleanup-evidence';
fs.mkdirSync(dir,{recursive:true});
const evidence={scope:'Cleanup only: remove temporary Step 7 QA badge from khuyenmai_00 if present',changed:0,cleanup_remaining:null,status:'RUNNING'};
const save=()=>fs.writeFileSync(dir+'/result.json',JSON.stringify(evidence,null,2));
const plain=v=>String(v??'').replace(/\s+/g,' ').trim();

async function login(page,user,pass){
  await page.goto(ADMIN+'/wp-admin/',{waitUntil:'domcontentloaded',timeout:60000});
  if(await page.locator('#user_login').isVisible().catch(()=>false)){
    await page.locator('#user_login').fill(user);await page.locator('#user_pass').fill(pass);
    const text=await page.locator('#loginform').innerText();
    const m=text.match(/(\d+)\s*([+\-x×*])\s*(\d+)\s*(?:=|\?)/i);
    if(m){const f=page.locator('#loginform input[name*="captcha" i],#loginform input[id*="captcha" i],#loginform input[name*="math" i],#loginform input[type="number"]').first();assert.ok(await f.count());const a=+m[1],b=+m[3];await f.fill(String(m[2]==='+'?a+b:m[2]==='-'?a-b:a*b));}
    await Promise.all([page.waitForNavigation({waitUntil:'domcontentloaded',timeout:60000}),page.locator('#wp-submit').click()]);
  }
  assert.ok(page.url().includes('/wp-admin/')&&!page.url().includes('wp-login'));
}
async function main(){
  const user=process.env.WP_ADMIN_USERNAME,pass=process.env.WP_ADMIN_PASSWORD;
  assert.ok(user&&pass,'Missing WordPress credentials');save();
  const browser=await chromium.launch({headless:true});
  const context=await browser.newContext();
  const page=await context.newPage();
  try{
    await login(page,user,pass);
    const nr=await context.request.get(ADMIN+'/wp-admin/admin-ajax.php?action=rest-nonce',{timeout:30000});
    assert.equal(nr.status(),200);const nonce=(await nr.text()).trim();assert.match(nonce,/^[a-f0-9]{10}$/);
    const headers={'X-WP-Nonce':nonce,Accept:'application/json'};
    const read=async()=>{const r=await context.request.get(ADMIN+'/wp-json/tablepress/v1/table/'+TABLE_ID,{headers,timeout:30000});assert.equal(r.status(),200);return r.json();};
    let table=await read();
    const matches=table.items.map((x,i)=>({i,id:plain(x.promotion_id),badge:String(x.badge??'')})).filter(x=>x.badge.includes(MARK));
    evidence.before=matches;save();
    assert.ok(matches.length<=1,'More than one Step 7 QA marker found');
    if(matches.length===1){
      const hit=matches[0];assert.equal(hit.id,'vn-domain','QA marker found on unexpected promotion');
      assert.ok(hit.badge.trim().endsWith(MARK),'QA marker not in expected suffix form');
      const original=hit.badge.replace(/\s*\[QA STEP7\]\s*$/,'');
      await page.goto(ADMIN+'/wp-admin/edit.php?post_type=page&page=esc-visual-builder&esc_vb_page='+PAGE_ID,{waitUntil:'domcontentloaded',timeout:60000});
      const frame=page.locator('#esc-vb-frame');await frame.waitFor({state:'visible',timeout:30000});
      const src=new URL(await frame.getAttribute('src'));const ticket=src.searchParams.get('ticket')||'';assert.ok(ticket);
      const common={page_id:PAGE_ID,ticket,table_id:TABLE_ID};
      const schemaRes=await context.request.post(ADMIN+'/wp-json/esc-builder/v1/item-schema',{
        headers:{'X-WP-Nonce':nonce,'Content-Type':'application/json',Accept:'application/json'},data:common,timeout:30000
      });
      assert.equal(schemaRes.status(),200,'item-schema HTTP '+schemaRes.status());
      const schema=await schemaRes.json();
      assert.ok(schema.items?.[hit.i]&&/^[a-f0-9]{64}$/.test(schema.row_hashes?.[hit.i]||''));
      const update=await context.request.post(ADMIN+'/wp-json/esc-builder/v1/update-item',{
        headers:{'X-WP-Nonce':nonce,'Content-Type':'application/json',Accept:'application/json'},
        data:{...common,row:hit.i,expected_version:schema.version,expected_row_hash:schema.row_hashes[hit.i],values:{badge:original}},
        timeout:30000
      });
      assert.equal(update.status(),200,'cleanup update HTTP '+update.status());
      const body=await update.json();assert.ok(body.saved||body.unchanged,'Cleanup write not confirmed');
      evidence.changed=1;evidence.restored={row:hit.i,promotion_id:hit.id};save();
      table=await read();
    }
    const remaining=table.items.filter(x=>String(x.badge??'').includes(MARK));
    assert.equal(remaining.length,0,'Step 7 QA marker remains after cleanup');
    evidence.cleanup_remaining=0;evidence.status='CLEANUP_PASS';save();
    console.log('PROMOTION_STEP7_CLEANUP_PASS '+JSON.stringify(evidence));
  }catch(error){
    evidence.status='CLEANUP_FAIL';evidence.error=String(error?.stack||error).slice(0,3000);
    if(evidence.cleanup_remaining===null)evidence.cleanup_remaining=1;save();throw error;
  }finally{await context.close();await browser.close();}
}
await main();
