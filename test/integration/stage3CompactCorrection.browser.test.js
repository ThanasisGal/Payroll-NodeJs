'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require('playwright');
test('Stage 3 compact correction uses Payroll Swal and existing bounded dropdowns',async()=>{
 const frontend=fs.readFileSync('public/js/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.js','utf8');
 assert.doesNotMatch(frontend.slice(frontend.indexOf('function stage3ClassificationOptions('),frontend.indexOf('function renderWeeklyHrStage3BulkToolbar(')),/επιβεβαίωση προσωπικού|ΕΠΙΒΕΒΑΙΩΣΗ ΠΡΟΣΩΠΙΚΟΥ/);
 const render=frontend.slice(frontend.indexOf('function renderStage3RepoUndoActions('),frontend.indexOf('async function sendStage3RepoUndo('));
 const helpers=frontend.slice(frontend.indexOf('let weeklyHrStage3Dropdowns;'),frontend.indexOf('function renderWeeklyHrStage3(lifecycle)'));
 const browser=await chromium.launch({headless:true});try{
 const page=await browser.newPage();page.setDefaultTimeout(4000);await page.route('**/*',r=>r.abort());await page.setContent('<main id="employmentReviewWorkspace"><div id="employmentReviewStage3Collapse"><div id="weeklyHrStage3Container"><div id="buttons"></div><input type="checkbox" checked><select id="stage3-test-classification" class="form-select"><option>Άδεια</option><option>Ασθένεια</option><option>Απουσία</option><option>Μη εργασία</option><option>ΡΕΠΟ — ΕΠΙΒΕΒΑΙΩΣΗ HR</option></select></div></div></main>');
 for(const path of ['public/css/bootstrap.min.css','public/css/main.css','public/css/ergazomenoi/employmentReviewDayLeaveDropdown.css'])await page.addStyleTag({content:fs.readFileSync(path,'utf8')});
 await page.addScriptTag({path:require.resolve('sweetalert2/dist/sweetalert2.all.js')});
 await page.addScriptTag({content:fs.readFileSync('public/js/ergazomenoi/genika/employeeHistoryProposalDropdowns.js','utf8')});
 await page.addScriptTag({content:`var currentEmploymentPeriodControl={},calls=[],currentCanonicalLifecyclePayloads=[{scope:{employee_id:'employee',week_start:'2026-09-28',week_end:'2026-10-04',ypokatasthma:'0000'},employee_name:'Εργαζόμενος 0002',repo_undo_items:[{_id:'legacy',kodikos:'0002',hmeromhnia:'2026-09-30',undo_available:false,undo_reason:'Ανεπαρκή προηγούμενα στοιχεία',undo_classification:'REST_REPO',restore_for_decision_available:true,correction_available:true,correction_classifications:['LEAVE','SICKNESS','ABSENCE','NON_WORK','REST_REPO']}]}];
 function canRecordCanonicalEmploymentDecision(){return true;}function stage1PayloadsForDisplay(){return [];}function weeklyHrStage1Key(){return 'one';}function stage1DateKey(d){return String(d).slice(0,10);}function formatStage1DateKey(d){return stage1DateKey(d);}function crossPeriodRestWorkflowEnabled(){return true;}
 function weeklyHrStage3BulkClassificationLabel(value){return ({LEAVE:'Άδεια',SICKNESS:'Ασθένεια',ABSENCE:'Απουσία',NON_WORK:'Μη εργασία',REST_REPO:'ΡΕΠΟ — ΕΠΙΒΕΒΑΙΩΣΗ HR'})[value];}
 function stage1LeaveCategoryOptions(){return Array.from({length:40},(_,i)=>'<option value="leave'+i+'">Κατηγορία άδειας '+i+'</option>').join('');}
 function employmentReviewSwal(options){return Swal.fire(options);}async function runCrossPeriodRestDialog(){}
 async function previewWeeklyHrStage3Bulk(command){calls.push(command);Swal.close();}
 ${helpers}${render}renderStage3RepoUndoActions(document.getElementById('buttons'));initializeStage3Dropdowns();`});
 assert.equal(await page.locator('#buttons form,#buttons textarea,#buttons details').count(),0);assert.equal(await page.locator('#buttons button').count(),2);
 const sizes=[[1920,1080],[1680,1050],[1600,900],[1440,900],[1280,1024],[1280,800],[1280,720],[760,540]];
 for(const [width,height]of sizes)for(const sidebar of [0,280]){
  await page.setViewportSize({width,height});await page.locator('main').evaluate((node,pad)=>{node.style.paddingLeft=pad+'px';},sidebar);
  const bounds=await page.locator('#buttons button').evaluateAll(nodes=>nodes.map(node=>({width:node.getBoundingClientRect().width,scroll:node.scrollWidth,client:node.clientWidth})));assert.equal(bounds[0].width,bounds[1].width);for(const b of bounds)assert.ok(b.scroll<=b.client);
  await page.getByRole('button',{name:'Διόρθωση χαρακτηρισμού',exact:true}).click();await page.locator('.swal2-popup').waitFor({state:'visible'});
  const modal=await page.locator('.swal2-popup').boundingBox();assert.ok(modal.width<=width&&modal.height<=height);
  assert.equal(await page.locator('.stage3-correction-editor select').first().locator('option').count(),5);
  await page.waitForTimeout(200);await page.locator('.stage3-correction-editor select').first().click();const list=page.locator('#weekly-hr-stage3-options');await list.waitFor({state:'visible'});const box=await list.boundingBox();assert.ok(box.height<height&&box.width<=width);
  assert.match(await list.innerText(),/Απουσία/);await list.locator('[data-value=ABSENCE]').click();assert.equal(await page.locator('.stage3-correction-editor select').first().inputValue(),'ABSENCE');
  await page.locator('.stage3-correction-editor textarea').fill('Μία μεμονωμένη διορθωτική απόφαση');await page.getByRole('button',{name:'Προεπισκόπηση διόρθωσης',exact:true}).click();await page.locator('.swal2-popup').waitFor({state:'hidden'});
 }
 const calls=await page.evaluate(()=>window.calls);assert.equal(calls.length,16);for(const c of calls){assert.equal(c.items.length,1);assert.equal(c.correction,true);assert.equal(c.final_classification,'ABSENCE');assert.equal(c.items[0].row_id,'legacy');}
 assert.equal(await page.locator('input[type=checkbox]:checked').count(),1);
 await page.waitForTimeout(200);await page.locator('#stage3-test-classification').click();await page.locator('#weekly-hr-stage3-options').waitFor({state:'visible'});await page.locator('#weekly-hr-stage3-options [role=option]').first().waitFor({state:'visible'});assert.equal(await page.locator('#weekly-hr-stage3-options [role=option]').count(),5);
 console.log('STAGE3_COMPACT_CHROMIUM_PASS: 16 viewport/sidebar combinations; one day; five classifications; unchanged checkbox; no network');
 }finally{await browser.close();}
});
