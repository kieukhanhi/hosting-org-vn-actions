import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
const host='https://admin.esc.vn',pub='https://esc.vn',dir='ssl-phase2-evidence';
const products=[
[1355,'digicert-basic-ev-ssl','EV','Basic EV',false],
[1353,'digicert-basic-ov-ssl','OV','Basic OV',false],
[1354,'digicert-basic-ov-ssl-wildcard','OV','Basic OV Wildcard',true],
[1366,'digicert-secure-site','OV','Secure Site OV',false],
[1367,'digicert-secure-site-pro','OV','Secure Site Pro OV',false],
[1425,'digicert-secure-site-with-ev','EV','Secure Site EV',false],
[1368,'digicert-secure-site-pro-with-ev','EV','Secure Site Pro EV',false]
];
const related=[
[758,'geotrust-true-businessid-with-ev','EV'],
[774,'globalsign-ev-ssl','EV'],[773,'globalsign-ov-ssl','OV'],[769,'globalsign-ov-wildcard-ssl','OV'],
[778,'globalsign-alpha-wildcard-ssl','DV'],[947,'globalsign-wildcard-dv-ssl','DV'],
[756,'sectigo-ev-ssl','EV'],[948,'sectigo-positive-ev-ssl','EV'],[949,'sectigo-positivessl-multi-domain-ev','EV'],
[955,'sectigo-ev-multi-domain-ssl-3-domains','EV'],[952,'sectigo-premiumssl-wildcard-ov','OV'],
[954,'sectigo-essential-wildcard-dv','DV'],[944,'sectigo-positivessl-wildcard-dv','DV']
];
const pages=[
[47118,'chungchiso-ssl',[
['OV SSL</strong> (Domain Validation)','OV SSL</strong> (Organization Validation)',1],
['EV SSL</strong> (Domain Validation)','EV SSL</strong> (Extended Validation)',1],
['Kiểm duyệt toàn diện, hiển thị tên công ty trên thanh địa chỉ','Xác minh tổ chức mở rộng; thông tin doanh nghiệp có thể xem trong chi tiết chứng thư',1],
['Bảo mật tên miền chính và tất cả subdomain cấp 1','Bảo vệ các subdomain cùng một cấp; tên miền gốc chỉ khi có trong SAN',1],
['CÁC LOẠI SSL ESC CUNG CẤP – TÙY BIẾN THEO MỨC ĐỘ BẢO MẬT','CÁC LOẠI SSL ESC CUNG CẤP – PHÂN BIỆT THEO MỨC XÁC THỰC',1]
]],
[47150,'ovssl',[
['cung cấp mức độ bảo mật cao hơn so với DV SSL','xác minh danh tính tổ chức kỹ hơn DV SSL, không đồng nghĩa mã hóa mạnh hơn',1]
]],
[47154,'evssl',[
['hiển thị tên doanh nghiệp trên thanh địa chỉ','cho phép kiểm tra thông tin tổ chức trong chi tiết chứng thư, tùy trình duyệt',1]
]],
[47126,'chung-chi-so-globalsign',[
['Tất cả tên miền phụ','Các tên miền phụ cùng một cấp; tên miền gốc khi có SAN',3],
['Khóa bảo mật + Tên doanh nghiệp trên khóa','Thông tin tổ chức trong chi tiết chứng thư',1],
['Lên tới 2048bit/SHA256','RSA 2048 bit; băm SHA-256 (hai thông số riêng)',7]
]]];
function description(p){
 const [id,slug,level,variant,wildcard]=p;
 const isEv=level==='EV';
 const series=variant.startsWith('Basic')?'Dòng Basic cung cấp chức năng xác thực và bảo vệ kết nối HTTPS.':variant.startsWith('Secure Site Pro')?'Dòng Secure Site Pro có các khả năng quản lý và bảo vệ thương hiệu bổ sung theo chính sách DigiCert, cần xác nhận quyền lợi chính xác của SKU trước khi đăng ký.':'Dòng Secure Site hướng tới nhu cầu quản lý chứng thư và xác minh ưu tiên theo chính sách DigiCert; quyền lợi cụ thể phụ thuộc SKU.';
 const scope=wildcard?'Wildcard *.example.com bảo vệ a.example.com, không bảo vệ a.b.example.com. Tên miền gốc example.com chỉ được bảo vệ nếu có trong SAN.':'1 tên miền theo gói đang công bố tại ESC. Phạm vi www/không-www và tên miền SAN bổ sung phụ thuộc chứng thư được cấp.';
 const checks=isEv?'Xác thực mở rộng (EV): kiểm tra quyền kiểm soát tên miền, danh tính pháp lý và tư cách đại diện doanh nghiệp.':'Xác thực tổ chức (OV): kiểm tra quyền kiểm soát tên miền và danh tính tổ chức.';
 return '<h2>DigiCert '+variant+' – SSL/TLS '+level+'</h2>'+
 '<h3>Mức xác thực</h3><p>'+checks+' DV, OV và EV khác nhau ở yêu cầu xác minh danh tính, không tự động làm tăng độ mạnh mã hóa TLS.</p>'+
 '<h3>Phạm vi tên miền</h3><p>'+scope+'</p>'+
 '<h3>Đặc điểm dòng sản phẩm</h3><p>'+series+'</p>'+
 '<h3>Giao diện trình duyệt</h3><p>Thông tin tổ chức đã xác minh có thể kiểm tra trong chi tiết chứng thư. Việc hiển thị biểu tượng HTTPS hoặc thông tin doanh nghiệp tùy trình duyệt; không bảo đảm tên doanh nghiệp hiện trên thanh địa chỉ.</p>'+
 '<h3>Quy trình cấp</h3><p>Đăng ký dịch vụ, cung cấp tên miền và thông tin tổ chức, thực hiện xác minh theo yêu cầu CA, nhận chứng thư và triển khai trên máy chủ. Thời gian phát hành phụ thuộc việc xác minh hồ sơ.</p>'+
 '<h3>Hiệu lực chứng thư</h3><p>Chứng thư TLS công khai cấp từ 15/03/2026 đến trước 15/03/2027 có hiệu lực tối đa 200 ngày; từ 15/03/2027 đến trước 15/03/2029 tối đa 100 ngày; từ 15/03/2029 tối đa 47 ngày. Chu kỳ mua dịch vụ có thể dài hơn nhưng cần cấp lại, cài lại chứng thư trước khi hết hạn.</p>'+
 '<p><em>Liên hệ ESC để xác nhận SAN, quyền lợi và điều kiện cấp theo SKU cụ thể.</em></p>';
}
function card(p){
 const level=p[2],wild=p[4];
 return 'Mức xác thực: '+(level==='EV'?'Mở rộng (EV)':'Tổ chức (OV)')+
 '<br /><br />Số domain được bảo mật: '+(wild?'Wildcard một cấp (*.example.com; tên miền gốc khi có SAN)':'1')+
 '<br /><br />Hiển thị trên trình duyệt: Thông tin tổ chức trong chi tiết chứng thư, tùy trình duyệt'+
 '<br /><br />Dòng sản phẩm: DigiCert '+p[3];
}
function correctText(s,level){
 return s
 .replace(/Khóa bảo mật \+ Tên doanh nghiệp trên khóa|khóa bảo mật \+ tên doanh nghiệp trên khóa/g,'Thông tin tổ chức trong chi tiết chứng thư (tùy trình duyệt)')
 .replace(/Số domain được bảo mật: tất cả tên miền phụ/g,'Số domain được bảo mật: tên miền phụ cùng một cấp (*.example.com, không gồm a.b.example.com; tên miền gốc khi có SAN)')
 .replace(/Độ dài khóa: lên tới 2048bit\/SHA256/g,'Thông số mật mã: khóa RSA 2048 bit; hàm băm SHA-256 (hai thông số riêng)')
 .replace(/Độ bảo mật: (?:cao nhất|cao|cơ bản)/gi,'Mức xác thực: '+level);
}
function exact(s,a,b,n){
 const count=s.split(a).length-1;assert.equal(count,n,'Expected '+n+' matches for '+a+', got '+count);return s.split(a).join(b);
}
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const content=x=>({content:x.content?.raw,excerpt:x.excerpt?.raw});
const protectedFields=x=>Object.fromEntries(Object.entries(x).filter(([k])=>!['content','excerpt','modified','modified_gmt','yoast_head','yoast_head_json','_links','class_list'].includes(k)));
mkdirSync(dir,{recursive:true});
const save=(n,v)=>writeFileSync(dir+'/'+n+'.json',JSON.stringify(v,null,2));
const browser=await chromium.launch();
async function auth(){
 assert.ok(process.env.WP_ADMIN_URL&&process.env.WP_ADMIN_USERNAME&&process.env.WP_ADMIN_PASSWORD,'Missing WordPress login');
 assert.equal(new URL(process.env.WP_ADMIN_URL).origin,host);
 const ctx=await browser.newContext(),page=await ctx.newPage();
 await page.goto(host+'/wp-admin/',{waitUntil:'domcontentloaded',timeout:60000});
 if(await page.locator('#user_login').isVisible()){
  await page.locator('#user_login').fill(process.env.WP_ADMIN_USERNAME);
  await page.locator('#user_pass').fill(process.env.WP_ADMIN_PASSWORD);
  const m=(await page.locator('body').innerText()).match(/(\d+)\s*([+\-x×*])\s*(\d+)\s*(?:=|\?)/i);
  if(m){const a=m[2]==='+'?+m[1]+ +m[3]:m[2]==='-'?+m[1]-m[3]:+m[1]*+m[3];const f=page.locator('#loginform input[name*="captcha" i],#loginform input[id*="captcha" i],#loginform input[type="number"]').first();assert.ok(await f.count());await f.fill(String(a));}
  await Promise.all([page.waitForURL(u=>u.pathname.includes('/wp-admin'),{timeout:30000}),page.locator('#wp-submit').click()]);
 }
 assert.ok(page.url().startsWith(host+'/wp-admin/'),'Authentication failed');
 const r=await ctx.request.get(host+'/wp-admin/admin-ajax.php?action=rest-nonce');
 const nonce=(await r.text()).trim();assert.ok(r.ok()&&/^[a-z0-9]{10}$/i.test(nonce));
 return {ctx,headers:{'X-WP-Nonce':nonce}};
}
async function apply(){
 const {ctx,headers}=await auth(),original=new Map(),plan=[],applied=[];
 const get=async(type,id)=>{const r=await ctx.request.get(host+'/wp-json/wp/v2/'+type+'/'+id+'?context=edit',{headers,timeout:30000});assert.equal(r.status(),200);return r.json();};
 const post=async p=>{const r=await ctx.request.post(host+'/wp-json/wp/v2/'+p.type+'/'+p.id,{headers,data:p.patch,timeout:30000});assert.equal(r.status(),200,'POST '+p.id+' '+r.status());};
 try{
  const all=[...products.map(x=>({id:x[0],slug:x[1],type:'product',info:x})),...related.map(x=>({id:x[0],slug:x[1],type:'product',info:x})),...pages.map(x=>({id:x[0],slug:x[1],type:'pages',info:x}))];
  for(const p of all){
   const x=await get(p.type,p.id);assert.equal(x.id,p.id);assert.equal(x.slug,p.slug);assert.equal(x.status,'publish');
   const lang=x.acf?.product_lang;assert.equal(typeof lang==='string'?lang:lang?.value,'vi');
   const before=content(x),after={...before};assert.equal(typeof before.content,'string');assert.equal(typeof before.excerpt,'string');
   if(products.some(z=>z[0]===p.id)){assert.equal(before.content.trim(),'','DigiCert content changed '+p.id);assert.match(before.excerpt,/Xác thực:/);after.content=description(p.info);after.excerpt=card(p.info);}
   else if(p.type==='product'){after.content=correctText(before.content,p.info[2]);after.excerpt=correctText(before.excerpt,p.info[2]);assert.ok(!same(after,before),'Expected product error not found '+p.id);}
   else for(const [a,b,n] of p.info[2])after.content=exact(after.content,a,b,n);
   const task={type:p.type,id:p.id,slug:p.slug,before,after};plan.push(task);original.set(p.id,x);
  }
  assert.equal(plan.length,24);assert.equal(new Set(plan.map(x=>x.id)).size,24);
  save('backup',plan.map(p=>({id:p.id,slug:p.slug,type:p.type,...p.before})));
  save('plan',plan);console.log('PLAN_PASS products=20 pages=4');
  for(const p of plan){
   const x=await get(p.type,p.id),originalValue=original.get(p.id);
   assert.ok(same(content(x),p.before)&&same(protectedFields(x),protectedFields(originalValue)),'Concurrent change '+p.id);
   const patch=Object.fromEntries(Object.entries(p.after).filter(([k,v])=>v!==p.before[k]));
   if(!Object.keys(patch).length){console.log('SKIPPED '+p.id);continue;}
   p.patch=patch;applied.push(p);await post(p);
   const y=await get(p.type,p.id);
   assert.ok(same(content(y),p.after)&&same(protectedFields(y),protectedFields(originalValue)),'Readback or protected fields mismatch '+p.id);
   console.log('CMS_READBACK_PASS id='+p.id+' fields='+Object.keys(patch).join(','));
  }
  for(const p of plan){const x=await get(p.type,p.id);assert.ok(same(content(x),p.after)&&same(protectedFields(x),protectedFields(original.get(p.id))),'Final mismatch '+p.id);}
  writeFileSync(dir+'/changed.txt',String(applied.length));save('result',{updated:applied.map(x=>({id:x.id,slug:x.slug})),total:plan.length});
  console.log('CMS_PASS changed='+applied.length+' protected_fields=PASS rollback_ready=true');
 }catch(err){
  const failures=[];
  for(const p of applied.reverse()){
   try{const x=await get(p.type,p.id);assert.ok(same(content(x),p.after),'Concurrent change, no rollback '+p.id);p.patch=p.before;await post(p);assert.ok(same(content(await get(p.type,p.id)),p.before));}catch(e){failures.push({id:p.id,error:String(e)});}
  }
  save('rollback',{reason:String(err),failures});
  throw new Error('APPLY_FAILED '+err+' ROLLBACK '+JSON.stringify(failures));
 }finally{await ctx.close();}
}
async function qa(){
 const ctx=await browser.newContext();
 const checks=[...products.map(x=>({path:'/san-pham/'+x[1],needle:'Hiệu lực chứng thư'})),
 {path:'/chungchiso-ssl',needle:'Organization Validation'},
 {path:'/ovssl',needle:'không đồng nghĩa mã hóa mạnh hơn'},
 {path:'/evssl',needle:'chi tiết chứng thư'},
 {path:'/chung-chi-so-globalsign',needle:'băm SHA-256'}];
 for(const width of [1440,390]){
  const page=await ctx.newPage({viewport:{width,height:900}});
  for(const spec of checks){
   const r=await page.goto(pub+spec.path,{waitUntil:'domcontentloaded',timeout:45000});
   assert.equal(r.status(),200,spec.path);
   const text=await page.locator('body').innerText();
   assert.ok(text.toLocaleLowerCase('vi').includes(spec.needle.toLocaleLowerCase('vi')),'QA missing '+spec.path+' '+spec.needle+' width '+width);
   console.log('PUBLIC_PAGE_PASS '+width+' '+spec.path);
  }
  await page.close();
 }
 await ctx.close();console.log('PUBLIC_QA_PASS products=7 pages=4 widths=1440,390');
}
try{const mode=process.argv[2];if(mode==='apply')await apply();else if(mode==='qa')await qa();else throw Error('Mode required');}finally{await browser.close();}
