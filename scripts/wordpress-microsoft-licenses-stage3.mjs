#!/usr/bin/env node
// Stage 3: Native ESC Table Insert Code replacement and scope-locked WordPress Page update.
import assert from 'node:assert/strict';
import { chromium, request } from 'playwright';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

const ORIGIN='https://admin.esc.vn';
const VI=47204, EN=47206;
const OLD='banquyenmicrosoft_00', NEW='banquyenmicrosoft_00_en';
const VI_SHA='c945b8938077e87d9e58e9ca1c0398da2b4be782303c4dc40bb95d96e7148f70';
const OLD_EN_SHA='808956c4c10c87d249d50fff42bbb157417e158c5594eeab5cbf80d5d6c13863';
const DRAFT_SHA='073e980df120e037a141d4eca127e52781b98f7c588927e8537de761ea178c1d';
const OUT=path.resolve('artifacts/microsoft-licenses-stage3');
const hash=s=>createHash('sha256').update(s).digest('hex');
const mode=process.argv[2]||'plan';
assert.ok(['plan','apply'].includes(mode),'INVALID_MODE');
const draft=await readFile('scripts/data/microsoft-licenses-en-stage3.html','utf8');
assert.equal(hash(draft),DRAFT_SHA,'TRANSLATION_DRAFT_SHA_MISMATCH');
assert.equal((draft.match(/href="\/contact"/g)||[]).length,11);
assert.equal((draft.match(/\/wp-content\/uploads\/2026\/08\//g)||[]).length,6);
const projKeys=['id','slug','status','title','acf','parent','menu_order','template','featured_media'];
function project(p){return Object.fromEntries(projKeys.map(k=>[k,p[k]]));}
function language(p){const v=p.acf?.product_lang;return typeof v==='object'?v.value:v;}
function requirePage(p,id,slug,lang){
  assert.equal(p.id,id,'PAGE_ID_MISMATCH');assert.equal(p.slug,slug,'PAGE_SLUG_MISMATCH');
  assert.equal(p.status,'publish','PAGE_STATUS_MISMATCH');
  assert.equal(language(p),lang,'PAGE_LOCALE_MISMATCH');
  assert.equal(p.acf?.key,'microsoft');assert.equal(p.acf?.action,'PublicPage');
  if(id===EN)assert.equal(Number(p.acf?.origin_page_id),VI);
}
function wrapperPattern(id){
  return new RegExp('<div\\b(?=[^>]*\\bclass=["\x27][^"\x27]*\\btablepress-preview-wrap\\b[^"\x27]*["\x27])(?=[^>]*\\bdata-table-id=["\x27]'+id+'["\x27])[^>]*>[\\s\\S]*?<\\/div>','g');
}
function wrapper(content,id){
  const matches=content.match(wrapperPattern(id))||[];
  assert.equal(matches.length,1,'EXPECTED_ONE_NATIVE_TABLE_WRAPPER_'+id);
  return matches[0];
}
function sourceImagePaths(txt){
  return [...txt.matchAll(/<img\b[^>]*\bsrc=["\x27](\/wp-content\/uploads\/[^"\x27]+)["\x27]/gi)].map(x=>x[1]);
}
assert.ok(wrapper(draft,NEW).includes('tablepress'));
let browser,context,editorPage,client;
let nonce='';
async function getJSON(route,authenticated=true){
  const res=await context.request.get(ORIGIN+route,{
    headers:authenticated?{'X-WP-Nonce':nonce}:{},
    timeout:30000,maxRedirects:0
  });
  assert.equal(res.status(),200,'READ_STATUS_'+route);
  return res.json();
}
async function noChallenge(){
  const detected=await editorPage.evaluate(()=>{
    const items=[...document.querySelectorAll('input,script,iframe')];
    return items.some(x=>/captcha|turnstile|cf-chl|two.?factor|authcode|one.?time.?code|\botp\b/i.test([x.id,x.name,x.src].filter(Boolean).join(' ')))
      || /verify (?:that )?you are human|checking your browser/i.test(document.body.innerText);
  });
  assert.equal(detected,false,'MANUAL_AUTH_CHALLENGE_STOP');
}
async function login(){
  const {WP_ADMIN_URL,WP_ADMIN_USERNAME,WP_ADMIN_PASSWORD}=process.env;
  assert.ok(WP_ADMIN_URL&&WP_ADMIN_USERNAME&&WP_ADMIN_PASSWORD,'ADMIN_CREDENTIALS_MISSING');
  assert.equal(new URL(WP_ADMIN_URL).origin,ORIGIN,'ORIGIN_NOT_ALLOWED');
  await editorPage.goto(ORIGIN+'/wp-admin/',{waitUntil:'domcontentloaded',timeout:60000});
  assert.equal(new URL(editorPage.url()).origin,ORIGIN);
  await noChallenge();
  if(await editorPage.locator('#user_login').isVisible()){
    const safe=await editorPage.locator('#loginform').evaluate(f=>{
      const allowed=new Set(['log','pwd','rememberme','wp-submit','redirect_to','testcookie']);
      return new URL(f.action,location.origin).pathname==='/wp-login.php' &&
        [...f.querySelectorAll('input')].every(x=>!x.name||x.disabled||x.type==='hidden'||allowed.has(x.name));
    });
    assert.ok(safe,'CUSTOM_LOGIN_FORM_STOP');
    await editorPage.locator('#user_login').fill(WP_ADMIN_USERNAME);
    await editorPage.locator('#user_pass').fill(WP_ADMIN_PASSWORD);
    await Promise.all([
      editorPage.waitForURL(u=>u.origin===ORIGIN&&u.pathname.startsWith('/wp-admin/'),{timeout:45000}),
      editorPage.locator('#wp-submit').click()
    ]);
  }
  await noChallenge();
  assert.ok(new URL(editorPage.url()).pathname.startsWith('/wp-admin/'),'LOGIN_FAILED');
  const res=await context.request.get(ORIGIN+'/wp-admin/admin-ajax.php?action=rest-nonce',{timeout:20000,maxRedirects:0});
  nonce=(await res.text()).trim();
  assert.ok(res.status()===200&&/^[a-z0-9]{8,20}$/i.test(nonce),'REST_NONCE_NOT_AVAILABLE');
  console.log('STAGE3_WP_NATIVE_AUTH_READY');
}
async function nativeInsertCodeReplacement(){
  await editorPage.goto(ORIGIN+'/wp-admin/post.php?post='+EN+'&action=edit',{waitUntil:'domcontentloaded',timeout:60000});
  await noChallenge();
  const visual=editorPage.locator('#content-tmce');
  if(await visual.isVisible())await visual.click();
  await editorPage.waitForFunction(()=>window.tinymce?.get('content')?.initialized,null,{timeout:30000});
  const old=editorPage.frameLocator('#content_ifr').locator('.tablepress-preview-wrap[data-table-id="'+OLD+'"]');
  assert.equal(await old.count(),1,'NATIVE_EDITOR_OLD_PREVIEW_NOT_FOUND');
  await old.click({button:'right',position:{x:15,y:15}});
  await editorPage.locator('#tp-acf-replace-link').click();
  const picker=editorPage.frameLocator('#TB_iframeContent');
  const search=picker.locator('#tables_search-search-input');
  await search.fill(NEW);
  await search.press('Enter');
  const match=picker.locator('.insert-shortcode[title="[table id='+NEW+' /]"]');
  await match.waitFor({state:'visible',timeout:30000});
  assert.equal(await match.count(),1,'NATIVE_TABLE_PICKER_AMBIGUOUS');
  await match.click();
  await editorPage.waitForFunction(({oldId,newId})=>{
    const body=window.tinymce?.get('content')?.getBody();
    return body?.querySelectorAll('.tablepress-preview-wrap[data-table-id="'+newId+'"]').length===1 &&
      !body?.querySelector('.tablepress-preview-wrap[data-table-id="'+oldId+'"]');
  },{oldId:OLD,newId:NEW},{timeout:30000});
  const html=await editorPage.evaluate(()=>window.tinymce.get('content').getContent({format:'html'}));
  let value=wrapper(html,NEW);
  value=value.replace(/(\/wp-json\/api\/image\/tablepress\?id=[a-z0-9_%\-]+)&(?:amp;)?page_id=\d+/gi,'$1');
  assert.equal((value.match(/<img\b/g)||[]).length,1,'NATIVE_INSERT_IMAGE_EXPECTED');
  assert.ok(value.includes('/wp-json/api/image/tablepress?id='+NEW),'NATIVE_PREVIEW_SRC_NOT_EXPECTED');
  assert.ok(!/data-mce-|<script\b|https?:\/\//i.test(value),'UNEXPECTED_NATIVE_WRAPPER');
  console.log('STAGE3_NATIVE_INSERT_CODE_PASS');
  return value;
}
async function savePage(){
  const before=await getJSON('/wp-json/wp/v2/pages/'+EN+'?context=edit');
  const vi=await getJSON('/wp-json/wp/v2/pages/'+VI+'?context=edit');
  requirePage(before,EN,'microsoft-licenses','en');
  requirePage(vi,VI,'ban-quyen-microsoft','vi');
  assert.equal(hash(vi.content.raw),VI_SHA,'VI_SOURCE_CHANGED');
  const targetTable=await getJSON('/wp-json/tablepress/v1/table/'+NEW,false);
  assert.ok(targetTable.success===true&&targetTable.id===NEW&&targetTable.items.length===5,'TARGET_EN_TABLE_MISSING');
  const sourceTable=await getJSON('/wp-json/tablepress/v1/table/'+OLD,false);
  assert.equal(targetTable.meta?.image,sourceTable.meta?.image,'TABLE_IMAGE_CHANGED');
  assert.equal(targetTable.meta?.api,sourceTable.meta?.api,'TABLE_API_CHANGED');
  const beforeContent=before.content.raw;
  if(hash(beforeContent)!==OLD_EN_SHA){
    assert.ok(beforeContent.includes('Perpetual Microsoft Licenses')&&beforeContent.includes(NEW)&&
      (beforeContent.match(/href="\/contact"/g)||[]).length===11,'OTHER_EN_EDIT_DETECTED');
    console.log('STAGE3_PAGE_ALREADY_TRANSLATED_SKIP');
    return {page_changed:0,skipped_unchanged:1,sha:hash(beforeContent)};
  }
  const oldWrapper=wrapper(beforeContent,OLD);
  const draftWrapper=wrapper(draft,NEW);
  const nativeWrapper=await nativeInsertCodeReplacement();
  const desired=draft.replace(draftWrapper,nativeWrapper);
  assert.ok(desired.includes('Perpetual Microsoft Licenses')&&desired.includes('Windows Server'),'DRAFT_CONTENT_NOT_COMPLETE');
  assert.deepEqual(sourceImagePaths(desired),sourceImagePaths(vi.content.raw),'UPLOADED_IMAGES_NOT_IDENTICAL');
  assert.equal((desired.match(/href="\/contact"/g)||[]).length,11,'EN_CTA_COUNT_CHANGED');
  assert.ok(desired.includes('[table id='+NEW+' /]')&&!desired.includes('[table id='+OLD+' /]'),'SHORTCODE_ID_INVALID');
  await mkdir(OUT,{recursive:true});
  const backup={id:EN,slug:before.slug,content_sha256:hash(beforeContent),before:project(before)};
  await writeFile(path.join(OUT,'page-before-metadata.json'),JSON.stringify(backup,null,2));
  // Never commit or publish a private snapshot. Page HTML is public content only.
  await writeFile(path.join(OUT,'page-before.html'),beforeContent);
  if(mode==='plan'){
    console.log('STAGE3_PAGE_PLAN_READY_NO_SAVE');
    return {page_changed:0,skipped_unchanged:1,sha:hash(beforeContent)};
  }
  const latest=await getJSON('/wp-json/wp/v2/pages/'+EN+'?context=edit');
  assert.equal(latest.content.raw,beforeContent,'EN_PAGE_CONCURRENT_CHANGE');
  assert.deepEqual(project(latest),project(before),'EN_PAGE_METADATA_CONCURRENT_CHANGE');
  assert.equal(hash((await getJSON('/wp-json/wp/v2/pages/'+VI+'?context=edit')).content.raw),VI_SHA,'VI_PAGE_CONCURRENT_CHANGE');
  console.log('STAGE3_PAGE_SAVE_ATTEMPT');
  const response=await context.request.post(ORIGIN+'/wp-json/wp/v2/pages/'+EN,{
    headers:{'X-WP-Nonce':nonce},
    data:{content:desired},
    timeout:45000,maxRedirects:0
  });
  assert.equal(response.status(),200,'PAGE_SAVE_UNCERTAIN_STOP_NO_RETRY');
  const after=await getJSON('/wp-json/wp/v2/pages/'+EN+'?context=edit');
  assert.equal(after.content.raw,desired,'EN_CONTENT_READBACK_FAILED');
  assert.deepEqual(project(after),project(before),'UNEXPECTED_EN_PAGE_METADATA_CHANGED');
  assert.equal(hash((await getJSON('/wp-json/wp/v2/pages/'+VI+'?context=edit')).content.raw),VI_SHA,'VI_PAGE_CHANGED');
  assert.deepEqual(sourceImagePaths(after.content.raw),sourceImagePaths(vi.content.raw),'IMAGES_CHANGED_AFTER_SAVE');
  assert.equal((after.content.raw.match(/href="\/contact"/g)||[]).length,11);
  assert.ok(after.content.raw.includes('[table id='+NEW+' /]'));
  await writeFile(path.join(OUT,'page-after-hash.json'),JSON.stringify({status:'PASS',changed:1,target_page_id:EN,sha256:hash(after.content.raw),old_page_sha:hash(beforeContent),native_insert_code:true,images:6,ctas:11},null,2));
  console.log('STAGE3_PAGE_CMS_PASS changed=1 native_insert_code=true images=6 ctas=11');
  return {page_changed:1,sha:hash(after.content.raw)};
}
try{
  if(mode==='plan'){
    console.log('STAGE3_HTML_OFFLINE_VALIDATED_NO_CMS_WRITES');process.exit(0);
  }
  browser=await chromium.launch({headless:true,args:['--no-sandbox']});
  context=await browser.newContext();
  editorPage=await context.newPage();
  await login();
  const result=await savePage();
  console.log('STAGE3_PAGE_RESULT '+JSON.stringify(result));
}catch(e){
  console.error('STAGE3_PAGE_STOP '+String(e?.message||e).replace(/https?:\/\/\S+/g,'[url]').slice(0,250));
  process.exitCode=2;
}finally{
  if(context)await context.close();
  if(browser)await browser.close();
  if(client)await client.dispose();
}
