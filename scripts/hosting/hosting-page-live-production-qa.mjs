import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createHash} from 'node:crypto';
const site='https://webnew.hosting.org.vn', wp='https://admin.hosting.org.vn';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const get=async url=>{const r=await fetch(url,{cache:'no-store'});assert.ok(r.ok,'Read failed '+r.status);return r;};
const marker=async()=>await (await get(site+'/hosting-live-release.json?qa='+Date.now())).json();
const hash=text=>createHash('sha256').update(text).digest('hex');
const beforeMarker=await marker();
assert.equal(beforeMarker.commit,process.env.EXPECTED_ASTRO_SHA);
assert.equal(beforeMarker.release_id,process.env.EXPECTED_RELEASE_ID);
const manifest=await (await get(site+'/data/hosting-live-mounts.json?qa='+Date.now())).json();
const records=Object.entries(manifest.pageRoutes??{});
const candidates=records.filter(([route,rec])=>route!=='/'&&!manifest.mounts[route]?.length&&records.filter(([,r])=>Number(r.id)===Number(rec.id)).length===1);
const entry=candidates.find(([route])=>route==='/domain-application-forms')??candidates.find(([route])=>route==='/khuyen-mai')??candidates.find(([route])=>route==='/gioi-thieu')??candidates[0];
assert.ok(entry,'No safe ordinary Page route for native no-op');
const [route,rec]=entry;const id=Number(rec.id);
assert.ok(Number.isSafeInteger(id)&&id>0);
const publicHtml=async route=>await (await get(site+route+'?qa='+Date.now())).text();
const unrelatedBefore=hash(await publicHtml('/'));
const bodyBefore=await publicHtml(route);
assert.ok(bodyBefore.includes('<!--esc-page-html:'));
assert.ok(process.env.WP_ADMIN_USERNAME&&process.env.WP_ADMIN_PASSWORD,'Hosting-specific native QA credentials not configured');
const browser=await chromium.launch({headless:true});
try{
 const admin=await browser.newPage();
 await admin.goto(wp+'/wp-login.php',{waitUntil:'domcontentloaded',timeout:45000});
 await admin.locator('#user_login').fill(process.env.WP_ADMIN_USERNAME);
 await admin.locator('#user_pass').fill(process.env.WP_ADMIN_PASSWORD);
 await Promise.all([admin.waitForURL(u=>u.origin===wp&&u.pathname.startsWith('/wp-admin'),{timeout:40000}),admin.locator('#wp-submit').click()]);
 const nonceReply=await admin.request.get(wp+'/wp-admin/admin-ajax.php?action=rest-nonce');
 assert.equal(nonceReply.status(),200);
 const nonce=(await nonceReply.text()).trim();
 assert.match(nonce,/^[a-z0-9]{8,20}$/i);
 const headers={'X-WP-Nonce':nonce};
 const endpoint=wp+'/wp-json/wp/v2/pages/'+id;
 const readRaw=async()=>{const r=await admin.request.get(endpoint+'?context=edit',{headers});assert.equal(r.status(),200);return r.json();};
 const pick=p=>({id:p.id,slug:p.slug,status:p.status,title:p.title?.raw,content:p.content?.raw,acf:p.acf,excerpt:p.excerpt?.raw,featured_media:p.featured_media,parent:p.parent});
 const raw=await readRaw();
 assert.equal(raw.status,'publish');assert.equal(raw.slug,rec.slug);
 const before=JSON.stringify(pick(raw));
 const logRows=async()=>{const data=await (await get(wp+'/wp-json/astro/v1/get-page-logs?include_registry=1&qa='+Date.now())).json();const rows=Array.isArray(data)?data:data.logs;assert.ok(Array.isArray(rows),'Page log response shape invalid');return rows;};
 const beforeLogs=await logRows();
 assert.ok(!beforeLogs.some(x=>Number(x.id)===id),'Page already has pending/Handoff work; refusing to confuse token evidence');
 const start=Date.now();
 // Native WordPress REST update with no modified editorial field. WordPress
 // save_post still runs; verify exact persisted source fields afterwards.
 const update=await admin.request.post(endpoint,{headers,data:{}});
 assert.equal(update.status(),200,'Native Page no-op rejected');
 const after=await readRaw();
 assert.equal(JSON.stringify(pick(after)),before,'Native update changed source content');
 let handoff=false;
 for(let i=0;i<90;i++){
  const logs=await logRows();
  const log=logs.find(x=>Number(x.id)===id);
  if(log&&log.action==='modify'&&!log.revision){handoff=true;break;}
  await pause(1000);
 }
 assert.ok(handoff,'Native Page revision was not acknowledged through Live Build handoff');
 const elapsed=Date.now()-start;
 const [legacy,combined]=await Promise.all([
  get(wp+'/wp-json/astro/v1/get-page-logs?qa='+Date.now()).then(r=>r.json()),
  get(wp+'/wp-json/astro/v1/get-page-logs?include_registry=1&qa='+Date.now()).then(r=>r.json())
 ]);
 assert.ok(Array.isArray(legacy)&&Array.isArray(combined.logs)&&Array.isArray(combined.registry)&&Array.isArray(combined.ssr),'Production default/combined Page log contract mismatch');
 for(const rows of [legacy,combined.logs])assert.ok(rows.some(x=>Number(x.id)===id&&x.action==='modify'&&!x.revision),'Synthetic Page handoff missing from one response shape');

 assert.deepEqual(await marker(),beforeMarker,'Unexpected Full Build marker change');
 assert.equal(hash(await publicHtml('/')),unrelatedBefore,'Unrelated homepage changed');
 const bodyAfter=await publicHtml(route);
 assert.ok(bodyAfter.includes('<!--esc-page-html:')&&bodyAfter.includes('<!--esc-page-seo:basic:begin-->'));
 assert.equal(JSON.stringify(pick(await readRaw())),before,'WP source no longer matches no-op baseline');
 console.log('HOSTING_PAGE_LIVE_NATIVE_NOOP_PASS route='+route+' id='+id+' elapsed_ms='+elapsed+' source_unchanged=1 unrelated_unchanged=1 ack_handoff=1 marker_unchanged=1');
}finally{await browser.close();}
