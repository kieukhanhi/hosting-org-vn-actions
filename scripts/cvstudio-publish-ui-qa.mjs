import { chromium } from 'playwright';

const assert=(ok,message)=>{if(!ok)throw Error(message)};
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFUlEQVR4nGP8////fwYGBgYmBigAAD34BADaOyqcAAAAAElFTkSuQmCC','base64');
function crc32(data){let crc=0xffffffff;for(const b of data){crc^=b;for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return (crc^0xffffffff)>>>0;}
function zipArchive(files){
  const body=[],central=[];let offset=0;
  for(const [name,raw] of Object.entries(files)){
    const filename=Buffer.from(name),data=Buffer.isBuffer(raw)?raw:Buffer.from(raw),crc=crc32(data);
    const head=Buffer.alloc(30),entry=Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50);head.writeUInt16LE(20,4);head.writeUInt32LE(crc,14);
    head.writeUInt32LE(data.length,18);head.writeUInt32LE(data.length,22);
    head.writeUInt16LE(filename.length,26);
    entry.writeUInt32LE(0x02014b50);entry.writeUInt16LE(20,4);entry.writeUInt16LE(20,6);
    entry.writeUInt32LE(crc,16);entry.writeUInt32LE(data.length,20);
    entry.writeUInt32LE(data.length,24);entry.writeUInt16LE(filename.length,28);
    entry.writeUInt32LE(offset,42);
    body.push(head,filename,data);central.push(entry,filename);
    offset+=head.length+filename.length+data.length;
  }
  const cd=Buffer.concat(central),end=Buffer.alloc(22);
  const n=Object.keys(files).length;
  end.writeUInt32LE(0x06054b50);end.writeUInt16LE(n,8);end.writeUInt16LE(n,10);
  end.writeUInt32LE(cd.length,12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...body,cd,end]);
}
const manifest={id:'QA02',version:'1.0.0',name:'ESC Text Selection QA',
  engine:'esc-cv-v1',schema:'esc-cv-v1',entry:'index.html',stylesheet:'style.css',
  sample:'sample.json',preview:'preview.png'};
const zip=zipArchive({
  'template.json':JSON.stringify(manifest),
  'index.html':'<main><h1>{{profile.fullName}}</h1>{{#each experiences}}<section><h2>{{position}}</h2><p>{{description}}</p></section>{{/each}}</main>',
  'style.css':'body{padding:30px;font:18px Arial,sans-serif}h1{font-size:32px}',
  'sample.json':JSON.stringify({profile:{fullName:'Demo User'},experiences:[{position:'Frontend Developer',description:'Build web products'}]}),
  'preview.png':png
});
const browser=await chromium.launch({headless:true});
const page=await browser.newPage({viewport:{width:1366,height:900}});
const errors=[];page.on('pageerror',e=>errors.push(e.message));
let published=null,issued=0,certificateChecked=null;
// Real production session must be CORS-accessible from esc.vn. This never
// submits credentials or performs an FTP transfer.
await page.goto('https://esc.vn/tao-cv-truc-tuyen/',{waitUntil:'domcontentloaded',timeout:60000});
const realSession=await page.evaluate(async()=>{
  const result=await fetch('https://admin.esc.vn/wp-json/esc-cv/v1/publish/session',{
    method:'GET',mode:'cors',credentials:'omit',cache:'no-store'
  });
  return {status:result.status,data:await result.json()};
});
assert(realSession.status===200&&realSession.data?.protocol==='FTPS'&&
  typeof realSession.data?.token==='string'&&realSession.data.token.length>50,
  'Real WordPress publish session must pass browser CORS with a signed token');
