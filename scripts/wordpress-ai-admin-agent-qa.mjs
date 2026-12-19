import { chromium } from 'playwright';

const base = 'https://admin.esc.vn';
const username = process.env.WP_ADMIN_USERNAME || '';
const password = process.env.WP_ADMIN_PASSWORD || '';
const runId = process.env.GITHUB_RUN_ID || String(Date.now());
const marker = `ESC-AI-ADMIN-QA-${runId}`;
const qaPngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAQElEQVR4nGP88OEDAy0BE01NH7Vg1AKqABZcEioqKiQZdOfOHaziQz+IRi0YtWDUglELRoQFjKPtolELRi1gAAC24gjhUBgyZwAAAABJRU5ErkJggg==';
if (!username || !password) throw new Error('Missing WordPress QA credentials');

function assert(value, message) {
  if (!value) throw new Error(message);
}
function makePdf(text) {
  const escaped = String(text).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const stream = `BT\n/F1 16 Tf\n72 720 Td\n(${escaped}) Tj\nET\n`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(stream, 'ascii')} >>\nstream\n${stream}endstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(pdf, 'ascii'));
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf, 'ascii');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}
function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function makeZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, value] of Object.entries(entries)) {
    const nameBuffer = Buffer.from(name, 'utf8');
    const data = Buffer.isBuffer(value) ? value : Buffer.from(value, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuffer.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuffer, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuffer.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuffer);
    offset += local.length + nameBuffer.length + data.length;
  }
  const centralBuffer = Buffer.concat(centrals);
  const localBuffer = Buffer.concat(locals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(centralBuffer.length, 12);
  end.writeUInt32LE(localBuffer.length, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([localBuffer, centralBuffer, end]);
}
function makeDocx(text) {
  return makeZip({
    '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    '_rels/.rels': '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/document.xml': '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>' + text + '</w:t></w:r></w:p></w:body></w:document>',
  });
}
function makeXlsx(text) {
  return makeZip({
    '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels': '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>' + text + '</t></is></c></row></sheetData></worksheet>',
  });
}
function rememberConversation(data) {
  const id = String(data?.conversation?.id || '');
  if (/^[a-f0-9]{32}$/.test(id)) conversationIds.add(id);
  return id;
}
async function jsonFetch(page, path, options = {}) {
  return page.evaluate(async ({ path, options }) => {
    const cfg = window.ESC_AI_ADMIN || {};
    const headers = Object.assign({}, options.headers || {}, { 'X-WP-Nonce': cfg.nonce || '' });
    if (options.json !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(path, {
      method: options.method || 'GET',
      headers,
      body: options.json !== undefined ? JSON.stringify(options.json) : options.body,
      credentials: 'same-origin',
      cache: options.cache || 'no-store',
    });
    let data = null;
    try { data = await response.json(); } catch {}
    return { status: response.status, data };
  }, { path, options });
}

let browser;
let page;
let createdPostId = 0;
let createdPageId = 0;
let createdTableId = '';
let visionAttachmentToken = '';
let draftAttachmentToken = '';
let documentAttachmentToken = '';
const conversationIds = new Set();
let originalError = null;

async function login() {
  await page.goto(`${base}/wp-login.php`, { waitUntil: 'domcontentloaded' });
  await page.locator('#user_login').fill(username);
  await page.locator('#user_pass').fill(password);
  await Promise.all([
    page.waitForLoadState('domcontentloaded'),
    page.locator('#wp-submit').click(),
  ]);
  assert(page.url().includes('/wp-admin/'), 'WordPress admin login failed');
}

async function verifyUiAndBootstrap() {
  await page.goto(`${base}/wp-admin/admin.php?page=esc-ai-admin-agent`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'ESC AI', exact: true }).waitFor();
  await page.locator('#esc-ai-admin-input').waitFor();
  await page.locator('#esc-ai-admin-file').waitFor({ state: 'attached' });
  await page.getByRole('button', { name: 'Gửi', exact: true }).waitFor();
  await page.locator('#esc-ai-admin-new-chat').waitFor();
  await page.locator('#esc-ai-admin-history').waitFor();
  const accept = await page.locator('#esc-ai-admin-file').getAttribute('accept');
  assert(String(accept || '').includes('application/pdf'), 'PDF picker support missing');
  assert(String(accept || '').includes('wordprocessingml.document'), 'Word picker support missing');
  assert(String(accept || '').includes('spreadsheetml.sheet'), 'Excel picker support missing');
  const cfg = await page.evaluate(() => window.ESC_AI_ADMIN || null);
  assert(cfg?.rest?.includes('/wp-json/esc-ai-agent/v1'), 'Admin agent REST base missing');
  assert(typeof cfg?.nonce === 'string' && cfg.nonce.length > 5, 'Admin agent REST nonce missing');

  const composer = page.locator('#esc-ai-admin-input');
  const initialHeight = await composer.evaluate((el) => el.getBoundingClientRect().height);
  await composer.fill('Dòng 1\nDòng 2\nDòng 3\nDòng 4');
  const grownHeight = await composer.evaluate((el) => el.getBoundingClientRect().height);
  assert(grownHeight > initialHeight, 'Admin textarea did not auto-grow');
  await composer.fill('');

  const layout = await page.evaluate(() => {
    const composerBox = document.querySelector('.esc-ai-admin-composer')?.getBoundingClientRect();
    const messages = document.querySelector('#esc-ai-admin-messages');
    const messagesBox = messages?.getBoundingClientRect();
    const history = document.querySelector('#esc-ai-admin-history');
    return {
      viewportHeight: window.innerHeight,
      composerBottom: composerBox?.bottom ?? 0,
      bottomGap: composerBox ? window.innerHeight - composerBox.bottom : -1,
      messagesHeight: messagesBox?.height ?? 0,
      bodyOverflowY: getComputedStyle(document.body).overflowY,
      messagesOverflowY: messages ? getComputedStyle(messages).overflowY : '',
      historyOverflowY: history ? getComputedStyle(history).overflowY : '',
      adminMenuOverflowY: document.querySelector('#adminmenuwrap') ? getComputedStyle(document.querySelector('#adminmenuwrap')).overflowY : '',
      adminMenuScrollHeight: document.querySelector('#adminmenuwrap')?.scrollHeight ?? 0,
      adminMenuClientHeight: document.querySelector('#adminmenuwrap')?.clientHeight ?? 0,
      bodyClass: document.body.className,
    };
  });
  assert(layout.bottomGap >= 8, 'ESC AI composer is below viewport bottom: gap=' + layout.bottomGap);
  assert(layout.messagesHeight >= 300, 'ESC AI message area became too short: height=' + layout.messagesHeight);
  assert(layout.bodyClass.includes('toplevel_page_esc-ai-admin-agent'), 'ESC AI WordPress page body class missing');
  assert(layout.bodyOverflowY === 'hidden', 'ESC AI page-level scroll is not locked: overflowY=' + layout.bodyOverflowY);
  assert(['auto','scroll'].includes(layout.messagesOverflowY), 'Chat messages are not internally scrollable: overflowY=' + layout.messagesOverflowY);
  assert(['auto','scroll'].includes(layout.historyOverflowY), 'Conversation history is not internally scrollable: overflowY=' + layout.historyOverflowY);
  assert(['auto','scroll'].includes(layout.adminMenuOverflowY), 'WordPress admin menu is not scrollable: overflowY=' + layout.adminMenuOverflowY);
  if (layout.adminMenuScrollHeight > layout.adminMenuClientHeight + 2) {
    const menuScrolled = await page.evaluate(async () => {
      const menu = document.querySelector('#adminmenuwrap');
      if (!menu) return false;
      menu.scrollTop = Math.min(120, menu.scrollHeight - menu.clientHeight);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return menu.scrollTop > 0;
    });
    assert(menuScrolled, 'WordPress admin menu has overflow but cannot scroll');
  }
  console.log('ESC_AI_ADMIN_LAYOUT_QA=PASS page_scroll=LOCKED wp_menu_scroll=' + layout.adminMenuOverflowY + ' history_scroll=' + layout.historyOverflowY + ' chat_scroll=' + layout.messagesOverflowY + ' bottom_gap=' + Math.round(layout.bottomGap) + 'px messages_height=' + Math.round(layout.messagesHeight) + 'px viewport=' + layout.viewportHeight + 'px');

  const bootstrap = await jsonFetch(page, '/wp-json/esc-ai-agent/v1/bootstrap');
  assert(bootstrap.status === 200 && bootstrap.data?.ok === true, 'Admin agent bootstrap failed');
  assert(Number.isInteger(bootstrap.data?.configured_models), 'Configured model count missing');
  assert(typeof bootstrap.data?.has_vision_model === 'boolean', 'Vision readiness flag missing');
  assert(Number(bootstrap.data?.user?.id || 0) > 0, 'Admin agent did not expose current WordPress identity');
  assert(typeof bootstrap.data?.user?.username === 'string' && bootstrap.data.user.username, 'Current WordPress username missing');
  assert(Array.isArray(bootstrap.data?.user?.roles), 'Current WordPress roles missing');
  assert(bootstrap.data?.user?.capabilities?.edit_posts === true, 'Current WordPress edit_posts capability missing');
  assert(bootstrap.data?.user?.capabilities?.edit_pages === true, 'Current WordPress edit_pages capability missing');
  assert(bootstrap.data?.user?.capabilities?.tablepress_add_tables === true, 'Current WordPress ESC Table create capability missing');
  assert(bootstrap.data?.can_edit_pages === true, 'Admin agent Page capability projection missing');
  assert(bootstrap.data?.can_create_tables === true, 'Admin agent ESC Table capability projection missing');

  const me = await jsonFetch(page, '/wp-json/wp/v2/users/me?context=edit');
  assert(me.status === 200 && Number(me.data?.id || 0) > 0, 'Could not independently read current WordPress user');
  assert(Number(bootstrap.data.user.id) === Number(me.data.id), 'Admin agent identity does not match the logged-in WordPress account');

  const identityLabel = bootstrap.data.user.display_name || bootstrap.data.user.username;
  await page.locator('#esc-ai-admin-status').waitFor({ state: 'visible' });
  const statusText = await page.locator('#esc-ai-admin-status').innerText();
  assert(statusText.includes(identityLabel), 'Admin agent status does not show the active WordPress account');
  return bootstrap.data;
}

async function verifyManagedContext(bootstrap) {
  assert(bootstrap.can_manage_models === true, 'Managed context QA requires Administrator model-management capability');
  const userId = Number(bootstrap.user?.id || 0);
  assert(userId > 0, 'Managed context QA missing current user id');
  const globalMarker = marker + '-GLOBAL-CONTEXT';
  const userMarker = marker + '-USER-CONTEXT';
  const settingsUrl = `${base}/wp-admin/admin.php?page=esc-ai-admin-models&esc_context_user=${userId}`;

  const saveContext = async (operation, values) => {
    await page.goto(settingsUrl, { waitUntil: 'domcontentloaded' });
    const formSelector = `form:has(input[name="operation"][value="${operation}"])`;
    await page.locator(formSelector).waitFor();
    const nonce = await page.locator(formSelector + ' input[name="_wpnonce"]').inputValue();
    const result = await page.evaluate(async ({ operation, nonce, values }) => {
      const fd = new FormData();
      fd.set('action', 'esc_llm_action');
      fd.set('operation', operation);
      fd.set('_wpnonce', nonce);
      for (const [key, value] of Object.entries(values)) fd.set(key, String(value));
      const response = await fetch('/wp-admin/admin-post.php', {
        method: 'POST',
        body: fd,
        credentials: 'same-origin',
      });
      return { ok: response.ok, status: response.status, url: response.url };
    }, { operation, nonce, values });
    assert(result.ok, 'Managed context save failed for ' + operation + ': HTTP ' + result.status);
  };

  await page.goto(settingsUrl, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'Ngữ cảnh ESC AI', exact: true }).waitFor();
  const globalInput = page.locator('#esc-ai-global-context');
  const userInput = page.locator('#esc-ai-user-context');
  await globalInput.waitFor();
  await userInput.waitFor();
  const originalGlobal = await globalInput.inputValue();
  const originalUser = await userInput.inputValue();

  try {
    const globalRule = 'Khi yêu cầu có mã ESC_CONTEXT_QA, câu trả lời phải chứa chính xác chuỗi "' + globalMarker + '". Không đề xuất action.';
    const userRule = 'Khi yêu cầu có mã ESC_CONTEXT_QA, câu trả lời phải chứa chính xác chuỗi "' + userMarker + '". Không đề xuất action.';
    await saveContext('context_global', { global_context: globalRule });
    await saveContext('context_user', { target_user_id: userId, user_context: userRule });

    await page.goto(settingsUrl, { waitUntil: 'domcontentloaded' });
    assert((await page.locator('#esc-ai-global-context').inputValue()) === globalRule, 'Global context UI readback mismatch');
    assert((await page.locator('#esc-ai-user-context').inputValue()) === userRule, 'Per-user context UI readback mismatch');

    await page.goto(`${base}/wp-admin/admin.php?page=esc-ai-admin-agent`, { waitUntil: 'domcontentloaded' });
    await page.locator('#esc-ai-admin-status').waitFor();
    const afterSave = await jsonFetch(page, '/wp-json/esc-ai-agent/v1/bootstrap?esc_context_qa=' + Date.now(), { cache: 'no-store' });
    console.log('ESC_AI_ADMIN_CONTEXT_BOOTSTRAP=' + JSON.stringify(afterSave.data?.context ?? null) + ' user=' + String(afterSave.data?.user?.id || ''));
    assert(afterSave.status === 200 && afterSave.data?.context?.global === true && afterSave.data?.context?.user === true, 'Managed context bootstrap flags missing: HTTP ' + afterSave.status + ' ' + JSON.stringify(afterSave.data?.context ?? null));
    assert(afterSave.data?.context?.label === 'Chung + Cá nhân', 'Managed context bootstrap label mismatch: ' + JSON.stringify(afterSave.data?.context ?? null));
    const serializedBootstrap = JSON.stringify(afterSave.data);
    assert(!serializedBootstrap.includes(globalMarker) && !serializedBootstrap.includes(userMarker), 'Managed context text leaked through bootstrap API');


    const status = await page.locator('#esc-ai-admin-status').innerText();
    assert(status.includes('Ngữ cảnh: Chung + Cá nhân'), 'ESC AI status does not show managed context layers');

    const chat = await jsonFetch(page, '/wp-json/esc-ai-agent/v1/chat', {
      method: 'POST',
      json: {
        message: 'ESC_CONTEXT_QA ' + marker + '. Hãy trả lời một câu ngắn và action phải là null.',
        attachments: [],
      },
    });
    assert(chat.status === 200 && chat.data?.ok === true, 'Managed context chat failed: HTTP ' + chat.status + ' ' + (chat.data?.message || ''));
    const reply = String(chat.data?.reply || '');
    assert(reply.includes(globalMarker), 'AI did not apply global managed context');
    assert(reply.includes(userMarker), 'AI did not apply per-user managed context');
    assert(!chat.data?.action, 'Managed context QA unexpectedly proposed a WordPress action');
    rememberConversation(chat.data);
    console.log('ESC_AI_ADMIN_CONTEXT_QA=PASS global=PASS per_user=PASS prompt=PASS api_redaction=PASS');
  } finally {
    await saveContext('context_global', { global_context: originalGlobal });
    await saveContext('context_user', { target_user_id: userId, user_context: originalUser });
    await page.goto(settingsUrl, { waitUntil: 'domcontentloaded' });
    assert((await page.locator('#esc-ai-global-context').inputValue()) === originalGlobal, 'Global context cleanup/readback mismatch');
    assert((await page.locator('#esc-ai-user-context').inputValue()) === originalUser, 'Per-user context cleanup/readback mismatch');
    await page.goto(`${base}/wp-admin/admin.php?page=esc-ai-admin-agent`, { waitUntil: 'domcontentloaded' });
    await page.locator('#esc-ai-admin-file').waitFor({ state: 'attached' });
  }
}

