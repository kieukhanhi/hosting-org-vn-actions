import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const BASE = 'https://admin.esc.vn';
const SITE = 'https://esc.vn';
const OLD = 'BLACK FRIDAY – SĂN DEAL VÀNG GIÁ KỊCH SÀN';
const TITLE = 'ĐÓN GIÁNG SINH – RINH QUÀ LUNG LINH';
const mode = process.argv.includes('--mode') ? process.argv[process.argv.indexOf('--mode') + 1] : 'inspect';
assert.ok(['inspect', 'apply', 'verify', 'table-migrate'].includes(mode), 'Unknown mode');
const BANNER_PATH = '/wp-content/uploads/2026/12/Khuyen-mai-Giang-Sinh-ESC-Lung-Linh.png';

async function verifyPublic() {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport });
      try {
        const response = await page.goto(SITE + '/khuyen-mai', { waitUntil: 'domcontentloaded', timeout: 60000 });
        assert.equal(response?.status(), 200);
        const heading = page.getByRole('heading', { name: TITLE, exact: true }).first();
        await heading.waitFor({ state: 'visible', timeout: 20000 });
        const card = heading.locator('xpath=../../..');
        const detail = card.getByText('Xem chi tiết', { exact: true }).first();
        assert.ok(await detail.isVisible(), 'Xem chi tiết missing');
        const short = await card.locator('li.mceEditable').allTextContents();
        assert.equal(short.length, 6, 'Summary row count changed');
        for (const text of ['hosting, Email', 'SSL Sectigo Positive', 'AP.VN', 'Hỗ trợ 24/7', 'cskh@esc.vn', '1900 2069']) {
          assert.ok(short.join(' ').includes(text), 'Missing summary: ' + text);
        }
        const styleRows = await card.locator('li.mceEditable').evaluateAll(nodes => nodes.map(n => ({ count: n.children.length, style: getComputedStyle(n).fontSize, textWrap: n.querySelector(':scope > span.bf2026-offer-text') && getComputedStyle(n.querySelector(':scope > span.bf2026-offer-text')).whiteSpace })));
        assert.ok(styleRows.every(x => x.count === 2 && x.textWrap === 'normal'), 'Summary typography or flex wrapping differs');
        assert.equal(await card.locator('li.mceEditable a[href="mailto:cskh@esc.vn"]').count(), 1, 'Email link missing in summary');
        assert.equal(await page.getByRole('heading', { name: OLD, exact: true }).count(), 0, 'Black Friday still shown');
        const layout = await page.evaluate(() => {
          const h = [...document.querySelectorAll('h2')].find(n => n.textContent.trim() === 'ĐÓN GIÁNG SINH – RINH QUÀ LUNG LINH');
          const card = h?.parentElement?.parentElement?.parentElement;
          const grid = card?.parentElement?.parentElement;
          const rectangles = [...grid.children].map(n => n.getBoundingClientRect());
          const overlap = rectangles.some((a, i) => rectangles.some((b, j) => j > i && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 4 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 4));
          return { count: grid?.children.length, overlap, overflow: document.documentElement.scrollWidth > innerWidth + 2 };
        });
        assert.equal(layout.count, 7, 'Promotion card count changed');
        assert.ok(!layout.overlap && !layout.overflow, 'Layout overlap or mobile overflow');
        await page.screenshot({ path: 'christmas-summary-' + viewport.width + '.png', fullPage: true });
        await detail.click();
        const modal = card.locator('.esc-modal-content');
        await modal.waitFor({ state: 'visible', timeout: 10000 });
        const text = await modal.innerText();
        for (const fragment of ['Kính gửi Quý khách hàng', 'SSL Positive Sectigo', 'AP.VN', 'Cách thức tham gia', 'Thời gian áp dụng', '31/12/2026', 'Phòng Kinh doanh', 'Công ty TNHH Giải Pháp Trực Tuyến']) {
          assert.ok(text.includes(fragment), 'Modal missing ' + fragment);
        }
        const banner = modal.locator('img[alt="ESC Đón Giáng Sinh – Rinh Quà Lung Linh"]');
        assert.equal(await banner.count(), 1, 'Christmas banner missing');
        await banner.scrollIntoViewIfNeeded();
        await banner.evaluate(img => img.decode().catch(() => {}));
        const image = await banner.evaluate(n => ({ loaded: n.complete && n.naturalWidth > 0, complete: n.complete, width: n.naturalWidth, height: n.naturalHeight, src: n.currentSrc, attrSrc: n.getAttribute('src'), srcset: n.getAttribute('srcset') }));
        console.log('CHRISTMAS_BANNER_RENDER_STATE', JSON.stringify(image));
        assert.ok(image.loaded && image.width > 0 && image.height > 0 && new URL(image.src).pathname === BANNER_PATH, 'Uploaded Christmas PNG missing, broken, or replaced');
        assert.equal(await modal.locator('a[href="mailto:cskh@esc.vn"]').count(), 1, 'Modal email link missing');
        assert.ok(!text.includes('BFH2026') && !text.includes('BFV2026'), 'Black Friday details remain');
        await page.screenshot({ path: 'christmas-details-' + viewport.width + '.png', fullPage: false });
        console.log('CHRISTMAS_PUBLIC_QA_PASS', JSON.stringify({ viewport, gridCards: layout.count, image: { width: image.width, height: image.height, src: image.src }, details: true }));
      } catch (error) {
        console.error('CHRISTMAS_PUBLIC_QA_FAIL', JSON.stringify({ viewport, reason: String(error) }));
        await page.screenshot({ path: 'christmas-public-fail-' + viewport.width + '.png', fullPage: true }).catch(() => {});
        throw error;
      } finally { await page.close(); }
    }
  } finally { await browser.close(); }
}

