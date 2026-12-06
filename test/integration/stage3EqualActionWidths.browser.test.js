'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require('playwright');
test('actual Stage 3 action markup has identical button rectangles and one-line rest label',async()=>{
 const s=fs.readFileSync('public/js/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.js','utf8');const render=s.slice(s.indexOf('function renderStage3DecisionItem('),s.indexOf('function stage3BoundaryWeekGuidance('));
 const browser=await chromium.launch({headless:true});try{
 const p=await browser.newPage();await p.route('**/*',r=>r.abort());await p.setContent('<main id="employmentReviewWorkspace"><div id="employmentReviewStage3Collapse"><div style="overflow-x:auto"><table class="table weekly-hr-stage3-decisions-table"><tbody id="rows"></tbody></table></div></div></main>');
 await p.addStyleTag({content:fs.readFileSync('public/css/bootstrap.min.css','utf8')});await p.addStyleTag({content:fs.readFileSync('public/css/main.css','utf8')});
 await p.addScriptTag({content:`var weeklyHrStage3BulkSelected=new Set();function escapeHtml(s){return String(s??'');}function stage1DateKey(s){return s;}function stage3DailyPresentation(){return {};}function isWeeklyHrStage3BulkEligible(){return true;}function stage3EmployeeDisplayName(){return 'Εργαζόμενος';}function buildStage3EmployeeNameLookup(){return {};}function employmentReviewGuidanceAttributes(){return '';}function employmentReviewGuidanceInfo(){return '';}function stage3DecisionCauseHtml(){return '';}function stage3DecisionReason(){return '';}function formatStage1DateKey(s){return s;}function stage3DayName(){return 'Τρίτη';}function stage3DeclaredPresentation(){return '08:00–16:00';}function stage3ActualWorkPresentation(){return '0 ώρες';}function stage3ClassificationOptions(){return '<option value="REST_REPO">ΡΕΠΟ</option>';}function stage1LeaveCategoryOptions(){return '';} ${render}document.getElementById('rows').innerHTML=renderStage3DecisionItem({payload:{rows:[]}},{row_id:'one',date:'2026-09-29',allowed_classifications:['REST_REPO'],reasons:[]});`});
 const measurements=[];
 for(const [width,height]of [[1920,1080],[1680,1050],[1600,900],[1440,900],[1280,1024],[1280,800],[1280,720],[760,540]])for(const menu of[false,true]){
  await p.setViewportSize({width,height});await p.evaluate(menu=>document.querySelector('main').style.width=(innerWidth-16-(menu?260:0))+'px',menu);
  const m=await p.locator('.stage3-decision-actions').evaluate(parent=>{const [a,b]=parent.querySelectorAll('button'),r=document.createRange();r.selectNodeContents(a);return{a:a.getBoundingClientRect().width,b:b.getBoundingClientRect().width,parent:a.parentElement===b.parentElement,box:getComputedStyle(a).boxSizing,lines:r.getClientRects().length,label:a.textContent,nowrap:getComputedStyle(a).whiteSpace,overflow:a.scrollWidth>a.clientWidth+1};});
  assert.equal(m.a,m.b);assert.equal(m.parent,true);assert.equal(m.box,'border-box');assert.equal(m.lines,1);assert.equal(m.nowrap,'nowrap');assert.equal(m.overflow,false);assert.equal(m.label,'Χαρακτ/σμός ως ΡΕΠΟ');measurements.push({width,height,menu,buttonWidth:m.a});
 }
 console.log('EQUAL_ACTION_WIDTHS_CHROMIUM_PASS',JSON.stringify(measurements));
 }finally{await browser.close();}
});
