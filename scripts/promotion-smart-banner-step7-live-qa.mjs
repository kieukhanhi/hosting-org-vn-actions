import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {chromium} from 'playwright';

const SOURCE='247d8165a0d8c58bbf738c5dcea525808717dddf';
const ACTION_COMMIT='082dd394dc8f0974f6a6f18391b3dde6d001bd1d';
const BUILD_RUN=48716645924;
const SITE='https://esc.vn';
const ADMIN='https://admin.esc.vn';
const DIR=path.resolve('smart-promotion-step7-evidence');
fs.mkdirSync(DIR,{recursive:true});
const evidence={step:7,buildRun:BUILD_RUN,sourceSha:SOURCE,actionCommit:ACTION_COMMIT,stage:'STARTED',checks:{},viewports:{},builder:{},cleanup_remaining:0};
const save=()=>fs.writeFileSync(path.join(DIR,'result.json'),JSON.stringify(evidence,null,2));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const plain=x=>String(x??'').trim();
const yes=x=>['1','true','yes','on'].includes(plain(x).toLowerCase());
const today=()=>{
 const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
 const m=Object.fromEntries(parts.map(p=>[p.type,p.value]));
 return m.year+'-'+m.month+'-'+m.day;
};
const active=(r,day)=>yes(r.enabled)&&yes(r.featured)&&(!plain(r.start_date)||plain(r.start_date)<=day)&&(!plain(r.end_date)||plain(r.end_date)>=day);
const overlap=(a,b)=>Boolean(a&&b&&a.x+a.width>b.x&&b.x+b.width>a.x&&a.y+a.height>b.y&&b.y+b.height>a.y);
const safe=(v)=>typeof v==='string'?v.slice(0,250):v;
let browser;

