'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require('playwright');
test('correction transports active period for current and previous days; undo identity and editable defaults',async()=>{
 const frontend=fs.readFileSync('public/js/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.js','utf8');
 const render=frontend.slice(frontend.indexOf('function renderStage3RepoUndoActions('),frontend.indexOf('async function sendStage3RepoUndo('));
 const command=frontend.slice(frontend.indexOf('function weeklyHrStage3BulkPreviewCommand('),frontend.indexOf('function weeklyHrStage3InvalidItemsHtml('));
 const preview=frontend.slice(frontend.indexOf('function showWeeklyHrStage3Processing('),frontend.indexOf('async function handleWeeklyHrStage3BulkApplyFailure('));
 const browser=await chromium.launch({headless:true});try{
 const page=await browser.newPage();await page.route('**/*',r=>r.abort());await page.setContent('<div id="buttons"></div>');await page.addScriptTag({path:'node_modules/sweetalert2/dist/sweetalert2.all.min.js'});
 await page.addScriptTag({content:`var currentEmploymentPeriodControl={},calls=[],weeklyHrStage3BulkSubmitting=false,weeklyHrStage3BulkRetryPending=false,weeklyHrStage3BulkClassification='',weeklyHrStage3BulkLeaveCategory='',weeklyHrStage3FrozenApplyCommand=null,csrfToken='synthetic';
 var currentPolicyPreviewBaseParams=new URLSearchParams({apo_hmeromhnia:'2026-10-01',eos_hmeromhnia:'2026-10-31'});
 var currentCanonicalLifecyclePayloads=[{employee_name:'Συνθετικός Εργαζόμενος',scope:{employee_id:'employee',week_start:'2026-09-28',week_end:'2026-10-04',ypokatasthma:'0000'},repo_undo_items:['2026-09-30','2026-10-01'].map((date,i)=>({_id:'legacy-'+i,kodikos:'0002',hmeromhnia:date,undo_available:false,undo_reason:'Ανεπαρκή προηγούμενα στοιχεία',undo_classification:'REST_REPO',correction_available:true,correction_classifications:['LEAVE','SICKNESS']}))}];
 function stage1LeaveCategoryOptions(){return '<option value="">Επιλέξτε</option><option value="ΑΔΚΑΝ">Άδεια</option>';}function weeklyHrStage3BulkClassificationLabel(v){return v==='REST_REPO'?'ΡΕΠΟ':v;}function canRecordCanonicalEmploymentDecision(){return true;}function stage1PayloadsForDisplay(){return [];}function weeklyHrStage1Key(){return 'one';}function stage1DateKey(d){return String(d||'').slice(0,10);}function formatStage1DateKey(d){return stage1DateKey(d);}function crossPeriodRestWorkflowEnabled(){return true;}function initializeStage3Dropdowns(){}var weeklyHrStage3Dropdowns;
 function employmentReviewSwal(o){return Swal.fire(o);}function updateWeeklyHrStage3BulkToolbar(){}function weeklyHrStage3BulkRequestId(){return 'synthetic-request';}function escapeHtml(v){return String(v??'');}
 async function fetch(url,options){const body=JSON.parse(options.body);calls.push(body);return {ok:true,json:async()=>({success:true,approval:'synthetic',prepared_items:body.items,affectedPeriods:[]})};}
 async function applyFrozenWeeklyHrStage3Bulk(){throw Error('UNEXPECTED_SAVE');}
 ${command}\n${preview}\n${render}\nrenderStage3RepoUndoActions(document.getElementById('buttons'));`});
 for(let i=0;i<2;i++){
  await page.locator('#buttons button').nth(i).click();await page.waitForSelector('.stage3-correction-editor');
  assert.match(await page.locator('.stage3-correction-editor').innerText(),/Συνθετικός Εργαζόμενος.*0002/);
  assert.equal(await page.locator('.stage3-correction-editor textarea').inputValue(),'Διόρθωση λόγω λανθασμένου αρχικού χαρακτηρισμού της ημέρας.');
  await page.locator('.stage3-correction-editor select').nth(1).selectOption('ΑΔΚΑΝ');await page.locator('.stage3-correction-editor button').click();
  await page.waitForFunction(()=>Swal.getTitle()?.textContent==='Προεπισκόπηση διορθωτικής απόφασης');
  assert.match(await page.locator('.swal2-html-container').innerText(),/ΠΡΙΝ:.*ΡΕΠΟ[\s\S]*ΜΕΤΑ:.*LEAVE.*ΑΔΚΑΝ/);
  assert.equal(await page.locator('#swal2-textarea').getAttribute('readonly'),null);await page.locator('.swal2-cancel').click();await page.waitForFunction(()=>!weeklyHrStage3BulkSubmitting);
 }
 const commands=await page.evaluate(()=>calls);assert.equal(commands.length,2);
 for(const c of commands){assert.equal(c.period_start,'2026-10-01');assert.equal(c.period_end,'2026-10-31');assert.equal(c.correction,true);}
 assert.deepEqual(commands.map(c=>c.items[0].decision_date),['2026-09-30','2026-10-01']);
 fs.writeFileSync('/tmp/payroll-correction-ui-commands.json',JSON.stringify(commands));
 await page.addScriptTag({content:fs.readFileSync('public/js/ergazomenoi/programmata/crossPeriodRestSwal.js','utf8')});
 await page.evaluate(()=>{window.undoRun=window.createCrossPeriodRestSwal({enabled:true,showDialog:employmentReviewSwal,swal:Swal,loader:{show(){},hide(){}},processing:(c,p)=>showWeeklyHrStage3Processing([{employee_id:'employee'}],p),preview:async()=>({affectedPeriods:[{needsReassessment:true,scope:{period_start:'2026-10-01',period_end:'2026-10-31'}}]}),execute:async()=>{throw Error('UNEXPECTED_SAVE');}});void window.undoRun({action:'UNDO',command:{},details:{employee_name:'Συνθετικός Εργαζόμενος',employee_kodikos:'0002',date:'2026-09-30',classification:'ΡΕΠΟ',category:'ΑΔΚΑΝ'}});});
 await page.waitForSelector('.swal2-textarea');assert.equal(await page.locator('#swal2-textarea').inputValue(),'Αναίρεση λόγω λανθασμένου χαρακτηρισμού της ημέρας.');
 assert.match(await page.locator('.swal2-html-container').innerText(),/Συνθετικός Εργαζόμενος.*0002.*2026-09-30.*ΡΕΠΟ.*ΑΔΚΑΝ.*Περίοδοι επανεκτίμησης/);
 await page.locator('.swal2-cancel').click();console.log('CORRECTION_DATES_UNDO_FEEDBACK_CHROMIUM_PASS');
 }finally{await browser.close();}
});
