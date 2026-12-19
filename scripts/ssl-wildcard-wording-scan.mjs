import assert from 'node:assert/strict';
const base='https://admin.esc.vn/wp-json/wp/v2';
const phrase='tên miền phụ cùng một cấp (*.example.com, không gồm a.b.example.com; tên miền gốc khi có SAN)';
const productIds=[763,761,760,762,758,984,759,1353,1354,1355,1366,1367,1425,1368,777,778,772,773,947,774,769,752,945,953,944,951,948,950,756,954,952,949,955];
const pageIds=[47118,47150,47154,47126];
async function read(type,id){
 const r=await fetch(base+'/'+type+'/'+id+'?_fields=id,slug,status,content,excerpt,acf',{signal:AbortSignal.timeout(26000)});
 assert.equal(r.status,200,'GET '+type+'/'+id+' '+r.status);
 const x=await r.json();
 assert.equal(Number(x.id),id);
 assert.equal(x.status,'publish');
 const lang=typeof x.acf?.product_lang==='object'?x.acf.product_lang?.value:x.acf?.product_lang;
 assert.equal(lang,'vi','Locale '+type+'/'+id);
 const hits={};
 for(const f of ['content','excerpt']){
  const s=x[f]?.rendered||'';
  const count=s.split(phrase).length-1;
  if(count)hits[f]=count;
 }
 return {type,id,slug:x.slug,hits};
}
const rows=[];
for(const [type,ids] of [['product',productIds],['pages',pageIds]]){
 for(let i=0;i<ids.length;i+=5)rows.push(...await Promise.all(ids.slice(i,i+5).map(id=>read(type,id))));
}
const matched=rows.filter(x=>Object.keys(x.hits).length);
matched.forEach(x=>console.log('WILDCARD_WORDING_FOUND '+JSON.stringify(x)));
const occurrences=matched.reduce((s,x)=>s+Object.values(x.hits).reduce((a,b)=>a+b,0),0);
console.log('WILDCARD_WORDING_SCAN_PASS '+JSON.stringify({phrase,productRecords:productIds.length,pageRecords:pageIds.length,matched:matched.length,occurrences,writeScope:matched.map(x=>({type:x.type,id:x.id,fields:Object.keys(x.hits)})),cmsWrites:0}));
assert.ok(occurrences>0,'No matching content — stop without changes');
