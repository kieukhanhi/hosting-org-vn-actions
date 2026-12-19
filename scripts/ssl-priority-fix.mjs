import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
const plan=[
  {
    "id": 760,
    "slug": "geotrust-true-businessid",
    "title": "GeoTrust True BusinessID",
    "prices": {
      "price_register": 4310000,
      "price_renew": 4310000,
      "price_register_sale": 2890000,
      "price_renew_sale": 2890000,
      "coupon_dktm": [],
      "variations": []
    },
    "before": {
      "content": "Phí cài đặt: miễn phí - Xác thực: qua tên miền - Số domain được bảo mật: 1 - Hiển thị trên trình duyệt: khóa bảo mật - Con dấu chứng nhận trên website: logo hãng - Chính sách bảo hiểm: 250.000 $ - Độ bảo mật: cơ bản - Độ dài khóa: lên tới 2048bit/SHA256 - Độ mạnh mã hóa: lên tới 256 bit - Có www và không có www: có, miễn phí cả hai - Phù hợp với website quy mô nhỏ",
      "excerpt": "Xác thực: tên miền <br /><br />Số domain được bảo mật: tất cả tên miền phụ <br /><br />Hiển thị trên trình duyệt: khóa bảo mật <br /><br />Độ bảo mật: cơ bản"
    },
    "after": {
      "content": "Phí cài đặt: miễn phí - Xác thực: quyền kiểm soát tên miền và tổ chức (OV) - Số domain được bảo mật: 1 (không bao gồm Wildcard) - Hiển thị trên trình duyệt: khóa bảo mật - Con dấu chứng nhận trên website: logo hãng - Chính sách bảo hiểm: 250.000 $ - Độ bảo mật: cơ bản - Độ dài khóa: lên tới 2048bit/SHA256 - Độ mạnh mã hóa: lên tới 256 bit - Có www và không có www: có, miễn phí cả hai - Phù hợp với website quy mô nhỏ",
      "excerpt": "Xác thực: tên miền và tổ chức (OV) <br /><br />Số domain được bảo mật: 1 <br /><br />Hiển thị trên trình duyệt: khóa bảo mật <br /><br />Độ bảo mật: cơ bản"
    }
  },
  {
    "id": 759,
    "slug": "geotrust-true-businessid-wildcard",
    "title": "GeoTrust True BusinessID Wildcard",
    "prices": {
      "price_register": 16450000,
      "price_renew": 16450000,
      "price_register_sale": 11950000,
      "price_renew_sale": 11950000,
      "coupon_dktm": [],
      "variations": []
    },
    "before": {
      "content": "Phí cài đặt: miễn phí - Xác thực: qua tên miền - Số domain được bảo mật: tất cả tên miền phụ - Hiển thị trên trình duyệt: khóa bảo mật - Con dấu chứng nhận trên website: logo hãng - Chính sách bảo hiểm: 1.250.000 $ - Độ bảo mật: cơ bản - Độ dài khóa: lên tới 2048bit/SHA256 - Độ mạnh mã hóa: lên tới 256 bit - Có www và không có www: có, miễn phí cả hai - Phù hợp với website quy mô vừa và nhỏ",
      "excerpt": "Xác thực: tên miền <br /><br />Số domain được bảo mật: tất cả tên miền phụ <br /><br />Hiển thị trên trình duyệt: khóa bảo mật <br /><br />Độ bảo mật: cơ bản"
    },
    "after": {
      "content": "Phí cài đặt: miễn phí - Xác thực: quyền kiểm soát tên miền và tổ chức (OV) - Số domain được bảo mật: Không giới hạn tên miền phụ cùng một cấp; tên miền gốc chỉ được bảo vệ nếu có trong SAN - Hiển thị trên trình duyệt: khóa bảo mật - Con dấu chứng nhận trên website: logo hãng - Chính sách bảo hiểm: 1.250.000 $ - Độ bảo mật: cơ bản - Độ dài khóa: lên tới 2048bit/SHA256 - Độ mạnh mã hóa: lên tới 256 bit - Có www và không có www: có, miễn phí cả hai - Phù hợp với website quy mô vừa và nhỏ",
      "excerpt": "Xác thực: tên miền và tổ chức (OV) <br /><br />Số domain được bảo mật: Không giới hạn tên miền phụ cùng một cấp <br /><br />Hiển thị trên trình duyệt: khóa bảo mật <br /><br />Độ bảo mật: cơ bản"
    }
  },
  {
    "id": 762,
    "slug": "geotrust-rapidssl-wildcard",
    "title": "GeoTrust RapidSSL Wildcard",
    "prices": {
      "price_register": 4990000,
      "price_renew": 4990000,
      "price_register_sale": 2790000,
      "price_renew_sale": 2790000,
      "coupon_dktm": [],
      "variations": []
    },
    "before": {
      "content": "Phí cài đặt: miễn phí - Xác thực: qua tên miền - Số domain được bảo mật: tất cả tên miền phụ - Hiển thị trên trình duyệt: khóa bảo mật - Con dấu chứng nhận trên website: logo hãng - Chính sách bảo hiểm: 10.000 $ - Độ bảo mật: cơ bản - Độ dài khóa: lên tới 2048bit/SHA256 - Độ mạnh mã hóa: lên tới 256 bit - Có www và không có www: có, miễn phí cả hai - Phù hợp với website quy mô nhỏ có nhiều tên miền phụ",
      "excerpt": "Xác thực: tên miền <br /><br />Số domain được bảo mật: 1 <br /><br />Hiển thị trên trình duyệt: khóa bảo mật <br /><br />Độ bảo mật: cơ bản"
    },
    "after": {
      "content": "Phí cài đặt: miễn phí - Xác thực: qua tên miền - Số domain được bảo mật: Không giới hạn tên miền phụ cùng một cấp; tên miền gốc chỉ được bảo vệ nếu có trong SAN - Hiển thị trên trình duyệt: khóa bảo mật - Con dấu chứng nhận trên website: logo hãng - Chính sách bảo hiểm: 10.000 $ - Độ bảo mật: cơ bản - Độ dài khóa: lên tới 2048bit/SHA256 - Độ mạnh mã hóa: lên tới 256 bit - Có www và không có www: có, miễn phí cả hai - Phù hợp với website quy mô nhỏ có nhiều tên miền phụ",
      "excerpt": "Xác thực: tên miền <br /><br />Số domain được bảo mật: Không giới hạn tên miền phụ cùng một cấp <br /><br />Hiển thị trên trình duyệt: khóa bảo mật <br /><br />Độ bảo mật: cơ bản"
    }
  },
  {
    "id": 945,
    "slug": "sectigo-positivessl-multi-domain-dv",
    "title": "Sectigo PositiveSSL Multi-Domain DV",
    "prices": {
      "price_register": 1150000,
      "price_renew": 1150000,
      "price_register_sale": 1150000,
      "price_renew_sale": 1150000,
      "coupon_dktm": [],
      "variations": []
    },
    "before": {
      "content": "Phí cài đặt: miễn phí - Xác thực: qua tên miền - Số domain được bảo mật: &lt;=3 - Thời gian phát hành: 3-5 phút - Hiển thị trên trình duyệt: khóa bảo mật - Con dấu chứng nhận trên website: logo hãng - Chính sách bảo hiểm: 10.000 $ - Độ bảo mật: cơ bản - Độ dài khóa: lên tới 2048bit/SHA256 - Độ mạnh mã hóa: lên tới 256 bit - Có www và không có www: có, miễn phí cả hai - Phù hợp với website quy mô nhỏ",
      "excerpt": "Xác thực: tên miền <br /><br />Số domain được bảo mật: &lt;=3 <br /><br />Hiển thị trên trình duyệt: Khóa bảo mật + Tên doanh nghiệp trên khóa <br /><br />Độ bảo mật: cơ bản"
    },
    "after": {
      "content": "Phí cài đặt: miễn phí - Xác thực: qua tên miền - Số domain được bảo mật: 3 - Thời gian phát hành: 3-5 phút - Hiển thị trên trình duyệt: khóa bảo mật - Con dấu chứng nhận trên website: logo hãng - Chính sách bảo hiểm: 10.000 $ - Độ bảo mật: cơ bản - Độ dài khóa: lên tới 2048bit/SHA256 - Độ mạnh mã hóa: lên tới 256 bit - Có www và không có www: có, miễn phí cả hai - Phù hợp với website quy mô nhỏ",
      "excerpt": "Xác thực: tên miền <br /><br />Số domain được bảo mật: 3 <br /><br />Hiển thị trên trình duyệt: khóa bảo mật <br /><br />Độ bảo mật: cơ bản"
    }
  },
  {
    "id": 950,
    "slug": "sectigo-multi-domain-ssl-ov",
    "title": "Sectigo Multi-Domain SSL OV",
    "prices": {
      "price_register": 3220000,
      "price_renew": 3220000,
      "price_register_sale": 3220000,
      "price_renew_sale": 3220000,
      "coupon_dktm": [],
      "variations": []
    },
    "before": {
      "content": "Phí cài đặt: miễn phí - Xác thực: qua tên miền và thông tin doanh nghiệp nâng cao - Số domain được bảo mật: &lt;=3 - Thời gian phát hành: 1-3 ngày - Hiển thị trên trình duyệt: khóa bảo mật - Con dấu chứng nhận trên website: logo hãng - Chính sách bảo hiểm: 250.000 $ - Độ bảo mật: cao - Độ dài khóa: lên tới 2048bit/SHA256 - Độ mạnh mã hóa: lên tới 256 bit - Có www và không có www: có, miễn phí cả hai - Phù hợp với website quy mô vừa và nhỏ",
      "excerpt": "Xác thực: tên miền và thông tin doanh nghiệp nâng cao <br /><br />Số domain được bảo mật: &lt;=3 <br /><br />Hiển thị trên trình duyệt: khóa bảo mật <br /><br />Độ bảo mật: cao"
    },
    "after": {
      "content": "Phí cài đặt: miễn phí - Xác thực: qua tên miền và thông tin doanh nghiệp nâng cao - Số domain được bảo mật: 3 - Thời gian phát hành: 1-3 ngày - Hiển thị trên trình duyệt: khóa bảo mật - Con dấu chứng nhận trên website: logo hãng - Chính sách bảo hiểm: 250.000 $ - Độ bảo mật: cao - Độ dài khóa: lên tới 2048bit/SHA256 - Độ mạnh mã hóa: lên tới 256 bit - Có www và không có www: có, miễn phí cả hai - Phù hợp với website quy mô vừa và nhỏ",
      "excerpt": "Xác thực: tên miền và thông tin doanh nghiệp nâng cao <br /><br />Số domain được bảo mật: 3 <br /><br />Hiển thị trên trình duyệt: khóa bảo mật <br /><br />Độ bảo mật: cao"
    }
  }
];
const host='https://admin.esc.vn',pub='https://esc.vn',dir='ssl-priority-evidence';
const mode=process.argv[2];
mkdirSync(dir,{recursive:true});
const save=(name,data)=>writeFileSync(dir+'/'+name+'.json',JSON.stringify(data,null,2));
const load=name=>JSON.parse(readFileSync(dir+'/'+name+'.json','utf8'));
const trim=s=>String(s??'').replace(/\s+/g,' ').trim();
const norm=s=>trim(s).toLocaleLowerCase('vi');
const browser=await chromium.launch();
const ctx=await browser.newContext({viewport:{width:1440,height:1000}});
const page=await ctx.newPage();
const checks=plan.map(p=>({id:p.id,slug:p.slug,title:p.title,price:new Intl.NumberFormat('vi-VN').format(p.prices.price_register_sale)}));
const endpoint=p=>host+'/wp-json/wp/v2/product/'+p.id;
const content=x=>({content:x.content?.raw,excerpt:x.excerpt?.raw});
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const protectedFields=x=>Object.fromEntries(Object.entries(x).filter(([k])=>!['content','excerpt','modified','modified_gmt','yoast_head','yoast_head_json','_links','class_list'].includes(k)));
async function auth(){
 assert.ok(process.env.WP_ADMIN_URL&&process.env.WP_ADMIN_USERNAME&&process.env.WP_ADMIN_PASSWORD,'Missing configured credentials');
 assert.equal(new URL(process.env.WP_ADMIN_URL).origin,host);
 await page.goto(host+'/wp-admin/',{waitUntil:'domcontentloaded',timeout:60000});
 if(await page.locator('#user_login').isVisible()){
  await page.locator('#user_login').fill(process.env.WP_ADMIN_USERNAME);
  await page.locator('#user_pass').fill(process.env.WP_ADMIN_PASSWORD);
  const m=(await page.locator('body').innerText()).match(/(\d+)\s*([+\-x×*])\s*(\d+)\s*(?:=|\?)/i);
  if(m){const a=m[2]==='+'?+m[1]+ +m[3]:m[2]==='-'?+m[1]-m[3]:+m[1]*+m[3];const f=page.locator('#loginform input[name*="captcha" i],#loginform input[id*="captcha" i],#loginform input[type="number"]').first();assert.ok(await f.count());await f.fill(String(a));}
  await Promise.all([page.waitForURL(u=>u.pathname.includes('/wp-admin'),{timeout:30000}),page.locator('#wp-submit').click()]);
 }
 assert.ok(page.url().startsWith(host+'/wp-admin/'),'Auth failed');
 const n=await ctx.request.get(host+'/wp-admin/admin-ajax.php?action=rest-nonce',{timeout:20000});
 const nonce=(await n.text()).trim();assert.ok(n.ok()&&/^[a-z0-9]{10}$/i.test(nonce),'Missing nonce');
 return {'X-WP-Nonce':nonce};
}
let headers;
async function get(p){
 const r=await ctx.request.get(endpoint(p)+'?context=edit',{headers,timeout:20000});
 assert.equal(r.status(),200,'Read '+p.id);
 const x=await r.json();assert.equal(x.id,p.id);assert.equal(x.slug,p.slug);assert.equal(x.status,'publish');assert.equal(x.title?.raw,p.title);
 assert.ok(eq(x.prices,p.prices),'Price baseline differs '+p.id);
 return x;
}
async function post(p,data){
 const r=await ctx.request.post(endpoint(p)+'?context=edit',{headers,data,timeout:25000});
 assert.equal(r.status(),200,'Update '+p.id+' HTTP '+r.status());
}
async function capture(p,width,phase){
 const tab=await ctx.newPage();
 try{
  await tab.setViewportSize({width,height:1000});
  const url=pub+'/san-pham/'+p.slug;
  const r=await tab.goto(url,{waitUntil:'domcontentloaded',timeout:45000});
  assert.equal(r.status(),200,'Public URL '+p.id);assert.equal(new URL(tab.url()).pathname,'/san-pham/'+p.slug);
  await tab.getByText(p.title,{exact:true}).first().waitFor({timeout:15000});
  const result=await tab.evaluate(({price,title})=>{
    const text=document.body.innerText;
    const h=[...document.querySelectorAll('h1,h2,h3')].map(x=>x.textContent.trim());
    return {pathname:location.pathname,heading:h.includes(title),price:text.includes(price),title:document.title,canonical:document.querySelector('link[rel=canonical]')?.href||'',overflow:document.documentElement.scrollWidth>innerWidth+2,text,images:[...document.querySelectorAll('main img')].map(x=>x.getAttribute('alt')||'')};
  },{price:new Intl.NumberFormat('vi-VN').format(p.prices.price_register_sale),title:p.title});
  assert.ok(result.heading&&result.price,'Public heading/price mismatch '+p.id);
  if(phase==='after'){
   const detail=norm(result.text).split('sản phẩm tương tự')[0];
   const expected=p.id===760?'số domain được bảo mật: 1 (không bao gồm wildcard)':[759,762].includes(p.id)?'không giới hạn tên miền phụ cùng một cấp':'số domain được bảo mật: 3';
   assert.ok(detail.includes(expected),'Public detail mismatch '+p.id);
   if([760,759].includes(p.id))assert.ok(detail.includes('tổ chức (ov)'),'Public OV mismatch '+p.id);
   const old=load('public-'+p.id+'-'+width);
   for(const k of ['pathname','heading','price','title','canonical'])assert.equal(result[k],old[k],'Protected public field '+k+' '+p.id);
   assert.ok(!result.overflow||old.overflow,'New horizontal overflow '+p.id);
  }
  await tab.screenshot({path:dir+'/'+phase+'-'+p.id+'-'+width+'.png',fullPage:true,timeout:20000});
  delete result.text;return result;
 }finally{await tab.close();}
}
async function categoryQA(){
 for(const [category,ids] of [['chung-chi-so-geotrust',[760,759,762]],['chung-chi-so-sectigo',[945,950]]]){
  for(const width of [1440,390]){
   const tab=await ctx.newPage();
   try{
    await tab.setViewportSize({width,height:1000});
    const r=await tab.goto(pub+'/'+category,{waitUntil:'domcontentloaded',timeout:45000});assert.equal(r.status(),200);
    for(const id of ids){
     const p=plan.find(x=>x.id===id);
     const expected=id===760?'số domain được bảo mật: 1':[759,762].includes(id)?'không giới hạn tên miền phụ cùng một cấp':'số domain được bảo mật: 3';
     const info=await tab.evaluate(({slug,expected,price,id})=>{
      const links=[...document.querySelectorAll('a[href]')].filter(a=>new URL(a.href,location.origin).pathname==='/san-pham/'+slug);
      for(const a of links){let el=a;for(let k=0;k<6&&el;k++,el=el.parentElement){const t=(el.innerText||'').replace(/\s+/g,' ').toLocaleLowerCase('vi');if(t.includes(expected)&&t.includes(price)&&t.includes('xác thực:')&&(![760,759].includes(id)||t.includes('tổ chức (ov)'))&&(id!==945||!t.includes('tên doanh nghiệp trên khóa'))){return true;}}}return false;
     },{slug:p.slug,expected,price:new Intl.NumberFormat('vi-VN').format(p.prices.price_register_sale),id});
     assert.ok(info,'Card QA failed '+category+' '+id+' '+width);
    }
    await tab.screenshot({path:dir+'/category-'+category+'-'+width+'.png',fullPage:true,timeout:20000});
   }finally{await tab.close();}
  }
 }
}
try{
 if(mode==='apply'){
  headers=await auth();
  const original=new Map();
  for(const p of plan){const x=await get(p);assert.ok(eq(content(x),p.before)||eq(content(x),p.after),'Content changed since approved preflight '+p.id);original.set(p.id,x);}
  save('backup',plan.map(p=>({id:p.id,slug:p.slug,prices:p.prices,...content(original.get(p.id))})));
  for(const p of plan)for(const width of [1440,390])save('public-'+p.id+'-'+width,await capture(p,width,'before'));
  const attempted=[],results=[];
  try{
   for(const p of plan){
    const x=await get(p),old=original.get(p.id);
    assert.ok(eq(content(x),content(old))&&eq(protectedFields(x),protectedFields(old)),'Concurrent product change '+p.id);
    if(eq(content(x),p.after)){results.push({id:p.id,status:'UNCHANGED'});continue;}
    attempted.push(p);
    await post(p,p.after);
    const after=await get(p);
    assert.ok(eq(content(after),p.after),'Content readback mismatch '+p.id);
    assert.ok(eq(protectedFields(after),protectedFields(old)),'Protected field changed '+p.id);
    results.push({id:p.id,status:'UPDATED',price:p.prices.price_register_sale});
    console.log('CMS_READBACK_PASS id='+p.id);
   }
   for(const p of plan){const x=await get(p);assert.ok(eq(content(x),p.after),'Final content mismatch '+p.id);assert.ok(eq(protectedFields(x),protectedFields(original.get(p.id))),'Final protected fields mismatch '+p.id);}
  }catch(e){
   const errors=[];
   for(const p of attempted.reverse())try{
    const x=await get(p);if(eq(content(x),p.before))continue;
    assert.ok(eq(content(x),p.after),'Unexpected concurrent content; do not overwrite '+p.id);
    await post(p,p.before);const restored=await get(p);assert.ok(eq(content(restored),p.before),'Rollback mismatch '+p.id);
   }catch(err){errors.push({id:p.id,error:String(err.message)});}
   save('rollback',{error:String(e.message),errors});throw Error('CMS batch failed: '+e.message+'; rollback errors='+errors.length);
  }
  save('result',results);console.log('CMS_PASS changed='+results.filter(x=>x.status==='UPDATED').length+' skipped_unchanged='+results.filter(x=>x.status==='UNCHANGED').length+' temporary_created=0 cleanup_remaining=0');
 }else if(mode==='qa'){
  for(const p of plan)for(const width of [1440,390])await capture(p,width,'after');
  await categoryQA();console.log('PUBLIC_QA_PASS products=5 categories=2 widths=1440,390');
 }else throw Error('Unknown mode');
}finally{await browser.close();}
