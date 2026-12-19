import {chromium} from 'playwright';

// Production UI smoke, strictly read-only: intercept Save Changes before CMS write.
const origin=new URL((process.env.WP_ADMIN_URL||'').startsWith('http')
  ?process.env.WP_ADMIN_URL:'https://'+process.env.WP_ADMIN_URL).origin;
const user=process.env.WP_ADMIN_USERNAME;
const password=process.env.WP_ADMIN_PASSWORD;
if(origin!=='https://admin.esc.vn'||!user||!password)throw Error('Missing or wrong WP admin QA context');

const browser=await chromium.launch({headless:true});
const page=await browser.newPage({viewport:{width:1440,height:900}});
const assert=(ok,why)=>{if(!ok)throw Error(why);};
let writes=0, captures=[];
const checkbox=async(id)=>page.locator('#'+id).isChecked();
const values=async()=>({product:await checkbox('esc-mini-product'),post:await checkbox('esc-mini-post')});
const equals=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
try{
  await page.goto(origin+'/wp-admin/',{waitUntil:'domcontentloaded',timeout:60000});
  if(await page.locator('#user_login').isVisible()){
    await page.locator('#user_login').fill(user);
    await page.locator('#user_pass').fill(password);
    const body=await page.locator('body').innerText();
    const math=body.match(/(\d+)\s*([+\-x×*])\s*(\d+)\s*(?:=|\?)/i)
      ||body.match(/(\d+)\s*([+\-x×*])\s*(\d+)/i);
    if(math){
      const a=Number(math[1]),b=Number(math[3]),op=math[2];
      const cap=page.locator('#loginform input[type="number"],#loginform input[name*="captcha" i],#loginform input[id*="captcha" i],#loginform input[name*="math" i]').first();
      assert(await cap.isVisible(),'Login arithmetic challenge unavailable');
      await cap.fill(String(op==='+'?a+b:op==='-'?a-b:a*b));
    }
    await Promise.all([
      page.waitForURL(u=>u.origin===origin&&u.pathname.startsWith('/wp-admin/'),{timeout:90000}),
      page.locator('#wp-submit').click({timeout:90000})
    ]);
  }
  assert(!page.url().includes('wp-login.php'),'ESC login failed');
  const rest=await page.request.get(origin+'/wp-json/tablepress/v1/tables/prefix/all?per_page=100&page=1',{timeout:30000});
  assert(rest.ok(),'Cannot inspect existing ESC Tables');
  const tables=await rest.json();
  assert(Array.isArray(tables)&&tables.length>0,'No existing ESC Table to inspect');
  const table=tables.find(t=>t?.meta?.api==='Product')||tables.find(t=>t&&t.id);
  assert(table&&/^[A-Za-z0-9_-]{1,100}$/.test(String(table.id)),'No valid ESC Table ID');
  await page.goto(origin+'/wp-admin/admin.php?page=tablepress&action=edit&table_id='+encodeURIComponent(table.id),
    {waitUntil:'domcontentloaded',timeout:60000});
  await page.locator('#js_custom_api_source').waitFor({state:'visible',timeout:30000});
  await page.locator('#esc-mini-product').waitFor({state:'visible',timeout:30000});
  await page.locator('#esc-mini-post').waitFor({state:'visible',timeout:30000});
  assert(await page.locator('#esc-mini-save').count()===0,'Old standalone Mini save button still visible');
  assert(await page.getByRole('button',{name:'Save Changes'}).count()>0,'Native Save Changes not available');

  // Drive the real dropdown; no save call during these state-only actions.
  await page.locator('#js_custom_api_source').selectOption('Page');
  assert(equals(await values(),{product:false,post:false}),'Page source did not clear both dependencies');
  await page.locator('#js_custom_api_source').selectOption('Product');
  assert(equals(await values(),{product:true,post:false}),'Product source did not auto-select Product only');
  await page.locator('#esc-mini-post').check();
  assert(equals(await values(),{product:true,post:true}),'Checkboxes must remain independently editable');
  await page.locator('#js_custom_api_source').selectOption('ProductCategory');
  assert(equals(await values(),{product:false,post:false}),'Changing source retained old dependencies');
  await page.locator('#js_custom_api_source').selectOption('custom');
  await page.locator('#js_custom_api').fill('/wp-json/esc/v1/qa-readonly');
  assert(equals(await values(),{product:false,post:false}),'Manual API unexpectedly auto-selected dependency');
  await page.locator('#esc-mini-product').check();
  await page.locator('#esc-mini-post').check();

  await page.route('**/wp-admin/admin-ajax.php*',async route=>{
    const req=route.request();
    const params=new URLSearchParams(req.postData()||'');
    if(req.method()==='POST'&&params.get('action')==='tablepress_save_table'){
      writes++;
      captures.push({api:params.get('custom_api'),contract:params.get('esc_mini_contract')});
      // Fulfill with an intentional failure. The real CMS endpoint is NEVER reached.
      return route.fulfill({status:200,contentType:'application/json',
        body:JSON.stringify({success:false,error_details:'Intercepted by read-only ESC QA'})});
    }
    return route.continue();
  });
  await page.getByRole('button',{name:'Save Changes'}).first().click();
  await page.waitForFunction(()=>window.__esc_qa_captured===true,null,{timeout:1000}).catch(()=>{});
  for(let i=0;i<40&&captures.length===0;i++)await page.waitForTimeout(200);
  assert(writes===1,'Save Changes request not captured exactly once');
  const saved=captures[0],contract=JSON.parse(saved.contract);
  assert(saved.api==='/wp-json/esc/v1/qa-readonly','Save Changes did not include current source API');
  assert(equals(contract,{render:'build',dependencies:[
      {type:'product',scope:'all'},{type:'post',scope:'all'}
    ]}),'Save Changes did not include both Mini Build choices');
  // With "Không sử dụng", both controls are cleared and disabled.
  // A forged stale checked state must still submit null, not an invalid contract.
  await page.reload({waitUntil:'domcontentloaded',timeout:60000});
  await page.locator('#esc-mini-product').waitFor({state:'visible',timeout:30000});
  const noApiOption=await page.locator('#js_custom_api_source option').evaluateAll(options=>{
    const entry=options.find(o=>/không sử dụng|khong su dung|do not use|no api|none/i.test(o.textContent||''))
      || options.find(o=>o.value==='');
    return entry?{value:entry.value,label:(entry.textContent||'').trim()}:null;
  });
  assert(noApiOption,'Could not locate the unused API source option');
  await page.locator('#js_custom_api_source').selectOption(noApiOption.value);
  assert((await page.locator('#js_custom_api').inputValue()).trim()==='',
    'Không sử dụng did not clear the actual API value');
  assert(equals(await values(),{product:false,post:false}),
    'Changing to unused API did not clear old dependency choices');
  assert(await page.locator('#esc-mini-product').isDisabled()&&
    await page.locator('#esc-mini-post').isDisabled(),
    'Unused API must lock both dependency checkboxes');
  // Deliberately simulate an existing stale checkbox without making a CMS write.
  await page.evaluate(()=>{document.querySelector('#esc-mini-product').checked=true;});
  await page.getByRole('button',{name:'Save Changes'}).first().click();
  for(let i=0;i<40&&captures.length<2;i++)await page.waitForTimeout(200);
  assert(writes===2,'Second Save Changes request was not captured');
  const noApiSave=captures[1];
  assert(noApiSave.api==='','Unused API source did not submit an empty value');
  assert(JSON.parse(noApiSave.contract)===null,
    'Unused API source must submit null even for a stale manually checked dependency');
  console.log('ESC_MINI_CHECKBOX_BROWSER_QA=PASS source_reset=1 product_auto=1 custom_reset=1 both_manual=1 native_save_payload=1 unused_api_disabled=1 unused_api_null_payload=1 cms_writes=0 table_id='+table.id);
}finally{
  await browser.close();
}
