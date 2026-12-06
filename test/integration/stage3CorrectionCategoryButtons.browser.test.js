'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require('playwright');
test('correction classification select requires category and keeps one day',async()=>{
 const frontend=fs.readFileSync('public/js/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.js','utf8');
 const render=frontend.slice(frontend.indexOf('function renderStage3RepoUndoActions('),frontend.indexOf('async function sendStage3RepoUndo('));
 const browser=await chromium.launch({headless:true});try{
 const page=await browser.newPage();await page.route('**/*',r=>r.abort());await page.setContent('<div id="buttons"></div>');
 await page.addScriptTag({content:`var currentEmploymentPeriodControl={},calls=[],currentCanonicalLifecyclePayloads=[{scope:{employee_id:'employee',week_start:'2026-09-28',week_end:'2026-10-04',ypokatasthma:'0000'},repo_undo_items:[{_id:'legacy',kodikos:'0002',hmeromhnia:'2026-09-30',undo_available:false,undo_reason:'Ανεπαρκή προηγούμενα στοιχεία',correction_available:true,correction_classifications:['LEAVE','SICKNESS','ABSENCE']},{_id:'blocked',undo_available:false,undo_reason:'Προστατευμένη ημέρα',correction_available:false}]}];
 function stage1LeaveCategoryOptions(){return '<option value="">Επιλέξτε</option><option value="ΑΔΚΑΝ">Άδεια</option>';}function weeklyHrStage3BulkClassificationLabel(v){return v==='REST_REPO'?'ΡΕΠΟ':v;}function canRecordCanonicalEmploymentDecision(){return true;}function stage1PayloadsForDisplay(){return [];}function weeklyHrStage1Key(){return 'one';}function stage1DateKey(d){return String(d).slice(0,10);}function formatStage1DateKey(d){return stage1DateKey(d);}function crossPeriodRestWorkflowEnabled(){return true;}async function previewWeeklyHrStage3Bulk(command,current){calls.push({command,current});}${render}renderStage3RepoUndoActions(document.getElementById('buttons'));`});
 assert.equal(await page.locator('button').count(),1);await page.locator('details').first().locator('summary').click();
 await page.locator('button').click();assert.equal((await page.evaluate(()=>calls)).length,0);
 await page.locator('select').nth(1).selectOption('ΑΔΚΑΝ');await page.locator('textarea').fill('Ρητή διορθωτική απόφαση');await page.locator('button').click();
 const [call]=await page.evaluate(()=>calls);assert.equal(call.command.items.length,1);assert.equal(call.command.correction,true);assert.equal(call.command.final_classification,'LEAVE');assert.equal(call.command.items[0].decision_date,'2026-09-30');assert.equal(call.current,'ΡΕΠΟ');assert.equal(call.command.leave_category,'ΑΔΚΑΝ');assert.equal(call.command.reason_or_notes,'Ρητή διορθωτική απόφαση');
 console.log('LEGACY_CORRECTION_BUTTON_CHROMIUM_PASS; UI isolation, no business writes');
 }finally{await browser.close();}
});
