import assert from "node:assert/strict";
import { writeFileSync, mkdirSync } from "node:fs";

const ROOT = "https://admin.esc.vn";
const IDS = [763,761,760,762,758,984,759,1353,1354,1355,1366,1367,1425,1368,777,778,772,773,947,774,769,752,945,953,944,951,948,950,756,954,952,949,955];
const clean = s => String(s ?? "").replace(/<br\s*\/?>/gi, " | ").replace(/<[^>]*>/g, " ").replace(/&nbsp;|&#160;/gi, " ").replace(/&amp;/gi, "&").replace(/\s+/g, " ").trim();
const data = { products: [], pages: [], tables: [] };
async function get(path) {
  const r = await fetch(ROOT + path, {signal: AbortSignal.timeout(25000), headers: {Accept:"application/json"}});
  if (!r.ok) throw new Error(path+" HTTP "+r.status);
  return r.json();
}
for (let offset=0;offset<IDS.length;offset+=5) {
  const batch=await Promise.all(IDS.slice(offset,offset+5).map(id=>get("/wp-json/wp/v2/product/"+id+"?_fields=id,slug,status,title,excerpt,content,acf,product_categories,featured_media_url,price,prices")));
  for (const p of batch) {
    assert.equal(p.status,"publish","Not published: "+p.id);
    const lang = typeof p.acf?.product_lang==="object"?p.acf.product_lang.value:p.acf?.product_lang;
    assert.equal(lang,"vi","Locale "+p.id);
    const row={id:p.id,slug:p.slug,title:clean(p.title?.rendered),excerpt:clean(p.excerpt?.rendered),description:clean(p.content?.rendered).slice(0,500),categories:(p.product_categories||[]).map(x=>({id:x.id,name:x.name,slug:x.slug})),price:p.price,member:p.acf?.member_product_id || null,media:p.featured_media_url || null};
    data.products.push(row); console.log("SSL_SELECTOR_PRODUCT "+JSON.stringify({...row,description:undefined,media:row.media?"present":"absent"}));
  }
}
const pages = await get("/wp-json/wp/v2/pages?slug=chungchiso-ssl&_fields=id,slug,status,acf,content&per_page=10");
for (const p of pages) {const row={id:p.id,slug:p.slug,status:p.status,lang:typeof p.acf?.product_lang==="object"?p.acf.product_lang.value:p.acf?.product_lang,action:p.acf?.action,key:p.acf?.key,shortcodes:[...(p.content?.rendered||"").matchAll(/\[table id=([^\s\]]+)\s*\/\]/g)].map(x=>x[1]),excerpt:clean(p.content?.rendered).slice(0,600)};data.pages.push(row);console.log("SSL_SELECTOR_PAGE "+JSON.stringify(row));}
const tables=await get("/wp-json/tablepress/v1/tables/prefix/tongquanssl?per_page=30");
for(const t of tables){const row={id:t.id,meta:t.meta,fields:t.fields,items:t.items};data.tables.push(row);console.log("SSL_SELECTOR_TABLE "+JSON.stringify(row).slice(0,3500));}
mkdirSync("ssl-selector-inventory",{recursive:true});
writeFileSync("ssl-selector-inventory/source.json",JSON.stringify(data,null,2));
console.log("SSL_SELECTOR_INVENTORY_PASS "+JSON.stringify({products:data.products.length,pages:data.pages.length,tables:data.tables.length,withExcerpt:data.products.filter(x=>x.excerpt).length,cmsWrites:0}));
assert.equal(data.products.length,33);assert.ok(data.pages.length>=1,"Overview page missing");
