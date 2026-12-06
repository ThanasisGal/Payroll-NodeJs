const fs=require('fs'),assert=require('node:assert/strict');
const {chromium}=require('/home/thanasis/Projects/Payroll-NodeJs/node_modules/playwright');
(async()=>{const browser=await chromium.launch({headless:true});try{
const page=await browser.newPage();let requests=0;await page.route('**/*',r=>{requests++;return r.abort();});
await page.setContent('<style>.collapse:not(.show){display:none}</style><section data-workflow-stage="STAGE1"><button class="accordion-button">Στάδιο 1 <b>3 εκκρεμότητες</b></button><div id="employmentReviewStage1Collapse" class="accordion-collapse collapse show"><span>Φορτωμένα δεδομένα</span></div></section>');
await page.addScriptTag({path:'/home/thanasis/Projects/Payroll-NodeJs/public/js/bootstrap.bundle.min.js'});
const s=fs.readFileSync('/home/thanasis/Projects/Payroll-NodeJs/public/js/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.js','utf8');
const functions=s.slice(s.indexOf('function focusEmploymentReviewStage('),s.indexOf('function renderEmploymentReviewWorkflowGuide('));
const reset=s.slice(s.indexOf('    const generation = ++currentReviewLoadGeneration;',s.indexOf('async function loadResults(')),s.indexOf('    weeklyHrStage1LazyLoad = null;',s.indexOf('async function loadResults(')));
await page.addScriptTag({content:'let employmentReviewStageAutoOpenPending=false,currentReviewLoadGeneration=0;'+functions+';window.resetSearch=()=>{'+reset+'};window.syncSearch=()=>{requestEmploymentReviewCurrentStageAutoOpen();syncEmploymentReviewStageAccordionState({stages:{STAGE1:{stage:"STAGE1",open_by_default:true}}});};'});
for(const width of [1920,1280,800]){await page.setViewportSize({width,height:800});await page.evaluate(()=>{resetSearch();syncSearch();});await page.waitForFunction(()=>!document.getElementById('employmentReviewStage1Collapse').classList.contains('collapsing'));assert.equal(await page.locator('.collapse').evaluate(e=>e.classList.contains('show')),false);assert.match(await page.locator('button').innerText(),/3 εκκρεμότητες/);await page.evaluate(()=>focusEmploymentReviewStage('STAGE1'));await page.waitForFunction(()=>document.getElementById('employmentReviewStage1Collapse').classList.contains('show'));assert.equal(await page.locator('.collapse').innerText(),'Φορτωμένα δεδομένα');}
assert.equal(requests,0);console.log('PASS Chromium: search closes Stage1; pending status cannot reopen; explicit navigation opens; content retained; 0 requests; widths 1920/1280/800');
}finally{await browser.close();}})().catch(e=>{console.error(e.message);process.exitCode=1;});