async function findBanner(request) {
  const urls = [BASE + BANNER_PATH, SITE + BANNER_PATH];
  const checks = await Promise.all(urls.map(async url => {
    try {
      const response = await request.get(url, { timeout: 30000 });
      if (response.status() !== 200 || !(response.headers()['content-type'] || '').toLowerCase().startsWith('image/png')) {
        return { url, ok: false, status: response.status(), type: response.headers()['content-type'] || null };
      }
      const body = await response.body();
      const isPng = body.length > 24 && body.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
      const width = isPng ? body.readUInt32BE(16) : 0;
      const height = isPng ? body.readUInt32BE(20) : 0;
      return { url, ok: isPng && width > 0 && height > 0, status: response.status(), width, height, bytes: body.length };
    } catch (error) {
      return { url, ok: false, error: String(error).slice(0, 120) };
    }
  }));
  console.log('CHRISTMAS_BANNER_CHECK', JSON.stringify(checks));
  const source = checks[0];
  const publicImage = checks[1];
  assert.ok(source.ok, 'Uploaded Christmas PNG is not accessible from WordPress origin');
  const chosen = publicImage.ok ? BANNER_PATH : BASE + BANNER_PATH;
  return { id: null, src: chosen, width: source.width, height: source.height };
}

function updateDocument({ original, banner }) {
  const root = document.createElement('div');
  root.innerHTML = original;
  const heads = [...root.querySelectorAll('h2')];
  const old = heads.filter(n => n.textContent.trim() === 'BLACK FRIDAY – SĂN DEAL VÀNG GIÁ KỊCH SÀN');
  const next = heads.filter(n => n.textContent.trim() === 'ĐÓN GIÁNG SINH – RINH QUÀ LUNG LINH');
  if (old.length === 0 && next.length === 1) {
    const existing = next[0].parentElement?.parentElement?.parentElement;
    const existingBody = existing?.querySelector('.esc-modal-content');
    if (existingBody?.textContent.includes('31/12/2026') && existingBody?.querySelector('img[alt="ESC Đón Giáng Sinh – Rinh Quà Lung Linh"]')) return { changed: false, html: original };
    throw Error('Christmas card exists but differs; refusing blind rewrite');
  }
  if (old.length !== 1 || next.length !== 0) throw Error('Exactly one original Black Friday card required');
  const heading = old[0], card = heading.parentElement?.parentElement?.parentElement;
  const wrapper = card?.parentElement, grid = wrapper?.parentElement;
  if (!card || !wrapper || !grid || grid.children.length !== 7 || wrapper.children.length !== 1) throw Error('Black Friday card structure changed');
  if (!/max-width:\s*330px/i.test(wrapper.getAttribute('style') || '') || !/flex-wrap:\s*wrap/i.test(grid.getAttribute('style') || '')) throw Error('Card grid format changed');
  const originalOtherCards = [...grid.children].filter(x => x !== wrapper).map(x => x.outerHTML);
  const modal = card.querySelector('.esc-modal-content');
  const overlay = card.querySelector('.esc-modal-overlay');
  const close = modal?.querySelector('label.esc-modal-close');
  const modalTitle = modal?.querySelector('h2');
  const checkbox = card.querySelector('input[type="checkbox"]');
  if (!modal || !overlay || !close || !modalTitle || !checkbox) throw Error('Original Xem chi tiết modal controls missing');
  const summary = [...card.querySelectorAll('ul')].filter(u => !modal.contains(u))
    .find(u => [...u.children].some(li => li.textContent.includes('BFH2026')));
  if (!summary || summary.children.length !== 6) throw Error('Original Black Friday six-row summary differs');
  const template = [...summary.children].find(li => li.classList.contains('mceEditable') && li.querySelector(':scope > span.bf2026-offer-text') && li.style.fontSize);
  if (!template) throw Error('Original summary formatting unavailable');
  const lines = [
    'Đăng ký <strong>hosting, Email</strong> tặng:',
    '+ <strong>01</strong> gói <strong>SSL Sectigo Positive</strong>',
    '+ <strong>01</strong> tên miền <strong>AP.VN</strong>',
    'Hỗ trợ 24/7',
    'Email: <a href="mailto:cskh@esc.vn" style="color:inherit;text-decoration:underline">cskh@esc.vn</a>',
    'Hotline: 1900 2069'
  ];
  const items = lines.map(html => {
    const li = template.cloneNode(true);
    const icon = li.firstElementChild;
    const content = li.querySelector(':scope > span.bf2026-offer-text');
    if (!icon || !content) throw Error('Original checklist bullet missing');
    content.innerHTML = html;
    li.replaceChildren(icon, content);
    return li;
  });
  summary.replaceChildren(...items);
  heading.textContent = 'ĐÓN GIÁNG SINH – RINH QUÀ LUNG LINH';
  const title = modalTitle.cloneNode(true);
  title.textContent = 'ĐÓN GIÁNG SINH – RINH QUÀ LUNG LINH';
  const body = document.createElement('div');
  body.className = 'bf2026-promotion-description';
  body.style.cssText = 'line-height:1.75;text-align:left';
  const image = document.createElement('img');
  image.src = banner;
  image.alt = 'ESC Đón Giáng Sinh – Rinh Quà Lung Linh';
  image.loading = 'lazy';
  image.style.cssText = 'display:block;width:100%;height:auto;border-radius:10px;margin:16px 0 20px';
  body.appendChild(image);
  const content = document.createElement('div');
  content.innerHTML = [
    '<p style="margin:0 0 14px">Kính gửi Quý khách hàng,</p>',
    '<p style="margin:0 0 14px">ESC trân trọng thông báo về chương trình khuyến mại dành cho tất cả các khách hàng:</p>',
    '<p style="font-weight:700;margin:14px 0">ĐÓN GIÁNG SINH – RINH QUÀ LUNG LINH</p>',
    '<p style="margin:0 0 8px">Đăng ký <strong>hosting, Email</strong> tặng ngay:</p>',
    '<ul style="list-style:disc;padding-left:24px;margin:10px 0 18px">',
    '<li><strong>01</strong> gói <strong>SSL Positive Sectigo</strong></li>',
    '<li><strong>01</strong> tên miền <strong>AP.VN</strong></li>',
    '</ul>',
    '<h3 style="font-weight:700;margin:18px 0 10px">Cách thức tham gia:</h3>',
    '<ul style="list-style:disc;padding-left:24px;margin:0 0 18px">',
    '<li>Truy cập website <a href="https://esc.vn" style="color:#00377a;text-decoration:underline">https://esc.vn</a></li>',
    '<li>Lựa chọn dịch vụ mình cần đăng ký</li>',
    '<li>Tiến hành đặt hàng và thanh toán</li>',
    '<li>ESC tiến hành cấp phát sau khi nhận được đơn hàng</li>',
    '</ul>',
    '<h3 style="font-weight:700;margin:18px 0 10px">Thời gian áp dụng:</h3>',
    '<ul style="list-style:disc;padding-left:24px;margin:0 0 18px"><li>Từ nay đến hết 31/12/2026</li></ul>',
    '<h3 style="font-weight:700;margin:18px 0 10px">Thông tin liên hệ:</h3>',
    '<ul style="list-style:disc;padding-left:24px;margin:0 0 18px">',
    '<li>Hotline: <a href="tel:19002069" style="color:#00377a;text-decoration:underline">1900 2069</a></li>',
    '<li>Email: <a href="mailto:cskh@esc.vn" style="color:#00377a;text-decoration:underline">cskh@esc.vn</a></li>',
    '</ul>',
    '<p style="margin:0 0 15px">Chúng tôi rất mong nhận được sự ủng hộ và tham gia của Quý khách hàng.</p>',
    '<p style="margin:0">Phòng Kinh doanh</p>',
    '<p style="font-weight:700;margin:0 0 10px">Công ty TNHH Giải Pháp Trực Tuyến</p>'
  ].join('');
  body.appendChild(content);
  modal.replaceChildren(close.cloneNode(true), title, body);
  const afterOtherCards = [...grid.children].filter(x => x !== wrapper).map(x => x.outerHTML);
  if (JSON.stringify(afterOtherCards) !== JSON.stringify(originalOtherCards)) throw Error('Other promotion cards were modified');
  if (summary.children.length !== 6 || !card.textContent.includes('31/12/2026') || card.textContent.includes('BFH2026')) throw Error('New campaign summary/detail incomplete');
  return { changed: true, html: root.innerHTML };
}

