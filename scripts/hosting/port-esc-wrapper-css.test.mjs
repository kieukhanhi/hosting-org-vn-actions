import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const base='backend/wp-content/themes/vibe-code-theme/';
const html=fs.readFileSync(base+'inc/tablepress/html.php','utf8'),edit=fs.readFileSync(base+'inc/tablepress/wysiwyg.php','utf8'),css=fs.readFileSync(base+'mce.css','utf8');
function run(src,name,end,table,w,h){
 const start=src.indexOf('function '+name+'('),stop=src.indexOf(end,start);
 assert.ok(start>=0&&stop>start,'Generator not found: '+name);
 const context={previewUrlForTable:id=>'/wp-json/api/image/tablepress?id='+id,escTablePreviewUrl:id=>'/wp-json/api/image/tablepress?id='+id};
 return vm.runInNewContext(src.slice(start,stop)+'\n'+name+'('+JSON.stringify(table)+','+w+','+h+')',context);
}
for(const [table,w,h] of [['home_00',1466,586],['home_00_en',1920,687],['home_07_en',1280,200],['fallback',0,0]]){
 const a=run(html,'buildEscTablePreview','window.send_to_editor = function',table,w,h);
 const b=run(edit,'buildEscTablePreviewHtml','function findPreviewWrapperRange',table,w,h);
 const W=w||1600,H=h||900;
 assert.equal(a,b,'Insert and Replace differ');
 const div=a.match(/^<div[^>]*>/)[0];
 assert.ok(div.includes('class="tablepress-preview-wrap mceNonEditable"')&&div.includes('data-table-id="'+table+'"'));
 assert.equal(div.match(/style="([^"]*)"/)[1],'aspect-ratio:'+W+'/'+H+';','Wrapper still stores invariant style');
 const img=a.match(/<img[^>]*>/)[0];
 assert.ok(img.includes('width="'+W+'" height="'+H+'"')&&img.includes('data-table-id="'+table+'"'));
 assert.equal(img.match(/style="([^"]*)"/)[1],'display:block; width:100%; max-width:100%; height:100%; object-fit:contain;','Image inline style was changed');
 assert.ok(a.includes('[table id='+table+' /]'));
}
const wrap=css.match(/\.tablepress-preview-wrap\s*\{([^}]+)\}/)?.[1]||'';
for(const [prop,val] of [['position','relative'],['display','block'],['width','100%'],['max-width','100%'],['margin-top','10px'],['overflow','hidden'],['background','#f6f7f7']]){
 assert.ok(wrap.replace(/\s/g,'').includes(prop+':'+val),'Missing shared CSS '+prop);
}
assert.ok(!html.includes("'.tablepress-preview-wrap{display:block!important"),'Duplicate common wrapper CSS in filter');
assert.ok(html.includes("'.tablepress-preview-wrap>.tablepress-attached-image{display:block!important;width:100%!important;max-width:100%!important;height:100%!important;object-fit:contain;}'"),'Existing image style filter changed');
console.log('ESC_WRAPPER_SHARED_CSS_SOURCE_PASS');
