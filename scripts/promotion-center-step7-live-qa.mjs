import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';

const ADMIN='https://admin.esc.vn';
const SITE='https://esc.vn';
const PAGE_ID=606;
const TABLE_ID='khuyenmai_00';
const EXPECTED_SHA='d91ea45974eaa652a0d2ff03799c8918f7d1726f';
const expectedFields=[
  'promotion_id','title','category','image','description','content','offer','coupon',
  'start_date','end_date','featured','enabled','badge','button','link'
];
const dir='promotion-step7-live-evidence';
fs.mkdirSync(dir,{recursive:true});
const evidence={
  step:7,
  scope:'Production read QA + one reversible Visual Builder item edit on khuyenmai_00; no Page/Product/Coupon/Media/Menu writes',
  source_sha:EXPECTED_SHA,
  status:'RUNNING',
  cleanup_remaining:null,
  build:{source_sha:EXPECTED_SHA},
  data:{},
  viewports:{},
  builder:{},
  checks:{}
};
const save=()=>fs.writeFileSync(dir+'/result.json',JSON.stringify(evidence,null,2));
const plain=v=>String(v??'').replace(/\s+/g,' ').trim();
const truthy=v=>['1','true','yes','on'].includes(plain(v).toLowerCase());
const categories=v=>[...new Set(plain(v).toLowerCase().split(/[;,]/).map(x=>x.trim()).filter(x=>/^[a-z0-9-]+$/.test(x)))];
const ymd=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const statusOf=(item,today)=>{
  if(!truthy(item.enabled))return 'hidden';
  const s=/^\d{4}-\d{2}-\d{2}$/.test(plain(item.start_date))?plain(item.start_date):'';
  const e=/^\d{4}-\d{2}-\d{2}$/.test(plain(item.end_date))?plain(item.end_date):'';
  if(!s&&!e)return 'unlimited';
  if(s&&s>today)return 'upcoming';
  if(e&&e<today)return 'expired';
  return 'active';
};
const statusLabel=s=>({active:'Đang diễn ra',upcoming:'Sắp diễn ra',unlimited:'Không giới hạn',expired:'Hết hạn',hidden:'Tạm ẩn'}[s]||'');

