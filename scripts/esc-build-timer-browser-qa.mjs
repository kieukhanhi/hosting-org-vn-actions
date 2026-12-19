// Browser regression of real WordPress build timer JS. All AJAX responses are fixtures.
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
const phpRoot=process.env.ESC_PHP_ROOT || 'source';
const js=readFileSync(phpRoot+'/wp-content/plugins/github-trigger/vcs-build-trigger.js','utf8');
const jquery=readFileSync('node_modules/jquery/dist/jquery.min.js','utf8');
const browser=await chromium.launch({headless:true});
try {
 const page=await browser.newPage();
 await page.clock.install();
 await page.setContent('<!doctype html><html><head></head><body>'+
  '<input type="checkbox" id="vcs-force-build">'+
  '<button id="vcs-build-btn-main">Build Website Ngay</button>'+
  '<div id="vcs-build-status" style="display:none">'+
   '<div id="vcs-status-icon"></div><div id="vcs-status-text"></div>'+
   '<div id="vcs-progress-bar"><div id="vcs-progress-fill"></div></div>'+
  '</div><span id="vcs-pending-count"></span><div id="vcs-toast"></div></body></html>');
 await page.addScriptTag({content:jquery});
 await page.evaluate(()=>{
   window.vcsBuild={initial_active:true,initial_started_at:1700000000,
     initial_elapsed_seconds:44,initial_triggered_by:'QA',pending_count:1,
     ajax_url:'/wp-admin/admin-ajax.php',nonce:'fixture'};
   window.__toastCount=0;
   const original=jQuery.fn.fadeIn;
   jQuery.fn.fadeIn=function(...args){if(this.is('#vcs-toast'))window.__toastCount++;return original.apply(this,args);};
   window.__phase='first';
   window.__ajaxCalls=0;
   window.__triggerCalls=0;
   jQuery.ajax=opts=>{
     window.__ajaxCalls++;
     Promise.resolve().then(()=>{
       let data;
       if(opts.data.action==='vcs_trigger_build') {
         window.__triggerCalls++;
         data={success:true,data:{message:'Yêu cầu đã tiếp nhận',started_at:1700000100,
           elapsed_seconds:0,pending_count:1}};
       } else {
         data=window.__phase==='first'
           ? {success:true,data:{status:'success',message:'VPS đã deploy thành công',
               started_at:1700000000,elapsed_seconds:46,pending_count:1,build_active:false}}
           : {success:true,data:{status:'success',message:'Build mới đã xong',
               started_at:1700000100,elapsed_seconds:9,pending_count:1,build_active:false}};
       }
       opts.success?.(data);opts.complete?.();
     });
     return {};
   };
 });
 await page.addScriptTag({content:js});
 await page.waitForFunction(()=>document.querySelector('#vcs-status-text').textContent.includes('46 giây'));
 const first=await page.locator('#vcs-status-text').innerText();
 if(!first.includes('Tổng thời gian: 46 giây'))throw Error('First completed duration wrong: '+first);
 const firstToast=await page.evaluate(()=>window.__toastCount);
 await page.clock.runFor(11500);
 const same=await page.locator('#vcs-status-text').innerText();
 const repeatedToasts=await page.evaluate(()=>window.__toastCount);
 if(same!==first)throw Error('Completed duration changed after repeated idle polls: '+same);
 if(repeatedToasts!==firstToast)throw Error('Repeated terminal status emitted more toast notifications');
 const calls=await page.evaluate(()=>window.__ajaxCalls);
 if(calls<3)throw Error('Idle polling unexpectedly stopped; new builds could be missed');

 await page.evaluate(()=>window.__phase='second');
 await page.locator('#vcs-build-btn-main').click();
 await page.waitForFunction(()=>document.querySelector('#vcs-status-text').textContent.includes('9 giây'));
 const second=await page.locator('#vcs-status-text').innerText();
 if(!second.includes('Tổng thời gian: 9 giây'))throw Error('Second build reused old frozen duration: '+second);
 const triggered=await page.evaluate(()=>window.__triggerCalls);
 if(triggered!==1)throw Error('Unexpected number of new builds triggered in fixture: '+triggered);
 await page.clock.runFor(6000);
 const secondAfter=await page.locator('#vcs-status-text').innerText();
 if(secondAfter!==second)throw Error('Second terminal duration did not freeze');

 console.log('ESC_BUILD_TIMER_BROWSER_QA_PASS=PASS');
 console.log('ESC_BUILD_TIMER_IDLE_POLLS='+calls);
 console.log('ESC_BUILD_TIMER_FIRST_SECONDS=46');
 console.log('ESC_BUILD_TIMER_NEXT_SECONDS=9');
} finally {await browser.close();}
