#!/usr/bin/env node
// ESC Microsoft Licenses VI -> EN: production inventory only; no site writes.
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const output = path.resolve('artifacts/microsoft-licenses-stage1');
await mkdir(output, {recursive: true});
const urls = { vi: 'https://esc.vn/ban-quyen-microsoft', en: 'https://esc.vn/microsoft-licenses' };
const result = {generated_at: new Date().toISOString(),mode:'READ_ONLY', pages:{}, problems:[]};
const norm = s => String(s ?? '').replace(/\s+/gu,' ').trim();
const browser = await chromium.launch({headless:true,args:['--no-sandbox']});
try {
  for(const [locale,url] of Object.entries(urls)){
    const context=await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:1});
    const page=await context.newPage();
    try {
      const response=await page.goto(url,{waitUntil:'domcontentloaded',timeout:65000});
      await page.locator('main').first().waitFor({timeout:30000});
      await page.waitForTimeout(1400);
      const info=await page.evaluate(() => {
        const norm=s=>String(s??'').replace(/\s+/gu,' ').trim();
        const root=document.querySelector('main .article-content')||document.querySelector('main');
        if(!root) throw new Error('MAIN_NOT_FOUND');
        const heads=[...root.querySelectorAll('h2')];
        const sec=heads.map((h,i)=>{
          const range=document.createRange();
          range.setStartAfter(h);
          if(heads[i+1]) range.setEndBefore(heads[i+1]);
          else range.setEndAfter(root.lastChild||root);
          const text=norm(range.toString());
          const names=[...root.querySelectorAll('h3,h4,h5')].filter(x=>range.intersectsNode(x)).map(x=>norm(x.textContent));
          const imgs=[...root.querySelectorAll('img')].filter(x=>range.intersectsNode(x)).map(x=>({src:x.getAttribute('src')||'',alt:x.getAttribute('alt')||''}));
          const links=[...root.querySelectorAll('a[href]')].filter(x=>range.intersectsNode(x)).map(x=>({text:norm(x.textContent),href:x.getAttribute('href')||''}));
          return {title:norm(h.textContent),subheadings:names,prices:[...text.matchAll(/\b\d{1,3}(?:[.,]\d{3})+\s*[đ₫]/gu)].map(m=>m[0]),links,images:imgs,text_preview:text.slice(0,2500),text_length:text.length};
        });
        const txt=norm(root.innerText);
        const images=[...root.querySelectorAll('img')].map(x=>({src:x.getAttribute('src')||'',srcset:x.getAttribute('srcset')||'',alt:x.getAttribute('alt')||'',naturalWidth:x.naturalWidth,naturalHeight:x.naturalHeight}));
        const links=[...root.querySelectorAll('a[href]')].map(x=>({text:norm(x.innerText||x.textContent),href:x.getAttribute('href')||'',target:x.getAttribute('target')||'',memberId:x.getAttribute('data-esc-member-id')||''}));
        return {lang:document.documentElement.lang,h1:norm(document.querySelector('main h1')?.textContent),title:document.title,description:document.querySelector('meta[name="description"]')?.content||'',canonical:document.querySelector('link[rel="canonical"]')?.href||'',sections:sec,images,links,all_headings:[...root.querySelectorAll('h1,h2,h3,h4')].map(x=>x.tagName+': '+norm(x.textContent)),lines:String(root.innerText).split(/\n+/gu).map(norm).filter(Boolean),content_text:txt,language_links:[...document.querySelectorAll('a.btn-lang-switch[data-lang]')].map(x=>({lang:x.getAttribute('data-lang'),href:x.getAttribute('href')})),overflow:document.documentElement.scrollWidth>document.documentElement.clientWidth};
      });
      info.text_sha256=crypto.createHash('sha256').update(info.content_text).digest('hex');
      delete info.content_text;
      info.http_status=response?.status();
      info.final_url=page.url();
      result.pages[locale]=info;
      console.log('PAGE_'+locale.toUpperCase()+' '+JSON.stringify({http:info.http_status,lang:info.lang,h1:info.h1,sections:info.sections.length,images:info.images.length,links:info.links.length}));
      for (const sec of info.sections) console.log('SECTION_'+locale.toUpperCase()+' '+JSON.stringify({title:sec.title,subheadings:sec.subheadings,prices:sec.prices,links:sec.links.length,images:sec.images.length}));
      console.log('IMAGES_'+locale.toUpperCase()+' '+JSON.stringify(info.images));
      console.log('CTA_'+locale.toUpperCase()+' '+JSON.stringify(info.links.filter(x=>/đăng ký|liên hệ|register|contact|consult/iu.test(x.text))));
      try {await page.screenshot({path:path.join(output,locale+'-desktop.jpg'),type:'jpeg',quality:60,fullPage:true,timeout:45000});}
      catch(e){result.problems.push('SCREENSHOT_'+locale+'_DESKTOP: '+String(e).slice(0,160));}
    } catch(e){
      result.problems.push('PAGE_'+locale+'_FAILED: '+String(e).slice(0,300));
      console.log('PAGE_'+locale+'_ERROR '+String(e).slice(0,240));
    } finally { await context.close(); }
    const mobileContext=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:1});
    const mobile=await mobileContext.newPage();
    try{
      await mobile.goto(url,{waitUntil:'domcontentloaded',timeout:65000});
      await mobile.locator('main').first().waitFor({timeout:25000});
      const shape=await mobile.evaluate(()=>({viewport:document.documentElement.clientWidth,documentWidth:document.documentElement.scrollWidth,images:[...document.querySelectorAll('main img')].map(x=>x.getAttribute('src')||'')}));
      if(result.pages[locale])result.pages[locale].mobile=shape;
      await mobile.screenshot({path:path.join(output,locale+'-mobile-top.jpg'),type:'jpeg',quality:65,fullPage:false,timeout:18000});
      console.log('MOBILE_'+locale.toUpperCase()+' '+JSON.stringify({viewport:shape.viewport,documentWidth:shape.documentWidth,imageCount:shape.images.length}));
    }catch(e){result.problems.push('MOBILE_'+locale+'_FAILED: '+String(e).slice(0,180));}
    finally{await mobileContext.close();}
  }
  if(result.pages.vi && result.pages.en) {
    result.comparison={sections_vi:result.pages.vi.sections.map(x=>x.title),sections_en:result.pages.en.sections.map(x=>x.title),same_images:JSON.stringify(result.pages.vi.images.map(x=>x.src))===JSON.stringify(result.pages.en.images.map(x=>x.src)),vi_prices:result.pages.vi.sections.map(x=>({title:x.title,prices:x.prices})),en_prices:result.pages.en.sections.map(x=>({title:x.title,prices:x.prices}))};
    console.log('PARITY '+JSON.stringify({image_match:result.comparison.same_images,vi_image_count:result.pages.vi.images.length,en_image_count:result.pages.en.images.length,vi_sections:result.comparison.sections_vi,en_sections:result.comparison.sections_en}));
  }
} finally {
  await browser.close();
  await writeFile(path.join(output,'public.json'),JSON.stringify(result,null,2),'utf8');
  console.log('PUBLIC_AUDIT_DONE problems='+result.problems.length);
}
