#!/usr/bin/env node
// Read-only public QA. The independent Vietnamese oracle was captured before
// the translation; expected English copy was reviewed separately from the writer.
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

const origin = 'https://esc.vn';
const routes = { vi: '/microsoft-365', en: '/microsoft-365-en' };
const copy = JSON.parse(await readFile(new URL('./data/m365-en-copy.json', import.meta.url), 'utf8'));
const oracle = JSON.parse(await readFile(new URL('./data/m365-en-source-oracle.json', import.meta.url), 'utf8'));
const requestedViewports = process.env.QA_VIEWPORTS ?? 'desktop,mobile';
if (!['desktop,mobile', 'desktop', 'mobile'].includes(requestedViewports)) {
  throw new Error('QA_VIEWPORTS must be exactly desktop,mobile, desktop, or mobile');
}
const selectedViewports = requestedViewports.split(',');
const output = path.resolve(process.env.QA_OUTPUT_DIR || 'artifacts/m365-en-public-qa');
await mkdir(output, { recursive: true });
const evidence = { stage: 'PUBLIC_QA', status: 'running', requestedViewports: selectedViewports,
  viewports: [], checks: [], screenshots: [], readiness: [], networkImageFailures: [] };
const normalize = value => String(value ?? '').replace(/\s+/gu, ' ').trim();
const equal = (left, right) => JSON.stringify(left) === JSON.stringify(right);

function check(name, condition, expected, actual) {
  evidence.checks.push({ check: name, status: condition ? 'PASS' : 'FAIL', expected, actual });
  if (!condition) throw new Error(`QA_FAILED ${name}: expected=${JSON.stringify(expected)} actual=${JSON.stringify(actual)}`);
}

