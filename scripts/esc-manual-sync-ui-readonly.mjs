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
  const errors = [];
  page.on('pageerror', err => errors.push(String(err?.message || err).slice(0,300)));
  await login();
  await robustGoto(`${origin}/wp-admin/admin.php?page=vcs-build-trigger`, 'ESC admin build');
  await page.waitForTimeout(1800);
  const ui = await page.evaluate(() => {
    const button = document.getElementById('esc-manual-secret-sync-button');
    const status = document.getElementById('esc-manual-secret-sync-status');
    return {page:location.pathname+location.search,ready:document.readyState,
      button:!!button,buttonDisabled:button?.disabled, buttonText:button?.textContent,
      status:status?.textContent,buildButtonDisabled:document.getElementById('vcs-build-btn-main')?.disabled,
      ajaxEnabled:Boolean(globalThis.vcsBuild?.ajax_url),
      jsCount:document.querySelectorAll('#esc-manual-secret-sync').length};
  });
  console.log('ESC_SYNC_UI_READONLY='+JSON.stringify(ui));
  const api = await page.evaluate(async () => {
    const nonce=globalThis.vcsBuild?.nonce, ajaxUrl=globalThis.vcsBuild?.ajax_url;
    if(!nonce || !ajaxUrl) return {http:0,response:'missing script config'};
    const body=new URLSearchParams({action:'esc_direct_manual_env_sync',nonce,mode:'status'});
    try {
      const response=await fetch(ajaxUrl,{method:'POST',credentials:'same-origin',
        headers:{'Content-Type':'application/x-www-form-urlencoded;charset=UTF-8'},body:body.toString()});
      const payload=await response.json();
      return {http:response.status,success:payload.success,
         status:payload.data?.status,message:payload.data?.message,
         error:!payload.success?payload.data?.message:''};
    } catch(err) {return {http:0,error:String(err?.message||err)};}
  });
  console.log('ESC_SYNC_API_READONLY='+JSON.stringify(api));
  console.log('ESC_SYNC_UI_PAGE_ERRORS='+JSON.stringify(errors));
  if (process.env.ESC_SYNC_CLICK_QA === '1') {
    const button = page.locator('#esc-manual-secret-sync-button');
    if (!(await button.isVisible()) || (await button.isDisabled())) {
      throw new Error('ESC_SYNC_CLICK_QA=FAIL button_not_clickable');
    }
    let dialogCount = 0;
    page.on('dialog', async dialog => { dialogCount++; await dialog.dismiss(); });
    const posted = page.waitForResponse(response => {
      const req = response.request();
      const raw = req.postData() || '';
      return req.method() === 'POST' &&
        response.url().includes('/wp-admin/admin-ajax.php') &&
        raw.includes('action=esc_direct_manual_env_sync') &&
        raw.includes('mode=start');
    }, {timeout:20000});
    await button.click();
    const result = await posted;
    let output;
    try {output=await result.json();}
    catch {throw new Error('ESC_SYNC_CLICK_QA=FAIL response_not_json');}
    const outcome = {
      http: result.status(),success:output.success,
      state:output.data?.status,
      message:output.data?.message,
      dialogCount,
      statusText:await page.locator('#esc-manual-secret-sync-status').innerText(),
    };
    console.log('ESC_SYNC_CLICK_RESULT='+JSON.stringify(outcome));
    if (dialogCount !== 0 || result.status()!==200 || output.success!==true ||
        !['pending','success'].includes(output.data?.status)) {
      throw new Error('ESC_SYNC_CLICK_QA=FAIL');
    }
    console.log('ESC_SYNC_CLICK_QA=PASS ajax_post=1 no_confirm=1');
  }
} finally { await browser.close(); }
