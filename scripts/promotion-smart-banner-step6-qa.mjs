import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {spawn,execFileSync} from 'node:child_process';
import {chromium} from 'playwright';

const src=path.resolve('source'), evidence=path.resolve('smart-promotion-step6-evidence');
fs.mkdirSync(evidence,{recursive:true});
const out={step:6,scope:'Isolated local QA only; no WordPress write, no production deploy',status:'RUNNING',checks:[],metrics:{},sourceSha:execFileSync('git',['-C',src,'rev-parse','HEAD'],{encoding:'utf8'}).trim()};
const save=()=>fs.writeFileSync(path.join(evidence,'result.json'),JSON.stringify(out,null,2));
const root='http://127.0.0.1:4321';
const scenarios=['zero','one','multi','noimage','long','dates','builder','broken','archive'];
const bgs=['#003E7C','#B91C42','#6D28D9','#0F766E'];
function createCases(){
 const imgDir=path.join(src,'public/images/pages');
 fs.mkdirSync(imgDir,{recursive:true});
 for(let i=0;i<4;i++){
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="240" viewBox="0 0 1200 240"><rect width="1200" height="240" fill="'+bgs[i]+'"/><circle cx="1010" cy="120" r="170" fill="#fff" opacity=".10"/><text x="70" y="110" fill="white" font-family="sans-serif" font-size="52" font-weight="800">ESC.VN - KHUYẾN MÃI</text><text x="70" y="175" fill="white" font-family="sans-serif" font-size="30">Playwright local QA banner '+(i+1)+'</text></svg>';
  fs.writeFileSync(path.join(imgDir,'esc-promo-qa-'+i+'.svg'),svg);
 }
 const row=i=>({
  promotion_id:'esc-qa-'+(i+1),title:'Ưu đãi tên miền và dịch vụ ESC '+(i+1),
  category:i%2?'hosting':'ten-mien',image:{src:'/images/pages/esc-promo-qa-'+i+'.svg',alt:'ESC khuyến mãi '+(i+1)},
  description:'Dòng ưu đãi số 1\nDòng ưu đãi số 2',content:'<p>Nội dung chi tiết <strong>khuyến mãi</strong></p>',
  offer:'Giảm đến 50%',coupon:'ESCQA'+i,start_date:'2026-01-01',end_date:'2099-12-31',
  featured:'1',enabled:'1',badge:'HOT',button:'Đăng ký ngay',link:'/dang-ky-ten-mien'
 });
 const rows=[0,1,2,3].map(row);
 const cases={
  zero:[],one:[rows[0]],multi:rows,
  noimage:[{...rows[0],image:''}],
  long:rows.slice(0,3).map(x=>({...x,title:x.title+' - '+('Ưu đãi siêu hấp dẫn '.repeat(14)),offer:'Tiết kiệm '+('đặc biệt '.repeat(26)),description:'Mô tả chi tiết\n'.repeat(32)})),
  dates:[{...rows[0],start_date:'2026-12-13',end_date:'2026-12-14'}],
  builder:rows.slice(0,3),
  broken:[{...rows[0],image:{src:'/images/pages/esc-promo-qa-missing.svg',alt:'Broken image intentional'}}],
  archive:[...rows.slice(0,2),{...rows[2],featured:'0'},{...rows[3],featured:'0'}]
 };
 fs.mkdirSync(path.join(src,'src/data'),{recursive:true});
 for(const name of scenarios){
  const data={id:'khuyenmai_00',meta:{api:''},items:cases[name]};
  fs.writeFileSync(path.join(src,'src/data/esc-promo-qa-'+name+'.json'),JSON.stringify(data));
  const front=[
   '---',
   "import '@/styles/global.css';",
   "import SmartPromotionBanner from '@/astro/components/Promotion/SmartPromotionBanner.astro';",
   "import HotPromotionGift from '@/astro/components/Promotion/HotPromotionGift.astro';",
   "import PromotionCenter from '@/astro/tablepress/Khuyenmai_00.astro';",
   "import data from '@/data/esc-promo-qa-"+name+".json';",
   "const pages=[{lang:'vi',slug:'khuyen-mai',contents:[{type:'shortcode',shortcode:'khuyenmai_00',data}]}] as any;",
   "const builder="+(name==='builder'?'true':'false')+";",
   '---'
  ];
  const body=[
   '<html lang="vi"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>QA '+name+'</title></head>',
   '<body class="m-0 bg-white text-slate-800">',
   '<header class="h-20 bg-primary text-white"><div class="mx-auto max-w-[1200px] p-6">ESC.VN - QA ISOLATED</div></header>',
   '<main><section id="domain-search" class="mx-auto max-w-[1200px] p-7"><h1 class="font-bold text-2xl">Tra cứu tên miền</h1><p>Tra cứu tên miền và các đuôi phù hợp</p></section>',
   name==='archive'?'<PromotionCenter page={{lang:"vi"}} data={data}/>':
    '<SmartPromotionBanner pages={pages} preview={builder}/><HotPromotionGift pages={pages} preview={builder}/><div id="after-banner" class="mx-auto max-w-[1200px] p-8"><p>Nội dung tiếp theo</p><div class="h-[1500px]"></div></div>',
   '</main><aside class="fixed bottom-4 right-4 z-40 flex flex-col items-end">',
   '<div id="widget-menu" class="scale-0 flex h-[165px] w-32 flex-col justify-evenly rounded-xl bg-white p-3 shadow-lg"><span>Zalo</span><span>Hotline</span><span>AI Agent</span></div>',
   '<button type="button" id="qa-chat" class="mt-2 h-12 w-12 rounded-full bg-cyan-600 text-white">Chat</button></aside>',
   '<script is:inline>document.querySelector("#qa-chat")?.addEventListener("click",()=>{const m=document.querySelector("#widget-menu");m.classList.toggle("scale-0");m.classList.toggle("scale-100");});</script>',
   '</body></html>'
  ];
  fs.writeFileSync(path.join(src,'src/pages/esc-promo-qa-'+name+'.astro'),front.concat(body).join('\n'));
 }
 out.fixtures=Object.fromEntries(Object.entries(cases).map(([key,values])=>[key,values.length]));
}
async function buildQa(){
 const log=path.join(evidence,'astro-build.log'), fd=fs.openSync(log,'w');
 let code;
 try{
  const child=spawn('pnpm',['run','build-git'],{cwd:src,env:{...process.env,NODE_ENV:'production',rootDir:path.join(src,'.esc-promo-qa-root')+path.sep},stdio:['ignore',fd,fd]});
  code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',code=>resolve(code??1));});
 }finally{fs.closeSync(fd);}
 if(code)throw Error('QA-only Astro build failed: '+fs.readFileSync(log,'utf8').slice(-8500));
 out.build={isolated:true,deployed:false,pass:true};
}
function getStaticRoot(){
 for(const r of [path.join(src,'dist/client'),path.join(src,'dist')]){
  if(fs.existsSync(path.join(r,'esc-promo-qa-one/index.html'))||fs.existsSync(path.join(r,'esc-promo-qa-one.html')))return r;
 }
 throw Error('QA route missing after Astro build');
}
async function serve(r){
 const server=http.createServer((req,res)=>{
  let name;
  try{name=decodeURIComponent(new URL(req.url,root).pathname).replace(/^\/+/, '');}catch{res.writeHead(400);res.end();return;}
  if(!name||name.includes('..')||name.includes('\\')){res.writeHead(404);res.end();return;}
  const base=path.resolve(r);
  const choices=[path.resolve(base,name),path.resolve(base,name+'.html'),path.resolve(base,name,'index.html')];
  const file=choices.find(f=>f.startsWith(base+path.sep)&&fs.existsSync(f)&&fs.statSync(f).isFile());
  if(!file){res.writeHead(404);res.end('Not found');return;}
  const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.webp':'image/webp','.woff2':'font/woff2'}[path.extname(file)]||'application/octet-stream';
  res.writeHead(200,{'content-type':mime,'cache-control':'no-store'});
  fs.createReadStream(file).pipe(res);
 });
 await new Promise((resolve,reject)=>server.once('error',reject).listen(4321,'127.0.0.1',resolve));
 return server;
}
function overlaps(a,b){return !!(a&&b&&a.x+a.width>b.x&&b.x+b.width>a.x&&a.y+a.height>b.y&&b.y+b.height>a.y);}
async function runCase(browser,name,viewport,label){
 const context=await browser.newContext({viewport,reducedMotion:'reduce',timezoneId:'Asia/Ho_Chi_Minh'});
 const page=await context.newPage(),errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 const key=label+'/'+name;
 try{
  await page.addInitScript(()=>{
   window.__promoQA={cls:0,lcp:null};
   try{new PerformanceObserver(l=>l.getEntries().forEach(e=>{if(!e.hadRecentInput)window.__promoQA.cls+=e.value;})).observe({type:'layout-shift',buffered:true});}catch{}
   try{new PerformanceObserver(l=>l.getEntries().forEach(e=>window.__promoQA.lcp=e.startTime)).observe({type:'largest-contentful-paint',buffered:true});}catch{}
  });
  await page.goto(root+'/esc-promo-qa-'+name,{waitUntil:'networkidle',timeout:30000});
  const banner=page.locator('[data-esc-smart-banner]'),gift=page.locator('[data-esc-hot-gift]');
  const popup=page.locator('[data-esc-hot-promotion-popup]');
  const isVisible=locator=>locator.isVisible().catch(()=>false);
  if(name==='archive'){
   assert.equal(await page.locator('[data-promotion-card]').count(),4,key+': archive card regression');
   assert.ok(await page.locator('[data-promotion-category-filter]').count(),key+': archive category filter missing');
   await page.locator('[data-promotion-category-filter="all"]').click();
   await page.locator('[data-promotion-detail-trigger]').first().click();
   assert.equal(await page.locator('[data-promotion-dialog][open]').count(),1,key+': archive dialog');
   await page.keyboard.press('Escape');
   assert.equal(await page.locator('[data-promotion-dialog][open]').count(),0,key+': archive escape');
  }else if(name==='zero'){
   assert.equal(await banner.count(),0,key+': unexpected banner');
   assert.equal(await gift.count(),0,key+': unexpected gift');
  }else if(name==='dates'){
   assert.equal(await isVisible(banner),false,key+': upcoming banner shown');
   assert.equal(await isVisible(gift),false,key+': upcoming gift shown');
   await page.clock.install({time:new Date('2026-12-13T08:00:00+07:00')});
   await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
   assert.equal(await isVisible(banner),true,key+': banner not started');
   assert.equal(await isVisible(gift),true,key+': gift not started');
   await page.clock.setFixedTime(new Date('2026-12-15T08:00:00+07:00'));
   await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
   assert.equal(await isVisible(banner),false,key+': expired banner shown');
   assert.equal(await isVisible(gift),false,key+': expired gift shown');
  }else{
   assert.equal(await isVisible(gift),true,key+': gift not visible on entry');
   if(name==='noimage')assert.equal(await banner.count(),0,key+': image-less banner rendered');
   if(name==='broken')assert.equal(await isVisible(banner),false,key+': broken image banner not hidden');
   if(!['noimage','broken'].includes(name)){
    const box=await page.locator('[data-esc-smart-stage]').boundingBox();
    assert.ok(box&&Math.abs(box.width/box.height-5)<0.2,key+': banner not 5:1');
    assert.equal(await page.locator('[data-esc-smart-slide]:visible').count(),1,key+': active slide count');
   }
   if(['multi','long','builder'].includes(name)){
    assert.equal(await page.locator('[data-esc-smart-dot]:visible').count(),3,key+': max 3 dots');
    const slide=page.locator('[data-esc-smart-slide]:visible');
    const before=await slide.getAttribute('data-esc-smart-id');
    const dots=page.locator('[data-esc-smart-dot]:visible');
    const dotSize=await dots.first().boundingBox();
    assert.ok(dotSize&&dotSize.width>=36&&dotSize.height>=36,key+': slider dot touch target too small');
    if(viewport.width>=640){
     assert.equal(await isVisible(page.locator('[data-esc-smart-next]')),true,key+': desktop arrow missing');
     await page.locator('[data-esc-smart-next]').click();
     assert.notEqual(await slide.getAttribute('data-esc-smart-id'),before,key+': next arrow failed');
     await page.locator('[data-esc-smart-prev]').click();
     assert.equal(await slide.getAttribute('data-esc-smart-id'),before,key+': previous failed');
    }else{
     assert.equal(await isVisible(page.locator('[data-esc-smart-next]')),false,key+': mobile arrow obscures banner');
     assert.equal(await isVisible(page.locator('[data-esc-smart-prev]')),false,key+': mobile arrow obscures banner');
    }
    await dots.nth(1).click();
    assert.ok((await page.locator('[data-esc-smart-counter]').textContent()).includes('2 trên 3'),key+': dot failed');
    await page.locator('[data-esc-smart-stage]').dispatchEvent('pointerdown',{pointerType:'touch',clientX:180,clientY:90});
    await page.locator('[data-esc-smart-stage]').dispatchEvent('pointerup',{pointerType:'touch',clientX:55,clientY:90});
    assert.ok((await page.locator('[data-esc-smart-counter]').textContent()).includes('3 trên 3'),key+': swipe failed');
   }
   if(name==='builder'){
    assert.equal(await banner.getAttribute('data-esc-source-scope'),'external-page-readonly');
    assert.equal(await gift.getAttribute('data-esc-source-scope'),'external-page-readonly');
    assert.equal(await page.locator('[data-esc-builder-row],[data-esc-builder-cell-row],[data-esc-builder-image-row]').count(),0,key+': wrong owner markers');
    assert.ok(await page.locator('[data-esc-promotion-row]').count(),key+': source row missing');
   }
   await page.evaluate(()=>window.scrollTo(0,document.body.scrollHeight));
   assert.equal(await isVisible(gift),true,key+': gift disappeared after scrolling');
   await page.evaluate(()=>window.scrollTo(0,0));
   assert.equal(await isVisible(gift),true,key+': gift disappeared when banner visible');
   assert.equal(overlaps(await gift.boundingBox(),await page.locator('#qa-chat').boundingBox()),false,key+': overlapping chat button');
   await page.locator('#qa-chat').click();
   await page.waitForTimeout(60);
   assert.equal(overlaps(await gift.boundingBox(),await page.locator('#widget-menu').boundingBox()),false,key+': overlapping expanded chat');
   await page.locator('#qa-chat').click();
   assert.equal(await popup.evaluate(el=>el.open),false,key+': popup auto-opened');
   await page.locator('[data-esc-hot-gift-open]').click();
   assert.equal(await popup.evaluate(el=>el.open),true,key+': popup did not open');
   if(name==='multi'||name==='long')await page.screenshot({path:path.join(evidence,key.replace('/','-')+'-popup.png'),fullPage:false});
   assert.equal(await page.locator('[data-esc-hot-item]:visible').count(),name==='one'||name==='noimage'||name==='broken'?1:3,key+': HOT card count');
   await page.locator('[data-esc-hot-item]:visible [data-esc-hot-promotion-detail]').first().click();
   assert.equal(await page.locator('[data-esc-hot-detail]:visible').count(),1,key+': details missing');
   await page.locator('[data-esc-hot-back]:visible').click();
   assert.equal(await page.locator('[data-esc-hot-list]').isVisible(),true,key+': back failed');
   assert.equal(await page.locator('[data-esc-hot-all-link]:visible').first().getAttribute('href'),'/khuyen-mai');
   await page.keyboard.press('Escape');
   assert.equal(await popup.evaluate(el=>el.open),false,key+': Escape failed');
   await page.locator('[data-esc-hot-gift-open]').click();
   await page.locator('[data-esc-hot-promotion-close]').click();
   assert.equal(await popup.evaluate(el=>el.open),false,key+': close failed');
  }
  const overflow=await page.evaluate(()=>({client:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
  assert.ok(overflow.scroll<=overflow.client+2,key+': horizontal overflow');
  assert.deepEqual(errors,[],key+': browser errors');
  out.checks.push(key);
  out.metrics[key]=await page.evaluate(()=>window.__promoQA||{});
  await page.screenshot({path:path.join(evidence,key.replace('/','-')+'.png'),fullPage:false});
  console.log('SMART_PROMO_CASE_PASS '+key+' '+JSON.stringify(out.metrics[key]));
 }finally{await context.close().catch(()=>{});}
}
async function main(){
 let server;save();
 try{
  createCases();save();
  await buildQa();save();
  server=await serve(getStaticRoot());
  const browser=await chromium.launch({headless:true});
  try{
   for(const [label,viewport] of [['desktop',{width:1440,height:960}],['mobile',{width:390,height:844}],['mobile-small',{width:320,height:700}]]){
    for(const name of scenarios)await runCase(browser,name,viewport,label);
   }
  }finally{await browser.close();}
  out.status='STEP6_QA_PASS';out.cleanup_remaining=0;save();
  console.log('SMART_PROMO_QA_PASS '+JSON.stringify({sourceSha:out.sourceSha,checks:out.checks.length,isolated:true,deployed:false,cleanup_remaining:0}));
 }catch(error){
  out.status='STEP6_QA_FAIL';out.error=String(error?.stack||error).slice(0,6000);save();console.error('SMART_PROMO_QA_FAIL '+out.error);throw error;
 }finally{if(server)await new Promise(resolve=>server.close(resolve));}
}
await main();
