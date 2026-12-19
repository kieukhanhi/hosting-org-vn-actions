const base = "https://esc.vn";
const expectedSource = String(process.env.ESC_EXPECTED_SOURCE_SHA || "").trim();
if (!/^[0-9a-f]{40}$/.test(expectedSource)) throw new Error("ESC_EXPECTED_SOURCE_SHA missing or invalid");

function assert(value, message) {
  if (!value) throw new Error(message);
}

async function streamChat(sessionId, message, turnId) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120000);
  try {
    const response = await fetch(base + "/api/agent/chat-stream", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "accept": "text/event-stream",
        "cache-control": "no-cache",
      },
      body: JSON.stringify({ message, sessionId, turnId }),
      signal: controller.signal,
    });
    assert(response.ok, "chat-stream HTTP " + response.status);
    const text = await response.text();
    let done = null;
    for (const block of text.replace(/\r\n/g, "\n").split("\n\n")) {
      let event = "message";
      const data = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
      }
      if (!data.length) continue;
      let payload;
      try { payload = JSON.parse(data.join("\n")); } catch { continue; }
      if (event === "error") throw new Error("Agent SSE error: " + String(payload?.message || "unknown"));
      if (event === "done") done = payload;
    }
    assert(done && typeof done === "object", "chat-stream missing done event");
    const reply = String(done.reply || "").trim();
    assert(reply !== "", "chat-stream returned empty reply");
    return { reply, payload: done };
  } finally {
    clearTimeout(timer);
  }
}

const sessionId = "qa-promo-followup-" + Date.now() + "-" + Math.random().toString(36).slice(2, 10);
const firstQuestion = "Cho tôi xem các chương trình khuyến mãi hiện tại của ESC và các điều kiện quan trọng.";
const secondQuestion = "chi tiết về Đón Giáng Sinh – Rinh Quà Lung Linh";

try {
  const first = await streamChat(sessionId, firstQuestion, "promo-list-" + Date.now());
  assert(
    /Đón\s+Giáng\s+Sinh\s*[–—-]\s*Rinh\s+Quà\s+Lung\s+Linh/iu.test(first.reply),
    "First answer did not expose the target promotion. Reply: " + first.reply.slice(0, 700),
  );

  const second = await streamChat(sessionId, secondQuestion, "promo-detail-" + Date.now());
  assert(
    /Đón\s+Giáng\s+Sinh\s*[–—-]\s*Rinh\s+Quà\s+Lung\s+Linh/iu.test(second.reply),
    "Follow-up drifted away from the named promotion. Reply: " + second.reply.slice(0, 900),
  );
  const evidenceCount = [
    /SSL/iu.test(second.reply),
    /AP\.VN/iu.test(second.reply),
    /31\/12\/2026/iu.test(second.reply),
    /Hosting|Email/iu.test(second.reply),
  ].filter(Boolean).length;
  assert(evidenceCount >= 2, "Follow-up lacks concrete target-promotion evidence. Reply: " + second.reply.slice(0, 900));
  assert(
    !/dữ liệu hiện có chưa xác nhận chương trình\s*[“"']?Đón Giáng Sinh/iu.test(second.reply),
    "Follow-up still claims the known promotion is unconfirmed",
  );
  assert(!/Đón Ngựa Vàng 2026/iu.test(second.reply), "Follow-up still drifted to Đón Ngựa Vàng 2026");

  console.log(
    "ESC_AGENT_PROMOTION_FOLLOWUP_QA=PASS source_sha=" +
      expectedSource +
      " first_target=PASS second_target=PASS evidence=" +
      evidenceCount,
  );
} finally {
  try {
    await fetch(base + "/api/agent/history-clear?sessionId=" + encodeURIComponent(sessionId), {
      headers: { "cache-control": "no-cache" },
    });
    const historyRes = await fetch(base + "/api/agent/history?sessionId=" + encodeURIComponent(sessionId), {
      headers: { "cache-control": "no-cache" },
    });
    const history = historyRes.ok ? await historyRes.json() : null;
    assert(Array.isArray(history) && history.length === 0, "QA chat history cleanup failed");
    console.log("ESC_AGENT_PROMOTION_FOLLOWUP_CLEANUP=PASS residue=0");
  } catch (error) {
    console.error("ESC_AGENT_PROMOTION_FOLLOWUP_CLEANUP=FAIL", error);
    process.exitCode = 1;
  }
}