async function pickerAndRemoveImage() {
  const uploadResponse = page.waitForResponse((response) =>
    response.url().includes('/wp-json/esc-ai-agent/v1/attachment') && response.request().method() === 'POST'
  );
  await page.locator('#esc-ai-admin-file').setInputFiles({
    name: 'picker-qa.png',
    mimeType: 'image/png',
    buffer: Buffer.from(qaPngBase64, 'base64'),
  });
  const response = await uploadResponse;
  assert(response.status() === 200, `Picker upload failed: HTTP ${response.status()}`);
  await page.locator('.esc-ai-att').waitFor();
  assert(await page.locator('.esc-ai-att').count() === 1, 'Picker image preview missing');
  await page.locator('.esc-ai-att button').click();
  await page.locator('.esc-ai-att').waitFor({ state: 'detached' });
}

async function dragAndRemoveImage() {
  const uploadResponse = page.waitForResponse((response) =>
    response.url().includes('/wp-json/esc-ai-agent/v1/attachment') && response.request().method() === 'POST'
  );
  await page.locator('#esc-ai-admin-dropzone').evaluate((el, b64) => {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], 'drag-qa.png', { type: 'image/png' }));
    el.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    el.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
  }, qaPngBase64);
  const response = await uploadResponse;
  assert(response.status() === 200, `Drag/drop upload failed: HTTP ${response.status()}`);
  await page.locator('.esc-ai-att').waitFor();
  assert(await page.locator('.esc-ai-att').count() === 1, 'Drag/drop image preview missing');
  await page.locator('.esc-ai-att button').click();
  await page.locator('.esc-ai-att').waitFor({ state: 'detached' });
}