function validateEnglish(surface, label) {
  check(`${label}:html_language`, surface.lang === 'en', 'en', surface.lang);
  check(`${label}:h1`, surface.h1 === 'Microsoft 365 (EN)', 'Microsoft 365 (EN)', surface.h1);
  check(`${label}:subtitle`, surface.subtitle === copy.subtitle, copy.subtitle, surface.subtitle);
  check(`${label}:four_plans`, surface.cards.length === 4, 4, surface.cards.length);
  for (const [index, product] of copy.products.entries()) {
    const card = surface.cards[index];
    check(`${label}:plan_${product.source_id}_title`, card.title === product.title, product.title, card.title);
    check(`${label}:plan_${product.source_id}_features`, equal(card.features, product.features), product.features, card.features);
    check(`${label}:plan_${product.source_id}_price`, card.annualAmount === Number(product.price), Number(product.price), card.annualAmount);
    check(`${label}:plan_${product.source_id}_cta`, card.cta === 'Register now', 'Register now', card.cta);
    check(`${label}:plan_${product.source_id}_link`, /^\/(?!\/)[^\s?#]+\//u.test(card.href)
      && (product.source_id !== 1008 || !card.href.includes('ung-dung-microsoft-365')),
    'internal English product route', card.href);
  }
  // Currency remains VND as on the source page; its đ symbol is not untranslated copy.
  const languageText = surface.contentText.replace(/\d[\d.,\s]*[đ₫]/gu, '');
  const vietnamese = /[ÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴĐàáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/u;
  check(`${label}:no_vietnamese_page_copy`, !vietnamese.test(languageText), false, vietnamese.test(languageText));
}

function validateVietnamese(surface, label) {
  check(`${label}:html_language`, surface.lang === 'vi', 'vi', surface.lang);
  check(`${label}:subtitle_unchanged`, surface.subtitle === copy.source_subtitle, copy.source_subtitle, surface.subtitle);
  check(`${label}:four_plans`, surface.cards.length === 4, 4, surface.cards.length);
  for (const [index, product] of oracle.products.entries()) {
    const card = surface.cards[index];
    check(`${label}:plan_${product.id}_title_unchanged`, card.title === product.title, product.title, card.title);
    check(`${label}:plan_${product.id}_features_unchanged`, equal(card.features, product.features), product.features, card.features);
    check(`${label}:plan_${product.id}_price_unchanged`, card.annualAmount === Number(product.price), Number(product.price), card.annualAmount);
  }
}

async function readSurface(page) {
  return page.evaluate(() => {
    const norm = value => String(value ?? '').replace(/\s+/gu, ' ').trim();
    const content = document.querySelector('main .article-content');
    if (!content) throw new Error('Page article content unavailable');
    const links = [...content.querySelectorAll('a[data-esc-buy-now]')];
    const cards = links.map(link => {
      const card = link.closest('div.relative.flex.flex-col');
      if (!card) throw new Error('Microsoft plan card container unavailable');
      const amounts = norm(card.textContent).match(/\d[\d.,]*[đ₫]/gu) || [];
      return {
        title: norm(card.querySelector('h3')?.textContent),
        features: [...card.querySelectorAll('.space-y-4.mb-8 > div')].map(item => norm(item.textContent)),
        amounts,
        annualAmount: Number((amounts[1] || '').replace(/\D/gu, '')),
        cta: norm(link.textContent),
        href: link.getAttribute('href') || '',
        memberId: link.getAttribute('data-esc-member-id') || '',
        memberType: link.getAttribute('data-esc-member-type') || '',
      };
    });
    return {
      url: location.href,
      lang: document.documentElement.lang,
      h1: norm(document.querySelector('main h1')?.textContent),
      subtitle: norm(content.querySelector('#esc-microsoft-office-365-1 p')?.textContent),
      contentText: norm(content.innerText),
      cards,
      images: [...document.images].map(image => Object.fromEntries(
        ['src', 'srcset', 'width', 'height'].map(key => [key, image.getAttribute(key) || '']))),
      contentImages: [...content.querySelectorAll('img')].map(image => image.getAttribute('src') || ''),
      brokenVisibleImages: [...document.images].filter(image => {
        const visible = image.checkVisibility
          ? image.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
          : Boolean(image.getClientRects().length);
        return visible && (!image.complete || image.naturalWidth === 0);
      }).map(image => image.getAttribute('src') || image.getAttribute('srcset') || ''),
      width: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      languageLinks: Object.fromEntries([...document.querySelectorAll('a.btn-lang-switch[data-lang]')]
        .map(link => [link.getAttribute('data-lang'), link.getAttribute('href')])),
    };
  });
}

async function imageDiagnostics(page) {
  return page.evaluate(() => ({
    url: location.href,
    viewport: { width: innerWidth, height: innerHeight, scrollX, scrollY },
    document: { scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight,
      scrollBehavior: getComputedStyle(document.documentElement).scrollBehavior },
    images: [...document.images].map((image, index) => {
      const rect = image.getBoundingClientRect();
      const style = getComputedStyle(image);
      const ancestors = [];
      for (let node = image.parentElement; node; node = node.parentElement) {
        const value = getComputedStyle(node).contentVisibility;
        if (value !== 'visible') ancestors.push({ tag: node.tagName, id: node.id, contentVisibility: value });
      }
      return { index, id: image.id, src: image.getAttribute('src') || '', srcset: image.getAttribute('srcset') || '',
        currentSrc: image.currentSrc, loading: image.loading, decoding: image.decoding,
        complete: image.complete, naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight,
        checkVisibility: image.checkVisibility
          ? image.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, contentVisibilityAuto: false })
          : Boolean(image.getClientRects().length),
        checkVisibilityIncludingAuto: image.checkVisibility
          ? image.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, contentVisibilityAuto: true })
          : Boolean(image.getClientRects().length),
        rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height, top: rect.top, bottom: rect.bottom },
        style: { display: style.display, visibility: style.visibility, opacity: style.opacity,
          contentVisibility: style.contentVisibility }, contentVisibilityAncestors: ancestors };
    }),
  }));
}