async function login(page,user,pass){
  await page.goto(ADMIN+'/wp-admin/',{waitUntil:'domcontentloaded',timeout:60000});
  if(await page.locator('#user_login').isVisible().catch(()=>false)){
    await page.locator('#user_login').fill(user);
    await page.locator('#user_pass').fill(pass);
    const text=await page.locator('#loginform').innerText();
    const m=text.match(/(\d+)\s*([+\-x×*])\s*(\d+)\s*(?:=|\?)/i);
    if(m){
      const input=page.locator('#loginform input[name*="captcha" i],#loginform input[id*="captcha" i],#loginform input[name*="math" i],#loginform input[type="number"]').first();
      assert.ok(await input.count(),'Unsupported login verification');
      const a=Number(m[1]),b=Number(m[3]);
      await input.fill(String(m[2]==='+'?a+b:m[2]==='-'?a-b:a*b));
    }
    await Promise.all([
      page.waitForNavigation({waitUntil:'domcontentloaded',timeout:60000}),
      page.locator('#wp-submit').click()
    ]);
  }
  assert.equal(new URL(page.url()).origin,ADMIN);
  assert.ok(page.url().includes('/wp-admin/')&&!page.url().includes('wp-login'),'WordPress login failed');
}
async function wpSession(context,page,user,pass){
  await login(page,user,pass);
  const r=await context.request.get(ADMIN+'/wp-admin/admin-ajax.php?action=rest-nonce',{timeout:30000});
  assert.equal(r.status(),200);
  const nonce=(await r.text()).trim();
  assert.match(nonce,/^[a-f0-9]{10}$/);
  const headers={'X-WP-Nonce':nonce,Accept:'application/json'};
  const get=async path=>{
    const res=await context.request.get(ADMIN+path,{headers,timeout:30000});
    assert.equal(res.status(),200,'GET '+path+' HTTP '+res.status());
    return res.json();
  };
  return {nonce,headers,get};
}
function verifyTable(table,page){
  assert.equal(table.id,TABLE_ID);
  assert.deepEqual((table.fields||[]).map(x=>x.key),expectedFields);
  assert.equal(table.items?.length,7);
  assert.equal(table.items.filter(x=>truthy(x.featured)).length,2);
  assert.equal(table.items.filter(x=>truthy(x.enabled)).length,7);
  assert.ok(!table.meta?.api||table.meta.api===''||table.meta.api==='None');
  const raw=String(page.content?.raw??'');
  assert.equal((raw.match(/\[table\s+id=khuyenmai_00\s*\/\]/g)||[]).length,1);
  evidence.data={rows:7,featured:2,regular:5,enabled:7,pageId:page.id,pageModifiedGmt:page.modified_gmt,pageOwnsTable:true};
}
async function waitReady(context){
  const deadline=Date.now()+120000;
  let last={};
  while(Date.now()<deadline){
    try{
      const marker=await context.request.get(SITE+'/esc-release.json?step7='+Date.now(),{headers:{'Cache-Control':'no-cache'},timeout:15000});
      const release=marker.ok()?await marker.json().catch(()=>null):null;
      const page=await context.request.get(SITE+'/khuyen-mai?step7='+Date.now(),{headers:{'Cache-Control':'no-cache'},timeout:15000});
      const html=page.ok()?await page.text():'';
      last={markerHttp:marker.status(),pageHttp:page.status(),commit:release?.commit||'',hasRoot:html.includes('esc-promotion-center')};
      console.log('PROMOTION_STEP7_READINESS '+JSON.stringify(last));
      if(marker.ok()&&release?.commit===EXPECTED_SHA&&release?.target==='esc.vn'&&page.ok()&&last.hasRoot){
        evidence.checks.deployReady=last;save();return;
      }
    }catch(error){last={error:String(error?.message||error).slice(0,160)};}
    await new Promise(r=>setTimeout(r,5000));
  }
  throw Error('DEPLOY_TIMEOUT '+JSON.stringify(last));
}
async function viewportQa(browser,table,name,viewport){
  const context=await browser.newContext({viewport,timezoneId:'Asia/Ho_Chi_Minh'});
  const page=await context.newPage();
  const consoleErrors=[],pageErrors=[];
  page.on('console',m=>{if(m.type()==='error')consoleErrors.push(m.text())});
  page.on('pageerror',e=>pageErrors.push(String(e)));
  try{
    const res=await page.goto(SITE+'/khuyen-mai?qa='+name+'-'+Date.now(),{waitUntil:'domcontentloaded',timeout:60000});
    assert.equal(res.status(),200);
    await page.locator('#esc-promotion-center').waitFor({state:'visible',timeout:30000});
    const publicItems=table.items.filter(x=>truthy(x.enabled)&&plain(x.promotion_id)&&plain(x.title));
    assert.equal(await page.locator('[data-promotion-card]').count(),7,name+': cards');
    assert.equal(await page.locator('[data-promotion-featured-list] [data-promotion-card]').count(),2,name+': featured');
    assert.equal(await page.locator('[data-promotion-regular-list] [data-promotion-card]').count(),5,name+': regular');
    assert.equal(await page.locator('[data-promotion-regular-list] [data-promotion-card] img').count(),0,name+': regular image leak');
    assert.equal(await page.locator('#esc-khuyen-mai-thang').count(),0,name+': legacy root still rendered');
    assert.equal(await page.locator('[data-promotion-status-filter] option[value="hidden"]').count(),0,name+': hidden option leaked');

    const expectedCats=[...new Set(publicItems.flatMap(x=>categories(x.category)))];
    assert.equal(await page.locator('[data-promotion-category-filter]').count(),expectedCats.length+1);
    for(const cat of expectedCats){
      await page.locator('[data-promotion-category-filter="'+cat+'"]').click();
      const expected=publicItems.filter(x=>categories(x.category).includes(cat)).length;
      assert.equal(await page.locator('[data-promotion-card]:visible').count(),expected,name+': category '+cat);
    }
    await page.locator('[data-promotion-category-filter="all"]').click();

    const today=ymd();
    const statusCounts=Object.fromEntries(['active','upcoming','unlimited','expired'].map(s=>[s,publicItems.filter(x=>statusOf(x,today)===s).length]));
    const select=page.locator('[data-promotion-status-filter]');
    for(const s of ['active','upcoming','unlimited','expired']){
      await select.selectOption(s);
      assert.equal(await page.locator('[data-promotion-card]:visible').count(),statusCounts[s],name+': status '+s);
    }
    await select.selectOption('all');

    for(const item of publicItems){
      const card=page.locator('[data-promotion-card][data-promotion-id="'+plain(item.promotion_id)+'"]');
      assert.equal(await card.count(),1);
      assert.equal(plain(await card.locator('[data-promotion-status-label]').innerText()),statusLabel(statusOf(item,today)));
    }

    const card=page.locator('[data-promotion-regular-list] [data-promotion-card]').first();
    const id=await card.getAttribute('data-promotion-id');
    const dialog=page.locator('#promotion-dialog-'+id);
    await card.locator('[data-promotion-detail-trigger]').click();
    assert.equal(await dialog.evaluate(n=>n.open),true,name+': dialog open');
    await dialog.locator('[data-promotion-dialog-close]').click();
    assert.equal(await dialog.evaluate(n=>n.open),false,name+': close');
    await card.locator('[data-promotion-detail-trigger]').click();
    await page.keyboard.press('Escape');
    assert.equal(await dialog.evaluate(n=>n.open),false,name+': escape');
    await card.locator('[data-promotion-detail-trigger]').click();
    const box=await dialog.boundingBox();assert.ok(box);
    await page.mouse.click(Math.max(1,box.x-8),Math.max(1,box.y-8));
    await page.waitForTimeout(120);
    assert.equal(await dialog.evaluate(n=>n.open),false,name+': backdrop');

    const overflow=await page.evaluate(()=>({scrollWidth:document.documentElement.scrollWidth,clientWidth:document.documentElement.clientWidth,bodyScrollWidth:document.body.scrollWidth}));
    assert.ok(overflow.scrollWidth<=overflow.clientWidth+2,name+': horizontal overflow');
    const boxes=await page.locator('[data-promotion-regular-list] [data-promotion-card]').evaluateAll(nodes=>nodes.slice(0,3).map(n=>{const r=n.getBoundingClientRect();return{x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width)}}));
    if(name==='desktop'){
      assert.ok(boxes.length===3&&Math.max(...boxes.map(x=>x.y))-Math.min(...boxes.map(x=>x.y))<8,'desktop: expected 3-column first row');
    }else{
      assert.ok(boxes.length>=2&&Math.abs(boxes[0].x-boxes[1].x)<4&&boxes[1].y>boxes[0].y,'mobile: expected one column');
    }
    await page.screenshot({path:dir+'/'+name+'.png',fullPage:true});
    assert.deepEqual(pageErrors,[],name+': page errors');
    assert.deepEqual(consoleErrors,[],name+': console errors');
    evidence.viewports[name]={viewport,cards:7,featured:2,regular:5,statusCounts,overflow,consoleErrors:0,pageErrors:0};
    save();
  }finally{await context.close();}
}

