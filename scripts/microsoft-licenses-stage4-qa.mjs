#!/usr/bin/env node
// ESC Microsoft Licenses Stage 4: read-only browser parity from LIVE VI/EN URLs.
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const BASE = 'https://esc.vn';
const ROUTES = {vi: '/ban-quyen-microsoft', en: '/microsoft-licenses'};
const VIEWPORTS = {desktop: {width:1440,height:900}, mobile:{width:390,height:844}};
const OUTPUT = 'artifacts/microsoft-licenses-stage4';
const prices = ['3.430.000','5.130.000','5.240.000','1.340.000','25.450.000','2.970.000','5.450.000','1.680.000','1.980.000'];
const products = [
  'Windows 11 Home','Windows 11 Pro','Windows 11 Pro for Workstations',
  'Microsoft Windows Server 2025 - 1 User CAL','Windows Server Standard 2025',
  'Microsoft Office Home 2024','Microsoft Office Home & Business 2024',
  'Visio Standard 2024','Visio Professional 2024',
  'Project Standard 2024','Project Professional 2024',
  'Microsoft Office 365 Personal','Microsoft Office 365 Family'
];
const expectedImages=[
  '/wp-content/uploads/2026/08/24-7-icon-Photoroom.png.png',
  '/wp-content/uploads/2026/08/broken-wifi-icon-Photoroom-scaled-1.png',
  '/wp-content/uploads/2026/08/VAt-icon-Photoroom.png.png',
  '/wp-content/uploads/2026/08/9512709.png.png',
  '/wp-content/uploads/2026/08/secu-icon-Photoroom.png.png',
  '/wp-content/uploads/2026/08/24-7-icon-Photoroom.png.png',
];
await mkdir(OUTPUT,{recursive:true});
const report={stage:'MICROSOFT_LICENSES_STAGE4',started_at:new Date().toISOString(),urls:ROUTES,checks:[],surfaces:[],screenshots:[],errors:[]};
let fails=0;
function check(label,ok,expected,actual){
  report.checks.push({label,result:ok?'PASS':'FAIL',expected,actual});
  console.log('STAGE4_CHECK '+(ok?'PASS ':'FAIL ')+label+' expected='+JSON.stringify(expected)+' actual='+JSON.stringify(actual));
  if(!ok)fails++;
}
const norm=x=>String(x??'').replace(/\s+/gu,' ').trim();
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const vietnamese=/[ÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴĐàáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/u;

async function capture(browser,locale,device){
 const context=await browser.newContext({viewport:VIEWPORTS[device],deviceScaleFactor:1});
 const page=await context.newPage();
 const url=BASE+ROUTES[locale];
 try{
  const response=await page.goto(url,{waitUntil:'domcontentloaded',timeout:65000});
  await page.locator('main .article-content').first().waitFor({timeout:30000});
  await page.waitForTimeout(650);
  await page.evaluate(()=>{for(const img of document.querySelectorAll('main img'))img.loading='eager';});
  await page.waitForTimeout(1000);
  const s=await page.evaluate(()=>{
   const norm=x=>String(x??'').replace(/\s+/gu,' ').trim();
   const main=document.querySelector('main .article-content');
   if(!main) throw new Error('ARTICLE_CONTENT_MISSING');
   const imgs=[...main.querySelectorAll('img')].map(x=>({
     path: new URL(x.currentSrc||x.getAttribute('src')||'',location.href).pathname,
     src: x.currentSrc||x.getAttribute('src')||'', complete:x.complete, naturalWidth:x.naturalWidth, alt:x.getAttribute('alt')||''
   }));
   const links=[...main.querySelectorAll('a[href]')].map(x=>({href:x.getAttribute('href')||'',text:norm(x.innerText||x.textContent)}));
   const langLinks=[...document.querySelectorAll('a.btn-lang-switch[data-lang]')].map(x=>({locale:x.getAttribute('data-lang'),href:x.getAttribute('href')||''}));
   return {
     htmlLang:document.documentElement.lang,documentTitle:document.title,
     h1:norm(document.querySelector('main h1')?.textContent),
     headings:[...main.querySelectorAll('h2,h3,h4')].map(x=>norm(x.textContent)),
     text:norm(main.innerText),
     imgs,links,langLinks,
     faqEnMention:document.documentElement.outerHTML.includes('banquyenmicrosoft_00_en'),
     faqViMention:document.documentElement.outerHTML.includes('banquyenmicrosoft_00'),
     canonical:document.querySelector('link[rel="canonical"]')?.href||'',
     scrollWidth:document.documentElement.scrollWidth,clientWidth:document.documentElement.clientWidth,
   };
  });
  s.locale=locale;s.viewport=device;s.http=response?.status();s.url=page.url();
  const file=path.join(OUTPUT,locale+'-'+device+'.jpg');
  try{await page.screenshot({path:file,type:'jpeg',quality:55,fullPage:true,timeout:45000});report.screenshots.push(file);}
  catch(err){check(locale+'_'+device+'_screenshot',false,'screenshot saved',String(err).slice(0,200));}
  report.surfaces.push({...s,text:s.text.slice(0,12000)});
  console.log('STAGE4_SURFACE '+JSON.stringify({locale,device,http:s.http,lang:s.htmlLang,h1:s.h1,headings:s.headings.length,images:s.imgs.length,links:s.links.length,width:s.clientWidth,scrollWidth:s.scrollWidth}));
  console.log('STAGE4_IMAGES '+JSON.stringify({locale,device,images:s.imgs.map(x=>({path:x.path,src:x.src,loaded:x.complete&&x.naturalWidth>0}))}));
  console.log('STAGE4_FAQ_DIAG '+JSON.stringify({locale,device,containsFaqEn:s.faqEnMention,containsFaqVi:s.faqViMention,headings:s.headings.slice(-8),faqText:s.text.slice(-1800)}));
  return s;
 }finally{await context.close();}
}
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
try{
 const snapshots={};
 for(const device of Object.keys(VIEWPORTS)){
  snapshots[device]={};
  for(const locale of ['vi','en']){
   try{snapshots[device][locale]=await capture(browser,locale,device);}
   catch(err){const error=String(err?.stack||err).slice(0,500);report.errors.push({device,locale,error});check(locale+'_'+device+'_navigation',false,'accessible page',error);}
  }
 }
 for(const device of Object.keys(VIEWPORTS)){
  const vi=snapshots[device]?.vi,en=snapshots[device]?.en;
  if(!vi||!en) continue;
  const prefix=device+'_';
  check(prefix+'http_vi',vi.http===200,200,vi.http);
  check(prefix+'http_en',en.http===200,200,en.http);
  check(prefix+'lang_vi',vi.htmlLang==='vi','vi',vi.htmlLang);
  check(prefix+'lang_en',en.htmlLang==='en','en',en.htmlLang);
  check(prefix+'en_english_hero',en.text.includes('Buy Once')&&en.text.includes('Perpetual Microsoft Licenses'),'Buy Once + Perpetual Microsoft Licenses',en.text.slice(0,220));
  const enClean=en.text.replace(/\b\d[\d.,\s]*đ(?:\/device|\/year)?/gu,'');
  check(prefix+'en_no_vietnamese',!vietnamese.test(enClean),false,(enClean.match(vietnamese)||[])[0]||null);
  for(const title of products)check(prefix+'product_'+title,en.text.toLowerCase().includes(title.toLowerCase()),title,en.text.toLowerCase().includes(title.toLowerCase()));
  for(const price of prices){
   check(prefix+'vi_price_'+price,vi.text.includes(price),price,vi.text.includes(price));
   check(prefix+'en_price_'+price,en.text.includes(price),price,en.text.includes(price));
  }
  const imageVi=vi.imgs.map(x=>x.path);
  const imageEn=en.imgs.map(x=>x.path);
  // Astro serves the same WordPress media as responsive optimized /images/pages/*-NNNw.webp.
  // Check original asset identity in order; Stage 3 separately verified exact CMS URLs.
  const expectedAssetNames=[
    '24-7-icon-Photoroom.png',
    'broken-wifi-icon-Photoroom-scaled-1',
    'VAt-icon-Photoroom.png',
    '9512709.png',
    'secu-icon-Photoroom.png',
    '24-7-icon-Photoroom.png',
  ];
  const actualAssetNames=imageVi.map(p=>p.split('/').pop()?.replace(/-\d+w\.webp$/u,'')??'');
  check(prefix+'vi_six_original_images',
    imageVi.length===6&&imageVi.every(x=>x.startsWith('/images/pages/'))&&eq(actualAssetNames,expectedAssetNames),
    expectedAssetNames,actualAssetNames);
  check(prefix+'en_image_inheritance',imageEn.length===6&&eq(imageEn,imageVi),imageVi,imageEn);
  const badImages=en.imgs.filter(x=>!x.complete||x.naturalWidth===0);
  check(prefix+'en_images_loaded',badImages.length===0,[],badImages);
  const enCta=en.links.filter(x=>/(^|\/)contact\/?(?:[?#].*)?$/iu.test(x.href));
  check(prefix+'en_11_cta',enCta.length===11,11,enCta.length);
  check(prefix+'en_no_vi_contact',!en.links.some(x=>x.href.includes('lien-he')),false,en.links.filter(x=>x.href.includes('lien-he')));
  const faqQuestions=[
    'Can perpetual licenses be reinstalled?',
    'Are discounts available for multiple computers?',
    'Are Office 2019 and 2021 still supported?',
    'Can ESC.vn issue VAT invoices?',
    'How soon will I receive my license after payment?',
  ];
  const faqMissing=faqQuestions.filter(q=>!en.text.includes(q));
  check(prefix+'en_faq_five_questions',en.headings.includes('FAQ — MICROSOFT LICENSES')&&faqMissing.length===0,faqQuestions,faqMissing);
  check(prefix+'en_lang_switch_to_vi',en.langLinks.some(x=>x.locale==='vi'&&x.href.includes('ban-quyen-microsoft')),true,en.langLinks);
  check(prefix+'vi_lang_switch_to_en',vi.langLinks.some(x=>x.locale==='en'&&x.href.includes('microsoft-licenses')),true,vi.langLinks);
  check(prefix+'en_canonical',en.canonical.includes('/microsoft-licenses'),'/microsoft-licenses',en.canonical);
  if(device==='mobile'){
   check(prefix+'en_no_horizontal_overflow',en.scrollWidth<=en.clientWidth+6,'<= '+(en.clientWidth+6),en.scrollWidth);
   check(prefix+'vi_no_horizontal_overflow',vi.scrollWidth<=vi.clientWidth+6,'<= '+(vi.clientWidth+6),vi.scrollWidth);
  }
 }
} finally {
 await browser.close();
 report.completed_at=new Date().toISOString();
 report.status=fails?'QA_FAILED':'QA_PASS';
 report.fail_count=fails;
 await writeFile(path.join(OUTPUT,'report.json'),JSON.stringify(report,null,2),'utf8');
 console.log('MICROSOFT_LICENSES_STAGE4_'+(fails?'QA_FAILED':'QA_PASS')+' checks='+report.checks.length+' failures='+fails);
}
if(fails)process.exitCode=1;
