import { chromium } from 'playwright';

const site = 'https://esc.vn';
const member = 'https://member.esc.vn';
const runTag = String(process.env.GITHUB_RUN_ID || Date.now());
const runAttempt = String(process.env.GITHUB_RUN_ATTEMPT || '1');

function assert(ok, message) { if (!ok) throw new Error(message); }

function isAgentStreamResponse(response) {
  try {
    return new URL(response.url()).pathname === '/api/agent/chat-stream' &&
      response.request().method() === 'POST';
  } catch (_) {
    return false;
  }
}

async function readAgentStreamDone(response) {
  const raw = await response.text();
  let done = null;
  for (const block of raw.replace(/\r\n/g, '\n').split('\n\n')) {
    let event = 'message';
    const dataLines = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    }
    if (!dataLines.length) continue;
    let data = {};
    try { data = JSON.parse(dataLines.join('\n')); } catch (_) { continue; }
    if (event === 'error') throw new Error(String(data?.message || 'Agent stream error'));
    if (event === 'done') done = data;
  }
  assert(done && typeof done === 'object', `Agent stream missing done event: ${raw.slice(0,1200)}`);
  return done;
}

function attachDiagnostics(page, label) {
  page.on('console', msg => console.log(`BROWSER_CONSOLE[${label}] ${msg.type()}: ${msg.text()}`));
  page.on('pageerror', error => console.log(`BROWSER_PAGEERROR[${label}] ${error.message}`));
  page.on('requestfailed', req => console.log(`BROWSER_REQUESTFAILED[${label}] ${req.method()} ${req.url()} ${req.failure()?.errorText || ''}`));
}