async function builderQa(browser,user,pass){
  const context=await browser.newContext({viewport:{width:1440,height:1000},timezoneId:'Asia/Ho_Chi_Minh'});
  const page=await context.newPage();
  const session=await wpSession(context,page,user,pass);
  const readTable=()=>session.get('/wp-json/tablepress/v1/table/'+TABLE_ID);
  const baseline=await readTable();
  const row=baseline.items.findIndex(x=>plain(x.promotion_id)==='vn-domain');
  assert.ok(row>=0,'vn-domain row missing');
  const original=plain(baseline.items[row].badge);
  const temp=(original?original+' ':'')+'[QA STEP7]';
  let tempApplied=false,restored=false,ticket='';
  const builderUrl=ADMIN+'/wp-admin/edit.php?post_type=page&page=esc-visual-builder&esc_vb_page='+PAGE_ID;

  async function openBuilder(){
    await page.goto(builderUrl,{waitUntil:'domcontentloaded',timeout:60000});
    const frameEl=page.locator('#esc-vb-frame');
    await frameEl.waitFor({state:'visible',timeout:30000});
    const src=new URL(await frameEl.getAttribute('src'));
    assert.equal(src.origin,SITE);
    assert.equal(src.pathname,'/esc-builder/preview/'+PAGE_ID);
    ticket=src.searchParams.get('ticket')||'';
    assert.ok(ticket);
    const frame=page.frameLocator('#esc-vb-frame');
    await frame.locator('#esc-promotion-center').waitFor({state:'visible',timeout:45000});
    return frame;
  }
  async function selectRow(frame){
    const title=frame.locator('[data-promotion-card][data-promotion-id="vn-domain"] [data-esc-builder-cell-field="title"]').first();
    await title.waitFor({state:'visible',timeout:20000});
    await title.click({timeout:20000});
    await page.waitForFunction(({table,row})=>document.getElementById('esc-vb-item-context')?.textContent.includes(table+' · dòng '+(row+1)),{table:TABLE_ID,row},{timeout:20000});
    const edit=page.locator('#esc-vb-item-edit');
    await edit.waitFor({state:'visible',timeout:10000});
    assert.equal(await edit.isDisabled(),false,'Builder edit item disabled');
  }
  async function editBadge(value){
    const frame=page.frameLocator('#esc-vb-frame');
    await selectRow(frame);
    await page.locator('#esc-vb-item-edit').click();
    const dialog=page.locator('#esc-vb-item-dialog');
    await dialog.waitFor({state:'visible',timeout:20000});
    const input=dialog.locator('[data-esc-item-field="badge"]');
    await input.waitFor({state:'visible',timeout:20000});
    const linkInput=dialog.locator('[data-esc-item-field="link"]');
    if(await linkInput.count()){
      const linkType=(await linkInput.getAttribute('type'))||'text';
      evidence.builder.linkInputType=linkType;
      assert.notEqual(linkType,'url','Builder relative link field still uses native URL validation');
      save();
    }
    await input.fill(value);
    await page.waitForFunction(()=>{
      const confirm=document.getElementById('esc-vb-item-confirm');
      const status=document.getElementById('esc-vb-item-dialog-status');
      return !!confirm && !confirm.disabled && !(status?.textContent||'').trim();
    },null,{timeout:20000});
    // openPopup() clears its internal busy flag in finally immediately after
    // exposing the fields. Yield one browser task so submit cannot race that
    // transition and be intentionally ignored by the Builder handler.
    await page.waitForTimeout(150);
    const responsePromise=page.waitForResponse(res=>{
      try{return new URL(res.url()).pathname.endsWith('/esc-builder/v1/update-item');}
      catch{return false;}
    },{timeout:30000});
    await page.evaluate(()=>{
      const form=document.getElementById('esc-vb-item-form');
      const confirm=document.getElementById('esc-vb-item-confirm');
      if(!(form instanceof HTMLFormElement)||!(confirm instanceof HTMLButtonElement))throw Error('Builder item form unavailable');
      form.requestSubmit(confirm);
    });
    const response=await responsePromise;
    let body=null;try{body=await response.json();}catch{}
    evidence.builder.lastUpdate={http:response.status(),saved:Boolean(body?.saved),unchanged:Boolean(body?.unchanged),code:body?.code||'',message:body?.message||''};
    save();
    if(!response.ok()||body?.code)throw Error('Builder update-item failed: HTTP '+response.status()+' '+JSON.stringify(body));
    await page.waitForFunction(()=>!document.getElementById('esc-vb-item-dialog')?.hasAttribute('open'),null,{timeout:12000});
    await page.waitForFunction(()=>/Đã sửa item|không có thay đổi/i.test(document.getElementById('esc-vb-item-status')?.textContent||''),null,{timeout:12000});
    return body;
  }
  async function fallbackRestore(){
    const current=await readTable();
    if(plain(current.items?.[row]?.badge)===original)return true;
    await page.goto(builderUrl,{waitUntil:'domcontentloaded',timeout:60000});
    const frameEl=page.locator('#esc-vb-frame');await frameEl.waitFor({state:'visible',timeout:30000});
    const src=new URL(await frameEl.getAttribute('src'));ticket=src.searchParams.get('ticket')||'';
    assert.ok(ticket);
    const common={page_id:PAGE_ID,ticket,table_id:TABLE_ID};
    const schemaRes=await context.request.post(ADMIN+'/wp-json/esc-builder/v1/item-schema',{
      headers:{'X-WP-Nonce':session.nonce,'Content-Type':'application/json',Accept:'application/json'},
      data:common,timeout:30000
    });
    assert.equal(schemaRes.status(),200,'fallback schema HTTP '+schemaRes.status());
    const schema=await schemaRes.json();
    const updateRes=await context.request.post(ADMIN+'/wp-json/esc-builder/v1/update-item',{
      headers:{'X-WP-Nonce':session.nonce,'Content-Type':'application/json',Accept:'application/json'},
      data:{...common,row,expected_version:schema.version,expected_row_hash:schema.row_hashes[row],values:{badge:original}},
      timeout:30000
    });
    assert.equal(updateRes.status(),200,'fallback restore HTTP '+updateRes.status());
    const restoredTable=await readTable();
    return plain(restoredTable.items?.[row]?.badge)===original;
  }

  try{
    await openBuilder();
    await editBadge(temp);
    tempApplied=true;
    const changed=await readTable();
    assert.equal(plain(changed.items[row].badge),temp,'Builder Save REST readback mismatch');
    evidence.builder.saveReadback=true;save();

    await editBadge(original);
    const finalTable=await readTable();
    assert.equal(plain(finalTable.items[row].badge),original,'Builder restore readback mismatch');
    assert.deepEqual(finalTable.items,baseline.items,'Promotion table rows differ after restore');
    restored=true;
    evidence.builder={row,field:'badge',promotion_id:'vn-domain',saveReadback:true,restoreReadback:true,previewPage:PAGE_ID};
    evidence.cleanup_remaining=0;save();
  }finally{
    if(!restored){
      try{
        const current=await readTable();
        const markerPresent=current.items.some(x=>String(x.badge??'').includes('[QA STEP7]'));
        if(markerPresent){
          restored=await fallbackRestore();
          evidence.builder.fallbackRestore=restored;
        }else if(JSON.stringify(current.items)===JSON.stringify(baseline.items)){
          restored=true;
          evidence.builder.fallbackRestore='NOT_NEEDED';
        }
      }catch(error){
        evidence.builder.cleanupError=String(error?.message||error).slice(0,300);
      }
      try{
        const finalTable=await readTable();
        evidence.cleanup_remaining=JSON.stringify(finalTable.items)===JSON.stringify(baseline.items)?0:1;
      }catch{evidence.cleanup_remaining=1;}
      save();
    }
    await context.close();
  }
  assert.equal(evidence.cleanup_remaining,0,'Temporary Builder edit was not fully restored');
}

