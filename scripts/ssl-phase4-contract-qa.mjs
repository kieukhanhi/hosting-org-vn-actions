// ESC SSL Phase 4 — independent read-only REST → Astro public parity QA.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const ADMIN = "https://admin.esc.vn";
const SITE = "https://esc.vn";
const OUTPUT = "ssl-phase4-contract-evidence";
const MODE = process.argv[2] || "all";
assert.ok(["all", "source"].includes(MODE), "Unsupported mode");
const TABLES = new Map([
  ["geotrust_00", 7], ["sectigo_00", 12], ["digicert_00", 7], ["globalsign_00", 7],
  ["dvssl_00", 3], ["dvssl_01", 7], ["ovssl_00", 3], ["ovssl_01", 5],
  ["evssl_00", 3], ["evssl_01", 6],
]);
const PAGES = new Map([
  ["/chung-chi-so-geotrust", ["geotrust_00"]],
  ["/chung-chi-so-sectigo", ["sectigo_00"]],
  ["/chung-chi-so-digicert-2", ["digicert_00"]],
  ["/chung-chi-so-globalsign", ["globalsign_00"]],
  ["/dvssl", ["dvssl_00", "dvssl_01"]],
  ["/ovssl", ["ovssl_00", "ovssl_01"]],
  ["/evssl", ["evssl_00", "evssl_01"]],
]);
const OVERVIEW = "/chungchiso-ssl";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clean = s => String(s ?? "").replace(/\s+/g, " ").trim();
const norm = s => clean(s).normalize("NFKC").toLocaleLowerCase("vi");
const entityDecode = s => String(s).replace(/&nbsp;|&#160;/gi, " ")
  .replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
  .replace(/&quot;/gi, '"').replace(/&#039;|&apos;/gi, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
const strip = html => clean(entityDecode(String(html ?? "").replace(/<[^>]*>/g, " ")));
const fragments = html => entityDecode(String(html ?? "")
  .replace(/<br\s*\/?\s*>/gi, "\n").replace(/<\/(?:p|li|div)>/gi, "\n")
  .replace(/<[^>]*>/g, " ")).split("\n").map(clean).filter(x => x.length >= 8);
const memberCode = value => /^[1-9]\d*$/.test(String(value ?? "").trim()) ? String(value).trim() : "";
const memberCatalog = JSON.parse(readFileSync("scripts/data/member-products.json", "utf8"));
const memberById = new Map(memberCatalog.map(x => [String(x.product_id), x]));
mkdirSync(OUTPUT, { recursive: true });
const findings = { faults: [], reviews: [], numbers: {}, pageChecks: [], details: [], sourceTables: [] };
function fail(where, reason, expected, actual) {
  findings.faults.push({ where, reason, expected, actual });
  console.log("SSL_CONTRACT_FAIL " + JSON.stringify({ where, reason, expected, actual }));
}
function review(where, reason, actual) {
  findings.reviews.push({ where, reason, actual });
  console.log("SSL_COMMERCIAL_REVIEW " + JSON.stringify({ where, reason, actual }));
}
const save = (name, obj) => writeFileSync(OUTPUT + "/" + name + ".json", JSON.stringify(obj, null, 2) + "\n");
async function api(path) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(ADMIN + path, {
        headers: { Accept: "application/json", "User-Agent": "ESC-SSL-Phase4-ReadOnly/1.0" },
        signal: AbortSignal.timeout(25000)
      });
      if (!response.ok) throw new Error(path + " HTTP " + response.status);
      return response.json();
    } catch (err) {
      if (attempt === 3) throw err;
      await sleep(attempt * 800);
    }
  }
}
async function gatherTables() {
  const tables = new Map();
  for (const prefix of ["geotrust", "sectigo", "digicert", "globalsign", "dvssl", "ovssl", "evssl"]) {
    const list = await api("/wp-json/tablepress/v1/tables/prefix/" + prefix + "?per_page=30");
    for (const t of list) if (TABLES.has(t.id)) {
      if (tables.has(t.id)) fail(t.id, "DUPLICATE_TABLE", "one", "duplicate");
      tables.set(t.id, t);
    }
  }
  const references = new Map();
  const uniqueIds = new Set();
  for (const [id, count] of TABLES) {
    const t = tables.get(id);
    if (!t) { fail(id, "TABLE_MISSING", "present", "missing"); continue; }
    if (t.meta?.api !== "Product") fail(id, "WRONG_SOURCE", "Product", t.meta?.api ?? null);
    if (!Array.isArray(t.items) || t.items.length !== count) fail(id, "CARD_COUNT", count, t.items?.length ?? null);
    const fields = (t.fields || []).map(f => f.key);
    for (const key of ["key", "api-title", "api-price1", "api-features"])
      if (!fields.includes(key)) fail(id, "FIELD_MISSING", key, fields);
    const seen = new Set();
    for (const [i, row] of (t.items || []).entries()) {
      const key = String(row.key ?? "").trim();
      if (!/^[1-9]\d*$/.test(key)) { fail(id, "INVALID_PRODUCT_REFERENCE", "positive numeric ID", key); continue; }
      if (seen.has(key)) fail(id, "DUPLICATE_REFERENCE", key, i);
      seen.add(key); uniqueIds.add(key);
      for (const [field, path] of Object.entries({
        "api-title": "itemName.vi", "api-price1": "itemPrice.vi", "api-features": "itemDescriptionShort.vi"
      })) {
        if (row[field] !== path) fail(id + "[" + i + "]", "WRONG_API_POINTER " + field, path, row[field] ?? null);
      }
      if (row.price1 !== undefined || row.features !== undefined || row.title !== undefined)
        fail(id + "[" + i + "]", "PRODUCT_FIELDS_DUPLICATED", "only api-* fields", Object.keys(row));
      const ref = references.get(id) || [];
      ref.push(key); references.set(id, ref);
    }
    findings.sourceTables.push({ id, count: t.items?.length ?? null, source: t.meta?.api ?? null, references: [...seen] });
  }
  const total = [...references.values()].reduce((n, arr) => n + arr.length, 0);
  if (total !== 60) fail("ESC_TABLE", "TOTAL_REFERENCES", 60, total);
  if (uniqueIds.size !== 33) fail("ESC_TABLE", "DISTINCT_PRODUCTS", 33, uniqueIds.size);
  findings.numbers.tableCount = tables.size;
  findings.numbers.references = total;
  findings.numbers.uniqueProducts = uniqueIds.size;
  return { tables, references, uniqueIds };
}
async function gatherProducts(uniqueIds) {
  const ids = [...uniqueIds];
  const products = new Map();
  for (let i = 0; i < ids.length; i += 5) {
    const batch = ids.slice(i, i + 5);
    const found = await Promise.allSettled(batch.map(id =>
      api("/wp-json/wp/v2/product/" + id + "?_fields=id,status,slug,title,price,prices,acf,excerpt,content,product_categories")
    ));
    for (let j = 0; j < batch.length; j++) {
      const id = batch[j], state = found[j];
      if (state.status !== "fulfilled") { fail(id, "SOURCE_PRODUCT_NOT_READABLE", "REST 200", String(state.reason).slice(0,150)); continue; }
      const p = state.value;
      products.set(id, p);
      if (String(p.id) !== id) fail(id, "SOURCE_ID_CHANGED", id, p.id);
      if (p.status !== "publish") fail(id, "SOURCE_NOT_PUBLISHED", "publish", p.status);
      const lang = typeof p.acf?.product_lang === "object" ? p.acf.product_lang?.value : p.acf?.product_lang;
      if (lang !== "vi") fail(id, "SOURCE_WRONG_LOCALE", "vi", lang);
      if (!clean(p.slug) || !strip(p.title?.rendered)) fail(id, "SOURCE_MISSING_IDENTITY", "slug/title present", p.slug);
      const currentPrice = Number(p.price);
      if (!Number.isFinite(currentPrice) || currentPrice <= 0) fail(id, "SOURCE_PRICE_INVALID", "positive WooCommerce price", p.price);
      if (Number(p.prices?.price_register_sale) !== currentPrice)
        review(id, "WOOCOMMERCE_PRICE_FIELDS_DIFFER", {current:p.price,register_sale:p.prices?.price_register_sale});
      if (strip(p.excerpt?.rendered).length < 12) fail(id, "SOURCE_EXCERPT_MISSING", "usable description", strip(p.excerpt?.rendered));
      if (strip(p.content?.rendered).length < 35) review(id, "DETAIL_CONTENT_TOO_SHORT", strip(p.content?.rendered));
      const mem = memberCode(p.acf?.member_product_id);
      if (mem && !memberById.has(mem)) fail(id, "MEMBER_ID_ABSENT_FROM_EXPORT", "member ID exists", mem);
      if (mem && !p.acf?.tld) review(id, "MISSING_ACF_TLD_MAPPING", mem);
      if (mem && p.acf?.tld && norm(memberById.get(mem)?.product_name) !== norm(p.acf.tld))
        review(id, "MEMBER_LABEL_TLD_MISMATCH", {member:memberById.get(mem)?.product_name,acf:p.acf.tld});
      if (!mem) review(id, "MISSING_MEMBER_PRODUCT_ID", p.slug);
    }
  }
  const p = slug => [...products.values()].find(x => x.slug === slug);
  const priority=[
    ["geotrust-true-businessid", /OV|tên miền và tổ chức/i, /1/],
    ["geotrust-true-businessid-wildcard", /OV|tên miền và tổ chức/i, /tên miền phụ cùng một cấp/i],
    ["geotrust-rapidssl-wildcard", /tên miền/i, /tên miền phụ cùng một cấp/i],
    ["sectigo-positivessl-multi-domain-dv", /tên miền/i, /Số domain được bảo mật:\s*3/i],
    ["sectigo-multi-domain-ssl-ov", /tổ chức|doanh nghiệp/i, /Số domain được bảo mật:\s*3/i],
  ];
  for (const [slug, validated, scope] of priority) {
    const item = p(slug);
    if (!item) { fail(slug, "PRIORITY_PRODUCT_MISSING", "published", null); continue; }
    const excerpt=strip(item.excerpt?.rendered);
    if (!validated.test(excerpt)) fail(slug, "VALIDATION_REGRESSION", String(validated), excerpt);
    if (!scope.test(excerpt)) fail(slug, "DOMAIN_SCOPE_REGRESSION", String(scope), excerpt);
  }
  const ov=p("sectigo-multi-domain-ssl-ov");
  if (ov && !/Tên miền bổ sung \(SAN\)/i.test(strip(ov.content?.rendered))) 
    fail(ov.slug, "SAN_DISCLOSURE_REMOVED", "Existing contact-to-confirm-SAN note", strip(ov.content?.rendered));
  findings.numbers.wpProducts = products.size;
  findings.numbers.memberReady = [...products.values()].filter(x => !!memberCode(x.acf?.member_product_id)).length;
  return products;
}
async function publicQa(references, products) {
  const browser=await chromium.launch({headless:true});
  let detailCount = 0, cardCount = 0;
  try {
    for (const width of [1366, 390]) {
      const context=await browser.newContext({viewport:{width,height:900}});
      const page=await context.newPage();
      try {
        for (const [route, tableIds] of PAGES) {
          const response=await page.goto(SITE+route,{waitUntil:"domcontentloaded",timeout:45000});
          if (response?.status() !== 200) { fail(route, "CATEGORY_HTTP_STATUS", 200, response?.status()); continue; }
          const expected=tableIds.flatMap(id => references.get(id) || []).sort();
          const cards=await page.locator("[data-esc-ssl-product-id]").evaluateAll(els =>
            els.map(el => {
              const a=el.querySelector("a[data-nav-link]");
              const price=el.querySelector(".text-signal-red");
              const h3=el.querySelector("h3");
              return {id:el.getAttribute("data-esc-ssl-product-id"),
                title:h3?.textContent?.replace(/\s+/g," ").trim()||"",
                price:price?.textContent?.trim()||"",
                link:a?.getAttribute("href")||"",
                memberId:a?.getAttribute("data-esc-member-id")||"",
                memberType:a?.getAttribute("data-esc-member-type")||"",
                buyNow:a?.hasAttribute("data-esc-buy-now")||false,
                cta:a?.textContent?.replace(/\s+/g," ").trim()||"",
                visibleText:el.innerText?.replace(/\s+/g," ").trim()||"",
                images:[...el.querySelectorAll("img")].map(img=>({src:img.currentSrc||img.src,broken:img.complete&&img.naturalWidth===0}))
              };
            })
          );
          const actual=cards.map(x=>x.id).sort();
          if (JSON.stringify(actual)!==JSON.stringify(expected)) fail(route+"@"+width,"PRODUCT_REFERENCE_PARITY",expected,actual);
          for (const card of cards) {
            const wp=products.get(card.id);
            if (!wp) { fail(route+"@"+width,"UNEXPECTED_PRODUCT", "known WordPress ID",card.id); continue; }
            const where=route+"@"+width+"#"+card.id;
            const expectedName=strip(wp.title?.rendered);
            if (norm(card.title)!==norm(expectedName)) fail(where,"TITLE_PARITY",expectedName,card.title);
            const expectedPrice=Number(wp.price);
            const renderedPrice=Number(String(card.price).replace(/[^\d]/g,""));
            if (renderedPrice!==expectedPrice) fail(where,"PRICE_PARITY",expectedPrice,renderedPrice);
            const expectedHref="/san-pham/"+wp.slug;
            if (card.link!==expectedHref) fail(where,"PRODUCT_HREF",expectedHref,card.link);
            const expectedMember=memberCode(wp.acf?.member_product_id);
            if (card.memberId!==expectedMember) fail(where,"MEMBER_ID_PARITY",expectedMember,card.memberId);
            if (card.memberType!=="ssl") fail(where,"MEMBER_SERVICE_TYPE","ssl",card.memberType);
            if (card.buyNow!==Boolean(expectedMember)) fail(where,"CART_LINK_STATE",Boolean(expectedMember),card.buyNow);
            if (!expectedMember && !/Tư vấn|Enquire/.test(card.cta)) fail(where,"CONSULTATION_TEXT","Xem chi tiết / Tư vấn",card.cta);
            for (const img of card.images) if (img.broken) review(where,"BROKEN_VISIBLE_IMAGE",img.src);
            // Extract independently from the WordPress excerpt, not from Astro's feature parser.
            const part=fragments(wp.excerpt?.rendered).filter(x=>x.length>=12);
            const missing=part.filter(x=>!norm(card.visibleText).includes(norm(x)));
            if (missing.length) review(where,"EXCERPT_SEGMENTS_NOT_VISIBLE",missing);
            cardCount++;
          }
          const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+3);
          if (overflow) review(route+"@"+width,"HORIZONTAL_OVERFLOW",true);
          const info={route,width,expected:expected.length,found:cards.length,overflow};
          findings.pageChecks.push(info);
          console.log("SSL_CATEGORY_QA "+JSON.stringify(info));
          if (tableIds.some(id=>id==="sectigo_00"||id==="digicert_00") || route==="/dvssl") {
            await page.screenshot({path:OUTPUT+"/"+route.slice(1)+"-"+width+".png",fullPage:true,timeout:25000});
          }
        }
        const response=await page.goto(SITE+OVERVIEW,{waitUntil:"domcontentloaded",timeout:45000});
        if (response?.status()!==200) fail(OVERVIEW+"@"+width,"OVERVIEW_HTTP_STATUS",200,response?.status());
        const targets=width===1366?[...products.values()]:[...products.values()].filter(p=>
          ["sectigo-positivessl-multi-domain-ev","sectigo-multi-domain-ssl-ov","geotrust-true-businessid","digicert-secure-site","globalsign-dv-ssl"].includes(p.slug));
        for (const wp of targets) {
          const url="/san-pham/"+wp.slug;
          const resp=await page.goto(SITE+url,{waitUntil:"domcontentloaded",timeout:45000});
          if (resp?.status()!==200) {fail(url+"@"+width,"DETAIL_HTTP_STATUS",200,resp?.status());continue;}
          const info=await page.evaluate(()=>{
            const w=document.querySelector("#data-content-wrapper");
            const price=w?.querySelector("h3.text-signal-red");
            const d=w?.querySelector(".prose.prose-lg");
            const contact=[...document.querySelectorAll("a")].find(a=>/Liên hệ tư vấn|Contact for advice/i.test(a.innerText));
            return {
              member:w?.getAttribute("data-member-product-id")||"",
              type:w?.getAttribute("data-member-service-type")||"",
              name:w?.getAttribute("data-product-name")||"",
              price:price?.textContent?.trim()||"",
              content:d?.innerText?.replace(/\s+/g," ").trim()||"",
              button:!!document.querySelector("#main-action-btn"),
              contact:contact?.getAttribute("href")||"",
              overflow:document.documentElement.scrollWidth>innerWidth+3
            };
          });
          const where=url+"@"+width,mem=memberCode(wp.acf?.member_product_id);
          if (info.member!==mem) fail(where,"DETAIL_MEMBER_ID",mem,info.member);
          if (info.type!=="ssl") fail(where,"DETAIL_MEMBER_TYPE","ssl",info.type);
          if (norm(info.name)!==norm(strip(wp.title?.rendered))) fail(where,"DETAIL_NAME",strip(wp.title?.rendered),info.name);
          const expectedPrice=Number(wp.prices?.price_register_sale);
          const actualPrice=Number(info.price.replace(/[^\d]/g,""));
          if (actualPrice!==expectedPrice) fail(where,"DETAIL_PRICE_PARITY",expectedPrice,actualPrice);
          if (!info.content || info.content.length < 20) fail(where,"DETAIL_CONTENT_MISSING","substantive product detail",info.content);
          const sourceContent=strip(wp.content?.rendered);
          if (sourceContent && !norm(info.content).includes(norm(sourceContent.slice(0,Math.min(25,sourceContent.length)))))
            review(where,"DETAIL_CONTENT_START_DIFFERS",sourceContent.slice(0,80));
          if (!mem && (info.button || !info.contact.includes("/lien-he"))) 
            fail(where,"UNMAPPED_DETAIL_ORDER_NOT_DISABLED","consultation link, no add-to-cart",info);
          if (mem && !info.button) fail(where,"MAPPED_DETAIL_ORDER_MISSING","order button",info.button);
          if (info.overflow) review(where,"HORIZONTAL_OVERFLOW",true);
          findings.details.push({route:url,width,price:actualPrice,memberId:mem,button:info.button,contact:info.contact});
          detailCount++;
          if (["sectigo-positivessl-multi-domain-ev","sectigo-multi-domain-ssl-ov"].includes(wp.slug))
            await page.screenshot({path:OUTPUT+"/detail-"+wp.slug+"-"+width+".png",fullPage:true,timeout:25000});
        }
      }finally{await context.close();}
    }
  }finally{await browser.close();}
  findings.numbers.cardsVerified=cardCount;
  findings.numbers.detailPagesVerified=detailCount;
}
let finished = false;
try {
  const {references,uniqueIds}=await gatherTables();
  const products=await gatherProducts(uniqueIds);
  if (MODE==="all") await publicQa(references,products);
  findings.numbers.cmsWrites=0;findings.numbers.cartMutations=0;findings.numbers.ordersCreated=0;
  findings.numbers.faults=findings.faults.length;findings.numbers.reviews=findings.reviews.length;
  save("summary",findings);
  console.log("SSL_SOURCE_CONTRACT_SUMMARY "+JSON.stringify(findings.numbers));
  if (findings.faults.length) throw new Error("SSL_SOURCE_CONTRACT_FAIL faults="+findings.faults.length+" see summary.json");
  console.log("SSL_PHASE4_CONTRACT_PASS "+JSON.stringify({mode:MODE,...findings.numbers}));
  finished=true;
}finally {
  if(!finished){save("incomplete",findings);console.log("SSL_QA_INCOMPLETE_CHECK_ARTIFACT");}
}