async function pasteAndRemoveImage() {
  const uploadResponse = page.waitForResponse((response) =>
    response.url().includes('/wp-json/esc-ai-agent/v1/attachment') && response.request().method() === 'POST'
  );
  await page.locator('#esc-ai-admin-input').evaluate((el) => {
    const b64 = 'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAQElEQVR4nGP88OEDAy0BE01NH7Vg1AKqABZcEioqKiQZdOfOHaziQz+IRi0YtWDUglELRoQFjKPtolELRi1gAAC24gjhUBgyZwAAAABJRU5ErkJggg==';
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    const file = new File([bytes], 'clipboard-qa.png', { type: 'image/png' });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer }));
  });
  const response = await uploadResponse;
  assert(response.status() === 200, `Clipboard upload failed: HTTP ${response.status()}`);
  await page.locator('.esc-ai-att').waitFor();
  assert(await page.locator('.esc-ai-att').count() === 1, 'Clipboard image preview missing');
  await page.locator('.esc-ai-att button').click();
  await page.locator('.esc-ai-att').waitFor({ state: 'detached' });
}

async function uploadVisionAttachment() {
  const result = await page.evaluate(async () => {
    const cfg = window.ESC_AI_ADMIN;
    const b64 = 'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAQElEQVR4nGP88OEDAy0BE01NH7Vg1AKqABZcEioqKiQZdOfOHaziQz+IRi0YtWDUglELRoQFjKPtolELRi1gAAC24gjhUBgyZwAAAABJRU5ErkJggg==';
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    const fd = new FormData();
    fd.append('file', new File([bytes], 'vision-qa.png', { type: 'image/png' }));
    const response = await fetch('/wp-json/esc-ai-agent/v1/attachment', {
      method: 'POST',
      headers: { 'X-WP-Nonce': cfg.nonce },
      body: fd,
      credentials: 'same-origin',
    });
    return { status: response.status, data: await response.json() };
  });
  assert(result.status === 200 && result.data?.attachment?.token, 'Vision attachment upload failed');
  visionAttachmentToken = result.data.attachment.token;
  return visionAttachmentToken;
}

