import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const origin = 'https://admin.esc.vn';
const targets = ['133200', '133300', '133400'];
const browser = await chromium.launch();
const page = await browser.newPage();
try {
  await page.goto(origin + '/wp-admin/', {waitUntil: 'domcontentloaded'});
  assert.equal(new URL(page.url()).origin, origin);
  if (await page.locator('#user_login').isVisible()) {
    const challenge = page.locator('input[name*="captcha" i], input[id*="captcha" i], iframe[src*="captcha" i], #loginform input[type=number]');
    assert(!(await challenge.count()), 'Interactive login verification required');
    assert(process.env.WP_ADMIN_USERNAME && process.env.WP_ADMIN_PASSWORD, 'WordPress sign-in unavailable');
    const action = await page.locator('#loginform').getAttribute('action');
    assert.equal(new URL(action || page.url(), page.url()).origin, origin);
    await page.locator('#user_login').fill(process.env.WP_ADMIN_USERNAME);
    await page.locator('#user_pass').fill(process.env.WP_ADMIN_PASSWORD);
    await Promise.all([page.waitForNavigation({waitUntil: 'domcontentloaded'}), page.locator('#wp-submit').click()]);
  }
  assert.equal(new URL(page.url()).origin, origin);
  assert(new URL(page.url()).pathname.startsWith('/wp-admin/'), 'WordPress sign-in incomplete');
  const nonce = await page.evaluate(async () => (await (await fetch('/wp-admin/admin-ajax.php?action=rest-nonce', {redirect:'error'})).text()).trim());
  assert(/^[a-f0-9]{10}$/i.test(nonce), 'Authenticated WP REST unavailable');

  const wp = '/wp-json/wp/v2/product';
  const wc = '/wp-json/wc/v3/products';
  const prefix = '/wp-json/tablepress/v1/tables/prefix/vibehost?per_page=100';
  const tablePath = id => '/wp-json/tablepress/v1/table/' + encodeURIComponent(id);
  const tableId = 'vibehost_00';

  async function api(path, data, missing = false) {
    const options = { headers: { 'X-WP-Nonce': nonce }, maxRedirects: 0, timeout: 60000 };
    const response = data === undefined
      ? await page.request.get(origin + path, options)
      : await page.request.post(origin + path, { ...options, data });
    const body = await response.json().catch(() => null);
    if (missing && response.status() === 404) return null;
    assert(response.ok() && body !== null, path.split('?')[0] + ' HTTP ' + response.status() + ' ' + String(body?.code || ''));
    return body;
  }

  async function catalog() {
    const records = [];
    for (const status of ['any', 'trash']) {
      let pages = 1;
      let count = 0;
      for (let number = 1; number <= pages; number++) {
        const query = new URLSearchParams({
          context:'edit', status, page:String(number), per_page:'50', orderby:'id', order:'asc',
          _fields:'id,status,slug,title,acf.member_product_id,acf.tld'
        });
        const response = await page.request.get(origin + wp + '?' + query, {headers:{'X-WP-Nonce':nonce},maxRedirects:0});
        assert.equal(response.status(), 200, 'Product inventory HTTP ' + response.status());
        const headers = response.headers();
        assert(headers['x-wp-total'] && headers['x-wp-totalpages']);
        pages = Number(headers['x-wp-totalpages']);
        assert(Number.isInteger(pages) && pages >= 0 && pages <= 200);
        const batch = await response.json();
        assert(Array.isArray(batch));
        records.push(...batch);
        count += batch.length;
        if(number >= pages) assert.equal(count, Number(headers['x-wp-total']));
      }
    }
    assert.equal(new Set(records.map(p=>p.id)).size,records.length);
    assert(records.some(p=>p.acf?.member_product_id), 'Member mapping missing from inventory');
    return records;
  }
  const records = await catalog();
  const tables = await api(prefix);
  const refs = await Promise.all([810,779,944].map(async id => {
    const product = await api(wp + '/' + id + '?context=edit');
    const data = await api(wc + '/' + id + '?context=edit');
    return {id, title:data.name, type:data.type, categories:data.categories, unit:product.acf?.unit,
      currency:product.acf?.currency, lang:product.acf?.product_lang, tld:product.acf?.tld,
      tax_status:data.tax_status, tax_class:data.tax_class};
  }));
  const categories = await api(wc + '/categories?search=hosting&per_page=100');
  const sampleTable = await api(tablePath('dnsshield_00'));
  assert.equal(sampleTable.meta.api, 'Product');
  console.log('PREFLIGHT ' + JSON.stringify({refs, hostingCategories:categories.map(({id,slug,parent})=>({id,slug,parent})),
    tables:tables.map(t=>t.id), productMatches:records.filter(p=>targets.includes(String(p.acf?.member_product_id||'')) ||
      /vibe[\s_-]*host/i.test([p.slug,p.title?.rendered,p.acf?.tld].join(' '))).map(p=>({id:p.id,status:p.status,slug:p.slug})),
    refFields:sampleTable.fields.map(f=>f.key)}));

  const fields = ['key', 'api-title', 'api-price1', 'api-features', 'hot'];
  const labels = ['WooCommerce Product ID', 'Tên sản phẩm', 'Giá kỳ 12 tháng', 'Thông số gói', 'Nổi bật'];
  const tableName = 'ESC Vibe Host';
  const tableDescription = 'Ba gói Vibe Host của ESC, tham chiếu sản phẩm WooCommerce.';
  const formUrl = action => origin + '/wp-admin/admin.php?page=tablepress&action=' + action;

  function checkRows(table, id, data) {
    assert.equal(table.id, id);
    assert.deepEqual(table.fields.map(field=>field.key), fields);
    assert.deepEqual(table.items.map(item=>fields.map(key=>String(item[key] ?? ''))), data.slice(2));
  }

  async function editToken(id) {
    const response = await page.request.get(formUrl('edit') + '&table_id=' + encodeURIComponent(id));
    assert.equal(response.status(), 200);
    const html = await response.text();
    const identity = html.match(/tp\.table\s*=\s*\{\s*id:\s*'([^']+)'/);
    const token = html.match(/tp\.nonces\s*=\s*\{\s*edit_table:\s*'([A-Za-z0-9]+)'/);
    assert.equal(identity?.[1], id);
    assert(token, 'TablePress edit form unavailable');
    assert.match(html, /currentUserCanEditTableId:\s*true\b/);
    return token[1];
  }

  async function formToken(action) {
    await page.goto(formUrl(action), {waitUntil:'domcontentloaded'});
    assert.equal(new URL(page.url()).origin, origin);
    const token = await page.locator('input[name="_wpnonce"]').first().inputValue();
    assert(token.length > 4);
    return token;
  }

  async function nativeTable(data, existing) {
    let id = existing?.id;
    if (!existing) {
      const desired = {id:tableId, name:tableName, description:tableDescription, data, options:{
        table_head:true, table_foot:false, alternating_row_colors:false, row_hover:false,
        print_name:false, print_description:false, use_datatables:false
      }};
      const response = await page.request.post(origin + '/wp-admin/admin-post.php', {form:{
        action:'tablepress_import', _wpnonce:await formToken('import'), 'import[source]':'form-field',
        'import[form-field]':JSON.stringify(desired), 'import[type]':'add', 'import[existing_table]':''
      },timeout:90000});
      assert.equal(response.status(),200);
      const url = new URL(response.url());
      assert.equal(url.origin, origin);
      assert.equal(url.searchParams.get('message'), 'success_import');
      id = url.searchParams.get('table_id');
      assert.match(id||'', /^[a-z0-9_-]+$/i);
      console.log('VIBE_TABLE_IMPORTED ' + id);
    }
    const current = await api(tablePath(id));
    checkRows(current,id,data);
    if(id === tableId && current.meta?.api === 'Product') return;

    if(id !== tableId) assert.equal(await api(tablePath(tableId),undefined,true),null,'Another table occupies requested ID');
    const editNonce = await editToken(id);
    const exported = await page.request.post(origin + '/wp-admin/admin-post.php',{form:{
      action:'tablepress_export', _wpnonce:await formToken('export'), 'export[tables_list]':id,
      'export[format]':'json', 'export[csv_delimiter]':',', 'export[zip_file]':'false'
    }});
    assert.equal(exported.status(),200);
    const raw = await exported.json();
    assert.equal(raw.id,id);
    assert.deepEqual(raw.data,data);
    assert.equal(raw.name,tableName);
    assert(raw.options && raw.visibility);
    const saved = await page.request.post(origin + '/wp-admin/admin-ajax.php',{form:{
      action:'tablepress_save_table', _ajax_nonce:editNonce, 'tablepress[id]':id, 'tablepress[new_id]':tableId,
      'tablepress[name]':tableName, 'tablepress[description]':tableDescription, 'tablepress[data]':JSON.stringify(data),
      'tablepress[options]':JSON.stringify(raw.options), 'tablepress[visibility]':JSON.stringify(raw.visibility),
      'tablepress[number][rows]':String(data.length), 'tablepress[number][columns]':String(fields.length),
      custom_api:'Product', custom_image:'', custom_cols:'3', custom_rows:''
    }});
    assert.equal(saved.status(),200);
    const result = await saved.json();
    assert.equal(result.success,true,'TablePress save rejected');
    assert.equal(result.table_id,tableId);
    if(id!==tableId) assert.equal(await api(tablePath(id),undefined,true),null,'Import alias still exists');
  }

  const plans = [
    {label:'Starter', member:'133200', annual:708000, apps:2, cpu:1, ram:'1.024', disk:1, ai:5, intro:'Cho dự án nhỏ và website đầu tiên.'},
    {label:'Standard', member:'133300', annual:1428000, apps:5, cpu:2, ram:'4.096', disk:10, ai:10, intro:'Thêm không gian cho nhiều ứng dụng.'},
    {label:'Pro', member:'133400', annual:2388000, apps:10, cpu:4, ram:'8.192', disk:20, ai:20, intro:'Cho nhiều ứng dụng và nhu cầu lớn hơn.'}
  ];
  const hostingRef = refs.find(reference=>reference.id===810);
  const hosting = categories.find(category=>category.slug==='hosting' && !category.parent);
  assert.equal(hosting?.id,76,'Member cart Hosting category unavailable');
  assert.equal(hostingRef.unit?.label,'Năm');
  assert.equal(hostingRef.currency?.label,'VNĐ');
  assert.equal(hostingRef.lang?.value,'vi');
  const val = x => String(x?.value ?? x ?? '').trim();
  function planInfo(plan) {
    const name='Vibe Host ' + plan.label, slug='vibe-host-' + plan.label.toLowerCase();
    const features=[plan.apps+' ứng dụng',plan.cpu+' CPU','RAM '+plan.ram+' MB','Lưu trữ '+plan.disk+' GB',plan.ai+' lượt AI/tháng'];
    const short=features.map(feature=>'<p>'+feature+'</p>').join('\n');
    const link='https://member.esc.vn/domain/hostsearch.php?product_id='+plan.member;
    const description='<p>'+plan.intro+'</p>\n<p>Giá theo kỳ 12 tháng, chưa bao gồm VAT. CPU, RAM và lưu trữ là tổng hạn mức của cả gói.</p>\n<p><a href="'+link+'">Đăng ký '+name+'</a></p>';
    const acf={product_lang:hostingRef.lang.value, unit:hostingRef.unit.value, currency:hostingRef.currency.value,
      tld:'VibeHost'+plan.label, member_product_id:plan.member};
    return {...plan,name,slug,features,short,link,description,acf};
  }

  const desiredPlans = plans.map(planInfo);
  function identify(rows, plan) {
    const compact = text => String(text??'').toLowerCase().replace(/[\s_-]+/g,'');
    const expectedName = compact(plan.name);
    const hits = rows.filter(item => val(item.acf?.member_product_id)===plan.member ||
      [item.slug,item.title?.rendered,item.acf?.tld].some(text=>compact(text).includes(expectedName)));
    assert(hits.length<=1,'Conflicting matches for '+plan.name);
    if(hits.length) {
      const record = hits[0];
      assert.equal(record.slug,plan.slug,'Conflicting slug for '+plan.name);
      assert.equal(record.title.rendered,plan.name);
      assert(['draft','publish'].includes(record.status),'Incompatible product status for '+plan.name);
      assert(!val(record.acf?.member_product_id) || val(record.acf.member_product_id)===plan.member,'Conflicting Member ID');
    }
    return hits[0];
  }

  function checkWoo(product, plan) {
    assert.equal(product.name,plan.name);
    assert.equal(product.slug,plan.slug);
    assert.equal(product.type,'simple');
    assert.equal(product.virtual,true);
    assert(['draft','publish'].includes(product.status));
    assert.equal(Number(product.regular_price),plan.annual);
    assert.equal(Number(product.price),plan.annual);
    assert.equal(String(product.sale_price||''),'');
    assert.deepEqual(product.categories.map(c=>c.id),[hosting.id]);
    assert.equal(product.tax_status,hostingRef.tax_status);
    assert.equal(product.tax_class,hostingRef.tax_class);
    assert(product.description.includes(plan.link),'Registration link mismatch');
    for(const text of plan.features) assert(product.short_description.includes(text),'Missing '+text);
  }

  const existingPlans = new Map();
  for (const plan of desiredPlans) {
    const record=identify(records,plan);
    if(record) {
      const existingWoo=await api(wc+'/'+record.id+'?context=edit');
      checkWoo(existingWoo,plan);
      existingPlans.set(plan.member,record.id);
    }
  }
  assert(Array.isArray(tables) && tables.length<=1,'Conflicting Vibe Host tables');
  const existingTable=tables[0];
  if(existingTable) {
    assert.equal(existingPlans.size,plans.length,'Unrelated table already exists');
    assert.equal(existingTable.id,tableId,'Unexpected Vibe Host table ID');
    const expected=desiredPlans.map(plan=>String(existingPlans.get(plan.member)));
    assert.deepEqual(existingTable.items.map(item=>String(item.key)),expected,'Conflicting table rows');
  }
  await editToken('dnsshield_00');
  await formToken('import');
  await formToken('export');

  const productRows=[];
  for (const plan of desiredPlans) {
    let id=existingPlans.get(plan.member);
    if(!id) {
      const product=await api(wc,{
        name:plan.name,slug:plan.slug,type:'simple',virtual:true,status:'draft',
        regular_price:String(plan.annual),categories:[{id:hosting.id}],
        description:plan.description,short_description:plan.short,
        tax_status:hostingRef.tax_status,tax_class:hostingRef.tax_class
      });
      id=product.id;
      assert(Number.isInteger(id) && id>0);
      console.log('VIBE_PRODUCT_CREATED '+JSON.stringify({id,member:plan.member}));
    }
    const details=wp+'/'+id+'?context=edit';
    const wcRecord=await api(wc+'/'+id+'?context=edit');
    checkWoo(wcRecord,plan);
    let cms=await api(details);
    assert(!val(cms.acf?.member_product_id) || val(cms.acf.member_product_id)===plan.member);
    const changes=Object.fromEntries(Object.entries(plan.acf).filter(([key,value])=>val(cms.acf?.[key])!==value));
    if(Object.keys(changes).length) {
      assert.equal(wcRecord.status,'draft','Refusing to amend a released product');
      await api(details,{acf:changes});
    }
    cms=await api(details);
    for(const [key,value] of Object.entries(plan.acf)) assert.equal(val(cms.acf[key]),value,key+' '+id);
    assert.equal(Number(cms.price),plan.annual);
    assert.equal(Number(cms.prices.price_register),plan.annual);
    assert.equal(cms.title.rendered,plan.name);
    assert(cms.product_categories.some(category=>category.id===hosting.id));
    for(const text of plan.features) assert(cms.excerpt.rendered.includes(text));
    productRows.push({id,member:plan.member,name:plan.name,status:wcRecord.status,annual:Number(cms.price),hot:plan.label==='Standard'?'1':'0'});
  }
  assert.equal(new Set(productRows.map(p=>p.id)).size,3);
  const data = [fields,labels,...productRows.map(p=>[String(p.id),'itemName.vi','itemPrice.vi','itemDescriptionShort.vi',p.hot])];
  await nativeTable(data,existingTable);
  const table=await api(tablePath(tableId));
  assert.equal(table.meta.api,'Product');
  checkRows(table,tableId,data);
  assert.deepEqual((await api(prefix)).map(t=>t.id),[tableId]);
  const endRecords=await catalog();
  for(const [i,plan] of desiredPlans.entries()) assert.equal(identify(endRecords,plan)?.id,productRows[i].id);
  console.log('VIBE_CATALOG_VERIFIED '+JSON.stringify({products:productRows,table:table.id,api:table.meta.api,
    keys:table.items.map(item=>item.key),hot:table.items.map(item=>item.hot),cmsOnly:true}));

} finally {
  await browser.close();
}