async function openChat(page) {
  await page.goto(site, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#widget-toggle').click();
  await page.locator('#ai-agent-btn').click();
  await page.locator('#chat-input').waitFor({ state: 'visible', timeout: 15000 });
}

async function waitForChatText(page, needle, timeout = 30000) {
  await page.waitForFunction((needle) => document.querySelector('#chat-messages')?.textContent?.includes(needle), needle, { timeout });
}

async function clearChat(page) {
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#clear-chat-btn').click();
  await page.getByRole('button', { name: 'Tên miền', exact: true }).waitFor({ timeout: 15000 });
}

async function ask(page, message, expectedDomain) {
  const responsePromise = page.waitForResponse(isAgentStreamResponse, { timeout: 60000 });
  await page.locator('#chat-input').fill(message);
  await page.locator('#chat-form').evaluate(form => form.requestSubmit());
  const response = await responsePromise;
  assert(response.ok(), `Agent chat HTTP ${response.status()}`);
  const body = await readAgentStreamDone(response);
  const actions = Array.isArray(body?.actions) ? body.actions : [];
  assert(actions.some(a => a?.type === 'domain_check' && String(a?.domain || '').toLowerCase() === expectedDomain),
    `Agent did not emit domain_check for ${expectedDomain}: ${JSON.stringify(body).slice(0,900)}`);
  return body;
}

async function mockMember(page, mode, targetDomain) {
  await page.addInitScript(({ mode, targetDomain, member }) => {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const raw = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      const url = new URL(raw, window.location.href);
      if (url.origin !== member) return nativeFetch(input, init);

      if (url.pathname === '/api/cart/check.php') {
        const domain = String(url.searchParams.get('d') || '').toLowerCase();
        let available = mode === 'available' && domain === targetDomain;
        if (mode === 'taken') available = [
          'nhanesc.net.vn',
          'nhan.net.vn',
          'nhan.ap.vn',
          'nhan.ad.vn',
          'nhan.on.vn',
        ].includes(domain);
        return new Response(JSON.stringify({
          ok: true, available, busy: available ? '0' : '1', product_id: 1,
          is_vn: domain.endsWith('.vn'), is_premium: false, domain, years: 1, total: 100000,
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }

      return nativeFetch(input, init);
    };
  }, { mode, targetDomain, member });

  await page.route(`${member}/cart.php**`, async route => {
    await route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Member cart QA</title>' });
  });
}

async function probeGenericUpstreams() {
  const timed = async (label, fn) => {
    const started = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const result = await fn(controller.signal);
      return { label, ms: Date.now() - started, ...result };
    } catch (error) {
      return { label, ms: Date.now() - started, error: String(error?.message || error) };
    } finally {
      clearTimeout(timeout);
    }
  };
  const domain = 'webnvn.com';
  const smartWhois = await timed('member-smart-whois', async (signal) => {
    const response = await fetch(`https://member.esc.vn/domain/checkdomain_smart.php?action=ajax_get_whois_detail&domain=${domain}`, {
      headers: { accept: 'text/html, application/json;q=0.9, */*;q=0.8' },
      signal,
    });
    const text = await response.text();
    return { status: response.status, length: text.length, hasExpiry: /expiry|expiration|expire|hết hạn/i.test(text), hasDomain: /webnvn\.com/i.test(text), body: text.slice(0, 300) };
  });
  const smartAjaxWhois = await timed('member-smart-whois-ajax', async (signal) => {
    const response = await fetch(`https://member.esc.vn/domain/checkdomain_smart.php?action=ajax_get_whois_detail&domain=${domain}`, {
      headers: {
        accept: 'text/html, application/json;q=0.9, */*;q=0.8',
        'x-requested-with': 'XMLHttpRequest',
        referer: 'https://member.esc.vn/domain/checkdomain_smart.php',
        'user-agent': 'Mozilla/5.0',
      },
      signal,
    });
    const text = await response.text();
    return { status: response.status, length: text.length, hasExpiry: /expiry|expiration|expire|hết hạn/i.test(text), hasDomain: /webnvn\.com/i.test(text), body: text.slice(0, 300) };
  });
  const memberWhois = await timed('member-whois', async (signal) => {
    const form = new FormData();
    form.append('domain', domain);
    const response = await fetch(`https://member.esc.vn/checkdomain/checkdomain_member.php?domain=${domain}&act=getwhois`, {
      method: 'POST',
      body: form,
      signal,
    });
    const text = await response.text();
    return { status: response.status, length: text.length, hasExpiry: /expiry|expiration|expire/i.test(text), hasDomain: /webnvn\.com/i.test(text), startsError: /^error\s*:/i.test(text.trim()) };
  });
  const memberCart = await timed('member-cart', async (signal) => {
    const response = await fetch(`https://member.esc.vn/api/cart/check.php?d=${domain}&years=1`, { headers: { accept: 'application/json' }, signal });
    const text = await response.text();
    return { status: response.status, length: text.length, body: text.slice(0, 300) };
  });
  const rdapOrg = await timed('rdap-org', async (signal) => {
    const response = await fetch(`https://rdap.org/domain/${domain}`, { headers: { accept: 'application/rdap+json, application/json' }, redirect: 'follow', signal });
    const text = await response.text();
    return { status: response.status, length: text.length, hasExpiration: /expiration/i.test(text), finalUrl: response.url };
  });
  const verisign = await timed('verisign-rdap', async (signal) => {
    const response = await fetch(`https://rdap.verisign.com/com/v1/domain/${domain}`, { headers: { accept: 'application/rdap+json, application/json' }, signal });
    const text = await response.text();
    return { status: response.status, length: text.length, hasExpiration: /expiration/i.test(text) };
  });
  console.log('ESC_GENERIC_UPSTREAM_DIAG=' + JSON.stringify({ smartWhois, smartAjaxWhois, memberWhois, memberCart, rdapOrg, verisign }));
}

const browser = await chromium.launch({ headless: true });
try {
  await probeGenericUpstreams();
  // Check-domain WHOIS modal: generic TLDs return raw WHOIS text from Member.
  // The UI must preserve line breaks instead of collapsing the payload into one paragraph.
  const whoisContext = await browser.newContext();
  const whoisPage = await whoisContext.newPage();
  attachDiagnostics(whoisPage, 'whois-modal');
  await whoisPage.goto(`${site}/check-domain?id=webnvn.com`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const whoisResponsePromise = whoisPage.waitForResponse(r =>
    r.url().includes('/api/checkdomain') && r.request().method() === 'POST',
    { timeout: 30000 });
  await whoisPage.evaluate(() => {
    window.dispatchEvent(new CustomEvent('global:handleWhois', {
      detail: { content: 'webnvn.com', isMess: false },
    }));
  });
  const whoisResponse = await whoisResponsePromise;
  assert(whoisResponse.ok(), `WHOIS modal API HTTP ${whoisResponse.status()}`);
  const whoisBody = await whoisResponse.json();
  assert(/WEBNVN\.COM/i.test(String(whoisBody?.whois || '')),
    `WHOIS modal API did not return webnvn.com: ${JSON.stringify(whoisBody).slice(0,900)}`);
  const rawWhois = whoisPage.locator('#whois-body-content pre.whois-raw');
  await rawWhois.waitFor({ state: 'visible', timeout: 15000 });
  const rawText = await rawWhois.textContent();
  const whiteSpace = await rawWhois.evaluate(el => getComputedStyle(el).whiteSpace);
  assert(String(rawText || '').includes('\n'),
    `Raw WHOIS lost line breaks: ${JSON.stringify(rawText).slice(0,900)}`);
  assert(whiteSpace === 'pre-wrap' || whiteSpace === 'break-spaces',
    `Raw WHOIS white-space is not preserved: ${whiteSpace}`);
  console.log('ESC_CHECKDOMAIN_WHOIS_FORMAT_QA=PASS domain=webnvn.com');
  await whoisContext.close();

  // Embed side configuration: verify the live production script really anchors
  // both the contact bubble and chat panel to the requested side.
  async function verifyEmbedSide(side) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    attachDiagnostics(page, 'embed-' + side);
    await page.setContent(
      `<!doctype html><html><body><script src="${site}/agent/embed.js" data-side="${side}" data-state="chat"></script></body></html>`,
      { waitUntil: 'load' },
    );
    await page.waitForFunction(() => {
      const host = document.querySelector('#esc-agent-embed');
      return !!host?.shadowRoot?.querySelector('.esc-contact') && !!host.shadowRoot.querySelector('.esc-panel');
    }, null, { timeout: 30000 });
    const geometry = await page.evaluate(() => {
      const host = document.querySelector('#esc-agent-embed');
      const root = host?.shadowRoot;
      const contact = root?.querySelector('.esc-contact')?.getBoundingClientRect();
      const panel = root?.querySelector('.esc-panel')?.getBoundingClientRect();
      return contact && panel ? {
        width: window.innerWidth,
        contactLeft: contact.left,
        contactRight: contact.right,
        panelLeft: panel.left,
        panelRight: panel.right,
      } : null;
    });
    assert(geometry, `Missing embed geometry for ${side}`);
    if (side === 'left') {
      assert(geometry.contactLeft < 50, `Left contact not anchored left: ${JSON.stringify(geometry)}`);
      assert(geometry.panelLeft < 50, `Left panel not anchored left: ${JSON.stringify(geometry)}`);
    } else {
      assert(geometry.width - geometry.contactRight < 50, `Right contact not anchored right: ${JSON.stringify(geometry)}`);
      assert(geometry.width - geometry.panelRight < 50, `Right panel not anchored right: ${JSON.stringify(geometry)}`);
    }

    await page.waitForFunction(() => {
      const root = document.querySelector('#esc-agent-embed')?.shadowRoot;
      const handle = root?.querySelector('.esc-resize');
      return !!handle && getComputedStyle(handle).display !== 'none' &&
        window.ESC_AGENT_WINDOW_BEHAVIOR?.version >= 4;
    }, null, { timeout: 15000 });

    const resized = await page.evaluate((side) => {
      const root = document.querySelector('#esc-agent-embed')?.shadowRoot;
      const panel = root?.querySelector('.esc-panel');
      const handle = root?.querySelector('.esc-resize');
      if (!panel || !handle) return null;
      const before = panel.getBoundingClientRect();
      const h = handle.getBoundingClientRect();
      const startX = h.left + h.width / 2;
      const startY = h.top + h.height / 2;
      const moveX = side === 'left' ? startX + 120 : startX - 120;
      const moveY = startY - 90;
      const init = { bubbles: true, cancelable: true, pointerId: 17, pointerType: 'mouse', button: 0 };
      handle.dispatchEvent(new PointerEvent('pointerdown', { ...init, clientX: startX, clientY: startY }));
      handle.dispatchEvent(new PointerEvent('pointermove', { ...init, clientX: moveX, clientY: moveY }));
      handle.dispatchEvent(new PointerEvent('pointerup', { ...init, clientX: moveX, clientY: moveY }));
      const after = panel.getBoundingClientRect();

      const h2 = handle.getBoundingClientRect();
      const sx2 = h2.left + h2.width / 2;
      const sy2 = h2.top + h2.height / 2;
      const extremeX = side === 'left' ? 5000 : -5000;
      handle.dispatchEvent(new PointerEvent('pointerdown', { ...init, pointerId: 18, clientX: sx2, clientY: sy2 }));
      handle.dispatchEvent(new PointerEvent('pointermove', { ...init, pointerId: 18, clientX: extremeX, clientY: -5000 }));
      handle.dispatchEvent(new PointerEvent('pointerup', { ...init, pointerId: 18, clientX: extremeX, clientY: -5000 }));
      const clamped = panel.getBoundingClientRect();
      return {
        before: { left: before.left, top: before.top, width: before.width, height: before.height, right: before.right, bottom: before.bottom },
        after: { left: after.left, top: after.top, width: after.width, height: after.height, right: after.right, bottom: after.bottom },
        clamped: { left: clamped.left, top: clamped.top, width: clamped.width, height: clamped.height, right: clamped.right, bottom: clamped.bottom },
        viewport: { width: innerWidth, height: innerHeight },
      };
    }, side);
    assert(resized, `Missing embed resize geometry for ${side}`);
    assert(resized.after.width > resized.before.width + 80 && resized.after.height > resized.before.height + 60,
      `Embed diagonal resize did not grow both dimensions for ${side}: ${JSON.stringify(resized)}`);
    assert(resized.clamped.left >= 9 && resized.clamped.top >= 9 &&
      resized.clamped.right <= resized.viewport.width - 9 &&
      resized.clamped.bottom <= resized.viewport.height - 9,
      `Embed resize escaped viewport for ${side}: ${JSON.stringify(resized)}`);

    await page.setViewportSize({ width: 390, height: 700 });
    await page.waitForTimeout(150);
    const mobile = await page.evaluate(() => {
      const root = document.querySelector('#esc-agent-embed')?.shadowRoot;
      const panel = root?.querySelector('.esc-panel');
      const handle = root?.querySelector('.esc-resize');
      if (!panel || !handle) return null;
      const rect = panel.getBoundingClientRect();
      return {
        handleDisplay: getComputedStyle(handle).display,
        left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom,
        width: rect.width, height: rect.height, viewportWidth: innerWidth, viewportHeight: innerHeight,
      };
    });
    assert(mobile && mobile.handleDisplay === 'none',
      `Embed resize handle must be disabled on compact viewport: ${JSON.stringify(mobile)}`);
    assert(mobile.left >= 0 && mobile.top >= 0 && mobile.right <= mobile.viewportWidth + 1 && mobile.bottom <= mobile.viewportHeight + 1,
      `Embed compact chat escaped viewport: ${JSON.stringify(mobile)}`);
    await context.close();
  }

  await verifyEmbedSide('left');
  await verifyEmbedSide('right');
  console.log('ESC_AGENT_EMBED_SIDE_QA=PASS left=1 right=1');

  // Main ESC chatbox: resize from the opposite bottom corner in both dimensions,
  // clamp hard to viewport bounds, and disable free resize on compact screens.
  const resizeContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const resizePage = await resizeContext.newPage();
  attachDiagnostics(resizePage, 'main-resize');
  await openChat(resizePage);
  await resizePage.locator('#chat-resize-handle').waitFor({ state: 'visible', timeout: 15000 });
  const mainResizeGeometry = await resizePage.evaluate(() => {
    const panel = document.querySelector('#ai-chat-box');
    const handle = document.querySelector('#chat-resize-handle');
    if (!panel || !handle) return null;
    const before = panel.getBoundingClientRect();
    const h = handle.getBoundingClientRect();
    const startX = h.left + h.width / 2;
    const startY = h.top + h.height / 2;
    const init = { bubbles: true, cancelable: true, pointerId: 27, pointerType: 'mouse', button: 0 };
    handle.dispatchEvent(new PointerEvent('pointerdown', { ...init, clientX: startX, clientY: startY }));
    handle.dispatchEvent(new PointerEvent('pointermove', { ...init, clientX: startX - 150, clientY: startY - 100 }));
    handle.dispatchEvent(new PointerEvent('pointerup', { ...init, clientX: startX - 150, clientY: startY - 100 }));
    const after = panel.getBoundingClientRect();

    const h2 = handle.getBoundingClientRect();
    const sx2 = h2.left + h2.width / 2;
    const sy2 = h2.top + h2.height / 2;
    handle.dispatchEvent(new PointerEvent('pointerdown', { ...init, pointerId: 28, clientX: sx2, clientY: sy2 }));
    handle.dispatchEvent(new PointerEvent('pointermove', { ...init, pointerId: 28, clientX: -5000, clientY: -5000 }));
    handle.dispatchEvent(new PointerEvent('pointerup', { ...init, pointerId: 28, clientX: -5000, clientY: -5000 }));
    const clamped = panel.getBoundingClientRect();
    return {
      before: { width: before.width, height: before.height },
      after: { width: after.width, height: after.height },
      clamped: { left: clamped.left, top: clamped.top, right: clamped.right, bottom: clamped.bottom, width: clamped.width, height: clamped.height },
      viewport: { width: innerWidth, height: innerHeight },
      behaviorVersion: window.ESC_AGENT_WINDOW_BEHAVIOR?.version || 0,
    };
  });
  assert(mainResizeGeometry?.behaviorVersion >= 4,
    `Main chat did not load resize behavior v4: ${JSON.stringify(mainResizeGeometry)}`);
  assert(mainResizeGeometry.after.width > mainResizeGeometry.before.width + 100 &&
    mainResizeGeometry.after.height > mainResizeGeometry.before.height + 70,
    `Main diagonal resize did not grow both dimensions: ${JSON.stringify(mainResizeGeometry)}`);
  assert(mainResizeGeometry.clamped.left >= 9 && mainResizeGeometry.clamped.top >= 9 &&
    mainResizeGeometry.clamped.right <= mainResizeGeometry.viewport.width - 9 &&
    mainResizeGeometry.clamped.bottom <= mainResizeGeometry.viewport.height - 9,
    `Main chat resize escaped viewport: ${JSON.stringify(mainResizeGeometry)}`);
  await resizePage.setViewportSize({ width: 390, height: 700 });
  await resizePage.waitForTimeout(150);
  const compactResize = await resizePage.evaluate(() => {
    const panel = document.querySelector('#ai-chat-box');
    const handle = document.querySelector('#chat-resize-handle');
    if (!panel || !handle) return null;
    const rect = panel.getBoundingClientRect();
    return {
      handleDisplay: getComputedStyle(handle).display,
      left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom,
      viewportWidth: innerWidth, viewportHeight: innerHeight,
    };
  });
  assert(compactResize?.handleDisplay === 'none',
    `Main resize handle must be hidden on compact viewport: ${JSON.stringify(compactResize)}`);
  assert(compactResize.left >= 0 && compactResize.top >= 0 &&
    compactResize.right <= compactResize.viewportWidth + 1 &&
    compactResize.bottom <= compactResize.viewportHeight + 1,
    `Main compact chat escaped viewport: ${JSON.stringify(compactResize)}`);
  console.log('ESC_AGENT_RESIZE_QA=PASS main=1 embed_left=1 embed_right=1 viewport_clamp=1 compact_disabled=1');
  await resizeContext.close();

  // Guided service navigation: fresh chat exposes exactly the four approved
  // entry points, then local deterministic subflows before the Agent is needed.
  const ctaContext = await browser.newContext();
  const ctaPage = await ctaContext.newPage();
  attachDiagnostics(ctaPage, 'cta');
  await openChat(ctaPage);
  for (const label of ['Tên miền', 'Hosting', 'SSL', 'Hỗ trợ']) {
    await ctaPage.getByRole('button', { name: label, exact: true }).waitFor({ timeout: 15000 });
  }
  console.log('ESC_AGENT_STARTER_CTA_QA=PASS count=4');

  // The streaming transport must expose real high-level progress before answer
  // deltas, without exposing Planner JSON, then finish with a done envelope.
  const streamProbe = await ctaPage.evaluate(async () => {
    const response = await fetch('/api/agent/chat-stream', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
      cache: 'no-store',
      body: JSON.stringify({
        message: 'So sánh B100, S50 và S100 theo dung lượng, database, email, băng thông và giá.',
        sessionId: 'qa-stream-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
        flowContext: { service: 'hosting', operation: 'consult' },
      }),
    });
    if (!response.body) return { status: response.status, events: [], doneReply: '' };
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const started = performance.now();
    const events = [];
    let buffer = '';
    let doneReply = '';
    while (true) {
      const part = await reader.read();
      if (part.value) {
        buffer += decoder.decode(part.value, { stream: !part.done });
        buffer = buffer.replace(/\r\n/g, '\n');
      }
      let boundary = buffer.indexOf('\n\n');
      while (boundary >= 0) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf('\n\n');
        let event = 'message';
        const dataLines = [];
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
        }
        if (!dataLines.length) continue;
        let data = {};
        try { data = JSON.parse(dataLines.join('\n')); } catch (_) { continue; }
        events.push({
          event,
          code: String(data?.code || ''),
          textLength: String(data?.text || '').length,
          ms: Math.round(performance.now() - started),
        });
        if (event === 'done') doneReply = String(data?.reply || '');
      }
      if (part.done) break;
    }
    return { status: response.status, events, doneReply };
  });
  assert(streamProbe.status === 200, `Agent stream HTTP ${streamProbe.status}`);
  const statusEvents = streamProbe.events.filter(item => item.event === 'status');
  const firstDeltaIndex = streamProbe.events.findIndex(item => item.event === 'delta' && item.textLength > 0);
  const doneIndex = streamProbe.events.findIndex(item => item.event === 'done');
  assert(statusEvents.length >= 2, `Missing Agent progress events: ${JSON.stringify(streamProbe.events)}`);
  assert(statusEvents.some(item => ['reviewing_products', 'collecting_products'].includes(item.code)),
    `Product collection progress missing: ${JSON.stringify(statusEvents)}`);
  assert(statusEvents.some(item => item.code === 'comparing'),
    `Comparison progress missing: ${JSON.stringify(statusEvents)}`);
  assert(firstDeltaIndex > 0 && doneIndex > firstDeltaIndex,
    `Expected status -> delta -> done order: ${JSON.stringify(streamProbe.events)}`);
  assert(/B100/i.test(streamProbe.doneReply) && /S50/i.test(streamProbe.doneReply),
    'Stream done reply lost compared products');
  console.log('ESC_AGENT_STREAM_QA=PASS status=' + statusEvents.map(item => item.code).join(',') +
    ' event_order=1 delta_before_done=1');

  // ChatGPT-like scroll: once the visitor scrolls upward during generation,
  // incoming status/delta/final DOM updates must not drag the viewport to bottom.
  const scrollContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const scrollPage = await scrollContext.newPage();
  attachDiagnostics(scrollPage, 'stream-scroll');
  await openChat(scrollPage);
  await scrollPage.getByRole('button', { name: 'Tên miền', exact: true }).waitFor({ timeout: 15000 });
  await scrollPage.evaluate(() => {
    const messages = document.querySelector('#chat-messages');
    if (!messages) return;
    for (let i = 0; i < 18; i += 1) {
      const filler = document.createElement('div');
      filler.textContent = 'QA scroll filler ' + i;
      filler.style.minHeight = '48px';
      filler.style.flex = '0 0 auto';
      messages.appendChild(filler);
    }
    messages.scrollTop = messages.scrollHeight;
  });
  let streamHeadersResolved = false;
  let streamResponseStatus = 0;
  scrollPage.on('response', response => {
    try {
      if (new URL(response.url()).pathname === '/api/agent/chat-stream' &&
          response.request().method() === 'POST') {
        streamHeadersResolved = true;
        streamResponseStatus = response.status();
      }
    } catch (_) {}
  });

  const waitForProgressState = async (accept, timeout = 30000) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const response = await scrollPage.waitForResponse(r =>
        r.url().includes('/api/agent/progress') && r.request().method() === 'GET',
        { timeout: Math.min(5000, Math.max(1000, deadline - Date.now())) });
      if (!response.ok()) continue;
      const state = await response.json().catch(() => ({}));
      if (accept(state)) return state;
    }
    throw new Error('Timed out waiting for live Agent progress state');
  };

  const firstProgressPromise = scrollPage.waitForResponse(r =>
    r.url().includes('/api/agent/progress') && r.request().method() === 'GET',
    { timeout: 15000 });
  await scrollPage.locator('#chat-input').fill('So sánh B100, S50 và S100 giúp tôi.');
  await scrollPage.locator('#chat-form').evaluate(form => form.requestSubmit());
  await firstProgressPromise;

  const livePhase = await waitForProgressState(state =>
    ['reviewing_products', 'collecting_products', 'comparing', 'answering'].includes(String(state?.code || ''))
  );
  assert(!streamHeadersResolved,
    `Live progress arrived only after buffered stream headers: ${JSON.stringify(livePhase)}`);
  console.log('ESC_AGENT_LIVE_PROGRESS_QA=PASS phase=' + String(livePhase.code || '') +
    ' before_stream_headers=1');

  const messagesLocator = scrollPage.locator('#chat-messages');

  const livePartial = await waitForProgressState(state =>
    typeof state?.partial === 'string' && state.partial.length >= 20
  , 45000);
  assert(!streamHeadersResolved,
    `Partial answer was not live before buffered stream completion: ${JSON.stringify({
      code: livePartial?.code, partialLength: String(livePartial?.partial || '').length
    })}`);
  await scrollPage.waitForFunction(() => {
    const bots = [...document.querySelectorAll('#chat-messages > [data-message-sender="bot"]')];
    const last = bots[bots.length - 1];
    const content = last?.querySelector('[data-message-content][data-stream-markdown="true"]');
    if (!content || (content.textContent || '').trim().length < 20) return false;
    return !!content.querySelector('p, strong, ul, ol, table, h1, h2, h3');
  }, null, { timeout: 10000 });
  const partialRender = await scrollPage.locator(
    '#chat-messages > [data-message-sender="bot"]:last-of-type [data-message-content]'
  ).evaluate(el => {
    const bot = el.closest('[data-message-sender="bot"]');
    return {
      markdown: el.getAttribute('data-stream-markdown') === 'true',
      hasStructuredHtml: !!el.querySelector('p, strong, ul, ol, table, h1, h2, h3'),
      rawMarkerVisible: /(?:\*\*|^#{1,3}\s|^[-*+]\s)/m.test(el.textContent || ''),
      frameCount: Number(bot?.getAttribute('data-stream-frame-count') || 0),
      maxStep: Number(bot?.getAttribute('data-stream-max-step') || 0),
    };
  });
  assert(partialRender.markdown && partialRender.hasStructuredHtml,
    `Streaming Markdown was not rendered incrementally: ${JSON.stringify(partialRender)}`);
  assert(partialRender.frameCount >= 5 && partialRender.maxStep > 0 && partialRender.maxStep <= 21,
    `Agent stream was not visually smoothed across animation frames: ${JSON.stringify(partialRender)}`);
  console.log('ESC_AGENT_SMOOTH_STREAM_QA=PASS frames=' + partialRender.frameCount +
    ' max_step=' + partialRender.maxStep);

  const readingHoldStart = await messagesLocator.evaluate(el => {
    const bots = [...el.querySelectorAll(':scope > [data-message-sender="bot"]')];
    const last = bots[bots.length - 1];
    return {
      top: el.scrollTop,
      frameCount: Number(last?.getAttribute('data-stream-frame-count') || 0),
      viewportLocked: last?.getAttribute('data-stream-viewport-locked') === 'true',
    };
  });
  assert(readingHoldStart.viewportLocked,
    `Stream did not lock the reading viewport: ${JSON.stringify(readingHoldStart)}`);
  await scrollPage.waitForFunction(({ frameStart }) => {
    const messages = document.querySelector('#chat-messages');
    const bots = [...(messages?.querySelectorAll(':scope > [data-message-sender="bot"]') || [])];
    const last = bots[bots.length - 1];
    return Number(last?.getAttribute('data-stream-frame-count') || 0) >= frameStart + 6;
  }, { frameStart: readingHoldStart.frameCount }, { timeout: 10000 });
  const readingHoldAfter = await messagesLocator.evaluate(el => ({
    top: el.scrollTop,
    distanceFromBottom: el.scrollHeight - el.scrollTop - el.clientHeight,
  }));
  assert(Math.abs(readingHoldAfter.top - readingHoldStart.top) <= 2,
    `Agent moved the viewport while the reader was following the streamed answer: ${JSON.stringify({
      before: readingHoldStart, after: readingHoldAfter
    })}`);
  console.log('ESC_AGENT_READING_VIEWPORT_QA=PASS before=' + Math.round(readingHoldStart.top) +
    ' after=' + Math.round(readingHoldAfter.top) + ' growth_without_scroll=1');

  await messagesLocator.hover();
  await scrollPage.mouse.wheel(0, -1800);
  await scrollPage.waitForTimeout(250);
  const scrollBefore = await messagesLocator.evaluate(el => el.scrollTop);
  const scrollDuringPartial = await messagesLocator.evaluate(el => ({
    top: el.scrollTop,
    distanceFromBottom: el.scrollHeight - el.scrollTop - el.clientHeight,
  }));
  assert(scrollBefore < 120, `Real wheel input did not establish scrolled-up state: ${scrollBefore}`);
  assert(scrollDuringPartial.top < 120 && scrollDuringPartial.distanceFromBottom > 120,
    `Agent dragged user to bottom while partial answer arrived: ${JSON.stringify(scrollDuringPartial)}`);
  console.log('ESC_AGENT_LIVE_PARTIAL_QA=PASS partial_chars=' +
    String(livePartial.partial || '').length + ' markdown_live=1 before_stream_headers=1');

  await scrollPage.waitForFunction(() => {
    const bots = [...document.querySelectorAll('#chat-messages > [data-message-sender="bot"]')];
    const last = bots[bots.length - 1];
    return !!last?.querySelector('[data-copy-message]');
  }, null, { timeout: 60000 });
  assert(streamHeadersResolved && streamResponseStatus === 200,
    `Sticky-scroll stream did not finish successfully: resolved=${streamHeadersResolved} status=${streamResponseStatus}`);
  const scrollAfter = await scrollPage.locator('#chat-messages').evaluate(el => ({
    top: el.scrollTop,
    distanceFromBottom: el.scrollHeight - el.scrollTop - el.clientHeight,
  }));
  assert(scrollAfter.top < 120 && scrollAfter.distanceFromBottom > 120,
    `Agent dragged user to bottom when final response rendered: ${JSON.stringify(scrollAfter)}`);
  console.log('ESC_AGENT_STICKY_SCROLL_QA=PASS input=wheel before=' + Math.round(scrollBefore) +
    ' during=' + Math.round(scrollDuringPartial.top) +
    ' after=' + Math.round(scrollAfter.top) + ' bottom_gap=' + Math.round(scrollAfter.distanceFromBottom));
  await scrollContext.close();

  // Product comparison regression: legacy Hosting products keep their technical
  // specs in Woo post_content. The Agent must expose those specs instead of
  // claiming only price/term data is available.
  const comparison = await ctaPage.evaluate(async () => {
    const sid = 'qa-hosting-specs-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    const response = await fetch('/api/agent/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify({
        message: 'Hãy so sánh B100, Basic Hosting (S50), STANDARD HOSTING (S100) theo dung lượng, database, số website, email, băng thông và giá.',
        sessionId: sid,
        flowContext: { service: 'hosting', operation: 'consult' },
      }),
    });
    return { status: response.status, body: await response.json() };
  });
  assert(comparison.status === 200,
    `Hosting product comparison HTTP ${comparison.status}: ${JSON.stringify(comparison.body).slice(0,1600)}`);
  const comparisonReply = String(comparison.body?.reply || '');
  assert(/2\.000\s*MB|2000\s*MB/iu.test(comparisonReply),
    `B100 storage missing from comparison: ${JSON.stringify(comparison.body).slice(0,1800)}`);
  assert(/4\.000\s*MB|4000\s*MB/iu.test(comparisonReply),
    `S50 storage missing from comparison: ${JSON.stringify(comparison.body).slice(0,1800)}`);
  assert(/6\.000\s*MB|6000\s*MB/iu.test(comparisonReply),
    `S100 storage missing from comparison: ${JSON.stringify(comparison.body).slice(0,1800)}`);
  assert(/database|website|email|băng\s*thông/iu.test(comparisonReply),
    `Hosting technical specs missing from comparison: ${JSON.stringify(comparison.body).slice(0,1800)}`);
  assert(!/(chưa\s+(?:đủ|có)\s+dữ\s+liệu.{0,120}S100|S100.{0,120}chưa\s+(?:đủ|có)\s+dữ\s+liệu|S100.{0,120}chưa\s+có\s+thông\s+số)/isu.test(comparisonReply),
    `Agent still reports missing S100 specs: ${JSON.stringify(comparison.body).slice(0,1800)}`);
  console.log('ESC_AGENT_HOSTING_PRODUCT_SPECS_QA=PASS b100=1 s50=1 s100=1 comparison=1');

  // Context regression: local navigation is intentionally not stored as chat
  // history, so flowContext must keep Hosting when the visitor types a short
  // operation after previously choosing "Gia hạn".
  await ctaPage.getByRole('button', { name: 'Hosting', exact: true }).click();
  await ctaPage.getByRole('button', { name: 'Gia hạn', exact: true }).click();
  await ctaPage.getByRole('link', { name: 'Đăng nhập Member để gia hạn' }).waitFor({ timeout: 10000 });
  const hostingContextResponsePromise = ctaPage.waitForResponse(isAgentStreamResponse,
    { timeout: 60000 });
  await ctaPage.locator('#chat-input').fill('đăng ký mới');
  await ctaPage.locator('#chat-form').evaluate(form => form.requestSubmit());
  const hostingContextResponse = await hostingContextResponsePromise;
  assert(hostingContextResponse.ok(), `Hosting context Agent HTTP ${hostingContextResponse.status()}`);
  const hostingContextRequest = hostingContextResponse.request().postDataJSON();
  assert(hostingContextRequest?.flowContext?.service === 'hosting',
    `Flow context lost Hosting service: ${JSON.stringify(hostingContextRequest)}`);
  assert(hostingContextRequest?.flowContext?.operation === 'register',
    `Typed "đăng ký mới" did not override prior renewal operation: ${JSON.stringify(hostingContextRequest)}`);
  const hostingContextBody = await readAgentStreamDone(hostingContextResponse);
  const hostingContextReply = String(hostingContextBody?.reply || '').toLowerCase();
  assert(hostingContextReply.includes('hosting'),
    `Agent did not stay in Hosting context: ${JSON.stringify(hostingContextBody).slice(0,1400)}`);
  assert(!/(đăng\s*ký\s+tên\s*miền|tên\s*miền\s+mới)/iu.test(hostingContextReply),
    `Agent drifted from Hosting to Domain: ${JSON.stringify(hostingContextBody).slice(0,1400)}`);
  const contextAiStorageKey = await ctaPage.locator('#ai-chat-box').getAttribute('data-ai-id');
  const contextSessionId = await ctaPage.evaluate((key) => localStorage.getItem(key) || '', contextAiStorageKey);
  const contextHistory = await ctaPage.evaluate(async (sid) => {
    const response = await fetch(`/api/agent/history?sessionId=${encodeURIComponent(sid)}`, { cache: 'no-store' });
    return { status: response.status, body: await response.json() };
  }, contextSessionId);
  const lastContextUser = [...contextHistory.body].reverse().find(item => item?.sender === 'user');
  assert(lastContextUser?.message === 'đăng ký mới',
    `Hidden flow metadata leaked into stored history: ${JSON.stringify(lastContextUser)}`);
  console.log('ESC_AGENT_HOSTING_FLOW_CONTEXT_QA=PASS service=hosting operation=register history_clean=1');



  await clearChat(ctaPage);
  await ctaPage.getByRole('button', { name: 'Tên miền', exact: true }).click();
  for (const label of ['Đăng ký mới', 'Gia hạn', 'Tư vấn']) {
    await ctaPage.getByRole('button', { name: label, exact: true }).waitFor({ timeout: 10000 });
  }
  console.log('ESC_AGENT_DOMAIN_SUBFLOW_QA=PASS');

  // Domain renewal must use the live ESC WHOIS path. This check is read-only:
  // it verifies esc.vn itself and never creates a cart/order/support side effect.
  await ctaPage.getByRole('button', { name: 'Gia hạn', exact: true }).click();
  const renewInput = ctaPage.locator('#chat-input');
  assert((await renewInput.getAttribute('placeholder'))?.includes('Nhập tên miền'),
    'Domain renewal did not switch composer to domain input');
  const renewalResponsePromise = ctaPage.waitForResponse(r =>
    r.url().includes('/api/agent/domain-renewal') && r.request().method() === 'POST',
    { timeout: 30000 });
  await renewInput.fill('esc.vn');
  await ctaPage.locator('#chat-form').evaluate(form => form.requestSubmit());
  const renewalResponse = await renewalResponsePromise;
  const renewalBody = await renewalResponse.json();
  assert(renewalResponse.ok(),
    `Live domain renewal HTTP ${renewalResponse.status()}: ${JSON.stringify(renewalBody).slice(0,900)}`);
  assert(renewalBody?.ok === true && renewalBody?.registered === true,
    `Live domain renewal did not recognize esc.vn: ${JSON.stringify(renewalBody).slice(0,900)}`);
  assert(/^\d{4}-\d{2}-\d{2}$/.test(String(renewalBody?.expiryDate || '')),
    `Live WHOIS did not return an expiry date for esc.vn: ${JSON.stringify(renewalBody).slice(0,900)}`);
  await waitForChatText(ctaPage, 'Ngày hết hạn');
  const renewLink = ctaPage.getByRole('link', { name: 'Đăng nhập Member để gia hạn' });
  await renewLink.waitFor({ timeout: 10000 });
  assert((await renewLink.getAttribute('href')) === 'https://member.esc.vn/member/myaccount.php',
    'Domain renewal Member URL mismatch');
  console.log(`ESC_AGENT_DOMAIN_RENEWAL_LIVE_QA=PASS expiry=${renewalBody.expiryDate} source=${renewalBody.expirySource || 'unknown'}`);
  // Generic TLD renewal must pass through the same UI path a visitor uses.
  // Use one renewal request only; do not pre-probe WHOIS for the same domain.
  await clearChat(ctaPage);
  await ctaPage.getByRole('button', { name: 'Tên miền', exact: true }).click();
  await ctaPage.getByRole('button', { name: 'Gia hạn', exact: true }).click();
  const genericRenewInput = ctaPage.locator('#chat-input');
  const genericRenewResponsePromise = ctaPage.waitForResponse(r =>
    r.url().includes('/api/agent/domain-renewal') && r.request().method() === 'POST',
    { timeout: 30000 });
  await genericRenewInput.fill('webnvn.com');
  await ctaPage.locator('#chat-form').evaluate(form => form.requestSubmit());
  const genericRenewResponse = await genericRenewResponsePromise;
  const genericRenewBody = await genericRenewResponse.json();
  assert(genericRenewResponse.ok(),
    `Live generic renewal HTTP ${genericRenewResponse.status()}: ${JSON.stringify(genericRenewBody).slice(0,1000)}`);
  assert(genericRenewBody?.ok === true && genericRenewBody?.registered === true,
    `Generic domain renewal did not recognize webnvn.com: ${JSON.stringify(genericRenewBody).slice(0,1000)}`);
  assert(/^\d{4}-\d{2}-\d{2}$/.test(String(genericRenewBody?.expiryDate || '')),
    `Generic WHOIS did not return expiry for webnvn.com: ${JSON.stringify(genericRenewBody).slice(0,1000)}`);
  await waitForChatText(ctaPage, 'Ngày hết hạn');
  const genericRenewLink = ctaPage.getByRole('link', { name: 'Đăng nhập Member để gia hạn' });
  await genericRenewLink.waitFor({ timeout: 10000 });
  console.log(`ESC_GENERIC_RENEWAL_LIVE_QA=PASS domain=webnvn.com expiry=${genericRenewBody.expiryDate} source=${genericRenewBody.expirySource || 'unknown'}`);


  // Hosting and SSL renewals skip public ownership lookup and send visitors to
  // Member login, where authenticated service ownership is authoritative.
  await clearChat(ctaPage);
  await ctaPage.getByRole('button', { name: 'Hosting', exact: true }).click();
  await ctaPage.getByRole('button', { name: 'Gia hạn', exact: true }).click();
  const hostingRenew = ctaPage.getByRole('link', { name: 'Đăng nhập Member để gia hạn' });
  await hostingRenew.waitFor({ timeout: 10000 });
  assert((await hostingRenew.getAttribute('href')) === 'https://member.esc.vn/member/myaccount.php',
    'Hosting renewal Member URL mismatch');
  console.log('ESC_AGENT_HOSTING_RENEWAL_QA=PASS');

  await clearChat(ctaPage);
  await ctaPage.getByRole('button', { name: 'SSL', exact: true }).click();
  await ctaPage.getByRole('button', { name: 'Gia hạn', exact: true }).click();
  const sslRenew = ctaPage.getByRole('link', { name: 'Đăng nhập Member để gia hạn' });
  await sslRenew.waitFor({ timeout: 10000 });
  assert((await sslRenew.getAttribute('href')) === 'https://member.esc.vn/member/myaccount.php',
    'SSL renewal Member URL mismatch');
  console.log('ESC_AGENT_SSL_RENEWAL_QA=PASS');

  // Support must collect service + issue locally, then prefill the same contact
  // fields as the site form. We intentionally do NOT submit so QA never sends
  // an email or creates support side effects.
  await clearChat(ctaPage);
  await ctaPage.getByRole('button', { name: 'Hỗ trợ', exact: true }).click();
  for (const label of ['Tên miền', 'Hosting', 'SSL', 'Khác']) {
    await ctaPage.getByRole('button', { name: label, exact: true }).waitFor({ timeout: 10000 });
  }
  await ctaPage.getByRole('button', { name: 'Hosting', exact: true }).click();
  const supportInput = ctaPage.locator('#chat-input');
  await supportInput.fill('Website báo lỗi 502 khi truy cập dịch vụ hosting');
  await ctaPage.locator('#chat-form').evaluate(form => form.requestSubmit());
  await ctaPage.getByRole('button', { name: 'Gửi liên hệ support', exact: true }).click();
  const supportForm = ctaPage.locator('form[data-support-form="true"]');
  await supportForm.waitFor({ timeout: 10000 });
  const supportSubject = await supportForm.locator('input[name="subject"]').inputValue();
  const supportMessage = await supportForm.locator('textarea[name="message"]').inputValue();
  assert(supportSubject.includes('Hosting') && supportSubject.includes('502'),
    'Support subject was not auto-generated from service/issue');
  assert(supportMessage.includes('Hosting') && supportMessage.includes('Website báo lỗi 502'),
    'Support message was not auto-generated from service/issue');
  assert(await supportForm.locator('input[name="name"]').count() === 1, 'Support name field missing');
  assert(await supportForm.locator('input[name="phone"]').count() === 1, 'Support phone field missing');
  assert(await supportForm.locator('input[name="email"]').count() === 1, 'Support email field missing');
  console.log('ESC_AGENT_SUPPORT_PREFILL_QA=PASS');
  await ctaContext.close();

  // New domain registration keeps the existing Agent + live status + Member cart
  // business path; only the entry navigation changed.
  const domainInputContext = await browser.newContext();
  const domainInputPage = await domainInputContext.newPage();
  attachDiagnostics(domainInputPage, 'domain-input');
  await mockMember(domainInputPage, 'taken', 'nhanesc.vn');
  await openChat(domainInputPage);
  await domainInputPage.getByRole('button', { name: 'Tên miền', exact: true }).click();
  await domainInputPage.getByRole('button', { name: 'Đăng ký mới', exact: true }).click();
  const domainInput = domainInputPage.locator('#chat-input');
  assert((await domainInput.getAttribute('placeholder'))?.includes('Nhập tên miền'),
    `Domain registration did not switch composer placeholder: ${await domainInput.getAttribute('placeholder')}`);
  const directCheckResponsePromise = domainInputPage.waitForResponse(isAgentStreamResponse,
    { timeout: 60000 });
  await domainInput.fill('nhanesc.vn');
  await domainInputPage.locator('#chat-form').evaluate(form => form.requestSubmit());
  const directCheckResponse = await directCheckResponsePromise;
  assert(directCheckResponse.ok(), `Direct domain check HTTP ${directCheckResponse.status()}`);
  const directCheckRequest = directCheckResponse.request().postDataJSON();
  assert(String(directCheckRequest?.message || '') === 'Kiểm tra tên miền nhanesc.vn',
    `Domain registration submitted wrong intent: ${JSON.stringify(directCheckRequest)}`);
  const directCheckBody = await readAgentStreamDone(directCheckResponse);
  assert(Array.isArray(directCheckBody?.actions) && directCheckBody.actions.some(a =>
    a?.type === 'domain_check' && String(a?.domain || '').toLowerCase() === 'nhanesc.vn'),
    `Domain registration did not emit domain_check: ${JSON.stringify(directCheckBody).slice(0,1200)}`);
  console.log('ESC_DOMAIN_INPUT_CTA_QA=PASS domain=nhanesc.vn');
  await domainInputContext.close();

  // Agent and ESC UI are live production. Domain availability checks are mocked
  // because runners cannot reliably reach Member cross-origin. Cart add is NOT mocked:
  // it must pass through ESC's same-site proxy to the real Member API.
  const takenContext = await browser.newContext();
  const takenPage = await takenContext.newPage();
  attachDiagnostics(takenPage, 'taken');
  await mockMember(takenPage, 'taken', 'nhanesc.vn');
  await openChat(takenPage);
  const input = takenPage.locator('#chat-input');
  const oneLineHeight = await input.evaluate(el => el.getBoundingClientRect().height);
  await input.fill('Đây là một tin nhắn rất dài để kiểm tra ô nhập liệu có tự động xuống nhiều dòng giống ứng dụng nhắn tin trên điện thoại hay không, thay vì tiếp tục kéo dài theo chiều ngang.');
  const multiLineHeight = await input.evaluate(el => el.getBoundingClientRect().height);
  assert(multiLineHeight > oneLineHeight, `Chat input did not auto-grow: one=${oneLineHeight} multi=${multiLineHeight}`);
  await input.press('Shift+Enter');
  const valueAfterShiftEnter = await input.inputValue();
  assert(valueAfterShiftEnter.includes('\n'), `Shift+Enter did not insert newline: ${JSON.stringify(valueAfterShiftEnter)}`);
  await input.fill('');
  await input.evaluate(el => el.dispatchEvent(new Event('input', { bubbles: true })));
  console.log('ESC_CHAT_MULTILINE_INPUT_QA=PASS');
  await ask(takenPage, 'Tui muốn đăng ký nhanesc.vn thì làm sao?', 'nhanesc.vn');
  await takenPage.waitForTimeout(8000);
  console.log('ESC_DOMAIN_TAKEN_CHAT_TEXT=' + JSON.stringify((await takenPage.locator('#chat-messages').textContent()) || ''));
  await waitForChatText(takenPage, 'nhanesc.vn');
  await waitForChatText(takenPage, 'đã được đăng ký');
  await takenPage.getByRole('button', { name: 'Đăng ký nhanesc.net.vn' }).waitFor({ timeout: 30000 });
  console.log('ESC_DOMAIN_TAKEN_QA=PASS domain=nhanesc.vn alternative=nhanesc.net.vn');
  const takenSuggestionChips = await takenPage.locator('[data-starter-suggestions="true"]').count();
  assert(takenSuggestionChips === 0, 'Starter CTA should not reappear after chat history exists');
  const takenContextualText = (await takenPage.locator('#chat-messages').textContent()) || '';
  assert(!takenContextualText.includes('Tư vấn Hosting cho tên miền'), 'Contextual chips should be suppressed while transactional domain actions are present');
  console.log('ESC_AGENT_ACTION_PRIORITY_QA=PASS');

  // Regression: follow-up questions mentioning a concrete domain must preserve the
  // domain_check action through Agent sanitization. The UI keeps its loading bubble
  // until the real result is resolved instead of showing the pending placeholder.
  const catalogResult = await takenPage.evaluate(async () => {
    const response = await fetch('/api/agent/domain-tlds', { cache: 'no-store' });
    return { status: response.status, body: await response.json() };
  });
  assert(catalogResult.status === 200 && Array.isArray(catalogResult.body?.tlds), `Domain TLD catalog failed: ${JSON.stringify(catalogResult)}`);
  for (const tld of ['.net.vn', '.ap.vn', '.ad.vn', '.on.vn']) {
    assert(catalogResult.body.tlds.includes(tld), `Production domain catalog missing ${tld}: ${JSON.stringify(catalogResult.body)}`);
  }
  console.log('ESC_DOMAIN_TLD_CATALOG_QA=PASS tlds=.net.vn,.ap.vn,.ad.vn,.on.vn');

  await ask(takenPage, 'còn nhan.vn thì sao', 'nhan.vn');
  await waitForChatText(takenPage, 'nhan.vn');
  await waitForChatText(takenPage, 'nhan.vn đã được đăng ký');
  const followupText = (await takenPage.locator('#chat-messages').textContent()) || '';
  assert(!followupText.includes('Đang kiểm tra trạng thái nhan.vn'), `Follow-up placeholder remained visible: ${followupText}`);
  for (const domain of ['nhan.net.vn', 'nhan.ap.vn', 'nhan.ad.vn', 'nhan.on.vn']) {
    await waitForChatText(takenPage, domain);
    await takenPage.getByRole('button', { name: `Đăng ký ${domain}` }).waitFor({ timeout: 30000 });
  }
  assert(!followupText.includes('Chưa tìm được tên gần giống còn trống'), `Dynamic suggestions were not found: ${followupText}`);
  console.log('ESC_DOMAIN_FOLLOWUP_ACTION_QA=PASS domain=nhan.vn');
  console.log('ESC_DOMAIN_DYNAMIC_SUGGESTIONS_QA=PASS alternatives=nhan.net.vn,nhan.ap.vn,nhan.ad.vn,nhan.on.vn');

  const aiStorageKey = await takenPage.locator('#ai-chat-box').getAttribute('data-ai-id');
  assert(aiStorageKey, 'Missing chat storage key');
  const sessionId = await takenPage.evaluate((key) => localStorage.getItem(key) || '', aiStorageKey);
  assert(sessionId, 'Missing chat session id');
  const historyResult = await takenPage.evaluate(async (sid) => {
    const response = await fetch(`/api/agent/history?sessionId=${encodeURIComponent(sid)}`, { cache: 'no-store' });
    return { status: response.status, body: await response.json() };
  }, sessionId);
  assert(historyResult.status === 200 && Array.isArray(historyResult.body), `History API failed: ${JSON.stringify(historyResult)}`);
  const lastBot = [...historyResult.body].reverse().find(item => item?.sender === 'bot');
  assert(lastBot?.message?.includes('nhan.vn') && lastBot.message.includes('đã được đăng ký'), `Resolved follow-up result was not persisted: ${JSON.stringify(lastBot)}`);
  assert(!lastBot.message.includes('Đang kiểm tra trạng thái'), `Pending placeholder remained in history: ${JSON.stringify(lastBot)}`);

  await takenPage.locator('#close-chat-btn').click();
  await takenPage.locator('#widget-toggle').click();
  await takenPage.locator('#ai-agent-btn').click();
  await waitForChatText(takenPage, 'nhan.vn đã được đăng ký');
  const reopenedText = (await takenPage.locator('#chat-messages').textContent()) || '';
  assert(!reopenedText.includes('Đang kiểm tra trạng thái nhan.vn'), `Reopened chat rendered pending follow-up placeholder: ${reopenedText}`);
  console.log('ESC_DOMAIN_HISTORY_FINALIZE_QA=PASS persisted=1 reopened=1 followup=1');

  // Regression: a user phrase may trigger several runtime domain checks even though
  // the original user text contains no literal domain. The resolved bot reply must
  // still be persisted and survive reopen.
  const multiMessage = 'tôi tên võ ngọc nhân thì có những tên miền .vn nào còn';
  const multiResponsePromise = takenPage.waitForResponse(isAgentStreamResponse, { timeout: 60000 });
  await takenPage.locator('#chat-input').fill(multiMessage);
  await takenPage.locator('#chat-form').evaluate(form => form.requestSubmit());
  const multiResponse = await multiResponsePromise;
  assert(multiResponse.ok(), `Multi-domain chat HTTP ${multiResponse.status()}`);
  const multiBody = await readAgentStreamDone(multiResponse);
  const multiActions = Array.isArray(multiBody?.actions) ? multiBody.actions.filter(a => a?.type === 'domain_check') : [];
  assert(multiActions.length >= 1, `Multi-domain query emitted no runtime checks: ${JSON.stringify(multiBody).slice(0,1200)}`);
  await takenPage.waitForTimeout(9000);
  const multiText = (await takenPage.locator('#chat-messages').textContent()) || '';
  assert(multiText.includes('võ ngọc nhân') || multiText.includes('vongocnhan') || multiText.includes('vonhan'), `Multi-domain reply missing expected content: ${multiText}`);
  const multiHistory = await takenPage.evaluate(async (sid) => {
    const response = await fetch(`/api/agent/history?sessionId=${encodeURIComponent(sid)}`, { cache: 'no-store' });
    return { status: response.status, body: await response.json() };
  }, sessionId);
  assert(multiHistory.status === 200 && Array.isArray(multiHistory.body), `Multi-domain history API failed: ${JSON.stringify(multiHistory)}`);
  const lastMultiBot = [...multiHistory.body].reverse().find(item => item?.sender === 'bot');
  assert(lastMultiBot?.message && !lastMultiBot.message.includes('Đang kiểm tra trạng thái'), `Multi-domain resolved bot reply was not persisted: ${JSON.stringify(lastMultiBot)}`);
  const persistedDomains = String(lastMultiBot.message).match(/[a-z0-9-]+\.(?:[a-z]{2,6}\.)?vn/gi) || [];
  assert(persistedDomains.length >= 1, `Multi-domain persisted reply has no domain marker: ${JSON.stringify(lastMultiBot)}`);
  const reopenMarker = persistedDomains[0].toLowerCase();
  await takenPage.locator('#close-chat-btn').click();
  await takenPage.locator('#widget-toggle').click();
  await takenPage.locator('#ai-agent-btn').click();
  await waitForChatText(takenPage, reopenMarker);
  const multiReopenedText = ((await takenPage.locator('#chat-messages').textContent()) || '').toLowerCase();
  assert(multiReopenedText.includes(reopenMarker), `Multi-domain bot reply disappeared after reopen: marker=${reopenMarker} text=${multiReopenedText}`);
  console.log(`ESC_MULTI_DOMAIN_HISTORY_REOPEN_QA=PASS marker=${reopenMarker}`);

  await takenContext.close();

  const availableContext = await browser.newContext();
  const page = await availableContext.newPage();
  attachDiagnostics(page, 'available');
  const base = `escqa${runTag.replace(/\D/g, '').slice(-8)}${runAttempt.replace(/\D/g, '').slice(-2) || '1'}`;
  const availableDomain = `${base}.com`;
  await mockMember(page, 'available', availableDomain);
  await openChat(page);
  await ask(page, `Tui muốn đăng ký ${availableDomain} thì làm sao?`, availableDomain);
  await waitForChatText(page, availableDomain);
  await waitForChatText(page, 'hiện còn trống');
  const button = page.getByRole('button', { name: `Đăng ký ${availableDomain}` });
  await button.waitFor({ timeout: 30000 });
  const addResponsePromise = page.waitForResponse(r =>
    r.url() === `${site}/api/member-cart/add` && r.request().method() === 'POST',
    { timeout: 30000 });
  await button.click();
  const addResponse = await addResponsePromise;
  assert(addResponse.ok(), `ESC Member add proxy failed HTTP ${addResponse.status()}`);
  await page.getByRole('button', { name: 'Xem giỏ hàng' }).waitFor({ timeout: 30000 });
  assert(new URL(page.url()).origin === site, `Chat redirected before explicit cart click: ${page.url()}`);
  console.log('ESC_DOMAIN_CART_STAY_ON_SITE_QA=PASS');
  await page.getByRole('button', { name: 'Xem giỏ hàng' }).click();
  await page.waitForURL(url => url.origin === member && url.pathname === '/cart.php' && /^[a-f0-9]{64}$/i.test(url.searchParams.get('c') || ''), { timeout: 30000 });
  const cartUrl = new URL(page.url());
  const cartKey = String(cartUrl.searchParams.get('c') || '');
  assert(/^[a-f0-9]{64}$/i.test(cartKey), `Invalid real Member cart key in handoff URL: ${cartKey}`);
  console.log(`ESC_DOMAIN_AVAILABLE_QA=PASS domain=${availableDomain}`);
  console.log(`ESC_DOMAIN_REAL_MEMBER_CART_KEY=PASS length=${cartKey.length}`);
  console.log('ESC_DOMAIN_CART_HANDOFF_QA=PASS');
  await availableContext.close();

  // Non-domain services use the same Member cart UX as domains, but skip the
  // availability check. The Agent must emit a service action backed by the
  // WooCommerce Member mapping, then stay on ESC until the visitor chooses
  // "Xem giỏ hàng".
  const serviceContext = await browser.newContext();
  const servicePage = await serviceContext.newPage();
  attachDiagnostics(servicePage, 'service');
  await openChat(servicePage);

  const serviceResponsePromise = servicePage.waitForResponse(isAgentStreamResponse,
    { timeout: 60000 });
  await servicePage.locator('#chat-input').fill('Tôi muốn mua Sectigo PositiveSSL DV');
  await servicePage.locator('#chat-form').evaluate(form => form.requestSubmit());
  const serviceResponse = await serviceResponsePromise;
  assert(serviceResponse.ok(), `Service Agent chat HTTP ${serviceResponse.status()}`);
  const serviceBody = await readAgentStreamDone(serviceResponse);
  const serviceActions = Array.isArray(serviceBody?.actions) ? serviceBody.actions : [];
  const serviceAction = serviceActions.find(a =>
    a?.type === 'member_service_add' &&
    Number(a?.product_id) > 0 &&
    String(a?.service_type || '').trim() !== ''
  );
  assert(serviceAction,
    `Agent did not emit member_service_add for Sectigo PositiveSSL DV: ${JSON.stringify(serviceBody).slice(0,1400)}`);
  console.log(`ESC_SERVICE_ACTION_QA=PASS product_id=${serviceAction.product_id} type=${serviceAction.service_type}`);

  const serviceButton = servicePage.locator('#chat-messages button').filter({ hasText: 'Thêm' }).last();
  await serviceButton.waitFor({ timeout: 30000 });
  const serviceAddResponsePromise = servicePage.waitForResponse(r =>
    r.url() === `${site}/api/member-cart/add` && r.request().method() === 'POST',
    { timeout: 30000 });
  await serviceButton.click();
  const serviceAddResponse = await serviceAddResponsePromise;
  assert(serviceAddResponse.ok(), `ESC service Member add proxy failed HTTP ${serviceAddResponse.status()}`);
  const servicePostData = serviceAddResponse.request().postData() || '';
  assert(servicePostData.includes('product_id=') && servicePostData.includes('type='),
    `Service add payload missing product mapping: ${servicePostData}`);
  assert(!/(?:^|&)domain=/.test(servicePostData),
    `Non-domain service unexpectedly used domain flow: ${servicePostData}`);
  await servicePage.getByRole('button', { name: 'Xem giỏ hàng' }).waitFor({ timeout: 30000 });
  assert(new URL(servicePage.url()).origin === site,
    `Service chat redirected before explicit cart click: ${servicePage.url()}`);
  console.log('ESC_SERVICE_CART_STAY_ON_SITE_QA=PASS');
  console.log('ESC_SERVICE_CART_SKIP_DOMAIN_CHECK_QA=PASS');
  await serviceContext.close();

  console.log('ESC_DOMAIN_AGENT_BROWSER_QA=PASS');
  console.log('ESC_DOMAIN_MEMBER_ADD=REAL_PRODUCTION_PROXY');
} finally {
  await browser.close();
}
