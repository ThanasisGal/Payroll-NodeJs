'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs');
const {chromium}=require('playwright');
const file='public/js/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.js';
const source=fs.readFileSync(file,'utf8');
const between=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)));
// Chromium UI isolation only: controlled responses, no database/business proof.
test('cell selection, two consecutive batches, categories, one confirmation and recovery in Chromium',async()=>{
 const browser=await chromium.launch({headless:true});
 try{
 const page=await browser.newPage();await page.route('**/*',r=>r.abort());
 await page.setContent('<main id="employmentReviewWorkspace"><div id="weeklyHrStage3Container"></div></main>');
 await page.addStyleTag({content:fs.readFileSync('public/css/main.css','utf8')});
 await page.addScriptTag({content:fs.readFileSync(require.resolve('sweetalert2/dist/sweetalert2.all.js'),'utf8')});
 const helpers=between('function isWeeklyHrStage3BulkEligible(','async function previewCrossPeriodRestDay(')+
 between('function weeklyHrStage3BulkPreviewCommand(','function weeklyHrStage3InvalidItemsHtml(')+
 between('function weeklyHrStage3BulkRequestId(','async function handleWeeklyHrStage3BulkApplyFailure(')+
 between('async function applyFrozenWeeklyHrStage3Bulk(','function employmentReviewWaitingReason(');
 const click=between("    if (event.target.closest('.weekly-hr-stage3-select-visible'))", "    if (event.target.closest('.weekly-hr-stage3-bulk-preview'))");
 const change=between("    const stage3BulkCheckbox = event.target.closest('.weekly-hr-stage3-bulk-select');", "    if (event.target.closest('#weeklyHrStage3BulkClassification'))");
 await page.addScriptTag({content:`
 var weeklyHrStage3BulkSelected=new Set(),weeklyHrStage3BulkClassification='',weeklyHrStage3BulkLeaveCategory='',weeklyHrStage3BulkSubmitting=false,weeklyHrStage3BulkRetryPending=false,weeklyHrStage3FrozenApplyCommand=null;
 var csrfToken='isolated',currentPolicyPreviewBaseParams=new URLSearchParams({apo_hmeromhnia:'2026-10-01',eos_hmeromhnia:'2026-10-31'});
 var currentEmploymentReviewLifecyclePresentation={stages:{STAGE3:{pending_items:[]}}};
 var confirmations=0,previews=0,applies=0,refreshes=0,saved=new Set(),partial=false,lastBody;
 function escapeHtml(s){return String(s??'').replaceAll('<','&lt;');}function stage1DateKey(s){return String(s).slice(0,10);}function formatStage1DateKey(s){return stage1DateKey(s);}function crossPeriodRestWorkflowEnabled(){return true;}
 function stage1LeaveCategoryOptions(){return '<option value="">Επιλέξτε</option><option value="ΑΔΚΑΝ">Υπάρχουσα κατηγορία</option>';}
 function employmentReviewSwal(o){if(o.showCancelButton)confirmations++;return Swal.fire({...o,showClass:{popup:''},hideClass:{popup:''}});}
 async function handleWeeklyHrStage3BulkApplyFailure(r){throw Error(r.code||'unexpected');}
 function draw(){document.getElementById('weeklyHrStage3Container').innerHTML=renderWeeklyHrStage3BulkToolbar()+currentEmploymentReviewLifecyclePresentation.stages.STAGE3.pending_items.map(i=>'<label><input class="weekly-hr-stage3-bulk-select" type="checkbox" data-row-id="'+i.row_id+'">'+i.row_id+'</label>').join('');}
 async function loadResults(){refreshes++;currentEmploymentReviewLifecyclePresentation.stages.STAGE3.pending_items=currentEmploymentReviewLifecyclePresentation.stages.STAGE3.pending_items.filter(i=>!saved.has(i.row_id));draw();}
 window.fetch=async(url,o)=>{const b=JSON.parse(o.body);lastBody=b;if(url.endsWith('bulk-preview')){previews++;return {ok:true,json:async()=>({success:true,approval:'same-approved-command',prepared_items:b.items.map(i=>({...i,expected_input_fingerprint:'a'.repeat(64)})),affectedPeriods:[9,10].map(m=>({scope:{period_start:'2026-'+(m===9?'09':'10')+'-01',period_end:'2026-'+(m===9?'09-30':'10-31')},needsReassessment:true}))})};}applies++;b.items.forEach(i=>saved.add(i.row_id));return {ok:true,json:async()=>({success:true,actionSaved:true,outcome:partial?'SAVED_PARTIALLY_REASSESSED':'SAVED_REASSESSED'})};};
 ${helpers}
 document.addEventListener('click',event=>{${click}});document.addEventListener('change',event=>{${change}});
 document.addEventListener('change',event=>{if(event.target.id==='weeklyHrStage3BulkClassification'){weeklyHrStage3BulkClassification=event.target.value;updateWeeklyHrStage3BulkToolbar();}if(event.target.id==='weeklyHrStage3BulkLeaveCategory'){weeklyHrStage3BulkLeaveCategory=event.target.value;updateWeeklyHrStage3BulkToolbar();}});
 document.addEventListener('click',event=>{if(event.target.closest('.weekly-hr-stage3-bulk-preview'))previewWeeklyHrStage3Bulk();if(event.target.closest('.weekly-hr-stage3-bulk-retry'))applyFrozenWeeklyHrStage3Bulk();});
 currentEmploymentReviewLifecyclePresentation.stages.STAGE3.pending_items=Array.from({length:7},(_,n)=>({row_id:'cell-'+n,employee_id:'employee-'+(n<4?n:n-4),date:n===3?'2026-10-01':'2026-09-29',week_start:'2026-09-28',week_end:'2026-10-04',ypokatasthma:'0000',allowed_classifications:['LEAVE','SICKNESS','ABSENCE','NON_WORK','REST_REPO'],cross_period_rest:n!==3,presentation_facts:{context_only:n!==3}}));draw();
 `});
 await page.locator('[data-row-id="cell-0"]').check();await page.locator('[data-row-id="cell-0"]').uncheck();
 for(let i=0;i<4;i++)await page.locator('[data-row-id="cell-'+i+'"]').check();
 assert.match(await page.locator('.weekly-hr-stage3-selected-count').innerText(),/4/);
 await page.selectOption('#weeklyHrStage3BulkClassification','LEAVE');assert.equal(await page.locator('#weeklyHrStage3BulkLeaveCategory').isVisible(),true);await page.selectOption('#weeklyHrStage3BulkLeaveCategory','ΑΔΚΑΝ');
 await page.locator('.weekly-hr-stage3-bulk-preview').click();await page.locator('.swal2-textarea').fill('Μία αιτιολογία');assert.match(await page.locator('.swal2-html-container').innerText(),/4 επιλεγμένες/);await page.locator('.swal2-confirm').click();await page.waitForFunction(()=>refreshes===1);await page.locator('.swal2-confirm').click();
 await page.locator('.weekly-hr-stage3-select-visible').click();assert.match(await page.locator('.weekly-hr-stage3-selected-count').innerText(),/3/);await page.selectOption('#weeklyHrStage3BulkClassification','REST_REPO');
 await page.evaluate(()=>partial=true);await page.locator('.weekly-hr-stage3-bulk-preview').click();await page.locator('.swal2-textarea').fill('Δεύτερη αιτιολογία');await page.locator('.swal2-confirm').click();await page.waitForFunction(()=>refreshes===2);await page.locator('.swal2-confirm').click();
 assert.equal(await page.locator('.weekly-hr-stage3-bulk-retry').isVisible(),true);await page.evaluate(()=>partial=false);await page.locator('.weekly-hr-stage3-bulk-retry').click();await page.waitForFunction(()=>refreshes===3);await page.locator('.swal2-confirm').click();
 assert.deepEqual(await page.evaluate(()=>({confirmations,previews,applies,saved:saved.size})),{confirmations:2,previews:2,applies:3,saved:7});
 for(const [width,height]of [[1920,1080],[1680,1050],[1600,900],[1440,900],[1280,1024],[1280,800],[1280,720],[760,540]])for(const menu of[false,true]){await page.setViewportSize({width,height});await page.evaluate(menu=>{document.querySelector('main').style.width=(innerWidth-(menu?260:0))+'px';},menu);assert.ok(await page.locator('.weekly-hr-stage3-bulk-toolbar').evaluate(e=>e.getBoundingClientRect().width<=innerWidth));}
 console.log('CHROMIUM_UI_ISOLATION_PASS; no business writes; 8 sizes, menu open/closed');
 }finally{await browser.close();}
});
