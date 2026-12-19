import assert from "node:assert/strict";
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";

const ORIGIN = "https://admin.esc.vn";
const PAGE_ID = 47118;
const TABLE_ID = "tongquanssl_01";
const ANCHOR_ID = "tongquanssl_00";
const out = "ssl-selector-cms-evidence";
const labels = [
  ["title","Chọn chứng chỉ SSL phù hợp với bạn"],
  ["intro","Trả lời 3 câu hỏi ngắn để tìm các gói SSL phù hợp nhất với nhu cầu của bạn."],
  ["open","Hỗ trợ lựa chọn"],
  ["buyer_question","01. Bạn đăng ký SSL cho đối tượng nào?"],
  ["buyer_personal","Tên miền"],
  ["buyer_business","Doanh nghiệp / Tổ chức"],
  ["scope_question","02. Phạm vi tên miền cần bảo vệ?"],
  ["domains_label","Số lượng tên miền"],
  ["domains_one","1 tên miền"],
  ["domains_many","Nhiều tên miền khác nhau"],
  ["subdomains_label","Số lượng tên miền phụ (subdomain)"],
  ["subdomains_none","Không cần subdomain"],
  ["subdomains_one","1 subdomain cụ thể"],
  ["subdomains_many","Nhiều tên miền phụ cùng cấp (subdomain)"],
  ["security_question","03. Mức độ bảo mật mong muốn?"],
  ["security_basic","Cơ bản"],
  ["security_advanced","Nâng cao"],
  ["security_note","Quy ước phân nhóm của ESC: DV là Cơ bản; OV và EV là Nâng cao. Mức xác thực không quyết định độ mạnh mã hóa TLS."],
  ["find","Xem sản phẩm SSL phù hợp"],
  ["results_title","Các gói SSL phù hợp với bạn"],
  ["result_count","gói phù hợp"],
  ["more","Xem thêm sản phẩm"],
  ["change","Thay đổi lựa chọn"],
  ["empty_title","Chưa tìm thấy gói SSL phù hợp hoàn toàn"],
  ["empty_help","Vui lòng điều chỉnh tiêu chí hoặc liên hệ ESC để được tư vấn sản phẩm và phạm vi tên miền phù hợp."],
  ["personal_advanced","Chứng chỉ OV/EV yêu cầu xác thực thông tin tổ chức. Nếu chỉ cần xác thực tên miền, hãy chọn Cơ bản hoặc liên hệ ESC để được tư vấn."],
  ["multi_notice","Các gói Multi-Domain trong danh mục hiện tại được mô tả bảo vệ 3 tên miền. Nếu cần nhiều hơn hoặc cần subdomain riêng, vui lòng xác nhận điều kiện SAN và chi phí với ESC."],
  ["single_sub_notice","Single Domain bảo vệ một tên miền hoặc một subdomain cụ thể. Để bảo vệ đồng thời tên miền gốc và subdomain, cần kiểm tra tùy chọn SAN hoặc Wildcard."],
  ["consult","Liên hệ tư vấn"],
  ["year","năm"],
  ["no_features","Chưa có thông tin tính năng."]
];
const allowedKeys = new Set(labels.map(x=>x[0]));
assert.equal(allowedKeys.size,labels.length,"DUPLICATE_LABEL_KEY");
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const browser=await chromium.launch({headless:true});
let context,page,nonce="";
mkdirSync(out,{recursive:true});
const write=(name,body)=>writeFileSync(out+"/"+name+".json",JSON.stringify(body,null,2));
async function get(path,auth=false) {
 const r=await context.request.get(ORIGIN+path,{headers:auth?{"X-WP-Nonce":nonce}:{},timeout:30000,maxRedirects:0});
 assert.equal(r.status(),200,"SSL_SELECTOR_GET "+path+" "+r.status());
 return r.json();
}
function locale(p){return typeof p.acf?.product_lang==="object"?p.acf.product_lang.value:p.acf?.product_lang;}
function identity(p) {
 assert.equal(Number(p.id),PAGE_ID,"PAGE_ID_CHANGED");
 assert.equal(p.slug,"chungchiso-ssl","PAGE_SLUG_CHANGED");
 assert.equal(p.status,"publish","PAGE_NOT_PUBLISHED");
 assert.equal(locale(p),"vi","PAGE_LOCALE_CHANGED");
 assert.equal(p.acf?.key,"ssl","PAGE_KEY_CHANGED");
 assert.equal(p.acf?.action,"PublicPage","PAGE_ACTION_CHANGED");
}
const pagePath="/wp-json/wp/v2/pages/"+PAGE_ID+"?context=edit&_fields=id,slug,status,acf,content,modified_gmt";
async function tables(){
 const list=await get("/wp-json/tablepress/v1/tables/prefix/tongquanssl?per_page=30");
 assert.ok(Array.isArray(list),"TABLE_LIST_INVALID");
 return list;
}
function verifyTable(table){
 assert.ok(table,"ESC_TABLE_NOT_CREATED");
 assert.equal(table.id,TABLE_ID,"ESC_TABLE_ID");
 const keys=table.fields?.map(f=>f.key)||[];
 assert.deepEqual(keys,["key","label"],"ESC_TABLE_SCHEMA_MISMATCH");
 assert.equal(table.items?.length,labels.length,"ESC_TABLE_ROW_COUNT");
 assert.deepEqual(table.items.map(x=>[x.key,x.label]),labels,"ESC_TABLE_CONTENT_MISMATCH");
 assert.equal(table.meta?.api||"","","ESC_TABLE_MUST_BE_STATIC");
}
async function login() {
 assert.ok(process.env.WP_ADMIN_URL && process.env.WP_ADMIN_USERNAME && process.env.WP_ADMIN_PASSWORD);
 assert.equal(new URL(process.env.WP_ADMIN_URL).origin,ORIGIN,"CROSS_ORIGIN_REFUSED");
 context=await browser.newContext();page=await context.newPage();
 const r=await page.goto(ORIGIN+"/wp-admin/",{waitUntil:"domcontentloaded",timeout:60000});
 assert.ok(r && r.status()===200,"ADMIN_HTTP_ERROR");
 if(await page.locator("#user_login").isVisible().catch(()=>false)){
  await page.locator("#user_login").fill(process.env.WP_ADMIN_USERNAME);
  await page.locator("#user_pass").fill(process.env.WP_ADMIN_PASSWORD);
  const m=(await page.locator("#loginform").innerText()).match(/(\d+)\s*([+\-x×*])\s*(\d+)\s*(?:=|\?)/);
  if(m){
   const v=m[2]==="+"?+m[1]+ +m[3]:m[2]==="-"?+m[1]-m[3]:+m[1]*+m[3];
   const challenge=page.locator('#loginform input[name*="captcha" i], #loginform input[id*="captcha" i], #loginform input[type="number"]').first();
   assert.equal(await challenge.count(),1,"UNSUPPORTED_CHALLENGE");
   await challenge.fill(String(v));
  }
  await Promise.all([page.waitForURL(u=>u.pathname.startsWith("/wp-admin"),{timeout:40000}),page.locator("#wp-submit").click()]);
 }
 assert.ok(new URL(page.url()).pathname.startsWith("/wp-admin/"),"WP_AUTH_FAILED");
 const n=await context.request.get(ORIGIN+"/wp-admin/admin-ajax.php?action=rest-nonce",{timeout:30000});
 assert.equal(n.status(),200,"NONCE_RESPONSE");
 nonce=(await n.text()).trim();
 assert.match(nonce,/^[a-z0-9]{8,20}$/i,"REST_NONCE_UNAVAILABLE");
 console.log("SSL_SELECTOR_CMS_AUTH_PASS");
}
async function importTable(){
 await page.goto(ORIGIN+"/wp-admin/admin.php?page=tablepress&action=import",{waitUntil:"domcontentloaded",timeout:60000});
 const field=page.locator('input[name="_wpnonce"]').first();
 await field.waitFor({state:"attached",timeout:20000});
 const importNonce=await field.inputValue();assert.ok(importNonce.length>4,"TABLE_IMPORT_NONCE");
 const source={
  id:TABLE_ID,name:"Hỗ trợ lựa chọn SSL — nội dung",description:"Các nhãn của bộ lựa chọn trên trang Tổng quan SSL.",
  data:[["key","label"],["Mã nhãn","Nội dung"],...labels],
  options:{table_head:true,table_foot:false,alternating_row_colors:false,row_hover:false,print_name:false,print_description:false,use_datatables:false}
 };
 const r=await context.request.post(ORIGIN+"/wp-admin/admin-post.php",{form:{
  action:"tablepress_import",_wpnonce:importNonce,
  "import[source]":"form-field","import[form-field]":JSON.stringify(source),"import[type]":"add"
 },timeout:90000});
 assert.ok([200,302].includes(r.status()),"TABLE_IMPORT_HTTP_"+r.status());
 assert.ok(!/error_import|error_details=/.test(r.url()),"TABLE_IMPORT_REJECTED");
 const table=(await tables()).find(x=>x.id===TABLE_ID);
 verifyTable(table);
 console.log("SSL_SELECTOR_TABLE_CREATED rows="+labels.length);
}
function nativeWrapperPattern(id){
 return new RegExp('<div\\b(?=[^>]*\\bclass=["\x27][^"\x27]*\\btablepress-preview-wrap\\b[^"\x27]*["\x27])(?=[^>]*\\bdata-table-id=["\x27]'+id+'["\x27])[^>]*>[\\s\\S]*?<\\/div>','g');
}
function nativeAnchorPattern(id){
 return new RegExp('<div\\b(?=[^>]*\\bclass=["\x27][^"\x27]*\\btablepress-preview-wrap\\b[^"\x27]*["\x27])(?=[^>]*\\bdata-table-id=["\x27]'+id+'["\x27])[^>]*>','g');
}
async function nativeInsert(){
 const response=await page.goto(ORIGIN+"/wp-admin/post.php?post="+PAGE_ID+"&action=edit",{waitUntil:"domcontentloaded",timeout:60000});
 assert.equal(response.status(),200,"PAGE_EDITOR");
 if(await page.locator("#content-tmce").isVisible())await page.locator("#content-tmce").click();
 await page.waitForFunction(()=>window.tinymce?.get("content")?.initialized,{timeout:30000});
 const present=await page.evaluate(id=>{
  const ed=window.tinymce.get("content");
  const existing=ed.getBody().querySelector('.tablepress-preview-wrap[data-table-id="'+id+'"]');
  if(!existing) return false;
  ed.selection.select(existing);
  ed.selection.collapse(true);
  ed.execCommand("TablePress_insert_table");
  return true;
 },ANCHOR_ID);
 assert.ok(present,"EDITOR_ANCHOR_NOT_FOUND");
 const picker=page.frameLocator("#TB_iframeContent");
 const search=picker.locator("#tables_search-search-input");
 await search.waitFor({state:"visible",timeout:30000});
 await search.fill(TABLE_ID);
 await search.press("Enter");
 const chosen=picker.locator('.insert-shortcode[title="[table id='+TABLE_ID+' /]"]');
 await chosen.waitFor({state:"visible",timeout:30000});
 assert.equal(await chosen.count(),1,"NATIVE_INSERT_CODE_PICKER_NOT_UNIQUE");
 await chosen.click();
 await page.waitForFunction(id=>window.tinymce?.get("content")?.getContent({format:"html"})?.includes("tablepress-img-"+id),TABLE_ID,{timeout:35000});
 const html=await page.evaluate(()=>window.tinymce.get("content").getContent({format:"html"}));
 const hits=html.match(nativeWrapperPattern(TABLE_ID))||[];
 assert.ok(hits.length>=1,"NATIVE_GENERATED_WRAPPER_NOT_FOUND");
 // TinyMCE can insert a second noneditable preview wrapper inside the editor;
 // only native-generated markup is extracted, never the mutated editor body.
 const nativeVariants=[...new Set(hits.map(hit=>hit.replace(/(\/wp-json\/api\/image\/tablepress\?id=[a-z0-9_%\-]+)&(?:amp;)?page_id=\d+/gi,"$1")))];
 assert.equal(nativeVariants.length,1,"NATIVE_INSERT_VARIANTS_DIFFER");
 let wrapper=nativeVariants[0];
 console.log("SSL_SELECTOR_NATIVE_GENERATED "+JSON.stringify({copies:hits.length,unique:nativeVariants.length,bytes:wrapper.length}));
 assert.ok(wrapper.includes("data-table-id="+String.fromCharCode(34)+TABLE_ID),"NATIVE_WRAPPER_SOURCE_MISMATCH");
 assert.ok(wrapper.includes("/wp-json/api/image/tablepress?id="+TABLE_ID),"NATIVE_PREVIEW_IMAGE_MISSING");
 assert.ok(!/data-mce-|<script\b/i.test(wrapper),"NATIVE_WRAPPER_UNSAFE");
 console.log("SSL_SELECTOR_NATIVE_INSERT_CODE_PASS");
 return wrapper;
}
async function apply(){
 await login();
 const before=await get(pagePath,true);identity(before);
 const raw=before.content?.raw;
 assert.equal(typeof raw,"string","PAGE_RAW_UNAVAILABLE");
 const oldAnchor=raw.match(nativeAnchorPattern(ANCHOR_ID))||[];
 assert.equal(oldAnchor.length,1,"FAQ_NATIVE_WRAPPER_NOT_UNIQUE");
 const currentTables=await tables();
 const existing=currentTables.find(x=>x.id===TABLE_ID);
 const isLinked=raw.includes("[table id="+TABLE_ID+" /]");
 if(existing){
  verifyTable(existing);
  if(isLinked){
   const wrapperHits=raw.match(nativeWrapperPattern(TABLE_ID))||[];
   assert.equal(wrapperHits.length,1,"SELECTOR_NATIVE_WRAPPER_NOT_UNIQUE");
   const wrapper=wrapperHits[0];
   const insertion='<!-- What is SSL Section -->';
   assert.equal(raw.split(insertion).length,2,"SSL_WHAT_SECTION_ANCHOR_NOT_UNIQUE");
   const introIndex=raw.indexOf('id="esc-chung-chi-so-ssl"');
   const whatIndex=raw.indexOf('id="esc-ssl-la-gi-vi-sao-bat-buoc"');
   assert.ok(introIndex>=0&&whatIndex>introIndex,"SSL_SECTION_ORDER_INVALID");
   const currentSelectorIndex=raw.indexOf(wrapper);
   const whatMarkerIndex=raw.indexOf(insertion);
   if(currentSelectorIndex>introIndex&&currentSelectorIndex<whatMarkerIndex&&
      /^\s*$/.test(raw.slice(currentSelectorIndex+wrapper.length,whatMarkerIndex))){
    console.log("SSL_SELECTOR_POSITION_ALREADY_CORRECT_PASS edited=0 skipped_unchanged=1");
    return;
   }
   const without=raw.replace(wrapper,"");
   const desired=without.replace(insertion,wrapper+"\n"+insertion);
   const inserted=desired.indexOf(wrapper);
   const atWhat=desired.indexOf(insertion);
   assert.ok(inserted>introIndex&&inserted<atWhat,"SELECTOR_OUTSIDE_INTRO_WHAT_GAP");
   assert.equal(desired.replace(wrapper+"\n",""),without,"UNRELATED_PAGE_CONTENT_CHANGED");
   assert.equal((desired.match(nativeWrapperPattern(TABLE_ID))||[]).length,1,"SELECTOR_COUNT_CHANGED");
   if(desired===raw){console.log("SSL_SELECTOR_POSITION_ALREADY_CORRECT_PASS edited=0 skipped_unchanged=1");return;}
   write("rollback",{page_id:PAGE_ID,table_id:TABLE_ID,page_raw_before:raw});
   const latest=await get(pagePath,true);identity(latest);
   assert.equal(latest.content.raw,raw,"PAGE_CONCURRENT_CHANGE");
   const update=await context.request.post(ORIGIN+"/wp-json/wp/v2/pages/"+PAGE_ID,{
    headers:{"X-WP-Nonce":nonce},data:{content:desired},timeout:50000,maxRedirects:0
   });
   assert.equal(update.status(),200,"PAGE_UPDATE_UNCERTAIN_STOP_NO_RETRY");
   const after=await get(pagePath,true);identity(after);
   assert.equal(after.content.raw,desired,"PAGE_CONTENT_READBACK_MISMATCH");
   assert.deepEqual(after.acf,before.acf,"PAGE_ACF_CHANGED");
   assert.ok(same((await tables()).find(x=>x.id===TABLE_ID)?.items,existing.items),"TABLE_MUTATED");
   console.log("SSL_SELECTOR_POSITION_PASS "+JSON.stringify({
    page:PAGE_ID,table:TABLE_ID,introIndex,selectorIndex:inserted,whatIndex:desired.indexOf('id="esc-ssl-la-gi-vi-sao-bat-buoc"'),
    edited:1,skipped_unchanged:0,temporaryCreated:0,cleanupRemaining:0
   }));
   return;
  }
 } else {
  assert.equal(isLinked,false,"SHORTCODE_WITHOUT_TABLE");
  await importTable();
 }
 const wrapper=await nativeInsert();
 const desired=raw.replace(oldAnchor[0],wrapper+"\n"+oldAnchor[0]);
 assert.equal(desired.replace(wrapper+"\n",""),raw,"PAGE_OUTSIDE_INSERT_CHANGED");
 assert.ok(desired.includes("[table id="+TABLE_ID+" /]"),"NATIVE_SHORTCODE_NOT_RECOGNIZED");
 assert.equal((desired.match(nativeAnchorPattern(TABLE_ID))||[]).length,1,"WRAPPER_COUNT");
 write("rollback",{page_id:PAGE_ID,table_id:TABLE_ID,page_raw_before:raw});
 const latest=await get(pagePath,true);identity(latest);
 assert.equal(latest.content.raw,raw,"PAGE_CONCURRENT_CHANGE");
 const update=await context.request.post(ORIGIN+"/wp-json/wp/v2/pages/"+PAGE_ID,{
  headers:{"X-WP-Nonce":nonce},data:{content:desired},timeout:50000,maxRedirects:0
 });
 assert.equal(update.status(),200,"PAGE_UPDATE_UNCERTAIN_STOP_NO_RETRY");
 const after=await get(pagePath,true);identity(after);
 assert.equal(after.content.raw,desired,"PAGE_CONTENT_READBACK_MISMATCH");
 assert.deepEqual(after.acf,before.acf,"PAGE_ACF_CHANGED");
 assert.ok(same((await tables()).find(x=>x.id===TABLE_ID)?.items,existing?.items||labels.map(([key,label])=>({key,label}))),"TABLE_MUTATED");
 console.log("SSL_SELECTOR_CMS_PASS "+JSON.stringify({page:PAGE_ID,table:TABLE_ID,labels:labels.length,fieldsChanged:1,tableCreated:!existing,temporaryCreated:0,cleanupRemaining:0,protectedFields:"PASS"}));
}
try{await apply();}finally{if(context)await context.close();await browser.close();}