async function inspectOrApply() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    const wordpress = process.env.WP_ADMIN_URL;
    assert.ok(wordpress && process.env.WP_ADMIN_USERNAME && process.env.WP_ADMIN_PASSWORD, 'WordPress credentials missing');
    assert.equal(new URL(wordpress).origin, BASE, 'Unexpected WordPress destination');
    await page.goto(BASE + '/wp-admin/', { waitUntil: 'domcontentloaded', timeout: 60000 });
    if (await page.locator('#user_login').isVisible().catch(() => false)) {
      await page.locator('#user_login').fill(process.env.WP_ADMIN_USERNAME);
      await page.locator('#user_pass').fill(process.env.WP_ADMIN_PASSWORD);
      const value = (await page.locator('body').innerText()).match(/(\d+)\s*([+\-x×*])\s*(\d+)\s*(?:=|\?)/i);
      if (value) {
        const a = +value[1], b = +value[3], answer = value[2] === '+' ? a + b : value[2] === '-' ? a - b : a * b;
        const field = page.locator('#loginform input[name*="captcha" i],#loginform input[id*="captcha" i],#loginform input[name*="math" i],#loginform input[type="number"]').first();
        assert.ok(await field.isVisible(), 'Login math challenge input unavailable');
        await field.fill(String(answer));
      }
      await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 60000 }), page.locator('#wp-submit').click()]);
    }
    assert.ok(page.url().includes('/wp-admin/') && !page.url().includes('wp-login'), 'WordPress login failed');
    const res = await context.request.get(BASE + '/wp-json/wp/v2/pages?slug=khuyen-mai&per_page=20', { timeout: 30000 });
    assert.equal(res.status(), 200);
    const matches = (await res.json()).filter(p => p.slug === 'khuyen-mai' && p.status === 'publish');
    assert.equal(matches.length, 1, 'Expected exactly one published page');
    const id = matches[0].id;
    await page.goto(BASE + '/wp-admin/post.php?post=' + id + '&action=edit', { waitUntil: 'domcontentloaded', timeout: 60000 });
    const editor = page.locator('textarea#content');
    assert.equal(await editor.count(), 1, 'WordPress Classic editor textarea missing');
    const oldContent = await editor.inputValue();
    assert.ok(oldContent.includes(OLD) || oldContent.includes(TITLE), 'Neither old nor new campaign present');
    const banner = await findBanner(context.request);
    console.log('CHRISTMAS_INSPECTION', JSON.stringify({
      pageId: id, oldPresent: oldContent.includes(OLD), newPresent: oldContent.includes(TITLE),
      bannerFound: !!banner, banner: banner && { mediaId: banner.id, src: banner.src, size: [banner.width, banner.height] },
      mode
    }));
    if (mode === 'inspect') return;
    assert.ok(banner, 'ORIGINAL_BANNER_MISSING: uploaded Christmas PNG could not be verified on WordPress or ESC; no CMS changes made');
    const out = await page.evaluate(updateDocument, { original: oldContent, banner: banner.src });
    if (out.changed) {
      if (await page.locator('#content-html').isVisible().catch(() => false)) await page.locator('#content-html').click();
      await editor.evaluate((input, html) => { input.value = html; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); }, out.html);
      assert.equal(await editor.inputValue(), out.html, 'WordPress editor rejected HTML');
      await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 60000 }), page.locator('#publish').click()]);
      await page.goto(BASE + '/wp-admin/post.php?post=' + id + '&action=edit', { waitUntil: 'domcontentloaded', timeout: 60000 });
    }
    const saved = await page.locator('textarea#content').inputValue();
    for (const text of [TITLE, 'SSL Sectigo Positive', 'SSL Positive Sectigo', 'AP.VN', '31/12/2026', 'cskh@esc.vn', banner.src, 'Phòng Kinh doanh']) {
      assert.ok(saved.includes(text), 'WordPress saved content missing ' + text);
    }
    assert.ok(!saved.includes(OLD), 'Black Friday title still present');
    const wpRead = await context.request.get(BASE + '/wp-json/wp/v2/pages/' + id, { timeout: 30000 });
    assert.equal(wpRead.status(), 200);
    const body = await wpRead.json();
    assert.equal(body.status, 'publish');
    assert.ok(body.content.rendered.includes('31/12/2026'), 'WordPress REST readback differs');
    console.log('CHRISTMAS_CMS_PASS', JSON.stringify({ pageId: id, changed: Number(out.changed), skippedUnchanged: Number(!out.changed), temporaryCreated: 0, cleanupRemaining: 0 }));
  } finally { await page.close(); await context.close(); await browser.close(); }
}

