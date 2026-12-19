import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';

const ADMIN_URL = process.env.WP_ADMIN_URL;
const USERNAME = process.env.WP_ADMIN_USERNAME;
const PASSWORD = process.env.WP_ADMIN_PASSWORD;

if (!ADMIN_URL || !USERNAME || !PASSWORD) {
  throw new Error('Missing WP_ADMIN_URL / WP_ADMIN_USERNAME / WP_ADMIN_PASSWORD secrets.');
}

const origin = new URL(ADMIN_URL).origin;
let expectedSourceSha='';
try {
  const request=readFileSync('requests/wordpress-build-e2e.txt','utf8');
  expectedSourceSha=(request.match(/^astro_sha=([a-f0-9]{40})$/m)||[])[1]||'';
} catch {}
if (expectedSourceSha && !/^[a-f0-9]{40}$/.test(expectedSourceSha)) {
  throw new Error('Invalid expected Astro source SHA.');
}
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await context.newPage();

async function visible(locator) {
  try {
    return await locator.first().isVisible({ timeout: 1000 });
  } catch {
    return false;
  }
}

function solveArithmetic(text) {
  const match = text.match(/(\d+)\s*([+\-x×*])\s*(\d+)\s*(?:=|\?)/i)
    || text.match(/(\d+)\s*([+\-x×*])\s*(\d+)/i);
  if (!match) return null;
  const a = Number(match[1]);
  const b = Number(match[3]);
  switch (match[2]) {
    case '+': return a + b;
    case '-': return a - b;
    case 'x':
    case '×':
    case '*': return a * b;
    default: return null;
  }
}

async function findCaptchaInput() {
  const selectors = [
    'input[name*="captcha" i]',
    'input[id*="captcha" i]',
    'input[name*="math" i]',
    'input[id*="math" i]',
    'input[name*="arith" i]',
    'input[id*="arith" i]',
    'input[type="number"]',
  ];

  for (const selector of selectors) {
    const candidate = page.locator(`#loginform ${selector}`).first();
    if (await visible(candidate)) return candidate;
  }

  const candidates = page.locator('#loginform input:visible:not(#user_login):not(#user_pass):not(#wp-submit):not([type="hidden"]):not([type="checkbox"]):not([type="submit"])');
  const count = await candidates.count();
  if (count === 1) return candidates.first();

  if (count > 1) {
    for (let index = 0; index < count; index += 1) {
      const candidate = candidates.nth(index);
      const type = (await candidate.getAttribute('type') || '').toLowerCase();
      const autocomplete = (await candidate.getAttribute('autocomplete') || '').toLowerCase();
      if (type === 'number' || autocomplete === 'off') return candidate;
    }
  }

  return null;
}

async function robustGoto(url, label) {
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await page.goto(url, { waitUntil: 'commit', timeout: 45000 });
      await page.waitForLoadState('domcontentloaded', { timeout: 30000 }).catch(() => {});
      return;
    } catch (error) {
      lastError = error;
      console.warn(`${label} navigation attempt ${attempt}/3 failed: ${String(error?.message || error).slice(0, 180)}`);
      if (attempt < 3) await new Promise(resolve => setTimeout(resolve, attempt * 1500));
    }
  }
  throw lastError || new Error(`${label} navigation failed`);
}

async function login() {
  await robustGoto(`${origin}/wp-admin/`, 'WordPress admin');
  const userInput = page.locator('#user_login');

  if (!(await visible(userInput))) {
    if (page.url().includes('/wp-admin/')) return;
    throw new Error(`Unexpected WordPress login page: ${page.url()}`);
  }

  await userInput.fill(USERNAME);
  await page.locator('#user_pass').fill(PASSWORD);

  const answer = solveArithmetic(await page.locator('body').innerText());
  if (answer !== null) {
    const captchaInput = await findCaptchaInput();
    if (!captchaInput) throw new Error('Arithmetic CAPTCHA detected but input was not found.');
    await captchaInput.fill(String(answer));
  }

  await Promise.all([
    page.waitForLoadState('domcontentloaded'),
    page.locator('#wp-submit').click(),
  ]);

  if (page.url().includes('wp-login.php') || await visible(page.locator('#login_error'))) {
    const loginError = await page.locator('#login_error').textContent().catch(() => '');
    throw new Error(`WordPress login failed. ${loginError || ''}`.trim());
  }
}

