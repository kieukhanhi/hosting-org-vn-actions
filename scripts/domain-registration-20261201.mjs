import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
const slug='quy-trinh-dang-ky-ten-mien-vn-tu-a-z-huong-dan-chi-tiet-va-nhung-luu-y-phap-ly-quan-trong';
const host='https://admin.esc.vn', publicUrl='https://esc.vn/'+slug;
const imgPath="/wp-content/uploads/2026/12/quy-trinh-dang-ky-ten-mien-vn-5-buoc.webp";
const oldFig="<figure style=\"margin:24px 0;padding:16px;border:1px solid #dbe5ed;border-radius:10px;background:#f6f9fc\"><figcaption style=\"font-weight:700;color:#174c78;margin-bottom:12px\">Quy trình đăng ký tên miền .vn — 5 bước</figcaption><ol style=\"display:flex;flex-wrap:wrap;gap:10px;list-style:none;padding:0;margin:0\"><li style=\"flex:1 1 135px;min-width:0;padding:12px;border:1px solid #dbe5ed;border-radius:6px;background:#fff;overflow-wrap:anywhere\"><strong style=\"color:#174c78\">Bước 1</strong><p style=\"margin:6px 0 0\">Tra cứu tên miền muốn đăng ký</p></li><li style=\"flex:1 1 135px;min-width:0;padding:12px;border:1px solid #dbe5ed;border-radius:6px;background:#fff;overflow-wrap:anywhere\"><strong style=\"color:#174c78\">Bước 2</strong><p style=\"margin:6px 0 0\">Khai thông tin đúng chủ thể</p></li><li style=\"flex:1 1 135px;min-width:0;padding:12px;border:1px solid #dbe5ed;border-radius:6px;background:#fff;overflow-wrap:anywhere\"><strong style=\"color:#174c78\">Bước 3</strong><p style=\"margin:6px 0 0\">Hoàn tất xác thực và hồ sơ</p></li><li style=\"flex:1 1 135px;min-width:0;padding:12px;border:1px solid #dbe5ed;border-radius:6px;background:#fff;overflow-wrap:anywhere\"><strong style=\"color:#174c78\">Bước 4</strong><p style=\"margin:6px 0 0\">Kiểm tra chi phí và thanh toán</p></li><li style=\"flex:1 1 135px;min-width:0;padding:12px;border:1px solid #dbe5ed;border-radius:6px;background:#fff;overflow-wrap:anywhere\"><strong style=\"color:#174c78\">Bước 5</strong><p style=\"margin:6px 0 0\">Kiểm tra kết quả và cấu hình DNS</p></li></ol></figure>";
const newFig="<figure style=\"margin:24px 0\"><img src=\"/wp-content/uploads/2026/12/quy-trinh-dang-ky-ten-mien-vn-5-buoc.webp\" alt=\"Quy trình đăng ký tên miền .vn — 5 bước\" width=\"1672\" height=\"941\" style=\"display:block;width:100%;max-width:100%;height:auto\" loading=\"lazy\" decoding=\"async\"></figure>";
const dir='article-evidence';mkdirSync(dir,{recursive:true});
const mode=process.argv[2];
const browser=await chromium.launch();
const ctx=await browser.newContext({viewport:{width:1440,height:1000}});
const page=await ctx.newPage();
const api='/wp-json/wp/v2/posts';
const save=(name,data)=>writeFileSync(dir+'/'+name,JSON.stringify(data,null,2));
const load=name=>JSON.parse(readFileSync(dir+'/'+name,'utf8'));
const check=async(r,label)=>{assert.ok(r.ok(),label+' HTTP '+r.status());return r.json();};
const normalize=s=>String(s||'').replace(/\s+/g,' ').trim();
async function publicRead(p){
 const response=await p.goto(publicUrl,{waitUntil:'domcontentloaded',timeout:60000});
 assert.equal(response.status(),200,'public URL status');
 return p.evaluate(()=>({url:location.origin+location.pathname,title:document.title,h1:document.querySelector('h1')?.textContent?.trim(),description:document.querySelector('meta[name="description"]')?.content||'',canonical:document.querySelector('link[rel="canonical"]')?.href||'',ogImage:document.querySelector('meta[property="og:image"]')?.content||''}));
}
async function auth(){
 assert.ok(process.env.WP_ADMIN_URL&&process.env.WP_ADMIN_USERNAME&&process.env.WP_ADMIN_PASSWORD,'Missing configured WP credentials');
 assert.equal(new URL(process.env.WP_ADMIN_URL).origin,host,'Wrong admin host');
 await page.goto(host+'/wp-admin/',{waitUntil:'domcontentloaded',timeout:60000});
 if(await page.locator('#user_login').isVisible()){
  await page.locator('#user_login').fill(process.env.WP_ADMIN_USERNAME);
  await page.locator('#user_pass').fill(process.env.WP_ADMIN_PASSWORD);
  const m=(await page.locator('body').innerText()).match(/(\d+)\s*([+\-x×*])\s*(\d+)\s*(?:=|\?)/i);
  if(m){const a=m[2]==='+'?+m[1]+ +m[3]:m[2]==='-'?+m[1]-m[3]:+m[1]*+m[3];const field=page.locator('#loginform input[name*="captcha" i],#loginform input[id*="captcha" i],#loginform input[type="number"]').first();assert.ok(await field.count(),'Unsupported login challenge');await field.fill(String(a));}
  await Promise.all([page.waitForURL(u=>u.pathname.includes('/wp-admin'),{timeout:30000}),page.locator('#wp-submit').click()]);
 }
 assert.ok(page.url().startsWith(host+'/wp-admin/'),'Auth failed');
 const n=await ctx.request.get(host+'/wp-admin/admin-ajax.php?action=rest-nonce');
 const nonce=(await n.text()).trim();assert.ok(n.ok()&&/^[a-z0-9]{10}$/i.test(nonce),'REST nonce unavailable');
 return {'X-WP-Nonce':nonce};
}
const protectedFields=p=>({id:p.id,slug:p.slug,type:p.type,status:p.status,title:p.title?.raw,featured_media:p.featured_media,excerpt:p.excerpt?.raw,date:p.date,author:p.author,categories:p.categories,tags:p.tags,acf:p.acf,meta:p.meta});
try{
 if(mode==='qa'){
  const baseline=load('public-before.json');
  const urls=[...new Set([...load('article-links.json')])];
  for(const width of [1440,390]){
   const p=await ctx.newPage();await p.setViewportSize({width,height:1000});
   const result=await publicRead(p);
   assert.deepEqual(result,baseline,'Public title/SEO/canonical/featured image changed');
   await p.getByText('Cập nhật ngày 01/12/2026',{exact:true}).waitFor({timeout:20000});
   const table=p.locator('table').filter({hasText:'Mẫu số 01a'});assert.equal(await table.count(),1);
   for(const value of ['Mẫu số 01a','Mẫu số 01b','Mẫu số 01c'])assert.ok(await table.getByText(value,{exact:true}).isVisible(),value);
   for(const s of ['1. Tra cứu tên miền muốn đăng ký','2. Khai thông tin đúng chủ thể','3. Hoàn tất xác thực và hồ sơ','4. Kiểm tra chi phí và thanh toán','5. Kiểm tra kết quả và cấu hình DNS'])assert.ok(await p.getByRole('heading',{name:s,exact:true}).isVisible(),s);
   assert.ok(await p.getByText('22/06/2026',{exact:true}).isVisible(),'eKYC date');
   const img=p.locator('img').filter({hasNotText:'placeholder'}).and(p.locator('img[src*="quy-trinh-dang-ky-ten-mien-vn-5-buoc.webp"],img[srcset*="quy-trinh-dang-ky-ten-mien-vn-5-buoc.webp"]'));
   assert.equal(await img.count(),1,'Expected exactly one process image');
   await img.scrollIntoViewIfNeeded();
   await img.evaluate(el=>el.decode());
   assert.ok(await img.evaluate(el=>el.complete&&el.naturalWidth>0&&el.getBoundingClientRect().width<=innerWidth),'Process image not loaded or overflow');
   assert.equal(await p.getByText('Quy trình đăng ký tên miền .vn — 5 bước',{exact:true}).count(),0,'Old diagram caption remains');
   for(const url of urls)assert.ok(await p.locator('a').evaluateAll((as,u)=>as.some(a=>a.href===u),url),'Missing link '+url);
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'Horizontal page overflow '+width);
   await p.screenshot({path:dir+'/public-'+width+'.png',fullPage:true});await p.close();console.log('PUBLIC_QA_PASS width='+width);
  }
  const report=[];for(const url of urls){try{const r=await ctx.request.get(url,{timeout:25000,maxRedirects:8});report.push({url,status:r.status(),final:r.url()});}catch(e){report.push({url,error:String(e.message).slice(0,150)});}}
  save('links.json',report);assert.ok(report.every(x=>x.status>=200&&x.status<400),'Some links could not be verified, see links.json');
  console.log('LINK_QA_PASS count='+report.length);
 }else{
  if(mode==='apply')save('public-before.json',await publicRead(page));
  const headers=await auth();
  const posts=await check(await ctx.request.get(host+api+'?context=edit&slug='+slug+'&per_page=10',{headers}),'Find target');
  assert.equal(posts.length,1,'Expected exactly one post');
  const post=posts[0];
  assert.equal(post.id,43889);assert.equal(post.slug,slug);assert.equal(post.status,'publish');assert.equal(post.type,'post');
  assert.match(post.title.raw,/Quy trình Đăng ký Tên miền .VN từ A-Z/i);
  const lang=post.acf?.product_lang;
  assert.equal(typeof lang==='string'?lang:lang?.value,'vi','Source locale not verified');
  assert.ok(post.content?.raw&&post.featured_media,'Missing original content or featured media');
  if(mode==='apply'){
   const old=post;
   const raw=post.content.raw;
   const count=(hay,needle)=>hay.split(needle).length-1;
   const source=await ctx.request.get(host+imgPath,{timeout:30000});
   assert.ok(source.ok(),'Uploaded image HTTP '+source.status());
   assert.match(source.headers()['content-type']||'',/^image\/webp/i,'Uploaded image type mismatch');
   const bytes=await source.body();
   assert.ok(bytes.length>12&&bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP','Invalid WebP bytes');
   const already=count(raw,newFig)===1&&count(raw,oldFig)===0;
   assert.ok(already||(count(raw,oldFig)===1&&count(raw,newFig)===0),'Original diagram mismatch; no write');
   const html=already?raw:raw.replace(oldFig,newFig);
   save('article-links.json',[...new Set([...html.matchAll(/href="([^"]+)"/g)].map(m=>m[1].replaceAll('&amp;','&')))]);
   console.log('WRITE_SCOPE post:'+post.id+' field:content; replace one figure only');
   if(already){console.log('CMS_PASS changed=0 skipped_unchanged=1 temporary_created=0 cleanup_remaining=0');}
   else{
    const endpoint=host+api+'/'+post.id;
    const update=await ctx.request.post(endpoint,{headers,data:{content:html}});
    await check(update,'Update target content');
    const after=await check(await ctx.request.get(endpoint+'?context=edit',{headers}),'Read after write');
    save('wp-after.json',{id:after.id,slug:after.slug,featured_media:after.featured_media,content_matches:after.content?.raw===html,protected_fields_match:JSON.stringify(protectedFields(after))===JSON.stringify(protectedFields(old))});
    try{
     assert.deepEqual(protectedFields(after),protectedFields(old),'Protected fields changed');
     assert.equal(after.content.raw,html,'Stored body mismatch');
    }catch(e){
     const rollback=await ctx.request.post(endpoint,{headers,data:{content:old.content.raw}});
     await check(rollback,'Rollback');
     const restored=await check(await ctx.request.get(endpoint+'?context=edit',{headers}),'Read rollback');
     assert.equal(restored.content.raw,old.content.raw,'Rollback body mismatch');
     throw e;
    }
    console.log('CMS_PASS id='+post.id+' changed=1 skipped_unchanged=0 temporary_created=0 cleanup_remaining=0');
   }
  }else throw Error('Unknown mode');
 }
}finally{await browser.close();}