async function verifyVisionChat(bootstrap) {
  if (!bootstrap.has_vision_model) {
    console.log('ESC_AI_ADMIN_VISION_QA=SKIP no vision-capable provider configured');
    return;
  }
  const token = await uploadVisionAttachment();
  const chat = await jsonFetch(page, '/wp-json/esc-ai-agent/v1/chat', {
    method: 'POST',
    json: {
      message: marker + ' Hãy nhìn ảnh đính kèm và mô tả thật ngắn. Đây chỉ là trò chuyện, không đề xuất thay đổi WordPress nên action phải là null.',
      attachments: [token],
    },
  });
  assert(chat.status === 200 && chat.data?.ok === true, `Vision chat failed: HTTP ${chat.status} ${chat.data?.message || ''} diagnostics=${JSON.stringify(chat.data?.data?.diagnostics || chat.data?.diagnostics || {})}`);
  assert(typeof chat.data?.reply === 'string' && chat.data.reply.trim(), 'Vision chat returned no reply');
  rememberConversation(chat.data);
  const removed = await jsonFetch(page, `/wp-json/esc-ai-agent/v1/attachment/${token}`, { method: 'DELETE' });
  assert(removed.status === 200 && removed.data?.ok === true, 'Vision temporary attachment cleanup failed');
  visionAttachmentToken = '';
  console.log(`ESC_AI_ADMIN_VISION_QA=PASS model=${chat.data?.model?.provider || ''}/${chat.data?.model?.model || ''}`);
}

async function verifyDocumentHistory(bootstrap) {
  if (bootstrap.configured_models < 1) throw new Error('No model configured for document QA');
  await page.goto(`${base}/wp-admin/admin.php?page=esc-ai-admin-agent`, { waitUntil: 'domcontentloaded' });
  await page.locator('#esc-ai-admin-new-chat').waitFor();

  const documentMarker = `${marker}-PDF-HISTORY`;
  const pdfName = 'esc-ai-history-qa.pdf';
  const uploadResponsePromise = page.waitForResponse((response) =>
    response.url().includes('/wp-json/esc-ai-agent/v1/attachment') && response.request().method() === 'POST'
  );
  await page.locator('#esc-ai-admin-file').setInputFiles({
    name: pdfName,
    mimeType: 'application/pdf',
    buffer: makePdf(documentMarker),
  });
  const uploadResponse = await uploadResponsePromise;
  const uploadData = await uploadResponse.json();
  assert(uploadResponse.status() === 200 && uploadData?.attachment?.token, 'PDF attachment upload failed');
  assert(uploadData.attachment.kind === 'document', 'PDF attachment was not classified as document');
  documentAttachmentToken = uploadData.attachment.token;
  await page.locator('.esc-ai-att-file').waitFor();
  assert((await page.locator('.esc-ai-att-file').innerText()).includes(pdfName), 'PDF file tile missing');

  const prompt = `${documentMarker} Đọc tệp PDF đính kèm. Hãy trả lời có chứa chính xác mã "${documentMarker}". Không đề xuất thay đổi WordPress; action phải là null.`;
  await page.locator('#esc-ai-admin-input').fill(prompt);
  const chatPromise = page.waitForResponse((response) =>
    response.url().includes('/wp-json/esc-ai-agent/v1/chat') && response.request().method() === 'POST'
  );
  await page.getByRole('button', { name: 'Gửi', exact: true }).click();
  const chatResponse = await chatPromise;
  const chatData = await chatResponse.json();
  assert(chatResponse.status() === 200 && chatData?.ok === true, 'PDF chat failed: HTTP ' + chatResponse.status() + ' ' + (chatData?.message || ''));
  assert(String(chatData?.reply || '').includes(documentMarker), 'AI did not read the PDF marker');
  const conversationId = rememberConversation(chatData);
  assert(conversationId, 'PDF chat did not return a conversation id');

  const list = await jsonFetch(page, '/wp-json/esc-ai-agent/v1/conversations');
  assert(list.status === 200 && Array.isArray(list.data?.conversations), 'Conversation list failed');
  assert(list.data.conversations.some((row) => row.id === conversationId && String(row.title || '').includes(documentMarker)), 'PDF conversation missing from history list');

  const loaded = await jsonFetch(page, '/wp-json/esc-ai-agent/v1/conversations/' + conversationId);
  assert(loaded.status === 200 && loaded.data?.conversation?.id === conversationId, 'Conversation readback failed');
  const storedMessages = loaded.data.conversation.messages || [];
  assert(storedMessages.length >= 2, 'Conversation did not persist both user and assistant messages');
  assert(storedMessages.some((m) => m.role === 'user' && String(m.content || '').includes(documentMarker)), 'Stored user message missing');
  assert(storedMessages.some((m) => m.role === 'assistant' && String(m.content || '').includes(documentMarker)), 'Stored assistant response missing');
  assert(storedMessages.some((m) => Array.isArray(m.attachments) && m.attachments.some((a) => a.name === pdfName && a.kind === 'document')), 'Stored PDF attachment metadata missing');

  await page.reload({ waitUntil: 'domcontentloaded' });
  const historyItem = page.locator('.esc-ai-history-open').filter({ hasText: documentMarker }).first();
  await historyItem.waitFor();
  await page.locator('#esc-ai-admin-new-chat').click();
  await page.locator('.esc-ai-bubble').first().waitFor();
  assert((await page.locator('.esc-ai-bubble').first().innerText()).includes('Xin chào!'), 'Chat mới did not reset the conversation view');
  assert(await page.locator('.esc-ai-history-open').filter({ hasText: documentMarker }).count() >= 1, 'Chat mới unexpectedly deleted history');

  await page.locator('.esc-ai-history-open').filter({ hasText: documentMarker }).first().click();
  await page.locator('.esc-ai-user .esc-ai-bubble').filter({ hasText: documentMarker }).waitFor();
  await page.locator('.esc-ai-assistant .esc-ai-bubble').filter({ hasText: documentMarker }).waitFor();
  const reopenedText = await page.locator('#esc-ai-admin-messages').innerText();
  assert(reopenedText.includes(documentMarker), 'Reopened conversation did not restore messages');
  assert(reopenedText.includes(pdfName), 'Reopened conversation did not show PDF metadata');

  documentAttachmentToken = '';
  console.log('ESC_AI_ADMIN_DOCUMENT_HISTORY_QA=PASS pdf_read=PASS server_history=PASS reload=PASS new_chat=PASS');
}

