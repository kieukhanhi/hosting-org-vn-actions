import { chromium } from "playwright";

const base = "https://esc.vn";
const expectedSha = String(process.env.ESC_EXPECTED_SHA || "").trim();
if (!/^[0-9a-f]{40}$/.test(expectedSha)) throw new Error("ESC_EXPECTED_SHA missing or invalid");

function assert(value, message) {
  if (!value) throw new Error(message);
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: 1365, height: 768 },
});
const page = await context.newPage();

let capturedChat = null;
await page.route("**/api/agent/history?*", async (route) => {
  await route.fulfill({
    status: 200,
    contentType: "application/json",
    body: "[]",
  });
});
await page.route("**/api/agent/chat-stream", async (route) => {
  try {
    capturedChat = route.request().postDataJSON();
  } catch {
    capturedChat = null;
  }
  await route.fulfill({
    status: 200,
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache",
    },
    body: 'event: done\ndata: {"reply":"QA","actions":[],"suggestions":[]}\n\n',
  });
});

try {
  const release = await page.request.get(base + "/esc-release.json", {
    headers: { "cache-control": "no-cache" },
  });
  assert(release.ok(), "Production release marker is unavailable");
  const marker = await release.json();
  assert(marker?.commit === expectedSha, `Production SHA mismatch: expected ${expectedSha}, got ${marker?.commit || "missing"}`);

  await page.goto(base + "/?esc_chatbox_qa=" + Date.now(), { waitUntil: "commit", timeout: 45000 });
  await page.locator("#widget-toggle").waitFor({ state: "visible", timeout: 45000 });
  await page.locator("#chat-form").waitFor({ state: "attached", timeout: 45000 });

  let menuOpened = false;
  for (let attempt = 0; attempt < 8 && !menuOpened; attempt += 1) {
    await page.locator("#widget-toggle").click({ force: true });
    try {
      await page.waitForFunction(() => {
        const menu = document.querySelector("#widget-menu");
        return !!menu && !menu.classList.contains("pointer-events-none") && menu.classList.contains("opacity-100");
      }, null, { timeout: 1200 });
      menuOpened = true;
    } catch {
      await page.waitForTimeout(350);
    }
  }
  assert(menuOpened, "Contact widget menu did not open after script initialization");
  await page.locator("#ai-agent-btn").waitFor({ state: "visible", timeout: 5000 });
  await page.locator("#ai-agent-btn").click();

  const panel = page.locator("#ai-chat-box");
  await page.waitForFunction(() => {
    const box = document.querySelector("#ai-chat-box");
    return !!box && box.classList.contains("scale-100") && box.classList.contains("opacity-100");
  }, null, { timeout: 5000 });
  await panel.waitFor({ state: "visible" });
  const starter = page.locator('#chat-messages [data-starter-suggestions="true"]');
  await starter.waitFor({ state: "visible" });

  const buttons = starter.locator("button");
  assert(await buttons.count() === 5, "Expected 5 starter CTAs");

  const promotion = starter.locator('[data-promotion-cta="true"]');
  assert(await promotion.count() === 1, "Promotion starter CTA missing");
  const label = (await promotion.innerText()).trim();
  assert(label.includes("Khuyến mãi"), `Unexpected promotion CTA label: ${label}`);

  await promotion.click();
  await page.waitForFunction(() => {
    const user = document.querySelector('#chat-messages [data-message-sender="user"]');
    return !!user && /khuyến mãi/i.test(user.textContent || "");
  });

  await page.waitForTimeout(100);
  assert(capturedChat && typeof capturedChat === "object", "Promotion CTA did not submit chat request");
  const message = String(capturedChat.message || "");
  assert(
    message === "Cho tôi xem các chương trình khuyến mãi hiện tại của ESC và các điều kiện quan trọng.",
    `Unexpected promotion prompt: ${message}`,
  );
  assert(await page.locator('[data-promotion-cta="true"]').count() === 0, "Starter CTA should disappear after submit");

  console.log(
    "ESC_PUBLIC_CHATBOX_PROMOTION_QA=PASS source_sha=" +
      expectedSha +
      " starter_ctas=5 promotion_label=" +
      label,
  );
} finally {
  await browser.close();
}