async function migratePromotionTable() {
  const TABLE_ID = 'khuyenmai_00';
  const TABLE_NAME = 'ESC Promotion Center';
  const TABLE_DESC = 'Nguồn dữ liệu khuyến mãi của trang /khuyen-mai';
  const fields = ['promotion_id','title','category','image','description','content','offer','coupon','start_date','end_date','featured','enabled','badge','button','link'];
  const labels = ['Mã khuyến mãi','Tiêu đề','Nhóm dịch vụ','Ảnh banner','Mô tả ngắn','Nội dung chi tiết','Ưu đãi','Mã coupon','Ngày bắt đầu','Ngày kết thúc','Nổi bật','Hiển thị','Nhãn','Nút','Liên kết'];
  const specs = [
    {id:'christmas-2026', title:'ĐÓN GIÁNG SINH – RINH QUÀ LUNG LINH', category:'hosting,email', offer:'Tặng 01 SSL Positive Sectigo + 01 tên miền AP.VN', coupon:'', featured:'1'},
    {id:'domain-hosting-30', title:'DEAL HOT KHÔNG THỂ BỎ LỠ!', category:'ten-mien,hosting', offer:'Giảm 30% phí hosting khi đăng ký tên miền .VN', coupon:'', featured:'1'},
    {id:'vn-domain', title:'Tên Miền Việt Nam Giá Tốt Nhất', category:'ten-mien', offer:'Đăng ký 2 năm tiết kiệm 320.000VND', coupon:'', featured:'0'},
    {id:'io-vn', title:'Tặng Tên Miền .IO.VN', category:'ten-mien', offer:'Tặng tên miền .IO.VN', coupon:'IO100', featured:'0'},
    {id:'international-domain', title:'Tên Miền Quốc Tế Giá Tốt Nhất', category:'ten-mien', offer:'Giá ưu đãi 18 đuôi tên miền quốc tế', coupon:'', featured:'0'},
    {id:'globalsign-alpha', title:'GlobalSign Alpha SSL', category:'ssl', offer:'1.130k 499k', coupon:'', featured:'0'},
    {id:'biz-vn', title:'Miễn phí .BIZ.VN', category:'ten-mien,hosting,email', offer:'TẶNG KÈM', coupon:'', featured:'0'}
  ];
  const evidenceDir='promotion-center-evidence';
  const browser = await chromium.launch({headless:true});
  const context = await browser.newContext();
  const page = await context.newPage();
  const fs = await import('node:fs');
  fs.mkdirSync(evidenceDir,{recursive:true});
  const evidence={scope:'Only khuyenmai_00 ESC Table; no Page/Product/Coupon/Media/build writes',created:0,checks:{}};
  const save=()=>fs.writeFileSync(evidenceDir+'/result.json',JSON.stringify(evidence,null,2));
  try {
    const wordpress=process.env.WP_ADMIN_URL;
    assert.ok(wordpress && process.env.WP_ADMIN_USERNAME && process.env.WP_ADMIN_PASSWORD,'WordPress credentials missing');
    assert.equal(new URL(wordpress).origin,BASE,'Unexpected WordPress destination');
    await page.goto(BASE+'/wp-admin/',{waitUntil:'domcontentloaded',timeout:60000});
    if(await page.locator('#user_login').isVisible().catch(()=>false)){
      await page.locator('#user_login').fill(process.env.WP_ADMIN_USERNAME);
      await page.locator('#user_pass').fill(process.env.WP_ADMIN_PASSWORD);
      const m=(await page.locator('#loginform').innerText()).match(/(\d+)\s*([+\-x×*])\s*(\d+)\s*(?:=|\?)/i);
      if(m){
        const f=page.locator('#loginform input[name*="captcha" i],#loginform input[id*="captcha" i],#loginform input[name*="math" i],#loginform input[type="number"]').first();
        assert.ok(await f.count(),'Unsupported login verification');
        await f.fill(String(m[2]==='+'?+m[1]+ +m[3]:m[2]==='-'?+m[1]- +m[3]:+m[1]* +m[3]));
      }
      await Promise.all([page.waitForNavigation({waitUntil:'domcontentloaded',timeout:60000}),page.locator('#wp-submit').click()]);
    }
    assert.ok(page.url().includes('/wp-admin/')&&!page.url().includes('wp-login'),'WordPress login failed');
    const nr=await context.request.get(BASE+'/wp-admin/admin-ajax.php?action=rest-nonce',{timeout:30000});
    assert.equal(nr.status(),200,'REST nonce request failed');
    const nonce=(await nr.text()).trim();
    assert.match(nonce,/^[a-f0-9]{10}$/,'REST nonce unavailable');
    async function get(path,missing=false){
      const r=await context.request.get(BASE+path,{headers:{'X-WP-Nonce':nonce,Accept:'application/json'},timeout:30000,maxRedirects:0});
      if(missing&&r.status()===404)return null;
      assert.equal(r.status(),200,'GET '+path+' HTTP '+r.status());
      return r.json();
    }
    const pages=await get('/wp-json/wp/v2/pages?slug=khuyen-mai&context=edit&status=publish&per_page=20&_fields=id,slug,status,modified_gmt,content');
    assert.equal(pages.length,1,'Expected exactly one published khuyen-mai page');
    const source=pages[0];
    assert.ok(source.content?.raw,'Promotion source content missing');
    const publicPage=await context.newPage();
    const publicResponse=await publicPage.goto(SITE+'/khuyen-mai',{waitUntil:'domcontentloaded',timeout:60000});
    assert.equal(publicResponse?.status(),200,'Public promotion page unavailable');
    await publicPage.getByRole('heading',{name:TITLE,exact:true}).first().waitFor({state:'visible',timeout:20000});
    const rows=await publicPage.evaluate((specs)=>{
      const normalize=v=>(v||'').replace(/\s+/g,' ').trim();
      const headings=[...document.querySelectorAll('h1,h2,h3,h4')].filter(h=>!h.closest('.esc-modal-content'));
      const toIso=v=>{const m=v.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);return m?(m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0')):'';};
      return specs.map(spec=>{
        const hs=headings.filter(h=>{const t=normalize(h.textContent);return t===spec.title||t.startsWith(spec.title+' ');});
        if(hs.length!==1)throw new Error('Promotion heading mismatch: '+spec.title+'; candidates='+headings.map(h=>normalize(h.textContent)).filter(Boolean).join(' | ').slice(0,1000));
        const h=hs[0];
        let card=h.parentElement;
        while(card&&card!==document.body&&!Array.from(card.querySelectorAll('a[href]')).some(a=>/đăng ký ngay/i.test(normalize(a.textContent))))card=card.parentElement;
        if(!card||card===document.body)throw new Error('Promotion card missing: '+spec.title);
        const modal=card.querySelector('.esc-modal-content');
        const cardClone=card.cloneNode(true);
        cardClone.querySelectorAll('.esc-modal-content,.esc-modal-overlay,input,script,style').forEach(n=>n.remove());
        const visibleText=normalize(cardClone.textContent);
        const list=[...card.querySelectorAll('ul')].filter(u=>!modal?.contains(u)).sort((a,b)=>normalize(b.textContent).length-normalize(a.textContent).length)[0];
        const description=normalize(list?.textContent||visibleText.replace(spec.title,'').replace(/Xem chi tiết|Đăng ký ngay|Mới nhất|⚡/g,''));
        const detail=modal?.cloneNode(true);
        detail?.querySelectorAll('label.esc-modal-close,input,script,style').forEach(n=>n.remove());
        const imageNode=modal?.querySelector('img[src]')||card.querySelector('img[src]');
        const image=imageNode?imageNode.outerHTML:'';
        const cta=[...card.querySelectorAll('a[href]')].find(a=>!modal?.contains(a)&&/đăng ký ngay/i.test(normalize(a.textContent)));
        if(!cta)throw new Error('Registration CTA missing: '+spec.title);
        const fullText=normalize(card.textContent);
        const dateMatches=[...fullText.matchAll(/\d{1,2}\/\d{1,2}\/\d{4}/g)].map(m=>toIso(m[0]));
        const uniqueDates=[...new Set(dateMatches)];
        const start=uniqueDates.length>1?uniqueDates[0]:'';
        const end=uniqueDates.length?uniqueDates[uniqueDates.length-1]:'';
        const hasFeatured=/Mới nhất/i.test(visibleText);
        if((spec.featured==='1')!==hasFeatured)throw new Error('Featured marker mismatch: '+spec.title);
        if(spec.coupon&&!fullText.includes(spec.coupon))throw new Error('Coupon mismatch: '+spec.title);
        if(spec.id==='globalsign-alpha'&&!visibleText.toLowerCase().includes('499k'))throw new Error('GlobalSign offer mismatch');
        if(spec.id==='international-domain'&&!fullText.includes('31/12/2025'))throw new Error('International-domain expiry mismatch');
        if(spec.id==='christmas-2026'&&!fullText.includes('31/12/2026'))throw new Error('Christmas expiry mismatch');
        return [spec.id,spec.title,spec.category,image,description,detail?.innerHTML.trim()||list?.outerHTML||'',spec.offer,spec.coupon,start,end,spec.featured,'1',spec.featured==='1'?'Mới nhất':'',normalize(cta.textContent)||'Đăng ký ngay',cta.getAttribute('href')||''];
      });
    },specs);
    await publicPage.close();
    assert.equal(rows.length,7);
    assert.equal(rows.filter(r=>r[10]==='1').length,2);
    assert.ok(rows.every(r=>r.length===fields.length));
    const data=[fields,labels,...rows];
    evidence.checks.source={pageId:source.id,modified:source.modified_gmt,items:rows.map(r=>({id:r[0],title:r[1],featured:r[10],enabled:r[11],end:r[9],link:r[14]}))};
    save();

    const tablePath=id=>'/wp-json/tablepress/v1/table/'+encodeURIComponent(id);
    const prefix='/wp-json/tablepress/v1/tables/prefix/khuyenmai?per_page=100';
    const list=await get(prefix);
    assert.ok(Array.isArray(list),'Promotion table inventory invalid');
    function verify(t){
      assert.ok(t,'khuyenmai_00 missing');
      assert.equal(t.id,TABLE_ID);
      assert.deepEqual(t.fields.map(x=>x.key),fields);
      assert.equal(t.items.length,7);
      assert.deepEqual(t.items.map(item=>fields.map(key=>String(item[key]??''))),rows);
      assert.ok(!t.meta?.api||t.meta.api==='None'||t.meta.api==='','khuyenmai_00 must be static S1');
    }
    const existing=list.find(t=>t.id===TABLE_ID);
    if(existing){
      verify(existing);
      evidence.skipped=1;
    }else{
      assert.equal(list.length,0,'Existing khuyenmai* table needs manual review; refusing duplicate');
      const current=await get('/wp-json/wp/v2/pages/'+source.id+'?context=edit&_fields=id,modified_gmt,content');
      assert.equal(current.modified_gmt,source.modified_gmt,'Promotion source changed during migration');
      assert.equal(current.content.raw,source.content.raw,'Promotion source HTML changed during migration');
      await page.goto(BASE+'/wp-admin/admin.php?page=tablepress&action=import',{waitUntil:'domcontentloaded',timeout:60000});
      const importNonce=await page.locator('input[name="_wpnonce"]').first().inputValue();
      assert.ok(importNonce.length>4,'ESC Table import nonce missing');
      const desired={id:TABLE_ID,name:TABLE_NAME,description:TABLE_DESC,data,options:{table_head:true,table_foot:false,alternating_row_colors:false,row_hover:false,print_name:false,print_description:false,use_datatables:false}};
      const imp=await context.request.post(BASE+'/wp-admin/admin-post.php',{form:{action:'tablepress_import',_wpnonce:importNonce,'import[source]':'form-field','import[form-field]':JSON.stringify(desired),'import[type]':'add','import[existing_table]':''},timeout:90000});
      assert.equal(imp.status(),200,'ESC Table import HTTP '+imp.status());
      const u=new URL(imp.url());
      assert.equal(u.origin,BASE);
      assert.equal(u.searchParams.get('message'),'success_import','ESC Table import did not report success');
      const importedId=u.searchParams.get('table_id');
      assert.match(importedId,/^khuyenmai_[a-z0-9_]+$/,'Unexpected imported table ID');
      evidence.created=1;evidence.importedId=importedId;save();
      if(importedId!==TABLE_ID){
        assert.equal(await get(tablePath(TABLE_ID),true),null,'Target table appeared concurrently');
        const er=await context.request.get(BASE+'/wp-admin/admin.php?page=tablepress&action=edit&table_id='+encodeURIComponent(importedId),{timeout:30000});
        assert.equal(er.status(),200);
        const editHtml=await er.text();
        const editNonce=editHtml.match(/tp\.nonces\s*=\s*\{\s*edit_table:\s*'([A-Za-z0-9]+)'/);
        assert.ok(editNonce,'ESC Table edit nonce missing');
        assert.match(editHtml,/currentUserCanEditTableId:\s*true\b/,'Current user cannot edit table ID');
        await page.goto(BASE+'/wp-admin/admin.php?page=tablepress&action=export',{waitUntil:'domcontentloaded',timeout:60000});
        const exportNonce=await page.locator('input[name="_wpnonce"]').first().inputValue();
        assert.ok(exportNonce.length>4);
        const ex=await context.request.post(BASE+'/wp-admin/admin-post.php',{form:{action:'tablepress_export',_wpnonce:exportNonce,'export[tables_list]':importedId,'export[format]':'json','export[csv_delimiter]':',','export[zip_file]':'false'},timeout:30000});
        assert.equal(ex.status(),200);
        const raw=await ex.json();
        assert.equal(raw.id,importedId);
        assert.deepEqual(raw.data,data);
        const sr=await context.request.post(BASE+'/wp-admin/admin-ajax.php',{form:{action:'tablepress_save_table',_ajax_nonce:editNonce[1],'tablepress[id]':importedId,'tablepress[new_id]':TABLE_ID,'tablepress[name]':TABLE_NAME,'tablepress[description]':TABLE_DESC,'tablepress[data]':JSON.stringify(data),'tablepress[options]':JSON.stringify(raw.options),'tablepress[visibility]':JSON.stringify(raw.visibility),'tablepress[number][rows]':String(data.length),'tablepress[number][columns]':String(fields.length),custom_api:'',custom_image:'',custom_cols:'3',custom_rows:''},timeout:30000});
        assert.equal(sr.status(),200);
        const saved=await sr.json();
        assert.equal(saved.success,true,'ESC Table rename/save rejected');
        assert.equal(saved.table_id,TABLE_ID);
        assert.equal(await get(tablePath(importedId),true),null,'Temporary imported table still exists');
      }
    }
    const table=await get(tablePath(TABLE_ID));
    verify(table);
    const after=await get('/wp-json/wp/v2/pages/'+source.id+'?context=edit&_fields=id,modified_gmt,content');
    assert.equal(after.modified_gmt,source.modified_gmt,'Promotion page modified');
    assert.equal(after.content.raw,source.content.raw,'Promotion page content modified');
    const finalList=await get(prefix);
    assert.deepEqual(finalList.map(x=>x.id),[TABLE_ID],'Promotion table uniqueness failed');
    evidence.checks.readback={id:table.id,fields:table.fields.map(x=>x.key),items:table.items.length,meta:table.meta||{}};
    evidence.checks.pageUnchanged=true;
    evidence.cleanup_remaining=0;
    evidence.status='STEP3_TABLE_PASS';
    save();
    console.log('PROMOTION_TABLE_PASS',JSON.stringify(evidence));
  } catch(error) {
    evidence.status='PARTIAL';
    evidence.error=String(error?.message||error).slice(0,500);
    save();
    console.error('PROMOTION_TABLE_FAIL',JSON.stringify(evidence));
    throw error;
  } finally {
    await page.close().catch(()=>{});
    await context.close().catch(()=>{});
    await browser.close().catch(()=>{});
  }
}

if (mode === 'verify') await verifyPublic();
else if (mode === 'table-migrate') await migratePromotionTable();
else await inspectOrApply();