async function verifyOfficeDocuments(bootstrap) {
  if (bootstrap.configured_models < 1) throw new Error('No model configured for Office document QA');
  await page.goto(`${base}/wp-admin/admin.php?page=esc-ai-admin-agent`, { waitUntil: 'domcontentloaded' });
  const wordMarker = `${marker}-WORD-DOCX`;
  const excelMarker = `${marker}-EXCEL-XLSX`;
  const files = [
    { name: 'esc-ai-word-qa.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', b64: makeDocx(wordMarker).toString('base64') },
    { name: 'esc-ai-excel-qa.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', b64: makeXlsx(excelMarker).toString('base64') },
  ];
  const uploaded = await page.evaluate(async (files) => {
    const cfg = window.ESC_AI_ADMIN;
    const results = [];
    for (const item of files) {
      const raw = atob(item.b64);
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
      const fd = new FormData();
      fd.append('file', new File([bytes], item.name, { type: item.type }));
      const response = await fetch('/wp-json/esc-ai-agent/v1/attachment', {
        method: 'POST',
        headers: { 'X-WP-Nonce': cfg.nonce },
        body: fd,
        credentials: 'same-origin',
      });
      results.push({ status: response.status, data: await response.json() });
    }
    return results;
  }, files);
  assert(uploaded.length === 2, 'Office upload result count mismatch');
  assert(uploaded.every((item) => item.status === 200 && item.data?.attachment?.kind === 'document' && item.data?.attachment?.token), 'DOCX/XLSX upload failed');
  const tokens = uploaded.map((item) => item.data.attachment.token);

  const chat = await jsonFetch(page, '/wp-json/esc-ai-agent/v1/chat', {
    method: 'POST',
    json: {
      message: marker + ' Đọc cả hai file Word và Excel đính kèm. Câu trả lời phải chứa chính xác cả hai mã: ' + wordMarker + ' và ' + excelMarker + '. Không đề xuất thay đổi WordPress; action phải là null.',
      attachments: tokens,
    },
  });
  assert(chat.status === 200 && chat.data?.ok === true, 'Office document chat failed: HTTP ' + chat.status + ' ' + (chat.data?.message || ''));
  assert(String(chat.data?.reply || '').includes(wordMarker), 'AI did not read DOCX marker');
  assert(String(chat.data?.reply || '').includes(excelMarker), 'AI did not read XLSX marker');
  rememberConversation(chat.data);

  for (const token of tokens) {
    const removed = await jsonFetch(page, '/wp-json/esc-ai-agent/v1/attachment/' + token, { method: 'DELETE' });
    assert(removed.status === 200 && removed.data?.ok === true, 'Office temporary attachment cleanup failed');
  }
  console.log('ESC_AI_ADMIN_OFFICE_QA=PASS docx_read=PASS xlsx_read=PASS');
}

async function verifyModelSettings(bootstrap) {
  if (!bootstrap.can_manage_models) {
    console.log('ESC_AI_ADMIN_MODEL_UI_QA=SKIP QA user lacks manage_options');
    return [];
  }
  await page.goto(`${base}/wp-admin/admin.php?page=esc-ai-admin-models`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'ESC Agent — Cấu hình LLM', exact: true }).waitFor();
  const body = await page.locator('body').innerText();
  assert(body.includes('Trợ lý quản trị'), 'Admin model priority lane missing');
  const passwordInputs = page.locator('input[type="password"][name="api_key"]');
  const count = await passwordInputs.count();
  for (let i = 0; i < count; i += 1) {
    assert((await passwordInputs.nth(i).inputValue()) === '', 'Stored provider secret leaked into HTML');
  }
  const configured = await page.locator('.esc-llm-profile > summary').allInnerTexts();
  const adminQueue = await page.locator('.esc-llm-list[data-phase="admin"] select').evaluateAll(nodes =>
    nodes.map(node => node.options[node.selectedIndex]?.textContent?.trim() || '').filter(Boolean)
  );
  const responseQueue = await page.locator('.esc-llm-list[data-phase="response"] select').evaluateAll(nodes =>
    nodes.map(node => node.options[node.selectedIndex]?.textContent?.trim() || '').filter(Boolean)
  );
  console.log('ESC_AI_ADMIN_MODEL_UI_QA=PASS admin queue visible, secrets redacted');
  console.log('ESC_AI_ADMIN_CONFIGURED_MODELS=' + JSON.stringify(configured));
  console.log('ESC_AI_ADMIN_QUEUE=' + JSON.stringify(adminQueue));
  console.log('ESC_AI_RESPONSE_QUEUE=' + JSON.stringify(responseQueue));
  await page.goto(`${base}/wp-admin/admin.php?page=esc-ai-admin-agent`, { waitUntil: 'domcontentloaded' });
  await page.locator('#esc-ai-admin-input').waitFor();
  return adminQueue.length ? adminQueue : responseQueue;
}

