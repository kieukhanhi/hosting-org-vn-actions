import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {mkdirSync,writeFileSync} from 'node:fs';
const host='https://admin.esc.vn',pub='https://esc.vn',dir='ssl-phase2-faq-evidence';
const validity='Chu kỳ mua dịch vụ SSL có thể dài hơn thời hạn của từng chứng thư. Chứng thư TLS công khai cấp từ 15/03/2026 đến trước 15/03/2027 có hiệu lực tối đa 200 ngày; từ 15/03/2027 đến trước 15/03/2029 tối đa 100 ngày; từ 15/03/2029 tối đa 47 ngày. Cần cấp lại và triển khai chứng thư mới trước khi chứng thư cũ hết hạn.';
const view='Thông tin pháp lý của tổ chức đã xác minh có thể xem trong chi tiết chứng thư, tùy trình duyệt; không bảo đảm tên doanh nghiệp hiện trên thanh địa chỉ hoặc có thanh màu xanh.';
const wildcard='Chứng thư Wildcard dạng *.example.com bảo vệ a.example.com, không bảo vệ a.b.example.com; tên miền gốc example.com chỉ được bảo vệ nếu có trong SAN.';
const edits={
'tongquanssl_00':[
['Điều gì xảy ra khi chứng chỉ SSL hết hạn?',[
['Dữ liệu trao đổi giữa máy chủ và người dùng sẽ không được mã hóa, tạo cơ hội cho kẻ xấu tấn công, đánh cắp thông tin nhạy cảm của cả doanh nghiệp và khách hàng.','Chứng thư hết hạn khiến trình duyệt không thể xác thực kết nối HTTPS hợp lệ và có thể cảnh báo hoặc chặn truy cập. Việc hết hạn chứng thư không có nghĩa là giao thức TLS tự động ngừng mã hóa dữ liệu.']]],
['Có bao nhiêu loại chứng chỉ SSL?',[
['Mức độ bảo mật cao nhất, thường hiển thị thanh địa chỉ màu xanh lá cây trên trình duyệt.','Yêu cầu xác minh pháp lý mở rộng; '+view+' DV, OV, EV khác nhau về mức xác thực danh tính, không tự động khác độ mạnh mã hóa.']]]
],
'dvssl_02':[
['1. DV SSL là gì?',[
['cung cấp mức độ bảo mật cơ bản cho các trang web','xác minh quyền kiểm soát tên miền để triển khai HTTPS cho trang web']]],
['5. DV SSL khác gì với OV SSL và EV SSL?',[
['Hiển thị tên doanh nghiệp trên thanh địa chỉ trình duyệt, tin cậy nhất.','Xác minh tổ chức mở rộng. '+view]]],
['7. DV SSL có thời hạn bao lâu?',[
['Thời hạn của DV SSL thường là từ 1-2 năm, tùy thuộc vào gói bạn đăng ký.',validity]]]
],
'ovssl_02':[
['2. Tại sao nên sử dụng OV SSL?',[
['<strong>Bảo mật cao hơn:</strong> Mã hóa dữ liệu truyền tải giữa trình duyệt và máy chủ.','<strong>Xác thực tổ chức:</strong> Xác minh thêm thông tin pháp lý của tổ chức; mức mã hóa phụ thuộc cấu hình TLS và chứng thư, không tự động mạnh hơn DV.']]],
['3. OV SSL khác gì với DV SSL và EV SSL?',[
['Xác thực mở rộng, hiển thị tên doanh nghiệp trên thanh địa chỉ, độ tin cậy cao nhất.','Xác thực pháp lý mở rộng. '+view]]],
['7. OV SSL có thời hạn bao lâu?',[
['Thông thường, OV SSL có thời hạn từ 1 đến 2 năm. Bạn có thể gia hạn trước khi chứng chỉ hết hạn để duy trì bảo mật.',validity]]],
['8. OV SSL có thể dùng cho bao nhiêu tên miền?',[
['Bảo vệ một tên miền chính và tất cả các subdomain.','Bảo vệ tên miền phụ theo wildcard một cấp. '+wildcard]]]
],
'evssl_02':[
['1. EV SSL là gì?',[
['chứng chỉ số bảo mật cao cấp nhất, yêu cầu xác minh mở rộng thông tin doanh nghiệp. Khi sử dụng EV SSL, tên doanh nghiệp của bạn sẽ hiển thị trên thanh địa chỉ trình duyệt, giúp tăng cường uy tín và sự tin tưởng từ khách hàng.','chứng thư TLS yêu cầu xác minh pháp lý mở rộng thông tin doanh nghiệp. '+view]]],
['2. Tại sao nên chọn EV SSL?',[
['Hiển thị tên doanh nghiệp trên thanh địa chỉ, tạo sự an tâm cho người dùng.','Xác minh danh tính tổ chức ở mức mở rộng; '+view]]],
['3. EV SSL khác gì với DV SSL và OV SSL?',[
['Yêu cầu xác minh mở rộng và hiển thị tên doanh nghiệp trên thanh địa chỉ.','Yêu cầu xác minh pháp lý mở rộng. '+view]]],
['6. Tôi cần cung cấp tài liệu gì để đăng ký EV SSL?',[
['Xác minh quyền sở hữu tên miền thông qua email, DNS hoặc file HTTP.','Xác minh quyền kiểm soát tên miền theo phương thức hiện hành do CA hỗ trợ; phương thức cụ thể tùy trường hợp, không mặc định file HTTP cho chứng thư wildcard.']]]
]
};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const browser=await chromium.launch();mkdirSync(dir,{recursive:true});
const save=(n,v)=>writeFileSync(dir+'/'+n+'.json',JSON.stringify(v,null,2));
async function auth(){
 assert.ok(process.env.WP_ADMIN_URL&&process.env.WP_ADMIN_USERNAME&&process.env.WP_ADMIN_PASSWORD);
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
 assert.ok(page.url().startsWith(host+'/wp-admin/'));
 return {ctx,page};
}
function updateValue(s,replacements,table,question){
 let out=s;
 for(const [from,to] of replacements){
  const count=out.split(from).length-1;
  assert.equal(count,1,'Expected old text once '+table+' '+question+' '+from+' got='+count);
  out=out.replace(from,to);
 }
 return out;
}
async function safeRead(fn,label){
 for(let attempt=0;attempt<4;attempt++){
  try{return await fn();}catch(e){
   if(attempt===3||!/ECONNRESET|socket hang up|ETIMEDOUT|net::ERR_/i.test(String(e)))throw e;
   console.log('READ_RETRY '+label+' attempt='+(attempt+1));
   await new Promise(resolve=>setTimeout(resolve,900*(attempt+1)));
  }
 }
}
async function apply(){
 const {ctx,page}=await auth(),plan=[],saved=[];
 const open=async id=>{
  const r=await safeRead(()=>page.goto(host+'/wp-admin/admin.php?page=tablepress&action=edit&table_id='+id,{waitUntil:'domcontentloaded',timeout:40000}),'admin '+id);
  assert.equal(r.status(),200,'Editor HTTP '+id);
  await page.waitForFunction(()=>!!(window.tp?.table?.data&&window.tp?.table?.options&&window.tp?.table?.visibility&&window.tp?.nonces?.edit_table),{timeout:20000});
  const data=await page.evaluate(()=>{
   const t=window.tp;
   return {id:t.table.id,meta:t.table.meta,data:t.table.data,options:t.table.options,visibility:t.table.visibility,nonce:t.nonces.edit_table};
  });
  assert.equal(data.id,id);assert.ok(Array.isArray(data.data)&&data.data.length>=2);
  assert.ok(data.meta?.name&&typeof data.meta.description==='string');
  assert.equal(typeof data.nonce,'string');
  return data;
 };
 const fetchTable=async id=>{
  const prefix=id.split('_')[0];
  const r=await safeRead(()=>ctx.request.get(host+'/wp-json/tablepress/v1/tables/prefix/'+prefix+'?per_page=30',{timeout:30000}),'REST '+id);
  assert.equal(r.status(),200);
  const rows=await r.json();const matches=rows.filter(x=>x.id===id);
  assert.equal(matches.length,1,'Missing REST table '+id);return matches[0];
 };
 const post=async(task,content,nonce)=>{
  const fields={'action':'tablepress_save_table','_ajax_nonce':nonce,
   'tablepress[id]':task.id,'tablepress[new_id]':task.id,'tablepress[name]':task.meta.name,
   'tablepress[description]':task.meta.description,'tablepress[data]':JSON.stringify(content),
   'tablepress[options]':JSON.stringify(task.options),
   'tablepress[visibility]':JSON.stringify(task.visibility),
   'tablepress[number][rows]':String(content.length),
   'tablepress[number][columns]':String(content[0].length)};
  const r=await ctx.request.post(host+'/wp-admin/admin-ajax.php',{form:fields,timeout:30000});
  assert.equal(r.status(),200,'Save table HTTP '+task.id);
  const x=await r.json();assert.equal(x.success,true,'Save table response '+task.id+' '+JSON.stringify(x).slice(0,500));
  assert.equal(x.table_id,task.id);return x;
 };
 try{
  for(const [id,changes] of Object.entries(edits)){
   const raw=await open(id),rest=await fetchTable(id),after=structuredClone(raw.data);
   assert.equal(rest.items.length,after.length-2,'Row count mismatch '+id);
   assert.equal(after[0][0],'question','Header question '+id);assert.equal(after[0][1],'answer','Header answer '+id);assert.equal(after[1][0],'Hỏi','Label question '+id);assert.equal(after[1][1],'trả lời','Label answer '+id);
   const changedIndexes=[];
   for(const [question,replacements] of changes){
    const matches=after.map((row,i)=>({row,i})).filter(x=>x.row[0]===question);
    assert.equal(matches.length,1,'Unique question '+id+' '+question);
    const {row,i}=matches[0];assert.ok(i>1&&i-2<rest.items.length);
    assert.equal(row[1],rest.items[i-2].answer,'Admin REST disagree '+id+' row '+i);
    assert.equal(rest.items[i-2].question,question,'Question mismatch '+id);
    row[1]=updateValue(row[1],replacements,id,question);
    changedIndexes.push(i);
   }
   plan.push({id,meta:raw.meta,options:raw.options,visibility:raw.visibility,before:raw.data,after,changedIndexes,restBefore:rest});
   console.log('TABLE_PLAN_PASS '+id+' changed_questions='+changedIndexes.length);
  }
  save('backup',plan.map(t=>({id:t.id,meta:t.meta,options:t.options,visibility:t.visibility,before:t.before})));
  save('plan',plan.map(t=>({id:t.id,changedIndexes:t.changedIndexes,after:t.after})));
  console.log('FAQ_PLAN_PASS tables='+plan.length+' questions='+plan.reduce((n,t)=>n+t.changedIndexes.length,0));
  for(const t of plan){
   const current=await open(t.id),rest=await fetchTable(t.id);
   assert.ok(same(current.data,t.before)&&same(current.meta,t.meta)&&same(current.options,t.options)&&same(current.visibility,t.visibility),'Concurrent table change '+t.id);
   assert.ok(same(rest,t.restBefore),'Concurrent REST table change '+t.id);
   saved.push(t);await post(t,t.after,current.nonce);
   const fresh=await open(t.id);
   const beforeOpts={...t.options},afterOpts={...fresh.options};
   delete beforeOpts.last_editor;delete afterOpts.last_editor;
   const dataOK=same(fresh.data,t.after),optsOK=same(afterOpts,beforeOpts),visibilityOK=same(fresh.visibility,t.visibility);
   if(!(dataOK&&optsOK&&visibilityOK)){
    const diffKeys=[...new Set([...Object.keys(beforeOpts),...Object.keys(afterOpts)])].filter(k=>!same(beforeOpts[k],afterOpts[k]));
    console.log('FAQ_READBACK_DIAGNOSTIC',JSON.stringify({id:t.id,dataOK,optsOK,visibilityOK,optionDifferences:diffKeys.map(k=>({key:k,before:beforeOpts[k],after:afterOpts[k]})),visibilityBefore:t.visibility,visibilityAfter:fresh.visibility}));
   }
   assert.ok(dataOK&&optsOK&&visibilityOK,'Table readback or protected fields '+t.id);
   const verify=await fetchTable(t.id);
   assert.equal(verify.items.length,t.restBefore.items.length);
   for(const i of t.changedIndexes){assert.equal(verify.items[i-2].answer,t.after[i][1],'REST updated FAQ '+t.id+' '+i);}
   console.log('FAQ_CMS_READBACK_PASS '+t.id+' questions='+t.changedIndexes.length);
  }
  writeFileSync(dir+'/changed.txt',String(saved.length));
  console.log('FAQ_CMS_PASS tables='+saved.length+' questions='+plan.reduce((n,t)=>n+t.changedIndexes.length,0)+' protected=PASS');
 }catch(e){
  const errors=[];
  for(const t of saved.reverse()){
   try{
    const current=await open(t.id);
    assert.ok(same(current.data,t.after),'Concurrent table change; refusing rollback '+t.id);
    await post(t,t.before,current.nonce);
    assert.ok(same((await open(t.id)).data,t.before),'Rollback readback '+t.id);
    console.log('FAQ_ROLLBACK_PASS '+t.id);
   }catch(err){errors.push({id:t.id,error:String(err)});}
  }
  save('rollback',{reason:String(e),errors});
  throw new Error('FAQ_APPLY_FAILED '+e+' ROLLBACK_ERRORS '+JSON.stringify(errors));
 }finally{await ctx.close();}
}
async function qa(){
 const ctx=await browser.newContext();
 const checks=[
 ['/chungchiso-ssl','không có nghĩa là giao thức TLS tự động ngừng mã hóa'],
 ['/dvssl','200 ngày'],
 ['/ovssl','a.b.example.com'],
 ['/evssl','không bảo đảm tên doanh nghiệp hiện trên thanh địa chỉ']
 ];
 for(const width of [1440,390]){
  const p=await ctx.newPage({viewport:{width,height:900}});
  for(const [path,needle] of checks){
   const r=await p.goto(pub+path,{waitUntil:'domcontentloaded',timeout:45000});assert.equal(r.status(),200);
   const body=await p.locator('body').textContent();
   assert.ok(body.toLocaleLowerCase('vi').includes(needle.toLocaleLowerCase('vi')),'FAQ public missing '+path+' '+width);
   console.log('FAQ_PUBLIC_PASS '+width+' '+path);
  }
  await p.close();
 }
 await ctx.close();console.log('FAQ_PUBLIC_QA_PASS tables=4 widths=1440,390');
}
try{if(process.argv[2]==='apply')await apply();else if(process.argv[2]==='qa')await qa();else throw Error('Unknown mode');}finally{await browser.close();}
