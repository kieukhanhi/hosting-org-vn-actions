import { chromium } from 'playwright';
const base='https://webnew.hosting.org.vn',sha=process.env.ESC_EXPECTED_SHA;
const assert=(x,msg)=>{if(!x)throw Error(msg)};
const browser=await chromium.launch({headless:true});
const initial=await browser.newPage();
try{
 const marker=await initial.request.get(base+'/hosting-live-release.json',{headers:{'cache-control':'no-cache'}});
 assert(marker.ok()&&(await marker.json()).commit===sha,'Production source mismatch');
 const wp=await initial.request.get('https://admin.hosting.org.vn/wp-json/esc-agent/v1/public-branding',{headers:{'cache-control':'no-cache'}});
 assert(wp.ok(),'WordPress branding endpoint HTTP '+wp.status());
 const source=await wp.json();
 await initial.goto(base+'/?branding-readback='+Date.now(),{waitUntil:'domcontentloaded',timeout:45000});
 const result=await initial.evaluate(async()=>{
   let error='';
   for(let attempt=0;attempt<3;attempt++){
     try{const r=await fetch('/api/agent/public-config',{cache:'no-store'});return {status:r.status,data:await r.json()};}
     catch(e){error=String(e);await new Promise(r=>setTimeout(r,500));}
   }
   return {error};
 });
 assert(result.status===200,'Public config browser fetch failed: '+JSON.stringify(result));
 const live=result.data;
 console.log('BRANDING_PUBLIC_REST_READBACK status='+result.status+' has_branding='+Boolean(live.branding));
 assert(JSON.stringify(live.branding)===JSON.stringify(source),'Public Astro configuration differs from WordPress');
 const custom={avatar:base+'/tool/avatar-agent.webp?branding-qa=1',vi:{title:'QA Agent tiếng Việt',launcher:'QA Mở trò chuyện',greeting:'Xin chào QA!'},en:{title:'QA Agent English',launcher:'QA Open chat',greeting:'Hello QA!'}};
 async function native(locale,config,intercept){
   const ctx=await browser.newContext({viewport:{width:locale==='vi'?1365:390,height:800}});
   const page=await ctx.newPage();let hits=0;
   await page.route('**/api/agent/history?*',r=>r.fulfill({json:[]}));
   await page.route('**/api/agent/session',r=>r.fulfill({json:{sessionId:'qa_branding_isolated'}}));
   await page.route('**/api/agent/public-config',async r=>{hits++;if(intercept)return r.fulfill({json:{...live,branding:config}});return r.continue();});
   // API-only fixture: no messages, account actions, or actual LLM activity.
   await page.route('**/api/agent/chat*',r=>r.abort());
   await page.goto(base+(locale==='en'?'/home':'/')+'?brandingqa='+Date.now(),{waitUntil:'domcontentloaded',timeout:45000});
   const panel=page.locator('#ai-chat-box');
   assert(await panel.getAttribute('data-language')===locale,'Wrong language page '+locale);
   await page.locator('#widget-toggle').waitFor({state:'visible'});
   let open=false;
   for(let i=0;i<6&&!open;i++){
     await page.locator('#widget-toggle').click({force:true});
     try{await page.waitForFunction(()=>document.querySelector('#widget-menu')?.classList.contains('opacity-100'),null,{timeout:1000});open=true;}catch{}
   }
   assert(open,'Could not open widget');
   const wanted=config[locale];
   await page.waitForFunction(w=>document.querySelector('#esc-agent-launcher-label')?.textContent.trim()===w,wanted.launcher,{timeout:10000});
   await page.locator('#ai-agent-btn').click();
   await page.waitForFunction(w=>document.querySelector('#esc-agent-title')?.textContent.trim()===w,wanted.title);
   await panel.getByText(wanted.greeting,{exact:true}).waitFor();
   assert(await panel.locator('[data-starter-suggestions] button').count()>=4,'Starter controls missing');
   if(config.avatar){
     const icons=await page.locator('[data-brand-avatar]').evaluateAll(els=>els.map(e=>e.src));
     assert(icons.length===2&&icons.every(x=>x===config.avatar),'Avatar not synchronized');
   }
   assert(hits===1,'Expected one shared public config request, got '+hits);
   await ctx.close();
 }
 await native('vi',source,false);
 await native('vi',custom,true);
 await native('en',custom,true);
 // Test embedded shell with an isolated HTML document on authorized Member origin.
 const ctx=await browser.newContext();const page=await ctx.newPage();
 await page.route('https://member.esc.vn/qa-branding-shell',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><html><body><script src="https://webnew.hosting.org.vn/agent/embed.js" data-language="en" data-state="menu"></script></body></html>'}));
 const cors={'access-control-allow-origin':'https://member.esc.vn','access-control-allow-credentials':'true','access-control-allow-methods':'GET,POST,OPTIONS','access-control-allow-headers':'content-type'};
 await page.route('**/api/agent/**',r=>{
   const path=new URL(r.request().url()).pathname;
   if(r.request().method()==='OPTIONS')return r.fulfill({status:204,headers:cors});
   const data=path.endsWith('/public-config')?{...live,branding:custom}:path.endsWith('/session')?{sessionId:'qa_branding_isolated'}:[];
   return r.fulfill({json:data,headers:cors});
 });
 await page.goto('https://member.esc.vn/qa-branding-shell');
 const host=page.locator('#esc-agent-embed');
 await host.getByRole('button',{name:custom.en.launcher}).waitFor();
 await host.getByRole('button',{name:custom.en.launcher}).click();
 await host.getByText(custom.en.title,{exact:true}).waitFor();
 await host.getByText(custom.en.greeting,{exact:true}).waitFor();
 const icons=await host.locator('.esc-avatar,.esc-launch-avatar').evaluateAll(els=>els.map(e=>e.src));
 assert(icons.length===2&&icons.every(x=>x===custom.avatar),'Embedded avatar not synchronized');
 await ctx.close();
 console.log('HOSTING_PUBLIC_BRANDING_BROWSER_PASS wp_rest=1 actual_vi=1 custom_vi_en=2 embedded=1 source='+sha);
}finally{await browser.close();}
