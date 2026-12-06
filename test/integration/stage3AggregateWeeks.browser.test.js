'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require('playwright');
test('1000 week summaries render one requested table and retain cross-period selections without HTTP',async()=>{
 const source=fs.readFileSync('public/js/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.js','utf8');
 const part=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
 const render=part('function renderWeeklyHrStage3(lifecycle)','function renderStage3RepoUndoActions(');
 const row=part('function renderStage3DecisionItem(','function stage3BoundaryWeekGuidance(');
 const rest=part('function stage3WeeklyRestSummary(','let weeklyHrStage3Dropdowns;');
 const choices=part('function stage3ClassificationOptions(','function updateStage3LeaveCategoryVisibility(');
 const checkboxStart=source.indexOf("    const stage3BulkCheckbox = event.target.closest('.weekly-hr-stage3-bulk-select');");
 const checkbox=source.slice(checkboxStart,source.indexOf("    if (event.target.closest('#weeklyHrStage3BulkClassification'))",checkboxStart));
 const selectStart=source.indexOf("    if (event.target.closest('.weekly-hr-stage3-select-visible'))");
 const select=source.slice(selectStart,source.indexOf("    if (event.target.closest('.weekly-hr-stage3-clear-selection'))",selectStart));
 const browser=await chromium.launch({headless:true});try{
 const page=await browser.newPage();page.setDefaultTimeout(4000);let requests=0;await page.route('**/*',route=>{requests++;route.abort();});
 await page.setContent('<main id="employmentReviewWorkspace"><div id="employmentReviewStage3Collapse"><div id="weeklyHrStage3Container"></div></div></main>');
 for(const path of ['public/css/bootstrap.min.css','public/css/main.css','public/css/ergazomenoi/employmentReviewDayLeaveDropdown.css'])await page.addStyleTag({content:fs.readFileSync(path,'utf8')});
 await page.addScriptTag({path:require.resolve('sweetalert2/dist/sweetalert2.all.js')});
 await page.addScriptTag({content:fs.readFileSync('public/js/ergazomenoi/genika/employeeHistoryProposalDropdowns.js','utf8')});
 await page.addScriptTag({content:`var weeklyHrStage3BulkSelected=new Set(),weeklyHrStage3BulkSubmitting=false,weeklyHrStage3BulkRetryPending=false,weeklyHrStage3Dropdowns;
 var items=Array.from({length:1000},(_,i)=>({row_id:'row'+i,employee_id:'emp'+i,employee_kodikos:String(i).padStart(4,'0'),date:i%2?'2026-10-01':'2026-09-30',week_start:'2026-09-28',week_end:'2026-10-04',allowed_classifications:['LEAVE','SICKNESS','ABSENCE','NON_WORK','REST_REPO'],presentation_facts:{weekly_rest_required_count:2,weekly_rest_recognized_count:1,weekly_rest_missing_count:1,weekly_rest_candidate_dates:[i%2?'2026-10-01':'2026-09-30']}}));
 var currentEmploymentReviewLifecyclePresentation={stages:{STAGE3:{pending_items:items}}};
 function escapeHtml(v){return String(v??'');}function formatStage1DateKey(v){return v;}function stage1DateKey(v){return v;}function stage3WeekKey(v){return v.employee_id+':'+v.week_start;}
 function groupStage3PendingItems(items){return items.map(item=>({key:stage3WeekKey(item),scope:item,pending_items:[item],employee_name:'Εργαζόμενος '+item.employee_kodikos,payload:{rows:[]}}));}
 function pruneWeeklyHrStage3BulkSelection(){}function buildStage3EmployeeNameLookup(){return new Map();}function stage3EmployeeDisplayName(g){return g.employee_name;}function currentReviewOwnershipPeriod(){return {period_start:'2026-10-01',period_end:'2026-10-31'};}function isWeeklyHrStage3BulkEligible(){return true;}function stage3HasFullWeekContext(){return false;}function enumerateStage1DateKeys(){return [];}
 function employmentReviewGuidanceAttributes(){return '';}function employmentReviewGuidanceInfo(){return '';}function stage3BoundaryWeekGuidance(){return '';}function renderStage3RepoUndoActions(){}
 function stage3DailyPresentation(){return {};}function stage3DayName(){return 'Τετάρτη';}function stage3DeclaredPresentation(){return '08:00–16:00';}function stage3ActualWorkPresentation(){return 'Χωρίς εργασία';}function stage3DecisionCauseHtml(){return 'Προς απόφαση HR';}function stage1LeaveCategoryOptions(){return '<option value="leave">Άδεια</option>';}
 function renderWeeklyHrStage3BulkToolbar(){return '<div class="weekly-hr-stage3-bulk-toolbar"><button class="weekly-hr-stage3-select-visible">Επιλογή όλων των ορατών</button><span class="weekly-hr-stage3-selected-count">Επιλεγμένες: '+weeklyHrStage3BulkSelected.size+'</span></div>';}
 function updateWeeklyHrStage3BulkToolbar(){document.querySelector('.weekly-hr-stage3-selected-count').textContent='Επιλεγμένες: '+weeklyHrStage3BulkSelected.size;}function invalidateWeeklyHrStage3FrozenApply(){}
 function initializeStage3Dropdowns(){if(!weeklyHrStage3Dropdowns)weeklyHrStage3Dropdowns=createEmployeeHistoryProposalDropdowns({root:document.body,selector:'.stage3-week-modal select',panelId:'weekly-hr-stage3-options'});}
 function employmentReviewSwal(options){return Swal.fire({...options,animation:false,customClass:{container:'employment-review-swal-container',popup:options.customClass.popup}});}
 ${choices}${row}${rest}${render}
 document.addEventListener('change',event=>{${checkbox}});document.addEventListener('click',event=>{${select}});
 renderWeeklyHrStage3(currentEmploymentReviewLifecyclePresentation);`});
 assert.equal(await page.locator('.stage3-open-week').count(),1000);assert.equal(await page.locator('.weekly-hr-stage3-decisions-table').count(),0);
 await page.locator('.weekly-hr-stage3-select-visible').click();assert.match(await page.locator('.weekly-hr-stage3-selected-count').innerText(),/1000/);
 await page.evaluate(()=>weeklyHrStage3BulkSelected.clear());
 for(const index of [0,1,0]){
  await page.locator('.stage3-open-week').nth(index).click();await page.locator('.stage3-week-modal').waitFor({state:'visible'});
  assert.equal(await page.locator('.weekly-hr-stage3-decisions-table').count(),1);assert.equal(await page.locator('.weekly-hr-stage3-decisions-table thead th').count(),9);
  const checkbox=page.locator('.weekly-hr-stage3-bulk-select');if(index===0&&await page.evaluate(()=>weeklyHrStage3BulkSelected.size)===2)assert.equal(await checkbox.isChecked(),true);else await checkbox.check();
  await page.locator('.swal2-close').click();await page.locator('.stage3-week-modal').waitFor({state:'hidden'});
 }
 assert.deepEqual(await page.evaluate(()=>[...weeklyHrStage3BulkSelected].sort()),['row0','row1']);assert.match(await page.locator('.weekly-hr-stage3-selected-count').innerText(),/2/);
 for(const [width,height]of [[1920,1080],[1680,1050],[1600,900],[1440,900],[1280,1024],[1280,800],[1280,720],[760,540]])for(const sidebar of [0,280]){
  await page.setViewportSize({width,height});await page.locator('main').evaluate((node,pad)=>node.style.paddingLeft=pad+'px',sidebar);
  await page.locator('.stage3-open-week').first().click();const bounds=await page.locator('.swal2-popup').boundingBox();assert.ok(bounds.width<=width&&bounds.height<=height);
  const buttons=await page.locator('.stage3-decision-actions button').evaluateAll(nodes=>nodes.map(n=>({width:n.getBoundingClientRect().width,cell:n.closest('td').getBoundingClientRect().width,scroll:n.scrollWidth,client:n.clientWidth})));assert.equal(buttons[0].width,buttons[1].width);for(const b of buttons){assert.ok(b.width<=b.cell);assert.ok(b.scroll<=b.client);}
  await page.locator('.swal2-close').click();await page.locator('.stage3-week-modal').waitFor({state:'hidden'});
 }
 assert.equal(requests,0);assert.equal(await page.locator('.weekly-hr-stage3-decisions-table').count(),0);
 console.log('STAGE3_AGGREGATE_CHROMIUM_PASS: 1000 summaries, zero hidden tables, shared selections, 16 viewport/sidebar combinations, HTTP=0');
 }finally{await browser.close();}
});
