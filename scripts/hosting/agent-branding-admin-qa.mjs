import { chromium } from 'playwright';
const base='https://admin.hosting.org.vn';
const assert=(x,msg)=>{if(!x)throw new Error(msg)};
const browser=await chromium.launch({headless:true});
try {
 const context=await browser.newContext();
 const page=await context.newPage();
 const username=process.env.WP_ADMIN_USERNAME,password=process.env.WP_ADMIN_PASSWORD;
 assert(username&&password,'Missing authorized QA login');
 await page.goto(base+'/wp-login.php',{waitUntil:'domcontentloaded'});
 await page.locator('#user_login').fill(username);
 await page.locator('#user_pass').fill(password);
 await Promise.all([page.waitForURL(/\/wp-admin\//),page.locator('#wp-submit').click()]);
 await page.goto(base+'/wp-admin/admin.php?page=esc-ai-admin-models',{waitUntil:'domcontentloaded'});
 const icon=page.locator('#esc-brand-icon-id'),selector=page.locator('#esc-brand-language');
 await selector.waitFor({state:'visible'});
 const options=await selector.locator('option').evaluateAll(els=>els.map(el=>[el.value,el.textContent.trim()]));
 assert(options.length>0,'No ACF languages in Agent selector');
 // Read the actual Page ACF field without making any Page changes.
 const sourcePage=await page.context().newPage();
 await sourcePage.route('**/*',r=>['GET','HEAD','OPTIONS'].includes(r.request().method())?r.continue():r.abort());
 await sourcePage.goto(base+'/wp-admin/edit.php?post_type=page',{waitUntil:'domcontentloaded'});
 const edit=sourcePage.locator('#the-list .row-title').first();
 await edit.waitFor();const href=await edit.getAttribute('href');
 assert(href&&new URL(href,base).origin===base&&new URL(href,base).pathname==='/wp-admin/post.php','Unexpected Page edit link');
 await sourcePage.goto(new URL(href,base).href,{waitUntil:'domcontentloaded'});
 const source=sourcePage.locator('.acf-field[data-name="product_lang"]').first();
 await source.waitFor({state:'attached'});
 const actual=await source.evaluate(el=>{
   const sel=el.querySelector('select');
   if(sel)return [...sel.options].filter(o=>o.value).map(o=>[o.value,o.textContent.trim()]);
   return [...el.querySelectorAll('input[type=radio]')].map(x=>[x.value,x.closest('label')?.textContent.trim()||x.value]);
 });
 assert(actual.length>0,'Page ACF choices not observable');
 assert(JSON.stringify(options)===JSON.stringify(actual),'Agent selector does not match actual Page ACF choices '+JSON.stringify({options,actual}));
 await sourcePage.close();
 const fields=options.flatMap(([code])=>['title','launcher','greeting'].map(field=>code+'_'+field));
 const values=await Promise.all(fields.map(x=>page.locator('#brand_'+x).inputValue()));
 const beforeIcon=await icon.inputValue();
 const publicBrand=await page.evaluate(async()=>{const r=await fetch('/wp-json/esc-agent/v1/public-branding',{cache:'no-store'});if(!r.ok)throw Error('public branding REST '+r.status);return r.json()});
 for(const [index,[code]] of options.entries()){
   assert(publicBrand[code]?.title===values[index*3]&&publicBrand[code]?.launcher===values[index*3+1]&&publicBrand[code]?.greeting===values[index*3+2],'Public brand REST differs for '+code);
   await selector.selectOption(code);
   assert(await page.locator('[data-brand-locale]:visible').count()===1,'Multiple locale panels visible');
   assert(await page.locator('[data-brand-locale]:visible').getAttribute('data-brand-locale')===code,'Wrong locale panel visible');
 }
 assert(Object.keys(publicBrand).sort().join(',')===['avatar',...options.map(o=>o[0])].sort().join(','),'Unexpected public brand keys');
 const first=options[0][0],last=options[options.length-1][0];
 await selector.selectOption(first);
 const firstTitle=page.locator('#brand_'+first+'_title'),original=await firstTitle.inputValue();
 await firstTitle.fill('QA temporary unsaved text');
 await selector.selectOption(last);await selector.selectOption(first);
 assert(await firstTitle.inputValue()==='QA temporary unsaved text','Switch discarded unsaved text');
 await firstTitle.fill(original);
 await selector.selectOption(last);
 await page.locator('#esc-brand-icon-select').click();
 await page.locator('.media-modal').waitFor({state:'visible'});
 await page.locator('.media-modal-close').click();
 const brandForm=icon.locator('xpath=ancestor::form');
 await Promise.all([page.waitForURL(u=>u.searchParams.get('esc_llm_notice')==='saved'&&u.searchParams.get('esc_brand_lang')===last),brandForm.getByRole('button',{name:'Lưu giao diện Agent'}).click()]);
 assert(await selector.inputValue()===last,'Selected language not retained after saving');
 assert(await icon.inputValue()===beforeIcon,'Icon readback changed');
 assert(JSON.stringify(await Promise.all(fields.map(x=>page.locator('#brand_'+x).inputValue())))===JSON.stringify(values),'Brand settings readback changed');
 console.log('HOSTING_PUBLIC_BRANDING_ACF_ADMIN_PASS choices='+options.map(x=>x[0]).join(',')+' visible=1 saved_selection=1 unchanged_values=1');
} finally {await browser.close()}