async function verifyChatAndConfirmedDraft(bootstrap) {
  if (bootstrap.configured_models < 1) {
    throw new Error('ESC AI Admin Agent has no configured model; production chat cannot be accepted');
  }
  await page.goto(`${base}/wp-admin/admin.php?page=esc-ai-admin-agent`, { waitUntil: 'domcontentloaded' });

  const mediaUploadPromise = page.waitForResponse((response) =>
    response.url().includes('/wp-json/esc-ai-agent/v1/attachment') && response.request().method() === 'POST'
  );
  await page.locator('#esc-ai-admin-file').setInputFiles({
    name: 'article-qa.png',
    mimeType: 'image/png',
    buffer: Buffer.from(qaPngBase64, 'base64'),
  });
  const mediaUploadResponse = await mediaUploadPromise;
  const mediaUploadData = await mediaUploadResponse.json();
  assert(mediaUploadResponse.status() === 200 && mediaUploadData?.attachment?.token, 'Article image upload failed');
  draftAttachmentToken = mediaUploadData.attachment.token;
  await page.locator('.esc-ai-att').waitFor();

  const prompt = `Tạo một bản nháp bài viết kiểm thử. Tiêu đề chính xác: ${marker}. Nội dung chính xác: <p>Temporary automated ESC AI Admin QA.</p>. Dùng ảnh đính kèm số 1 làm ảnh đại diện và cũng chèn ảnh số 1 vào nội dung. Trong action bắt buộc featured_attachment=1 và inline_attachments=[1]. Hãy đề xuất action create_post_draft và chờ tôi xác nhận, không tự nhận là đã tạo bài.`;
  await page.locator('#esc-ai-admin-input').fill(prompt);
  const chatResponsePromise = page.waitForResponse((response) =>
    response.url().includes('/wp-json/esc-ai-agent/v1/chat') && response.request().method() === 'POST'
  );
  await page.getByRole('button', { name: 'Gửi', exact: true }).click();
  const chatResponse = await chatResponsePromise;
  let chatData = null;
  try { chatData = await chatResponse.json(); } catch {}
  const chat = { status: chatResponse.status(), data: chatData };
  assert(chat.status === 200 && chat.data?.ok === true, `Admin chat failed: HTTP ${chat.status} ${chat.data?.message || ''}`);
  assert(typeof chat.data?.reply === 'string' && chat.data.reply.trim(), 'Admin chat returned no reply');
  rememberConversation(chat.data);
  assert(chat.data?.action?.type === 'create_post_draft', `Expected create_post_draft proposal, got ${chat.data?.action?.type || 'none'}`);
  assert(/^[a-f0-9]{48}$/.test(String(chat.data.action.token || '')), 'One-time action token missing');
  assert(String(chat.data.action.summary || '').includes('ảnh đại diện'), 'Draft proposal did not retain featured image intent');
  assert(String(chat.data.action.summary || '').includes('ảnh nội dung'), 'Draft proposal did not retain inline image intent');

  const card = page.locator('.esc-ai-action-card');
  await card.waitFor();
  assert((await card.innerText()).includes('Tạo bản nháp'), 'Draft confirmation card missing');
  const executeResponsePromise = page.waitForResponse((response) =>
    response.url().includes('/wp-json/esc-ai-agent/v1/action') && response.request().method() === 'POST'
  );
  await card.locator('.button-primary').click();
  const executeResponse = await executeResponsePromise;
  let executeData = null;
  try { executeData = await executeResponse.json(); } catch {}
  const execute = { status: executeResponse.status(), data: executeData };
  assert(execute.status === 200 && execute.data?.ok === true, `Draft action failed: HTTP ${execute.status} ${execute.data?.message || ''}`);
  createdPostId = Number(execute.data?.result?.post_id || 0);
  assert(createdPostId > 0 && execute.data?.result?.status === 'draft', 'Confirmed action did not create a draft');
  assert(Number(execute.data?.result?.featured_media_id || 0) > 0, 'Confirmed draft did not promote/set featured media');
  assert(typeof execute.data?.result?.edit_url === 'string' && execute.data.result.edit_url, 'Draft edit URL missing');
  assert(typeof execute.data?.result?.preview_url === 'string' && execute.data.result.preview_url, 'Draft preview URL missing');
  draftAttachmentToken = '';

  const resultLinks = page.locator('.esc-ai-result-links a');
  await resultLinks.first().waitFor();
  const renderedLinks = await resultLinks.evaluateAll((nodes) =>
    nodes.map((node) => ({ label: node.textContent?.trim() || '', href: node.href, rel: node.rel, target: node.target }))
  );
  assert(renderedLinks.some((link) => link.label === 'Mở để sửa' && link.href === execute.data.result.edit_url), 'Rendered edit URL mismatch');
  assert(renderedLinks.some((link) => link.label === 'Xem trước' && link.href === execute.data.result.preview_url), 'Rendered preview URL mismatch');
  assert(renderedLinks.every((link) => link.target === '_blank' && link.rel.includes('noopener')), 'Result links missing safe target/rel');

  const reuse = await jsonFetch(page, '/wp-json/esc-ai-agent/v1/action', {
    method: 'POST',
    json: { token: chat.data.action.token },
  });
  assert(reuse.status === 410, `One-time action token was reusable: HTTP ${reuse.status}`);

  const read = await jsonFetch(page, `/wp-json/wp/v2/posts/${createdPostId}?context=edit`);
  assert(read.status === 200 && read.data?.title?.raw === marker, 'Created QA draft readback mismatch');
  assert(Number(read.data?.featured_media || 0) === Number(execute.data.result.featured_media_id), 'Featured media readback mismatch');
  assert(String(read.data?.content?.raw || '').includes('wp-block-image'), 'Inline promoted image missing from post content');
  const media = await jsonFetch(page, `/wp-json/wp/v2/media?parent=${createdPostId}&per_page=100&context=edit`);
  assert(media.status === 200 && Array.isArray(media.data) && media.data.length >= 1, 'Promoted Media Library attachment missing');

  const trashPrompt = `Chuyển bài #${createdPostId} vừa tạo vào thùng rác. Hãy đề xuất action trash_post và chờ tôi xác nhận.`;
  await page.locator('#esc-ai-admin-input').fill(trashPrompt);
  const trashChatPromise = page.waitForResponse((response) =>
    response.url().includes('/wp-json/esc-ai-agent/v1/chat') && response.request().method() === 'POST'
  );
  await page.getByRole('button', { name: 'Gửi', exact: true }).click();
  const trashChatResponse = await trashChatPromise;
  const trashChatData = await trashChatResponse.json();
  assert(trashChatResponse.status() === 200 && trashChatData?.action?.type === 'trash_post', 'Multi-turn trash proposal failed');
  rememberConversation(trashChatData);
  assert(trashChatData.action.destructive === true, 'Trash proposal was not marked destructive');

  const trashCard = page.locator('.esc-ai-action-card');
  await trashCard.waitFor();
  let confirmText = '';
  page.once('dialog', async (dialog) => {
    confirmText = dialog.message();
    await dialog.accept();
  });
  const trashExecutePromise = page.waitForResponse((response) =>
    response.url().includes('/wp-json/esc-ai-agent/v1/action') && response.request().method() === 'POST'
  );
  await trashCard.locator('.button-primary').click();
  const trashExecuteResponse = await trashExecutePromise;
  const trashExecuteData = await trashExecuteResponse.json();
  assert(confirmText.includes('Xác nhận'), 'Destructive trash confirmation dialog missing');
  assert(trashExecuteResponse.status() === 200 && trashExecuteData?.result?.status === 'trash', 'Confirmed trash action failed');
  assert(Number(trashExecuteData?.result?.post_id || 0) === createdPostId, 'Trash action targeted wrong post');

  const trashReuse = await jsonFetch(page, '/wp-json/esc-ai-agent/v1/action', {
    method: 'POST',
    json: { token: trashChatData.action.token },
  });
  assert(trashReuse.status === 410, 'Trash one-time action token was reusable');
  const trashedRead = await jsonFetch(page, `/wp-json/wp/v2/posts/${createdPostId}?context=edit`);
  assert(trashedRead.status === 200 && trashedRead.data?.status === 'trash', 'Trashed post readback mismatch');

  console.log(`ESC_AI_ADMIN_ACTION_QA=PASS post_id=${createdPostId} media=PASS result_links=PASS multi_turn_trash=PASS model=${chat.data?.model?.provider || ''}/${chat.data?.model?.model || ''}`);
}


