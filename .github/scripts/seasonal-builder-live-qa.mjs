import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

const HOST='https://admin.esc.vn';
const PAGE_ID=248;
const TABLE='seasonal_theme_00';
const KEY='performance.max_particles';
const DURATION='performance.animation_duration';
const ev={scope:'Live ESC Visual Builder seasonal save/readback/rollback only; no Astro build',changed:0,cleanup_remaining:0,checks:{}};
mkdirSync('seasonal-builder-live-evidence',{recursive:true});
const saveEvidence=()=>writeFileSync('seasonal-builder-live-evidence/result.json',JSON.stringify(ev,null,2));
const browser=await chromium.launch({headless:true});
let context,page,nonce,originalValue=null,originalDuration=null,originalEnabled=null,needsRestore=false;

async function getNonce(){
  const result=await page.evaluate(async(host)=>{
    const r=await fetch(host+'/wp-admin/admin-ajax.php?action=rest-nonce',{
      credentials:'same-origin',cache:'no-store',headers:{Accept:'text/plain'}
    });
    return {status:r.status,text:(await r.text()).trim()};
  },HOST);
  assert.equal(result.status,200);
  assert.match(result.text,/^[a-f0-9]{10}$/);
  return result.text;
}
async function login(){
  context=await browser.newContext();
  page=await context.newPage();
  await page.goto(HOST+'/wp-admin/',{waitUntil:'domcontentloaded',timeout:60000});
  if(await page.locator('#user_login').isVisible().catch(()=>false)){
    await page.locator('#user_login').fill(process.env.WP_ADMIN_USERNAME);
    await page.locator('#user_pass').fill(process.env.WP_ADMIN_PASSWORD);
    await Promise.all([
      page.waitForNavigation({waitUntil:'domcontentloaded',timeout:60000}),
      page.locator('#wp-submit').click(),
    ]);
  }
  assert.ok(new URL(page.url()).pathname.startsWith('/wp-admin/'));
  nonce=await getNonce();
}
async function builderTicket(){
  await page.goto(HOST+'/wp-admin/edit.php?post_type=page&page=esc-visual-builder&esc_vb_page='+PAGE_ID,{waitUntil:'domcontentloaded',timeout:60000});
  const frame=page.locator('#esc-vb-frame');
  await frame.waitFor({state:'attached',timeout:20000});
  const src=await frame.getAttribute('src');
  assert.ok(src,'Builder preview iframe missing');
  const u=new URL(src,'https://esc.vn');
  const ticket=u.searchParams.get('ticket');
  assert.match(ticket||'',/^[a-f0-9]{64}$/);
  return ticket;
}
async function post(path,data){
  const result=await page.evaluate(async({host,path,data,nonce})=>{
    const r=await fetch(host+'/wp-json/esc-builder/v1/'+path,{
      method:'POST',credentials:'same-origin',cache:'no-store',
      headers:{'X-WP-Nonce':nonce,'Content-Type':'application/json','Accept':'application/json'},
      body:JSON.stringify(data)
    });
    let body={}; try{body=await r.json();}catch{}
    return {status:r.status,body};
  },{host:HOST,path,data,nonce});
  if(result.status!==200) throw Error(path+' HTTP '+result.status+': '+String(result.body?.message||'unknown error'));
  return result.body;
}
async function readRows(ticket){
  const body=await post('editable-text',{page_id:PAGE_ID,ticket,table_id:TABLE});
  assert.equal(body.table_id,TABLE);
  assert.match(body.version,/^[a-f0-9]{64}$/);
  assert.ok(Array.isArray(body.rows));
  return body;
}
async function saveBatch(ticket,state,changes){
  return post('save-seasonal-settings',{
    page_id:PAGE_ID,ticket,table_id:TABLE,
    expected_version:state.version,changes,
  });
}
async function tableRead(){
  const result=await page.evaluate(async({host,table,nonce})=>{
    const r=await fetch(host+'/wp-json/tablepress/v1/table/'+table,{
      credentials:'same-origin',cache:'no-store',
      headers:{'X-WP-Nonce':nonce,Accept:'application/json'}
    });
    let body={}; try{body=await r.json();}catch{}
    return {status:r.status,body};
  },{host:HOST,table:TABLE,nonce});
  assert.equal(result.status,200);
  return result.body;
}
function itemValue(table,key){return table.items.find(x=>x.key===key)?.value;}
async function freshState(){
  nonce=await getNonce();
  const ticket=await builderTicket();
  nonce=await getNonce();
  return {ticket,state:await readRows(ticket)};
}
async function restore(){
  if(!needsRestore||originalValue===null||originalDuration===null)return;
  try{
    const {ticket,state}=await freshState();
    const updates={};
    if(state.rows.find(x=>x.key===KEY)?.title!==originalValue)updates[KEY]=originalValue;
    if(state.rows.find(x=>x.key===DURATION)?.title!==originalDuration)updates[DURATION]=originalDuration;
    if(Object.keys(updates).length){
      const result=await saveBatch(ticket,state,updates);
      assert.equal(result.saved,true);
    }
    const table=await tableRead();
    assert.equal(itemValue(table,KEY),originalValue);
    assert.equal(itemValue(table,DURATION),originalDuration);
    needsRestore=false;
    ev.cleanup_remaining=0;
    ev.checks.rollback='PASS';
  }catch(e){
    ev.cleanup_remaining=1;
    ev.checks.rollback='FAIL: '+String(e.message).slice(0,220);
  }
}