async function buildGate(){
 const token=process.env.GH_TOKEN;
 assert.ok(token,'Missing Actions status token');
 const url='https://api.github.com/repos/ngocnhanvo/escvn-actions/actions/runs/'+BUILD_RUN;
 const deadline=Date.now()+360000;
 let run;
 while(Date.now()<deadline){
  const res=await fetch(url,{headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json'},signal:AbortSignal.timeout(15000)});
  assert.equal(res.status,200,'Cannot confirm authoritative GitHub build status');
  run=await res.json();
  assert.equal(run.head_sha,ACTION_COMMIT,'Wrong build request commit');
  if(run.status==='completed')break;
  console.log('BUILD_WAIT run='+BUILD_RUN+' status='+run.status);
  await sleep(8000);
 }
 assert.ok(run?.status==='completed','BUILD_TIMEOUT for run '+BUILD_RUN);
 assert.equal(run.conclusion,'success','Production build failed');
 evidence.checks.build={run:BUILD_RUN,status:'success',requestSha:ACTION_COMMIT};evidence.stage='BUILD_SUCCESS';save();
 console.log('BUILD_SUCCESS '+BUILD_RUN);
}

async function readiness(){
 const context=await browser.newContext();
 let last='';
 try{
  const deadline=Date.now()+120000;
  while(Date.now()<deadline){
   const response=await context.request.get(SITE+'/esc-release.json?smartqa='+Date.now(),{headers:{'Cache-Control':'no-cache'},timeout:10000}).catch(()=>null);
   const marker=response?.ok()?await response.json().catch(()=>null):null;
   last='HTTP '+(response?.status()??'error')+' commit='+plain(marker?.commit)+' target='+plain(marker?.target);
   if(marker?.commit===SOURCE&&marker?.target==='esc.vn'){
    evidence.checks.releaseMarker={commit:marker.commit,target:marker.target};evidence.stage='DEPLOY_READY';save();console.log('DEPLOY_READY '+marker.commit);return;
   }
   await sleep(8000);
  }
  throw Error('DEPLOY_TIMEOUT: expected source '+SOURCE+' at '+SITE+'/esc-release.json, last '+last);
 }finally{await context.close();}
}

async function wpRead(){
 const user=process.env.WP_ADMIN_USERNAME,pass=process.env.WP_ADMIN_PASSWORD;
 assert.ok(user&&pass,'Missing authorized WordPress read credentials');
 const context=await browser.newContext({timezoneId:'Asia/Ho_Chi_Minh'});
 const page=await context.newPage();
 try{
  await page.goto(ADMIN+'/wp-admin/',{waitUntil:'domcontentloaded',timeout:60000});
  if(await page.locator('#user_login').isVisible().catch(()=>false)){
   await page.locator('#user_login').fill(user);
   await page.locator('#user_pass').fill(pass);
   const text=await page.locator('#loginform').innerText();
   const match=text.match(/(\d+)\s*([+\-x×*])\s*(\d+)\s*(?:=|\?)/i);
   if(match){
    const input=page.locator('#loginform input[name*="captcha" i],#loginform input[id*="captcha" i],#loginform input[name*="math" i],#loginform input[type="number"]').first();
    assert.ok(await input.count(),'Unsupported login captcha');
    const a=Number(match[1]),b=Number(match[3]);await input.fill(String(match[2]==='+'?a+b:match[2]==='-'?a-b:a*b));
   }
   await page.locator('#wp-submit').click();
   await page.waitForURL(u=>u.origin===ADMIN&&u.pathname.includes('wp-admin'),{timeout:60000});
  }
  assert.ok(page.url().includes('/wp-admin/'),'WordPress authentication failed');
  const response=await context.request.get(ADMIN+'/wp-admin/admin-ajax.php?action=rest-nonce',{timeout:30000});
  assert.equal(response.status(),200);
  const nonce=(await response.text()).trim();assert.match(nonce,/^[a-f0-9]{10}$/);
  const headers={'X-WP-Nonce':nonce,Accept:'application/json'};
  const res=await context.request.get(ADMIN+'/wp-json/tablepress/v1/table/khuyenmai_00',{headers,timeout:30000});
  assert.equal(res.status(),200,'ESC Table cannot read');
  const table=await res.json();
  assert.equal(table.id,'khuyenmai_00');
  assert.ok(table.items?.length>=1,'WordPress promotion data missing');
  const day=today(), featured=table.items.filter(r=>active(r,day));
  evidence.checks.cms={table:'khuyenmai_00',rows:table.items.length,activeFeatured:featured.length,readOnly:true,day};
  save();
  return {table,featured,context,page};
 }catch(err){await context.close();throw err;}
}

async function checkHome(name,viewport,featured){
 const ctx=await browser.newContext({viewport,timezoneId:'Asia/Ho_Chi_Minh',reducedMotion:'reduce'});
 const page=await ctx.newPage();
 const errors=[],consoleErrors=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('console',m=>{if(m.type()==='error')consoleErrors.push(m.text())});
 try{
  await page.addInitScript(()=>{
   window.__smartQA={cls:0,lcp:null};
   try{new PerformanceObserver(l=>l.getEntries().forEach(e=>{if(!e.hadRecentInput)window.__smartQA.cls+=e.value;})).observe({type:'layout-shift',buffered:true});}catch{}
   try{new PerformanceObserver(l=>l.getEntries().forEach(e=>window.__smartQA.lcp=e.startTime)).observe({type:'largest-contentful-paint',buffered:true});}catch{}
  });
  const r=await page.goto(SITE+'/?smartqa='+Date.now(),{waitUntil:'domcontentloaded',timeout:60000});
  assert.equal(r.status(),200,name+': homepage HTTP');
  await page.waitForTimeout(600);
  const banner=page.locator('[data-esc-smart-banner]'),gift=page.locator('[data-esc-hot-gift]'),dialog=page.locator('[data-esc-hot-promotion-popup]');
  const count=featured.length;
  assert.equal(await gift.count(),count?1:0,name+': gift vs eligible promotions');
  if(count===0){assert.equal(await banner.count(),0,name+': banner unexpectedly shown');return}
  assert.equal(await gift.isVisible(),true,name+': gift must show immediately');
  assert.equal(await banner.count()<=1,true,name+': duplicate banner');
  const root=page.locator('[data-tablepress-preview="home_00"]').first();
  if(await banner.count()&&await root.count()){
   const b=await banner.boundingBox(),a=await root.boundingBox();
   assert.ok(b&&a&&b.y>=a.y+a.height-2,name+': banner must follow domain search');
  }
  const stage=page.locator('[data-esc-smart-stage]');
  if(await banner.isVisible()){
   const b=await stage.boundingBox();
   assert.ok(b&&Math.abs(b.width/b.height-5)<0.2,name+': banner not 5:1');
   const visibleSlides=page.locator('[data-esc-smart-slide]:visible');
   assert.equal(await visibleSlides.count(),1,name+': multiple visible banner slides');
   const img=visibleSlides.first().locator('img');
   await img.scrollIntoViewIfNeeded();
   await img.evaluate(el=>el.decode().catch(()=>{}));
   assert.equal(await img.evaluate(el=>el.naturalWidth>0),true,name+': banner image broken');
   if(await page.locator('[data-esc-smart-dot]:visible').count()>1){
    const dots=page.locator('[data-esc-smart-dot]:visible');
    const x=await dots.first().boundingBox();assert.ok(x&&x.width>=36&&x.height>=36,name+': dot tap target');
    const before=await visibleSlides.first().getAttribute('data-esc-smart-id');
    await dots.nth(1).click();
    const after=await visibleSlides.first().getAttribute('data-esc-smart-id');
    assert.notEqual(after,before,name+': slider dots failed');
    if(viewport.width>=640){
     assert.equal(await page.locator('[data-esc-smart-next]').isVisible(),true,name+': desktop arrows hidden');
     await page.locator('[data-esc-smart-next]').click();
    }else{
     assert.equal(await page.locator('[data-esc-smart-next]').isVisible(),false,name+': mobile arrows should be hidden');
     await stage.dispatchEvent('pointerdown',{pointerType:'touch',clientX:180,clientY:80});
     await stage.dispatchEvent('pointerup',{pointerType:'touch',clientX:65,clientY:82});
    }
   }
  }
  await page.evaluate(()=>window.scrollTo(0,document.body.scrollHeight));
  assert.equal(await gift.isVisible(),true,name+': gift disappears after scroll');
  await page.evaluate(()=>window.scrollTo(0,0));
  assert.equal(await gift.isVisible(),true,name+': gift disappears near banner');
  const chat=page.locator('#widget-toggle'),menu=page.locator('#widget-menu');
  if(await chat.count()){
   assert.equal(overlap(await gift.boundingBox(),await chat.boundingBox()),false,name+': gift overlaps chat button');
   await chat.click();
   await page.waitForTimeout(360);
   assert.equal(overlap(await gift.boundingBox(),await menu.boundingBox()),false,name+': gift overlaps expanded contact menu');
   await chat.click();await page.waitForTimeout(360);
  }
  assert.equal(await dialog.evaluate(el=>el.open),false,name+': popup auto-opened');
  await page.locator('[data-esc-hot-gift-open]').click();
  assert.equal(await dialog.evaluate(el=>el.open),true,name+': popup did not open');
  assert.equal(await page.locator('[data-esc-hot-item]:visible').count(),Math.min(count,3),name+': popup HOT count');
  await page.screenshot({path:path.join(DIR,name+'-popup.png'),fullPage:false,animations:'disabled'});
  const link=page.locator('[data-esc-hot-all-link]:visible').first();
  assert.equal(await link.getAttribute('href'),'/khuyen-mai',name+': all promotions link');
  const first=page.locator('[data-esc-hot-item]:visible').first();
  await first.locator('[data-esc-hot-promotion-detail]').click();
  assert.equal(await page.locator('[data-esc-hot-detail]:visible').count(),1,name+': detail missing');
  await page.locator('[data-esc-hot-back]:visible').click();
  assert.equal(await page.locator('[data-esc-hot-list]').isVisible(),true,name+': popup back failed');
  await page.keyboard.press('Escape');
  assert.equal(await dialog.evaluate(el=>el.open),false,name+': Escape close failed');
  const overflow=await page.evaluate(()=>({client:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
  assert.ok(overflow.scroll<=overflow.client+2,name+': page overflows horizontally');
  await page.screenshot({path:path.join(DIR,name+'-home.png'),fullPage:false,animations:'disabled'});
  assert.deepEqual(errors,[],name+': JS exceptions');
  evidence.viewports[name]={viewport,eligibleFeatured:count,popupItems:Math.min(count,3),bannerCount:await banner.count(),giftVisible:true,overflow,performance:await page.evaluate(()=>window.__smartQA),pageErrors:errors.length,consoleErrors:consoleErrors.slice(0,3).map(safe)};
  save();
  console.log('PRODUCTION_HOME_PASS '+name+' '+JSON.stringify(evidence.viewports[name]));
 }finally{await ctx.close();}
}

async function checkArchive(viewport,table){
 const ctx=await browser.newContext({viewport,timezoneId:'Asia/Ho_Chi_Minh'});
 const page=await ctx.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 try{
  const r=await page.goto(SITE+'/khuyen-mai?smartqa='+Date.now(),{waitUntil:'domcontentloaded',timeout:60000});
  assert.equal(r.status(),200,'/khuyen-mai HTTP');
  const cards=page.locator('#esc-promotion-center [data-promotion-card]');
  await cards.first().waitFor({state:'visible',timeout:10000});
  assert.equal(await cards.count(),table.items.filter(x=>yes(x.enabled)&&plain(x.promotion_id)&&plain(x.title)).length,'Promotion archive card count regression');
  const filters=page.locator('[data-promotion-category-filter]');assert.ok(await filters.count()>1,'Promotion filters missing');
  await page.locator('[data-promotion-category-filter="all"]').click();
  await page.locator('[data-promotion-status-filter]').selectOption('all');
  const detail=page.locator('[data-promotion-detail-trigger]').first();
  await detail.click();
  assert.equal(await page.locator('[data-promotion-dialog][open]').count(),1,'Promotion archive dialog missing');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('[data-promotion-dialog][open]').count(),0,'Promotion archive dialog Escape');
  assert.deepEqual(errors,[],'Promotion archive JS errors');
  evidence.checks.archive={cards:await cards.count(),filters:true,popup:true};save();console.log('PRODUCTION_ARCHIVE_PASS');
 }finally{await ctx.close();}
}

async function checkBuilderReadOnly(session,activeFeatured){
 const {page}=session;
 if(!activeFeatured.length){evidence.builder={status:'SKIPPED',reason:'no active featured promotions'};save();return}
 const url=ADMIN+'/wp-admin/edit.php?post_type=page&page=esc-visual-builder&esc_vb_page=248';
 try{
  await page.goto(url,{waitUntil:'domcontentloaded',timeout:60000});
  const frame=page.frameLocator('iframe[src*="/esc-builder/preview/"]');
  const gift=frame.locator('[data-esc-hot-gift]');
  await gift.waitFor({state:'visible',timeout:20000});
  assert.equal(await gift.getAttribute('data-esc-source-scope'),'external-page-readonly','Builder Home source scope invalid');
  assert.equal(await frame.locator('[data-esc-builder-row],[data-esc-builder-cell-row],[data-esc-builder-image-row]').filter({visible:true}).count(),0,'Builder Home incorrectly exposes editable native rows');
  await gift.locator('[data-esc-hot-gift-open]').click();
  const title=frame.locator('[data-esc-hot-item]:visible [data-esc-promotion-field="title"]').first();
  await title.click();
  await page.waitForTimeout(900);
  const moved=page.url().includes('esc_vb_page=606')||page.url().includes('esc_vb_page%3D606')||(await page.locator('iframe[src*="/esc-builder/preview/606"]').count())>0;
  evidence.builder={preview:true,sourcePage:'/khuyen-mai',navigation:moved?'PASS':'NOT_CONFIRMED',readOnly:true,saveReadback:'NOT_TESTED'};
  save();
  assert.ok(moved,'Builder did not navigate selected promotion to its owner /khuyen-mai');
  console.log('BUILDER_PREVIEW_NAV_PASS');
 }catch(e){
  const framePaths=page.frames().map(frame=>{try{return new URL(frame.url()).pathname;}catch{return 'invalid';}}).filter(x=>x.startsWith('/esc-builder/')||x.startsWith('/wp-admin/'));
  evidence.builder={status:'ERROR',reason:safe(e.message),framePaths,saveReadback:'NOT_TESTED'};
  save();
  console.error('BUILDER_PREVIEW_FAILED '+JSON.stringify({reason:safe(e.message),framePaths}));
  throw e;
 }
}

async function main(){
 save();
 try{
  await buildGate();
  browser=await chromium.launch({headless:true});
  await readiness();
  const session=await wpRead();
  try{
   for(const [name,viewport] of [['desktop',{width:1440,height:960}],['mobile',{width:390,height:844}],['mobile-small',{width:320,height:700}]]){
    await checkHome(name,viewport,session.featured);
   }
   await checkArchive({width:390,height:844},session.table);
   await checkBuilderReadOnly(session,session.featured);
  }finally{await session.context.close();}
  evidence.stage='QA_PASS';save();console.log('SMART_PROMOTION_PRODUCTION_QA_PASS '+JSON.stringify({sha:SOURCE,build:BUILD_RUN,viewports:Object.keys(evidence.viewports),builder:evidence.builder,archive:evidence.checks.archive,cleanup:0}));
 }catch(e){evidence.stage='QA_FAILED';evidence.error=String(e?.stack||e).slice(0,6000);save();console.error('SMART_PROMOTION_PRODUCTION_QA_FAILED '+evidence.error);throw e;}
 finally{await browser?.close().catch(()=>{});}
}
await main();
