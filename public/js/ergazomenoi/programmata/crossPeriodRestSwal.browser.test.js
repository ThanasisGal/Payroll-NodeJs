 'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs');
const { chromium } = require('playwright');
(async () => {
 let browser;
 try { browser = await chromium.launch({ headless:true }); }
 catch (error) { console.log('CHROMIUM_NOT_AVAILABLE:', error.message.split('\n')[0]); process.exitCode=2; return; }
 try {
  const page = await browser.newPage();
  await page.route('**/*', route => route.abort());
  let requests=0; page.on('request',()=>requests++);
  const source = fs.readFileSync(require.resolve('./elegxosApasxolhseonPeriodoy.js'),'utf8');
  const common = source.slice(source.indexOf('const employmentReviewSwalCommonClasses'),source.indexOf('function userCanReviewEdit'));
  const sizes=[[1920,1080],[1680,1050],[1600,900],[1440,900],[1280,1024],[1280,800],[1280,720],[760,540]];
  let count=0;
  for(const [width,height] of sizes) for(const menu of [false,true]) {
   await page.setViewportSize({width,height});
   await page.setContent(`<body><aside style="width:${menu?260:0}px"></aside><button id="action">ΡΕΠΟ</button><div id="loader" hidden>Αναμονή</div></body>`);
   await page.addStyleTag({content:fs.readFileSync('public/css/main.css','utf8')});
   await page.addScriptTag({content:fs.readFileSync(require.resolve('sweetalert2/dist/sweetalert2.all.js'),'utf8')});
   await page.addScriptTag({content:common});
   await page.addScriptTag({content:fs.readFileSync(require.resolve('./crossPeriodRestSwal'),'utf8')});
   const action=['CLASSIFY','UNDO','TRANSFER'][count%3], outcome=['SAVED_REASSESSED','SAVED_REASSESSMENT_PENDING','SAVED_PARTIALLY_REASSESSED','COMMIT_UNKNOWN'][count%4];
   await page.evaluate(({action,outcome})=>{
    window.calls=0; window.confirmations=0; window.stopped=0;
    window.run=createCrossPeriodRestSwal({enabled:true,showDialog:options=>{if(options.showCancelButton)confirmations++;return employmentReviewSwal({...options,showClass:{popup:''},hideClass:{popup:''}});},swal:Swal,
     preview:async()=>({affectedPeriods:[{needsReassessment:true,scope:{period_start:'2026-09-01',period_end:'2026-09-30'}}]}),
     loader:{show(){document.querySelector('#loader').hidden=false;},hide(){document.querySelector('#loader').hidden=true;stopped++;}},
     execute:async({reason,onStage})=>{calls++;if(reason!=='Αιτιολογία δοκιμής')throw Error('reason');onStage('Έλεγχος αποδεικτικών');return new Promise(resolve=>window.finish=()=>resolve({outcome,actionSaved:outcome==='COMMIT_UNKNOWN'?null:true,calculations:outcome==='SAVED_PARTIALLY_REASSESSED'?[{}]:[]}));}});
    window.pending=run({action,command:{},button:document.querySelector('#action')});
   },{action,outcome});
   await page.locator('.swal2-textarea').waitFor();
   assert.match(await page.locator('.swal2-html-container').innerText(),/2026/);
   await page.locator('.swal2-textarea').fill('Αιτιολογία δοκιμής');
   await page.locator('.swal2-confirm').click();
   await page.waitForFunction(()=>window.calls===1 && !!window.finish);
   assert.equal(await page.evaluate(async action=>(await run({action})).busy,action),true);
   assert.equal(await page.locator('#action').isDisabled(),true);
   assert.equal(await page.locator('#loader').isVisible(),true);
   await page.evaluate(()=>finish());
   await page.waitForFunction(()=>document.querySelector('#loader').hidden);
   const title=await page.locator('.swal2-title').innerText();
   if(outcome==='SAVED_REASSESSED') assert.equal(title,'Η πράξη ολοκληρώθηκε');
   else if(outcome==='COMMIT_UNKNOWN') assert.equal(title,'Απαιτείται έλεγχος');
   else assert.equal(title,'Απαιτείται επανεκτίμηση');
   if(outcome==='SAVED_PARTIALLY_REASSESSED') assert.match(await page.locator('.swal2-html-container').innerText(),/ενδιάμεσα/);
   const bounds=await page.locator('.swal2-popup').boundingBox();assert.ok(bounds.x>=-1 && bounds.x+bounds.width<=width+1);
   await page.locator('.swal2-confirm').click(); await page.evaluate(()=>pending);
   assert.equal(await page.evaluate(()=>confirmations),1);assert.equal(await page.evaluate(()=>calls),1);
   assert.equal(await page.locator('#action').isDisabled(),false);count++;
  }
  assert.equal(requests,0);console.log(`CHROMIUM_PASS ${count} scenarios, 8 sizes, menu open/closed, zero requests`);
 } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