async function activateLazyRegions(page) {
  // Ordinary scrolling activates content-visibility:auto. Never change site CSS,
  // loading attributes, src/srcset, or image content to make the check pass.
  const regions = page.locator('footer, .esc-section-item');
  const count = await regions.count();
  if (count > 40) throw new Error('QA_READINESS_REGION_LIMIT_EXCEEDED');
  for (let index = 0; index < count; index++) {
    await regions.nth(index).evaluate(async element => {
      for (let node = element; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse'
          || style.contentVisibility === 'hidden') return;
      }
      element.scrollIntoView({ behavior: 'instant', block: 'start', inline: 'nearest' });
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
  }
}

async function settle(page) {
  evidence.currentSurface = { url: page.url(), viewport: page.viewportSize(), phase: 'readiness' };
  const deadline = Date.now() + 60_000;
  await page.waitForSelector('main .article-content a[data-esc-buy-now]', { timeout: 30_000 });
  await page.evaluate(async () => {
    await Promise.race([document.fonts.ready, new Promise(resolve => setTimeout(resolve, 10_000))]);
  });
  await activateLazyRegions(page);
  const imageCount = await page.locator('img').count();
  if (imageCount > 100) throw new Error('QA_READINESS_IMAGE_LIMIT_EXCEEDED');
  const imageResults = [];
  for (let index = 0; index < imageCount; index++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error('QA_IMAGE_READINESS_DEADLINE_EXCEEDED');
    const result = await page.evaluate(({ index, timeout }) => {
      const image = document.images[index];
      if (!image) return { index, status: 'missing' };
      const diagnostic = () => {
        const rect = image.getBoundingClientRect();
        return { index, src: image.getAttribute('src') || '', srcset: image.getAttribute('srcset') || '',
          currentSrc: image.currentSrc, complete: image.complete, naturalWidth: image.naturalWidth,
          checkVisibility: image.checkVisibility
            ? image.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, contentVisibilityAuto: false })
            : Boolean(image.getClientRects().length),
          rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } };
      };
      // Offscreen auto-content must be visited. Truly hidden menu/chat images
      // remain hidden; the QA never opens them or alters presentation styles.
      for (let node = image; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse'
          || style.contentVisibility === 'hidden' || Number(style.opacity) === 0) {
          return { ...diagnostic(), status: 'css_hidden' };
        }
      }
      return new Promise(resolve => {
        let finished = false;
        const finish = status => {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          image.removeEventListener('load', loaded);
          image.removeEventListener('error', failed);
          resolve({ ...diagnostic(), status });
        };
        const loaded = () => finish(image.complete && image.naturalWidth > 0 ? 'loaded' : 'broken');
        const failed = () => finish('broken');
        const timer = setTimeout(() => finish('timeout'), timeout);
        image.addEventListener('load', loaded);
        image.addEventListener('error', failed);
        image.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });
        // Keep the viewport here until this image's original request finishes.
        requestAnimationFrame(() => requestAnimationFrame(() => {
          if (image.complete && image.naturalWidth > 0) finish('loaded');
          else if (image.complete && image.currentSrc) finish('broken');
        }));
      });
    }, { index, timeout: Math.min(15_000, remaining) });
    imageResults.push(result);
    if (!['loaded', 'css_hidden'].includes(result.status)) {
      evidence.readiness.push({ url: page.url(), viewport: page.viewportSize(), images: imageResults });
      throw new Error(`QA_IMAGE_${result.status.toUpperCase()} ${JSON.stringify(result)}`);
    }
  }
  evidence.readiness.push({ url: page.url(), viewport: page.viewportSize(), images: imageResults });
  await page.evaluate(async () => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  // Preserve the original integrity criterion after restoring the viewport.
  // A network error/zero-width image fails; there are no page or image retries.
  const final = await imageDiagnostics(page);
  const broken = final.images.filter(image => image.checkVisibility && (!image.complete || image.naturalWidth === 0));
  if (broken.length) {
    evidence.failureSurface = final;
    throw new Error(`QA_IMAGE_INTEGRITY_FAILED ${JSON.stringify(broken)}`);
  }
  evidence.currentSurface.phase = 'assertions';
}

async function visit(page, locale) {
  const response = await page.goto(origin + routes[locale], { waitUntil: 'domcontentloaded', timeout: 60_000 });
  check(`${locale}:http`, response?.status() === 200, 200, response?.status());
  await settle(page);
  return readSurface(page);
}

