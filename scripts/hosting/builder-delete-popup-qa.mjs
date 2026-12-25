import assert from 'node:assert/strict';
import fs from 'node:fs';
import {build} from 'esbuild';
import {chromium} from 'playwright';
const ADMIN='https://admin.hosting.org.vn', FRONT='https://webnew.hosting.org.vn';
const parentBody=fs.readFileSync('/tmp/hosting-delete-parent.html','utf8');
const asset=await build({entryPoints:['astro/src/lib/wordpress/builderSectionDrafts.ts'],bundle:true,write:false,format:'iife',globalName:'FixtureBuilder'});
const childCode=asset.outputFiles[0].text;
const fixtureRows=`
<section data-tablepress-preview="single"><article id="single-card" data-esc-builder-row="0">One<img id="single-image" data-esc-builder-image-row="0"></article></section>
<section data-tablepress-preview="cards"><article id="card-0" data-esc-builder-row="0">First</article><article id="card-1" data-esc-builder-row="1">Second<div data-esc-builder-cell-row="1">Text</div><section data-tablepress-preview="nested"><div id="nested-card" data-esc-builder-row="1">Child</div></section></article></section>
<section data-tablepress-preview="invalid"><article id="invalid-card" data-esc-builder-row="0">Invalid schema</article></section>
<section data-tablepress-preview="missing"><article id="missing-card" data-esc-builder-row="0">No matching visual row</article></section>
<section data-tablepress-preview="simple"><article id="simple-0" data-esc-builder-row="0">Remaining</article><article id="simple-1" data-esc-builder-row="1">Delete this</article></section>
<section data-tablepress-preview="fail"><article id="fail-card" data-esc-builder-row="0">Failed save</article></section>
<section data-tablepress-preview="home_00"><div data-home-slider id="home-00-slider-desktop"><figure id="desktop-card" data-home-slide data-esc-builder-image-row="0">Desktop</figure></div></section>
<section><div data-home-slider id="home-00-slider-mobile"><figure id="mobile-card" data-home-slide data-esc-builder-image-row="0">Mobile</figure></div></section>
<section data-tablepress-preview="duplicate"><div id="duplicate-a" data-esc-builder-row="0">A</div></section>
<section data-tablepress-preview="duplicate"><div id="duplicate-b" data-esc-builder-row="0">B</div></section>`;
const parentSetup=`<script>
window.fixtureCache=new Map();
window.escVBSelectionCache={peek:key=>fixtureCache.get(key),load:async(key,fn)=>{let v=await fn();fixtureCache.set(key,v);return v},invalidateTable:table=>fixtureCache.delete('item:'+table)};
window.escVBSelectionBegin=()=>1;
window.escVBSelectionFinish=()=>{};
window.escVBGetTicket=async()=> 'a'.repeat(64);
</script>`;
const parentHtml=`<!doctype html><html><head><meta charset="utf-8"></head><body><div id="esc-vb-layout" style="display:flex"><iframe id="esc-vb-frame" src="${FRONT}/fixture" style="width:800px;height:750px"></iframe><aside class="esc-vb-sidebar"></aside></div>${parentSetup}${parentBody}</body></html>`;
const childHtml=`<!doctype html><html class="esc-builder-preview"><head><meta charset="utf-8"><style>article,figure{padding:12px;margin:8px;background:#eee}img{width:12px;height:12px}</style></head><body>${fixtureRows}<script>${childCode}</script><script>window.fixtureDispose=FixtureBuilder.installBuilderSectionDrafts(document,${JSON.stringify(ADMIN)},payload=>parent.postMessage(payload,${JSON.stringify(ADMIN)}));window.fixtureReady=true;parent.postMessage({type:'esc-vb-ready'},${JSON.stringify(ADMIN)});</script></body></html>`;
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--no-sandbox']});
const context=await browser.newContext({viewport:{width:1440,height:900}});
let writes=[],delayed=false;
const schemas={single:1,cards:2,invalid:1,missing:1,simple:2,fail:1,home_00:1};
function schema(id){const count=schemas[id]??1;return {table_id:id,items:Array.from({length:count},(_,i)=>({title:id+'-'+i})),row_hashes:Array.from({length:count},()=>id==='invalid'?'wrong':'f'.repeat(64)),version:'v1',can_add:true,can_edit:true};}
await context.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.origin===ADMIN&&url.pathname==='/fixture')return route.fulfill({body:parentHtml,contentType:'text/html; charset=utf-8'});
  if(url.origin===FRONT&&url.pathname==='/fixture')return route.fulfill({body:childHtml,contentType:'text/html; charset=utf-8'});
  if(url.origin===ADMIN&&url.pathname==='/wp-json/esc-builder/v1/item-schema'){
    const p=route.request().postDataJSON();
    if(delayed){await new Promise(r=>setTimeout(r,700));delayed=false;}
    return route.fulfill({json:schema(p.table_id)});
  }
  if(url.origin===ADMIN&&url.pathname==='/wp-json/esc-builder/v1/delete-item'){
    const p=route.request().postDataJSON();writes.push(p);
    assert.equal(p.expected_version,'v1');assert.equal(p.expected_row_hash,'f'.repeat(64));
    if(p.table_id==='fail')return route.fulfill({status:409,json:{code:'stale',message:'Changed'}});
    assert.equal(p.table_id,'simple');assert.equal(p.row,1);
    return route.fulfill({json:{saved:true,section_deleted:false,table_id:'simple',deleted_row:1,preview_items:[{title:'Remaining'}]}});
  }
  return route.abort();
});
const page=await context.newPage(),errors=[];
page.on('pageerror',err=>errors.push(String(err)));
const marked='[data-esc-vb-item-delete]';
const wait=async(predicate)=>{for(let i=0;i<100;i++){if(await predicate())return;await new Promise(r=>setTimeout(r,40));}throw Error('Timed out waiting for expected preview state');};
try{
  await page.goto(ADMIN+'/fixture');
  const child=page.frames().find(frame=>frame.url()===FRONT+'/fixture');
  assert(child,'preview frame missing');
  await wait(()=>child.evaluate(()=>window.fixtureReady===true));
  const action=page.locator('#esc-vb-item-delete'),confirm=page.locator('#esc-vb-item-delete-confirm'),dismiss=page.locator('#esc-vb-item-delete-dismiss');
  const marks=()=>child.locator(marked).evaluateAll(nodes=>nodes.map(n=>n.id).sort());
  const isMarks=(ids)=>wait(async()=>JSON.stringify(await marks())===JSON.stringify([...ids].sort()));
  const pick=async id=>{
    const table=await child.locator(id).evaluate(n=>n.closest('[data-tablepress-preview]')?.getAttribute('data-tablepress-preview'));
    await child.locator(id).click();
    try{await wait(async()=> (await page.locator('#esc-vb-item-context').innerText()).startsWith(table+' ·') && await action.isVisible()&&await action.isEnabled());}
    catch(e){throw Error('pick '+id+' expected '+table+' context='+await page.locator('#esc-vb-item-context').innerText()+' status='+await page.locator('#esc-vb-item-status').innerText()+' enabled='+await action.isEnabled()+' visible='+await action.isVisible()+' pageerrors='+JSON.stringify(errors));}
  };
  const open=async id=>{await pick(id);await action.click();await wait(()=>confirm.isEnabled());};
  const cancel=async()=>{await dismiss.click();await isMarks([]);};
  await open('#single-card');await isMarks(['single-card']);
  const dialog=page.locator('#esc-vb-item-delete-dialog');
  const geometry=()=>dialog.evaluate(n=>{const r=n.getBoundingClientRect(),c=getComputedStyle(n),b=getComputedStyle(n,'::backdrop'),p=getComputedStyle(document.querySelector('#esc-vb-item-delete-context'));return {right:innerWidth-r.right,bottom:innerHeight-r.bottom,width:r.width,left:r.left,top:r.top,position:c.position,border:c.borderTopWidth,backdrop:b.backgroundColor,context:p.backgroundColor};});
  let g=await geometry();assert.equal(g.position,'fixed');assert.equal(g.right,16);assert.equal(g.bottom,16);assert.equal(g.width,390);assert.equal(g.border,'4px');assert.equal(g.backdrop,'rgba(15, 23, 42, 0.17)');assert.equal(g.context,'rgb(255, 241, 242)');
  await page.setViewportSize({width:320,height:640});
  g=await geometry();assert.equal(g.right,16);assert.equal(g.bottom,16);assert(g.left>=16&&g.top>=0&&g.width<=288);
  await page.setViewportSize({width:1440,height:900});
  console.log('HOSTING_DELETE_POPUP_LAYOUT=PASS desktop_1440 narrow_320 right_bottom_16 light_backdrop pink_context');
  assert.equal(await child.locator('#single-card').evaluate(n=>getComputedStyle(n).outlineColor),'rgb(220, 38, 38)');
  assert.equal(await child.locator('#single-card').evaluate(n=>getComputedStyle(n).outlineWidth),'3px');
  assert.equal(await child.locator('html').getAttribute('data-esc-vb-item-picking'),null);
  assert.equal(await child.locator('#single-card').evaluate(n=>getComputedStyle(n).cursor)==='crosshair',false);
  await cancel();assert.equal(writes.length,0);
  await open('#card-1');await isMarks(['card-1']);
  await page.keyboard.press('Escape');await isMarks([]);assert.equal(writes.length,0);
  await open('#desktop-card');await isMarks(['desktop-card','mobile-card']);await cancel();
  // Invalid schema and canceled in-flight preparation never create a mark.
  await pick('#invalid-card');await action.click();
  await wait(()=>page.locator('#esc-vb-item-delete-status').innerText().then(t=>t.includes('Không tìm thấy')));
  assert.equal(await confirm.isEnabled(),false);assert.deepEqual(await marks(),[]);await cancel();
  await pick('#single-card');
  await page.evaluate(()=>fixtureCache.delete('item:single'));delayed=true;await action.click();
  await dismiss.click();await new Promise(r=>setTimeout(r,850));assert.deepEqual(await marks(),[]);assert.equal(writes.length,0);
  // Preview protocol rejects wrong origin, duplicate ownership, and bad indices.
  await child.evaluate(()=>window.dispatchEvent(new MessageEvent('message',{origin:'https://wrong.invalid',source:parent,data:{type:'esc-vb-item-delete-mark',tableId:'single',row:0,count:1}})));
  assert.deepEqual(await marks(),[]);
  const send=p=>page.evaluate(({p,front})=>document.querySelector('iframe').contentWindow.postMessage(p,front),{p,front:FRONT});
  await send({type:'esc-vb-item-delete-mark',tableId:'duplicate',row:0,count:1});await new Promise(r=>setTimeout(r,100));assert.deepEqual(await marks(),[]);
  await send({type:'esc-vb-item-delete-mark',tableId:'single',row:1,count:1});await new Promise(r=>setTimeout(r,100));assert.deepEqual(await marks(),[]);
  await send({type:'esc-vb-item-delete-mark',tableId:'single',row:0,count:1});await isMarks(['single-card']);
  await send({type:'esc-vb-item-delete-clear'});await isMarks([]);
  // Fake endpoint simulates a rejected and then successful write; cleanup
  // does not alter existing server version/hash authorization or real CMS.
  await open('#fail-card');await isMarks(['fail-card']);await confirm.click();await isMarks([]);
  await wait(()=>page.locator('#esc-vb-item-delete-status').innerText().then(t=>t==='Changed'));
  assert.equal(await child.locator('#fail-card').count(),1);await cancel();
  await open('#simple-1');await isMarks(['simple-1']);await confirm.click();await isMarks([]);
  await wait(async()=>await child.locator('#simple-1').count()===0);
  assert.equal(await child.locator('#simple-0').count(),1);assert.equal(writes.length,2);
  assert.deepEqual(errors,[]);
  console.log('HOSTING_BUILDER_DELETE_MARK_BROWSERS=PASS single_row outermost nested_owner red_css responsive cancel_escape delayed_invalid rejected_save exact_success no_real_writes');
}finally{await browser.close();}