async function main(){
  const user=process.env.WP_ADMIN_USERNAME,pass=process.env.WP_ADMIN_PASSWORD;
  assert.ok(user&&pass,'WordPress credentials missing');
  save();
  const browser=await chromium.launch({headless:true});
  try{
    const adminContext=await browser.newContext({timezoneId:'Asia/Ho_Chi_Minh'});
    const adminPage=await adminContext.newPage();
    const session=await wpSession(adminContext,adminPage,user,pass);
    const table=await session.get('/wp-json/tablepress/v1/table/'+TABLE_ID);
    const pages=await session.get('/wp-json/wp/v2/pages/'+PAGE_ID+'?context=edit&_fields=id,slug,status,modified_gmt,content');
    assert.equal(pages.slug,'khuyen-mai');assert.equal(pages.status,'publish');
    verifyTable(table,pages);
    await adminContext.close();

    const readiness=await browser.newContext();
    await waitReady(readiness);
    await readiness.close();

    await viewportQa(browser,table,'desktop',{width:1440,height:1000});
    await viewportQa(browser,table,'mobile',{width:390,height:844});
    await builderQa(browser,user,pass);

    evidence.status='QA_PASS';
    evidence.checks.live='PASS';
    save();
    console.log('PROMOTION_STEP7_LIVE_QA_PASS '+JSON.stringify(evidence));
  }catch(error){
    evidence.status='QA_FAILED';
    evidence.error=String(error?.stack||error?.message||error).slice(0,4000);
    if(evidence.cleanup_remaining===null)evidence.cleanup_remaining=0;
    save();
    console.error('PROMOTION_STEP7_LIVE_QA_FAIL '+evidence.error);
    throw error;
  }finally{
    await browser.close();
  }
}
await main();
