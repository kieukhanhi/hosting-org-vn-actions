// @vitest-environment node
import {describe,it,expect,vi} from 'vitest';
import {experimental_AstroContainer as AstroContainer} from 'astro/container';
import SmartPromotionBanner from '../src/astro/components/Promotion/SmartPromotionBanner.astro';
import PromoCenter from '../src/astro/tablepress/Khuyenmai_00.astro';
import { processAndStoreImage, clearProcessedImagesCache } from '../src/lib/wordpress/imageProcessor';
import sharp from 'sharp';
import { writeFileSync } from 'node:fs';
vi.mock('../src/lib/wordpress/fetchImageBuffer',()=>({fetchImageBuffer:async()=>await sharp({create:{width:1000,height:200,channels:3,background:'#c85130'}}).png().toBuffer()}));
const origin='https://admin.hosting.org.vn';
const name='Hosting_Banner-QA';
const url=origin+'/wp-content/uploads/2026/11/'+name+'.png';
const row={promotion_id:'fixture',title:'Hosting QA banner',category:'Hosting',image:{src:url,srcSet:'',alt:'Original alt'},description:'Demo',link:'/khuyen-mai',featured:'1',enabled:'1',start_date:'',end_date:''};
const table={id:'khuyenmai_00',meta:{api:''},items:[row]};
describe('Hosting actual promotion renderer and full-build naming, isolated',()=>{
 it('renders actual carousel and deferred dialog source image from normalized preview object',async()=>{
   const container=await AstroContainer.create();
   const banner=await container.renderToString(SmartPromotionBanner,{props:{pages:[{slug:'khuyen-mai',lang:'vi',contents:[{type:'shortcode',shortcode:'khuyenmai_00',data:table}]}]}});
   expect(banner).toContain('data-esc-smart-banner');expect(banner).toContain(url);expect(banner).toContain('Original alt');
   const center=await container.renderToString(PromoCenter,{props:{page:{lang:'vi'},data:table}});
   expect(center).toContain('id="esc-promotion-center"');expect(center).toContain('data-promotion-dialog-image');expect(center).toContain('data-src="'+url+'"');
   writeFileSync('/tmp/hosting-real-promo-render.html',banner+center);
 });
 it('actual imageProcessor Full Build preserves original basename and labels',async()=>{
   clearProcessedImagesCache();
   const a=await processAndStoreImage({imageUrl:'/wp-content/uploads/2026/11/'+name+'.png',WC_URL:origin,publicDirBase:'images/pages',reload:true,isPreview:false});
   expect(a.src).toBe('/images/pages/'+name+'-1024w.webp');
   expect(a.srcSet).toContain(name+'-768w.webp');
   expect(a.srcSet).not.toContain('-480w.webp');
 });
});