import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const origin = 'https://esc.vn';
const localWebp = /^\/images\/pages\/[A-Za-z0-9_.-]+-[1-9]\d*w\.webp$/;
const output = {};
const browser = await chromium.launch({ headless: true });

function assertImageUrl(value, label) {
  const url = new URL(value, origin);
  assert.equal(url.origin, origin, label + ' must be served by ESC');
  assert.match(url.pathname, localWebp, label + ' must be a generated WebP');
  return url.href;
}

try {
  for (const [label, width, deviceScaleFactor] of [
    ['mobile_1x',390,1], ['mobile_2x',390,2], ['mobile_3x',390,3],
    ['compact_828',828,1], ['desktop_1x',1440,1], ['desktop_2x',1440,2],
  ]) {
    const viewport={width,height:width<768?844:900};
    const page = await browser.newPage({ viewport, deviceScaleFactor, reducedMotion: 'reduce' });
    const requests=[];
    page.on('request', request => requests.push(request.url()));
    try {
      await page.goto(origin + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
      await page.locator('#main-header').waitFor({ state: 'visible', timeout: 20000 });
      const picture=page.locator('#main-header picture.esc-xmas-menu-bg');
      await picture.waitFor({state:'visible',timeout:20000});
      await picture.locator('img').evaluate(img=>img.decode());
      await page.waitForFunction(() => {
        const branches = [...document.querySelectorAll('img.esc-xmas-branch')];
        return branches.length === 2 && branches.every(img => img.complete && img.naturalWidth > 0);
      }, null, { timeout: 20000 });
      const state = await page.evaluate(() => {
        const header = document.querySelector('#main-header');
        const { backgroundImage } = getComputedStyle(header);
        const picture=header.querySelector('picture.esc-xmas-menu-bg');
        const image=picture.querySelector('img');
        const source=picture.querySelector('source');
        const box=e=>({x:e.getBoundingClientRect().x,y:e.getBoundingClientRect().y,width:e.getBoundingClientRect().width,height:e.getBoundingClientRect().height});
        const cs=getComputedStyle(image),ps=getComputedStyle(picture);
        return {
          backgroundImage, menu: {
            currentSrc:image.currentSrc, fallbackSrc:image.src, srcset:source.getAttribute('srcset'),
            sizes:source.getAttribute('sizes'), type:source.getAttribute('type'),
            width:image.naturalWidth, height:image.naturalHeight,
            fit:cs.objectFit, position:cs.objectPosition, pointerEvents:ps.pointerEvents,
            layer:ps.zIndex, box:box(image), headerBox:box(header), headerHeight:header.clientHeight,
            hidden:picture.getAttribute('aria-hidden'), alt:image.alt
          },
          hatCount: header.querySelectorAll('.esc-xmas-hat').length,
          frostedCount: document.querySelectorAll('.esc-xmas-frosted-bg').length,
          retiredCount: document.querySelectorAll('.esc-xmas-lights,.esc-xmas-snow,.esc-xmas-gift').length,
          branches: [...document.querySelectorAll('img.esc-xmas-branch')].map(img => ({
            src: img.currentSrc, width: img.naturalWidth, height: img.naturalHeight,
            displayWidth: img.getBoundingClientRect().width, displayHeight: img.getBoundingClientRect().height,
            pointerEvents: getComputedStyle(img).pointerEvents,
          })),
        };
      });
      const menu=assertImageUrl(state.menu.currentSrc,'Menu background');
      const candidates=state.menu.srcset.split(',').map(s=>{
        const [url,descriptor]=s.trim().split(/\s+/);
        assert.match(descriptor,/^[1-9]\d*w$/); return {url:assertImageUrl(url,'Candidate'),width:parseInt(descriptor,10)};
      }).sort((a,b)=>a.width-b.width);
      assert.ok(candidates.length>=3,'Expected multiple generated responsive candidates');
      assert.equal(state.menu.sizes,'100vw');
      assert.equal(state.menu.type,'image/webp');
      const required=width*deviceScaleFactor;
      const largest=candidates.at(-1);
      const expected=candidates.find(c=>c.width>=required)||largest;
      assert.equal(menu,expected.url,label+' currentSrc does not match viewport/DPR');
      const candidateUrls=new Set(candidates.map(c=>c.url));
      const menuRequests=requests.filter(url=>candidateUrls.has(url));
      assert.deepEqual(menuRequests,[menu],label+' loaded duplicate or fallback header image');
      assert.equal(state.backgroundImage,'none','CSS must not download a second background');
      assert.equal(state.menu.fallbackSrc,largest.url);
      assert.equal(state.menu.fit,'cover');
      assert.equal(state.menu.position,'50% 50%');
      assert.equal(state.menu.layer,'-1');
      assert.equal(state.menu.pointerEvents,'none');
      assert.equal(state.menu.hidden,'true');
      assert.equal(state.menu.alt,'');
      assert.ok(state.menu.width>0&&state.menu.height>0);
      assert.equal(state.menu.box.width,state.menu.headerBox.width);
      assert.equal(state.menu.box.height,state.menu.headerHeight);
      const pine = assertImageUrl(state.branches[0].src, 'Pine');
      assert.equal(state.branches[1].src, pine);
      assert.ok(state.hatCount >= 1 && state.frostedCount >= 1, 'Existing enabled effects missing');
      assert.equal(state.retiredCount, 0);
      for (const branch of state.branches) {
        assert.ok(branch.width > 0 && branch.height > 0);
        assert.ok(Math.abs(branch.displayWidth-(width<768?108:Math.min(205,Math.max(150,width*0.15))))<1);
        assert.equal(branch.pointerEvents, 'none');
      }
      const responses = {};
      for (const [name, url] of Object.entries({ menu, pine, largest:largest.url })) {
        const response = await page.request.get(url);
        assert.equal(response.status(), 200, name + ' HTTP status');
        assert.equal(new URL(response.url()).origin, origin, name + ' redirected to other origin');
        assert.match(response.headers()['content-type'] || '', /^image\/webp(?:;|$)/i);
        responses[name] = { url, status: response.status(), type: response.headers()['content-type'], bytes: (await response.body()).length };
      }
      if(menu!==largest.url)assert.ok(responses.menu.bytes<responses.largest.bytes,'Smaller variant must save bandwidth');
      assert.ok(await page.locator('#esc-home-domain-search-input').isVisible(), 'Domain search missing');
      const hamburger=page.locator('#hamburger-btn');
      if(await hamburger.isVisible()){
        await hamburger.click({timeout:10000});
        await page.waitForFunction(()=>document.querySelector('#hamburger-btn')?.getAttribute('aria-expanded')==='true',null,{timeout:10000});
        await hamburger.click({timeout:10000});
        await page.waitForFunction(()=>document.querySelector('#hamburger-btn')?.getAttribute('aria-expanded')==='false',null,{timeout:10000});
      }
      await page.locator('[data-esc-hot-gift-open]').click({ timeout: 10000 });
      await page.locator('#esc-hot-promotion-popup').waitFor({ state: 'visible', timeout: 10000 });
      await page.getByRole('button', { name: 'Đóng cửa sổ khuyến mãi' }).click();
      await page.locator('#esc-hot-promotion-popup').waitFor({ state: 'hidden', timeout: 10000 });
      output[label] = { status: 'PASS', viewport, deviceScaleFactor, selectedWidth:expected.width, requests:menuRequests, ...state, responses, giftPopup: 'PASS', domainSearch: 'visible' };
      console.log('SEASONAL_PUBLIC_BACKGROUND ' + JSON.stringify({ [label]: output[label] }));
    } finally { await page.close(); }
  }
  console.log('SEASONAL_RESPONSIVE_MEDIA_QA=PASS');
} catch (error) {
  console.log('SEASONAL_RESPONSIVE_MEDIA_QA=FAIL ' + String(error?.message || error));
  process.exitCode = 1;
} finally { await browser.close(); }