console.log('REAL WP PUBLISH SESSION BROWSER CORS PASS');
await page.route('https://admin.esc.vn/wp-json/esc-cv/v1/publish/**',async route=>{
  const req=route.request();
  const headers={
    'Access-Control-Allow-Origin':'https://esc.vn',
    'Access-Control-Allow-Methods':'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers':'Content-Type, Accept',
    'Content-Type':'application/json'
  };
  if(req.method()==='OPTIONS')return route.fulfill({status:204,headers,body:''});
  if(req.url().includes('/publish/session')){
    issued++;
    return route.fulfill({status:200,headers,body:JSON.stringify({
      token:'1700000000.'+'a'.repeat(64),expires_in:600,protocol:'FTPS'
    })});
  }
  if(req.url().includes('/publish/certificate')){
    certificateChecked=req.postDataJSON();
    assert(Object.keys(certificateChecked).sort().join(',')==='host,token',
      'Certificate inspection must not send FTP username or password');
    if(certificateChecked.host==='missing-ftps.example.com'){
      return route.fulfill({status:400,headers,body:JSON.stringify({
        code:'esc_cv_cert_dns',
        message:'Hostname FTPS không trỏ tới địa chỉ IPv4 công khai hợp lệ.',
        data:{status:400}
      })});
    }
    return route.fulfill({status:200,headers,body:JSON.stringify({
      host:certificateChecked.host,
      subject:'selfsigned.directadmin.test',
      issuer:'selfsigned.directadmin.test',
      expires:'2035-04-14',
      self_signed:true,
      fingerprint:'f'.repeat(64),
      fingerprint_sha256:'FF:'.repeat(31)+'FF',
      epoch:Math.floor(Date.now()/1000),
      proof:'c'.repeat(64),
      expires_in:300
    })});
  }
  if(req.url().includes('/publish/ftps')){
    published=req.postDataJSON();
    return route.fulfill({status:200,headers,body:JSON.stringify({
      ok:true,url:'https://example.com/cv-demo/',note:'Mock FTPS upload: no network access'
    })});
  }
  return route.abort();
});
try{
  await page.goto('https://esc.vn/tao-cv-truc-tuyen/',{waitUntil:'domcontentloaded',timeout:60000});
  const uploader=page.locator('[data-cv-user-upload-input]');
  await uploader.waitFor({state:'attached',timeout:30000});
  await uploader.setInputFiles({name:'cv-publish-ui-qa.zip',mimeType:'application/zip',buffer:zip});
  await page.waitForURL('**/tao-cv-truc-tuyen/builder/**',{timeout:30000});
  await page.locator('[data-cv-builder-workspace]').waitFor({state:'visible',timeout:30000});
  await page.locator('[data-cv-publish]').click();
  const dialog=page.locator('[data-cv-publish-dialog]');
  await dialog.waitFor({state:'visible'});
  assert(await dialog.locator('[data-cv-publish-ftps-form]').isVisible(),
    'FTPS form must replace old demo Member login.');
  const submit=dialog.locator('[data-cv-publish-ftps-submit]');
  const certButton=dialog.locator('[data-cv-publish-cert-inspect]');
  assert(await submit.isDisabled(),'Publish button must be disabled before certificate confirmation');
  assert(await certButton.isDisabled(),'Certificate inspection must be disabled without a public domain');
  assert(await dialog.locator('[data-cv-publish-ownership]').count()===0,
    'Redundant ownership checkbox must be removed');
  assert(await dialog.locator('[data-cv-publish-login]').count()===0,
    'Old hard-coded demo credentials must never be used.');
  assert(await dialog.locator('[data-cv-publish-choice]').count()===0,
    'Legacy Member/FTPS mode switch must stay removed from the current publish dialog.');
  const form=dialog.locator('[data-cv-publish-ftps-form]');
  assert(await form.isVisible(),'Current publish dialog must open directly on the FTPS form');
  const advanced=dialog.locator('[data-cv-publish-host-advanced]');
  const derivedHost=dialog.locator('[data-cv-publish-derived-host]');
  const publishError=dialog.locator('[data-cv-publish-error]');
  const certPanel=dialog.locator('[data-cv-publish-cert-panel]');

  // Match FileZilla Quickconnect: the public hostname itself is the default
  // FTPS host. Never invent an ftp. prefix for a valid domain/subdomain.
  await form.locator('input[name=domain]').fill('template.thegioihosting.io.vn');
  assert((await derivedHost.textContent())==='template.thegioihosting.io.vn',
    'Public subdomain itself must be the default FTPS hostname');
  assert(await certButton.isEnabled(),'Valid public subdomain must allow certificate inspection');
  await certButton.click();
  await certPanel.waitFor({state:'visible',timeout:10000});
  assert(certificateChecked?.host==='template.thegioihosting.io.vn',
    'Certificate inspection must use the exact public hostname by default');
  assert(await publishError.isHidden(),'Working direct hostname must not show an FTPS DNS error');

  // A DNS failure on the default host still keeps the public domain valid and
  // opens the explicit provider-host override.
  await form.locator('input[name=domain]').fill('missing-ftps.example.com');
  assert((await derivedHost.textContent())==='missing-ftps.example.com',
    'Default FTPS hostname must remain identical to the public hostname');
  await certButton.click();
  await publishError.waitFor({state:'visible',timeout:10000});
  const dnsGuidance=await publishError.textContent();
  assert(dnsGuidance?.includes('Tên miền/subdomain công khai vẫn hợp lệ'),
    'FTPS DNS failure must not imply that the public subdomain is invalid');
  assert(dnsGuidance?.includes('không cần đổi tên miền CV'),
    'FTPS DNS failure must explicitly preserve the public CV domain');
  assert(await advanced.evaluate(el=>el.open===true),
    'Default-host DNS failure must automatically open advanced hostname configuration');

  // Continue the normal publication flow with a fresh domain.
  await form.locator('input[name=domain]').fill('example.com');
  assert(await certButton.isEnabled(),'Valid domain must enable certificate-only inspection');
  assert((await derivedHost.textContent())==='example.com',
    'Domain itself must be the default FTPS hostname');
  if(!(await advanced.evaluate(el=>el.open===true)))await advanced.locator('summary').click();
  const override=advanced.locator('input[name=host_override]');
  await override.fill('ftps.hosting-provider.example');
  assert((await derivedHost.textContent())==='ftps.hosting-provider.example',
    'Advanced hostname must override the derived host when present');
  await override.fill('103.45.229.176');
  await form.locator('input[name=username]').fill('qa-user');
  await form.locator('input[name=password]').fill('dummy-qa-secret-not-real');
  await form.locator('input[name=root]').fill('public_html');
  await form.locator('input[name=slug]').fill('cv-demo');
  const slugField=form.locator('[data-cv-publish-slug]');
  const rootWarning=dialog.locator('[data-cv-publish-root-warning]');
  const rootConfirm=dialog.locator('[data-cv-publish-root-confirm]');
  assert(await rootWarning.isHidden(),'Nested CV folder must not display homepage overwrite warning');
  await slugField.fill('');
  await rootWarning.waitFor({state:'visible',timeout:5000});
  assert((await rootWarning.textContent()).includes('index.html'),
    'Empty slug must clearly warn about potential homepage index.html overwrite');
  assert((await dialog.locator('[data-cv-publish-root-path]').textContent())==='public_html/index.html',
    'Homepage warning must identify the exact target file');
  assert(await submit.isDisabled(),'Blank slug without explicit root consent must keep publish disabled');
  await rootConfirm.check();
  assert(await submit.isDisabled(),'Root consent alone must not bypass certificate approval');
  await slugField.fill('cv-demo');
  assert(await rootWarning.isHidden(),'Entering a slug must dismiss root overwrite warning');
  assert(await rootConfirm.isChecked()===false,'Returning to nested slug must clear stale root approval');
  const passwordField=form.locator('[data-cv-publish-password]');
  const passwordToggle=form.locator('[data-cv-publish-password-toggle]');
  await passwordToggle.click();
  assert((await passwordField.getAttribute('type'))==='text','Eye button must show FTP password');
  assert((await passwordToggle.getAttribute('aria-pressed'))==='true','Eye button state must be accessible');
  await passwordToggle.click();
  assert((await passwordField.getAttribute('type'))==='password','Eye button must mask FTP password again');
  // Clicking the dim backdrop must not dismiss or reset the populated form.
  await page.mouse.click(8,8);
  assert(await dialog.isVisible(),'Backdrop click unexpectedly dismissed FTPS publish dialog');
  assert(await form.locator('input[name=username]').inputValue()==='qa-user',
    'Backdrop click lost the FTPS form values');
  assert(await certButton.isDisabled(),'Invalid advanced FTPS hostname must disable cert inspection');
  assert(await submit.isDisabled(),'Without a verified fingerprint, publishing stays locked');
  assert(issued===2&&published===null,'Invalid manual host must not add a certificate session or reach the FTP publisher after the direct-host check and DNS diagnosis');
  assert(await form.locator('input[name=password]').inputValue()==='dummy-qa-secret-not-real',
    'Form editing must preserve unsent password');
  await override.fill('');
  assert((await derivedHost.textContent())==='example.com',
    'Clearing override must restore the public hostname');
  assert(await certButton.isEnabled(),'Valid public domain and FTPS host must enable inspection');
  await certButton.click();
  await certPanel.waitFor({state:'visible',timeout:20000});
  assert(certificateChecked?.host==='example.com','Certificate-only inspection must use the public hostname by default');
  assert((await dialog.locator('[data-cv-publish-cert-fingerprint]').textContent()).includes('FF:FF'),
    'Public SHA-256 fingerprint must be visible to compare with FileZilla');
  assert(await submit.isDisabled(),'Before fingerprint confirmation the publish button must remain disabled');
  assert(published===null,'Unconfirmed fingerprint must never reach FTP publisher');
  const certConfirm=dialog.locator('[data-cv-publish-cert-confirm]');
  await certConfirm.check();
  assert(await submit.isEnabled(),'Confirming fingerprint with complete FTP details enables publication');
  await slugField.fill('');
  assert(await rootWarning.isVisible(),'Empty slug after certification must display root warning');
  assert(await submit.isDisabled(),'Even a verified cert may not publish homepage without root consent');
  await rootConfirm.check();
  assert(await submit.isEnabled(),'Explicit homepage consent enables root publish after FTPS certificate verification');
  await slugField.fill('cv-demo');
  assert(await rootConfirm.isChecked()===false,'Changing slug must reset root approval');
  assert(await submit.isEnabled(),'Returning to nested destination keeps normal verified FTPS flow');
  // Editing the public domain invalidates both the certificate and explicit consent.
  await form.locator('input[name=domain]').fill('');
  assert(await certButton.isDisabled(),'Removing domain must lock certificate inspection');
  assert(await submit.isDisabled(),'Removing domain must lock final publish');
  assert(await certPanel.isHidden(),'Changing domain must invalidate the previous certificate');
  await form.locator('input[name=domain]').fill('example.com');
  assert(await certButton.isEnabled(),'Restoring a valid domain must reopen certificate inspection');
  assert(await submit.isDisabled(),'Old consent must not be reused after domain change');
  await certButton.click();
  await certPanel.waitFor({state:'visible',timeout:20000});
  await certConfirm.check();
  assert(await submit.isEnabled(),'Reconfirmed fingerprint must enable publish');
  await submit.click();
  await dialog.locator('[data-cv-publish-finish]').waitFor({state:'visible',timeout:20000});
  assert(issued===5,'One direct-host check, one DNS diagnosis, two later certificate inspections and one FTPS publish must each get a signed session');
  assert(published?.host==='example.com','Correct FTPS host missing from payload');
  assert(published.cert_fingerprint==='f'.repeat(64)&&published.cert_proof==='c'.repeat(64),
    'Published payload must carry the explicitly confirmed fingerprint proof');
  assert(published?.username==='qa-user' && published?.password==='dummy-qa-secret-not-real',
    'Credentials must only go through the explicitly mocked publisher endpoint');
  assert(published?.root==='public_html'&&published?.slug==='cv-demo',
    'Deploy destination was not preserved');
  assert(published?.html?.includes('Demo User'),'CV was not rendered with live draft data');
  assert(!published.html.includes('{{profile.fullName}}')&&!published.html.includes('<script'),
    'Unrendered template or executable code must never be published');
  assert(await form.locator('input[name=password]').inputValue()==='',
    'FTP password must be cleared after use');
  assert((await dialog.locator('[data-cv-publish-url]').getAttribute('href'))==='https://example.com/cv-demo/',
    'User must see the published CV link returned by backend');
  await dialog.locator('[data-cv-publish-done]').click();
  assert(await dialog.isHidden(),'Publish dialog must close while Builder draft remains');
  assert(errors.length===0,'Unexpected browser exceptions: '+errors.join(' | '));
  console.log('ESC CV FTPS PUBLISH UI WITH SAFE MOCKED API + MEMBER STATUS: PASS');
}catch(e){
  console.error(e);
  const safeText=async selector=>{
    try{return (await page.locator(selector).first().textContent())?.slice(0,450)||'';}catch{return '';}
  };
  console.error('Safe QA diagnostics (no credentials):',JSON.stringify({
    publishError:await safeText('[data-cv-publish-error]'),
    publishStatus:await safeText('[data-cv-publish-status]'),
    issued,
    mockedPublishReceived:Boolean(published),
    mockedHost:published?.host||null,
    htmlBytes:typeof published?.html==='string'?Buffer.byteLength(published.html):null,
    buttonDisabled:await page.locator('[data-cv-publish-ftps-submit]').isDisabled().catch(()=>null)
  }));
  await page.screenshot({path:'cvstudio-publish-ui-failure.png',fullPage:true}).catch(()=>{});
  throw e;
}finally{await browser.close();}
