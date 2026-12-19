import {chromium} from 'playwright';

const admin=process.env.WP_ADMIN_URL;
const username=process.env.WP_ADMIN_USERNAME;
const password=process.env.WP_ADMIN_PASSWORD;
if(!admin||!username||!password)throw Error('Missing WordPress QA credentials');
const origin=new URL(admin.startsWith('http')?admin:'https://'+admin).origin;
if(origin!=='https://admin.esc.vn')throw Error('Unexpected admin origin');

// Read-only E2E: no clicks on Save, Delete, Build or checkout controls.
const browser=await chromium.launch({headless:true});
const page=await browser.newPage({viewport:{width:1360,height:900}});
const requireVisible=async (locator,what)=>{
  if(!await locator.isVisible())throw Error(what+' not visible');
};
try {
  await page.goto(origin+'/wp-admin/',{waitUntil:'domcontentloaded',timeout:60000});
  const login=page.locator('#user_login');
  if(await login.isVisible()){
    await login.fill(username);
    await page.locator('#user_pass').fill(password);
    const body=await page.locator('body').innerText();
    const match=body.match(/(\d+)\s*([+\-x×*])\s*(\d+)\s*(?:=|\?)/i)||
      body.match(/(\d+)\s*([+\-x×*])\s*(\d+)/i);
    if(match){
      const [a,op,b]=[Number(match[1]),match[2],Number(match[3])];
      const result=op==='+'?a+b:op==='-'?a-b:a*b;
      const captcha=page.locator('#loginform input[type="number"],#loginform input[name*="captcha" i],#loginform input[id*="captcha" i],#loginform input[name*="math" i]').first();
      await requireVisible(captcha,'Arithmetic login field');
      await captcha.fill(String(result));
    }
    await Promise.all([
      page.waitForURL(u=>u.origin===origin&&u.pathname.startsWith('/wp-admin/'),{waitUntil:'domcontentloaded',timeout:90000}),
      page.locator('#wp-submit').click({timeout:90000})
    ]);
  }
  if(page.url().includes('wp-login.php')||await page.locator('#login_error').isVisible()){
    throw Error('WordPress login was not accepted');
  }
  // The Pages list must link to the exact authorized Builder route rather
  // than invoking Duplicate Post. Verify actual row actions and one popup.
  const pagesListUrl=origin+'/wp-admin/edit.php?post_type=page';
  await page.goto(pagesListUrl,{waitUntil:'domcontentloaded',timeout:60000});
  const checkRows=async()=>{
    const rows=await page.locator('#the-list tr[id^="post-"]').evaluateAll(nodes=>nodes
      .filter(node=>node.querySelector('.row-actions .edit a')&&!node.classList.contains('status-trash'))
      .map(node=>{
        const links=[...node.querySelectorAll('.row-actions .esc_builder a')];
        const link=links[0],url=link?new URL(link.href):null;
        return {id:node.id.replace(/^post-/,''),count:links.length,label:link?.textContent.trim(),
          rewrite:!!node.querySelector('.row-actions .rewrite,.row-actions a[href*="action=duplicate_post_rewrite"]'),
          route:!!url&&url.origin===location.origin&&url.pathname==='/wp-admin/edit.php'&&
            url.searchParams.get('post_type')==='page'&&url.searchParams.get('page')==='esc-visual-builder'&&
            url.searchParams.get('esc_vb_page')===node.id.replace(/^post-/,''),
          newTab:link?.target==='_blank'&&link.relList.contains('noopener')};
      }));
    if(!rows.length||rows.some(row=>row.count!==1||row.label!=='ESC Builder'||row.rewrite||!row.route||!row.newTab))
      throw Error('Incorrect Pages row actions: '+JSON.stringify(rows));
    return rows;
  };
  const rows=await checkRows();
  console.log('ESC_BROWSER_PAGE_ROW_ACTIONS=PASS count='+rows.length);
  const requested=55875;
  if(!rows.some(row=>Number(row.id)===requested)){
    await page.goto(pagesListUrl+'&p='+requested,{waitUntil:'domcontentloaded',timeout:60000});
    const filtered=await checkRows();
    if(!filtered.some(row=>Number(row.id)===requested))throw Error('Requested Page not found in admin list: '+requested);
  }
  const requestedRow=page.locator('#post-'+requested);
  await requestedRow.hover();
  const shortcut=requestedRow.locator('.row-actions .esc_builder a');
  const popupPromise=page.waitForEvent('popup',{timeout:30000});
  await shortcut.click();
  const popup=await popupPromise;
  try{
    await popup.waitForLoadState('domcontentloaded',{timeout:60000});
    await popup.waitForURL(url=>url.origin===origin&&url.pathname==='/wp-admin/edit.php'&&
      url.searchParams.get('page')==='esc-visual-builder'&&url.searchParams.get('esc_vb_page')===String(requested),{timeout:30000});
    await popup.locator('#esc-vb-frame').waitFor({state:'visible',timeout:30000});
    const chosen=await popup.locator('#esc-vb-page').inputValue();
    const src=new URL(await popup.locator('#esc-vb-frame').getAttribute('src'));
    if(chosen!==String(requested)||src.origin!=='https://esc.vn'||src.pathname!=='/esc-builder/preview/'+requested||!src.searchParams.has('ticket'))
      throw Error('Builder did not open requested Page '+requested);
    console.log('ESC_BROWSER_PAGE_SHORTCUT_POPUP=PASS page='+requested);
    const device=popup.locator('#esc-vb-device');
    await device.waitFor({state:'visible',timeout:30000});
    const toolbar=await popup.evaluate(()=>{
      const form=document.querySelector('.esc-vb-page-form'),device=document.getElementById('esc-vb-device'),picker=document.getElementById('esc-vb-page');
      const item=document.getElementById('esc-vb-item-panel'),sidebar=document.querySelector('.esc-vb-sidebar'),footer=document.getElementById('esc-vb-section-order-panel');
      const technical=document.getElementById('esc-vb-builder-internal-state');
      const bounds=[picker,device].map(el=>el.getBoundingClientRect());
      return {sameForm:form.contains(device)&&form.contains(picker),sameRow:Math.abs(bounds[0].top-bounds[1].top)<4,
        first:sidebar.firstElementChild===item,last:sidebar.lastElementChild===footer,
        footerButtons:[...footer.querySelectorAll('.esc-vb-section-footer-actions > button')].map(el=>el.textContent.trim()),
        technicalHidden:!!technical&&getComputedStyle(technical).display==='none',
        oldToolbar:!!document.querySelector('.esc-vb-toolbar')};
    });
    if(!toolbar.sameForm||!toolbar.sameRow||!toolbar.first||!toolbar.last||!toolbar.technicalHidden||
       toolbar.oldToolbar||JSON.stringify(toolbar.footerButtons)!==JSON.stringify(['Hoán đổi section','Làm mới section']))
      throw Error('Aqua workspace parity: '+JSON.stringify(toolbar));
    for(const id of ['#esc-vb-inspector','#esc-vb-check','#esc-vb-refresh-all','#esc-vb-source-state','#esc-vb-revisions','#esc-vb-item-panel','#esc-vb-text-editor','#esc-vb-image-editor']){
      if(await popup.locator(id).isVisible())throw Error('Unexpected visible idle tool: '+id);
    }
    const initialSrc=await popup.locator('#esc-vb-frame').getAttribute('src');
    await device.selectOption('mobile');
    await popup.waitForFunction(()=>document.getElementById('esc-vb-frame').style.width==='390px');
    if(await popup.locator('#esc-vb-frame').getAttribute('src')!==initialSrc)throw Error('Device change reloaded Preview');
    await device.selectOption('desktop');
    await popup.waitForFunction(()=>document.getElementById('esc-vb-frame').style.width==='100%');
    console.log('ESC_BROWSER_AQUA_WORKSPACE_PARITY=PASS toolbar=PASS hidden=PASS itemFirst=PASS footer=PASS device=PASS');
    // DNS Shield is a real WordPress Editor page. Two text tokens in the
    // same heading must receive independent, canonical selection outlines.
    let pageWrites=0;
    await popup.route('**/wp-json/esc-builder/v1/**',async route=>{
      const action=new URL(route.request().url()).pathname.split('/').pop();
      if(/^(save-|create-|insert-|add-|delete-|swap-|duplicate-)/.test(action)){
        pageWrites++;return route.abort();
      }
      return route.continue();
    });
    const preview=popup.frameLocator('#esc-vb-frame');
    const heading=preview.locator('[data-esc-builder-html-part]').filter({hasText:'Thêm lớp bảo vệ.'});
    try {
      await preview.locator('html.esc-builder-preview').waitFor({state:'attached',timeout:30000});
      await heading.first().waitFor({state:'attached',timeout:10000});
      if(await heading.count()!==1)throw Error('Expected one canonical HTML part for DNS Shield title');
    }catch(error){
      const diagnostics=await preview.locator('body').evaluate(el=>({
        builder:document.documentElement.classList.contains('esc-builder-preview'),
        parts:el.querySelectorAll('[data-esc-builder-html-part]').length,
        headings:[...el.querySelectorAll('h1,h2,h3')].slice(0,12).map(n=>({tag:n.tagName,text:n.textContent.trim().slice(0,100)})),
        titleMatch:el.textContent.includes('Thêm lớp bảo vệ.'),
        previewError:el.innerText.slice(0,180)
      }),{},{timeout:3000}).catch(()=>({bodyUnavailable:true}));
      console.log('ESC_BROWSER_DNS_PREVIEW_DIAGNOSTICS='+JSON.stringify(diagnostics));
      throw error;
    }
    const editor=popup.locator('#esc-vb-edit-title');
    const outlines=preview.locator('[data-esc-vb-page-text-outline]');
    if(await outlines.count())throw Error('Page text outlined before selection');
    async function clickPageText(expected){
      const point=await heading.evaluate((el,expected)=>{
        const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
        let node;
        while((node=walker.nextNode())){
          if(node.nodeValue.trim()!==expected||node.parentElement.closest('[data-tablepress-preview]'))continue;
          node.parentElement.scrollIntoView({block:'center',behavior:'instant'});
          const range=document.createRange();range.selectNodeContents(node);
          const headerBottom=Math.max(0,document.querySelector('#main-header')?.getBoundingClientRect().bottom||0);
          for(const r of range.getClientRects()){
            const x=(r.left+r.right)/2,y=(r.top+r.bottom)/2;
            const hit=document.elementFromPoint(x,y);
            if(y>headerBottom&&y<innerHeight&&x>=0&&x<innerWidth&&hit&&node.parentElement.contains(hit))
              return {x,y};
          }
        }
        return null;
      },expected);
      if(!point)throw Error('No exposed native text token in DNS Shield: '+expected);
      const box=await popup.locator('#esc-vb-frame').boundingBox();
      if(!box)throw Error('Preview iframe has no bounds');
      await popup.mouse.click(box.x+point.x,box.y+point.y);
      await popup.waitForFunction(v=>{
        const e=document.getElementById('esc-vb-edit-title');
        return e&&!e.disabled&&e.value.trim()===v&&e.getClientRects().length>0;
      },expected,{timeout:25000});
      await outlines.first().waitFor({state:'visible',timeout:10000});
      // Geometry is independently taken from the real text node's Range.
      const painted=await heading.evaluate((el,expected)=>{
        const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
        let node;
        while((node=walker.nextNode())){
          if(node.nodeValue.trim()!==expected)continue;
          const range=document.createRange();range.selectNodeContents(node);
          const rects=[...range.getClientRects()].filter(r=>r.width>0&&r.height>0);
          const marks=[...document.querySelectorAll('[data-esc-vb-page-text-outline]')];
          return rects.length>0&&marks.length===rects.length&&rects.every((r,i)=>{
            const m=marks[i],b=m.getBoundingClientRect(),s=getComputedStyle(m);
            return s.borderTopStyle==='dashed'&&s.borderTopColor==='rgb(37, 99, 235)'&&
              s.pointerEvents==='none'&&Math.abs(b.top-(r.top-3))<2&&
              Math.abs(b.left-Math.max(0,r.left-3))<2&&Math.abs(b.width-(r.width+6))<2&&
              Math.abs(b.height-(r.height+6))<2;
          });
        }
        return false;
      },expected);
      if(!painted)throw Error('Page outline did not match the selected text token: '+expected);
    }
    await clickPageText('Thêm lớp bảo vệ.');
    await clickPageText('Hạn chế lộ IP gốc.');
    const before=await editor.inputValue();
    const draft=before+' [ESC QA DRAFT]';
    await editor.fill(draft);
    await heading.filter({hasText:'[ESC QA DRAFT]'}).waitFor({state:'visible',timeout:10000});
    await popup.locator('#esc-vb-edit-cancel').click();
    await popup.waitForFunction(v=>document.getElementById('esc-vb-edit-title')?.value===v,before);
    if((await heading.textContent()).includes('[ESC QA DRAFT]'))throw Error('Page draft was not restored');
    await outlines.first().waitFor({state:'visible',timeout:10000});
    if(pageWrites)throw Error('Unexpected CMS mutation during Page outline QA');
    console.log('ESC_BROWSER_WP_EDITOR_TEXT_OUTLINE=PASS page='+requested+' tokens=2 cancel=PASS writes=0');

  }finally{await popup.close();}
  const builderUrl=origin+'/wp-admin/edit.php?post_type=page&page=esc-visual-builder';
  await page.goto(builderUrl,{waitUntil:'domcontentloaded',timeout:60000});
  await requireVisible(page.locator('#esc-vb-frame'),'Builder iframe');
  await requireVisible(page.locator('.esc-vb-sidebar'),'Inspector sidebar');
  const skeleton=page.locator('#esc-vb-selection-skeleton');
  if(await skeleton.count()!==1)throw Error('Selection skeleton missing');
  const cacheExists=await page.evaluate(()=>typeof window.escVBSelectionCache?.load==='function');
  if(!cacheExists)throw Error('Inspector cache not initialized');
  console.log('ESC_BROWSER_ADMIN_INSPECTOR=PASS');
  const frame=page.frameLocator('#esc-vb-frame');
  await frame.locator('[data-tablepress-preview]').first().waitFor({state:'attached',timeout:45000});
  await page.waitForFunction(()=>window.escVBEditableRules&&typeof window.escVBEditableRules==='object',null,{timeout:20000});
  const ruleSnapshot=await page.evaluate(()=>window.escVBEditableRules);
  if(!ruleSnapshot||typeof ruleSnapshot!=='object')throw Error('Missing authorized editable rule snapshot');
  console.log('ESC_BROWSER_READY_RULE_SNAPSHOT=PASS');
  // Inspect only the schema of the actual locale-specific shared footer
  // sources. No values, tickets, URLs or credentials are printed.
  const footerSchema=await page.evaluate(async()=>{
    const url=new URL(document.querySelector('#esc-vb-frame').src);
    const page_id=Number(url.pathname.split('/').filter(Boolean).pop());
    const ticket=url.searchParams.get('ticket');
    if(!Number.isSafeInteger(page_id)||!ticket)throw Error('Missing Builder read context');
    const out=[];
    for(const table_id of ['pub_footer_00_vi','pub_footer_01_vi','pub_footer_00_en','pub_footer_01_en','home_01','home_03']){
      const res=await fetch('/wp-json/esc-builder/v1/table-source',{method:'POST',cache:'no-store',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({page_id,ticket,table_id})});
      if(!res.ok){out.push({id:table_id,status:res.status});continue;}
      const raw=(await res.json()).table;
      const items=Array.isArray(raw?.items)?raw.items:[];
      const fields=[...new Set(items.flatMap(item=>Object.keys(item)))];
      out.push({id:table_id,api:['Page','Product','ProductCategory',''].includes(raw?.meta?.api)?raw.meta.api||'static':'other',fields,count:items.length,
        plainFields:fields.filter(field=>items.some(item=>typeof item[field]==='string'&&item[field].trim()&&!/<[^>]+>/.test(item[field])))});
    }
    return out;
  });
  console.log('ESC_BROWSER_FOOTER_SCHEMA='+JSON.stringify(footerSchema));
  // Test the positive permission path, not "editable OR readonly".
  // Never publish a QA string or modify a WordPress record.
  const textReads=new Map();
  const readCounts=new Map();
  const itemReads=new Map(),itemReadCounts=new Map(),loadingChecks=[];
  const pending=[];
  const authorizedReads=new Map();
  page.on('response',res=>{
    const url=new URL(res.url());
    if(url.origin!==origin)return;
    if(url.pathname.endsWith('/esc-builder/v1/item-schema')){
      pending.push((async()=>{
        const id=res.request().postDataJSON()?.table_id;
        if(!id)return;
        itemReadCounts.set(id,(itemReadCounts.get(id)||0)+1);
        if(res.ok())itemReads.set(id,await res.json());
      })().catch(()=>{}));
      return;
    }
    if(!url.pathname.endsWith('/esc-builder/v1/editable-text'))return;
    pending.push((async()=>{
      if(!res.ok())return;
      const data=await res.json();
      if(!data?.table_id||!Array.isArray(data.rows))return;
      textReads.set(data.table_id,data);
      authorizedReads.set(data.table_id,{url:res.url(),body:res.request().postDataJSON(),nonce:res.request().headers()['x-wp-nonce']});
      readCounts.set(data.table_id,(readCounts.get(data.table_id)||0)+1);
    })().catch(()=>{}));
  });
  let blockedWrites=0;
  await page.route('**/wp-json/esc-builder/v1/**',async route=>{
    const path=new URL(route.request().url()).pathname.split('/').pop();
    if(/^(save-|create-|insert-|add-|delete-|swap-|duplicate-|update-)/.test(path)){
      blockedWrites++;
      return route.abort();
    }
    if(path==='item-schema'){
      const id=route.request().postDataJSON()?.table_id;
      if(id==='home_01'){
        const result=await page.evaluate(()=>{
          const sidebar=document.querySelector('.esc-vb-sidebar');
          return sidebar?.getAttribute('data-esc-vb-loading')==='true'&&
            [...sidebar.children].every(el=>el.id==='esc-vb-selection-skeleton'?getComputedStyle(el).display!=='none':getComputedStyle(el).display==='none');
        });
        loadingChecks.push(result);
      }
    }
    return route.continue();
  });
  await page.evaluate(()=>{
    window.__escQaClick=null;
    window.addEventListener('message',e=>{
      if(e.source!==document.querySelector('#esc-vb-frame')?.contentWindow ||
         e.origin!=='https://esc.vn'||e.data?.type!=='esc-vb-section')return;
      const d=e.data.section||{};
      window.__escQaClick={table:d.tableId,field:d.field,row:d.row};
    });
  });
  const markers='[data-tablepress-preview] [data-esc-builder-cell-row][data-esc-builder-cell-field], [data-tablepress-preview] [data-esc-builder-field]';
  const list=frame.locator(markers);
  const candidates=await list.evaluateAll((nodes,rules)=>nodes.map((node,index)=>{
    const owner=node.closest('[data-tablepress-preview]');
    const table=owner?.getAttribute('data-tablepress-preview');
    const field=node.getAttribute('data-esc-builder-cell-field')||node.getAttribute('data-esc-builder-field');
    const raw=node.getAttribute('data-esc-builder-cell-row')??node.closest('[data-esc-builder-row]')?.getAttribute('data-esc-builder-row');
    const row=raw!=null&&raw!==''?Number(raw):null;
    const rule=rules[table]||{};
    const allowed=field==='section_title'?rule.section_title===true:
      rule.text?.includes(field)||(field==='title'&&rule.editor_mode==='rows_title');
    const visible=node.getClientRects().length>0&&getComputedStyle(node).visibility!=='hidden';
    return {index,table,field,row,allowed,visible,mode:rule.editor_mode,hasText:!!node.textContent.trim()};
  }).filter(x=>x.visible&&x.allowed&&x.hasText&&
    (Number.isSafeInteger(x.row)||x.field==='section_title'||x.mode==='intro')),ruleSnapshot);
  console.log('ESC_BROWSER_EDITABLE_CANDIDATES='+JSON.stringify(candidates.slice(0,30)));
  // Scroll explicitly away from the sticky site header, then use a normal
  // trusted Playwright pointer click (no force or DOM dispatch).
  const clickPreview=async(loc,options={})=>{
    // The iframe has a sticky header and an outer scrolling admin layout.
    // Find a genuinely exposed pixel of the intended element after scrolling,
    // rather than asking Playwright to keep recentering beneath the header.
    const deadline=Date.now()+12000;
    let last;
    while(Date.now()<deadline){
      last=await loc.evaluate((node,options)=>{
        const preferred=options.position||null;
        const header=document.querySelector('#main-header');
        const top=Math.max(0,header?.getBoundingClientRect().bottom||0);
        const initial=node.getBoundingClientRect();
        const center=top+Math.max(20,(innerHeight-top)/2);
        window.scrollBy({top:initial.top+Math.min(initial.height/2,80)-center,behavior:'instant'});
        const r=node.getBoundingClientRect();
        const minY=Math.max(r.top+3,top+8),maxY=Math.min(r.bottom-3,innerHeight-8);
        const minX=Math.max(r.left+3,3),maxX=Math.min(r.right-3,innerWidth-8);
        const candidates=[
          preferred&&{x:r.left+preferred.x,y:r.top+preferred.y},
          {x:(minX+maxX)/2,y:(minY+maxY)/2},
          {x:minX+1,y:minY+1},
          {x:maxX-1,y:minY+1},
          {x:minX+1,y:maxY-1},
          {x:maxX-1,y:maxY-1},
        ].filter(Boolean);
        // A section may have no empty corner, but still have real padding
        // or inter-card gaps. Probe the exposed area without clicking it.
        if(options.blank){
          for(let y=minY;y<=maxY;y+=8){
            for(let x=minX;x<=maxX;x+=8)candidates.push({x,y});
          }
        }
        for(const p of candidates){
          if(p.x<minX||p.x>maxX||p.y<minY||p.y>maxY)continue;
          const hit=document.elementFromPoint(p.x,p.y);
          const owner=hit?.closest('[data-tablepress-preview]');
          if(options.blank && (owner!==node || hit?.closest('[data-esc-builder-row],[data-esc-builder-cell-field],[data-esc-builder-field],[data-esc-builder-image-row],article,li,a,button,input,select,textarea,[role="button"],[role="tab"]')))continue;
          if(hit&&(hit===node||node.contains(hit)))
            return {ok:true,x:p.x-r.left,y:p.y-r.top,top,viewport:innerHeight};
        }
        return {ok:false,top,viewport:innerHeight,rect:{top:r.top,bottom:r.bottom}};
      },options);
      if(last.ok){
        const bounds=await loc.boundingBox();
        if(!bounds)throw Error('Preview target lost its bounding box');
        await page.mouse.click(bounds.x+last.x,bounds.y+last.y);
        return;
      }
      await page.waitForTimeout(120);
    }
    throw Error('No exposed click point in Preview: '+JSON.stringify(last));
  };
  const select=async(candidate)=>{
    const loc=list.nth(candidate.index);
    await page.evaluate(()=>{window.__escQaClick=null});
    await clickPreview(loc);
    await page.waitForFunction(
      c=>window.__escQaClick?.table===c.table&&window.__escQaClick?.field===c.field&&window.__escQaClick?.row===c.row,
      candidate,{timeout:10000}
    );
    await page.waitForFunction(()=>document.querySelector('.esc-vb-sidebar')?.getAttribute('data-esc-vb-loading')!=='true',null,{timeout:25000,polling:100});
    await Promise.all(pending);
    return loc;
  };
  const editor=page.locator('#esc-vb-text-editor');
  const textarea=page.locator('#esc-vb-edit-title');
  const normalized=v=>String(v??'').replace(/\s+/g,' ').trim();
  async function verifyCandidate(candidate){
    const loc=await select(candidate);
    const schema=textReads.get(candidate.table);
    if(!schema)throw Error('Missing independent source read: '+candidate.table);
    const row=candidate.field==='section_title'&&candidate.row===null?schema.section_title:
      schema.rows.find(r=>(candidate.mode==='intro'||r.row===candidate.row)&&
        (r.field===candidate.field||(!r.field&&candidate.field==='title'&&candidate.mode==='rows_title')));
    if(!row?.editable||!normalized(row.title))return null;
    const context=JSON.stringify({table:candidate.table,row:candidate.row,field:candidate.field});
    if(!await editor.isVisible()||await textarea.isDisabled())
      throw Error('Canonical editable field not available: '+context);
    if(await textarea.inputValue()!==row.title)throw Error('Wrong canonical text row selected: '+context);
    await loc.locator('xpath=self::*[@data-esc-vb-text-selected]').waitFor({state:'attached',timeout:8000});
    console.log('ESC_BROWSER_EDITABLE_FIELD_BLUE=PASS '+context);
    return {candidate,loc,row};
  }
  // Each of the four newly mapped homepage components must expose a verified
  // writable literal field. Also check both metadata headings independently.
  for(const [table,field] of [['home_00','title1'],['home_01','name'],['home_01','section_title'],
    ['home_02','label'],['home_03','label'],['home_03','section_title']]){
    const selected=candidates.find(c=>c.table===table&&c.field===field);
    if(!selected)throw Error('Expected homepage field marker missing: '+table+':'+field);
    if(!await verifyCandidate(selected))throw Error('Expected literal source field not editable: '+table+':'+field);
  }
  let positive=null;
  for(const candidate of candidates.filter(c=>c.table==='home_06').slice(0,20)){
    positive=await verifyCandidate(candidate);
    if(positive)break;
  }
  if(!positive)throw Error('No independently verified writable field was tested');
  if(!await page.locator('#esc-vb-item-unsupported').isVisible()||await page.locator('#esc-vb-item-actions').isVisible())
    throw Error('Key-value section exposed unsupported item actions');
  if(!await page.locator('#esc-vb-text-editor').isVisible())throw Error('Readonly item capability incorrectly hid editable field');
  console.log('ESC_BROWSER_ITEM_UNSUPPORTED=PASS');
  const {candidate,loc,row}=positive;
  const oldValue=await textarea.inputValue();
  const oldText=normalized(await loc.textContent());
  // A local draft and its cancel are safe; the actual Save button is not clicked.
  if(oldText===normalized(oldValue)&&oldValue.length<2700){
    const draft=oldValue+' [ESC QA DRAFT]';
    await textarea.fill(draft);
    await loc.filter({hasText:'[ESC QA DRAFT]'}).waitFor({state:'visible',timeout:10000});
    if(await page.locator('#esc-vb-edit-save').isDisabled())throw Error('Draft did not enable Save');
    await page.locator('#esc-vb-edit-cancel').click();
    await page.waitForFunction(v=>document.querySelector('#esc-vb-edit-title')?.value===v,oldValue);
    if(normalized(await loc.textContent())!==oldText)throw Error('Cancel did not restore preview');
    console.log('ESC_BROWSER_DRAFT_CANCEL=PASS');
  }else{
    throw Error('Verified field lacks a plain exact DOM text for draft/cancel validation');
  }
  const readsBefore=readCounts.get(candidate.table)||0;
  // ExtractHTML emits an outer source wrapper and Home_01 emits its own
  // inner section marker. Select the actual rendered service section.
  const blank=frame.locator('section[data-tablepress-preview="home_01"]').filter({
    has:frame.locator('#home01-grid-anim')
  });
  if(await blank.count()!==1)throw Error('Expected unique rendered home_01 service section');
  await page.evaluate(()=>{window.__escQaClick=null});
  await clickPreview(blank,{position:{x:8,y:8},blank:true});
  await page.waitForFunction(()=>window.__escQaClick?.table==='home_01'&&
    window.__escQaClick.field===null&&window.__escQaClick.row===null,null,{timeout:10000});
  await blank.locator('xpath=self::*[@data-esc-builder-selected]').waitFor({state:'attached',timeout:10000});
  if(await blank.locator('[data-esc-vb-text-selected]').count())throw Error('Unexpected editable selection on section background');
  await page.waitForFunction(()=>document.querySelector('#esc-vb-text-editor')?.style.display==='none',null,{timeout:10000});
  console.log('ESC_BROWSER_SECTION_READONLY=PASS');
  const cacheStart=Date.now();
  await select(candidate);
  console.log('ESC_BROWSER_CACHE_RESELECT_MS='+(Date.now()-cacheStart));
  if(!await editor.isVisible()||await textarea.inputValue()!==oldValue)
    throw Error('Cached selection lost canonical editor state');
  if((readCounts.get(candidate.table)||0)!==readsBefore)throw Error('Repeated selection refetched cached source');
  console.log('ESC_BROWSER_RESELECT_CACHE=PASS');
  // The shared Footer is explicitly bound to the current Page's actual locale.
  for(const [table,field] of [['pub_footer_00_vi','title'],...['label','office','address','tel','email','btn'].map(field=>['pub_footer_01_vi',field])]){
    const selected=candidates.find(c=>c.table===table&&c.field===field);
    if(!selected)throw Error('Expected Footer field marker missing: '+table+':'+field);
    if(!await verifyCandidate(selected))throw Error('Footer literal field not editable: '+table+':'+field);
  }
  if(Object.keys(ruleSnapshot).some(id=>/^pub_footer_0[01]_en$/.test(id)))throw Error('English Footer permission leaked into Vietnamese Page');
  const footerRead=authorizedReads.get('pub_footer_00_vi');
  if(!footerRead?.nonce||!footerRead?.body?.ticket)throw Error('Missing authorized Footer source read context');
  for(const [url,table_id] of [[footerRead.url,'pub_footer_00_en'],[footerRead.url.replace(/editable-text$/,'item-schema'),'pub_footer_00_vi']]){
    const result=await page.request.post(url,{data:{...footerRead.body,table_id},headers:{'X-WP-Nonce':footerRead.nonce}});
    if(result.status()!==403)throw Error('Footer scope rejection expected: '+table_id+' HTTP '+result.status());
  }
  console.log('ESC_BROWSER_FOOTER_SCOPE_READONLY=PASS');
  const settle=()=>page.waitForFunction(()=>document.querySelector('.esc-vb-sidebar')?.getAttribute('data-esc-vb-loading')!=='true',null,{timeout:25000});
  // Exercise the real direct-item picker, but stop before Save.
  const service=frame.locator('[data-tablepress-preview="home_01"] [data-esc-builder-row]');
  if(await service.count()<2)throw Error('Service grid lacks two mapped items');
  const sourceCard=service.nth(0),targetCard=service.nth(1);
  const initialCardText=await service.allTextContents();
  const sourceRow=Number(await sourceCard.getAttribute('data-esc-builder-row'));
  const selectServiceCard=async()=>{
    await page.evaluate(()=>{window.__escQaClick=null;});
    await clickPreview(sourceCard,{position:{x:6,y:6}});
    // postMessage is asynchronous. An idle sidebar alone can still be
    // showing the previous Footer selection before the new click arrives.
    try{
      await page.waitForFunction(row=>window.__escQaClick?.table==='home_01'&&
        window.__escQaClick?.row===row&&
        document.getElementById('esc-vb-item-context')?.textContent.startsWith('home_01 · dòng '+(row+1))&&
        document.querySelector('.esc-vb-sidebar')?.getAttribute('data-esc-vb-loading')!=='true',
        sourceRow,{timeout:15000});
    }catch(error){
      console.log('ESC_BROWSER_ITEM_SELECTION_DIAGNOSTIC='+JSON.stringify(await page.evaluate(()=>({
        click:window.__escQaClick,context:document.getElementById('esc-vb-item-context')?.textContent,
        status:document.getElementById('esc-vb-item-status')?.textContent,
        unsupported:document.getElementById('esc-vb-item-unsupported-reason')?.textContent,
        panelHidden:document.getElementById('esc-vb-item-panel')?.hidden,
        busy:document.querySelector('.esc-vb-sidebar')?.getAttribute('data-esc-vb-loading')
      }))));
      throw error;
    }
  };
  await selectServiceCard();
  await Promise.all(pending);
  const itemSchema=itemReads.get('home_01');
  if(!itemSchema||itemSchema.count<2)throw Error('Missing canonical item schema read on selection');
  if(!loadingChecks.length||!loadingChecks.every(Boolean))throw Error('Cold item selection failed to mask all inspector tools');
  const itemPanel=page.locator('#esc-vb-item-panel');
  if(!await itemPanel.isVisible()||await page.locator('#esc-vb-item-unsupported').isVisible())throw Error('Supported item panel not shown: '+JSON.stringify(await page.evaluate(()=>({
    context:document.getElementById('esc-vb-item-context')?.textContent,
    status:document.getElementById('esc-vb-item-status')?.textContent,
    unsupported:document.getElementById('esc-vb-item-unsupported-reason')?.textContent,
    hidden:document.getElementById('esc-vb-item-panel')?.hidden
  }))));
  for(const id of ['#esc-vb-item-new','#esc-vb-item-duplicate','#esc-vb-item-delete','#esc-vb-item-sort-open']){
    if(!await page.locator(id).isVisible()||await page.locator(id).isDisabled())throw Error('Supported item action unavailable: '+id);
  }
  const beforeItemRead=itemReadCounts.get('home_01')||0;
  await selectServiceCard();
  await Promise.all(pending);
  if((itemReadCounts.get('home_01')||0)!==beforeItemRead)throw Error('Cached item selection made a duplicate schema request');
  console.log('ESC_BROWSER_ITEM_SCHEMA='+JSON.stringify({count:itemSchema.count,cache:'PASS',loading:'PASS',capabilities:'PASS'}));
  await page.locator('#esc-vb-item-sort-open').click({timeout:20000});
  try{
    await frame.locator('[data-esc-vb-item-source]').first().waitFor({state:'attached',timeout:12000});
  }catch(error){
    console.log('ESC_BROWSER_ITEM_PICK_STATUS='+JSON.stringify({
      status:await page.locator('#esc-vb-item-sort-status').textContent(),
      context:await page.locator('#esc-vb-item-context').textContent(),
      rows:await service.evaluateAll(nodes=>nodes.map(n=>n.getAttribute('data-esc-builder-row')))
    }));
    throw error;
  }
  await clickPreview(targetCard,{position:{x:6,y:6}});
  await frame.locator('[data-esc-vb-item-target]').first().waitFor({state:'attached',timeout:10000});
  await page.waitForFunction(()=>!document.querySelector('#esc-vb-item-sort-save')?.disabled,null,{timeout:10000});
  if(await page.locator('#esc-vb-item-sort-preview-list').isVisible())throw Error('Unexpected list fallback in direct item picker');
  await page.locator('#esc-vb-item-sort-cancel').click();
  await frame.locator('[data-esc-vb-item-source],[data-esc-vb-item-target]').first().waitFor({state:'detached',timeout:10000});
  if(JSON.stringify(await service.allTextContents())!==JSON.stringify(initialCardText))throw Error('Item picker cancel changed content/order');
  console.log('ESC_BROWSER_DIRECT_ITEM_PICK_CANCEL=PASS');
  // Use the independently authorized section-order response to choose a real,
  // compatible target. Cancel without invoking the write route.
  const sectionOrderResponse=page.waitForResponse(res=>res.url().startsWith(origin+'/')&&
    new URL(res.url()).pathname.endsWith('/esc-builder/v1/section-order')&&res.ok(),{timeout:30000});
  await selectServiceCard();
  const initialSections=await frame.locator('[data-tablepress-preview]').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('data-tablepress-preview')));
  await page.locator('#esc-vb-section-order-open').click({timeout:20000});
  const order=await (await sectionOrderResponse).json();
  const allowedTargets=(order.swappable?.home_01||[]).filter(id=>initialSections.includes(id));
  const to=allowedTargets.includes('home_03')?'home_03':allowedTargets[0];
  if(!to||!order.can_reorder||!/^[a-zA-Z0-9_-]+$/.test(to))throw Error('No authorized section target for home_01');
  await frame.locator('[data-esc-vb-swap-source]').first().waitFor({state:'attached',timeout:20000});
  // Section pick mode consumes clicks anywhere inside the real destination,
  // including its inner marker. Unlike normal inspection it does not need
  // an empty pixel; verify the resulting exact source/target identities.
  await clickPreview(frame.locator('[data-tablepress-preview="'+to+'"]').first(),{position:{x:8,y:8}});
  await frame.locator('[data-tablepress-preview="home_01"][data-esc-vb-swap-source]').first().waitFor({state:'attached',timeout:10000});
  await frame.locator('[data-tablepress-preview="'+to+'"][data-esc-vb-swap-target]').first().waitFor({state:'attached',timeout:10000});
  await page.waitForFunction(()=>!document.querySelector('#esc-vb-section-order-save')?.disabled,null,{timeout:10000});
  await page.locator('#esc-vb-section-order-cancel').click();
  await frame.locator('[data-esc-vb-swap-source],[data-esc-vb-swap-target]').first().waitFor({state:'detached',timeout:10000});
  const finalSections=await frame.locator('[data-tablepress-preview]').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('data-tablepress-preview')));
  if(JSON.stringify(finalSections)!==JSON.stringify(initialSections))throw Error('Section picker cancel changed layout');
  console.log('ESC_BROWSER_DIRECT_SECTION_PICK_CANCEL=PASS');
  if(blockedWrites)throw Error('Unexpected CMS write attempted in read-only QA');
  console.log('ESC_BROWSER_CMS_WRITES=0');
  console.log('ESC_BROWSER_VISUAL_BUILDER_QA_PASS=PASS');
} finally {
  await browser.close();
}
