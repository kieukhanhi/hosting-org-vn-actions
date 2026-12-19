import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';

const HOST='https://admin.esc.vn';
const PAGE_ID=606;
const TABLE_ID='khuyenmai_00';
const SHORTCODE='[table id=khuyenmai_00 /]';
const fields=[
  'promotion_id','title','category','image','description','content','offer','coupon',
  'start_date','end_date','featured','enabled','badge','button','link'
];
const requiredLegacyTitles=[
  'ĐÓN GIÁNG SINH – RINH QUÀ LUNG LINH',
  'DEAL HOT KHÔNG THỂ BỎ LỠ!',
  'Tên Miền Việt Nam Giá Tốt Nhất',
  'Tặng Tên Miền .IO.VN',
  'Tên Miền Quốc Tế Giá Tốt Nhất',
  'GlobalSign Alpha SSL',
  'Miễn phí .BIZ.VN'
];

const dir='promotion-step7-cms-evidence';
fs.mkdirSync(dir,{recursive:true});
const evidence={
  step:7,
  scope:'WRITE_SCOPE: WordPress Page 606 content only; native ESC Table Insert Code; no product/coupon/media/menu/SEO writes; no build',
  pageId:PAGE_ID,
  tableId:TABLE_ID,
  changed:0,
  skipped_unchanged:0,
  temporary_created:0,
  cleanup_remaining:0,
  checks:{},
  status:'RUNNING'
};
const save=()=>fs.writeFileSync(dir+'/result.json',JSON.stringify(evidence,null,2));
const count=(s,x)=>String(s||'').split(x).length-1;
const plain=v=>String(v??'').replace(/\s+/g,' ').trim();