try{
  assert.ok(process.env.WP_ADMIN_USERNAME&&process.env.WP_ADMIN_PASSWORD);
  await login();

  const beforeTable=await tableRead();
  originalEnabled=itemValue(beforeTable,'enabled');
  assert.match(originalEnabled||'',/^(true|false)$/);
  originalValue=itemValue(beforeTable,KEY);
  originalDuration=itemValue(beforeTable,DURATION);
  assert.match(originalValue||'',/^[0-8]$/);
  assert.match(originalDuration||'',/^[0-5]$/);
  const testValue=originalValue==='8'?'7':'8';
  const testDuration=originalDuration==='5'?'4':'5';

  let ticket=await builderTicket();
  await page.waitForFunction(()=>typeof window.escVBGetTicket==='function',null,{timeout:20000});
  const launcher=page.locator('#esc-vb-seasonal-launcher');
  await launcher.waitFor({state:'visible',timeout:20000});
  assert.match(await launcher.innerText(),/Giao diện theo mùa/);
  const openButton=page.locator('#esc-vb-seasonal-open');
  await openButton.waitFor({state:'visible'});
  // Reproduce the stuck-loading regression: the preview manifest may omit the
  // Seasonal table, while the dedicated PHP launcher remains authorized.
  // Also force the >55s ticket-renewal path without sleeping for a minute.
  await page.evaluate(()=>{
    window.dispatchEvent(new CustomEvent('esc-vb-editable-rules',{detail:{}}));
  });
  await page.evaluate(()=>{
    const original=window.escVBGetTicket;
    if(typeof original!=='function')throw new Error('Builder ticket function missing');
    window.escVBGetTicket=()=>original(true);
  });
  await openButton.click();
  const editor=page.locator('#esc-vb-seasonal-config');
  await editor.waitFor({state:'visible',timeout:20000});
  assert.equal(await page.locator('#esc-vb-seasonal-form fieldset').count(),3);
  assert.equal(await page.locator('#esc-vb-seasonal-form [data-seasonal-key]').count(),12);
  assert.equal(await page.locator('#esc-vb-text-editor').isVisible(),false);
  for(const key of ['enabled','activation_mode','start_at','end_at','display_scope',
     'effects.logo_hat','effects.christmas_lights','effects.pine_decoration',
     'effects.snowfall','effects.promotion_gift',KEY,DURATION]){
    assert.equal(await page.locator('[data-seasonal-key="'+key+'"]').count(),1,'Missing control: '+key);
  }
  await page.screenshot({path:'seasonal-builder-live-evidence/seasonal-launcher.png',fullPage:false});
  ev.checks.seasonalLauncher='PASS';
  ev.checks.seasonalDirectOpen='PASS';
  ev.checks.allFieldsVisible='PASS';
  ev.checks.previewManifestOmission='PASS';
  ev.checks.forcedTicketRenewal='PASS';

  nonce=await getNonce();
  let state=await readRows(ticket);
  const row=state.rows.find(x=>x.key===KEY);
  assert.ok(row,'Seasonal performance row missing');
  assert.equal(row.field,'value');
  assert.equal(row.title,originalValue);
  assert.equal(row.editable,true);
  const readonly=state.rows.find(x=>x.key==='schema_version');
  assert.ok(readonly);
  assert.equal(readonly.editable,false);
  ev.checks.builderRead='PASS';
  ev.checks.readonlyGuard='PASS';
  assert.equal(await page.locator('#esc-vb-seasonal-save').isDisabled(),true,
    'Opening the form must not mark untouched datetime fields as dirty');
  assert.equal(await page.evaluate(()=>window.escVBSeasonalHasDraft?.()),false,
    'Freshly loaded Seasonal form should have no draft');
  ev.checks.initialCleanState='PASS';

  // The UI must perform one atomic TablePress write for two independent keys.
  await page.locator('[data-seasonal-key="'+KEY+'"]').fill(testValue);
  await page.locator('[data-seasonal-key="'+DURATION+'"]').fill(testDuration);
  assert.equal(await page.locator('#esc-vb-seasonal-save').isEnabled(),true);
  needsRestore=true; // Cleanup even if browser/network assertions fail after save.
  const saveResponses=[];
  page.on('response',response=>{
    if(response.url().includes('/save-seasonal-settings'))saveResponses.push(response.status());
  });
  await page.locator('#esc-vb-seasonal-save').click();
  try {
    await page.waitForFunction(() => /Đã lưu|Chưa xác minh|không hợp lệ|quá thời gian/.test(
      document.getElementById('esc-vb-seasonal-feedback')?.textContent||''),null,{timeout:20000});
  } catch(e) {
    const shown=await page.locator('#esc-vb-seasonal-feedback').innerText().catch(()=>'?');
    throw Error('Seasonal save UI timed out. Feedback: '+shown+'. REST statuses: '+JSON.stringify(saveResponses));
  }
  const shown=await page.locator('#esc-vb-seasonal-feedback').innerText();
  assert.match(shown,/Đã lưu 2 thiết lập/,'Seasonal save UI: '+shown+'; REST statuses: '+JSON.stringify(saveResponses));
  ev.changed=2;

  const midTable=await tableRead();
  assert.equal(itemValue(midTable,KEY),testValue);
  assert.equal(itemValue(midTable,DURATION),testDuration);
  assert.equal(itemValue(midTable,'enabled'),originalEnabled);
  const beforeItems=beforeTable.items.map(x=>x.key===KEY?{...x,value:testValue}:
    x.key===DURATION?{...x,value:testDuration}:x);
  assert.deepEqual(midTable.items,beforeItems);
  ev.checks.saveReadback='PASS';
  ev.checks.atomicBatchIntegrity='PASS';

  ({ticket,state}=await freshState());
  assert.equal(state.rows.find(x=>x.key===KEY)?.title,testValue);
  assert.equal(state.rows.find(x=>x.key===DURATION)?.title,testDuration);
  ev.checks.reloadReadback='PASS';

  const restored=await saveBatch(ticket,state,{[KEY]:originalValue,[DURATION]:originalDuration});
  assert.equal(restored.saved,true);
  needsRestore=false;
  const finalTable=await tableRead();
  assert.deepEqual(finalTable.items,beforeTable.items);
  assert.equal(itemValue(finalTable,'enabled'),originalEnabled);

  ({ticket,state}=await freshState());
  assert.equal(state.rows.find(x=>x.key===KEY)?.title,originalValue);
  assert.equal(state.rows.find(x=>x.key===DURATION)?.title,originalDuration);
  ev.checks.restoreReadback='PASS';
  ev.checks.enabledPreserved=originalEnabled;
  ev.cleanup_remaining=0;
  ev.status='BUILDER_SAVE_INTEGRITY_PASS';
  saveEvidence();
  console.log('SEASONAL_BUILDER_LIVE_RESULT '+JSON.stringify(ev));
}catch(e){
  ev.status='PARTIAL';
  ev.error=String(e?.message||e).slice(0,500);
  await restore();
  saveEvidence();
  console.log('SEASONAL_BUILDER_LIVE_RESULT '+JSON.stringify(ev));
  process.exitCode=1;
}finally{
  if(needsRestore)await restore();
  saveEvidence();
  await browser.close();
}
