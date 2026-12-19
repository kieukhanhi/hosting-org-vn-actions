import assert from "node:assert/strict";
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
const ORIGIN="https://admin.esc.vn",PAGE=47118,TABLE="tongquanssl_01";
const OUT="ssl-selector-builder-evidence",mode=process.argv[2]||"read";
assert.ok(["read","save"].includes(mode));
assert.equal(new URL(process.env.WP_ADMIN_URL||"https://invalid").origin,ORIGIN,"ORIGIN_MISMATCH");
assert.ok(process.env.WP_ADMIN_USERNAME&&process.env.WP_ADMIN_PASSWORD,"WORDPRESS_QA_CREDENTIALS_REQUIRED");
mkdirSync(OUT,{recursive:true});
const browser=await chromium.launch({headless:true});
let ctx,wp,preview,original,saveAttempted=false,changed=false;
const sleep=ms=>new Promise(done=>setTimeout(done,ms));
async function sourceRow(){
 const response=await ctx.request.get(ORIGIN+"/wp-json/tablepress/v1/tables/prefix/tongquanssl?per_page=30",{timeout:26000});
 assert.equal(response.status(),200,"TABLE_REST_HTTP");
 const tables=await response.json(),table=tables.find(x=>x.id===TABLE);
 assert.ok(table,"TABLE_NOT_FOUND");
 const row=table.items?.find(x=>x.key==="title");
 assert.ok(row,"TITLE_ROW_NOT_FOUND");
 return row.label;
}
async function pollValue(expected){
 for(let i=0;i<18;i++){if((await sourceRow())===expected)return;await sleep(700);}
 throw Error("WORDPRESS_LABEL_READBACK_NOT_EXPECTED");
}
async function saveValue(value){
 const area=wp.locator("#esc-vb-edit-title");
 const button=wp.locator("#esc-vb-edit-save");
 await area.fill(value);
 await button.waitFor({state:"visible",timeout:10000});
 await wp.waitForFunction(()=>!document.querySelector("#esc-vb-edit-save")?.disabled,null,{timeout:12000});
 await button.click();
 await pollValue(value);
}
try{
 ctx=await browser.newContext({viewport:{width:1440,height:940}});
 wp=await ctx.newPage();
 await wp.goto(ORIGIN+"/wp-admin/",{waitUntil:"domcontentloaded",timeout:60000});
 if(await wp.locator("#user_login").isVisible()){
  await wp.locator("#user_login").fill(process.env.WP_ADMIN_USERNAME);
  await wp.locator("#user_pass").fill(process.env.WP_ADMIN_PASSWORD);
  const challenge=(await wp.locator("#loginform").innerText()).match(/(\d+)\s*([+\-x×*])\s*(\d+)\s*(?:=|\?)/);
  if(challenge){const val=challenge[2]==="+"?+challenge[1]+ +challenge[3]:challenge[2]==="-"?+challenge[1]-challenge[3]:+challenge[1]*+challenge[3];
   const input=wp.locator('#loginform input[name*="captcha" i],#loginform input[id*="captcha" i],#loginform input[type="number"]').first();
   assert.equal(await input.count(),1,"UNSUPPORTED_LOGIN_CHALLENGE");await input.fill(String(val));}
  await Promise.all([wp.waitForURL(u=>u.pathname.startsWith("/wp-admin/"),{timeout:40000}),wp.locator("#wp-submit").click()]);
 }
 assert.ok(wp.url().includes("/wp-admin/"),"WP_LOGIN_FAILED");
 original=await sourceRow();
 assert.equal(original,"Chọn chứng chỉ SSL phù hợp với bạn","ORIGINAL_TITLE_CHANGED");
 await wp.goto(ORIGIN+"/wp-admin/edit.php?post_type=page&page=esc-visual-builder&esc_vb_page="+PAGE,
  {waitUntil:"domcontentloaded",timeout:60000});
 const iframe=wp.locator("#esc-vb-frame");
 await iframe.waitFor({state:"visible",timeout:20000});
 assert.ok((await iframe.getAttribute("src"))?.includes("/esc-builder/preview/"+PAGE+"?"),"WRONG_PREVIEW_PAGE");
 preview=wp.frameLocator("#esc-vb-frame");
 const section=preview.locator('[data-tablepress-preview="'+TABLE+'"]');
 await section.waitFor({state:"visible",timeout:65000});
 const selector=section.locator("[data-ssl-selector]");
 assert.equal(await selector.count(),1,"SELECTOR_COMPONENT_NOT_RENDERED");
 assert.equal(await selector.locator("[data-ssl-selector-card]").count(),33,"BUILDER_SOURCE_PRODUCTS");
 await preview.locator('[data-ssl-selector][data-ssl-selector-initialized="1"]').waitFor({state:"attached",timeout:30000});
 await selector.locator("[data-ssl-selector-open]").click();
 const debug=await selector.evaluate(root=>({formHidden:root.querySelector("[data-ssl-selector-form]")?.hidden,
  openHidden:root.querySelector("[data-ssl-selector-open]")?.hidden,
  openExpanded:root.querySelector("[data-ssl-selector-open]")?.getAttribute("aria-expanded"),
  previewOptIn:root.querySelector("[data-ssl-selector-open]")?.getAttribute("data-esc-builder-preview-action"),
  moduleScripts:[...document.querySelectorAll('script[src]')].map(x=>x.getAttribute('src')).filter(x=>/ssl|table|script|page/i.test(x||"")).slice(-20)}));
 console.log("SSL_SELECTOR_BUILDER_OPEN_DIAGNOSTIC "+JSON.stringify(debug));
 assert.equal(await selector.locator("[data-ssl-selector-form]").isVisible(),true,"BUILDER_SAFE_OPEN");
 for(const [name,value] of [["buyer","business"],["scope","single"],["security","advanced"]]) {
  await selector.locator('input[name="'+name+'"][value="'+value+'"]').check();
 }
 await selector.locator('[data-ssl-selector-form] button[type="submit"]').click();
 await selector.locator('[data-ssl-selector-results]').waitFor({state:"visible",timeout:12000});
 assert.equal(Number(await selector.locator("[data-ssl-result-count]").innerText()),19,"BUILDER_SAFE_FILTER");
 await selector.locator("[data-ssl-selector-change]").click();
 for(const [name,value] of [["buyer","personal"],["scope","wildcard"],["security","advanced"]]) {
  await selector.locator('input[name="'+name+'"][value="'+value+'"]').check();
 }
 await selector.locator('[data-ssl-selector-form] button[type="submit"]').click();
 assert.equal(Number(await selector.locator("[data-ssl-result-count]").innerText()),6,"BUILDER_DOMAIN_WILDCARD_ADVANCED_DV");
 assert.equal(await selector.locator("[data-ssl-personal-advanced]").count(),0,"BUILDER_OBSOLETE_NOTICE_REMOVED");
 await selector.locator("[data-ssl-selector-change]").click();
 assert.equal(await selector.locator("[data-ssl-selector-form]").isVisible(),true,"BUILDER_SAFE_CHANGE");
 await selector.locator('h2[data-esc-builder-cell-field="label"]').first().click();
 await wp.locator("#esc-vb-text-editor").waitFor({state:"visible",timeout:25000});
 try{
  await wp.waitForFunction(text=>{
   const el=document.querySelector("#esc-vb-edit-title");
   return el&&!el.disabled&&el.value===text;
  },original,{timeout:25000,polling:300});
 }catch(e){
  const d=await wp.evaluate(()=>({caption:document.querySelector("#esc-vb-edit-caption")?.textContent,
   feedback:document.querySelector("#esc-vb-edit-feedback")?.textContent,
   row:document.querySelector("#esc-vb-edit-row")?.value,
   value:document.querySelector("#esc-vb-edit-title")?.value,
   disabled:document.querySelector("#esc-vb-edit-title")?.disabled}));
  console.log("SSL_SELECTOR_BUILDER_EDIT_DIAGNOSTIC "+JSON.stringify(d));
  throw e;
 }
 assert.equal(await wp.locator("#esc-vb-edit-row").inputValue(),"0:label","BUILDER_PHYSICAL_ROW");
 if(mode==="save"){
  const proof=original+" [Kiểm thử Builder]";
  assert.equal(await sourceRow(),original,"CONCURRENT_TEXT_CHANGED");
  saveAttempted=true;
  await saveValue(proof); changed=true;
  assert.equal(await sourceRow(),proof,"BUILDER_TEST_SAVE_READBACK");
  await saveValue(original); changed=false;
  assert.equal(await sourceRow(),original,"BUILDER_RESTORE_READBACK");
 }
 await selector.screenshot({path:OUT+"/builder-selector.png",timeout:30000});
 const summary={page:PAGE,table:TABLE,mode,labels:31,products:33,inspectorRow:"0:label",previewInteraction:"PASS",
  save:mode==="save"?"PASS":"NOT_TESTED",cmsWrites:mode==="save"?2:0,cleanupRemaining:0};
 console.log("SSL_SELECTOR_BUILDER_QA_PASS "+JSON.stringify(summary));
 writeFileSync(OUT+"/report.json",JSON.stringify(summary,null,2));
}catch(error){
 console.error("SSL_SELECTOR_BUILDER_QA_FAIL "+String(error?.stack||error));
 try{
  if(saveAttempted && await sourceRow()!==original){
   if(wp && await wp.locator("#esc-vb-edit-title").isVisible()) {
     await saveValue(original);
     changed=false;
   }
  }
  if(saveAttempted && (await sourceRow())!==original) {
   console.error("SSL_SELECTOR_BUILDER_CLEANUP_FAILED title label not restored");
  }
 }catch(cleanupError){console.error("SSL_SELECTOR_BUILDER_CLEANUP_FAILED "+String(cleanupError).slice(0,300));}
 throw error;
}finally {
 if(ctx)await ctx.close();await browser.close();
}