async function main(){
  save();
  const {WP_ADMIN_URL,WP_ADMIN_USERNAME,WP_ADMIN_PASSWORD}=process.env;
  assert.ok(WP_ADMIN_URL&&WP_ADMIN_USERNAME&&WP_ADMIN_PASSWORD,'WordPress credentials unavailable');
  assert.equal(new URL(WP_ADMIN_URL.includes('://')?WP_ADMIN_URL:'https://'+WP_ADMIN_URL).origin,HOST,'Unexpected WordPress host');

  const browser=await chromium.launch({headless:true});
  const context=await browser.newContext();
  const page=await context.newPage();
  try{
    await page.goto(HOST+'/wp-admin/',{waitUntil:'domcontentloaded',timeout:60000});
    if(await page.locator('#user_login').isVisible().catch(()=>false)){
      await page.locator('#user_login').fill(WP_ADMIN_USERNAME);
      await page.locator('#user_pass').fill(WP_ADMIN_PASSWORD);
      const body=await page.locator('#loginform').innerText();
      const m=body.match(/(\d+)\s*([+\-x×*])\s*(\d+)\s*(?:=|\?)/i);
      if(m){
        const f=page.locator('#loginform input[name*="captcha" i],#loginform input[id*="captcha" i],#loginform input[name*="math" i],#loginform input[type="number"]').first();
        assert.ok(await f.count(),'Unsupported login verification');
        const a=Number(m[1]),b=Number(m[3]);
        await f.fill(String(m[2]==='+'?a+b:m[2]==='-'?a-b:a*b));
      }
      await Promise.all([
        page.waitForNavigation({waitUntil:'domcontentloaded',timeout:60000}),
        page.locator('#wp-submit').click()
      ]);
    }
    assert.ok(page.url().includes('/wp-admin/')&&!page.url().includes('wp-login'),'WordPress login failed');

    const nonceRes=await context.request.get(HOST+'/wp-admin/admin-ajax.php?action=rest-nonce',{timeout:30000});
    assert.equal(nonceRes.status(),200,'REST nonce HTTP '+nonceRes.status());
    const nonce=(await nonceRes.text()).trim();
    assert.match(nonce,/^[a-f0-9]{10}$/,'REST nonce unavailable');

    async function api(path){
      const r=await context.request.get(HOST+path,{
        headers:{'X-WP-Nonce':nonce,Accept:'application/json'},
        timeout:30000
      });
      assert.equal(r.status(),200,'GET '+path+' HTTP '+r.status());
      return r.json();
    }

    const baseline=await api('/wp-json/wp/v2/pages/'+PAGE_ID+'?context=edit');
    assert.equal(baseline.id,PAGE_ID);
    assert.equal(baseline.slug,'khuyen-mai');
    assert.equal(baseline.status,'publish');
    const originalRaw=String(baseline.content?.raw??'');
    assert.ok(originalRaw,'Page 606 raw content missing');

    const table=await api('/wp-json/tablepress/v1/table/'+TABLE_ID);
    assert.equal(table.id,TABLE_ID);
    assert.deepEqual((table.fields||[]).map(x=>x.key),fields,'Promotion table schema mismatch');
    assert.equal(table.items?.length,7,'Promotion table row count mismatch');
    assert.equal(table.items.filter(x=>['1','true','yes','on'].includes(plain(x.featured).toLowerCase())).length,2,'Featured count mismatch');
    assert.equal(table.items.filter(x=>['1','true','yes','on'].includes(plain(x.enabled).toLowerCase())).length,7,'Enabled count mismatch');
    assert.ok(!table.meta?.api||table.meta.api===''||table.meta.api==='None','Promotion table must remain static S1');

    const baseSnapshot={
      title:baseline.title?.raw??'',
      slug:baseline.slug,
      status:baseline.status,
      excerpt:baseline.excerpt?.raw??'',
      acf:baseline.acf??{},
      yoastTitle:baseline.yoast_head_json?.title??null,
      yoastDescription:baseline.yoast_head_json?.description??null
    };
    evidence.checks.baseline={
      modified_gmt:baseline.modified_gmt,
      contentBytes:Buffer.byteLength(originalRaw),
      shortcodeCount:count(originalRaw,SHORTCODE),
      tableRows:table.items.length
    };
    save();

    const already=count(originalRaw,SHORTCODE);
    if(already===1){
      assert.ok(!requiredLegacyTitles.every(title=>originalRaw.includes(title)),'Legacy promotion HTML still present beside new ESC Table');
      evidence.skipped_unchanged=1;
      evidence.checks.nativeInsert='ALREADY_PRESENT';
    }else{
      assert.equal(already,0,'Duplicate promotion shortcode before migration');
      for(const title of requiredLegacyTitles){
        assert.ok(originalRaw.includes(title),'Legacy source changed; missing title: '+title);
      }
      assert.ok(/esc-modal-content|esc-promo|khuyến mãi/i.test(originalRaw),'Legacy promotion structure signature missing');

      await page.goto(HOST+'/wp-admin/post.php?post='+PAGE_ID+'&action=edit',{waitUntil:'domcontentloaded',timeout:60000});
      assert.equal(await page.locator('input[name=post_ID]').inputValue(),String(PAGE_ID),'Classic editor opened wrong Page');

      // Respect WordPress post locking. Never take over another editor's live
      // session. A stale lock normally expires by itself; retry for a bounded
      // window and abort with no CMS write if another editor keeps heartbeating.
      const lock=page.locator('#post-lock-dialog');
      const readLock=async()=>plain(await lock.locator('.currently-editing').textContent().catch(()=>''));
      // Core renders the lock owner in .currently-editing before its modal is
      // necessarily painted. Read that server-provided state instead of
      // visibility so an asynchronously shown overlay cannot race Insert Code.
      await page.waitForTimeout(1500);
      let lockDetected=false,lockText=await readLock();
      const lockDeadline=Date.now()+180000;
      while(lockText){
        lockDetected=true;
        evidence.checks.postLock={detected:true,waiting:true,text:lockText.slice(0,220)};
        save();
        if(Date.now()>=lockDeadline)break;
        await page.waitForTimeout(15000);
        await page.reload({waitUntil:'domcontentloaded',timeout:60000});
        assert.equal(await page.locator('input[name=post_ID]').inputValue(),String(PAGE_ID),'Classic editor reloaded wrong Page');
        await page.waitForTimeout(1000);
        lockText=await readLock();
      }
      assert.ok(!lockText,'Page 606 remains locked by an active editor; refusing takeover');
      evidence.checks.postLock={detected:lockDetected,cleared:true,text:''};
      save();

      const field=page.locator('#content');
      await field.waitFor({state:'attached',timeout:20000});
      await page.waitForFunction(
        ()=>typeof window.tablepress_open_shortcode_thickbox==='function'&&typeof window.send_to_editor==='function',
        undefined,{timeout:20000}
      );

      // Native Insert Code owns the generated ESC Table wrapper. Start from an
      // empty Page body because Promotion Center V2.0 fully replaces the old
      // hand-coded promotion cards, while all Page metadata remains untouched.
      await page.evaluate(()=>{
        const ed=window.tinymce?.get('content');
        if(ed?.initialized&&!ed.isHidden())ed.hide();
        window.wpActiveEditor='content';
      });
      await field.evaluate(el=>{
        el.value='';
        el.dispatchEvent(new Event('input',{bubbles:true}));
        el.dispatchEvent(new Event('change',{bubbles:true}));
        el.focus();
        el.setSelectionRange(0,0);
        window.wpActiveEditor='content';
      });

      const insert=page.locator('#qt_content_tablepress_quicktags_button');
      if(await insert.isVisible().catch(()=>false)) await insert.click();
      else await page.evaluate(()=>window.tablepress_open_shortcode_thickbox());

      const iframe=page.locator('#TB_iframeContent');
      await iframe.waitFor({state:'visible',timeout:15000});
      const src=await iframe.getAttribute('src');
      assert.ok(src,'Insert Code iframe source missing');
      const filtered=new URL(src,HOST);
      assert.equal(filtered.origin,HOST);
      filtered.searchParams.set('s',TABLE_ID);
      await iframe.evaluate((el,url)=>{el.src=url;},filtered.toString());

      const button=page.frameLocator('#TB_iframeContent').locator('.insert-shortcode[title="'+SHORTCODE+'"]');
      await button.waitFor({state:'visible',timeout:20000});
      assert.equal(await button.count(),1,'Expected one native Insert Code result');
      await button.click();

      await page.waitForFunction(sc=>document.querySelector('#content')?.value.includes(sc),SHORTCODE,{timeout:15000});
      const inserted=await field.inputValue();
      assert.equal(count(inserted,SHORTCODE),1,'Native Insert Code did not produce exactly one shortcode');

      const nativeBlock=await page.evaluate(({inserted,shortcode,tableId})=>{
        const doc=new DOMParser().parseFromString(inserted,'text/html');
        const blocks=doc.querySelectorAll('.tablepress-preview-wrap[data-table-id="'+tableId+'"]');
        if(blocks.length===1&&blocks[0].outerHTML.includes(shortcode))return blocks[0].outerHTML;
        if(blocks.length===0&&inserted.includes(shortcode))return shortcode;
        return null;
      },{inserted,shortcode:SHORTCODE,tableId:TABLE_ID});
      assert.ok(nativeBlock,'Could not identify native ESC Table block');
      assert.equal(count(nativeBlock,SHORTCODE),1);

      await field.evaluate((el,value)=>{
        el.value=value;
        el.dispatchEvent(new Event('input',{bubbles:true}));
        el.dispatchEvent(new Event('change',{bubbles:true}));
      },nativeBlock);

      // Re-read just before the only CMS write. Abort if another editor changed
      // Page 606 after our baseline.
      const latest=await api('/wp-json/wp/v2/pages/'+PAGE_ID+'?context=edit');
      assert.equal(latest.modified_gmt,baseline.modified_gmt,'Page 606 changed concurrently');
      assert.equal(String(latest.content?.raw??''),originalRaw,'Page 606 content changed concurrently');

      const response=await page.evaluate(async()=>{
        const form=document.querySelector('form#post');
        const content=document.querySelector('#content');
        if(!form||!content||form.querySelector('[name=post_ID]')?.value!=='606'||!form.querySelector('[name=_wpnonce]')?.value){
          throw Error('Native Page edit form unavailable');
        }
        const fd=new FormData(form);
        fd.set('action','editpost');
        fd.set('content',content.value);
        fd.set('post_status','publish');
        fd.set('original_post_status','publish');
        fd.set('save','Update');
        fd.delete('publish');
        const params=new URLSearchParams();
        for(const [k,v] of fd.entries()) if(typeof v==='string') params.append(k,v);
        const res=await fetch('/wp-admin/post.php',{
          method:'POST',
          credentials:'same-origin',
          body:params,
          redirect:'follow'
        });
        return {status:res.status,origin:new URL(res.url).origin,path:new URL(res.url).pathname};
      });
      assert.equal(response.status,200,'Native Page save HTTP '+response.status);
      assert.equal(response.origin,HOST);
      assert.equal(response.path,'/wp-admin/post.php');
      evidence.changed=1;
      evidence.checks.nativeInsert='PASS';
      evidence.checks.nativeSaveResponse=response;
      save();
    }

    const after=await api('/wp-json/wp/v2/pages/'+PAGE_ID+'?context=edit');
    const raw=String(after.content?.raw??'');
    assert.equal(count(raw,SHORTCODE),1,'Page readback must own exactly one khuyenmai_00 shortcode');
    for(const title of requiredLegacyTitles){
      assert.ok(!raw.includes(title),'Legacy card content remains after migration: '+title);
    }
    assert.ok(raw===SHORTCODE || (raw.includes('tablepress-preview-wrap')&&raw.includes(SHORTCODE)),'Unexpected Page 606 content after native insert');

    const afterSnapshot={
      title:after.title?.raw??'',
      slug:after.slug,
      status:after.status,
      excerpt:after.excerpt?.raw??'',
      acf:after.acf??{},
      yoastTitle:after.yoast_head_json?.title??null,
      yoastDescription:after.yoast_head_json?.description??null
    };
    assert.deepEqual(afterSnapshot,baseSnapshot,'Page metadata/SEO changed outside Step 7 content scope');

    const tableAfter=await api('/wp-json/tablepress/v1/table/'+TABLE_ID);
    assert.deepEqual(tableAfter,table,'khuyenmai_00 changed during Page integration');

    evidence.checks.readback={
      modified_gmt:after.modified_gmt,
      shortcodeCount:count(raw,SHORTCODE),
      nativeWrapper:raw.includes('tablepress-preview-wrap'),
      legacyContentRemoved:true,
      pageMetadataUnchanged:true,
      tableUnchanged:true
    };
    evidence.status='STEP7_CMS_PASS';
    save();
    console.log('PROMOTION_STEP7_CMS_PASS',JSON.stringify(evidence));
  }catch(error){
    evidence.status='STEP7_CMS_FAIL';
    evidence.error=String(error?.stack||error?.message||error).slice(0,4000);
    save();
    console.error('PROMOTION_STEP7_CMS_FAIL',evidence.error);
    throw error;
  }finally{
    await page.close().catch(()=>{});
    await context.close().catch(()=>{});
    await browser.close().catch(()=>{});
  }
}

await main();