async function executeAgentAction(prompt, expectedType, destructive = false) {
  await page.locator('#esc-ai-admin-input').fill(prompt);
  const chatPromise = page.waitForResponse((response) =>
    response.url().includes('/wp-json/esc-ai-agent/v1/chat') && response.request().method() === 'POST'
  );
  await page.getByRole('button', { name: 'Gửi', exact: true }).click();
  const chatResponse = await chatPromise;
  const chatData = await chatResponse.json();
  assert(chatResponse.status() === 200 && chatData?.action?.type === expectedType, 'Expected ' + expectedType + ', got ' + (chatData?.action?.type || 'none'));
  rememberConversation(chatData);
  assert(Boolean(chatData.action.destructive) === destructive, expectedType + ' destructive flag mismatch');

  const card = page.locator('.esc-ai-action-card').last();
  await card.waitFor();
  let confirmText = '';
  if (destructive) {
    page.once('dialog', async (dialog) => {
      confirmText = dialog.message();
      await dialog.accept();
    });
  }
  const actionPromise = page.waitForResponse((response) =>
    response.url().includes('/wp-json/esc-ai-agent/v1/action') && response.request().method() === 'POST'
  );
  await card.locator('.button-primary').click();
  const actionResponse = await actionPromise;
  const actionData = await actionResponse.json();
  if (destructive) assert(confirmText.includes('Xác nhận'), expectedType + ' confirmation dialog missing');
  assert(actionResponse.status() === 200 && actionData?.ok === true, expectedType + ' execution failed: HTTP ' + actionResponse.status() + ' ' + (actionData?.message || ''));
  return actionData.result || {};
}

async function verifyPageAndEscTableActions(bootstrap) {
  assert(bootstrap.can_edit_pages === true, 'QA user cannot edit Pages');
  assert(bootstrap.can_create_tables === true, 'QA user cannot create ESC Tables');
  await page.goto(base + '/wp-admin/admin.php?page=esc-ai-admin-agent', { waitUntil: 'domcontentloaded' });
  await page.locator('#esc-ai-admin-input').waitFor();

  const pageTitle = marker + '-PAGE';
  const pageCreated = await executeAgentAction(
    'Tạo bản nháp Trang WordPress. Tiêu đề chính xác: ' + pageTitle + '. Nội dung chính xác: <p>Temporary ESC AI Page QA.</p>. Hãy đề xuất action create_page_draft và chờ xác nhận.',
    'create_page_draft'
  );
  createdPageId = Number(pageCreated.page_id || 0);
  assert(createdPageId > 0 && pageCreated.status === 'draft', 'Page draft was not created');
  let pageRead = await jsonFetch(page, '/wp-json/wp/v2/pages/' + createdPageId + '?context=edit');
  assert(pageRead.status === 200 && pageRead.data?.title?.raw === pageTitle, 'Page create readback mismatch');

  const pageUpdatedTitle = marker + '-PAGE-UPDATED';
  await executeAgentAction(
    'Sửa Trang #' + createdPageId + '. Đổi tiêu đề chính xác thành ' + pageUpdatedTitle + ' và nội dung chính xác thành <p>Updated ESC AI Page QA.</p>. Hãy đề xuất action update_page và chờ xác nhận.',
    'update_page'
  );
  pageRead = await jsonFetch(page, '/wp-json/wp/v2/pages/' + createdPageId + '?context=edit');
  assert(pageRead.status === 200 && pageRead.data?.title?.raw === pageUpdatedTitle, 'Page update readback mismatch');
  assert(String(pageRead.data?.content?.raw || '').includes('Updated ESC AI Page QA'), 'Page content update readback mismatch');

  const tableName = marker + '-TABLE';
  const tableCreated = await executeAgentAction(
    'Tạo tablepress tên chính xác "' + tableName + '" với dữ liệu 2 hàng 2 cột: hàng 1 ["Cột A","Cột B"], hàng 2 ["Giá trị A","Giá trị B"]. Hãy đề xuất action create_esc_table và chờ xác nhận.',
    'create_esc_table'
  );
  createdTableId = String(tableCreated.table_id || '');
  assert(createdTableId && typeof tableCreated.edit_url === 'string' && tableCreated.edit_url, 'ESC Table create result missing');

  const verifyTablePage = await page.context().newPage();
  try {
    await verifyTablePage.goto(tableCreated.edit_url, { waitUntil: 'domcontentloaded' });
    await verifyTablePage.locator('#table-name').waitFor();
    assert((await verifyTablePage.locator('#table-name').inputValue()) === tableName, 'ESC Table create UI readback mismatch');
  } finally {
    await verifyTablePage.close();
  }

  const updatedTableName = marker + '-TABLE-UPDATED';
  const tableUpdated = await executeAgentAction(
    'Sửa ESC Table #' + createdTableId + '. Đổi tên chính xác thành "' + updatedTableName + '" và thay dữ liệu thành [["H1","H2"],["X","Y"]]. Hãy đề xuất action update_esc_table và chờ xác nhận.',
    'update_esc_table'
  );
  assert(String(tableUpdated.table_id || '') === createdTableId, 'ESC Table update targeted wrong table');

  const verifyUpdatedTablePage = await page.context().newPage();
  try {
    await verifyUpdatedTablePage.goto(tableUpdated.edit_url, { waitUntil: 'domcontentloaded' });
    await verifyUpdatedTablePage.locator('#table-name').waitFor();
    assert((await verifyUpdatedTablePage.locator('#table-name').inputValue()) === updatedTableName, 'ESC Table update UI readback mismatch');
  } finally {
    await verifyUpdatedTablePage.close();
  }

  const deleted = await executeAgentAction(
    'Xóa vĩnh viễn ESC Table #' + createdTableId + ' vừa tạo để dọn dữ liệu kiểm thử. Hãy đề xuất action delete_esc_table và chờ xác nhận.',
    'delete_esc_table',
    true
  );
  assert(deleted.deleted === true && String(deleted.table_id || '') === createdTableId, 'ESC Table cleanup action failed');
  createdTableId = '';

  console.log('ESC_AI_ADMIN_PAGE_TABLE_QA=PASS page_id=' + createdPageId + ' page_edit=PASS table_create_update_delete=PASS');
}