try {
  await login();
  await robustGoto(`${origin}/wp-admin/admin.php?page=vcs-build-trigger`, 'Build Website page');

  await page.waitForFunction(() => Boolean(globalThis.vcsBuild?.ajax_url && globalThis.vcsBuild?.nonce), null, {
    timeout: 30000,
  });

  // Ask WordPress to reconcile the previous workflow run and release its own
  // completed build lock. Never clear a lock directly or dispatch concurrently.
  const previous = await page.evaluate(async () => {
    const body = new URLSearchParams({
      action: 'vcs_check_build_status',
      nonce: globalThis.vcsBuild.nonce,
    });
    const response = await fetch(globalThis.vcsBuild.ajax_url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body: body.toString(),
    });
    const raw = await response.text();
    let payload;
    try { payload = JSON.parse(raw); }
    catch { payload = { raw }; }
    return { http: response.status, payload };
  });
  const previousStatus = previous.payload?.data?.status;
  if (previous.http !== 200 || previous.payload?.success !== true ||
      !['idle', 'success', 'error'].includes(previousStatus) ||
      previous.payload?.data?.build_active === true) {
    const message = previous.payload?.data?.message || 'unknown status';
    throw new Error('WordPress previous build is not reconciled; refusing duplicate dispatch: ' + message);
  }
  console.log('Previous WordPress build state reconciled: ' + previousStatus);

  // Optional end-to-end acceptance for the separate Secret -> VPS button.
  // The existing production build is triggered below, only after sync QA.
  if (process.env.WP_VERIFY_MANUAL_SECRET_SYNC === '1') {
    const syncButton = page.locator('#esc-manual-secret-sync-button');
    await syncButton.waitFor({state:'visible',timeout:15000});
    if (await syncButton.isDisabled()) throw new Error('Manual Secret button was disabled while idle');
    page.once('dialog', dialog => dialog.accept());
    await syncButton.click();
    const syncStatus = page.locator('#esc-manual-secret-sync-status');
    await syncStatus.waitFor({state:'visible',timeout:15000});
    const syncDeadline = Date.now()+260000;
    let didSync = false;
    while(Date.now()<syncDeadline) {
      const message=(await syncStatus.innerText()).trim();
      if(message.includes('Đã đồng bộ Secret xuống VPS')) {didSync=true;break;}
      if(message.includes('thất bại') || message.includes('không hợp lệ') ||
         message.includes('quá thời hạn')) throw Error('Secret sync failed: '+message);
      await page.waitForTimeout(2500);
    }
    if(!didSync) throw Error('Manual Secret button did not finish successfully');
    const afterSync = await page.evaluate(async () => {
      const body = new URLSearchParams({
        action:'vcs_check_build_status',nonce:globalThis.vcsBuild.nonce
      });
      const response = await fetch(globalThis.vcsBuild.ajax_url,{
        method:'POST', credentials:'same-origin',
        headers:{'Content-Type':'application/x-www-form-urlencoded;charset=UTF-8'},
        body:body.toString()
      });
      return (await response.json()).data || {};
    });
    if(afterSync.build_active === true) throw Error('Secret sync incorrectly started a website build');
    console.log('WORDPRESS_MANUAL_SECRET_SYNC_QA_PASS=PASS sync_only=1 build_triggered=0');
  }

  const requestStartedAt = Date.now();
  const forceBuild = process.env.WP_BUILD_FORCE === '1';
  const result = await page.evaluate(async (forceBuild) => {
    const body = new URLSearchParams({
      action: 'vcs_trigger_build',
      nonce: globalThis.vcsBuild.nonce,
      ...(forceBuild ? {force_build: '1'} : {}),
    });

    const response = await fetch(globalThis.vcsBuild.ajax_url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body: body.toString(),
    });

    const raw = await response.text();
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch {
      payload = { raw };
    }

    return { status: response.status, payload };
  }, forceBuild);

  if (result.status !== 200 || result.payload?.success !== true) {
    const message = result.payload?.data?.message || result.payload?.raw || JSON.stringify(result.payload);
    throw new Error(`Build Website trigger failed (HTTP ${result.status}): ${message}`);
  }

  const transport = result.payload?.data?.transport || 'github';
  if (transport === 'direct') {
    const id = result.payload?.data?.request_id;
    if (!/^[a-f0-9-]{36}$/i.test(id || '')) {
      throw new Error('Missing authenticated direct request ID.');
    }
    console.log('WordPress accepted direct VPS production build request.');
    const deadline = Date.now() + 240000;
    while (Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 1000));
      const resultStatus = await page.evaluate(async () => {
        const params = new URLSearchParams({
          action: 'vcs_check_build_status',
          nonce: globalThis.vcsBuild.nonce,
        });
        const response = await fetch(globalThis.vcsBuild.ajax_url, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
          body: params.toString(),
        });
        return { http: response.status, data: await response.json() };
      });
      if (resultStatus.http !== 200 || resultStatus.data?.success !== true) {
        throw new Error('WordPress direct build status API failed.');
      }
      const status = resultStatus.data?.data?.status;
      if (status === 'success' && resultStatus.data?.data?.build_active === false) {
        const latestBuild=resultStatus.data?.data?.latest_build||{};
        const actualSourceSha=latestBuild.source_sha||'';
        if(expectedSourceSha && actualSourceSha!==expectedSourceSha){
          throw new Error('Direct build source SHA mismatch: expected '+expectedSourceSha+' got '+(actualSourceSha||'empty'));
        }
        if(actualSourceSha)console.log('WORDPRESS_DIRECT_SOURCE_SHA='+actualSourceSha);
        const phaseMs = latestBuild.phase_ms;
        const requiredPhases = [
          'preflight', 'source_sync', 'dependencies', 'astro_build',
          'production_validation', 'release_staging', 'delta_prepare',
          'zip_package', 'runtime_env_upload', 'zip_upload', 'activation',
          'production_smoke'
        ];
        if (!phaseMs || typeof phaseMs !== 'object') {
          throw new Error('Direct build completed without phase timing metrics.');
        }
        for (const key of requiredPhases) {
          if (!Number.isInteger(phaseMs[key]) || phaseMs[key] < 0) {
            throw new Error('Missing direct build phase timing: ' + key);
          }
        }
        console.log('WORDPRESS_DIRECT_PHASE_TIMINGS_MS=' + JSON.stringify(phaseMs));
        console.log('WORDPRESS_DIRECT_QA_PASS duration_seconds=' +
          ((Date.now() - requestStartedAt) / 1000).toFixed(1));
        break;
      }
      if (status === 'error') {
        console.error('WORDPRESS_DIRECT_QA_ERROR_DETAIL=' +
          JSON.stringify(resultStatus.data?.data || resultStatus.data));
        throw new Error('WordPress direct VPS build failed: ' +
          (resultStatus.data?.data?.message || 'unknown'));
      }
    }
    if (Date.now() >= deadline) {
      throw new Error('WordPress direct VPS QA did not complete before test deadline');
    }
  } else {
    console.log(`WordPress Build Website accepted the GitHub dispatch: ${result.payload?.data?.message || 'success'}`);
  }
} finally {
  await browser.close();
}
