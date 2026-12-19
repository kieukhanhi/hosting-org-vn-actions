// ESC SSL source contract preflight — read-only, public REST.
const host = 'https://admin.esc.vn';
const tableIds = ['geotrust_00','sectigo_00','digicert_00','globalsign_00','dvssl_00','dvssl_01','ovssl_00','ovssl_01','evssl_00','evssl_01'];
const prefixes = [...new Set(tableIds.map(id => id.split('_')[0]))];
const records = [];
async function fetchJson(path) {
  const r = await fetch(host + path, {headers:{Accept:'application/json','User-Agent':'ESC-SSL-Contract-QA/1.0'},signal:AbortSignal.timeout(30000)});
  if (!r.ok) throw Error(path + ' HTTP ' + r.status);
  return r.json();
}
for (const prefix of prefixes) {
  const tables = await fetchJson('/wp-json/tablepress/v1/tables/prefix/' + prefix + '?per_page=30');
  for (const t of tables) {
    if (!tableIds.includes(t.id)) continue;
    const meta = {id:t.id,source:t.meta?.api,fields:t.fields?.map(f=>({key:f.key,label:f.label})),items:t.items?.map((item,i)=>({i,keys:Object.keys(item),key:item.key,apiTitle:item['api-title'],apiPrice:item['api-price1'],apiFeatures:item['api-features'],tld:item.tld,hot:item.hot,sub:item.sub}))};
    records.push(meta);
    console.log('SSL_SOURCE_TABLE ' + JSON.stringify(meta));
  }
}
const found = new Set(records.map(r => r.id));
if (found.size !== tableIds.length) throw Error('Missing table IDs: '+tableIds.filter(id=>!found.has(id)));
console.log('SSL_SOURCE_INVENTORY_PASS tables='+records.length+' rows='+records.reduce((n,t)=>n+t.items.length,0)+' CMS_WRITES=0');
