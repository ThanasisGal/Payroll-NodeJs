'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require('playwright');
test('common drafts immediately preview once; conflicts preserve choices; category text stays inside field',async()=>{
 const source=fs.readFileSync('public/js/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.js','utf8');
 const common=source.slice(source.indexOf('async function applyStage3CommonDraft()'),source.indexOf('function renderWeeklyHrStage3BulkToolbar()'));
 const preview=source.slice(source.indexOf('function showWeeklyHrStage3Processing('),source.indexOf('async function handleWeeklyHrStage3BulkApplyFailure('));
 const browser=await chromium.launch({headless:true});try{
 const page=await browser.newPage({viewport:{width:1280,height:800}});await page.route('**/*',r=>r.abort());
 await page.setContent('<button id="common">Εφαρμογή κοινού χαρακτηρισμού</button><div class="stage3-week-modal" id="weeklyHrStage3Container"><div style="display:grid;grid-template-columns:220px 120px;width:340px" class="stage3-decision-classification"><select id="category"><option value="ΑΔΑΣ">ΑΔΑΣ — Πολύ μεγάλη πλήρης περιγραφή ασθένειας που υπερβαίνει σημαντικά το διαθέσιμο πεδίο επιλογής</option><option value="ΑΔΚΑΝ">ΑΔΚΑΝ — Πολύ μεγάλη πλήρης περιγραφή κανονικής άδειας εργαζομένου για έλεγχο περιορισμού του κειμένου</option></select><button id="neighbor">Προεπισκόπηση</button></div></div>');
 await page.addStyleTag({content:fs.readFileSync('public/css/ergazomenoi/employmentReviewDayLeaveDropdown.css','utf8')});
 await page.addScriptTag({path:'node_modules/sweetalert2/dist/sweetalert2.all.min.js'});
 await page.addScriptTag({content:fs.readFileSync('public/js/ergazomenoi/genika/employeeHistoryProposalDropdowns.js','utf8')});
 await page.evaluate(()=>window.dropdowns=window.createEmployeeHistoryProposalDropdowns({root:document,selector:'#category',panelId:'weekly-hr-stage3-options',panelClass:'weekly-hr-day-leave-options'}));
 for(const value of ['ΑΔΑΣ','ΑΔΚΑΝ']){
  await page.selectOption('#category',value);await page.evaluate(()=>window.dropdowns.refresh());
  const bounds=await page.evaluate(()=>{const label=document.querySelector('.proposal-dropdown-label'),select=document.querySelector('#category'),next=document.querySelector('#neighbor'),style=getComputedStyle(label);return {right:label.getBoundingClientRect().right,next:next.getBoundingClientRect().left,ellipsis:style.textOverflow,nowrap:style.whiteSpace,title:select.title,text:select.selectedOptions[0].textContent};});
  assert.ok(bounds.right<=bounds.next);assert.equal(bounds.ellipsis,'ellipsis');assert.equal(bounds.nowrap,'nowrap');assert.equal(bounds.title,bounds.text);
  await page.click('#category');assert.equal(await page.locator('#weekly-hr-stage3-options [aria-selected=true]').textContent(),bounds.text);await page.keyboard.press('Escape');
 }
 await page.addScriptTag({content:`var weeklyHrStage3BulkSubmitting=false,weeklyHrStage3BulkRetryPending=false,weeklyHrStage3BulkClassification='LEAVE',weeklyHrStage3BulkLeaveCategory='ΑΔΚΑΝ',weeklyHrStage3FrozenApplyCommand=null,weeklyHrStage3DayDrafts=new Map(),requests=[],releasePreview;
 var items=[{employee_id:'e',row_id:'r',employee_kodikos:'0002',date:'2026-09-30',allowed_classifications:['LEAVE','SICKNESS']}];
 function stage3DayDraftKey(i){return i.employee_id+'|'+i.date;}function weeklyHrStage3BulkSelectedItems(){return items;}function invalidateWeeklyHrStage3FrozenApply(){weeklyHrStage3FrozenApplyCommand=null;}function restoreStage3DayDrafts(){}function updateWeeklyHrStage3BulkToolbar(){}
 function weeklyHrStage3BulkPreviewCommand(selected,classification,category){return {final_classification:classification,leave_category:category,items:selected.map(i=>({...i,decision_date:i.date}))};}
 function crossPeriodRestWorkflowEnabled(){return true;}function weeklyHrStage3BulkRequestId(){return 'synthetic-request';}function formatStage1DateKey(v){return v;}function escapeHtml(v){return String(v??'');}function weeklyHrStage3BulkClassificationLabel(v){return v;}function employmentReviewSwal(o){return Swal.fire(o);}var csrfToken='synthetic';
 async function fetch(url){requests.push(url);return new Promise(resolve=>{releasePreview=()=>resolve({ok:true,json:async()=>({success:true,approval:'synthetic',prepared_items:items.map(i=>({...i,decision_date:i.date})),affectedPeriods:[]})});});}
 async function applyFrozenWeeklyHrStage3Bulk(){throw Error('UNEXPECTED_SAVE');}
 ${common}\n${preview}\ndocument.getElementById('common').onclick=()=>void applyStage3CommonDraft();`});
 await page.click('#common');await page.waitForFunction(()=>Swal.getTitle()?.textContent==='Προετοιμασία προεπισκόπησης');assert.equal(await page.evaluate(()=>requests.length),1);
 await page.evaluate(()=>void applyStage3CommonDraft());assert.equal(await page.evaluate(()=>requests.length),1);
 await page.evaluate(()=>releasePreview());await page.waitForFunction(()=>Swal.getTitle()?.textContent==='Συνολική προεπισκόπηση χαρακτηρισμού');assert.equal(await page.evaluate(()=>requests.length),1);await page.locator('.swal2-cancel').click();
 await page.waitForFunction(()=>!weeklyHrStage3BulkSubmitting);
 await page.evaluate(()=>weeklyHrStage3DayDrafts.set(stage3DayDraftKey(items[0]),{row_id:'r',classification:'SICKNESS',leave_category:'ΑΔΑΣ'}));
 await page.click('#common');await page.waitForFunction(()=>Swal.getTitle()?.textContent==='Διατηρήθηκαν διαφορετικές επιλογές');
 assert.equal(await page.evaluate(()=>weeklyHrStage3DayDrafts.get(stage3DayDraftKey(items[0])).classification),'SICKNESS');assert.equal(await page.evaluate(()=>requests.length),1);
 console.log('COMMON_PREVIEW_CATEGORY_CHROMIUM_PASS; no business writes');
 }finally{await browser.close();}
});
