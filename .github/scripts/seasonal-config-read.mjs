import { chromium } from 'playwright';
const HOST='https://admin.esc.vn';
const out={};
const browser=await chromium.launch({headless:true});
try{
  const page=await browser.newPage();
  await page.goto(HOST+'/wp-admin/',{waitUntil:'domcontentloaded',timeout:60000});
  if(await page.locator('#user_login').isVisible().catch(()=>false)){
    await page.locator('#user_login').fill(process.env.WP_ADMIN_USERNAME||'');
    await page.locator('#user_pass').fill(process.env.WP_ADMIN_PASSWORD||'');
    await Promise.all([
      page.waitForNavigation({waitUntil:'domcontentloaded',timeout:60000}),
      page.locator('#wp-submit').click()
    ]);
  }
  out.loggedIn=new URL(page.url()).pathname.startsWith('/wp-admin/');
  const table=await page.evaluate(async()=>{
    const n=await fetch('/wp-admin/admin-ajax.php?action=rest-nonce',{credentials:'same-origin',cache:'no-store'});
    const nonce=(await n.text()).trim();
    const r=await fetch('/wp-json/tablepress/v1/table/seasonal_theme_00',{credentials:'same-origin',cache:'no-store',headers:{'X-WP-Nonce':nonce,Accept:'application/json'}});
    if(!r.ok) throw new Error('TablePress '+r.status);
    return r.json();
  });
  out.tableShape={
    keys:Object.keys(table),
    itemsType:Array.isArray(table.items)?'array':typeof table.items,
    dataType:Array.isArray(table.data)?'array':typeof table.data,
    itemsLength:Array.isArray(table.items)?table.items.length:null,
    dataLength:Array.isArray(table.data)?table.data.length:null,
    itemsPreview:Array.isArray(table.items)?table.items.slice(0,4):null,
    dataPreview:Array.isArray(table.data)?table.data.slice(0,4):null
  };
  const rows=Array.isArray(table.items)?table.items:[];
  const values=Object.fromEntries(rows.filter(row=>row&&typeof row==='object'&&typeof row.key==='string').map(row=>[row.key,row.value]));
  out.values={
    enabled:values.enabled,
    activation_mode:values.activation_mode,
    start_at:values.start_at,
    end_at:values.end_at,
    timezone:values.timezone,
    display_scope:values.display_scope,
    logo_hat:values['effects.logo_hat'],
    christmas_lights:values['effects.christmas_lights'],
    menu_background:values['effects.menu_background'],
    pine_decoration:values['effects.pine_decoration'],
    snowfall:values['effects.snowfall'],
    promotion_gift:values['effects.promotion_gift'],
    menu_background_url:values['assets.menu_background_url']
  };
  await page.goto(HOST+'/wp-admin/admin.php?page=vcs-build-trigger',{waitUntil:'domcontentloaded',timeout:60000});
  await page.waitForFunction(()=>Boolean(globalThis.vcsBuild?.ajax_url&&globalThis.vcsBuild?.nonce),null,{timeout:30000});
  out.build=await page.evaluate(async()=>{
    const body=new URLSearchParams({action:'vcs_check_build_status',nonce:globalThis.vcsBuild.nonce});
    const r=await fetch(globalThis.vcsBuild.ajax_url,{method:'POST',credentials:'same-origin',
      headers:{'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8'},body:body.toString()});
    const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data={raw}};
    return {http:r.status,data};
  });
  console.log('SEASONAL_CONFIG_READ '+JSON.stringify(out));
}catch(e){
  out.error=String(e?.message||e);
  console.log('SEASONAL_CONFIG_READ '+JSON.stringify(out));
  process.exitCode=1;
}finally{await browser.close();}
