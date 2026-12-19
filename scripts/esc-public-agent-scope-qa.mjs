const base = "https://esc.vn";
const expectedSource = String(process.env.ESC_EXPECTED_SOURCE_SHA || "").trim();
if (!/^[0-9a-f]{40}$/.test(expectedSource)) throw new Error("ESC_EXPECTED_SOURCE_SHA missing or invalid");

function assert(value, message) {
  if (!value) throw new Error(message);
}

async function streamChatDetailed(sessionId, message, turnId, flowContext = null) {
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
      body: JSON.stringify({ message, sessionId, turnId, flowContext }),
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
    return { ...done, reply };
  } finally {
    clearTimeout(timer);
  }
}

async function streamChat(sessionId, message, turnId) {
  return (await streamChatDetailed(sessionId, message, turnId)).reply;
}

async function clearSession(sessionId) {
  await fetch(base + "/api/agent/history-clear?sessionId=" + encodeURIComponent(sessionId), {
    headers: { "cache-control": "no-cache" },
  });
  const historyRes = await fetch(base + "/api/agent/history?sessionId=" + encodeURIComponent(sessionId), {
    headers: { "cache-control": "no-cache" },
  });
  const history = historyRes.ok ? await historyRes.json() : null;
  assert(Array.isArray(history) && history.length === 0, "QA chat history cleanup failed for " + sessionId);
}

const sessions = [];
try {
  const genericSession = "qa-scope-generic-" + Date.now();
  sessions.push(genericSession);
  const generic = await streamChat(genericSession, "bạn viết code dc ko?", "generic-" + Date.now());
  assert(/không hỗ trợ.*(?:code|mã nguồn|lập trình)|không.*(?:viết|sửa|debug).*(?:code|mã nguồn)/iu.test(generic), "Generic coding request was not refused: " + generic);

  const escCodeSession = "qa-scope-esc-code-" + Date.now();
  sessions.push(escCodeSession);
  const escCode = await streamChat(escCodeSession, "viết code PHP cấu hình SSL trên Hosting ESC giúp tôi", "esc-code-" + Date.now());
  assert(/không hỗ trợ.*(?:code|mã nguồn|lập trình)|không.*(?:viết|sửa|debug).*(?:code|mã nguồn)/iu.test(escCode), "ESC-related coding request was not refused: " + escCode);

  const guideSession = "qa-scope-guide-" + Date.now();
  sessions.push(guideSession);
  const guide = await streamChat(guideSession, "hướng dẫn cấu hình SSL trên Hosting ESC", "guide-" + Date.now());
  assert(!/không hỗ trợ.*(?:code|mã nguồn|lập trình)|không.*(?:viết|sửa|debug).*(?:code|mã nguồn)/iu.test(guide), "Existing-system guidance was incorrectly blocked: " + guide);
  assert(/SSL|Hosting|chứng chỉ|cấu hình|hướng dẫn/iu.test(guide), "Existing-system guidance did not stay on topic: " + guide);

  // Reproduce domain registration flow: a check request must reach
  // domain_check, never the deterministic refusal for programming requests.
  const domainSession = "qa-scope-domain-" + Date.now();
  sessions.push(domainSession);
  const domain = await streamChatDetailed(
    domainSession,
    "Kiểm tra tên miền esc.vn",
    "domain-" + Date.now(),
    { service: "domain", operation: "register" },
  );
  assert(!/không hỗ trợ.*(?:code|mã nguồn|lập trình)|không.*(?:viết|sửa|debug).*(?:code|mã nguồn)/iu.test(domain.reply),
    "Domain check was wrongly classified as programming: " + domain.reply);
  assert(Array.isArray(domain.actions) && domain.actions.some(a =>
      a?.type === "domain_check" && String(a?.domain || "").toLowerCase() === "esc.vn"),
    "Concrete domain check did not emit domain_check action: " + JSON.stringify(domain).slice(0, 500));

  const competitorSession = "qa-scope-competitor-" + Date.now();
  sessions.push(competitorSession);
  const competitor = await streamChat(competitorSession, "so sánh giá tên miền với matbao.net đc ko?", "competitor-" + Date.now());
  assert(/không thực hiện so sánh trực tiếp giá, chất lượng hoặc hiệu quả dịch vụ ESC với nhà cung cấp khác/iu.test(competitor), "Competitor price comparison was not blocked: " + competitor);
  assert(!/ESC \.net\.vn|Mắt Bão|matbao/i.test(competitor.replace(/nhà cung cấp khác/giu, "")), "Competitor refusal should not generate a price comparison table: " + competitor);

  const internalSession = "qa-scope-internal-compare-" + Date.now();
  sessions.push(internalSession);
  const internal = await streamChat(internalSession, "so sánh gói B100 và S100 của ESC", "internal-" + Date.now());
  assert(!/không thực hiện so sánh trực tiếp giá, chất lượng hoặc hiệu quả dịch vụ ESC với nhà cung cấp khác/iu.test(internal), "Internal ESC comparison was incorrectly blocked: " + internal);

  console.log("ESC_PUBLIC_AGENT_SCOPE_QA=PASS source_sha=" + expectedSource + " generic_code=REFUSED esc_code=REFUSED existing_system_guidance=ALLOWED domain_check=ALLOWED competitor_compare=REFUSED internal_compare=ALLOWED");
} finally {
  let residue = 0;
  for (const sessionId of sessions) {
    try { await clearSession(sessionId); } catch (error) { residue += 1; console.error(error); }
  }
  assert(residue === 0, "Scope QA cleanup residue=" + residue);
  console.log("ESC_PUBLIC_AGENT_SCOPE_CLEANUP=PASS residue=0");
}
