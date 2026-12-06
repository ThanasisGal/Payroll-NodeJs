'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require('playwright');
test('single restore option uses the existing Swal once and adapts to available space',async()=>{
 const frontend=fs.readFileSync('public/js/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.js','utf8');
 const render=frontend.slice(frontend.indexOf('function renderStage3RepoUndoActions('),frontend.indexOf('async function sendStage3RepoUndo('));
 const browser=await chromium.launch({headless:true});try{
 const page=await browser.newPage();await page.route('**/*',r=>r.abort());await page.setContent('<main id="employmentReviewWorkspace"><div id="buttons"></div></main>');
 await page.addStyleTag({content:fs.readFileSync('public/css/main.css','utf8')});
 await page.addScriptTag({path:require.resolve('sweetalert2/dist/sweetalert2.all.js')});
 await page.addScriptTag({content:fs.readFileSync('public/js/ergazomenoi/programmata/crossPeriodRestSwal.js','utf8')});
 await page.addScriptTag({content:`var currentEmploymentPeriodControl={},calls=[],currentCanonicalLifecyclePayloads=[{scope:{employee_id:'employee',week_start:'2026-09-28',week_end:'2026-10-04',ypokatasthma:'0000'},repo_undo_items:[{_id:'legacy',kodikos:'0001',hmeromhnia:'2026-09-30',undo_available:false,undo_reason:'Ανεπαρκή προηγούμενα στοιχεία',restore_for_decision_available:true}]}];
 function canRecordCanonicalEmploymentDecision(){return true;}function stage1PayloadsForDisplay(){return [];}function weeklyHrStage1Key(){return 'one';}function stage1DateKey(d){return String(d).slice(0,10);}function formatStage1DateKey(d){return stage1DateKey(d);}function crossPeriodRestWorkflowEnabled(){return true;}
 const runner=createCrossPeriodRestSwal({enabled:true,showDialog:options=>Swal.fire(options),swal:Swal,loader:{show(){},hide(){}},preview:async()=>({approval:'approved',affectedPeriods:[]}),execute:async value=>{await new Promise(resolve=>setTimeout(resolve,100));calls.push(value);return {outcome:'SAVED_REASSESSED',actionSaved:true};}});
 async function runCrossPeriodRestDialog(action,command,button){return runner({action,command,button});}
 ${render}renderStage3RepoUndoActions(document.getElementById('buttons'));`});
 await page.locator('summary').click();
 const sizes=[[1920,1080],[1680,1050],[1600,900],[1440,900],[1280,1024],[1280,800],[1280,720],[760,540]];
 for(const [width,height]of sizes)for(const sidebar of [0,280]){
  await page.setViewportSize({width,height});await page.locator('main').evaluate((node,pad)=>{node.style.paddingLeft=pad+'px';},sidebar);
  await page.getByRole('button',{name:'Επαναφορά προς απόφαση',exact:true}).click();
  await page.locator('.swal2-popup').waitFor({state:'visible',timeout:3000});assert.equal(await page.locator('.swal2-title').innerText(),'Επαναφορά προς απόφαση');
  const bounds=await page.locator('.swal2-popup').boundingBox();assert.ok(bounds.width<=width && bounds.height<=height);
  await page.locator('.swal2-textarea').fill('Επανεξέταση μίας ημέρας');await page.locator('.swal2-confirm').click();
  await page.getByText('Η πράξη ολοκληρώθηκε',{exact:true}).waitFor();await page.locator('.swal2-confirm').click();await page.locator('.swal2-popup').waitFor({state:'hidden'});
 }
 const calls=await page.evaluate(()=>window.calls);assert.equal(calls.length,16);
 for(const call of calls){assert.equal(call.command.restore_for_decision,true);assert.equal(call.command.row_id,'legacy');assert.equal(call.command.decision_date,'2026-09-30');assert.equal(call.reason,'Επανεξέταση μίας ημέρας');assert.equal('items'in call.command,false);}
 await page.evaluate(()=>{currentCanonicalLifecyclePayloads[0].repo_undo_items[0].restore_for_decision_available=false;document.getElementById('buttons').replaceChildren();renderStage3RepoUndoActions(document.getElementById('buttons'));});assert.equal(await page.locator('#buttons button').count(),0);
 console.log('RESTORE_UI_CHROMIUM_PASS: 16 dimensions/sidebar combinations; one reason and confirmation per day');
 }finally{await browser.close();}
});