const browser = await chromium.launch({ headless: true });
let currentPage;
try {
  for (const viewport of [{ name: 'desktop', width: 1440, height: 1000 }, { name: 'mobile', width: 390, height: 844 }]
    .filter(viewport => selectedViewports.includes(viewport.name))) {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, serviceWorkers: 'block' });
    // This QA must not submit forms, carts, analytics writes, or other mutations.
    await context.route('**/*', route => ['GET', 'HEAD', 'OPTIONS'].includes(route.request().method())
      ? route.continue() : route.abort('blockedbyclient'));
    const page = await context.newPage();
    page.setDefaultTimeout(30_000);
    context.on('response', response => {
      if (response.request().resourceType() === 'image' && response.status() >= 400) {
        evidence.networkImageFailures.push({ viewport: viewport.name, page: page.url(),
          kind: 'http', url: response.url(), status: response.status() });
      }
    });
    context.on('requestfailed', request => {
      if (request.resourceType() === 'image') {
        evidence.networkImageFailures.push({ viewport: viewport.name, page: page.url(),
          kind: 'transport', url: request.url(), error: request.failure()?.errorText || 'unknown' });
      }
    });
    currentPage = page;
    const vi = await visit(page, 'vi');
    validateVietnamese(vi, `${viewport.name}:vi`);
    const en = await visit(page, 'en');
    validateEnglish(en, `${viewport.name}:en`);
    if (viewport.name === 'desktop') {
      for (const [index, card] of en.cards.entries()) {
        const detailURL = new URL(card.href, origin);
        check(`product_${copy.products[index].source_id}:same_origin`, detailURL.origin === origin,
          origin, detailURL.origin);
        const detail = await context.request.get(detailURL.href, { timeout: 30000, maxRedirects: 0 });
        check(`product_${copy.products[index].source_id}:detail_http`, detail.status() === 200,
          200, detail.status());
      }
    }
    check(`${viewport.name}:price_and_order_parity`, equal(en.cards.map(card => card.amounts), vi.cards.map(card => card.amounts)),
      vi.cards.map(card => card.amounts), en.cards.map(card => card.amounts));
    check(`${viewport.name}:member_mapping_preserved`, equal(en.cards.map(card => card.memberId), vi.cards.map(card => card.memberId)),
      vi.cards.map(card => card.memberId), en.cards.map(card => card.memberId));
    check(`${viewport.name}:all_image_source_parity`, equal(en.images, vi.images), vi.images, en.images);
    check(`${viewport.name}:original_images_preserved`, equal(en.images, oracle.page_images), oracle.page_images, en.images);
    check(`${viewport.name}:content_image_parity`, equal(en.contentImages, vi.contentImages), vi.contentImages, en.contentImages);
    for (const [locale, surface] of [['vi', vi], ['en', en]]) {
      check(`${viewport.name}:${locale}:no_broken_visible_images`, surface.brokenVisibleImages.length === 0, [], surface.brokenVisibleImages);
      check(`${viewport.name}:${locale}:no_horizontal_overflow`, surface.scrollWidth <= surface.width + 1, surface.width, surface.scrollWidth);
      check(`${viewport.name}:${locale}:language_destinations`, equal(surface.languageLinks, routes), routes, surface.languageLinks);
    }
    const screenshot = `microsoft-365-en-${viewport.name}.png`;
    // Keep the lazy footer rendered during the full-page capture. This is an
    // ordinary scroll, not a content-visibility/style override.
    await activateLazyRegions(page);
    await page.screenshot({ path: path.join(output, screenshot), fullPage: true, animations: 'disabled' });
    await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: 'instant' }));
    evidence.screenshots.push(screenshot);
    if (viewport.name === 'desktop') {
      await page.locator('a.btn-lang-switch[data-lang="vi"]').first().click();
      await page.waitForURL(url => url.origin === origin && url.pathname === routes.vi, { timeout: 30_000 });
      await settle(page);
      validateVietnamese(await readSurface(page), 'desktop:clicked_vi');
      await page.locator('a.btn-lang-switch[data-lang="en"]').first().click();
      await page.waitForURL(url => url.origin === origin && url.pathname === routes.en, { timeout: 30_000 });
      await settle(page);
      validateEnglish(await readSurface(page), 'desktop:clicked_en');
    }
    evidence.viewports.push({ viewport: viewport.name, width: viewport.width, height: viewport.height,
      vi: { lang: vi.lang, cards: vi.cards, images: vi.images }, en: { lang: en.lang, cards: en.cards, images: en.images } });
    await context.close();
    currentPage = undefined;
  }
  evidence.status = 'QA_PASS';
  console.log(`QA_PASS Microsoft 365 EN: ${evidence.checks.length} checks, viewports=${selectedViewports.join(',')}, 4 products, 33 feature paragraphs, original images preserved`);
} catch (error) {
  evidence.status = 'QA_FAILED';
  evidence.error = normalize(error.message);
  if (currentPage && !currentPage.isClosed()) {
    evidence.currentSurface = { url: currentPage.url(), viewport: currentPage.viewportSize(),
      phase: evidence.currentSurface?.phase || 'unknown' };
    evidence.failureSurface = await imageDiagnostics(currentPage).catch(diagnosticError => ({ error: normalize(diagnosticError.message) }));
  }
  if (currentPage && !currentPage.isClosed() && new URL(currentPage.url()).origin === origin) {
    await currentPage.screenshot({ path: path.join(output, 'failure-public.png'), fullPage: true, animations: 'disabled' }).catch(() => {});
  }
  console.error(evidence.error);
  process.exitCode = 1;
} finally {
  await writeFile(path.join(output, 'public-qa.json'), JSON.stringify(evidence, null, 2) + '\n');
  await browser.close();
}
