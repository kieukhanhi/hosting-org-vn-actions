import { chromium } from 'playwright';

const origin = new URL((process.env.WP_ADMIN_URL || '').startsWith('http') ? process.env.WP_ADMIN_URL : 'https://' + process.env.WP_ADMIN_URL).origin;
const username = process.env.WP_ADMIN_USERNAME;
const password = process.env.WP_ADMIN_PASSWORD;
if (!username || !password || !origin.startsWith('https://')) throw Error('Missing protected WordPress administrator credentials or HTTPS URL');

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ ignoreHTTPSErrors: false });
  const page = await context.newPage();
  await page.goto(origin + '/wp-admin/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  if (await page.locator('#user_login').isVisible()) {
    await page.locator('#user_login').fill(username);
    await page.locator('#user_pass').fill(password);
    const body = await page.locator('body').innerText();
    const math = body.match(/(\\d+)\\s*([+\\-x×*])\\s*(\\d+)\\s*(?:=|\\?)/i)
      || body.match(/(\\d+)\\s*([+\\-x×*])\\s*(\\d+)/i);
    if (math) {
      const a = Number(math[1]), b = Number(math[3]), op = math[2];
      const cap = page.locator('#loginform input[type="number"],#loginform input[name*="captcha" i],#loginform input[id*="captcha" i],#loginform input[name*="math" i]').first();
      if (!await cap.isVisible()) throw Error('Login arithmetic challenge unavailable');
      await cap.fill(String(op === '+' ? a + b : op === '-' ? a - b : a * b));
    }
    await Promise.all([
      page.waitForURL(u => u.origin === origin && u.pathname.startsWith('/wp-admin/'), { timeout: 90000 }),
      page.locator('#wp-submit').click({ timeout: 90000 })
    ]);
  }
  if (page.url().includes('wp-login.php')) throw Error('WordPress login failed');
  const settingsUrl = origin + '/wp-admin/admin.php?page=esc-mini-build';
  await page.goto(settingsUrl, { waitUntil: 'domcontentloaded', timeout: 40000 });
  if (!await page.locator('#esc-mini-settings').isVisible()) throw Error('Authenticated Mini Build settings are unavailable; no write issued');
  const flags = ['post', 'product', 'auto'];
  const before = {};
  for (const key of flags) before[key] = await page.locator('#esc-mini-settings input[name="' + key + '"]').isChecked();
  console.log('ESC_MINI_BEFORE=' + JSON.stringify(before));
  if (!flags.every(key => before[key])) {
    for (const key of flags) await page.locator('#esc-mini-settings input[name="' + key + '"]').check();
    await page.locator('#esc-mini-settings button[type="submit"]').click();
    await page.locator('#esc-mini-state').getByText('Đã lưu cấu hình.', { exact: false }).waitFor({ timeout: 20000 });
  }
  await page.reload({ waitUntil: 'domcontentloaded' });
  if (!await page.locator('#esc-mini-settings').isVisible()) throw Error('Cannot perform independent readback');
  const after = {};
  for (const key of flags) after[key] = await page.locator('#esc-mini-settings input[name="' + key + '"]').isChecked();
  console.log('ESC_MINI_AFTER=' + JSON.stringify(after));
  if (!flags.every(key => after[key])) throw Error('WordPress readback is not enabled for all three modes');
  console.log('ESC_MINI_PRODUCTION_ENABLED=PASS post=1 product=1 auto=1');
} finally { await browser.close(); }