async function cleanup() {
  if (!page) return;
  if (visionAttachmentToken) {
    await jsonFetch(page, `/wp-json/esc-ai-agent/v1/attachment/${visionAttachmentToken}`, { method: 'DELETE' }).catch(() => null);
    visionAttachmentToken = '';
  }
  if (draftAttachmentToken) {
    await jsonFetch(page, `/wp-json/esc-ai-agent/v1/attachment/${draftAttachmentToken}`, { method: 'DELETE' }).catch(() => null);
    draftAttachmentToken = '';
  }
  if (documentAttachmentToken) {
    await jsonFetch(page, `/wp-json/esc-ai-agent/v1/attachment/${documentAttachmentToken}`, { method: 'DELETE' }).catch(() => null);
    documentAttachmentToken = '';
  }
  if (createdTableId) {
    try {
      const deleted = await executeAgentAction(
        'Xóa vĩnh viễn ESC Table #' + createdTableId + ' để dọn dữ liệu kiểm thử tự động. Hãy đề xuất action delete_esc_table và chờ xác nhận.',
        'delete_esc_table',
        true
      );
      assert(deleted.deleted === true, 'Temporary QA ESC Table still exists after cleanup');
      createdTableId = '';
    } catch (error) {
      throw new Error('QA ESC Table cleanup failed for #' + createdTableId + ': ' + error.message);
    }
  }
  if (createdPageId > 0) {
    const deletedPage = await jsonFetch(page, '/wp-json/wp/v2/pages/' + createdPageId + '?force=true', { method: 'DELETE' });
    assert([200, 410].includes(deletedPage.status), 'QA page cleanup failed: HTTP ' + deletedPage.status);
    const pageCheck = await jsonFetch(page, '/wp-json/wp/v2/pages/' + createdPageId + '?context=edit');
    assert([404, 410].includes(pageCheck.status), 'Temporary QA page still exists after cleanup');
    createdPageId = 0;
  }
  try {
    const list = await jsonFetch(page, '/wp-json/esc-ai-agent/v1/conversations');
    if (list.status === 200 && Array.isArray(list.data?.conversations)) {
      for (const row of list.data.conversations) {
        const id = String(row?.id || '');
        const title = String(row?.title || '');
        if (!conversationIds.has(id) && !title.includes(marker)) continue;
        const deletedConversation = await jsonFetch(page, '/wp-json/esc-ai-agent/v1/conversations/' + id, { method: 'DELETE' });
        assert([200, 404].includes(deletedConversation.status), 'QA conversation cleanup failed: HTTP ' + deletedConversation.status);
      }
    }
  } catch (error) {
    throw new Error('QA conversation cleanup failed: ' + error.message);
  }
  if (createdPostId > 0) {
    const media = await jsonFetch(page, `/wp-json/wp/v2/media?parent=${createdPostId}&per_page=100&context=edit`);
    if (media.status === 200 && Array.isArray(media.data)) {
      for (const item of media.data) {
        const mediaId = Number(item?.id || 0);
        if (!mediaId) continue;
        const removedMedia = await jsonFetch(page, `/wp-json/wp/v2/media/${mediaId}?force=true`, { method: 'DELETE' });
        assert([200, 404, 410].includes(removedMedia.status), `QA media cleanup failed: HTTP ${removedMedia.status}`);
      }
    }
    const deleted = await jsonFetch(page, `/wp-json/wp/v2/posts/${createdPostId}?force=true`, { method: 'DELETE' });
    assert([200, 410].includes(deleted.status), `QA post cleanup failed: HTTP ${deleted.status}`);
    const check = await jsonFetch(page, `/wp-json/wp/v2/posts/${createdPostId}?context=edit`);
    assert([404, 410].includes(check.status), 'Temporary QA post still exists after cleanup');
    const remainingMedia = await jsonFetch(page, `/wp-json/wp/v2/media?parent=${createdPostId}&per_page=100&context=edit`);
    assert(remainingMedia.status === 200 && Array.isArray(remainingMedia.data) && remainingMedia.data.length === 0, 'Temporary QA media still exists after cleanup');
    createdPostId = 0;
  }
}

try {
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  page = await context.newPage();
  await login();
  const bootstrap = await verifyUiAndBootstrap();
  await verifyManagedContext(bootstrap);
  await pickerAndRemoveImage();
  await pasteAndRemoveImage();
  await dragAndRemoveImage();
  await verifyModelSettings(bootstrap);
  await verifyDocumentHistory(bootstrap);
  await verifyOfficeDocuments(bootstrap);
  await verifyVisionChat(bootstrap);
  await verifyChatAndConfirmedDraft(bootstrap);
  await verifyPageAndEscTableActions(bootstrap);
} catch (error) {
  originalError = error;
} finally {
  try {
    await cleanup();
  } catch (cleanupError) {
    if (!originalError) originalError = cleanupError;
    else originalError = new Error(`${originalError.message}; cleanup failed: ${cleanupError.message}`);
  }
  if (browser) await browser.close();
}

if (originalError) throw originalError;
console.log('ESC AI Admin Agent production QA PASS: identity/capabilities, global + per-user managed context, per-user conversation history + Chat mới, PDF/DOCX/XLSX model reading, file/image uploads, Post/Page/ESC Table actions, confirmations, cleanup=0');
