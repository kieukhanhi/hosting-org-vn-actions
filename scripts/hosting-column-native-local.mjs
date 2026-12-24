import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
const wp='http://127.0.0.1:8080', id='esc_column_fixture';
const read=id=>{
 const output=execFileSync('php',['fixture-read.php',id],{cwd:'backend',encoding:'utf8'});
 const line=output.split('\n').filter(x=>x.startsWith('FIXTURE_JSON=')).at(-1);
 assert.ok(line,'Local fixture readback missing');return JSON.parse(line.slice(13));
};
const byKey=t=>Object.fromEntries(t.table.options.esc_column_schema.columns.map(d=>[d.key,d]));
const editURL=id=>wp+'/wp-admin/admin.php?page=tablepress&action=edit&table_id='+id;
const browser=await chromium.launch({headless:true}),context=await browser.newContext({viewport:{width:1440,height:900},acceptDownloads:true});
await context.route('**/*',route=>{const u=new URL(route.request().url());return u.origin===wp?route.continue():route.abort();});
const page=await context.newPage();
async function open(p,id){
 await p.goto(editURL(id),{waitUntil:'domcontentloaded',timeout:60000});
 await p.waitForFunction(()=>window.escTableColumnEditor&&document.querySelector('#js_custom_api')&&document.querySelector('#esc-column-schema-panel'),null,{timeout:30000});
 const open=await p.locator('#esc-column-schema-panel').evaluate(n=>n.open);
 if(!open)await p.locator('#esc-column-schema-panel > summary').click();
 await p.locator('#esc-column-schema-panel select').first().waitFor({state:'visible'});
}
function sel(p,label){return p.locator('#esc-column-schema-panel label').filter({hasText:label}).locator('select');}
async function save(p,success=true,keyboard=false){
 const promise=p.waitForResponse(r=>r.request().method()==='POST'&&new URLSearchParams(r.request().postData()||'').get('action')==='tablepress_save_table',{timeout:30000});
 if(keyboard) await p.keyboard.press('Control+s');
 else await p.getByRole('button',{name:'Save Changes',exact:true}).first().click();
 const response=await promise;const result=await response.json();
 assert.equal(result.success,success,result.error_details||'Native save did not return expected status');
 if(success)assert.match(result.esc_column_revision,/^[a-f0-9]{64}$/);
 return result;
}
async function exportJSON(p,id){
 await p.goto(wp+'/wp-admin/admin.php?page=tablepress&action=export&table_id='+id+'&export_format=json',{waitUntil:'domcontentloaded'});
 await p.locator('#tables-export-list').waitFor({state:'visible'});
 await p.locator('#tables-export-list').selectOption(id);
 await p.locator('#tables-export-format').selectOption('json');
 assert.equal(await p.locator('input[name="export[tables_list]"]').inputValue(),id);
 const [dl]=await Promise.all([p.waitForEvent('download',{timeout:30000}),p.locator('#tablepress-export-screen button[type=submit]').first().click()]);
 const file=await dl.path();return JSON.parse(fs.readFileSync(file,'utf8'));
}
async function importData(p,id,data,kind='replace'){
 await p.goto(wp+'/wp-admin/admin.php?page=tablepress&action=import&import_source=form-field&import_type='+kind+'&import_existing_table='+id,{waitUntil:'domcontentloaded'});
 const source=p.locator('input[name="import[source]"][value="form-field"]');await source.waitFor({state:'attached'});await source.check();
 await p.locator('#tables-import-form-field').fill(typeof data==='string'?data:JSON.stringify(data));
 await p.locator('input[name="import[type]"][value="'+kind+'"]').check();
 assert.equal(await p.locator('input[name="import[existing_table]"]').inputValue(),id);
 await Promise.all([p.waitForURL(u=>u.searchParams.get('action')==='edit'&&u.searchParams.get('table_id')===id,{timeout:60000}),p.locator('#tablepress-import-screen button[type=submit]').first().click()]);
}
try{
 await page.goto(wp+'/wp-login.php',{waitUntil:'domcontentloaded'});
 await page.locator('#user_login').fill('escfixtureadmin');
 await page.locator('#user_pass').fill('fixture-admin-only-password');
 await Promise.all([page.waitForURL(u=>u.pathname.startsWith('/wp-admin/'),{waitUntil:'domcontentloaded'}),page.locator('#wp-submit').click()]);
 await open(page,id);
 assert.equal(await sel(page,'Mô tả').inputValue(),'auto');
 assert.equal(await sel(page,'Hiển thị').inputValue(),'auto');
 // Initial all-Auto lazy metadata save is the existing ordinary native Save.
 const lazyResult=await save(page);
 assert.notEqual(lazyResult.esc_column_schema_only,true);
 const beforeTypes=read(id);
 await sel(page,'Mô tả').selectOption('editor');
 await sel(page,'Hiển thị').selectOption('checkbox');
 await sel(page,'Ảnh').selectOption('text');
 const typedResult=await save(page);
 const initial=read(id), map=byKey(initial);
 assert.equal(typedResult.esc_column_schema_only,true,'Type-only native Save should bypass public journal; '+JSON.stringify({before:beforeTypes.source,after:initial.source,oldOptions:beforeTypes.table.options,newOptions:initial.table.options}));
 assert.deepEqual(initial.journal,beforeTypes.journal,'Schema-only Save changed actual production-style event journal');
 assert.deepEqual(initial.table.data,beforeTypes.table.data,'Schema-only Save changed cells');
 const ordinary=await save(page);
 assert.notEqual(ordinary.esc_column_schema_only,true,'Ordinary no-op Save must preserve existing build behavior');
 assert.notDeepEqual(read(id).journal,initial.journal,'Ordinary no-op native Save did not refresh journal');
 assert.deepEqual(initial.table.data,[['label','description','enabled','link','image'],['Nhãn','Mô tả','Hiển thị','Liên kết','Ảnh'],['A','<p>Legacy &amp; text</p>','1','/hosting','<img src="/wp-content/uploads/fixture.webp">']]);
 assert.equal(map.description.input_type,'editor');assert.equal(map.enabled.input_type,'checkbox');
 const fields=Object.fromEntries(initial.fields.map(f=>[f.name,f.type]));
 assert.equal(fields.description,'richtext');assert.equal(fields.enabled,'checkbox');assert.ok(['image','readonly'].includes(fields.image));assert.equal(fields.link,'url');

 // Existing inherited Advanced Editor visual preview must remain fully usable
 // after the native view source deployment, including both existing assets.
 const beforeImage=initial.table.data[2][4];
 const openCell=async()=>{
   await page.evaluate(()=>{tp.editor.updateSelectionFromCoords(4,2,4,2);tp.callbacks.advanced_editor.open_dialog()});
   await page.locator('#advanced-editor:visible').waitFor();
 };
 const okay=async()=>{await page.locator('.ui-dialog:has(#advanced-editor) button.button-ok').click();await page.locator('#advanced-editor:visible').waitFor({state:'hidden'});};
 await openCell();
 assert.equal(await page.locator('#advanced-editor-content').inputValue(),beforeImage);
 await page.locator('#esc-table-tab-visual').click();
 const previewImage=page.frameLocator('#esc-table-visual-frame').locator('img');
 await previewImage.waitFor({state:'attached'});
 assert.equal(await previewImage.getAttribute('src'),'/wp-content/uploads/fixture.webp');
 await page.locator('#esc-table-image-editor').waitFor({state:'visible'});
 await page.locator('#esc-table-new-attribute').fill('alt');
 await page.locator('#esc-table-new-value').fill('QA Alt & 100%');
 await page.locator('#esc-table-attribute-add-button').click();
 const editedImage=beforeImage.replace(/>$/,' alt="QA Alt &amp; 100%">');
 await page.waitForFunction(expected=>document.querySelector('#advanced-editor-content').value===expected,editedImage);
 await page.waitForFunction(()=>document.querySelector('#esc-table-visual-frame').contentDocument?.querySelector('img')?.getAttribute('alt')==='QA Alt & 100%');
 await page.locator('#esc-table-new-attribute').fill('onerror');
 await page.locator('#esc-table-new-value').fill('alert(1)');
 await page.locator('#esc-table-attribute-add-button').click();
 assert.equal(await page.locator('#advanced-editor-content').inputValue(),editedImage);
 await page.locator('#esc-table-image-message.esc-image-error').waitFor({state:'visible'});
 await page.locator('#esc-table-tab-html').click();
 assert.equal(await page.locator('#advanced-editor-content').inputValue(),editedImage);
 await okay();await save(page);
 const savedVisual=read(id);
 assert.equal(savedVisual.table.data[2][4],editedImage);
 assert.deepEqual(savedVisual.table.data[2].slice(0,4),initial.table.data[2].slice(0,4));
 assert.deepEqual(savedVisual.table.options.esc_column_schema,initial.table.options.esc_column_schema);
 await openCell();
 await page.locator('#advanced-editor-content').fill(beforeImage);
 await okay();await save(page);
 assert.deepEqual(read(id).table.data,initial.table.data);
 console.log('HOSTING_NATIVE_CELL_VISUAL_PREVIEW_IMAGE_ATTRIBUTE_SAVE_RESTORE_PASS');
 // Invoke the actual TablePress Duplicate action, not the standalone adapter.
 const nativeDuplicate=await page.evaluate(()=>{
   tp.editor.updateSelectionFromCoords(1,0,1,tp.editor.options.data.length-1);
   tp.callbacks.insert_duplicate('duplicate','columns');
   const copied=escTableColumnEditor.snapshot().columns;
   tp.editor.setValueFromCoords(1,0,'description_copy');
   const renamed=escTableColumnEditor.snapshot().columns;
   tp.editor.deleteColumn(1,1);tp.editor.undo();
   const undone=escTableColumnEditor.snapshot().columns;
   tp.editor.redo();const restored=escTableColumnEditor.snapshot().columns;
   return {copied,renamed,undone,restored};
 });
 assert.equal(nativeDuplicate.copied[1].input_type,'editor');assert.notEqual(nativeDuplicate.copied[1].column_id,map.description.column_id);
 assert.equal(nativeDuplicate.renamed[1].key,'description_copy');
 assert.equal(nativeDuplicate.undone[1].column_id,nativeDuplicate.renamed[1].column_id);
 assert.deepEqual(nativeDuplicate.restored,initial.table.options.esc_column_schema.columns);
 // Real authenticated Builder modal, actual locally authorized REST save.
 // The fixture iframe only sends the normal selection message; the WordPress
 // modal, schema, editor, permissions, request and storage are all real.
 const builder=await context.newPage();
 const fixturePage=fs.readFileSync('backend/fixture-page-id.txt','utf8').trim();
 await builder.goto(wp+'/wp-admin/edit.php?post_type=page&page=esc-visual-builder&esc_vb_page='+fixturePage,{waitUntil:'domcontentloaded'});
 const preview=builder.frameLocator('#esc-vb-frame');
 await preview.locator('#fixture-item').click();
 await builder.locator('#esc-vb-item-edit').waitFor({state:'visible',timeout:30000});
 await builder.waitForFunction(()=>!document.querySelector('#esc-vb-item-edit')?.disabled);
 await builder.locator('#esc-vb-item-edit').click();
 const modal=builder.locator('#esc-vb-item-dialog[open]');
 const content=modal.locator('textarea[data-esc-item-field=description]');
 await content.waitFor({state:'attached'});
 const editor=await content.getAttribute('id');
 await builder.waitForFunction(id=>window.tinymce?.get(id)?.initialized===true,editor,{timeout:30000});
 assert.equal(await modal.locator('input[data-esc-item-field=enabled]').getAttribute('type'),'checkbox');
 const checkboxSize=await modal.locator('input[data-esc-item-field=enabled]').evaluate(n=>{const r=n.getBoundingClientRect();return [r.width,r.height]});
 assert.ok(checkboxSize[0]<=24&&checkboxSize[1]>=10&&Math.abs(checkboxSize[0]-checkboxSize[1])<=3,'Native checkbox must stay square');
 assert.equal(await modal.locator('label[for="'+editor+'"]').textContent(),'Mô tả');
 await modal.locator('#'+editor+'-html').click();await content.waitFor({state:'visible'});
 await content.fill('<p><strong>Native generic rich fixture</strong></p><script>alert(1)</script>');
 await modal.locator('input[data-esc-item-field=enabled]').uncheck();
 const [response]=await Promise.all([builder.waitForResponse(r=>r.request().method()==='POST'&&/update-item/.test(decodeURIComponent(r.url())),{timeout:30000}),modal.locator('#esc-vb-item-confirm').click()]);
 const result=await response.json();assert.equal(result.saved,true,JSON.stringify(result));
 const itemSaved=read(id);
 assert.match(itemSaved.table.data[2][1],/<strong>Native generic rich fixture<\/strong>/);
 assert.doesNotMatch(itemSaved.table.data[2][1],/<script/i);
 assert.equal(itemSaved.table.data[2][2],'0');
 assert.deepEqual(itemSaved.table.options.esc_column_schema,initial.table.options.esc_column_schema,'Builder row save changed column metadata');
 await builder.close();
 await open(page,id);
 console.log('ESC_COLUMN_NATIVE_BUILDER_EDITOR_REAL_REST_WRITE_PASS');
 // Open a real Builder form, then change ONLY the column type in admin.
 // The same row and journal must remain unchanged while the Builder version
 // becomes stale independently of post_modified and Build journal.
 const staleBuilder=await context.newPage();
 await staleBuilder.goto(wp+'/wp-admin/edit.php?post_type=page&page=esc-visual-builder&esc_vb_page='+fixturePage,{waitUntil:'domcontentloaded'});
 await staleBuilder.frameLocator('#esc-vb-frame').locator('#fixture-item').click();
 await staleBuilder.locator('#esc-vb-item-edit').waitFor({state:'visible'});
 await staleBuilder.waitForFunction(()=>!document.querySelector('#esc-vb-item-edit')?.disabled);
 await staleBuilder.locator('#esc-vb-item-edit').click();
 const staleModal=staleBuilder.locator('#esc-vb-item-dialog[open]');
 const staleContent=staleModal.locator('textarea[data-esc-item-field=description]');
 await staleContent.waitFor({state:'attached'});
 const staleEditor=await staleContent.getAttribute('id');
 await staleBuilder.waitForFunction(id=>window.tinymce?.get(id)?.initialized===true,staleEditor);
 const oldType=read(id);
 await sel(page,'Mô tả').selectOption('textarea');
 const typeOnly=await save(page);
 assert.equal(typeOnly.esc_column_schema_only,true);
 const newType=read(id);
 assert.deepEqual(newType.table.data,oldType.table.data);
 assert.deepEqual(newType.journal,oldType.journal);
 assert.equal(newType.table.last_modified,oldType.table.last_modified,'Schema-only save modified public post version');
 await staleModal.locator('#'+staleEditor+'-html').click();await staleContent.fill('<p>Stale editor must not overwrite</p>');
 const [blocked]=await Promise.all([staleBuilder.waitForResponse(r=>r.request().method()==='POST'&&/update-item/.test(decodeURIComponent(r.url())),{timeout:30000}),staleModal.locator('#esc-vb-item-confirm').click()]);
 const rejection=await blocked.json();assert.equal(blocked.status(),409);assert.equal(rejection.code,'item_stale');
 const unchanged=read(id);assert.deepEqual(unchanged.table.data,newType.table.data);assert.deepEqual(unchanged.table.options,newType.table.options);assert.deepEqual(unchanged.journal,newType.journal);
 await staleBuilder.close();
 await sel(page,'Mô tả').selectOption('editor');
 assert.equal((await save(page)).esc_column_schema_only,true);
 console.log('ESC_COLUMN_OPTION_ONLY_NO_BUILD_STALE_BUILDER_PASS');
 const stale=await context.newPage();await open(stale,id);
 // Real native drag/move method, followed by technical key and description edits.
 await page.evaluate(()=>{tp.editor.moveColumn(1,0);tp.editor.setValueFromCoords(0,1,'Mô tả mới');});
 await sel(page,'Mô tả mới').waitFor({state:'visible'});
 assert.equal(await sel(page,'Mô tả mới').inputValue(),'editor');
 await page.evaluate(()=>tp.editor.setValueFromCoords(1,0,'label_new'));
 await save(page,true,true);
 const moved=read(id),movedMap=byKey(moved);
 assert.equal(movedMap.description.column_id,map.description.column_id);
 assert.equal(movedMap.label_new.column_id,map.label.column_id);
 assert.equal(movedMap.description.input_type,'editor');
 // Stale tab attempts changing API source. Native backend must reject both
 // table edits and formerly priority-1 source metadata changes.
 await stale.locator('#js_custom_api').fill('Product');await save(stale,false);
 const afterStale=read(id);assert.deepEqual(afterStale.table.data,moved.table.data);assert.deepEqual(afterStale.table.options,moved.table.options);
 assert.deepEqual(afterStale.source,moved.source,'Stale save mutated Source/API');
 await stale.close();
 await page.locator('#js_custom_api').fill('Product');
 await page.waitForFunction(()=>Array.from(document.querySelectorAll('#esc-column-schema-panel select')).every(x=>x.disabled));
 await save(page);assert.equal(read(id).source.api,'Product');
 await page.locator('#js_custom_api').fill('');
 await page.waitForFunction(()=>Array.from(document.querySelectorAll('#esc-column-schema-panel select')).every(x=>!x.disabled));
 await save(page);assert.equal(read(id).source.api,'');
 console.log('ESC_COLUMN_NATIVE_SAVE_KEYBOARD_STALE_SOURCE_AND_BUILDER_FIELDS_PASS');
 // Actual native Copy action keeps field types but never reuses source IDs.
 const copyURL=await page.evaluate(()=>tp.screenOptions.copyUrl);
 await page.goto(copyURL,{waitUntil:'domcontentloaded'});
 await page.waitForURL(u=>u.searchParams.get('action')==='edit'&&u.searchParams.get('table_id')!==id);
 const copyId=new URL(page.url()).searchParams.get('table_id');
 assert.ok(copyId&&copyId!==id);
 const copied=read(copyId),original=read(id);
 assert.deepEqual(copied.table.data,original.table.data);
 assert.deepEqual(copied.table.options.esc_column_schema.columns.map(d=>d.input_type),original.table.options.esc_column_schema.columns.map(d=>d.input_type));
 const sourceIDs=new Set(original.table.options.esc_column_schema.columns.map(d=>d.column_id));
 assert.ok(copied.table.options.esc_column_schema.columns.every(d=>!sourceIDs.has(d.column_id)));
 // Native JSON export/import uses actual table.options. Replacement source
 // carries explicit mapping and gets a new identity set; CSV never guesses.
 const json=await exportJSON(page,id);
 assert.deepEqual(json.options.esc_column_schema,original.table.options.esc_column_schema);
 await importData(page,id,json);
 const replaced=read(id);
 assert.deepEqual(replaced.table.data,original.table.data);
 assert.deepEqual(replaced.table.options.esc_column_schema.columns.map(d=>d.input_type),original.table.options.esc_column_schema.columns.map(d=>d.input_type));
 assert.ok(replaced.table.options.esc_column_schema.columns.every(d=>!sourceIDs.has(d.column_id)));
 // Append a wider row; preserve original identifiers and allocate fresh Auto.
 const beforeAppend=replaced.table.options.esc_column_schema.columns;
 await importData(page,id,'X,Y,1,/hosting,Z,Extra','append');
 const appended=read(id),afterAppend=appended.table.options.esc_column_schema.columns;
 assert.deepEqual(afterAppend.slice(0,beforeAppend.length),beforeAppend);
 assert.equal(afterAppend.at(-1).input_type,'auto');
 await importData(page,id,'first,second\nNhãn 1,Nhãn 2\nValue 1,Value 2');
 assert.deepEqual(read(id).table.options.esc_column_schema,[]);
 console.log('ESC_COLUMN_NATIVE_COPY_JSON_REPLACE_CSV_APPEND_REPLACE_PASS');
}finally{await browser.close();}
